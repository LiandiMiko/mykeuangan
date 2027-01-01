// @depends-on: error-messages.js
/* supabase-records.js — transactions, search, CSV import, categories, entities & period settings */
(function () {
  'use strict';
  const core = window.__mkSb;
  if (!core) return;
  const { sb, fail, num, syncPeriod, trxRow, trxFromRow, fetchCategoriesOnly, fetchEntitiesOnly, fetchBudgetsOnly, fetchRecurringOnly, setSetting, createConflictError, loadVersionedRow, resolveExpectedVersion } = core;

  // Bentuk klien satu transaksi (untuk payload konflik: `mine` di dialog
  // + `args` pemutar-ulang force-save). `__base` (snapshot saat mulai
  // mengedit, dipakai merge) dibaca SEBELUM trxRow() — trxRow hanya
  // mengambil field yang dikenal, jadi metadata tidak ikut ke DB.
  const trxClientView = (id, d) => ({
    id: String(id || (d && d.id) || ''),
    tanggal: String((d && d.tanggal) || '').slice(0, 10),
    tipe: (d && d.tipe) || '',
    kategori: String((d && d.kategori) || ''),
    nominal: Number((d && d.nominal) || 0),
    keterangan: String((d && d.keterangan) || ''),
    walletId: String((d && d.walletId) || '')
  });
  const trxVersionColumns = 'id,tanggal,tipe,kategori,nominal,keterangan,wallet_id,version';

  // v3.27: tulis transaksi satu round-trip lewat RPC v2 (migrasi
  // 20261227090200): insert/update + versi + currentPeriod dihitung di
  // server. Web bisa live sebelum migrasi terpasang: PGRST202/404 berarti
  // fungsi belum ada dan TIDAK dijalankan, jadi aman jatuh ke jalur lama;
  // status itu diingat per sesi supaya tulis berikutnya tidak membayar
  // round-trip sia-sia. Error lain TIDAK jatuh ke jalur lama (RPC bisa
  // saja sudah menulis) — dilempar apa adanya seperti jalur lama.
  const writeRpcMissing = { add_transaction_v2: false, update_transaction_v2: false };
  const isMissingRpcError = (error, status) => Boolean(error) && (
    error.code === 'PGRST202' || status === 404 ||
    /could not find the function/i.test(String(error.message || '')));
  // `send` memanggil sb.rpc('<nama literal>', ...) supaya gerbang drift
  // (scripts/check-migration-drift.mjs) melihat RPC ini sebagai panggilan klien.
  async function callWriteRpc(fn, send) {
    if (writeRpcMissing[fn]) return null;
    const { data, error, status } = await send();
    if (isMissingRpcError(error, status)) {
      writeRpcMissing[fn] = true;
      return null;
    }
    fail(error);
    return { data: data && typeof data === 'object' && !Array.isArray(data) ? data : null };
  }
  const withPeriod = (transaction, currentPeriod) => ({
    transaction, ...(currentPeriod ? { currentPeriod } : {})
  });
  const rpcPeriod = (res) => (typeof res.currentPeriod === 'string' ? res.currentPeriod : '');
  const updateConflict = (id, d, mine, base, current) => createConflictError('transaction', {
    operation: 'update', id, mine, current, base, deletedByOther: !current,
    op: 'api_updateTransaction', args: [id, Object.assign({}, d)]
  });

  const transactionFingerprint = (tx, defaultWalletId) => [
    tx.tanggal,
    tx.tipe,
    String(tx.kategori || '').trim().toLocaleLowerCase(),
    Number(tx.nominal),
    String(tx.keterangan || '').trim().toLocaleLowerCase(),
    tx.walletId || defaultWalletId || '',
    // Id stabil (§4): dua kopi identik dengan id berbeda adalah dua
    // baris berbeda; tanpa ini fingerprint kasar menelan kopi kedua.
    String(tx.legacyId || tx.legacy_id || '')
  ].join('\u001f');

  async function fetchTransactionsOnDates(dates) {
    const out = [];
    for (let index = 0; index < dates.length; index += 50) {
      const dateChunk = dates.slice(index, index + 50);
      for (let from = 0; ; from += 1000) {
        const { data, error } = await sb.from('transactions')
          .select('id,tanggal,tipe,kategori,nominal,keterangan,wallet_id,legacy_id')
          .in('tanggal', dateChunk)
          .order('tanggal', { ascending: true })
          .order('id', { ascending: true })
          .range(from, from + 999);
        fail(error);
        out.push(...data);
        if (data.length < 1000) break;
      }
    }
    return out;
  }

  function validateSearchFilters(filters) {
    const value = filters && typeof filters === 'object' ? filters : {};
    const start = String(value.start || '');
    const end = String(value.end || '');
    const validDate = (date) => {
      // Gelombang 5.3 (Q10): validasi via isValidIsoDate() bersama
      // (komponen lokal) — BUKAN round-trip toISOString() (UTC).
      if (typeof isValidIsoDate === 'function') return isValidIsoDate(date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
      const parsed = new Date(date + 'T00:00:00Z');
      return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
    };
    if (!validDate(start) || !validDate(end) || start > end) throw new Error('Rentang tanggal laporan tidak valid.');
    const type = String(value.type || '');
    if (type && type !== 'Pemasukan' && type !== 'Pengeluaran') throw new Error('Tipe transaksi laporan tidak valid.');
    return {
      p_start: start,
      p_end: end,
      p_type: type || null,
      p_category: String(value.category || '') || null,
      p_search: String(value.search || '').trim().slice(0, 100),
      p_offset: Math.max(0, Math.min(1000000, Math.trunc(Number(value.offset) || 0))),
      p_limit: Math.max(1, Math.min(100, Math.trunc(Number(value.limit) || 20))),
      walletId: String(value.walletId || '').trim() || null
    };
  }

  Object.assign(core.handlers, {
    async api_searchTransactions(filters) {
      const { walletId, ...baseParams } = validateSearchFilters(filters);
      let { data, error } = await sb.rpc('search_user_transactions', { ...baseParams, p_wallet_id: walletId });
      if (error && !walletId && /p_wallet_id|Could not find the function/i.test(error.message || '')) {
        const retry = await sb.rpc('search_user_transactions', baseParams);
        data = retry.data;
        error = retry.error;
      }
      fail(error);
      return {
        transactions: (data || []).map((row) => ({
          id: row.id, tanggal: row.tanggal, tipe: row.tipe, kategori: row.kategori,
          nominal: num(row.nominal), keterangan: row.keterangan || '', walletId: row.wallet_id || ''
        })),
        totalCount: data && data.length ? Number(data[0].total_count) || 0 : 0
      };
    },

    async api_addTransaction(d) {
      const row = trxRow(d);
      // Idempotency key antrean offline (T13, Gelombang 2.5): dibuat sekali
      // di klien saat enqueue, dikirim di dalam payload. trxRow() hanya
      // mengambil field yang dikenal, jadi kunci ditempel eksplisit di sini.
      const idempotencyKey = typeof d.idempotencyKey === 'string' ? d.idempotencyKey.trim() : '';
      // Jalur v2: replay kunci idempotensi ditangani server (baris lama
      // dikembalikan, replayed=true), periode ikut dihitung di sana.
      const viaRpc = await callWriteRpc('add_transaction_v2', () => sb.rpc('add_transaction_v2', {
        p_row: row, p_idempotency_key: idempotencyKey || null
      }));
      if (viaRpc) {
        const res = viaRpc.data;
        if (!res || !res.transaction || !res.transaction.id) {
          throw new Error('Respons simpan transaksi tidak valid. Muat ulang untuk memastikan transaksi tersimpan.');
        }
        return withPeriod(trxFromRow(res.transaction), rpcPeriod(res));
      }
      const insertRow = {
        ...row, source: 'web',
        ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {})
      };
      const { data, error } = await sb.from('transactions').insert(insertRow)
        .select('id,tanggal,tipe,kategori,nominal,keterangan,wallet_id').single();
      if (error && error.code === '23505' && idempotencyKey) {
        // Insert pertama berhasil tapi responsnya hilang, lalu retry
        // meng-insert ulang: unique index (user_id, idempotency_key)
        // menolaknya. JANGAN lempar — ambil baris yang sudah ada dan
        // kembalikan seperti insert berhasil, supaya flush menghapus
        // item antrean dan mengganti baris optimistis lokal.
        // Select terikat RLS (hanya baris milik sendiri), jadi filter
        // kunci saja sudah setara dengan pencarian (user_id, key).
        // (Cek code SEBELUM fail(): fail() membuang code dari error.)
        const existing = await sb.from('transactions')
          .select('id,tanggal,tipe,kategori,nominal,keterangan,wallet_id')
          .eq('idempotency_key', idempotencyKey).maybeSingle();
        if (existing.error) fail(existing.error);
        if (existing.data) {
          const currentPeriod = await syncPeriod(existing.data.tanggal);
          return { transaction: trxFromRow(existing.data), ...(currentPeriod ? { currentPeriod } : {}) };
        }
        // Balapan: baris belum terlihat — lempar error asli agar flush
        // menandai retry, bukan menghapus item antrean.
        fail(error);
      }
      fail(error);
      const currentPeriod = await syncPeriod(row.tanggal);
      return { transaction: trxFromRow(data), ...(currentPeriod ? { currentPeriod } : {}) };
    },

    async api_addSplitTransaction(d) {
      if (!d || typeof d !== 'object' || !Array.isArray(d.rows)) throw new Error('Data split kategori tidak valid.');
      const { data, error } = await sb.rpc('add_split_transaction', {
        p_operation_id: d.splitGroupId,
        p_tanggal: d.tanggal,
        p_tipe: d.tipe,
        p_wallet_id: d.walletId || null,
        p_total: d.totalNominal,
        p_rows: d.rows
      });
      fail(error);
      if (!data || !Array.isArray(data.transactions)) throw new Error('Respons split tidak valid. Ulangi dengan data yang sama.');
      // Commit is complete. Do not reclassify it as failed if the display refresh fails.
      return { addedTransactions: data.transactions.map(trxFromRow) };
    },

    // Optimistic locking (Gelombang 7c): update BERSYARAT versi.
    // `expectedVersion`: angka (versi saat pemanggil mulai mengedit),
    // 'force' (timpa yang disetujui pengguna lewat dialog konflik),
    // atau undefined (fetch-first: ambil versi kini dari server, lalu
    // TETAP update bersyarat — jeda baca-tulis hanya membuat konflik
    // lebih mungkin terdeteksi, tidak pernah timpa diam-diam).
    // 0 baris terpengaruh = versi bergerak / baris dihapus — dibedakan
    // dengan baca ulang, lalu dilempar sebagai MK_CONFLICT (bukan error
    // mentah): dialog yang memutuskan, bukan handler ini.
    async api_updateTransaction(id, d, expectedVersion) {
      const base = (d && d.__base && typeof d.__base === 'object') ? d.__base : null;
      const mine = trxClientView(id, d);
      const row = trxRow(d);
      // Jalur v2: cek versi di bawah kunci baris server. Angka = versi
      // yang dilihat pemanggil; 'force'/undefined = versi terkini (sama
      // dengan resolveExpectedVersion lama, tanpa round-trip baca).
      const expected = typeof expectedVersion === 'number' && Number.isFinite(expectedVersion)
        ? expectedVersion : null;
      const viaRpc = await callWriteRpc('update_transaction_v2', () => sb.rpc('update_transaction_v2', {
        p_id: id, p_row: row, p_expected_version: expected
      }));
      if (viaRpc) {
        const res = viaRpc.data || {};
        if (res.status === 'missing') throw updateConflict(id, d, mine, base, null);
        if (res.status === 'conflict' && res.current) {
          throw updateConflict(id, d, mine, base, trxFromRow(res.current));
        }
        if (res.status !== 'ok' || !res.transaction || !res.transaction.id) {
          throw new Error('Respons ubah transaksi tidak valid. Muat ulang untuk memastikan perubahan tersimpan.');
        }
        return withPeriod(trxFromRow(res.transaction), rpcPeriod(res));
      }
      const resolved = await resolveExpectedVersion('transactions', id, trxVersionColumns, expectedVersion);
      if (resolved.expected === null) {
        throw createConflictError('transaction', {
          operation: 'update', id, mine, current: null, base, deletedByOther: true,
          op: 'api_updateTransaction', args: [id, Object.assign({}, d)]
        });
      }
      const { data, error } = await sb.from('transactions').update(row).eq('id', id).eq('version', resolved.expected)
        .select(trxVersionColumns).maybeSingle();
      fail(error);
      if (!data) {
        const current = await loadVersionedRow('transactions', id, trxVersionColumns);
        if (!current) {
          throw createConflictError('transaction', {
            operation: 'update', id, mine, current: null, base, deletedByOther: true,
            op: 'api_updateTransaction', args: [id, Object.assign({}, d)]
          });
        }
        throw createConflictError('transaction', {
          operation: 'update', id, mine, current: trxFromRow(current), base, deletedByOther: false,
          op: 'api_updateTransaction', args: [id, Object.assign({}, d)]
        });
      }
      const currentPeriod = await syncPeriod(row.tanggal);
      return { transaction: trxFromRow(data), ...(currentPeriod ? { currentPeriod } : {}) };
    },

    // Hapus BERSYARAT versi. Baris sudah tidak ada = sukses idempotent
    // (alreadyDeleted: true — pemanggil melewati toast Undo); baris
    // masih ada tapi versinya bergerak = konflik hapus-vs-edit.
    async api_deleteTransaction(id, expectedVersion) {
      const resolved = await resolveExpectedVersion('transactions', id, trxVersionColumns, expectedVersion);
      if (resolved.expected === null) return { deletedTransactionId: id, alreadyDeleted: true };
      // Gelombang 2: catat path foto struk SEBELUM hapus (baris metadata
      // ikut cascade, jadi sesudahnya path tidak bisa dicari lagi).
      // Tabel mungkin belum terpasang -> abaikan. Berkas yang gagal dihapus
      // di sini tetap dibersihkan server: cascade baris lampiran masuk
      // receipt_purge_queue (Gelombang 8).
      let receiptPaths = [];
      try {
        const att = await sb.from('transaction_attachments').select('storage_path').eq('transaction_id', id);
        if (!att.error && Array.isArray(att.data)) receiptPaths = att.data.map((r) => r.storage_path).filter(Boolean);
      } catch (_) { receiptPaths = []; }
      const { data, error } = await sb.from('transactions').delete().eq('id', id).eq('version', resolved.expected).select('id').maybeSingle();
      fail(error);
      if (!data) {
        const current = await loadVersionedRow('transactions', id, trxVersionColumns);
        if (!current) return { deletedTransactionId: id, alreadyDeleted: true };
        throw createConflictError('transaction', {
          operation: 'delete', id, mine: null, current: trxFromRow(current), base: null, deletedByOther: false,
          op: 'api_deleteTransaction', args: [id]
        });
      }
      let receiptFileCleanupFailed = false;
      if (receiptPaths.length) {
        const removed = await sb.storage.from(core.receiptBucket || 'receipt-attachments').remove(receiptPaths);
        receiptFileCleanupFailed = Boolean(removed.error);
      }
      return { deletedTransactionId: data.id, receiptFilesRemoved: receiptPaths.length, receiptFileCleanupFailed };
    },

    async api_importTransactions(items) {
      if (!Array.isArray(items) || items.length === 0 || items.length > 500) {
        throw new Error('Impor harus berisi 1 sampai 500 transaksi.');
      }
      // Validasi PER BARIS (§9e/§10): dulu satu throw generik tanpa
      // menyebut baris mana; sekarang kumpulkan semua baris gagal
      // (indeks 1-based + alasan) dan laporkan sekaligus. Validasi
      // kategori & dompet terhadap data milik user sendiri — bukan
      // sekadar format — supaya PostgREST langsung tidak bisa
      // memasukkan kategori/dompet asing lewat jalur ini.
      const rowErrors = [];
      const rows = [];
      items.forEach((item, idx) => {
        try {
          rows.push(trxRow(item));
        } catch (e) {
          rowErrors.push({ index: idx + 1, message: (typeof toUserErrorMessage === 'function' ? toUserErrorMessage(e) : String((e && e.message) || e)) });
          rows.push(null);
        }
      });
      const [existing, defaultWallet, catsRes, walletsRes] = await Promise.all([
        fetchTransactionsOnDates(Array.from(new Set(rows.filter(Boolean).map((row) => row.tanggal))).sort()),
        sb.from('wallets').select('id').order('sort', { ascending: true }).order('name', { ascending: true }).limit(1).maybeSingle(),
        fetchCategoriesOnly(),
        sb.from('wallets').select('id').limit(1000)
      ]);
      fail(defaultWallet.error);
      fail(walletsRes.error);
      const defaultWalletId = defaultWallet.data ? defaultWallet.data.id : '';
      const knownCategories = new Set([
        ...((catsRes.categories && catsRes.categories.pemasukan) || []),
        ...((catsRes.categories && catsRes.categories.pengeluaran) || [])
      ].map((c) => String(c || '').trim().toLocaleLowerCase()));
      const knownWalletIds = new Set((walletsRes.data || []).map((w) => String(w.id)));
      rows.forEach((row, idx) => {
        if (!row) return;
        if (knownCategories.size && !knownCategories.has(String(row.kategori || '').trim().toLocaleLowerCase())) {
          rowErrors.push({ index: idx + 1, message: 'Kategori tidak dikenal: ' + row.kategori });
          rows[idx] = null;
        } else if (row.wallet_id && !knownWalletIds.has(String(row.wallet_id))) {
          rowErrors.push({ index: idx + 1, message: 'Dompet tidak ditemukan untuk transaksi ini.' });
          rows[idx] = null;
        }
      });
      if (rowErrors.length) {
        const detail = rowErrors.slice(0, 10).map((e) => 'baris ' + e.index + ': ' + e.message).join('; ');
        throw new Error('Impor gagal pada ' + rowErrors.length + ' baris (' + detail + (rowErrors.length > 10 ? '; ...' : '') + ').');
      }
      const validRows = rows.filter(Boolean);
      const dates = Array.from(new Set(validRows.map((row) => row.tanggal))).sort();
      const seen = new Set(existing.map((row) => transactionFingerprint({ ...row, walletId: row.wallet_id || '', legacyId: row.legacy_id || '' }, defaultWalletId)));
      const insertRows = [];
      validRows.forEach((row) => {
        const key = transactionFingerprint({ ...row, walletId: row.wallet_id || '' }, defaultWalletId);
        if (!seen.has(key)) { seen.add(key); insertRows.push({ ...row, source: 'import' }); }
      });

      let addedTransactions = [];
      let currentPeriod = '';
      if (insertRows.length) {
        const { data, error } = await sb.from('transactions').insert(insertRows)
          .select('id,tanggal,tipe,kategori,nominal,keterangan,wallet_id');
        fail(error);
        addedTransactions = data.map(trxFromRow);
        currentPeriod = await syncPeriod(dates[dates.length - 1]);
      }
      return {
        addedTransactions,
        addedCount: addedTransactions.length,
        skippedCount: items.length - addedTransactions.length,
        ...(currentPeriod ? { currentPeriod } : {})
      };
    },

    async api_addCategory(tipe, name) {
      const cleanTipe = String(tipe || '').trim().toLowerCase();
      if (!['pemasukan', 'pengeluaran'].includes(cleanTipe)) throw new Error('Tipe kategori tidak valid.');
      const clean = String(name || '').trim();
      if (!clean) throw new Error('Nama kategori wajib diisi.');
      const { error } = await sb.from('categories').upsert({ tipe: cleanTipe, name: clean }, { onConflict: 'user_id,tipe,name', ignoreDuplicates: true });
      fail(error);
      return fetchCategoriesOnly();
    },

    async api_renameCategory(tipe, oldName, newName) {
      const cleanOld = String(oldName || '').trim();
      const cleanNew = String(newName || '').trim();
      if (!['pemasukan', 'pengeluaran'].includes(tipe)) throw new Error('Tipe kategori tidak valid.');
      if (!cleanOld || !cleanNew) throw new Error('Nama kategori wajib diisi.');
      const { error } = await sb.rpc('rename_category_with_transactions', { p_tipe: tipe, p_old_name: cleanOld, p_new_name: cleanNew });
      fail(error);
      const [cats, budgets, recurring] = await Promise.all([fetchCategoriesOnly(), fetchBudgetsOnly(), fetchRecurringOnly()]);
      return {
        ...cats, ...budgets, ...recurring,
        renamedTransactionCategory: { from: cleanOld, to: cleanNew, tipe: tipe === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran' }
      };
    },

    async api_deleteCategory(tipe, name) {
      if (!['pemasukan', 'pengeluaran'].includes(tipe)) throw new Error('Tipe kategori tidak valid.');
      const { error } = await sb.rpc('delete_category', { p_tipe: tipe, p_name: String(name || '') });
      fail(error);
      return fetchCategoriesOnly();
    },

    async api_addEntity(group, name) {
      // Dulu: tanpa validasi nama sama sekali (hanya CHECK grp di DB).
      const grp = String(group || '').trim();
      const clean = String(name || '').trim();
      if (!['UtangApp', 'UtangPerson', 'Piutang'].includes(grp)) throw new Error('Grup entitas tidak valid.');
      if (!clean || clean.length > 80) throw new Error('Nama entitas wajib diisi maksimal 80 karakter.');
      const { error } = await sb.from('entities').upsert({ grp, name: clean }, { onConflict: 'user_id,grp,name', ignoreDuplicates: true });
      fail(error);
      return fetchEntitiesOnly();
    },

    async api_updateEntity(group, oldName, newName) {
      if (typeof newName !== 'string' || !newName.trim()) throw new Error('Nama entitas wajib diisi.');
      const { error } = await sb.rpc('rename_entity_with_transactions', { p_group: group, p_old_name: oldName, p_new_name: newName.trim() });
      fail(error);
      return { ...(await fetchEntitiesOnly()), renamedTransactionCategory: { from: group + ' - ' + oldName, to: group + ' - ' + newName.trim() } };
    },

    async api_archiveDebt(owner, group, name, restore, expected) {
      const { data, error } = await sb.rpc('archive_debt_v1', {
        p_owner: owner, p_group: group, p_name: name, p_restore: restore, p_expected: expected
      });
      fail(error);
      if (owner !== window.__mkAuthUserId) throw new Error('Account changed');
      return { ...(await fetchEntitiesOnly()), addedTransactions: data.map(trxFromRow) };
    },

    async api_deleteEntity(group, name, owner) {
      const { error } = await sb.from('entities').delete().eq('user_id', owner).eq('grp', group).eq('name', name);
      fail(error);
      return fetchEntitiesOnly();
    },

    // Wave 3.5 §3: restore atomik — SATU panggilan RPC, bukan N
    // insert terpisah. Server memvalidasi + meng-insert 10 koleksi
    // dalam satu transaksi; gagal di tengah = rollback semua.
    // Payload v2 wajib menggunakan RPC v2: endpoint lama mengabaikan
    // metadata baru dan tidak aman sebagai fallback.
    async api_restoreBackup(payload) {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Payload restore tidak valid.');
      if (payload.schemaVersion !== undefined && payload.schemaVersion !== 2) {
        throw new Error('Versi skema restore tidak didukung.');
      }
      const v2 = payload.schemaVersion === 2;
      const { data, error } = await sb.rpc(v2 ? 'restore_backup_v2' : 'restore_backup', { p_payload: payload });
      if (v2 && ['PGRST202', '42883'].includes(error?.code)) {
        throw new Error('Server belum mendukung restore backup versi ini. Tidak ada restore yang dijalankan.');
      }
      fail(error);
      return { restored: data };
    },

    async api_savePayrollDay(day) {
      await setSetting('payrollDay', Math.max(1, Math.min(28, Number(day) || 1)));
      return true;
    },

    // Dompet bank utama sebagai acuan Cashflow Runway. Nilai kosong ('')
    // menghapus pengaturan sehingga runway kembali memakai total semua dompet.
    async api_savePrimaryBankWallet(walletId) {
      const id = String(walletId || '').trim();
      if (id) {
        const { data: wallet, error } = await sb.from('wallets').select('id,kind').eq('id', id).maybeSingle();
        fail(error);
        if (!wallet || String(wallet.kind || '') !== 'bank') {
          throw new Error('Dompet utama harus berupa dompet bank yang sudah ada.');
        }
      }
      await setSetting('primaryBankWalletId', id);
      return true;
    },

    async api_savePeriod(period) {
      await setSetting('currentPeriod', period);
      return true;
    }
  });
})();
