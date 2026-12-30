/* global DB, FinanceAnalysis, walletBalances, localToday, openForm, switchView, triggerReceiptOcr */
/* ============================================================
   WIDGET SNAPSHOT — FASE B (audit dashboard saran 10)
   ------------------------------------------------------------
   Snapshot-push untuk widget Android layar utama. Setiap kali
   data selesai dimuat (dan saat aplikasi ke background), modul
   ini mendorong RINGKASAN ke plugin native `WidgetSnapshot`
   (SharedPreferences `mykeuguech_widget`, ditulis plugin itu
   sendiri) — widget native membaca file itu dan menampilkan
   snapshot + stempel waktu.

   Yang didorong HANYA: saldo total (uang aktif semua dompet),
   runway (status + aman/hari + sisa hari siklus + nama dompet
   acuan), dan stempel waktu. TANPA rincian transaksi, TANPA
   token/sesi, TANPA kredensial, TANPA panggilan jaringan.

   v3.20.30 (A1) — PRIVASI: bila aplikasi terkunci PIN, atau mode
   sembunyikan nominal aktif, atau saklar "Tampilkan saldo di
   widget" mati, snapshot yang didorong BERTANDA `masked: true`
   dengan saldo + safeDaily harian DIKOSONGKAN — sisi native
   menampilkan "••••", bukan angka. Snapshot termask sengaja tetap
   didorong (bukan dilewati) supaya snapshot LAMA yang masih berisi
   saldo tertimpa saat PIN diaktifkan / aplikasi terkunci.

   Fail-soft: plugin tidak ada (web/PWA) atau push gagal → modul
   diam-diam tidak melakukan apa-apa; aplikasi TIDAK BOLEH rusak
   karena widget. Semua push dibungkus try/catch dan tidak
   memblokir render.

   Pola: sama seperti web/native-bridge.js — IIFE klasik, baca
   plugin lewat `root.Capacitor.Plugins`, tanpa import (repo ini
   tidak memakai bundler untuk web/*.js).
   ============================================================ */
