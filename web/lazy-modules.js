// @depends-on: error-messages.js
/* global document */
/* ============================================================
   LAZY MODULES — Gelombang 1 roadmap 7 Des 2026 (muat bertahap)

   Modul view/fitur berat TIDAK lagi dimuat di muka. File-nya tetap
   ditulis build ke dist/app/<nama>.js dan tetap ter-precache
   Service Worker (jadi tersedia offline dan instan dari cache),
   tapi tag <script>-nya tidak ada di index.html: modul baru
   diunduh+ dieksekusi saat view-nya dibuka atau aksinya dipanggil
   pertama kali. Yang dihemat adalah byte parse/eksekusi jalur
   muat pertama (dashboard), bukan ruang cache.

   Daftar LAZY_MODULE_FILES di sini HARUS sama dengan LAZY_MODULES
   di build.mjs (dikunci tes tests/muat-bertahap.test.js).
   Urutan muat antar modul lazy mengikuti urutan daftar ini —
   dependensi antar modul lazy (mis. ui-pro-insights memakai
   fungsi ui-ai) terpenuhi karena ensureView/ensureAction memuat
   berurutan, bukan paralel.

   CSP script-src 'self' mengizinkan injeksi skrip same-origin
   (pola sama dengan web/lazy-vendors.js).
   ============================================================ */
