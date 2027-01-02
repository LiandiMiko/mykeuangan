// @depends-on: error-messages.js, ui-state.js, finance-analysis-restore.js
/* global DB, FinanceAnalysis, sessionUser, Swal, callServer, refreshFromServer, formatRupiah, _origFormatRupiah, escapeHtmlJS, renderHtml, getSwalClass, showActionError, getFilteredReportTransactions, walletName, localToday, t, toUserErrorMessage */
/* ============================================================
   FEATURES — EXCEL EXPORT, JSON BACKUP/RESTORE & PRINT STATEMENT
   ============================================================ */
(function (root) {
  'use strict';

  const PERSONAL_BACKUP_SCHEMA_VERSION = root.FinanceAnalysisBackup?.PERSONAL_BACKUP_SCHEMA_VERSION ?? 2;

  function downloadOrShareText(content, filename, mimeType) {
    if (typeof root.saveOrShareFile === 'function') {
      root.saveOrShareFile(content, filename, mimeType);
      return;
    }
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  // Gelombang 4 (R18): dipindah ke lingkup IIFE (dulu bersarang di
  // exportExcel sehingga tidak bisa diuji) + aturan yang sama dengan
  // csvEscapeCell: spasi di depan pemicu dan | % juga disanitasi.
  function safeExcelCell(val) {
    const s = String(val == null ? '' : val);
    return escapeHtmlJS(/^\s*[=+\-@|%]/.test(s) ? ("'" + s) : s);
  }

  function exportExcel() {
    const { txs, period } = getFilteredReportTransactions();
    if (!txs.length) {
      Swal.fire({ icon: 'warning', title: 'Kosong', text: 'Tidak ada data untuk diekspor', customClass: { popup: getSwalClass() } });
      return;
    }
    const rowsXml = txs.map((r) => `
      <Row>
        <Cell><Data ss:Type="String">${safeExcelCell(r.tanggal)}</Data></Cell>
        <Cell><Data ss:Type="String">${safeExcelCell(r.tipe)}</Data></Cell>
        <Cell><Data ss:Type="String">${safeExcelCell(r.kategori)}</Data></Cell>
        <Cell><Data ss:Type="Number">${Number(r.nominal) || 0}</Data></Cell>
        <Cell><Data ss:Type="String">${safeExcelCell(r.keterangan || '')}</Data></Cell>
        <Cell><Data ss:Type="String">${safeExcelCell(walletName(r.walletId))}</Data></Cell>
      </Row>`).join('');

    const xmlDoc = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Worksheet ss:Name="Laporan">
    <Table>
      <Row>
        <Cell><Data ss:Type="String">Tanggal</Data></Cell>
        <Cell><Data ss:Type="String">Tipe</Data></Cell>
        <Cell><Data ss:Type="String">Kategori</Data></Cell>
        <Cell><Data ss:Type="String">Nominal (IDR)</Data></Cell>
        <Cell><Data ss:Type="String">Catatan</Data></Cell>
        <Cell><Data ss:Type="String">Dompet</Data></Cell>
      </Row>${rowsXml}
    </Table>
  </Worksheet>
</Workbook>`;

    downloadOrShareText('\ufeff' + xmlDoc, `Laporan_Keuangan_${sessionUser}_${period || 'All'}.xml`, 'application/xml;charset=utf-8');
  }

  const ENCRYPTED_BACKUP_FORMAT = 'mykeuguech-encrypted-backup-v1';
  // Wave 3.5 §8: PBKDF2 600.000 iterasi (OWASP) & kata sandi min 12.
  // BACK-COMPAT: decrypt memakai env.iterations (backup lama 150.000
  // tetap terbuka); hanya backup BARU yang ditulis dengan 600.000.
  const BACKUP_PBKDF2_ITERATIONS = 600000;
  const BACKUP_LEGACY_PBKDF2_ITERATIONS = 150000;
  const BACKUP_MIN_PASSWORD_LENGTH = 12;

  function bytesToB64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function b64ToBytes(b64) {
    const bin = atob(String(b64 || ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function deriveBackupAesKey(password, saltBytes, usages, iterations) {
    const subtle = root.crypto && root.crypto.subtle;
    if (!subtle) throw new Error('Web Crypto AES-GCM tidak tersedia pada perangkat ini.');
    const keyMat = await subtle.importKey('raw', new TextEncoder().encode(String(password || '')), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey(
      { name: 'PBKDF2', salt: saltBytes, iterations: Number(iterations) > 0 ? Number(iterations) : BACKUP_PBKDF2_ITERATIONS, hash: 'SHA-256' },
      keyMat,
      { name: 'AES-GCM', length: 256 },
      false,
      usages
    );
  }

  async function encryptBackupPayload(snapshot, password) {
    const pass = String(password || '');
    if (pass.length < BACKUP_MIN_PASSWORD_LENGTH) throw new Error('Kata sandi enkripsi minimal 12 karakter.');
    const salt = new Uint8Array(16);
    const iv = new Uint8Array(12);
    root.crypto.getRandomValues(salt);
    root.crypto.getRandomValues(iv);
    const key = await deriveBackupAesKey(pass, salt, ['encrypt']);
    const cipherBuf = await root.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(snapshot)));
    return {
      format: ENCRYPTED_BACKUP_FORMAT,
      kdf: 'PBKDF2-SHA256',
      iterations: BACKUP_PBKDF2_ITERATIONS,
      salt: bytesToB64(salt),
      iv: bytesToB64(iv),
      ciphertext: bytesToB64(new Uint8Array(cipherBuf))
    };
  }

  async function decryptBackupPayload(envelope, password) {
    const env = envelope && typeof envelope === 'object' ? envelope : {};
    if (env.format !== ENCRYPTED_BACKUP_FORMAT) throw new Error('Format backup terenkripsi tidak dikenali.');
    const pass = String(password || '');
    if (!pass) throw new Error('Kata sandi diperlukan untuk mendekripsi backup.');
    const salt = b64ToBytes(env.salt);
    const iv = b64ToBytes(env.iv);
    const cipherBytes = b64ToBytes(env.ciphertext);
    // Backup lama (150.000 iterasi) tetap bisa dibuka: pakai iterasi yang
    // tercatat di envelope; hanya envelope tanpa catatan yang jatuh ke 150.000.
    const iterations = Number(env.iterations) > 0 ? Number(env.iterations) : BACKUP_LEGACY_PBKDF2_ITERATIONS;
    const key = await deriveBackupAesKey(pass, salt, ['decrypt'], iterations);
    const plainBuf = await root.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
    return JSON.parse(new TextDecoder().decode(plainBuf));
  }

  function personalSnapshot() {
    return {
      exportedAt: new Date().toISOString(),
      schemaVersion: PERSONAL_BACKUP_SCHEMA_VERSION,
      scope: 'personal',
      user: sessionUser,
      currentPeriod: DB.currentPeriod,
      payrollDay: DB.payrollDay,
      wallets: DB.wallets || [],
      transfers: DB.transfers || [],
      categories: DB.categories || {},
      entities: DB.entities || {},
      assets: DB.assets || [],
      budgets: DB.budgets || [],
      goals: DB.goals || [],
      recurring: DB.recurring || [],
      debtDueDates: DB.debtDueDates || {},
      // Langkah 2 Catat Cepat: template ikut backup; dompet dirujuk
      // nama supaya restore lintas akun tetap benar.
      quickTemplates: (DB.quickTemplates || []).map((tpl) => Object.assign({}, tpl, {
        walletName: ((DB.wallets || []).find((w) => String(w.id) === String(tpl.walletId)) || {}).name || ''
      })),
      // Langkah 3 Catat Cepat: aturan kategori ikut backup; dompet
      // dirujuk nama supaya restore lintas akun tetap benar.
      categoryRules: (DB.categoryRules || []).map((rule) => Object.assign({}, rule, {
        walletName: ((DB.wallets || []).find((w) => String(w.id) === String(rule.walletId)) || {}).name || ''
      })),
      // Langkah 4 Catat Cepat: penanda langganan ikut backup;
      // dompet dirujuk nama supaya restore lintas akun tetap benar.
      subscriptionTracker: {
        confirmed: ((DB.subscriptionTracker && DB.subscriptionTracker.confirmed) || []).map((c) => Object.assign({}, c, {
          walletName: ((DB.wallets || []).find((w) => String(w.id) === String(c.walletId)) || {}).name || ''
        })),
        dismissed: ((DB.subscriptionTracker && DB.subscriptionTracker.dismissed) || []).slice()
      },
      // Langkah 5 Catat Cepat: pengaturan zakat ikut backup
      // (harga emas manual, bruto/neto, haul, input maal).
      zakatSettings: DB.zakatSettings || null,
      // Langkah 6 Catat Cepat: pengingat opt-in ikut backup;
      // restore hanya mengisi akun yang belum menyalakan apa pun.
      reminderSettings: DB.reminderSettings || null,
      // Gelombang 2 v3.28: ikon/emoji kategori pilihan pengguna ikut
      // backup; restore hanya mengisi kategori yang belum punya pilihan.
      categoryIcons: DB.categoryIcons || { pengeluaran: {}, pemasukan: {} },
      // v3.29: gram per target emas (kunci = id goal di daftar goals
      // backup ini; restore memetakannya ke goal yang baru dibuat).
      goalGoldGrams: DB.goalGoldGrams || {},
      // v3.40: minimal bayar/bunga dompet kredit (kunci = id dompet di
      // daftar wallets backup ini; restore memetakannya lewat nama
      // dompet) dan pelacak arisan (restore hanya menambah grup baru).
      creditWalletMeta: DB.creditWalletMeta || {},
      shoppingPlans: DB.shoppingPlans || {},
      arisanGroups: DB.arisanGroups || {},
      currencyRates: DB.currencyRates || {},
      transactions: DB.transactions || [],
      // Gelombang 2: hanya METADATA foto struk. Berkas foto tinggal di
      // bucket privat server dan TIDAK ikut backup JSON, jadi restore
      // tidak memulihkan foto (transaksi + angkanya tetap utuh).
      receiptAttachments: (DB.receiptAttachments || [])
        .filter((a) => a && !a.pending)
        .map((a) => ({
          id: a.id, transactionId: a.transactionId, storagePath: a.storagePath,
          mimeType: a.mimeType, sizeBytes: a.sizeBytes, width: a.width, height: a.height
        }))
    };
  }

  // Revisi lokal per akun. Hanya ciphertext dan waktu yang masuk IndexedDB.
  let revisionSession;

  function revisionOwner() {
    if (!root.isDataReady || root.__mkDemoMode || root.document.hidden ||
        root.__mkWidgetSnapshot?.isPinLocked?.()) return '';
    return root.__mkAuthUserId || '';
  }

  function stopLocalRevision() {
    if (revisionSession) root.clearTimeout(revisionSession.timer);
    revisionSession = null;
  }

  function revisions(uid, entry) {
    return new Promise((resolve, reject) => {
      const open = root.indexedDB.open('mk-personal-revisions', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('copies');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('copies', entry ? 'readwrite' : 'readonly');
        const store = tx.objectStore('copies');
        const read = store.get(uid);
        let list;
        read.onsuccess = () => {
          list = read.result || [];
          if (entry) {
            if (revisionOwner() !== uid || revisionSession !== entry.session) return tx.abort();
            list = [{ at: entry.at, envelope: entry.envelope }, ...list].slice(0, 5);
            store.put(list, uid);
          }
        };
        tx.oncomplete = () => { db.close(); resolve(list); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
  }

  async function saveRevision(session) {
    const {uid, pass} = session;
    if (session !== revisionSession || revisionOwner() !== uid) return;
    const snapshot = personalSnapshot();
    snapshot.revisionOwner = uid;
    const envelope = await encryptBackupPayload(snapshot, pass);
    const decoded = await decryptBackupPayload(envelope, pass);
    if (session !== revisionSession || revisionOwner() !== uid) return;
    if (decoded.revisionOwner !== uid || !FinanceAnalysis.prepareBackupRestorePayload(decoded, DB).valid) {
      throw new Error('Invalid backup');
    }
    await revisions(uid, { session, envelope, at: snapshot.exportedAt });
    if (session === revisionSession) {
      session.timer = root.setTimeout(() => {
        saveRevision(session).catch(() => revisionFailure(session));
      }, 15 * 60 * 1000);
    }
  }

  function revisionFailure(session) {
    if (session !== revisionSession) return;
    stopLocalRevision();
    if (revisionOwner() === session.uid) Swal.fire({ icon: 'error',
      title: t('review.local_backup_stopped'),
      text: t('review.backup_storage_error') });
  }

  async function manageLocalRevisions() {
    const uid = revisionOwner();
    if (!uid) return Swal.fire({ text: t('review.backup_unlock_required') });
    try {
      const list = await revisions(uid);
      if (uid !== revisionOwner()) return;
      const active = revisionSession?.uid === uid;
      const menu = await Swal.fire({
        title: t('review.local_backups'),
        text: t('review.backup_retention'),
        confirmButtonText: active ? t('review.stop') : t('review.enable'),
        showDenyButton: !!list.length, denyButtonText: t('review.review_copies'),
        showCancelButton: true, cancelButtonText: t('btn.batal')
      });
      if (uid !== revisionOwner() || (!menu.isDenied && !menu.isConfirmed)) return;
      if (menu.isConfirmed && active) return stopLocalRevision();
      let selected;
      if (menu.isDenied) {
        const pick = await Swal.fire({ title:t('review.choose_time'), input:'select',
          inputOptions: Object.fromEntries(list.map((item,i) => [String(i), new Date(item.at).toLocaleString()])),
          showCancelButton:true });
        if (!pick.isConfirmed || uid !== revisionOwner()) return;
        selected = list[Number(pick.value)];
        if (!selected) return;
      }
      const result = await Swal.fire({ title: t('review.backup_password'), input: 'password',
        text: t('review.backup_password_tip'),
        inputAttributes: { minlength:'12', autocomplete:'off' }, showCancelButton: true,
        inputValidator: v => v.length < 12 ? t('review.at_least_12_characters') : undefined });
      if (!result.isConfirmed || uid !== revisionOwner()) return;
      if (selected) {
        const data = await decryptBackupPayload(selected.envelope, result.value);
        if (uid !== revisionOwner() || data.revisionOwner !== uid) return;
        const plan = FinanceAnalysis.prepareBackupRestorePayload(data, DB);
        if (!plan.valid) throw new Error('Invalid backup');
        const preview = await Swal.fire({ title: t('review.recovery_preview'),
          text: plan.newTransactions.length + t('review.restore_candidates'),
          confirmButtonText:t('review.download_encrypted'), showCancelButton:true });
        if (preview.isConfirmed && uid === revisionOwner()) {
          downloadOrShareText(JSON.stringify(selected.envelope), 'MyKeuGuech-' + Date.parse(selected.at) + '.json', 'application/json');
        }
        return;
      }
      stopLocalRevision();
      const session = { uid, pass: result.value };
      revisionSession = session;
      try { await saveRevision(session); } catch (_) { return revisionFailure(session); }
      if (revisionSession === session && uid === revisionOwner()) {
        Swal.fire({ icon:'success', title:t('review.first_copy_saved') });
      }
    } catch (_) {
      if (uid === revisionOwner()) Swal.fire({ icon:'error', title:t('review.check_password_or_storage') });
    }
  }
  root.document?.addEventListener?.('visibilitychange', () => {
    if (root.document.hidden) stopLocalRevision();
  });
  root.addEventListener?.('pagehide', stopLocalRevision);

  async function exportBackupJson() {
    const todayStr = localToday();
    const snapshot = personalSnapshot();
    const choice = await Swal.fire({
      title: 'Ekspor Backup JSON',
      // Gelombang 4 (R19): peringatan jelas bahwa JSON biasa TIDAK
      // terenkripsi — dulu kedua pilihan tampil setara tanpa peringatan.
      html: 'Backup ini hanya berisi data keuangan pribadi. Kas bersama, anggota, dan undangan workspace tidak disertakan.<br><br>Pilih apakah berkas backup disimpan dalam format JSON biasa atau dienkripsi dengan kata sandi (AES-GCM).<br><br><b>\u26a0\ufe0f JSON biasa TIDAK terenkripsi:</b> siapa pun yang mendapatkan berkas ini dapat membaca data keuangan di dalamnya. Simpan di tempat yang aman, atau pilih enkripsi kata sandi.',
      showDenyButton: true,
      showCancelButton: true,
      confirmButtonText: 'JSON Biasa (Tidak Terenkripsi)',
      denyButtonText: 'Enkripsi Kata Sandi',
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    });
    if (choice.isConfirmed) {
      downloadOrShareText(JSON.stringify(snapshot, null, 2), `Backup_MyKeuGuech_${sessionUser}_${todayStr}.json`, 'application/json;charset=utf-8');
      return;
    }
    if (!choice.isDenied) return;
    const passRes = await Swal.fire({
      title: 'Kata Sandi Enkripsi Backup',
      input: 'password',
      inputPlaceholder: 'Minimal 12 karakter',
      inputAttributes: { autocomplete: 'new-password' },
      showCancelButton: true,
      confirmButtonText: 'Enkripsi & Unduh',
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      preConfirm: (v) => (String(v || '').length < 12 ? (Swal.showValidationMessage('Minimal 12 karakter.'), false) : String(v))
    });
    if (!passRes.isConfirmed || !passRes.value) return;
    try {
      const encrypted = await encryptBackupPayload(snapshot, passRes.value);
      downloadOrShareText(JSON.stringify(encrypted, null, 2), `Backup_Encrypted_MyKeuGuech_${sessionUser}_${todayStr}.json`, 'application/json;charset=utf-8');
    } catch (err) {
      if (typeof showActionError === 'function') showActionError(err);
    }
  }

  function triggerRestoreJson() {
    const input = document.getElementById('lapRestoreJsonInput');
    if (input) {
      input.value = '';
      input.click();
    }
  }

  // Wave 3.5 §2: TIDAK ADA lagi fallback diam-diam ke dompet pertama.
  // Bila dompet lama tidak cocok dengan id maupun nama, kembalikan null
  // dan biarkan pemanggil membatalkan restore (bukan menaruh transaksi
  // orang ke dompet yang salah). Transaksi yang memang TANPA dompet
  // (walletId kosong, mis. dari bot) tetap ditangani pemanggil/RPC
  // lewat dompet default — itu bukan kasus "dompet hilang".
  function resolveRestoredWalletId(oldWalletId, walletNameByOldId) {
    const wallets = DB.wallets || [];
    if (oldWalletId && wallets.some((w) => String(w.id) === String(oldWalletId))) return String(oldWalletId);
    const mappedName = oldWalletId && walletNameByOldId ? String(walletNameByOldId[String(oldWalletId)] || '').trim().toLowerCase() : '';
    if (mappedName) {
      const matched = wallets.find((w) => String(w.name || '').trim().toLowerCase() === mappedName);
      if (matched && matched.id) return String(matched.id);
    }
    return null;
  }

  function makeRestoreIdempotencyKey() {
    const c = root.crypto || (typeof crypto !== 'undefined' ? crypto : null);
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    return 'restore-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  // Payload satu panggilan untuk RPC restore_backup (§3): semua 10
  // koleksi, dompet dirujuk BERDASARKAN NAMA (id lama tidak berlaku
  // lintas akun), transaksi membawa legacyId untuk dedup retry-aman.
  function buildRestoreRpcPayload(plan) {
    return {
      schemaVersion: PERSONAL_BACKUP_SCHEMA_VERSION,
      wallets: (plan.newWallets || []).map((w) => ({
        name: w.name, kind: w.kind, currency: w.currency || 'IDR', openingBalance: w.openingBalance,
        creditLimit: w.creditLimit, billingDay: w.billingDay, dueDay: w.dueDay
      })),
      categories: (plan.newCategories || []).map((c) => ({ tipe: c.tipe, name: c.name })),
      entities: (plan.newEntities || []).map((e) => ({ grp: e.grp, name: e.name })),
      transactions: (plan.newTransactions || []).map((t) => ({
        legacyId: t.legacyId || t.id || '',
        tanggal: t.tanggal, tipe: t.tipe, kategori: t.kategori,
        nominal: t.nominal, keterangan: t.keterangan || '',
        walletName: t.walletName || '', currency: t.currency || 'IDR', splitGroupId: t.splitGroupId
      })),
      transfers: (plan.newTransfers || []).map((x) => ({
        legacyId: x.legacyId || x.id || '',
        tanggal: x.tanggal, kind: x.kind,
        fromWalletName: x.fromWalletName || '', toWalletName: x.toWalletName || '',
        nominal: x.nominal, fee: x.fee || 0, keterangan: x.keterangan || '',
        toNominal: x.toNominal ?? null, fromCurrency: x.fromCurrency || 'IDR', toCurrency: x.toCurrency || 'IDR'
      })),
      budgets: (plan.newBudgets || []).map((b) => ({
        bulan: b.bulan, kategori: b.kategori, jumlah: b.jumlah,
        rolloverEnabled: b.rolloverEnabled, rolloverCap: b.rolloverCap
      })),
      goals: (plan.newGoals || []).map((g) => ({
        name: g.name, targetAmount: g.targetAmount,
        currentAmount: g.currentAmount || 0, targetDate: g.targetDate || ''
      })),
      recurring: (plan.newRecurring || []).map((r) => ({
        tipe: r.tipe, kategori: r.kategori, nominal: r.nominal,
        dayOfMonth: r.dayOfMonth, keterangan: r.keterangan || '', active: r.active !== false, lastRun: r.lastRun || '',
        frequency: r.frequency, isSubscription: r.isSubscription, anchorDate: r.anchorDate,
        intervalCount: r.intervalCount, endsOn: r.endsOn, skippedDates: r.skippedDates
      })),
      assets: (plan.newAssets || []).map((a) => ({
        name: a.name, type: a.type, symbol: a.symbol || '',
        quantity: a.quantity || 0, buyPrice: a.buyPrice || 0, value: a.value || 0
      })),
      debtDueDates: plan.newDebtDueDates || {},
      currencyRates: plan.newCurrencyRates || {}
    };
  }

  async function applyBackupRestorePlan(plan) {
    const owner = root.__mkAuthUserId, demo = root.__mkDemoMode;
    function assertSession() {
      if (owner !== root.__mkAuthUserId || demo !== root.__mkDemoMode) throw new Error('Sesi berubah.');
    }
    Swal.fire({ title: 'Memulihkan data...', allowOutsideClick: false,
      didOpen: () => Swal.showLoading(), customClass: { popup: getSwalClass() } });
    // Never fall back to non-atomic writes, including when the response is lost.
    const res = await callServer('api_restoreBackup', buildRestoreRpcPayload(plan));
    if (!res || !res.restored) throw new Error('Restore atomik belum dikonfirmasi. Muat ulang data sebelum mencoba kembali.');
    await refreshFromServer(await callServer('getInitialData'));
    // Template bukan data keuangan inti dan RPC restore tidak
    // mengenalnya: gabung sesudahnya lewat settings per pengguna,
    // dompet dipetakan nama -> id akun ini (termasuk dompet yang
    // baru dipulihkan). Gagal di sini tidak membatalkan restore
    // utama, tapi dilaporkan apa adanya.
    const newTpls = Array.isArray(plan.newQuickTemplates) ? plan.newQuickTemplates : [];
    if (newTpls.length) {
      try {
        const walletIdByName = new Map((DB.wallets || [])
          .map((w) => [String(w.name || '').trim().toLowerCase(), w.id]));
        const merged = (DB.quickTemplates || []).concat(newTpls.map((tpl) => {
          const clean = Object.assign({}, tpl, {
            walletId: walletIdByName.get(String(tpl.walletName || '').trim().toLowerCase()) || ''
          });
          delete clean.walletName;
          if (!clean.id) delete clean.id;
          return clean;
        })).slice(0, 24);
        const saved = await callServer('api_saveQuickTemplates', merged);
        if (saved && Array.isArray(saved.quickTemplates)) DB.quickTemplates = saved.quickTemplates;
        else if (saved && saved._offlineQueued) DB.quickTemplates = merged;
        if (typeof root.renderQuickTemplates === 'function') root.renderQuickTemplates();
      } catch (err) {
        throw new Error('Data utama berhasil dipulihkan, tetapi template transaksi gagal disimpan: '
          + (typeof toUserErrorMessage === 'function' ? toUserErrorMessage(err) : 'terjadi kesalahan.'));
      }
    }
    // Langkah 3: aturan kategori pola sama — gabung lewat settings
    // per pengguna sesudah restore utama, dompet nama -> id akun
    // ini. Gagal dilaporkan jujur, tidak membatalkan restore utama.
    const newRules = Array.isArray(plan.newCategoryRules) ? plan.newCategoryRules : [];
    if (newRules.length) {
      try {
        const walletIdByName = new Map((DB.wallets || [])
          .map((w) => [String(w.name || '').trim().toLowerCase(), w.id]));
        const merged = (DB.categoryRules || []).concat(newRules.map((rule) => {
          const clean = Object.assign({}, rule, {
            walletId: walletIdByName.get(String(rule.walletName || '').trim().toLowerCase()) || ''
          });
          delete clean.walletName;
          if (!clean.id) delete clean.id;
          return clean;
        })).slice(0, 50);
        const saved = await callServer('api_saveCategoryRules', merged);
        if (saved && Array.isArray(saved.categoryRules)) DB.categoryRules = saved.categoryRules;
        else if (saved && saved._offlineQueued) DB.categoryRules = merged;
      } catch (err) {
        throw new Error('Data utama berhasil dipulihkan, tetapi aturan kategori gagal disimpan: '
          + (typeof toUserErrorMessage === 'function' ? toUserErrorMessage(err) : 'terjadi kesalahan.'));
      }
    }
    // Langkah 4: penanda langganan pola sama — gabung lewat
    // settings per pengguna sesudah restore utama, dompet nama ->
    // id akun ini. Gagal dilaporkan jujur.
    const newSubs = Array.isArray(plan.newSubscriptionConfirmed) ? plan.newSubscriptionConfirmed : [];
    const newDismissed = Array.isArray(plan.newSubscriptionDismissed) ? plan.newSubscriptionDismissed : [];
    if (newSubs.length || newDismissed.length) {
      try {
        const walletIdByName = new Map((DB.wallets || [])
          .map((w) => [String(w.name || '').trim().toLowerCase(), w.id]));
        const current = DB.subscriptionTracker && typeof DB.subscriptionTracker === 'object'
          ? DB.subscriptionTracker : { confirmed: [], dismissed: [] };
        const merged = {
          confirmed: (current.confirmed || []).concat(newSubs.map((c) => {
            const clean = Object.assign({}, c, {
              walletId: walletIdByName.get(String(c.walletName || '').trim().toLowerCase()) || ''
            });
            delete clean.walletName;
            if (!clean.id) delete clean.id;
            return clean;
          })).slice(0, 100),
          dismissed: Array.from(new Set((current.dismissed || []).concat(newDismissed))).slice(-200)
        };
        const saved = await callServer('api_saveSubscriptionTracker', merged);
        if (saved && saved.subscriptionTracker) DB.subscriptionTracker = saved.subscriptionTracker;
        else if (saved && saved._offlineQueued) DB.subscriptionTracker = merged;
        if (typeof root.renderRecurring === 'function') root.renderRecurring();
      } catch (err) {
        throw new Error('Data utama berhasil dipulihkan, tetapi penanda langganan gagal disimpan: '
          + (typeof toUserErrorMessage === 'function' ? toUserErrorMessage(err) : 'terjadi kesalahan.'));
      }
    }
    // Langkah 5: pengaturan zakat pola sama — hanya mengisi akun
    // yang belum punya (plan sudah menyaringnya), lewat settings
    // per pengguna sesudah restore utama. Gagal dilaporkan jujur.
    if (plan.newZakatSettings) {
      try {
        const saved = await callServer('api_saveZakatSettings', plan.newZakatSettings);
        if (saved && saved.zakatSettings) DB.zakatSettings = saved.zakatSettings;
        else if (saved && saved._offlineQueued) DB.zakatSettings = plan.newZakatSettings;
        if (typeof root.renderZakatPanel === 'function') root.renderZakatPanel();
      } catch (err) {
        throw new Error('Data utama berhasil dipulihkan, tetapi pengaturan zakat gagal disimpan: '
          + (typeof toUserErrorMessage === 'function' ? toUserErrorMessage(err) : 'terjadi kesalahan.'));
      }
    }
    // Gelombang 2 v3.28: ikon/emoji kategori pola sama — digabung ke
    // pilihan akun (yang sudah ada tidak ditimpa). Gagal dilaporkan jujur.
    if (plan.newCategoryIcons) {
      const current = DB.categoryIcons || {};
      const merged = {
        pengeluaran: Object.assign({}, plan.newCategoryIcons.pengeluaran, current.pengeluaran || {}),
        pemasukan: Object.assign({}, plan.newCategoryIcons.pemasukan, current.pemasukan || {})
      };
      try {
        const saved = await callServer('api_saveCategoryIcons', merged);
        DB.categoryIcons = (saved && saved.categoryIcons) ? saved.categoryIcons : merged;
      } catch (err) {
        throw new Error('Data utama berhasil dipulihkan, tetapi ikon kategori gagal disimpan: '
          + (typeof toUserErrorMessage === 'function' ? toUserErrorMessage(err) : 'terjadi kesalahan.'));
      }
    }
    // v3.29: gram target emas — goal hasil restore dicari lewat nama +
    // nominal target (id barunya baru ada sesudah getInitialData di
    // atas); pemetaan akun yang sudah ada tidak ditimpa. Dikirim
    // sebagai patch gabungan: server membaca peta terkini dulu, jadi
    // entri goal lain tidak ikut tertimpa snapshot perangkat ini.
    const newGold = Array.isArray(plan.newGoalGoldGrams) ? plan.newGoalGoldGrams : [];
    if (newGold.length) {
      const sig = (name, amount) => String(name || '').trim().toLowerCase() + '|' + (Number(amount) || 0).toFixed(2);
      const current = DB.goalGoldGrams || {};
      const used = new Set();
      const patches = [];
      newGold.forEach((item) => {
        const goal = (DB.goals || []).find((g) => sig(g.name, g.targetAmount) === sig(item.name, item.targetAmount)
          && !Object.prototype.hasOwnProperty.call(current, String(g.id)) && !used.has(String(g.id)));
        if (!goal) return;
        used.add(String(goal.id));
        patches.push({ goalId: String(goal.id), entry: item.entry });
      });
      try {
        if (patches.length) {
          const saved = await callServer('api_saveGoalGoldGrams', { patches });
          DB.goalGoldGrams = (saved && saved.goalGoldGrams) ? saved.goalGoldGrams
            : root.FinancePro.applyGoalGoldPatches(current, patches);
          if (typeof root.renderFinancialGoals === 'function') root.renderFinancialGoals();
        }
      } catch (err) {
        throw new Error('Data utama berhasil dipulihkan, tetapi target emas (gram) gagal disimpan: '
          + (typeof toUserErrorMessage === 'function' ? toUserErrorMessage(err) : 'terjadi kesalahan.'));
      }
    }
    // v3.40: minimal bayar/bunga dompet kredit — nama dompet dari plan
    // dipetakan ke id dompet akun ini (termasuk yang baru dipulihkan),
    // dompet yang sudah punya pengaturan tidak ditimpa. Dikirim sebagai
    // patch gabungan: server membaca peta terkini lebih dulu.
    const notes = [];
    const restoreApi = root.FinanceAnalysisRestore || root.FinanceAnalysis || {};
    const newCredit = Array.isArray(plan.newCreditWalletMeta) ? plan.newCreditWalletMeta : [];
    if (newCredit.length && typeof restoreApi.planCreditWalletMetaPatches === 'function') {
      const planned = restoreApi.planCreditWalletMetaPatches(newCredit, DB.wallets || [], DB.creditWalletMeta || {});
      if (planned.skipped) notes.push(planned.skipped + ' pengaturan minimal bayar dompet kredit dilewati (dompet tidak ditemukan, sudah punya pengaturan, atau batas penuh).');
      try {
        if (planned.patches.length) {
          // G4-L2: rencana di atas dibuat dari peta lokal. addOnly membuat
          // server melewati dompet yang diatur perangkat lain sesudahnya.
          const saved = await callServer('api_saveCreditWalletMeta', { patches: planned.patches, addOnly: true });
          DB.creditWalletMeta = (saved && saved.creditWalletMeta) ? saved.creditWalletMeta : planned.map;
          const kept = saved && Array.isArray(saved.skippedWalletIds) ? saved.skippedWalletIds.length : 0;
          if (kept) notes.push(kept + ' pengaturan minimal bayar dompet kredit tidak dipulihkan karena dompetnya sudah diatur di perangkat lain.');
        }
      } catch (err) {
        throw new Error('Data utama berhasil dipulihkan, tetapi pengaturan minimal bayar dompet kredit gagal disimpan: '
          + (typeof toUserErrorMessage === 'function' ? toUserErrorMessage(err) : 'terjadi kesalahan.'));
      }
    }
    // Daftar belanja tidak mengganti rencana yang sudah ada saat pemulihan.
    const newShopping = Array.isArray(plan.newShoppingPlans) ? plan.newShoppingPlans : [];
    if (newShopping.length && typeof restoreApi.planShoppingPlanPatches === 'function') {
      const planned = restoreApi.planShoppingPlanPatches(newShopping, DB.shoppingPlans || {});
      if (planned.skipped) notes.push(planned.skipped + ' daftar belanja dilewati (sudah ada atau batas 20 daftar / 32 KB penuh).');
      try {
        if (planned.patches.length) {
          assertSession();
          const saved = await callServer('api_saveShoppingPlans', { patches: planned.patches });
          assertSession();
          DB.shoppingPlans = (saved && saved.shoppingPlans) ? saved.shoppingPlans : planned.map;
        }
      } catch (err) {
        throw new Error('Data utama berhasil dipulihkan, tetapi daftar belanja gagal disimpan: '
          + (typeof toUserErrorMessage === 'function' ? toUserErrorMessage(err) : 'terjadi kesalahan.'));
      }
    }
    // v3.40: pelacak arisan — hanya grup yang belum ada (id atau nama)
    // di peta terkini; grup yang ada tidak ditimpa.
    const newArisan = Array.isArray(plan.newArisanGroups) ? plan.newArisanGroups : [];
    if (newArisan.length && typeof restoreApi.planArisanGroupPatches === 'function') {
      const planned = restoreApi.planArisanGroupPatches(newArisan, DB.arisanGroups || {});
      if (planned.skipped) notes.push(planned.skipped + ' grup arisan dilewati (sudah ada atau batas 20 grup / 32 KB penuh).');
      try {
        if (planned.patches.length) {
          const saved = await callServer('api_saveArisanGroups', { patches: planned.patches });
          DB.arisanGroups = (saved && saved.arisanGroups) ? saved.arisanGroups : planned.map;
        }
      } catch (err) {
        throw new Error('Data utama berhasil dipulihkan, tetapi grup arisan gagal disimpan: '
          + (typeof toUserErrorMessage === 'function' ? toUserErrorMessage(err) : 'terjadi kesalahan.'));
      }
    }
    // Langkah 6: pengingat opt-in pola sama — hanya mengisi
    // akun yang belum menyalakan pengingat (plan menyaringnya).
    if (plan.newReminderSettings) {
      try {
        const saved = await callServer('api_saveReminderSettings', plan.newReminderSettings);
        if (saved && saved.reminderSettings) DB.reminderSettings = saved.reminderSettings;
        else if (saved && saved._offlineQueued) DB.reminderSettings = plan.newReminderSettings;
        if (typeof root.renderReminderSettings === 'function') root.renderReminderSettings();
      } catch (err) {
        throw new Error('Data utama berhasil dipulihkan, tetapi pengaturan pengingat gagal disimpan: '
          + (typeof toUserErrorMessage === 'function' ? toUserErrorMessage(err) : 'terjadi kesalahan.'));
      }
    }
    return { notes };
  }

  function buildRestoreSummaryHtml(plan) {
    const dueCount = Object.keys(plan.newDebtDueDates || {}).length;
    const rows = [
      ['Kategori baru', (plan.newCategories || []).length, plan.skippedCategories || 0],
      ['Dompet baru', (plan.newWallets || []).length, plan.skippedWallets || 0],
      ['Entitas utang/piutang baru', (plan.newEntities || []).length, plan.skippedEntities || 0],
      ['Transaksi baru', plan.newTransactions.length, plan.skippedTransactions],
      ['Transfer baru', (plan.newTransfers || []).length, plan.skippedTransfers || 0],
      ['Budget baru', plan.newBudgets.length, plan.skippedBudgets],
      ['Target keuangan baru', plan.newGoals.length, plan.skippedGoals],
      ['Jadwal rutin baru', (plan.newRecurring || []).length, plan.skippedRecurring || 0],
      ['Aset baru', (plan.newAssets || []).length, plan.skippedAssets || 0],
      ['Jatuh tempo utang baru', dueCount, plan.skippedDebtDueDates || 0],
      ['Template transaksi baru', (plan.newQuickTemplates || []).length, plan.skippedQuickTemplates || 0],
      ['Aturan kategori baru', (plan.newCategoryRules || []).length, plan.skippedCategoryRules || 0],
      ['Langganan terkonfirmasi baru', (plan.newSubscriptionConfirmed || []).length, plan.skippedSubscriptionConfirmed || 0],
      ['Pengaturan zakat', plan.newZakatSettings ? 1 : 0, plan.skippedZakatSettings || 0],
      ['Pengingat Telegram', plan.newReminderSettings ? 1 : 0, plan.skippedReminderSettings || 0],
      ['Ikon kategori baru', plan.newCategoryIconCount || 0, plan.skippedCategoryIcons || 0],
      ['Target emas (gram)', (plan.newGoalGoldGrams || []).length, plan.skippedGoalGoldGrams || 0],
      ['Minimal bayar dompet kredit', (plan.newCreditWalletMeta || []).length, plan.skippedCreditWalletMeta || 0],
      [t('shop.title'), (plan.newShoppingPlans || []).length, plan.skippedShoppingPlans || 0],
      ['Grup arisan baru', (plan.newArisanGroups || []).length, plan.skippedArisanGroups || 0]
    ];
    const listHtml = rows.map(([label, add, skip]) =>
      `<li><strong>${label}:</strong> ${add} <span class="text-slate-500 dark:text-slate-400">(${skip} dilewati)</span></li>`
    ).join('');
    // R-6 audit penantang: opt-in pengingat dari file backup
    // dirinci per jenis SEBELUM pengguna mengonfirmasi restore.
    let reminderNote = '';
    if (plan.newReminderSettings) {
      const rs = plan.newReminderSettings;
      const kinds = [
        rs.weeklySummary ? 'ringkasan mingguan' : '',
        rs.billReminder ? 'tagihan H-3/H-1' : '',
        rs.gentleNudge ? 'nudge belum catat' : '',
        rs.haulTelegram ? 'haul zakat via Telegram' : ''
      ].filter(Boolean);
      if (kinds.length) {
        reminderNote = `<p><strong>Pengingat Telegram yang akan menyala dari backup:</strong> ${kinds.join(', ')} (jam ${String(rs.hourWib).padStart(2, '0')}:00 WIB). Bisa dimatikan kapan saja di Pengaturan atau lewat /pengingat.</p>`;
      }
    }
    // v3.40: pengaturan dompet kredit yang dompetnya tidak ada di backup
    // maupun akun ini disebut terang, bukan hanya angka "dilewati".
    const creditNote = plan.unmappedCreditWalletMeta
      ? `<p><strong>${plan.unmappedCreditWalletMeta} pengaturan minimal bayar dompet kredit</strong> tidak dipulihkan karena dompetnya tidak ada di backup maupun akun ini.</p>`
      : '';
    return `<div class="text-left text-xs space-y-2 text-slate-600 dark:text-slate-300"><p>Hanya data pribadi yang dipulihkan. Kas bersama, anggota, dan undangan workspace tidak disertakan.</p><p>Data baru akan ditambahkan; data yang sudah ada tidak ditimpa:</p><ul class="list-disc pl-5 space-y-1">${listHtml}</ul>${reminderNote}${creditNote}</div>`;
  }

  async function handleRestoreJsonFile(event) {
    const owner = root.__mkAuthUserId, demo = root.__mkDemoMode;
    const file = event && event.target && event.target.files && event.target.files[0];
    if (event && event.target) event.target.value = '';
    if (!file) return;
    if (typeof FinanceAnalysis === 'undefined' || typeof FinanceAnalysis.prepareBackupRestorePayload !== 'function') {
      Swal.fire({ icon: 'error', title: 'Error', text: 'Modul analisis belum siap.', customClass: { popup: getSwalClass() } });
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(await file.text());
    } catch (_) {
      Swal.fire({ icon: 'error', title: 'File Tidak Valid', text: 'File bukan JSON backup yang valid.', customClass: { popup: getSwalClass() } });
      return;
    }
    if (parsed && parsed.format === ENCRYPTED_BACKUP_FORMAT) {
      const decPass = await Swal.fire({
        title: 'Backup Terenkripsi Terdeteksi',
        input: 'password',
        inputPlaceholder: 'Masukkan kata sandi dekripsi',
        showCancelButton: true,
        confirmButtonText: 'Buka Backup',
        cancelButtonText: t('btn.batal'),
        customClass: { popup: getSwalClass() }
      });
      if (!decPass.isConfirmed || !decPass.value) return;
      try {
        parsed = await decryptBackupPayload(parsed, decPass.value);
      } catch (_) {
        Swal.fire({ icon: 'error', title: 'Kata Sandi Salah', text: 'Gagal mendekripsi berkas backup. Periksa kembali kata sandi Anda.', customClass: { popup: getSwalClass() } });
        return;
      }
    }

    const plan = FinanceAnalysis.prepareBackupRestorePayload(parsed, DB);
    if (!plan.valid) {
      Swal.fire({ icon: 'error', title: 'Format Tidak Dikenali', text: plan.error || 'File JSON tidak memuat koleksi data MyKeuGuech yang valid.', customClass: { popup: getSwalClass() } });
      return;
    }

    const dueCount = Object.keys(plan.newDebtDueDates || {}).length;
    const totalNew = plan.newTransactions.length + plan.newBudgets.length + plan.newGoals.length
      + (plan.newCategories || []).length + (plan.newWallets || []).length
      + (plan.newRecurring || []).length + (plan.newAssets || []).length + dueCount
      + (plan.newTransfers || []).length + (plan.newEntities || []).length
      + (plan.newQuickTemplates || []).length + (plan.newCategoryRules || []).length
      + (plan.newSubscriptionConfirmed || []).length + (plan.newZakatSettings ? 1 : 0)
      + (plan.newReminderSettings ? 1 : 0)
      + (plan.newCategoryIconCount || 0)
      // Langkah 8: usulan langganan yang ditolak + kurs manual
      // juga data baru yang benar-benar digabung saat restore —
      // dulu tidak terhitung, jadi restore yang hanya membawa
      // keduanya keliru dijawab "semua sudah tersimpan".
      + (plan.newSubscriptionDismissed || []).length
      + Object.keys(plan.newCurrencyRates || {}).length
      // v3.40: minimal bayar dompet kredit + grup arisan.
      + (plan.newCreditWalletMeta || []).length
      + (plan.newShoppingPlans || []).length + (plan.newArisanGroups || []).length;
    // §2: BATALKAN restore bila ada transaksi/transfer yang dompetnya
    // tidak dapat dipetakan — jangan alihkan diam-diam ke dompet lain.
    const unmappedTx = plan.unmappedTransactions || [];
    const unmappedTr = plan.unmappedTransfers || [];
    if (unmappedTx.length || unmappedTr.length) {
      const walletNames = [...new Set([
        ...unmappedTx.map((t) => t.oldWalletName),
        ...unmappedTr.map((t) => t.missingWalletName)
      ].filter(Boolean))];
      const detail = unmappedTx.slice(0, 5).map((t) =>
        escapeHtmlJS(`${t.tanggal} · ${t.kategori} · ${t.nominal}`)
      ).join('<br>');
      Swal.fire({
        icon: 'error',
        title: 'Restore Dibatalkan — Dompet Tidak Ditemukan',
        html: `<div class="text-left text-xs space-y-2"><p>Backup merujuk dompet yang tidak ada di akun ini dan tidak ada di dalam backup: <strong>${walletNames.map((n) => escapeHtmlJS(n)).join(', ')}</strong>.</p><p>${unmappedTx.length} transaksi dan ${unmappedTr.length} transfer terdampak.</p>${detail ? `<p>${detail}</p>` : ''}<p>Pulihkan dompet tersebut dulu (atau tambahkan ke backup), lalu coba lagi. Tidak ada data yang diubah.</p></div>`,
        customClass: { popup: getSwalClass() }
      });
      return;
    }
    if (totalNew === 0) {
      Swal.fire({
        icon: 'info',
        title: 'Semua Data Sudah Tersimpan',
        text: `Tidak ada data baru untuk ditambahkan (${plan.skippedTransactions} transaksi, ${plan.skippedBudgets} budget, ${plan.skippedGoals} target, ${(plan.skippedWallets || 0)} dompet, ${(plan.skippedAssets || 0)} aset sudah ada).`,
        customClass: { popup: getSwalClass() }
      });
      return;
    }

    const confirmRes = await Swal.fire({
      icon: 'question',
      title: 'Konfirmasi Restore & Merge JSON',
      html: buildRestoreSummaryHtml(plan),
      showCancelButton: true,
      confirmButtonText: 'Pulihkan Sekarang',
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    });
    if (!confirmRes.isConfirmed) return;

    try {
      if (owner !== root.__mkAuthUserId || demo !== root.__mkDemoMode) return;
      const applied = await applyBackupRestorePlan(plan);
      const notes = applied && Array.isArray(applied.notes) ? applied.notes : [];
      Swal.fire({
        icon: 'success',
        title: 'Restore Selesai!',
        text: `${totalNew} entri baru berhasil dipulihkan dan digabung ke akun Anda.` + (notes.length ? ' ' + notes.join(' ') : ''),
        customClass: { popup: getSwalClass() }
      });
    } catch (err) {
      if (typeof showActionError === 'function') showActionError(err);
      else Swal.fire({ icon: 'error', title: 'Gagal Restore', text: (typeof toUserErrorMessage === 'function' ? toUserErrorMessage(err) : 'Terjadi kesalahan. Coba lagi.'), customClass: { popup: getSwalClass() } });
    }
  }

  function buildStatementHtml(st, fmtFn, forPrint) {
    const printAccent = (typeof root.mkBrandColor === 'function' ? root.mkBrandColor('#4f46e5') : '#4f46e5');
    const dateRangeLabel = `${st.range.start} s/d ${st.range.end}`;
    const runwayText = st.ratios.emergencyRunwayMonths !== null ? `${st.ratios.emergencyRunwayMonths} Bulan` : '—';
    const cardStyle = forPrint ? 'padding:12px;border-radius:12px;border:1px solid #cbd5e1;background:#f8fafc;' : '';
    const cardClass = forPrint ? '' : 'p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800';
    const innerCardStyle = forPrint ? 'padding:8px;border-radius:8px;border:1px solid #e2e8f0;background:#ffffff;' : '';
    const innerCardClass = forPrint ? '' : 'p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800';
    const rowBorder = forPrint ? 'border-bottom:1px solid #e2e8f0;padding:5px 0;font-size:12px;display:flex;justify-content:space-between;' : '';
    const rowClass = forPrint ? '' : 'flex items-center justify-between py-1 border-b border-slate-100 dark:border-slate-800 text-xs';

    const topExpHtml = (st.topExpenses || []).map((e, idx) => `
      <div class="${rowClass}" ${forPrint ? `style="${rowBorder}"` : ''}>
        <span class="${forPrint ? '' : 'text-slate-600 dark:text-slate-300'}">${idx + 1}. ${escapeHtmlJS(e.category || 'Lainnya')}</span>
        <span class="${forPrint ? '' : 'font-extrabold text-slate-800 dark:text-white'}" style="${forPrint ? 'font-weight:800;' : ''}">${fmtFn(e.amount ?? 0)} (${e.sharePct}%)</span>
      </div>`).join('') || '<p style="font-size:12px;color:#64748b;padding:4px 0;">Belum ada pengeluaran.</p>';

    return `
      <div class="text-left space-y-4">
        <div style="${forPrint ? 'border-bottom:2px solid #0f172a;padding-bottom:10px;margin-bottom:12px;' : ''}" class="${forPrint ? '' : 'border-b border-slate-200 dark:border-slate-700 pb-3'}">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <h3 style="${forPrint ? 'margin:0;font-size:16px;font-weight:900;text-transform:uppercase;color:#0f172a;' : ''}" class="${forPrint ? '' : 'text-base font-black text-slate-900 dark:text-white uppercase tracking-wide'}">Ringkasan Finansial Eksekutif</h3>
            <span style="${forPrint ? `font-size:10px;font-weight:700;padding:3px 8px;border:1px solid ${printAccent};border-radius:999px;color:${printAccent};text-transform:uppercase;` : ''}" class="${forPrint ? '' : 'px-2.5 py-0.5 rounded-full text-xs font-bold bg-brand/10 text-brand dark:text-brand-ink uppercase'}">1-Page Statement</span>
          </div>
          <p style="${forPrint ? 'margin:4px 0 0;font-size:12px;color:#475569;' : ''}" class="${forPrint ? '' : 'text-xs text-slate-500 dark:text-slate-400 mt-0.5'}">Pengguna: <strong>${escapeHtmlJS(sessionUser || 'User')}</strong> · Siklus: <strong>${escapeHtmlJS(st.period)}</strong> (${escapeHtmlJS(dateRangeLabel)})</p>
        </div>
        <div style="${forPrint ? 'display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:12px;' : ''}" class="${forPrint ? '' : 'grid grid-cols-1 sm:grid-cols-2 gap-3'}">
          <div class="${cardClass}" style="${cardStyle}">
            <span style="${forPrint ? 'font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;' : ''}" class="${forPrint ? '' : 'text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400'}">Kekayaan Bersih (Net Worth)</span>
            <p style="${forPrint ? 'margin:4px 0 8px;font-size:18px;font-weight:900;color:#0f172a;' : ''}" class="${forPrint ? '' : 'text-lg font-black text-slate-900 dark:text-white mt-0.5'}">${fmtFn(st.netWorth)}</p>
            <div style="${forPrint ? 'font-size:11px;color:#334155;' : ''}" class="${forPrint ? '' : 'text-xs text-slate-500 dark:text-slate-400 mt-1 space-y-0.5'}">
              <div style="display:flex;justify-content:space-between;"><span>Kas Dompet:</span> <strong>${fmtFn(st.walletsTotal)}</strong></div>
              <div style="display:flex;justify-content:space-between;"><span>Investasi/Aset:</span> <strong>${fmtFn(st.assetsTotal)}</strong></div>
              <div style="display:flex;justify-content:space-between;"><span>Piutang:</span> <strong>${fmtFn(st.piutangTotal)}</strong></div>
              <div style="display:flex;justify-content:space-between;"><span>Utang:</span> <strong style="color:#e11d48;">-${fmtFn(st.utangTotal)}</strong></div>
            </div>
          </div>
          <div class="${cardClass}" style="${cardStyle}">
            <span style="${forPrint ? 'font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;' : ''}" class="${forPrint ? '' : 'text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400'}">Arus Kas Siklus Berjalan</span>
            <p style="${forPrint ? `margin:4px 0 8px;font-size:18px;font-weight:900;color:${st.netCashflow >= 0 ? '#059669' : '#e11d48'};` : ''}" class="${forPrint ? '' : `text-lg font-black ${st.netCashflow >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'} mt-0.5`}">${st.netCashflow >= 0 ? '+' : ''}${fmtFn(st.netCashflow)}</p>
            <div style="${forPrint ? 'font-size:11px;color:#334155;' : ''}" class="${forPrint ? '' : 'text-xs text-slate-500 dark:text-slate-400 mt-1 space-y-0.5'}">
              <div style="display:flex;justify-content:space-between;"><span>Pemasukan:</span> <strong style="color:#059669;">${fmtFn(st.incomeTotal)}</strong></div>
              <div style="display:flex;justify-content:space-between;"><span>Pengeluaran:</span> <strong style="color:#e11d48;">${fmtFn(st.expenseTotal)}</strong></div>
              <div style="display:flex;justify-content:space-between;"><span>Savings Rate:</span> <strong>${st.savingsRate}%</strong></div>
              <div style="display:flex;justify-content:space-between;"><span>Biaya Rutin (Fixed):</span> <strong>${st.fixedCostRatioPct}%</strong></div>
            </div>
          </div>
        </div>
        <div class="${cardClass}" style="${forPrint ? cardStyle + 'margin-bottom:12px;' : ''}">
          <span style="${forPrint ? 'display:block;font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:6px;' : ''}" class="${forPrint ? '' : 'text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5 block'}">Metrik Kesehatan Finansial</span>
          <div style="${forPrint ? 'display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:12px;' : ''}" class="${forPrint ? '' : 'grid grid-cols-2 gap-2 text-xs'}">
            <div class="${innerCardClass}" style="${innerCardStyle}"><span style="${forPrint ? 'font-size:10px;color:#64748b;' : ''}" class="${forPrint ? '' : 'text-xs text-slate-500 dark:text-slate-400'}">Runway Dana Darurat</span><p style="${forPrint ? 'margin:2px 0;font-weight:900;color:#0f172a;' : ''}" class="${forPrint ? '' : 'font-black text-slate-800 dark:text-white mt-0.5'}">${escapeHtmlJS(runwayText)}</p><span style="${forPrint ? `font-size:10px;font-weight:700;color:${printAccent};` : ''}" class="${forPrint ? '' : 'text-xs font-bold text-brand'}">${escapeHtmlJS(st.ratios.runwayStatus)}</span></div>
            <div class="${innerCardClass}" style="${innerCardStyle}"><span style="${forPrint ? 'font-size:10px;color:#64748b;' : ''}" class="${forPrint ? '' : 'text-xs text-slate-500 dark:text-slate-400'}">Rasio Utang / Aset</span><p style="${forPrint ? 'margin:2px 0;font-weight:900;color:#0f172a;' : ''}" class="${forPrint ? '' : 'font-black text-slate-800 dark:text-white mt-0.5'}">${st.ratios.debtToAssetPct}%</p><span style="${forPrint ? `font-size:10px;font-weight:700;color:${st.ratios.debtToAssetPct <= 30 ? '#059669' : '#d97706'};` : ''}" class="${forPrint ? '' : `text-xs font-bold ${st.ratios.debtToAssetPct <= 30 ? 'text-emerald-700' : 'text-amber-700'}`}">${escapeHtmlJS(st.ratios.debtStatus)}</span></div>
          </div>
        </div>
        <div class="${cardClass}" style="${cardStyle}">
          <span style="${forPrint ? 'display:block;font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:6px;' : ''}" class="${forPrint ? '' : 'text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5 block'}">Pengeluaran Terbesar Periode Ini</span>
          <div class="space-y-0.5">${topExpHtml}</div>
        </div>
      </div>`;
  }

  function openFinancialStatementModal() {
    if (!root.isDataReady || typeof FinanceAnalysis === 'undefined' || typeof FinanceAnalysis.compileOnePageFinancialStatement !== 'function') {
      Swal.fire({ icon: 'error', title: 'Error', text: 'Modul analisis keuangan belum siap.', customClass: { popup: getSwalClass() } });
      return;
    }
    const st = FinanceAnalysis.compileOnePageFinancialStatement(DB, DB.currentPeriod, DB.payrollDay);
    const fmtPreview = (n) => formatRupiah(n).replace(',00', '');
    const brandAccent = (typeof root.mkBrandColor === 'function' ? root.mkBrandColor('#4f46e5') : '#4f46e5');
    Swal.fire({
      html: `<div id="printStatementArea">${buildStatementHtml(st, fmtPreview, false)}</div>`,
      width: '540px',
      showCancelButton: true,
      confirmButtonText: 'Cetak / Print',
      cancelButtonText: 'Tutup',
      confirmButtonColor: brandAccent,
      customClass: { popup: getSwalClass() }
    }).then((result) => {
      if (!result.isConfirmed) return;
      const fmtPrint = (n) => (typeof _origFormatRupiah === 'function' ? _origFormatRupiah(n) : formatRupiah(n)).replace(',00', '');
      let printRoot = document.getElementById('mkPrintStatementRoot');
      if (!printRoot) {
        printRoot = document.createElement('div');
        printRoot.id = 'mkPrintStatementRoot';
        document.body.appendChild(printRoot);
      }
      renderHtml(printRoot, `<div style="font-family:Inter,system-ui,sans-serif;padding:8px;color:#0f172a;background:#fff;">${buildStatementHtml(st, fmtPrint, true)}</div>`);
      document.body.classList.add('mk-printing-statement');
      const cleanup = () => {
        document.body.classList.remove('mk-printing-statement');
        printRoot.textContent = '';
        root.removeEventListener('afterprint', cleanup);
      };
      root.addEventListener('afterprint', cleanup);
      setTimeout(() => { root.print(); }, 60);
      setTimeout(cleanup, 15000);
    });
  }

  Object.assign(root, { manageLocalRevisions, stopLocalRevision, exportExcel, safeExcelCell, exportBackupJson, triggerRestoreJson, handleRestoreJsonFile, openFinancialStatementModal, encryptBackupPayload, decryptBackupPayload, resolveRestoredWalletId, buildRestoreRpcPayload, BACKUP_PBKDF2_ITERATIONS, BACKUP_MIN_PASSWORD_LENGTH });
})(typeof window !== 'undefined' ? window : globalThis);