(function (root) {
  'use strict';

  var PLUGIN_NAME = 'WidgetSnapshot';
  var SNAPSHOT_VERSION = 1;
  var PUSH_DEBOUNCE_MS = 5000;
  // Tambal lag 2 langkah 2: push sesudah renderAll TIDAK lagi
  // menempel jalur catat. Dijadwalkan idle: tunggu jeda tenang
  // (catat beruntun menggeser jadwal), lalu requestIdleCallback.
  // Push paksa (background/logout/masked) tetap seketika.
  var PUSH_IDLE_DELAY_MS = 6000;
  var PUSH_IDLE_TIMEOUT_MS = 4000;
  var RUNWAY_STATUS_OK = ['aman', 'caution', 'deficit'];
  var WIDGET_SHOW_BALANCE_KEY = 'mk_widget_show_balance';
  var MASKED_TEXT = '••••';
  // G9: pilihan tema widget — tepat 5 tema resmi aplikasi.
  // Indigo/Mission sengaja dihapus Liandi, JANGAN dihidupkan lagi.
  var WIDGET_THEME_KEY = 'mk_widget_theme';
  var WIDGET_THEMES = ['forest', 'pink', 'blue', 'pixel', 'ramp'];
  var WIDGET_THEME_META = {
    forest: { label: 'Forest', bg: '#F2F7F3', accent: '#176B4D', ink: '#17241E' },
    pink: { label: 'Pink', bg: '#FFF5F9', accent: '#BE185D', ink: '#422338' },
    blue: { label: 'Blue', bg: '#F2F8FE', accent: '#2563EB', ink: '#172F4B' },
    pixel: { label: 'Pixel', bg: '#E7EDCF', accent: '#306230', ink: '#0F380F' },
    ramp: { label: 'Ramp', bg: '#FFFFFF', accent: '#E4F222', ink: '#0C0A08' }
  };
  function normalizeWidgetTheme(value) {
    var v = String(value || '').toLowerCase();
    return WIDGET_THEMES.indexOf(v) >= 0 ? v : 'forest';
  }
  function getWidgetTheme() {
    try { return normalizeWidgetTheme(localStorage.getItem(WIDGET_THEME_KEY)); }
    catch (_) { return 'forest'; }
  }
  function setWidgetTheme(value) {
    var theme = normalizeWidgetTheme(value);
    try { localStorage.setItem(WIDGET_THEME_KEY, theme); } catch (_) { /* ignore */ }
    return theme;
  }

  // v3.20.30 (A1) — PRIVASI SALDO WIDGET. Saldo di widget HARUS
  // disembunyikan ("••••") bila SALAH SATU benar:
  //   (a) aplikasi terkunci PIN (hash ada, sesi belum unlocked);
  //   (b) mode sembunyikan nominal (ikon mata) aktif;
  //   (c) saklar "Tampilkan saldo di widget" mati — default-nya MATI
  //       bila PIN aktif, HIDUP bila tanpa PIN (keputusan desain:
  //       yang paling melindungi privasi; pengguna ber-PIN harus
  //       memilih eksplisit untuk menampilkan saldo di layar utama).
  //   Saklar yang sudah dipilih eksplisit ('1'/'0') tidak pernah
  //   ditimpa default. Terkunci SELALU menang atas saklar: saklar
  //   hidup pun tetap "••••" selama terkunci.
  function isPinActive() {
    try { return Boolean(localStorage.getItem('mk_app_pin_hash')); } catch (_) { return false; }
  }
  // G9 (audit privasi): kunci aplikasi kini bisa biometrik-saja
  // (G7) — hash PIN lama dihapus saat migrasi, jadi cek hash saja
  // membuat widget pengguna biolock TIDAK termask saat terkunci.
  // Kunci aktif = hash PIN lama ATAU blob biolock terdaftar.
  function isAppLockActive() {
    try {
      if (localStorage.getItem('mk_app_pin_hash')) return true;
      var blob = JSON.parse(localStorage.getItem('mk_biolock_v1') || 'null');
      return Boolean(blob && blob.format === 'mk-biolock-v1');
    } catch (_) { return isPinActive(); }
  }
  function isPinLocked() {
    try {
      return isAppLockActive() && sessionStorage.getItem('mk_pin_unlocked') !== '1';
    } catch (_) { return false; }
  }
  function isWidgetBalanceShown() {
    try {
      var v = localStorage.getItem(WIDGET_SHOW_BALANCE_KEY);
      if (v === '1') return true;
      if (v === '0') return false;
    } catch (_) { /* ignore */ }
    return !isAppLockActive();
  }
  function isWidgetBalanceMasked() {
    try { if (root.hideNominal) return true; } catch (_) { /* ignore */ }
    if (isPinLocked()) return true;
    return !isWidgetBalanceShown();
  }

  // -- Format ringkas ala widget: "Rp 45,2 jt", "Rp 320 rb" --------
  function formatWidgetAmount(value) {
    // null/undefined/'' bukan angka — jangan jadi "Rp 0" (Number(null)
    // === 0). Nilai 0 yang sebenarnya (0, "0") tetap "Rp 0".
    if (value === null || value === undefined || value === '') return null;
    var n = Number(value);
    if (!Number.isFinite(n)) return null;
    var sign = n < 0 ? '-' : '';
    var abs = Math.abs(n);
    var oneDecimal = function (x) {
      return x.toFixed(1).replace('.', ',').replace(',0', '');
    };
    if (abs >= 1000000000) return sign + 'Rp ' + oneDecimal(abs / 1000000000) + ' M';
    if (abs >= 1000000) return sign + 'Rp ' + oneDecimal(abs / 1000000) + ' jt';
    if (abs >= 1000) return sign + 'Rp ' + oneDecimal(abs / 1000) + ' rb';
    return sign + 'Rp ' + String(Math.round(abs));
  }

  // "14.32" dari epoch ms, memakai zona waktu perangkat (di HP
  // Liandi = WIB). Hanya bentuknya yang diuji, bukan nilai mutlak,
  // supaya tes lolos di TZ mana pun.
  function formatWidgetTime(epochMs) {
    var d = new Date(Number(epochMs) || 0);
    var hh = String(d.getHours()).padStart(2, '0');
    var mm = String(d.getMinutes()).padStart(2, '0');
    return hh + '.' + mm;
  }

  // "Rp 45.200.000" (teks #dash-saldo-aktif, formatRupiah penuh)
  // atau "Rp 45,2 jt" → angka. Gagal parse → null.
  function parseSaldoText(text) {
    var raw = String(text || '').trim();
    if (!raw) return null;
    var compact = raw.match(/(-?)\s*Rp\s*([\d.,]+)\s*(jt|rb|M)\b/i);
    if (compact) {
      var mult = compact[3].toLowerCase() === 'jt' ? 1000000
        : compact[3].toLowerCase() === 'rb' ? 1000 : 1000000000;
      var base = Number(compact[2].replace(/\./g, '').replace(',', '.'));
      if (!Number.isFinite(base)) return null;
      return Math.round((compact[1] === '-' ? -1 : 1) * base * mult);
    }
    var digits = raw.replace(/[^0-9,-]/g, '').replace(/\./g, '').replace(',', '.');
    if (!digits || digits === '-') return null;
    var n = Number(digits);
    return Number.isFinite(n) ? Math.round(n) : null;
  }

  // Bentuk snapshot v1 yang dibaca widget native (org.json).
  // Mengembalikan null bila tidak ada satu pun data berguna — jangan
  // timpa snapshot bagus di widget dengan snapshot kosong.
  function buildWidgetSnapshot(input) {
    var src = input || {};
    // A1: snapshot termask tetap dikembalikan (bukan null) — tujuannya
    // MENIMPA snapshot lama yang masih berisi saldo.
    var masked = src.masked === true;
    var saldo = null;
    if (src.saldo !== null && src.saldo !== undefined && Number.isFinite(Number(src.saldo))) {
      saldo = Math.round(Number(src.saldo));
    }
    var runway = null;
    var rw = src.runway || null;
    if (rw && RUNWAY_STATUS_OK.indexOf(String(rw.status)) >= 0) {
      // Terima dua bentuk: mentah dari computeCashflowRunway
      // (safeDailyBudget/daysLeftInCycle/referenceWalletName) DAN
      // bentuk snapshot v1 yang sudah dinormalisasi
      // (safeDaily/daysLeft/wallet) — supaya normalisasi idempotent
      // bila collectWidgetSnapshotData sudah menormalisasi dulu lalu
      // pushWidgetSnapshot menormalisasi lagi.
      var safeDaily = Number(rw.safeDailyBudget !== undefined ? rw.safeDailyBudget : rw.safeDaily);
      var daysLeft = Number(rw.daysLeftInCycle !== undefined ? rw.daysLeftInCycle : rw.daysLeft);
      if (Number.isFinite(safeDaily) && Number.isFinite(daysLeft)) {
        runway = {
          status: String(rw.status),
          safeDaily: Math.max(0, Math.round(safeDaily)),
          daysLeft: Math.max(0, Math.round(daysLeft)),
          wallet: String(rw.referenceWalletName || rw.wallet || '')
        };
      }
    }
    var updatedAt = Number(src.updatedAt) > 0 ? Math.round(Number(src.updatedAt)) : Date.now();
    // G9: field aditif di snapshot v1 (tema + pengeluaran hari ini
    // IDR). Native lama mengabaikan field tak dikenal; native baru
    // memberi default aman bila field absen — kontrak v1 utuh,
    // versi TIDAK dinaikkan supaya plugin APK lama tetap menerima.
    var theme = normalizeWidgetTheme(src.theme);
    var todayExpense = null;
    if (src.todayExpense !== null && src.todayExpense !== undefined &&
        Number.isFinite(Number(src.todayExpense))) {
      todayExpense = Math.max(0, Math.round(Number(src.todayExpense)));
    }
    if (masked) {
      // Nominal disembunyikan: saldo + safeDaily harian dikosongkan,
      // status runway + sisa hari + nama dompet tetap tampil (bukan
      // nominal). `masked: true` dibaca sisi native (MkWidgetProvider)
      // untuk menampilkan "••••".
      if (runway) runway.safeDaily = null;
      return { v: SNAPSHOT_VERSION, saldo: null, runway: runway, masked: true, theme: theme, todayExpense: null, updatedAt: updatedAt };
    }
    if (saldo === null && runway === null) return null;
    return { v: SNAPSHOT_VERSION, saldo: saldo, runway: runway, theme: theme, todayExpense: todayExpense, updatedAt: updatedAt };
  }

  function collectWidgetSnapshotData() {
    try {
      if (!root.isDataReady || !root.DB) return null;
      var db = root.DB;
      var saldo = null;
      if (typeof root.walletBalances === 'function') {
        try {
          var wb = root.walletBalances() || {};
          // G5: widget menampilkan saldo Rupiah saja; saldo valas
          // tidak dicampur (kontrak snapshot v1 tidak berubah).
          var idrIds = {};
          var creditIds = {};
          var hasWallets = Array.isArray(db.wallets) && db.wallets.length > 0;
          (db.wallets || []).forEach(function (w) {
            if (String((w && w.currency) || 'IDR').toUpperCase() === 'IDR') idrIds[w.id] = true;
            var kind = String((w && w.kind) || '').toLowerCase();
            if (kind === 'credit_card' || kind === 'paylater') creditIds[w.id] = true;
          });
          // v3.40: sama dengan Uang Aktif Dashboard — tagihan kartu
          // kredit/PayLater (saldo negatif) adalah utang, bukan uang.
          saldo = Object.keys(wb).reduce(function (acc, key) {
            if (hasWallets && !idrIds[key]) return acc;
            var v = Number(wb[key]);
            if (!Number.isFinite(v)) return acc;
            if (creditIds[key] && v < 0) return acc;
            return acc + v;
          }, 0);
        } catch (_) { saldo = null; }
      }
      if (saldo === null) {
        var el = root.document && typeof root.document.getElementById === 'function'
          ? root.document.getElementById('dash-saldo-aktif') : null;
        saldo = el ? parseSaldoText(el.innerText || el.textContent || '') : null;
      }
      var runway = null;
      if (typeof root.localToday === 'function') {
        try {
          // Tambal lag 2: runway ter-cache per versi data (flows
          // dibagi dashboard) — collect di idle tidak memindai
          // ulang seluruh transaksi.
          if (root.mkAgg && typeof root.mkAgg.runway === 'function') {
            runway = root.mkAgg.runway(root.localToday());
          } else if (typeof FinanceAnalysis !== 'undefined' && FinanceAnalysis &&
            typeof FinanceAnalysis.computeCashflowRunway === 'function') {
            runway = FinanceAnalysis.computeCashflowRunway(
              db, db.currentPeriod, db.payrollDay, root.localToday());
          }
        } catch (_) { runway = null; }
      }
      // Kembalikan snapshot v1 yang SUDAH dinormalisasi (runway bentuk
      // {status, safeDaily, daysLeft, wallet}, sesuai kontrak §2) —
      // bukan objek mentah computeCashflowRunway — supaya pemanggil
      // (pushWidgetSnapshot) dan tes membaca bentuk yang sama.
      // Bila saldo DAN runway dua-duanya kosong → null, KECUALI
      // termask: snapshot termask tetap dikembalikan supaya menimpa
      // snapshot lama yang berisi saldo (A1).
      // G9: pengeluaran hari ini (IDR saja, G5 — valas tidak
      // dicampur/dikonversi; widget berlabel "Saldo Rupiah").
      var todayExpense = null;
      try {
        var today = typeof root.localToday === 'function' ? root.localToday() : null;
        var computeTodayExpense = function () {
          if (today && Array.isArray(db.transactions)) {
          var walletCur = {};
          (db.wallets || []).forEach(function (w) {
            walletCur[w.id] = String((w && w.currency) || 'IDR').toUpperCase();
          });
          todayExpense = db.transactions.reduce(function (acc, tx) {
            if (!tx || tx.tipe !== 'Pengeluaran' || tx.tanggal !== today) return acc;
            var cur = String(tx.currency || walletCur[tx.walletId] || 'IDR').toUpperCase();
            if (cur !== 'IDR') return acc;
            var n = Number(tx.nominal);
            return acc + (Number.isFinite(n) && n > 0 ? n : 0);
            }, 0);
          }
          return todayExpense;
        };
        todayExpense = (root.mkAgg && today)
          ? root.mkAgg.get('todayExpense|' + today, computeTodayExpense)
          : computeTodayExpense();
      } catch (_) { todayExpense = null; }
      return buildWidgetSnapshot({ saldo: saldo, runway: runway, masked: isWidgetBalanceMasked(), theme: getWidgetTheme(), todayExpense: todayExpense, updatedAt: Date.now() });
    } catch (_) {
      return null;
    }
  }

  function getWidgetPlugin() {
    try {
      return (root.Capacitor && root.Capacitor.Plugins && root.Capacitor.Plugins[PLUGIN_NAME]) || null;
    } catch (_) {
      return null;
    }
  }

  function isNativeApp() {
    try {
      return Boolean(root.Capacitor && typeof root.Capacitor.isNativePlatform === 'function' &&
        root.Capacitor.isNativePlatform());
    } catch (_) {
      return false;
    }
  }

  var lastPushAt = 0;
  var lastResult = { ok: false, reason: 'belum pernah push', at: 0 };
  // Sidik jari isi snapshot terakhir yang TERKIRIM (tanpa
  // updatedAt): push idle yang isinya sama persis dilewati —
  // widget sudah akurat, tidak perlu bangunkan plugin native.
  var lastPushedFingerprint = null;
  var scheduledTimer = null;
  var scheduledIdleId = null;
  function snapshotFingerprint(snapshot) {
    if (!snapshot) return null;
    var copy = {};
    Object.keys(snapshot).forEach(function (k) {
      if (k !== 'updatedAt') copy[k] = snapshot[k];
    });
    return JSON.stringify(copy);
  }
  function cancelScheduledPush() {
    if (scheduledTimer !== null) { clearTimeout(scheduledTimer); scheduledTimer = null; }
    if (scheduledIdleId !== null && typeof root.cancelIdleCallback === 'function') {
      root.cancelIdleCallback(scheduledIdleId);
    }
    scheduledIdleId = null;
  }
  // Jadwalkan push idle sesudah renderAll. Coalesce: panggilan
  // berikutnya menggeser jadwal, jadi catat beruntun hanya
  // menghasilkan satu push sesudah pengguna tenang.
  function scheduleWidgetSnapshotPush() {
    if (!isNativeApp()) return false;
    cancelScheduledPush();
    scheduledTimer = setTimeout(function () {
      scheduledTimer = null;
      var run = function () {
        scheduledIdleId = null;
        pushWidgetSnapshot();
      };
      if (typeof root.requestIdleCallback === 'function') {
        scheduledIdleId = root.requestIdleCallback(run, { timeout: PUSH_IDLE_TIMEOUT_MS });
      } else {
        run();
      }
    }, PUSH_IDLE_DELAY_MS);
    return true;
  }

  // Dorong snapshot ke native. Tidak pernah throw. Mengembalikan
  // Promise<boolean>: true hanya bila snapshot benar-benar terkirim.
  async function pushWidgetSnapshot(options) {
    var opts = options || {};
    if (opts.force) cancelScheduledPush();
    try {
      if (!isNativeApp()) { lastResult = { ok: false, reason: 'bukan aplikasi native', at: Date.now() }; return false; }
      var plugin = getWidgetPlugin();
      if (!plugin || typeof plugin.pushSnapshot !== 'function') {
        lastResult = { ok: false, reason: 'plugin WidgetSnapshot tidak ada', at: Date.now() };
        return false;
      }
      var now = Date.now();
      if (!opts.force && now - lastPushAt < PUSH_DEBOUNCE_MS) {
        lastResult = { ok: false, reason: 'debounce', at: now };
        return false;
      }
      // Audit I: logout mendorong snapshot TERMASK eksplisit agar
      // saldo akun sebelumnya tidak tertinggal di widget.
      var snapshot = opts.masked
        ? buildWidgetSnapshot({ masked: true, theme: getWidgetTheme(), updatedAt: now })
        : buildWidgetSnapshot(collectWidgetSnapshotData());
      if (!snapshot) {
        lastResult = { ok: false, reason: 'tidak ada data snapshot', at: now };
        return false;
      }
      snapshot.lang = root.document?.documentElement?.lang === 'en' ? 'en' : 'id';
      var fingerprint = snapshotFingerprint(snapshot);
      if (!opts.force && fingerprint !== null && fingerprint === lastPushedFingerprint) {
        lastResult = { ok: false, reason: 'tidak berubah sejak push terakhir', at: now };
        return false;
      }
      await plugin.pushSnapshot({ snapshot: JSON.stringify(snapshot) });
      lastPushedFingerprint = fingerprint;
      lastPushAt = now;
      lastResult = { ok: true, reason: 'terkirim', at: now };
      return true;
    } catch (err) {
      try { console.warn('Widget snapshot gagal (diabaikan):', err); } catch (_) { /* ignore */ }
      lastResult = { ok: false, reason: 'plugin_error', at: Date.now() };
      return false;
    }
  }

  // Aksi deep-link widget — peta yang SAMA dengan
  // handlePwaShortcutAction di ui-feat-account.js (pengeluaran /
  // pemasukan / scan / budgeting). Dipanggil sekali per aksi
  // (consume-once di sisi native).
  function dispatchWidgetAction(action) {
    var act = String(action || '').toLowerCase();
    if (!act) return false;
    try {
      if (act === 'pengeluaran' && typeof root.openForm === 'function') { root.openForm('Pengeluaran'); return true; }
      if (act === 'pemasukan' && typeof root.openForm === 'function') { root.openForm('Pemasukan'); return true; }
      if (act === 'scan' && typeof root.openForm === 'function') {
        root.openForm('Pengeluaran');
        setTimeout(function () {
          if (typeof root.triggerReceiptOcr === 'function') root.triggerReceiptOcr();
        }, 180);
        return true;
      }
      if (act === 'budgeting' && typeof root.switchView === 'function') { root.switchView('budgeting'); return true; }
    } catch (_) { /* abaikan: jangan rusak aplikasi karena deep-link */ }
    return false;
  }

  // Ambil aksi peluncuran dari widget (bila ada) lalu jalankan.
  // Dijalankan setelah data siap — meniru jeda 120ms
  // handlePwaShortcutAction.
  async function consumeWidgetLaunchAction() {
    try {
      if (!isNativeApp()) return false;
      if (!root.isDataReady || isPinLocked()) return false;
      var plugin = getWidgetPlugin();
      if (!plugin || typeof plugin.getLaunchAction !== 'function') return false;
      var owner = root.__mkAuthUserId;
      var res = await plugin.getLaunchAction();
      var action = res && res.action ? String(res.action) : '';
      if (!action) return false;
      setTimeout(function () {
        if (owner === root.__mkAuthUserId && root.isDataReady && !isPinLocked()) dispatchWidgetAction(action);
      }, 120);
      return true;
    } catch (_) {
      return false;
    }
  }

  function installWidgetSnapshotHooks() {
    // Sengaja BOLEH dipanggil berulang (saat load + DOMContentLoaded):
    // saat load, renderAll belum ada (modul UI dimuat sesudah modul
    // ini); tiap bagian dijaga flag-nya sendiri supaya hanya
    // terpasang sekali, tapi percobaan bungkus renderAll diulang
    // sampai berhasil.
    // 1) Setiap renderAll selesai (semua pemuatan/penyegaran data
    //    bermuara ke sini) → dorong snapshot. Pola bungkus yang
    //    sama seperti ui-feat-hooks.js; berantai aman bila
    //    renderAll sudah dibungkus modul lain.
    if (typeof root.renderAll === 'function' && !root.__mkWidgetSnapshotRenderAllWrapped) {
      root.__mkWidgetSnapshotRenderAllWrapped = true;
      var origRenderAll = root.renderAll;
      root.renderAll = function () {
        var out = origRenderAll.apply(this, arguments);
        try { consumeWidgetLaunchAction(); } catch (_) { /* ignore */ }
        // Tambal lag 2: jangan menempel jalur catat — idle saja.
        scheduleWidgetSnapshotPush();
        return out;
      };
    }

    // 2) Aplikasi ke background (plugin App, sudah terpasang) →
    //    dorong paksa (tanpa debounce) supaya widget menampilkan
    //    data terakhir sebelum aplikasi ditinggalkan.
    try {
      var App = root.Capacitor && root.Capacitor.Plugins && root.Capacitor.Plugins.App;
      if (App && typeof App.addListener === 'function' && !root.__mkWidgetSnapshotAppListener) {
        root.__mkWidgetSnapshotAppListener = true;
        App.addListener('appStateChange', function (state) {
          if (state && state.isActive === false) pushWidgetSnapshot({ force: true });
        });
      }
    } catch (_) { /* abaikan */ }

    // 3) Fallback web: tab disembunyikan → dorong paksa.
    try {
      if (root.document && typeof root.document.addEventListener === 'function' &&
        !root.__mkWidgetSnapshotVisibilityBound) {
        root.__mkWidgetSnapshotVisibilityBound = true;
        root.document.addEventListener('visibilitychange', function () {
          if (root.document.visibilityState === 'hidden') pushWidgetSnapshot({ force: true });
          else if (root.document.visibilityState === 'visible') consumeWidgetLaunchAction();
        });
      }
    } catch (_) { /* abaikan */ }
  }

  installWidgetSnapshotHooks();
  if (root.document && typeof root.document.addEventListener === 'function') {
    root.document.addEventListener('DOMContentLoaded', function () {
      installWidgetSnapshotHooks();
    });
  }

  root.pushWidgetSnapshot = pushWidgetSnapshot;
  root.__mkWidgetSnapshot = {
    PLUGIN_NAME: PLUGIN_NAME,
    SNAPSHOT_VERSION: SNAPSHOT_VERSION,
    PUSH_DEBOUNCE_MS: PUSH_DEBOUNCE_MS,
    WIDGET_SHOW_BALANCE_KEY: WIDGET_SHOW_BALANCE_KEY,
    MASKED_TEXT: MASKED_TEXT,
    formatWidgetAmount: formatWidgetAmount,
    formatWidgetTime: formatWidgetTime,
    parseSaldoText: parseSaldoText,
    buildWidgetSnapshot: buildWidgetSnapshot,
    collectWidgetSnapshotData: collectWidgetSnapshotData,
    // v3.20.30 (A1): predikat privasi saldo widget.
    WIDGET_THEME_KEY: WIDGET_THEME_KEY,
    WIDGET_THEMES: WIDGET_THEMES,
    WIDGET_THEME_META: WIDGET_THEME_META,
    normalizeWidgetTheme: normalizeWidgetTheme,
    getWidgetTheme: getWidgetTheme,
    setWidgetTheme: setWidgetTheme,
    isAppLockActive: isAppLockActive,
    isPinActive: isPinActive,
    isPinLocked: isPinLocked,
    isWidgetBalanceShown: isWidgetBalanceShown,
    isWidgetBalanceMasked: isWidgetBalanceMasked,
    dispatchWidgetAction: dispatchWidgetAction,
    consumeWidgetLaunchAction: consumeWidgetLaunchAction,
    installWidgetSnapshotHooks: installWidgetSnapshotHooks,
    scheduleWidgetSnapshotPush: scheduleWidgetSnapshotPush,
    cancelScheduledPush: cancelScheduledPush,
    snapshotFingerprint: snapshotFingerprint,
    PUSH_IDLE_DELAY_MS: PUSH_IDLE_DELAY_MS,
    getLastPushedFingerprint: function () { return lastPushedFingerprint; },
    getLastResult: function () { return lastResult; },
    getLastPushAt: function () { return lastPushAt; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
