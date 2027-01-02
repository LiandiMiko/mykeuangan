// @depends-on: finance-analysis-core.js
/* ============================================================
   RESTORE BACKUP (Gelombang 2 v3.28: dipisah dari
   finance-analysis-backup.js dan dimuat MALAS).
   Validasi + perencanaan restore backup JSON (prepareBackupRestorePayload
   dan filterNewBackup*) hanya dipakai ui-feat-backup.js (modul lazy
   Laporan/aksi backup), jadi ±830 baris ini tidak lagi diurai dan
   dieksekusi saat boot. web/lazy-modules.js memuatnya SEBELUM
   ui-feat-backup.js; saat tiba, API-nya digabung ke FinanceAnalysis
   dan FinanceAnalysisBackup (bentuk API lama utuh). Di Node
   finance-analysis-backup.js tetap mengekspor gabungan keduanya.
   ============================================================ */
(function (root) {
  'use strict';

  const core = (typeof module !== 'undefined' && module.exports)
    ? require('./finance-analysis-core.js')
    : root.FinanceAnalysisCore;

  const MAX_NOMINAL = 999999999999.99;
  const PERSONAL_BACKUP_SCHEMA_VERSION = 2;
  const BACKUP_WALLET_KINDS = ['bank', 'cash', 'ewallet', 'credit_card', 'paylater'];
  const BACKUP_RECURRING_FREQUENCIES = ['weekly', 'biweekly', 'monthly', 'yearly'];

  function optionalBackupNumber(value, max, label, integer) {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    if ((typeof value !== 'number' && (typeof value !== 'string' || !value.trim()))
        || !Number.isFinite(number) || number < (integer ? 1 : 0) || number > max
        || (integer ? !Number.isInteger(number) : Math.round(number * 100) / 100 !== number)) {
      throw new Error(label + ' pada backup tidak valid.');
    }
    return number;
  }

  function backupFlag(value, label) {
    if (value === true || value === 'true') return true;
    if (value === false || value === 'false') return false;
    throw new Error(label + ' pada backup tidak valid.');
  }

  function validBackupDate(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000-')) return false;
    const time = new Date(date + 'T00:00:00.000Z');
    return Number.isFinite(time.getTime()) && time.toISOString().slice(0, 10) === date;
  }

  // Nama dompet untuk sebuah id dompet lama (dari backup) atau id dompet
  // yang sudah ada di akun. '' = tidak dapat dipetakan.
  function resolveBackupWalletName(oldWalletId, walletNameByOldId, existingWallets) {
    if (!oldWalletId) return '';
    const id = String(oldWalletId);
    const mapped = walletNameByOldId ? String(walletNameByOldId[id] || '').trim() : '';
    if (mapped) return mapped;
    const existing = (Array.isArray(existingWallets) ? existingWallets : [])
      .find((w) => String(w.id) === id);
    return existing ? String(existing.name || '').trim() : '';
  }

  // Mata uang backup: field yang ADA wajib dikenal (jangan
  // dinormalisasi diam-diam ke IDR); field kosong = backup lama = IDR.
  function backupCurrency(value, label) {
    const raw = String(value === null || value === undefined ? '' : value).trim().toUpperCase();
    if (!raw) return 'IDR';
    if (!core.isSupportedCurrency(raw)) {
      throw new Error('Mata uang ' + label + ' pada backup tidak didukung: ' + raw + '. Restore dibatalkan.');
    }
    return raw;
  }
  function targetWalletByName(name, wallets) {
    const key = String(name || '').trim().toLowerCase();
    if (!key) return null;
    return (Array.isArray(wallets) ? wallets : [])
      .find((w) => String(w && w.name || '').trim().toLowerCase() === key) || null;
  }

  function filterNewBackupTransactions(rawTx, existingTxList, walletNameByOldId, existingWallets, targetWallets) {
    // Dedup UTAMA berdasarkan id stabil (id/legacy_id dari ekspor).
    // Dulu hanya ada signature kasar tanggal|tipe|kategori|nominal|
    // keterangan — kopi identik harian yang sah dianggap duplikat.
    // Signature lengkap (termasuk nama dompet hasil resolusi) hanya
    // fallback untuk baris tanpa id. Sisa risiko: dua pembelian yang
    // benar-benar identik (hari, dompet, nominal, catatan sama) tanpa
    // id tetap bisa bertabrakan — jalur berbasis id yang menutupnya.
    const walletNameOf = (walletId) => resolveBackupWalletName(walletId, walletNameByOldId, existingWallets);
    const txSig = (t) => `${String(t.tanggal || '').slice(0, 10)}|${String(t.tipe || '').trim()}|${String(t.kategori || '').trim().toLowerCase()}|${(Number(t.nominal) || 0).toFixed(2)}|${String(t.keterangan || '').trim().toLowerCase()}|${String(t.walletName || t.walletId || '').trim().toLowerCase()}`;
    const seenIds = new Set((existingTxList || []).flatMap((t) => [t.id,t.legacyId,t.legacy_id].map(v => String(v || '')).filter(Boolean)));
    const seen = new Set((existingTxList || []).map((t) => txSig({
      ...t,
      walletName: t.walletName || walletNameOf(t.walletId)
    })));
    const added = [];
    let skipped = 0;

    (rawTx || []).forEach((t) => {
      if (!t || typeof t !== 'object') { skipped += 1; return; }
      const tanggal = String(t.tanggal || '').slice(0, 10);
      const tipe = String(t.tipe || '').trim();
      const kategori = String(t.kategori || '').trim();
      const nominal = Number(t.nominal);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || (tipe !== 'Pemasukan' && tipe !== 'Pengeluaran') || !kategori || !Number.isFinite(nominal) || nominal <= 0 || nominal > MAX_NOMINAL) {
        skipped += 1;
        return;
      }
      // Tolak keras mata uang tak dikenal / tidak cocok dengan dompet
      // tujuan: server mengisi currency dari dompet, jadi mismatch di
      // backup berarti nominal akan berubah arti saat direstore.
      const txCurrency = backupCurrency(t.currency, 'transaksi');
      const walletName = walletNameOf(t.walletId);
      const targetWallet = targetWalletByName(walletName, targetWallets || existingWallets);
      if (targetWallet && core.normalizeCurrency(targetWallet.currency) !== txCurrency) {
        throw new Error('Mata uang transaksi pada backup (' + txCurrency + ') tidak cocok dengan mata uang dompet tujuan '
          + walletName + ' (' + core.normalizeCurrency(targetWallet.currency) + '). Restore dibatalkan agar nominal tidak berubah arti.');
      }
      if (!t.walletId && txCurrency !== 'IDR') {
        throw new Error('Transaksi ' + txCurrency + ' pada backup tidak memiliki dompet tujuan. Restore dibatalkan agar nominal tidak berubah arti.');
      }
      const stableId = String(t.legacyId || t.legacy_id || t.id || '').trim();
      if (stableId && (seenIds.has(stableId) || seenIds.has(String(t.id || '')))) { skipped += 1; return; }
      const item = {
        id: stableId, legacyId: stableId,
        tanggal, tipe, kategori, nominal,
        keterangan: String(t.keterangan || '').trim(),
        walletId: t.walletId ? String(t.walletId) : '',
        walletName,
        currency: txCurrency
      };
      const splitGroup = t.splitGroupId ?? t.split_group_id;
      if (splitGroup !== undefined && splitGroup !== null && splitGroup !== '') {
        if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(String(splitGroup))) {
          throw new Error('ID grup transaksi pada backup tidak valid.');
        }
        item.splitGroupId = String(splitGroup).toLowerCase();
      }
      // Signature hanya untuk baris TANPA id stabil: dua kopi identik
      // dengan id berbeda adalah dua pembelian sah dan keduanya masuk.
      if (!stableId) {
        const sig = txSig(item);
        if (seen.has(sig)) { skipped += 1; return; }
        seen.add(sig);
      } else {
        seenIds.add(stableId);
      }
      added.push(item);
    });
    return { added, skipped };
  }

  function filterNewBackupTransfers(rawTransfers, existingTransfers, walletNameByOldId, existingWallets, targetWallets) {
    // Koleksi ke-9 yang dulu hilang dari restore (§1): transfer antar
    // dompet tidak pernah dibaca dari backup. Validasi tanggal/jenis/
    // nominal/biaya; dompet dipetakan BERDASARKAN NAMA (id lama tidak
    // berlaku lintas akun). Transfer yang dompetnya tak dapat dipetakan
    // masuk `unmapped` — pemanggil harus membatalkan restore (§2),
    // bukan mengalihkannya diam-diam ke dompet pertama.
    const walletNameOf = (walletId) => resolveBackupWalletName(walletId, walletNameByOldId, existingWallets);
    const nameOfExisting = (walletId) => {
      const w = (Array.isArray(existingWallets) ? existingWallets : []).find((x) => String(x.id) === String(walletId || ''));
      return w ? String(w.name || '').trim() : String(walletId || '');
    };
    const trSig = (t) => `${String(t.tanggal || '').slice(0, 10)}|${String(t.kind || 'transfer')}|${String(t.fromWalletName || '').trim().toLowerCase()}|${String(t.toWalletName || '').trim().toLowerCase()}|${(Number(t.nominal) || 0).toFixed(2)}|${(Number(t.toNominal) || 0).toFixed(2)}|${(Number(t.fee) || 0).toFixed(2)}|${String(t.keterangan || '').trim().toLowerCase()}`;
    const seenIds = new Set((existingTransfers || []).flatMap((t) => [t.id,t.legacyId,t.legacy_id].map(v => String(v || '')).filter(Boolean)));
    const seen = new Set((existingTransfers || []).map((t) => trSig({
      ...t,
      fromWalletName: t.fromWalletName || nameOfExisting(t.fromWallet),
      toWalletName: t.toWalletName || nameOfExisting(t.toWallet)
    })));
    const added = [];
    const unmapped = [];
    let skipped = 0;
    (Array.isArray(rawTransfers) ? rawTransfers : []).forEach((x) => {
      if (!x || typeof x !== 'object') { skipped += 1; return; }
      const tanggal = String(x.tanggal || '').slice(0, 10);
      const kind = String(x.kind || 'transfer').trim();
      const nominal = Number(x.nominal);
      const fee = Number(x.fee) || 0;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)
        || !['transfer', 'tarik_tunai', 'investasi'].includes(kind)
        || !Number.isFinite(nominal) || nominal <= 0 || nominal > MAX_NOMINAL
        || !Number.isFinite(fee) || fee < 0 || fee > MAX_NOMINAL) {
        skipped += 1;
        return;
      }
      const stableId = String(x.legacyId || x.legacy_id || x.id || '').trim();
      if (stableId && (seenIds.has(stableId) || seenIds.has(String(x.id || '')))) { skipped += 1; return; }
      const fromWalletName = walletNameOf(x.fromWallet);
      const toWalletName = kind === 'investasi' ? '' : walletNameOf(x.toWallet);
      if (!fromWalletName || (kind !== 'investasi' && !toWalletName)) {
        unmapped.push({
          tanggal, kind, nominal, fee,
          keterangan: String(x.keterangan || '').trim(),
          missingWalletName: !fromWalletName
            ? (x.fromWallet ? String(walletNameByOldId && walletNameByOldId[String(x.fromWallet)] || 'dompet tidak dikenal') : 'dompet asal kosong')
            : String(walletNameByOldId && walletNameByOldId[String(x.toWallet)] || 'dompet tidak dikenal')
        });
        skipped += 1;
        return;
      }
      if (fromWalletName.toLowerCase() === toWalletName.toLowerCase() && kind !== 'investasi') { skipped += 1; return; }
      const fromCurrency = backupCurrency(x.fromCurrency, 'transfer');
      const toCurrency = backupCurrency(x.toCurrency || x.fromCurrency, 'transfer');
      const fromTarget = targetWalletByName(fromWalletName, targetWallets || existingWallets);
      if (fromTarget && core.normalizeCurrency(fromTarget.currency) !== fromCurrency) {
        throw new Error('Mata uang asal transfer pada backup (' + fromCurrency + ') tidak cocok dengan dompet '
          + fromWalletName + ' (' + core.normalizeCurrency(fromTarget.currency) + '). Restore dibatalkan.');
      }
      const toTarget = kind === 'investasi' ? null : targetWalletByName(toWalletName, targetWallets || existingWallets);
      if (toTarget && core.normalizeCurrency(toTarget.currency) !== toCurrency) {
        throw new Error('Mata uang tujuan transfer pada backup (' + toCurrency + ') tidak cocok dengan dompet '
          + toWalletName + ' (' + core.normalizeCurrency(toTarget.currency) + '). Restore dibatalkan.');
      }
      const cross = kind !== 'investasi' && fromCurrency !== toCurrency;
      const toNominal = (x.toNominal !== null && x.toNominal !== undefined && x.toNominal !== '')
        ? Number(x.toNominal) : null;
      if (cross && (!Number.isFinite(toNominal) || toNominal <= 0 || toNominal > MAX_NOMINAL)) {
        throw new Error('Transfer beda mata uang pada backup tidak memiliki nominal masuk yang valid.');
      }
      const item = {
        id: stableId, legacyId: stableId, tanggal, kind, nominal, fee,
        keterangan: String(x.keterangan || '').trim(),
        fromWallet: x.fromWallet ? String(x.fromWallet) : '',
        toWallet: x.toWallet ? String(x.toWallet) : '',
        fromWalletName, toWalletName,
        toNominal: cross ? toNominal : null,
        fromCurrency, toCurrency,
        exchangeRate: cross ? toNominal / nominal : null
      };
      if (!stableId) {
        const sig = trSig(item);
        if (seen.has(sig)) { skipped += 1; return; }
        seen.add(sig);
      } else {
        seenIds.add(stableId);
      }
      added.push(item);
    });
    return { added, skipped, unmapped };
  }

  function filterNewBackupEntities(rawEntities, existingEntities) {
    // Koleksi ke-10 yang dulu hilang dari restore (§1): registry
    // utang/piutang. Backup mengekspornya sebagai objek
    // {UtangApp:[...], UtangPerson:[...], Piutang:[...]}; bentuk
    // array [{grp,name}] juga diterima.
    const VALID_GROUPS = ['UtangApp', 'UtangPerson', 'Piutang'];
    const existing = existingEntities && typeof existingEntities === 'object' ? existingEntities : {};
    const seen = {};
    VALID_GROUPS.forEach((g) => {
      seen[g] = new Set((Array.isArray(existing[g]) ? existing[g] : []).map((n) => String(n || '').trim().toLowerCase()));
    });
    const rawList = [];
    if (Array.isArray(rawEntities)) {
      rawEntities.forEach((e) => { if (e && typeof e === 'object') rawList.push(e); });
    } else if (rawEntities && typeof rawEntities === 'object') {
      VALID_GROUPS.forEach((g) => {
        (Array.isArray(rawEntities[g]) ? rawEntities[g] : []).forEach((name) => rawList.push({ grp: g, name }));
      });
    }
    const added = [];
    let skipped = 0;
    rawList.forEach((e) => {
      const grp = String(e.grp || e.group || '').trim();
      const name = String(e.name || '').trim().slice(0, 80);
      if (!VALID_GROUPS.includes(grp) || !name) { skipped += 1; return; }
      const key = name.toLowerCase();
      if (seen[grp].has(key)) { skipped += 1; return; }
      seen[grp].add(key);
      added.push({ grp, name });
    });
    return { added, skipped };
  }

  function filterNewBackupBudgets(rawBudgets, existingBudgets) {
    const budgetSig = (b) => `${String(b.bulan || '').slice(0, 7)}|${String(b.kategori || '').trim().toLowerCase()}`;
    const seen = new Set((Array.isArray(existingBudgets) ? existingBudgets : []).map(budgetSig));
    const added = [];
    let skipped = 0;

    (rawBudgets || []).forEach((b) => {
      if (!b || typeof b !== 'object') { skipped += 1; return; }
      const bulan = String(b.bulan || '').slice(0, 7);
      const kategori = String(b.kategori || '').trim();
      const jumlah = Number(b.jumlah);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(bulan) || !kategori || !Number.isFinite(jumlah) || jumlah < 0) {
        skipped += 1;
        return;
      }
      const item = { bulan, kategori, jumlah };
      if ('rolloverEnabled' in b || 'rollover_enabled' in b) {
        item.rolloverEnabled = backupFlag(b.rolloverEnabled ?? b.rollover_enabled, 'Opsi rollover budget');
      }
      if ('rolloverCap' in b || 'rollover_cap' in b) {
        item.rolloverCap = optionalBackupNumber(b.rolloverCap ?? b.rollover_cap, MAX_NOMINAL, 'Batas rollover budget', false);
      }
      const sig = budgetSig(item);
      if (seen.has(sig)) { skipped += 1; return; }
      seen.add(sig);
      added.push(item);
    });
    return { added, skipped };
  }

  function filterNewBackupGoals(rawGoals, existingGoals) {
    const goalSig = (g) => `${String(g.name || '').trim().toLowerCase()}|${(Number(g.targetAmount) || 0).toFixed(2)}`;
    const seen = new Set((Array.isArray(existingGoals) ? existingGoals : []).map(goalSig));
    const added = [];
    let skipped = 0;

    (rawGoals || []).forEach((g) => {
      if (!g || typeof g !== 'object') { skipped += 1; return; }
      const name = String(g.name || '').trim();
      const targetAmount = Number(g.targetAmount);
      const currentAmount = Number(g.currentAmount) || 0;
      const targetDate = String(g.targetDate || '').slice(0, 10);
      if (!name || !Number.isFinite(targetAmount) || targetAmount <= 0) { skipped += 1; return; }
      const item = { name: name.slice(0, 80), targetAmount, currentAmount: Math.max(0, currentAmount), targetDate: /^\d{4}-\d{2}-\d{2}$/.test(targetDate) ? targetDate : '' };
      const sig = goalSig(item);
      if (seen.has(sig)) { skipped += 1; return; }
      seen.add(sig);
      added.push(item);
    });
    return { added, skipped };
  }

  function filterNewBackupCategories(rawCategories, existingCategories) {
    if (!rawCategories || typeof rawCategories !== 'object' || Array.isArray(rawCategories)) return { added: [], skipped: 0 };
    const existing = existingCategories && typeof existingCategories === 'object' ? existingCategories : {};
    const added = [];
    let skipped = 0;
    const processSide = (tipe, rawList, existingList) => {
      const seen = new Set((Array.isArray(existingList) ? existingList : []).map((n) => String(n || '').trim().toLowerCase()));
      (Array.isArray(rawList) ? rawList : []).forEach((rawName) => {
        const name = String(rawName || '').trim().slice(0, 60);
        if (!name || name === 'Saldo Awal' || name === 'Mutasi') { skipped += 1; return; }
        const key = name.toLowerCase();
        if (seen.has(key)) { skipped += 1; return; }
        seen.add(key);
        added.push({ tipe, name });
      });
    };
    processSide('Pemasukan', rawCategories.pemasukan, existing.pemasukan);
    processSide('Pengeluaran', rawCategories.pengeluaran, existing.pengeluaran);
    return { added, skipped };
  }

  function filterNewBackupWallets(rawWallets, existingWallets) {
    const seen = new Map((Array.isArray(existingWallets) ? existingWallets : []).map((w) => [String(w.name || '').trim().toLowerCase(), w]));
    const walletNameByOldId = Object.create(null);
    const added = [];
    let skipped = 0;
    (Array.isArray(rawWallets) ? rawWallets : []).forEach((w) => {
      if (!w || typeof w !== 'object') { skipped += 1; return; }
      const name = String(w.name || '').trim().slice(0, 80);
      if (!name) { skipped += 1; return; }
      const key = name.toLowerCase();
      const rawKind = String(w.kind || '').trim().toLowerCase();
      const kind = rawKind || 'bank';
      if (!BACKUP_WALLET_KINDS.includes(kind)) throw new Error('Jenis dompet pada backup tidak didukung: ' + kind);
      const openingBalance = Math.max(0, Number(w.openingBalance ?? w.opening_balance) || 0);
      const rawCurrency = String(w.currency || 'IDR').trim().toUpperCase();
      if (!core.isSupportedCurrency(rawCurrency)) {
        throw new Error('Mata uang dompet pada backup tidak didukung: ' + rawCurrency);
      }
      const item = { name, kind, currency: rawCurrency, openingBalance };
      if ('creditLimit' in w || 'credit_limit' in w) {
        item.creditLimit = optionalBackupNumber(w.creditLimit ?? w.credit_limit, MAX_NOMINAL, 'Limit kredit', false);
      }
      if ('billingDay' in w || 'billing_day' in w) {
        item.billingDay = optionalBackupNumber(w.billingDay ?? w.billing_day, 31, 'Tanggal cetak tagihan', true);
      }
      if ('dueDay' in w || 'due_day' in w) {
        item.dueDay = optionalBackupNumber(w.dueDay ?? w.due_day, 31, 'Tanggal jatuh tempo', true);
      }
      const matchingWallet = seen.get(key);
      if (matchingWallet) {
        if (rawKind && matchingWallet.kind && rawKind !== matchingWallet.kind) {
          throw new Error('Jenis dompet pada backup berbeda dari dompet dengan nama yang sama: ' + name);
        }
        if (core.normalizeCurrency(matchingWallet.currency) !== rawCurrency) {
          throw new Error('Mata uang dompet pada backup berbeda dari dompet dengan nama yang sama: ' + name);
        }
        if (w.id) walletNameByOldId[String(w.id)] = String(matchingWallet.name).trim();
        skipped += 1;
        return;
      }
      seen.set(key, item);
      if (w.id) walletNameByOldId[String(w.id)] = name;
      added.push(item);
    });
    return { added, skipped, walletNameByOldId };
  }

  function filterNewBackupRecurring(rawRecurring, existingRecurring) {
    const sigFn = (r) => `${String(r.tipe || '').trim()}|${String(r.kategori || '').trim().toLowerCase()}|${(Number(r.nominal) || 0).toFixed(2)}|${Math.trunc(Number(r.dayOfMonth ?? r.day_of_month) || 0)}|${String(r.keterangan || '').trim().toLowerCase()}`;
    const recs = Array.isArray(existingRecurring) ? existingRecurring : [];
    const scheduleSig = (r) => `${sigFn(r)}|${String(r.frequency ?? 'monthly').trim().toLowerCase()}|${String(r.anchorDate ?? r.anchor_date ?? '').slice(0, 10)}|${Math.trunc(Number(r.intervalCount ?? r.interval_count) || 1)}|${String(r.endsOn ?? r.ends_on ?? '').slice(0, 10)}`;
    const seen = new Set(recs.map(sigFn));
    const seenSchedules = new Set(recs.map(scheduleSig));
    const seenIds = new Set(recs.map((r) => r.id).filter(Boolean).map(String));
    const added = [];
    let skipped = 0;
    (Array.isArray(rawRecurring) ? rawRecurring : []).forEach((r) => {
      if (!r || typeof r !== 'object') { skipped += 1; return; }
      const tipe = String(r.tipe || '').trim();
      const kategori = String(r.kategori || '').trim();
      const nominal = Number(r.nominal);
      const dayOfMonth = Math.trunc(Number(r.dayOfMonth ?? r.day_of_month));
      if ((tipe !== 'Pemasukan' && tipe !== 'Pengeluaran') || !kategori || !Number.isFinite(nominal) || nominal <= 0 || !Number.isFinite(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31) {
        skipped += 1; return;
      }
      const item = { tipe, kategori, nominal, dayOfMonth, keterangan: String(r.keterangan || '').trim(), active: r.active === undefined ? true : r.active === true || r.active === 'true', lastRun: String(r.lastRun ?? r.last_run ?? '') };
      if ('frequency' in r) {
        item.frequency = String(r.frequency ?? '').trim().toLowerCase();
        if (!BACKUP_RECURRING_FREQUENCIES.includes(item.frequency)) throw new Error('Frekuensi jadwal rutin pada backup tidak didukung.');
      }
      if ('isSubscription' in r || 'is_subscription' in r) {
        item.isSubscription = backupFlag(r.isSubscription ?? r.is_subscription, 'Opsi langganan');
      }
      if ('anchorDate' in r || 'anchor_date' in r) {
        item.anchorDate = String(r.anchorDate ?? r.anchor_date ?? '');
        if (item.anchorDate && !validBackupDate(item.anchorDate)) throw new Error('Tanggal acuan jadwal rutin pada backup tidak valid.');
      }
      if ('intervalCount' in r || 'interval_count' in r) {
        item.intervalCount = optionalBackupNumber(r.intervalCount ?? r.interval_count, 12, 'Interval jadwal rutin', true);
      }
      if ('endsOn' in r || 'ends_on' in r) {
        item.endsOn = String(r.endsOn ?? r.ends_on ?? '');
        if (item.endsOn && !validBackupDate(item.endsOn)) throw new Error('Tanggal berakhir jadwal rutin pada backup tidak valid.');
      }
      if ('skippedDates' in r || 'skipped_dates' in r) {
        const rawSkipped = r.skippedDates ?? r.skipped_dates;
        if (!Array.isArray(rawSkipped) || rawSkipped.length > 366 ||
            rawSkipped.some((d) => !validBackupDate(String(d || '')))) {
          throw new Error('Tanggal dilewati jadwal rutin pada backup tidak valid.');
        }
        item.skippedDates = rawSkipped.map(String);
      }
      const sig = sigFn(item);
      const scheduled = item.frequency !== undefined || item.anchorDate !== undefined || item.intervalCount !== undefined || item.endsOn !== undefined;
      const schedule = scheduleSig(item);
      if ((r.id && seenIds.has(String(r.id))) || (scheduled ? seenSchedules.has(schedule) : seen.has(sig))) {
        skipped += 1;
        return;
      }
      seen.add(sig);
      seenSchedules.add(schedule);
      if (r.id) seenIds.add(String(r.id));
      added.push(item);
    });
    return { added, skipped };
  }

  function filterNewBackupAssets(rawAssets, existingAssets) {
    const VALID_TYPES = ['Crypto', 'Emas', 'USD', 'Saham', 'Cash', 'Other'];
    // Langkah 8 (tambal E2E backup-restore): tipe aset di data
    // nyata/demo bisa huruf kecil ('emas' dari seed demo langkah
    // 5). Dulu tipe backup 'emas' tidak cocok daftar kapital ->
    // dinormalisasi 'Other', sementara signature aset existing
    // memakai 'emas' mentah, jadi aset yang SAMA selalu dianggap
    // baru dan restore file yang sama minta konfirmasi. Samakan
    // normalisasi di kedua sisi: cocokkan tanpa peduli kapital.
    const normalizeType = (raw) => VALID_TYPES.find(
      (v) => v.toLowerCase() === String(raw || '').trim().toLowerCase()) || 'Other';
    const sigFn = (a) => `${normalizeType(a.type).toLowerCase()}|${String(a.name || '').trim().toLowerCase()}|${String(a.symbol || '').trim().toUpperCase()}`;
    const seen = new Set((Array.isArray(existingAssets) ? existingAssets : []).map(sigFn));
    const added = [];
    let skipped = 0;
    (Array.isArray(rawAssets) ? rawAssets : []).forEach((a) => {
      if (!a || typeof a !== 'object') { skipped += 1; return; }
      const name = String(a.name || '').trim().slice(0, 80);
      if (!name) { skipped += 1; return; }
      const type = normalizeType(a.type);
      const item = {
        name, type,
        symbol: String(a.symbol || '').trim().toUpperCase().slice(0, 16),
        quantity: Math.max(0, Number(a.quantity) || 0),
        buyPrice: Math.max(0, Number(a.buyPrice ?? a.buy_price) || 0),
        value: Math.max(0, Number(a.value) || 0)
      };
      const sig = sigFn(item);
      if (seen.has(sig)) { skipped += 1; return; }
      seen.add(sig);
      added.push(item);
    });
    return { added, skipped };
  }

  function filterNewBackupDebtDueDates(rawDueDates, existingDueDates) {
    if (!rawDueDates || typeof rawDueDates !== 'object' || Array.isArray(rawDueDates)) return { added: {}, skipped: 0 };
    const seen = new Set(Object.keys(existingDueDates && typeof existingDueDates === 'object' ? existingDueDates : {}));
    const added = {};
    let skipped = 0;
    Object.entries(rawDueDates).forEach(([rawKey, rawVal]) => {
      const key = String(rawKey || '').trim().slice(0, 120);
      const val = String(rawVal || '').slice(0, 10);
      if (!key || !/^\d{4}-\d{2}-\d{2}$/.test(val) || seen.has(key)) { skipped += 1; return; }
      seen.add(key);
      added[key] = val;
    });
    return { added, skipped };
  }

  // Langkah 2 Catat Cepat: template dari backup digabung (bukan
  // menimpa) — dedup per isi, dompet dirujuk nama, total dibatasi
  // 24 seperti batas simpan. Entri rusak dilewati + dihitung.
  function filterNewBackupQuickTemplates(rawTemplates, existingTemplates, existingWallets) {
    const walletNameById = new Map((Array.isArray(existingWallets) ? existingWallets : [])
      .map((w) => [String(w && w.id), String((w && w.name) || '').trim().toLowerCase()]));
    const sig = (t, walletName) => [String(t.label || '').trim().toLowerCase(), t.tipe,
      String(t.kategori || '').trim().toLowerCase(),
      t.nominal === null || t.nominal === undefined ? '' : Number(t.nominal),
      String(t.keterangan || '').trim().toLowerCase(), walletName].join('|');
    const seen = new Set((Array.isArray(existingTemplates) ? existingTemplates : [])
      .map((t) => sig(t || {}, walletNameById.get(String(t && t.walletId)) || '')));
    const existingCount = Array.isArray(existingTemplates) ? existingTemplates.length : 0;
    const added = [];
    let skipped = 0;
    (Array.isArray(rawTemplates) ? rawTemplates : []).forEach((raw) => {
      const t = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
      const label = t ? String(t.label || '').trim().slice(0, 60) : '';
      const tipe = t && (t.tipe === 'Pemasukan' || t.tipe === 'Pengeluaran') ? t.tipe : '';
      let nominal = null;
      if (t && t.nominal !== null && t.nominal !== undefined && t.nominal !== '' && Number(t.nominal) !== 0) {
        nominal = Number(t.nominal);
        if (!Number.isFinite(nominal) || nominal <= 0 || nominal > MAX_NOMINAL) nominal = NaN;
      }
      if (!label || !tipe || Number.isNaN(nominal) || existingCount + added.length >= 24) { skipped += 1; return; }
      const clean = {
        id: /^[A-Za-z0-9_-]{1,64}$/.test(String(t.id || '')) ? String(t.id) : '',
        label, tipe,
        kategori: String(t.kategori || '').trim().slice(0, 80) || 'Lainnya',
        nominal,
        keterangan: String(t.keterangan || '').trim().slice(0, 200),
        walletName: String(t.walletName || '').trim().slice(0, 120),
        pinned: Boolean(t.pinned)
      };
      const key = sig(clean, clean.walletName.toLowerCase());
      if (seen.has(key)) { skipped += 1; return; }
      seen.add(key);
      added.push(clean);
    });
    return { added, skipped };
  }

  // Langkah 3 Catat Cepat: aturan kategori dari backup digabung
  // (bukan menimpa) — dedup per isi, dompet dirujuk nama, total
  // dibatasi 50 seperti batas simpan. Entri rusak dilewati+dihitung.
  function filterNewBackupCategoryRules(rawRules, existingRules, existingWallets) {
    const walletNameById = new Map((Array.isArray(existingWallets) ? existingWallets : [])
      .map((w) => [String(w && w.id), String((w && w.name) || '').trim().toLowerCase()]));
    const sig = (r, walletName) => [String(r.keyword || '').trim().toLowerCase(), r.tipe || '',
      String(r.kategori || r.category || '').trim().toLowerCase(), walletName].join('|');
    const seen = new Set((Array.isArray(existingRules) ? existingRules : [])
      .map((r) => sig(r || {}, walletNameById.get(String(r && r.walletId)) || '')));
    const existingCount = Array.isArray(existingRules) ? existingRules.length : 0;
    const added = [];
    let skipped = 0;
    (Array.isArray(rawRules) ? rawRules : []).forEach((raw) => {
      const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
      const keyword = r ? String(r.keyword || '').trim().slice(0, 120) : '';
      const parts = keyword.split('|').map((x) => x.trim()).filter(Boolean);
      const kategori = r ? String(r.kategori || r.category || '').trim().slice(0, 80) : '';
      const tipe = r && (r.tipe === 'Pemasukan' || r.tipe === 'Pengeluaran') ? r.tipe : '';
      if (!parts.length || parts.some((x) => x.length < 2) || parts.length > 8
        || !kategori || existingCount + added.length >= 50) { skipped += 1; return; }
      const clean = {
        id: /^[A-Za-z0-9_-]{1,64}$/.test(String(r.id || '')) ? String(r.id) : '',
        keyword: parts.join('|'), kategori, tipe,
        walletName: String(r.walletName || '').trim().slice(0, 120),
        active: r.active === undefined ? true : Boolean(r.active)
      };
      const key = sig(clean, clean.walletName.toLowerCase());
      if (seen.has(key)) { skipped += 1; return; }
      seen.add(key);
      added.push(clean);
    });
    return { added, skipped };
  }

  // Langkah 4 Catat Cepat: penanda langganan dari backup digabung
  // (bukan menimpa) — dedup per kunci pola, dompet dirujuk nama,
  // total dibatasi 100 seperti batas simpan. Usulan yang ditolak
  // ikut digabung supaya tidak ditawarkan lagi sesudah restore.
  // Entri rusak dilewati + dihitung.
  function filterNewBackupSubscriptionTracker(rawTracker, existingTracker) {
    const existing = existingTracker && typeof existingTracker === 'object' ? existingTracker : {};
    const existingConfirmed = Array.isArray(existing.confirmed) ? existing.confirmed : [];
    const existingDismissed = Array.isArray(existing.dismissed) ? existing.dismissed : [];
    const seen = new Set(existingConfirmed.map((c) => String((c && c.key) || '')));
    const added = [];
    let skipped = 0;
    const raw = rawTracker && typeof rawTracker === 'object' && !Array.isArray(rawTracker) ? rawTracker : null;
    (raw && Array.isArray(raw.confirmed) ? raw.confirmed : []).forEach((entry) => {
      const e = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : null;
      const name = e ? String(e.name || e.keterangan || '').trim().slice(0, 120) : '';
      const kategori = e ? String(e.kategori || '').trim().slice(0, 80) : '';
      const nominal = e ? Number(e.nominal) : NaN;
      const currency = e ? String(e.currency || 'IDR').toUpperCase() : '';
      const frequency = e && ['weekly', 'monthly', 'yearly'].includes(e.frequency) ? e.frequency : '';
      const key = e ? String(e.key || '').trim().slice(0, 240) : '';
      if (!name || !kategori || !key || !frequency ||
          !Number.isFinite(nominal) || nominal <= 0 || nominal > MAX_NOMINAL ||
          !core.isSupportedCurrency(currency) ||
          seen.has(key) || existingConfirmed.length + added.length >= 100) {
        skipped += 1; return;
      }
      seen.add(key);
      const prevNominal = Number(e.prevNominal);
      added.push({
        id: /^[A-Za-z0-9_-]{1,64}$/.test(String(e.id || '')) ? String(e.id) : '',
        key, name,
        keterangan: String(e.keterangan || name).trim().slice(0, 200),
        kategori, nominal,
        prevNominal: Number.isFinite(prevNominal) && prevNominal > 0 && prevNominal !== nominal ? prevNominal : null,
        currency, frequency,
        intervalCount: Math.max(1, Math.min(12, Math.trunc(Number(e.intervalCount) || 1))),
        walletName: String(e.walletName || '').trim().slice(0, 120),
        lastDate: /^\d{4}-\d{2}-\d{2}$/.test(String(e.lastDate || '')) ? String(e.lastDate).slice(0, 10) : '',
        occurrences: Math.max(0, Math.trunc(Number(e.occurrences) || 0))
      });
    });
    const dismissedSeen = new Set(existingDismissed.map(String));
    const newDismissed = [];
    (raw && Array.isArray(raw.dismissed) ? raw.dismissed : []).forEach((k) => {
      const key = String(k || '').trim().slice(0, 240);
      if (!key || dismissedSeen.has(key) || seen.has(key)) return;
      dismissedSeen.add(key);
      newDismissed.push(key);
    });
    return { added, skipped, newDismissed: newDismissed.slice(-200) };
  }

  // Langkah 5 Catat Cepat: pengaturan zakat dari backup hanya
  // mengisi akun yang belum punya pengaturan zakat berarti —
  // harga emas/haul pengguna saat ini tidak pernah ditimpa
  // (pola kurs manual). Nilai rusak dilewati + dihitung.
  function zakatSettingsMeaningful(s) {
    if (!s || typeof s !== 'object') return false;
    const maal = s.maal && typeof s.maal === 'object' ? s.maal : {};
    return Number(s.goldPricePerGram) > 0 || Number(s.silverPricePerGram) > 0
      || Boolean(s.haulDate) || Number(s.basicNeeds) > 0
      || Number(maal.extraGoldGrams) > 0 || Number(maal.silverGrams) > 0
      || Number(maal.receivables) > 0 || Number(maal.dueDebts) > 0;
  }
  function filterNewBackupZakatSettings(rawSettings, existingSettings) {
    const raw = rawSettings && typeof rawSettings === 'object' && !Array.isArray(rawSettings)
      ? rawSettings : null;
    if (!raw || !zakatSettingsMeaningful(raw)) return { added: null, skipped: 0 };
    if (zakatSettingsMeaningful(existingSettings)) return { added: null, skipped: 1 };
    const price = (v) => {
      if (v === undefined || v === null || v === '' || v === 0) return null;
      const n = Number(v);
      return Number.isFinite(n) && n > 0 && n <= MAX_NOMINAL ? Math.round(n) : undefined;
    };
    const amount = (v) => {
      if (v === undefined || v === null || v === '') return 0;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 && n <= MAX_NOMINAL ? Math.round(n) : undefined;
    };
    const grams = (v) => {
      if (v === undefined || v === null || v === '') return 0;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 && n <= 1000000 ? Math.round(n * 1000) / 1000 : undefined;
    };
    const maalRaw = raw.maal && typeof raw.maal === 'object' && !Array.isArray(raw.maal) ? raw.maal : {};
    const clean = {
      goldPricePerGram: price(raw.goldPricePerGram),
      silverPricePerGram: price(raw.silverPricePerGram),
      incomeMode: raw.incomeMode === 'net' ? 'net' : (raw.incomeMode === 'gross' || raw.incomeMode === undefined ? 'gross' : undefined),
      basicNeeds: amount(raw.basicNeeds),
      haulDate: raw.haulDate === undefined || raw.haulDate === null || raw.haulDate === ''
        ? '' : (validBackupDate(String(raw.haulDate).slice(0, 10)) ? String(raw.haulDate).slice(0, 10) : undefined),
      haulReminder: Boolean(raw.haulReminder),
      maal: {
        includeWallets: maalRaw.includeWallets === undefined ? true : Boolean(maalRaw.includeWallets),
        includeAssets: maalRaw.includeAssets === undefined ? true : Boolean(maalRaw.includeAssets),
        extraGoldGrams: grams(maalRaw.extraGoldGrams),
        silverGrams: grams(maalRaw.silverGrams),
        receivables: amount(maalRaw.receivables),
        dueDebts: amount(maalRaw.dueDebts)
      }
    };
    const invalid = clean.goldPricePerGram === undefined || clean.silverPricePerGram === undefined
      || clean.incomeMode === undefined || clean.basicNeeds === undefined || clean.haulDate === undefined
      || Object.values(clean.maal).some((v) => v === undefined);
    if (invalid) return { added: null, skipped: 1 };
    return { added: clean, skipped: 0 };
  }

  // Langkah 6 Catat Cepat: pengingat opt-in dari backup hanya
  // mengisi akun yang belum menyalakan pengingat apa pun —
  // pilihan opt-in akun saat ini tidak pernah ditimpa, dan
  // backup tanpa pengingat menyala tidak mengubah apa pun.
  // Nilai rusak dilewati + dihitung.
  function reminderSettingsAnyOn(s) {
    return Boolean(s && typeof s === 'object'
      && (s.weeklySummary || s.billReminder || s.gentleNudge || s.haulTelegram));
  }
  function filterNewBackupReminderSettings(rawSettings, existingSettings) {
    const raw = rawSettings && typeof rawSettings === 'object' && !Array.isArray(rawSettings)
      ? rawSettings : null;
    if (!raw || !reminderSettingsAnyOn(raw)) return { added: null, skipped: 0 };
    if (reminderSettingsAnyOn(existingSettings)) return { added: null, skipped: 1 };
    const hours = [7, 12, 17, 19, 21];
    const boolOk = ['weeklySummary', 'billReminder', 'gentleNudge', 'haulTelegram']
      .every((k) => raw[k] === undefined || typeof raw[k] === 'boolean');
    const hourOk = raw.hourWib === undefined || hours.includes(Number(raw.hourWib));
    const langOk = raw.lang === undefined || raw.lang === 'id' || raw.lang === 'en';
    if (!boolOk || !hourOk || !langOk) return { added: null, skipped: 1 };
    return {
      added: {
        weeklySummary: Boolean(raw.weeklySummary),
        billReminder: Boolean(raw.billReminder),
        gentleNudge: Boolean(raw.gentleNudge),
        haulTelegram: Boolean(raw.haulTelegram),
        hourWib: raw.hourWib === undefined ? 19 : Number(raw.hourWib),
        lang: raw.lang === 'en' ? 'en' : 'id'
      },
      skipped: 0
    };
  }

  // Gelombang 2 v3.28: ikon/emoji kategori — hanya nama kategori yang
  // BELUM punya pilihan di akun ini (pilihan akun tidak ditimpa).
  // Validasi lewat FinancePro.normalizeCategoryIcons (daftar ikon +
  // aturan emoji yang sama dengan simpan biasa).
  function filterNewBackupCategoryIcons(rawIcons, existingIcons) {
    const fp = (typeof module !== 'undefined' && module.exports) ? require('./finance-pro.js') : root.FinancePro;
    const added = { pengeluaran: {}, pemasukan: {} };
    let count = 0;
    let skipped = 0;
    if (!fp || typeof fp.normalizeCategoryIcons !== 'function') return { added, count, skipped };
    const incoming = fp.normalizeCategoryIcons(rawIcons).icons;
    const current = fp.normalizeCategoryIcons(existingIcons).icons;
    ['pengeluaran', 'pemasukan'].forEach((type) => {
      Object.keys(incoming[type]).forEach((name) => {
        if (current[type][name]) { skipped += 1; return; }
        added[type][name] = incoming[type][name];
        count += 1;
      });
    });
    return { added, count, skipped };
  }

  // v3.29: gram per target emas. Id goal di backup tidak berlaku di
  // akun tujuan (restore membuat goal baru), jadi entri dibawa lewat
  // tanda tangan yang SAMA dengan filterNewBackupGoals (nama + nominal
  // target) dan hanya untuk goal yang benar-benar baru dari restore
  // ini — pemetaan goal yang sudah ada di akun tidak disentuh.
  // Validasi lewat FinancePro.normalizeGoalGoldGrams (aturan simpan).
  function filterNewBackupGoalGoldGrams(rawMap, rawGoals, addedGoals) {
    const fp = (typeof module !== 'undefined' && module.exports) ? require('./finance-pro.js') : root.FinancePro;
    const added = [];
    let skipped = 0;
    if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return { added, skipped };
    if (!fp || typeof fp.normalizeGoalGoldGrams !== 'function') return { added, skipped: Object.keys(rawMap).length };
    const clean = fp.normalizeGoalGoldGrams(rawMap).map;
    skipped += Math.max(0, Object.keys(rawMap).length - Object.keys(clean).length);
    const sig = (name, amount) => `${String(name || '').trim().slice(0, 80).toLowerCase()}|${(Number(amount) || 0).toFixed(2)}`;
    const addedSigs = new Set((Array.isArray(addedGoals) ? addedGoals : []).map((g) => sig(g.name, g.targetAmount)));
    const goalById = new Map();
    (Array.isArray(rawGoals) ? rawGoals : []).forEach((g) => {
      if (g && typeof g === 'object' && g.id !== undefined && g.id !== null) goalById.set(String(g.id), g);
    });
    const used = new Set();
    Object.keys(clean).forEach((id) => {
      const g = goalById.get(id);
      const key = g ? sig(g.name, g.targetAmount) : '';
      if (!g || !addedSigs.has(key) || used.has(key)) { skipped += 1; return; }
      used.add(key);
      added.push({ name: String(g.name).trim().slice(0, 80), targetAmount: Number(g.targetAmount), entry: clean[id] });
    });
    return { added, skipped };
  }

  function financePro() {
    return (typeof module !== 'undefined' && module.exports) ? require('./finance-pro.js') : root.FinancePro;
  }
  const lowerName = (v) => String(v || '').trim().toLowerCase();
  const ownKey = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

  // v3.40: minimal bayar/bunga dompet kredit (creditWalletMeta). Id
  // dompet di backup tidak berlaku di akun tujuan, jadi entri dibawa
  // lewat NAMA dompet hasil pemetaan restore (resolveBackupWalletName,
  // aturan yang sama dengan transaksi) dan baru dipetakan ke id dompet
  // akun ini sesudah restore utama (planCreditWalletMetaPatches).
  // Dompet yang sudah punya pengaturan tidak ditimpa. Entri yang
  // dompetnya tidak ada di backup maupun akun ini dilewati dan dihitung
  // terpisah (unmapped) supaya ringkasan restore jujur. Tiap entri
  // divalidasi strict (aturan api_saveCreditWalletMeta).
  function filterNewBackupCreditWalletMeta(rawMap, walletNameByOldId, existingWallets, existingMeta) {
    const fp = financePro();
    const added = [];
    let skipped = 0;
    let unmapped = 0;
    if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return { added, skipped, unmapped };
    if (!fp || typeof fp.normalizeCreditWalletMeta !== 'function') return { added, skipped: Object.keys(rawMap).length, unmapped };
    const wallets = Array.isArray(existingWallets) ? existingWallets : [];
    const current = fp.normalizeCreditWalletMeta(existingMeta).map;
    const usedNames = new Set();
    Object.keys(rawMap).forEach((oldId) => {
      const res = fp.normalizeCreditWalletMeta({ [oldId]: rawMap[oldId] }, { strict: true });
      if (res.errors.length || !res.map[oldId]) { skipped += 1; return; }
      const name = resolveBackupWalletName(oldId, walletNameByOldId, wallets);
      if (!name) { skipped += 1; unmapped += 1; return; }
      const key = lowerName(name);
      const existingWallet = wallets.find((w) => lowerName(w && w.name) === key);
      if ((existingWallet && ownKey(current, String(existingWallet.id))) || usedNames.has(key)) { skipped += 1; return; }
      usedNames.add(key);
      added.push({ walletName: name.slice(0, 80), entry: res.map[oldId] });
    });
    return { added, skipped, unmapped };
  }

  // Sesudah restore utama: nama dompet -> id dompet akun ini, lalu
  // patch dibangun satu per satu di atas peta terkini selama peta
  // gabungannya lolos validasi strict (batas 50 entri / 8 KB). Yang
  // tidak menemukan dompet, sudah punya pengaturan, atau melewati
  // batas dihitung skipped.
  function planCreditWalletMetaPatches(items, wallets, currentMeta) {
    const fp = financePro();
    const list = Array.isArray(items) ? items : [];
    if (!fp || typeof fp.applyCreditMetaPatches !== 'function') return { patches: [], skipped: list.length, map: {} };
    const idByName = new Map((Array.isArray(wallets) ? wallets : [])
      .filter((w) => w && w.id)
      .map((w) => [lowerName(w.name), String(w.id)]));
    let map = fp.normalizeCreditWalletMeta(currentMeta).map;
    const patches = [];
    let skipped = 0;
    list.forEach((item) => {
      const id = item ? idByName.get(lowerName(item.walletName)) : '';
      if (!id || ownKey(map, id)) { skipped += 1; return; }
      const patch = { walletId: id, entry: item.entry };
      const next = fp.applyCreditMetaPatches(map, [patch]);
      if (fp.normalizeCreditWalletMeta(next, { strict: true }).errors.length) { skipped += 1; return; }
      map = next;
      patches.push(patch);
    });
    return { patches, skipped, map };
  }

  // Restore hanya menambahkan daftar baru. Periksa ulang setelah pemulihan data utama.
  function filterNewBackupShoppingPlans(rawMap, existingPlans) {
    const fp = financePro();
    const added = [];
    let skipped = 0;
    if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return { added, skipped };
    if (!fp || typeof fp.normalizeShoppingPlans !== 'function') return { added, skipped: Object.keys(rawMap).length };
    const current = fp.normalizeShoppingPlans(existingPlans).map;
    const names = new Set(Object.keys(current).map((id) => lowerName(current[id].name)));
    Object.keys(rawMap).forEach((id) => {
      const res = fp.normalizeShoppingPlans({ [id]: rawMap[id] }, { strict: true });
      if (res.errors.length || !res.map[id]) { skipped += 1; return; }
      const key = lowerName(res.map[id].name);
      if (ownKey(current, id) || names.has(key)) { skipped += 1; return; }
      names.add(key);
      added.push({ planId: id, plan: res.map[id] });
    });
    return { added, skipped };
  }

  // Sesudah restore utama: cek ulang terhadap peta belanja terkini
  // (id/nama yang sudah ada dilewati) dan batas 20 daftar / 32 KB.
  function planShoppingPlanPatches(items, currentPlans) {
    const fp = financePro();
    const list = Array.isArray(items) ? items : [];
    if (!fp || typeof fp.applyShoppingPatches !== 'function') return { patches: [], skipped: list.length, map: {} };
    let map = fp.normalizeShoppingPlans(currentPlans).map;
    const names = new Set(Object.keys(map).map((id) => lowerName(map[id].name)));
    const patches = [];
    let skipped = 0;
    list.forEach((item) => {
      if (!item || !item.planId || !item.plan) { skipped += 1; return; }
      const key = lowerName(item.plan.name);
      if (ownKey(map, item.planId) || names.has(key)) { skipped += 1; return; }
      const candidate = fp.normalizeShoppingPatch({ planId: item.planId, plan: item.plan });
      if (candidate.errors.length || !candidate.patches[0]?.plan) { skipped += 1; return; }
      // Restore hanya menambah daftar. Jangan pernah menyalin baseHash dari cadangan.
      const patch = { planId: item.planId, plan: candidate.patches[0].plan };
      const next = fp.applyShoppingPatches(map, [patch]);
      if (fp.normalizeShoppingPlans(next, { strict: true }).errors.length) { skipped += 1; return; }
      map = next;
      names.add(key);
      patches.push(patch);
    });
    return { patches, skipped, map };
  }
  // v3.40: pelacak arisan (arisanGroups). Hanya grup yang BELUM ada di
  // akun ini (dicocokkan lewat id atau nama, tanpa beda huruf besar)
  // yang ditambahkan; grup yang ada tidak pernah ditimpa. Tiap grup
  // divalidasi strict (aturan api_saveArisanGroups).
  function filterNewBackupArisanGroups(rawMap, existingGroups) {
    const fp = financePro();
    const added = [];
    let skipped = 0;
    if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return { added, skipped };
    if (!fp || typeof fp.normalizeArisanGroups !== 'function') return { added, skipped: Object.keys(rawMap).length };
    const current = fp.normalizeArisanGroups(existingGroups).map;
    const names = new Set(Object.keys(current).map((id) => lowerName(current[id].name)));
    Object.keys(rawMap).forEach((id) => {
      const res = fp.normalizeArisanGroups({ [id]: rawMap[id] }, { strict: true });
      if (res.errors.length || !res.map[id]) { skipped += 1; return; }
      const key = lowerName(res.map[id].name);
      if (ownKey(current, id) || names.has(key)) { skipped += 1; return; }
      names.add(key);
      added.push({ groupId: id, group: res.map[id] });
    });
    return { added, skipped };
  }

  // Sesudah restore utama: cek ulang terhadap peta arisan terkini
  // (id/nama yang sudah ada dilewati) dan batas 20 grup / 32 KB.
  function planArisanGroupPatches(items, currentGroups) {
    const fp = financePro();
    const list = Array.isArray(items) ? items : [];
    if (!fp || typeof fp.applyArisanPatches !== 'function') return { patches: [], skipped: list.length, map: {} };
    let map = fp.normalizeArisanGroups(currentGroups).map;
    const names = new Set(Object.keys(map).map((id) => lowerName(map[id].name)));
    const patches = [];
    let skipped = 0;
    list.forEach((item) => {
      if (!item || !item.groupId || !item.group) { skipped += 1; return; }
      const key = lowerName(item.group.name);
      if (ownKey(map, item.groupId) || names.has(key)) { skipped += 1; return; }
      const candidate = fp.normalizeArisanPatch({ groupId: item.groupId, group: item.group });
      if (candidate.errors.length || !candidate.patches[0]?.group) { skipped += 1; return; }
      // Restore hanya menambah grup. Jangan pernah menyalin baseHash dari cadangan.
      const patch = { groupId: item.groupId, group: candidate.patches[0].group };
      const next = fp.applyArisanPatches(map, [patch]);
      if (fp.normalizeArisanGroups(next, { strict: true }).errors.length) { skipped += 1; return; }
      map = next;
      names.add(key);
      patches.push(patch);
    });
    return { patches, skipped, map };
  }

  function prepareBackupRestorePayload(backupObj, existingData) {
    const empty = {
      valid: false,
      newTransactions: [], skippedTransactions: 0,
      newBudgets: [], skippedBudgets: 0,
      newGoals: [], skippedGoals: 0,
      newCategories: [], skippedCategories: 0,
      newWallets: [], skippedWallets: 0,
      walletNameByOldId: {},
      newRecurring: [], skippedRecurring: 0,
      newAssets: [], skippedAssets: 0,
      newDebtDueDates: {}, skippedDebtDueDates: 0,
      newTransfers: [], skippedTransfers: 0, unmappedTransfers: [],
      newEntities: [], skippedEntities: 0,
      newCurrencyRates: {},
      newQuickTemplates: [], skippedQuickTemplates: 0,
      newCategoryRules: [], skippedCategoryRules: 0,
      newSubscriptionConfirmed: [], skippedSubscriptionConfirmed: 0,
      newSubscriptionDismissed: [],
      newZakatSettings: null, skippedZakatSettings: 0,
      newReminderSettings: null, skippedReminderSettings: 0,
      newGoalGoldGrams: [], skippedGoalGoldGrams: 0,
      newCreditWalletMeta: [], skippedCreditWalletMeta: 0, unmappedCreditWalletMeta: 0,
      newShoppingPlans: [], skippedShoppingPlans: 0,
      newArisanGroups: [], skippedArisanGroups: 0,
      unmappedTransactions: []
    };
    if (!backupObj || typeof backupObj !== 'object') return empty;

    const src = (backupObj.data && typeof backupObj.data === 'object') ? backupObj.data : backupObj;
    const backupVersion = src.schemaVersion ?? backupObj.schemaVersion;
    if (backupVersion !== undefined && backupVersion !== PERSONAL_BACKUP_SCHEMA_VERSION) {
      return { ...empty, error: 'Versi skema backup tidak didukung. Gunakan versi aplikasi yang sesuai.' };
    }
    const rawTx = Array.isArray(src.transactions) ? src.transactions : (Array.isArray(src.transaksi) ? src.transaksi : null);
    const rawBudgets = Array.isArray(src.budgets) ? src.budgets : null;
    const rawGoals = Array.isArray(src.goals) ? src.goals : null;
    const rawCategories = (src.categories && typeof src.categories === 'object' && !Array.isArray(src.categories)) ? src.categories : null;
    const rawWallets = Array.isArray(src.wallets) ? src.wallets : null;
    const rawRecurring = Array.isArray(src.recurring) ? src.recurring : null;
    const rawAssets = Array.isArray(src.assets) ? src.assets : null;
    const rawDueDates = (src.debtDueDates && typeof src.debtDueDates === 'object' && !Array.isArray(src.debtDueDates)) ? src.debtDueDates : null;
    const rawTransfers = Array.isArray(src.transfers) ? src.transfers : null;
    const rawEntities = src.entities ? src.entities : null;
    const rawQuickTemplates = Array.isArray(src.quickTemplates) ? src.quickTemplates : null;
    const rawCategoryRules = Array.isArray(src.categoryRules) ? src.categoryRules : null;
    const rawSubscriptionTracker = (src.subscriptionTracker && typeof src.subscriptionTracker === 'object' && !Array.isArray(src.subscriptionTracker))
      ? src.subscriptionTracker : null;
    const rawZakatSettings = (src.zakatSettings && typeof src.zakatSettings === 'object' && !Array.isArray(src.zakatSettings))
      ? src.zakatSettings : null;
    const rawReminderSettings = (src.reminderSettings && typeof src.reminderSettings === 'object' && !Array.isArray(src.reminderSettings))
      ? src.reminderSettings : null;
    const rawShoppingPlans = (src.shoppingPlans && typeof src.shoppingPlans === 'object' && !Array.isArray(src.shoppingPlans))
      ? src.shoppingPlans : null;
    const rawArisanGroups = (src.arisanGroups && typeof src.arisanGroups === 'object' && !Array.isArray(src.arisanGroups))
      ? src.arisanGroups : null;
    if (!rawTx && !rawBudgets && !rawGoals && !rawCategories && !rawWallets && !rawRecurring && !rawAssets && !rawDueDates && !rawTransfers && !rawEntities && !rawQuickTemplates && !rawCategoryRules && !rawSubscriptionTracker && !rawZakatSettings && !rawReminderSettings && !rawShoppingPlans && !rawArisanGroups) return empty;

    // Do not turn an unsupported legacy opening balance into zero.
    if ((rawWallets || []).some(w => Number(w?.openingBalance ?? w?.opening_balance ?? 0) < 0)) return { ...empty, error: 'Backup memiliki saldo awal negatif. Restore dibatalkan agar nilai histori tidak berubah.' };
    const existing = existingData && typeof existingData === 'object' ? existingData : {};
    const existingTxList = Array.isArray(existing.transactions)
      ? existing.transactions
      : (Array.isArray(existing.transaksi) ? existing.transaksi : []);
    const existingWallets = Array.isArray(existing.wallets) ? existing.wallets : [];
    const existingTransfers = Array.isArray(existing.transfers) ? existing.transfers : [];
    // Dompet dulu: pemetaannya dibutuhkan transaksi & transfer (§2).
    let walletRes, budgetRes, recRes, txRes;
    try {
      walletRes = filterNewBackupWallets(rawWallets, existingWallets);
      budgetRes = filterNewBackupBudgets(rawBudgets, existing.budgets);
      recRes = filterNewBackupRecurring(rawRecurring, existing.recurring);
      const targetWallets = existingWallets.concat(walletRes.added);
      txRes = filterNewBackupTransactions(rawTx, existingTxList, walletRes.walletNameByOldId, existingWallets, targetWallets);
    } catch (err) {
      return { ...empty, error: err.message };
    }
    const goalRes = filterNewBackupGoals(rawGoals, existing.goals);
    const catRes = filterNewBackupCategories(rawCategories, existing.categories);
    const assetRes = filterNewBackupAssets(rawAssets, existing.assets);
    const dueRes = filterNewBackupDebtDueDates(rawDueDates, existing.debtDueDates);
    let transferRes;
    try {
      transferRes = filterNewBackupTransfers(rawTransfers, existingTransfers, walletRes.walletNameByOldId, existingWallets, existingWallets.concat(walletRes.added));
    } catch (err) {
      return { ...empty, error: err.message };
    }
    // Kurs manual dari backup hanya mengisi mata uang yang belum
    // punya kurs di akun ini — kurs pengguna saat ini tidak ditimpa.
    const backupRates = core.normalizeManualRates(src.currencyRates);
    const existingRates = core.normalizeManualRates(existing.currencyRates);
    const newCurrencyRates = {};
    Object.keys(backupRates).forEach((code) => {
      if (!existingRates[code]) newCurrencyRates[code] = backupRates[code];
    });
    const entityRes = filterNewBackupEntities(rawEntities, existing.entities);
    const tplRes = filterNewBackupQuickTemplates(rawQuickTemplates, existing.quickTemplates, existingWallets);
    const ruleRes = filterNewBackupCategoryRules(rawCategoryRules, existing.categoryRules, existingWallets);
    const subRes = filterNewBackupSubscriptionTracker(rawSubscriptionTracker, existing.subscriptionTracker);
    const zakatRes = filterNewBackupZakatSettings(rawZakatSettings, existing.zakatSettings);
    const reminderRes = filterNewBackupReminderSettings(rawReminderSettings, existing.reminderSettings);
    const iconRes = filterNewBackupCategoryIcons(src.categoryIcons, existing.categoryIcons);
    const goldRes = filterNewBackupGoalGoldGrams(src.goalGoldGrams, rawGoals, goalRes.added);
    const creditRes = filterNewBackupCreditWalletMeta(src.creditWalletMeta, walletRes.walletNameByOldId, existingWallets, existing.creditWalletMeta);
    const shoppingRes = filterNewBackupShoppingPlans(rawShoppingPlans, existing.shoppingPlans);
    const arisanRes = filterNewBackupArisanGroups(rawArisanGroups, existing.arisanGroups);
    // Transaksi yang dompetnya tidak dapat dipetakan: restore harus
    // DIBATALKAN (§2) — jangan alihkan diam-diam ke dompet pertama.
    // Nama dompet lama yang hilang dicatat untuk ditampilkan ke user.
    const unmappedTransactions = txRes.added
      .filter((t) => t.walletId && !t.walletName)
      .map((t) => ({
        tanggal: t.tanggal, kategori: t.kategori, nominal: t.nominal,
        oldWalletName: String(walletRes.walletNameByOldId[String(t.walletId)] || t.walletId)
      }));
    const mappedTransactions = txRes.added.filter((t) => !t.walletId || t.walletName);

    return {
      valid: true,
      newTransactions: mappedTransactions, skippedTransactions: txRes.skipped + unmappedTransactions.length,
      newBudgets: budgetRes.added, skippedBudgets: budgetRes.skipped,
      newGoals: goalRes.added, skippedGoals: goalRes.skipped,
      newCategories: catRes.added, skippedCategories: catRes.skipped,
      newWallets: walletRes.added, skippedWallets: walletRes.skipped,
      walletNameByOldId: walletRes.walletNameByOldId,
      newRecurring: recRes.added, skippedRecurring: recRes.skipped,
      newAssets: assetRes.added, skippedAssets: assetRes.skipped,
      newDebtDueDates: dueRes.added, skippedDebtDueDates: dueRes.skipped,
      newTransfers: transferRes.added, skippedTransfers: transferRes.skipped,
      unmappedTransfers: transferRes.unmapped,
      newEntities: entityRes.added, skippedEntities: entityRes.skipped,
      newCurrencyRates,
      newQuickTemplates: tplRes.added, skippedQuickTemplates: tplRes.skipped,
      newCategoryRules: ruleRes.added, skippedCategoryRules: ruleRes.skipped,
      newSubscriptionConfirmed: subRes.added, skippedSubscriptionConfirmed: subRes.skipped,
      newSubscriptionDismissed: subRes.newDismissed,
      newZakatSettings: zakatRes.added, skippedZakatSettings: zakatRes.skipped,
      newReminderSettings: reminderRes.added, skippedReminderSettings: reminderRes.skipped,
      newCategoryIcons: iconRes.count ? iconRes.added : null, newCategoryIconCount: iconRes.count, skippedCategoryIcons: iconRes.skipped,
      newGoalGoldGrams: goldRes.added, skippedGoalGoldGrams: goldRes.skipped,
      newCreditWalletMeta: creditRes.added, skippedCreditWalletMeta: creditRes.skipped, unmappedCreditWalletMeta: creditRes.unmapped,
      newShoppingPlans: shoppingRes.added, skippedShoppingPlans: shoppingRes.skipped,
      newArisanGroups: arisanRes.added, skippedArisanGroups: arisanRes.skipped,
      unmappedTransactions
    };
  }

  const restoreApi = {
    prepareBackupRestorePayload,
    filterNewBackupSubscriptionTracker, filterNewBackupZakatSettings, filterNewBackupReminderSettings,
    filterNewBackupTransactions, filterNewBackupTransfers, filterNewBackupEntities,
    filterNewBackupWallets, filterNewBackupCategoryIcons, filterNewBackupGoalGoldGrams,
    filterNewBackupCreditWalletMeta, planCreditWalletMetaPatches,
    filterNewBackupShoppingPlans, planShoppingPlanPatches,
    filterNewBackupArisanGroups, planArisanGroupPatches,
    resolveBackupWalletName, MAX_NOMINAL, PERSONAL_BACKUP_SCHEMA_VERSION
  };
  root.FinanceAnalysisRestore = restoreApi;
  if (root.FinanceAnalysisBackup) Object.assign(root.FinanceAnalysisBackup, restoreApi);
  if (root.FinanceAnalysis) Object.assign(root.FinanceAnalysis, restoreApi);
  if (typeof module !== 'undefined' && module.exports) module.exports = restoreApi;
})(typeof window !== 'undefined' ? window : globalThis);