(function (root) {
  'use strict';

  var LAZY_MODULE_FILES = [
    'ui-assets.js',
    'ui-asset-ops.js',
    'ui-debts.js',
    'ui-reports.js',
    'ui-feat-settings.js',
    'ui-reminders.js',
    'transaction-import.js',
    'ui-admin.js',
    'ui-ai.js',
    'ui-export.js',
    'finance-analysis-restore.js',
    'ui-feat-backup.js',
    'ui-pro-palette.js',
    'ui-pro-reports.js',
    'ui-pro-insights.js',
    'ui-zakat.js',
    'ui-feat-onboarding.js',
    // v3.29: amplop Ramadan (tombol Budgeting + ringkasan musim) dan
    // form/aksi target emas dalam gram.
    'ui-amplop-ramadan.js',
    'ui-goal-gold.js',
    'ui-kilas-balik.js',
    'ui-lampiran-spt.js',
    // v3.40: usulan kurs harian + ekspor data lengkap UU PDP.
    'ui-kurs-usulan.js',
    'ui-ekspor-pdp.js',
    // v3.40: PayLater & kartu kredit di halaman Utang (siklus, minimal
    // bayar, simulasi cicilan, pindah entitas) dan pelacak arisan.
    'ui-kredit.js',
    'ui-arisan.js', 'ui-shopping.js',
    // v3.40 Gelombang 4: detail transfer (laci aksi baris log),
    // pola tagihan Budgeting, kartu + notifikasi H-3 jatuh tempo.
    'ui-riwayat-mutasi.js',
    'ui-pola-tagihan.js',
    'ui-jatuh-tempo.js',
    'ui-category-icons.js'
  ];

  // View -> modul yang harus ada sebelum view itu dipakai penuh.
  // View lain (dashboard, form, histori) hanya memakai modul eager.
  // Gelombang 2 v3.28: Budgeting memuat panel Zakat (ui-zakat.js) saat
  // view itu dibuka, bukan saat boot.
  var VIEW_MODULES = {
    budgeting: ['ui-zakat.js'],
    admin: ['ui-admin.js'],
    ai: ['ui-ai.js', 'ui-pro-insights.js'],
    aset: ['ui-assets.js', 'ui-asset-ops.js', 'ui-pro-insights.js'],
    utang: ['ui-debts.js'],
    settings: ['ui-feat-settings.js', 'ui-reminders.js'],
    laporan: ['ui-reports.js', 'ui-export.js', 'finance-analysis-restore.js', 'ui-feat-backup.js', 'ui-pro-reports.js', 'transaction-import.js']
  };

  // Aksi data-action -> modul pemiliknya. Dispatcher
  // (ui-delegated-actions.js) memakai peta ini: aksi yang fungsinya
  // belum ada dimuat dulu modulnya, baru aksinya dijalankan.
  var ACTION_MODULES = {
    refreshAssetPrices: 'ui-assets.js',
    deleteAsset: 'ui-assets.js',
    topUpAsset: 'ui-asset-ops.js',
    withdrawAsset: 'ui-asset-ops.js',
    manageDebtEntity: 'ui-debts.js',
    transactDebt: 'ui-debts.js',
    resetReportFilters: 'ui-reports.js',
    downloadTransactionTemplate: 'ui-reports.js',
    importTransactionsCsv: 'ui-reports.js',
    openSharedWorkspacesModal: 'ui-feat-settings.js',
    toggleReminder: 'ui-reminders.js',
    toggleTelegramPrivatePanel: 'ui-reminders.js',
    setReminderHour: 'ui-reminders.js',
    testTelegramReminder: 'ui-reminders.js',
    // ui-admin.js
    loadAdminData: 'ui-admin.js',
    decideAccountRequest: 'ui-admin.js',
    filterAdminUsersTable: 'ui-admin.js',
    toggleUserStatus: 'ui-admin.js',
    toggleUserRole: 'ui-admin.js',
    promptNewPassword: 'ui-admin.js',
    changeOwnPassword: 'ui-admin.js',
    resetUserPassword: 'ui-admin.js',
    openTelegramPairingModal: 'ui-admin.js',
    // ui-ai.js
    configureGeminiApiKey: 'ui-ai.js',
    runAiCashflowAnalysis: 'ui-ai.js',
    copyAiCashflowSummary: 'ui-ai.js',
    updateAiKeyStatusUI: 'ui-ai.js',
    // ui-pro-insights.js (bergantung ui-ai.js — dimuat berurutan)
    openFinancialCalculatorsModal: ['ui-ai.js', 'ui-pro-insights.js'],
    clearAiChatHistory: ['ui-ai.js', 'ui-pro-insights.js'],
    runAiFinancialChat: ['ui-ai.js', 'ui-pro-insights.js'],
    openRebalanceTargetsModal: ['ui-ai.js', 'ui-pro-insights.js'],
    restoreAiAnalysisCache: ['ui-ai.js', 'ui-pro-insights.js'],
    // ui-feat-backup.js (+ restore backup yang dipisah, dimuat duluan)
    exportExcel: ['finance-analysis-restore.js', 'ui-feat-backup.js'],
    exportBackupJson: ['finance-analysis-restore.js', 'ui-feat-backup.js'],
    manageLocalRevisions: ['finance-analysis-restore.js', 'ui-feat-backup.js'],
    triggerRestoreJson: ['finance-analysis-restore.js', 'ui-feat-backup.js'],
    handleRestoreJsonFile: ['finance-analysis-restore.js', 'ui-feat-backup.js'],
    openFinancialStatementModal: ['finance-analysis-restore.js', 'ui-feat-backup.js'],
    // ui-zakat.js (Gelombang 2 v3.28: lazy)
    zakatDraftInput: 'ui-zakat.js',
    setZakatIncomeMode: 'ui-zakat.js',
    saveZakatSettings: 'ui-zakat.js',
    recordZakat: 'ui-zakat.js',
    openZakatPanel: 'ui-zakat.js',
    retryZakatGoldPrice: 'ui-zakat.js',
    useAutoZakatGoldPrice: 'ui-zakat.js',
    // ui-feat-onboarding.js (Gelombang 2 v3.28: lazy)
    openOnboardingWizard: 'ui-feat-onboarding.js',
    // ui-category-icons.js (Gelombang 2 v3.28: pemilih ikon kategori)
    pickCategoryIconUI: 'ui-category-icons.js',
    // v3.29: amplop Ramadan + target emas dalam gram
    openAmplopRamadan: 'ui-amplop-ramadan.js',
    amplopSheetSync: 'ui-amplop-ramadan.js',
    goalGoldFormSync: 'ui-goal-gold.js',
    refreshGoalGoldTarget: 'ui-goal-gold.js',
    // Gelombang 3 v3.29: Kilas Balik (Laporan + kartu musiman
    // Dashboard) dan Lampiran SPT (Aset + menu Ekspor Laporan).
    // Aksi di dalam sheet/modal-nya hanya dirender sesudah modul
    // tiba, jadi cukup pintu masuknya yang dipetakan.
    openKilasBalik: 'ui-kilas-balik.js',
    openLampiranSpt: 'ui-lampiran-spt.js',
    // v3.40: ekspor data lengkap (Pengaturan > Privasi) dan tawarannya
    // di alur hapus akun. Tombol "Pakai" usulan kurs hanya dirender
    // sesudah ui-kurs-usulan.js tiba (panel lewat proxy di bawah).
    exportAllDataPdp: 'ui-ekspor-pdp.js',
    offerPdpExportBeforeDelete: 'ui-ekspor-pdp.js',
    // v3.40: tombol di kartu dompet kredit / entitas UtangApp / detail
    // dompet (eager) dan bagian Arisan halaman Utang.
    openCreditWalletSheet: 'ui-kredit.js',
    payCreditWalletBill: 'ui-kredit.js',
    openFormPayWith: 'ui-kredit.js',
    useDebtEntityForShopping: 'ui-kredit.js',
    openShoppingPlan: 'ui-shopping.js',
    openArisanEditor: 'ui-arisan.js',
    openArisanRound: 'ui-arisan.js',
    deleteArisanGroup: 'ui-arisan.js',
    // v3.40 Gelombang 4: aksi baris transfer, pola tagihan, H-3.
    openTransferDetail: 'ui-riwayat-mutasi.js',
    acceptBillPattern: 'ui-pola-tagihan.js',
    dismissBillPattern: 'ui-pola-tagihan.js',
    dismissDueSoonItem: 'ui-jatuh-tempo.js',
    toggleDueSoonReminder: 'ui-jatuh-tempo.js',
    // ui-export.js
    exportCSV: 'ui-export.js',
    exportPDF: 'ui-export.js',
    // ui-pro-palette.js
    openCommandPalette: 'ui-pro-palette.js',
    closeCommandPalette: 'ui-pro-palette.js',
    filterCommandPalette: 'ui-pro-palette.js',
    applyTagFilter: 'ui-pro-palette.js',
    // ui-pro-reports.js
    syncReportRowCheck: 'ui-pro-reports.js',
    toggleSelectAllReport: 'ui-pro-reports.js',
    bulkEditReportCategory: 'ui-pro-reports.js',
    bulkEditReportWallet: 'ui-pro-reports.js',
    bulkDeleteReportRows: 'ui-pro-reports.js',
    openAnnualRecapModal: 'ui-pro-reports.js'
  };

  var pending = {};
  var loaded = {};

  function loadModule(file) {
    if (loaded[file]) return Promise.resolve();
    if (pending[file]) return pending[file];
    var p = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = './app/' + file;
      s.onload = function () {
        loaded[file] = true;
        // S2: pasang wrapper render (jatuh tempo utang, alokasi aset)
        // begitu fungsi lazy-nya benar-benar ada — idempoten.
        try { if (typeof root.__mkWrapViewRenderHooks === 'function') root.__mkWrapViewRenderHooks(); } catch (_) { /* wrapper gagal tidak boleh menggagalkan muat modul */ }
        resolve();
      };
      s.onerror = function () {
        delete pending[file];
        reject(new Error('Gagal memuat modul ' + file));
      };
      document.head.appendChild(s);
    });
    pending[file] = p;
    return p;
  }

  // Muat berurutan (dependensi antar modul lazy dijaga), bukan paralel.
  function ensureModules(files) {
    var list = (files || []).filter(function (f) { return LAZY_MODULE_FILES.indexOf(f) !== -1; });
    return list.reduce(function (chain, file) {
      return chain.then(function () { return loadModule(file); });
    }, Promise.resolve());
  }

  function ensureView(viewId) {
    return ensureModules(VIEW_MODULES[viewId] || []);
  }

  function modulesForAction(name) {
    var entry = ACTION_MODULES[name];
    if (!entry) return null;
    return Array.isArray(entry) ? entry.slice() : [entry];
  }

  function ensureAction(name) {
    var files = modulesForAction(name);
    if (!files) return Promise.resolve(false);
    return ensureModules(files).then(function () { return true; });
  }

  function isLoaded(file) { return Boolean(loaded[file]); }

  /* ------------------------------------------------------------
     Gelombang 2 v3.28: PROXY fungsi global milik modul lazy yang
     dipanggil LANGSUNG oleh kode eager (bukan lewat data-action):
     render dashboard (kartu "Mulai di sini", banner haul zakat) dan
     jadwal onboarding pengguna baru. Proxy memeriksa gerbang murah
     dulu; modul baru diunduh+dieksekusi bila fiturnya memang perlu
     tampil, lalu fungsi aslinya (yang menimpa proxy saat modul tiba)
     dipanggil dengan argumen yang sama. Pengguna lama (onboarding
     selesai, kartu ditutup, tanpa pengingat haul) tidak pernah
     memuat modul itu.
     ------------------------------------------------------------ */
  function installLazyProxy(name, file, gate) {
    if (typeof root[name] === 'function') return;
    var proxy = function () {
      var args = arguments;
      if (gate && gate.apply(null, args) === false) return undefined;
      return loadModule(file).then(function () {
        var real = root[name];
        if (typeof real === 'function' && real !== proxy) return real.apply(null, args);
        return undefined;
      }).catch(function (err) {
        if (typeof console !== 'undefined' && console.error) console.error(name + ' (lazy) err:', err);
        return undefined;
      });
    };
    proxy.__mkLazyProxy = file;
    root[name] = proxy;
  }

  function localDateIso(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function readStorage(key) {
    try { return root.localStorage ? root.localStorage.getItem(key) : null; } catch (_) { return null; }
  }
  function hideEl(id) {
    var doc = root.document;
    var el = doc && typeof doc.getElementById === 'function' ? doc.getElementById(id) : null;
    if (!el || !el.classList) return;
    el.classList.add('hide');
    if (id === 'zakatHaulBanner' || id === 'amplopRamadanSummary' || id === 'fxSuggestPanel' || id === 'dueSoonCard' || id === 'billPatternSuggestions') el.textContent = '';
  }

  // Kartu "Mulai di sini" (ui-feat-onboarding.js shouldShowStartCard):
  // tampil hanya bila belum ditutup, akun baru ATAU kartu pernah
  // tampil (seen), dan < 2 langkah selesai. Gerbang ini menghitung
  // syarat yang sama dari data yang sama; tes paritas
  // tests/v328-lazy-boot.test.js menjaganya tetap sama.
  function startCardMayShow() {
    var DB = root.DB || {};
    var state = {};
    try { state = JSON.parse(readStorage('mk_start_card_v1') || '{}') || {}; } catch (_) { state = {}; }
    if (state.dismissed === true) return false;
    var tx = DB.transactions && DB.transactions.length;
    var wallets = (DB.wallets || []).length;
    var fresh = !tx && !(DB.budgets && DB.budgets.length) && !(DB.goals && DB.goals.length) && wallets <= 1;
    if (!fresh && state.seen !== true) return false;
    var done = state.done && typeof state.done === 'object' ? state.done : {};
    var pd = Number(DB.payrollDay);
    var count = 0;
    if (done.tx === true || tx) count += 1;
    if (done.wallets === true || wallets > 1 || DB.primaryBankWalletId) count += 1;
    if (done.payroll === true || (Number.isFinite(pd) && pd !== 28)) count += 1;
    return count < 2;
  }

  // Banner haul zakat dashboard (ui-zakat.js renderZakatHaulBanner):
  // tampil hanya bila pengguna opt-in pengingat DAN haul dekat/lewat.
  function zakatHaulMayShow() {
    var fp = root.FinancePro;
    if (!root.isDataReady || !fp || typeof fp.zakatHaulStatus !== 'function' || typeof fp.normalizeZakatSettings !== 'function') return false;
    var DB = root.DB || {};
    var settings = fp.normalizeZakatSettings(DB.zakatSettings).settings || {};
    var today = typeof root.localToday === 'function' ? root.localToday() : localDateIso(new Date());
    return Boolean(fp.zakatHaulStatus(settings.haulDate, today, settings.haulReminder).showReminder);
  }

  // Ringkasan Amplop Ramadan di Budgeting (ui-amplop-ramadan.js
  // renderAmplopRamadanSummary): modul hanya dimuat bila ada budget
  // kategori amplop dalam ±2 bulan dari hari ini. Musim aktif atau
  // tidak diputuskan modul itu (butuh kalender Hijriah). Nama kunci
  // = AMPLOP_DEFS (paritas dikunci tests/v329-amplop-ramadan.test.js).
  var AMPLOP_CATEGORY_KEYS = ['zakat fitrah', 'mudik', 'baju lebaran', 'angpao/salam tempel', 'takjil & bukber', 'hampers/parcel'];
  function amplopSummaryMayShow() {
    var DB = root.DB || {};
    if (!root.isDataReady || !Array.isArray(DB.budgets) || !DB.budgets.length) return false;
    var today = typeof root.localToday === 'function' ? root.localToday() : localDateIso(new Date());
    var nowIdx = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1;
    return DB.budgets.some(function (b) {
      var key = String((b && b.kategori) || '').trim().toLocaleLowerCase();
      if (AMPLOP_CATEGORY_KEYS.indexOf(key) === -1) return false;
      var m = /^(\d{4})-(\d{2})/.exec(String(b.bulan || ''));
      if (!m) return false;
      return Math.abs(Number(m[1]) * 12 + Number(m[2]) - 1 - nowIdx) <= 2;
    });
  }

  installLazyProxy('renderStartHereCard', 'ui-feat-onboarding.js', function () {
    if (startCardMayShow()) return true;
    hideEl('startHereCard');
    return false;
  });
  // Wizard pengguna baru (ui-feat-onboarding.js maybeRunNewUserOnboarding):
  // akun yang sudah punya data ditandai selesai di sini persis seperti
  // fungsi aslinya, jadi akun lama tidak pernah mengunduh modulnya.
  installLazyProxy('maybeRunNewUserOnboarding', 'ui-feat-onboarding.js', function () {
    if (!root.isDataReady || readStorage('mk_onboarding_done_v1') === '1') return false;
    var DB = root.DB || {};
    var fresh = !(DB.transactions && DB.transactions.length) && !(DB.budgets && DB.budgets.length) && !(DB.goals && DB.goals.length);
    if (fresh) return true;
    try { if (root.localStorage) root.localStorage.setItem('mk_onboarding_done_v1', '1'); } catch (_) { /* abaikan */ }
    return false;
  });
  installLazyProxy('openOnboardingWizard', 'ui-feat-onboarding.js');
  installLazyProxy('renderZakatHaulBanner', 'ui-zakat.js', function () {
    if (zakatHaulMayShow()) return true;
    hideEl('zakatHaulBanner');
    return false;
  });
  installLazyProxy('renderAmplopRamadanSummary', 'ui-amplop-ramadan.js', function () {
    if (amplopSummaryMayShow()) return true;
    hideEl('amplopRamadanSummary');
    return false;
  });

  // v3.40: panel usulan kurs harian di Pengaturan (#fxSuggestPanel,
  // ui-kurs-usulan.js). Modul + query kursnya hanya dimuat bila ada
  // dompet mata uang asing; pengguna Rupiah saja tidak mengunduh apa pun.
  function fxSuggestMayShow() {
    if (!root.isDataReady) return false;
    var wallets = (root.DB && root.DB.wallets) || [];
    var c = root.FinanceAnalysisCore;
    for (var i = 0; i < wallets.length; i += 1) {
      var w = wallets[i];
      if (!w) continue;
      var code = c && typeof c.walletCurrency === 'function'
        ? c.walletCurrency(w) : String(w.currency || 'IDR').trim().toUpperCase();
      if (code !== 'IDR') return true;
    }
    return false;
  }
  installLazyProxy('renderFxSuggestPanel', 'ui-kurs-usulan.js', function () {
    if (fxSuggestMayShow()) return true;
    hideEl('fxSuggestPanel');
    return false;
  });

  /* ------------------------------------------------------------
     v3.40 halaman Utang: bagian "PayLater & Kartu Kredit" dan
     "Arisan". Modul baru diunduh hanya bila ada dompet kredit /
     grup arisan; tanpa data, keadaan kosong statis di
     src/utang.html yang tampil (tombolnya lewat ACTION_MODULES).
     ------------------------------------------------------------ */
  function creditSectionMayShow() {
    var DB = root.DB || {};
    return Boolean(root.isDataReady) && (DB.wallets || []).some(function (w) {
      var k = String((w && w.kind) || '').toLowerCase();
      return k === 'credit_card' || k === 'paylater';
    });
  }
  function arisanPanelMayShow() {
    var DB = root.DB || {};
    var groups = DB.arisanGroups;
    return Boolean(root.isDataReady) && Boolean(groups) && typeof groups === 'object' && Object.keys(groups).length > 0;
  }
  function showEmptyState(emptyId, listId) {
    var doc = root.document;
    if (!doc || typeof doc.getElementById !== 'function') return;
    var empty = doc.getElementById(emptyId);
    var list = doc.getElementById(listId);
    if (empty && empty.classList) empty.classList.remove('hide');
    if (list) list.textContent = '';
  }
  installLazyProxy('renderCreditDebtSection', 'ui-kredit.js', function () {
    if (creditSectionMayShow()) return true;
    showEmptyState('creditDebtEmpty', 'list-kredit');
    return false;
  });
  installLazyProxy('renderArisanPanel', 'ui-arisan.js', function () {
    if (arisanPanelMayShow()) return true;
    showEmptyState('arisanEmpty', 'arisanList');
    return false;
  });

  /* ------------------------------------------------------------
     v3.40 Gelombang 4: kartu "Jatuh tempo 3 hari lagi" Dashboard
     (ui-jatuh-tempo.js) hanya dimuat bila ada sumber jatuh tempo:
     jadwal rutin pengeluaran aktif, dompet kartu kredit/PayLater
     bertanggal jatuh tempo, atau tanggal tempo utang. Usulan pola
     tagihan Budgeting (ui-pola-tagihan.js) butuh >= 3 transaksi.
     ------------------------------------------------------------ */
  function dueSoonMayShow() {
    if (!root.isDataReady) return false;
    var DB = root.DB || {};
    var rec = (DB.recurring || []).some(function (r) {
      return r && r.tipe === 'Pengeluaran' && String(r.active) !== 'false' && r.active !== false;
    });
    if (rec) return true;
    var credit = (DB.wallets || []).some(function (w) {
      return w && (w.kind === 'credit_card' || w.kind === 'paylater') && Number(w.dueDay) >= 1;
    });
    if (credit) return true;
    var debts = DB.debtDueDates && typeof DB.debtDueDates === 'object' ? DB.debtDueDates : {};
    return Object.keys(debts).length > 0;
  }
  function billPatternMayShow() {
    var DB = root.DB || {};
    return Boolean(root.isDataReady && DB.transactions && DB.transactions.length >= 3);
  }
  installLazyProxy('renderDueSoonCard', 'ui-jatuh-tempo.js', function () {
    if (dueSoonMayShow()) return true;
    hideEl('dueSoonCard');
    return false;
  });
  installLazyProxy('renderDueSoonSettings', 'ui-jatuh-tempo.js');
  installLazyProxy('renderBillPatternSuggestions', 'ui-pola-tagihan.js', function () {
    if (billPatternMayShow()) return true;
    hideEl('billPatternSuggestions');
    return false;
  });

  /* ------------------------------------------------------------
     Gelombang 3 v3.29: kartu musiman Kilas Balik di Dashboard
     (#kilasBalikCard, markup statis di src/dashboard.html). Tampil
     15 Des–31 Jan untuk tahun rekap bawaan (Desember = tahun ini,
     Januari = tahun lalu), hanya bila tahun itu punya >= 10
     transaksi, dan belum ditutup untuk tahun yang sama. Gerbang ini
     cukup murah untuk tiap render Dashboard; ui-kilas-balik.js baru
     diunduh saat tombol "Lihat Kilas Balik" diketuk (ACTION_MODULES).
     ------------------------------------------------------------ */
  var KILAS_BALIK_CARD_KEY = 'mk_kilas_balik_card_v1';
  var KILAS_BALIK_CARD_MIN_TX = 10;

  function kilasBalikSeasonYear(todayIso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(todayIso || '').slice(0, 10));
    if (!m) return '';
    var month = Number(m[2]);
    if (month === 12 && Number(m[3]) >= 15) return m[1];
    if (month === 1) return String(Number(m[1]) - 1);
    return '';
  }

  function kilasBalikToday() {
    return typeof root.localToday === 'function' ? root.localToday() : localDateIso(new Date());
  }

  function kilasBalikCardMayShow() {
    var year = kilasBalikSeasonYear(kilasBalikToday());
    if (!year) return '';
    var state = {};
    try { state = JSON.parse(readStorage(KILAS_BALIK_CARD_KEY) || '{}') || {}; } catch (_) { state = {}; }
    if (String(state.dismissedYear || '') === year) return '';
    var list = (root.DB && root.DB.transactions) || [];
    var count = 0;
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && String(list[i].tanggal || '').slice(0, 4) === year) {
        count += 1;
        if (count >= KILAS_BALIK_CARD_MIN_TX) return year;
      }
    }
    return '';
  }

  function renderKilasBalikCard() {
    var doc = root.document;
    var el = doc && typeof doc.getElementById === 'function' ? doc.getElementById('kilasBalikCard') : null;
    if (!el || !el.classList) return;
    var year = root.isDataReady ? kilasBalikCardMayShow() : '';
    if (!year) { el.classList.add('hide'); return; }
    var label = doc.getElementById('kilasBalikCardYear');
    if (label) label.textContent = year;
    el.classList.remove('hide');
  }

  function dismissKilasBalikCard() {
    var year = kilasBalikSeasonYear(kilasBalikToday());
    if (year) {
      try { if (root.localStorage) root.localStorage.setItem(KILAS_BALIK_CARD_KEY, JSON.stringify({ dismissedYear: year })); } catch (_) { /* tetap disembunyikan sesi ini */ }
    }
    hideEl('kilasBalikCard');
  }

  root.renderKilasBalikCard = renderKilasBalikCard;
  root.dismissKilasBalikCard = dismissKilasBalikCard;
  // Panel view Dashboard didaftarkan sesudah semua modul defer jalan
  // (ui-shell.js memasang mkLazyRender setelah file ini dimuat).
  (function registerKilasBalikPanel() {
    var doc = root.document;
    if (!doc || typeof doc.addEventListener !== 'function') return;
    doc.addEventListener('DOMContentLoaded', function () {
      if (root.mkLazyRender && typeof root.mkLazyRender.register === 'function') {
        root.mkLazyRender.register('dashboard', 'renderKilasBalikCard', renderKilasBalikCard);
        // Dibaca dari root tiap kali: proxy berpagar di atas, lalu
        // fungsi asli ui-kurs-usulan.js sesudah modulnya tiba.
        root.mkLazyRender.register('settings', 'renderFxSuggestPanel', function () {
          return typeof root.renderFxSuggestPanel === 'function' ? root.renderFxSuggestPanel() : undefined;
        });
        // v3.40: nama global dibaca saat dipanggil — proxy diganti
        // fungsi asli begitu modulnya tiba.
        root.mkLazyRender.register('dashboard', 'renderDueSoonCard', function () { return root.renderDueSoonCard(); });
        root.mkLazyRender.register('settings', 'renderDueSoonSettings', function () { return root.renderDueSoonSettings(); });
        root.mkLazyRender.register('budgeting', 'renderBillPatternSuggestions', function () { return root.renderBillPatternSuggestions(); });
      }
    });
  })();

  root.mkLazy = {
    files: LAZY_MODULE_FILES.slice(),
    viewModules: VIEW_MODULES,
    actionModules: ACTION_MODULES,
    ensureModules: ensureModules,
    ensureView: ensureView,
    ensureAction: ensureAction,
    modulesForAction: modulesForAction,
    isLoaded: isLoaded,
    __gates: {
      startCardMayShow: startCardMayShow,
      zakatHaulMayShow: zakatHaulMayShow,
      amplopSummaryMayShow: amplopSummaryMayShow,
      fxSuggestMayShow: fxSuggestMayShow,
      kilasBalikSeasonYear: kilasBalikSeasonYear,
      kilasBalikCardMayShow: kilasBalikCardMayShow,
      creditSectionMayShow: creditSectionMayShow,
      arisanPanelMayShow: arisanPanelMayShow,
      dueSoonMayShow: dueSoonMayShow,
      billPatternMayShow: billPatternMayShow
    },
    __amplopCategoryKeys: AMPLOP_CATEGORY_KEYS.slice()
  };
})(typeof window !== 'undefined' ? window : globalThis);
