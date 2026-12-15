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
    'ui-feat-backup.js',
    'ui-pro-palette.js',
    'ui-pro-reports.js',
    'ui-pro-insights.js'
  ];

  // View -> modul yang harus ada sebelum view itu dipakai penuh.
  // View lain (dashboard, form, histori, budgeting, utang, settings)
  // hanya memakai modul eager.
  var VIEW_MODULES = {
    admin: ['ui-admin.js'],
    ai: ['ui-ai.js', 'ui-pro-insights.js'],
    aset: ['ui-assets.js', 'ui-asset-ops.js', 'ui-pro-insights.js'],
    utang: ['ui-debts.js'],
    settings: ['ui-feat-settings.js', 'ui-reminders.js'],
    laporan: ['ui-reports.js', 'ui-export.js', 'ui-feat-backup.js', 'ui-pro-reports.js', 'transaction-import.js']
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
    setReminderHour: 'ui-reminders.js',
    testTelegramReminder: 'ui-reminders.js',
    // ui-admin.js
    loadAdminData: 'ui-admin.js',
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
    // ui-feat-backup.js
    exportExcel: 'ui-feat-backup.js',
    exportBackupJson: 'ui-feat-backup.js',
    triggerRestoreJson: 'ui-feat-backup.js',
    handleRestoreJsonFile: 'ui-feat-backup.js',
    openFinancialStatementModal: 'ui-feat-backup.js',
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

  root.mkLazy = {
    files: LAZY_MODULE_FILES.slice(),
    viewModules: VIEW_MODULES,
    actionModules: ACTION_MODULES,
    ensureModules: ensureModules,
    ensureView: ensureView,
    ensureAction: ensureAction,
    modulesForAction: modulesForAction,
    isLoaded: isLoaded
  };
})(typeof window !== 'undefined' ? window : globalThis);
