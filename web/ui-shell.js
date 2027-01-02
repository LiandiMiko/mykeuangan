// @depends-on: ui-state.js, ui-motion.js
/* global DB, Chart, flatpickr, monthSelectPlugin, escapeHtmlJS, renderHtml, callServer, updateEyeIcon, updateAiKeyStatusUI, bindReportControls, saveCurrentPeriod, updateDashboardTitle, renderDashboard, renderWallets, renderRecurring, renderLaporan, renderDebtLists, renderKalender, renderBudgeting, renderPortfolioChart, renderBudgetCharts, renderNetWorthChart, renderDashTrendSparkline, renderAssetAllocation, loadAdminData, markLatestReleaseSeen, toUserErrorMessage, t, Swal, getSwalClass */
/* ============================================================
   INIT, THEME, NAVIGATION & RENDER ORCHESTRATION
   ============================================================ */
(function (root) {
  'use strict';

  const MARKET_REFRESH_TS_KEY = 'mk_last_market_refresh_ts';
  const MARKET_REFRESH_COOLDOWN_MS = 600000;

  // Harga pasar adalah DATA live (CoinGecko/kurs), bukan aset yang
  // bisa dibundel lokal — tapi fetch-nya tidak boleh menyela jalur
  // login/cold-start. Tunda sampai idle sesudah dashboard tampil;
  // cooldown 10 menit tetap di dalam fungsi nyatanya.
  let marketRefreshScheduled = false;
  function refreshMarketPricesInBackground() {
    if (marketRefreshScheduled) return;
    marketRefreshScheduled = true;
    const run = () => { marketRefreshScheduled = false; refreshMarketPricesNow(); };
    if (typeof root.requestIdleCallback === 'function') root.requestIdleCallback(run, { timeout: 6000 });
    else setTimeout(run, 2500);
  }
  function refreshMarketPricesNow() {
    const hasMarketAsset = (DB.assets || []).some((a) =>
      ['crypto', 'emas', 'usd'].includes(String(a.type || '').toLowerCase())
    );
    if (!hasMarketAsset) return;
    try {
      const lastTs = Number(sessionStorage.getItem(MARKET_REFRESH_TS_KEY) || 0);
      if (lastTs && (Date.now() - lastTs) < MARKET_REFRESH_COOLDOWN_MS) return;
      sessionStorage.setItem(MARKET_REFRESH_TS_KEY, String(Date.now()));
    } catch (_) {
      /* ignore */
    }
    callServer('api_refreshPrices')
      .then((updated) => {
        if (!updated) return;
        if (updated.assets) DB.assets = updated.assets;
        if (updated.snapshots) DB.snapshots = updated.snapshots;
        root.renderAll();
      })
      .catch((err) => {
        console.warn('[INIT] Auto-refresh harga latar gagal:', err);
      });
  }

  // Gelombang 7d (P2): flatpickr dimuat malas — pemilih tanggal baru
  // diinisialisasi saat pengguna pertama kali menyentuh kolom tanggal/
  // bulan (focus/pointerdown). Sebelum itu kolom tetap input teks biasa
  // yang bisa diketik; semua pembaca root.fpTanggal/fpMonth di kode lain
  // sudah menjaga `if (root.fpTanggal)`. Pemasangan listener sekali
  // saja (dataset mkFpBound) dan init sekali saja (dataset mkFpInit).
  function attachLazyPicker(id, initFn) {
    const el = document.getElementById(id);
    if (!el || el.dataset.mkFpBound) return;
    el.dataset.mkFpBound = '1';
    const initOnce = function () {
      if (el.dataset.mkFpInit || typeof root.ensureFlatpickr !== 'function') return;
      el.dataset.mkFpInit = '1';
      root.ensureFlatpickr().then(function () {
        initFn();
        // Buka kalendernya langsung — fokus pengguna sudah di kolom ini.
        if (id === 'tr_tanggal' && root.fpTanggal) root.fpTanggal.open();
        if (id === 'dashMonthPicker' && root.fpMonth) root.fpMonth.open();
      }).catch(function (err) {
        delete el.dataset.mkFpInit;
        console.warn('[pickers] flatpickr gagal dimuat:', err);
      });
    };
    el.addEventListener('focus', initOnce, { once: true });
    el.addEventListener('pointerdown', initOnce, { once: true });
  }

  function initPickersAndControls() {
    attachLazyPicker('tr_tanggal', function () {
      root.fpTanggal = flatpickr('#tr_tanggal', {
        dateFormat: 'Y-m-d',
        altInput: true,
        altFormat: 'd F Y',
        locale: 'id',
        disableMobile: true
      });
    });
    attachLazyPicker('dashMonthPicker', function () {
      root.fpMonth = flatpickr('#dashMonthPicker', {
        plugins: [new monthSelectPlugin({ shorthand: true, dateFormat: 'Y-m', altFormat: 'F Y' })],
        altInput: true,
        locale: 'id',
        disableMobile: true,
        defaultDate: DB.currentPeriod,
        onChange: async (d, s) => {
          if (s) await saveCurrentPeriod(s);
        }
      });
    });
    const prefersReducedMotion = typeof root.matchMedia === 'function' && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof Chart !== 'undefined') {
      Chart.defaults.font.family = "'Inter', sans-serif";
      if (prefersReducedMotion) Chart.defaults.animation = false;
    }
    updateEyeIcon();
    if (typeof updateAiKeyStatusUI === 'function') updateAiKeyStatusUI();
    if (typeof bindReportControls === 'function') bindReportControls();
  }

  /* P1 (16 Des 2026): token tema dibaca getComputedStyle SEKALI per
     (tema+gelap) lalu di-cache — dulu syncThemeColorMeta +
     genericChartPalette + renderBudgetCharts + networth + portfolio
     masing-masing membaca --color-brand/--mk-surface-canvas sendiri
     (5-7x getComputedStyle per ganti tema, tiap baca memaksa style
     recalc sesudah class tema berubah). Kunci cache = class tema +
     dark yang sedang aktif, jadi ganti tema/gelap otomatis baca
     ulang sekali; nilai mentah di-cache, fallback tetap milik
     pemanggil. */
  const themeTokenCache = new Map();
  function themeToken(name) {
    const cls = document.documentElement.classList;
    const key = name + '|' + (cls.contains('dark') ? 'dark' : 'light') + '|'
      + ['theme-pink', 'theme-blue', 'theme-pixel', 'theme-ramp'].filter((c) => cls.contains(c)).join(',');
    if (themeTokenCache.has(key)) return themeTokenCache.get(key);
    let value = '';
    if (typeof root.getComputedStyle === 'function') {
      try { value = root.getComputedStyle(document.documentElement).getPropertyValue(name).trim(); } catch (_) { value = ''; }
    }
    themeTokenCache.set(key, value);
    return value;
  }
  root.mkThemeToken = themeToken;
  root.mkBrandColor = (fallback) => themeToken('--color-brand') || fallback || '';

  function syncThemeColorMeta() {
    const isDark = document.documentElement.classList.contains('dark');
    const canvasColor = themeToken('--mk-surface-canvas');
    const color = canvasColor || (isDark ? '#0C1512' : '#F5F7F5');
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
      meta.setAttribute('content', color);
    });
    if (typeof root.syncNativeSystemBars === 'function') root.syncNativeSystemBars(isDark);
  }

  // Audit I: migrasi legacy Indigo dihapus — tema '' adalah Forest,
  // dan preferensi 'theme-indigo' lama dikoersi ke Forest oleh
  // setTheme (daftar DEFAULT_THEMES di bawah). Tidak ada fallback
  // Indigo lagi.
  // Indigo + Mission Control SENGAJA dihapus Liandi dari pemilih tema
  // (keputusan produk; dikonfirmasi ulang 7 Des 2026 setelah audit
  // keliru menghidupkannya lagi di v3.20.60). CSS lamanya boleh
  // tertinggal, tapi keduanya TIDAK boleh masuk daftar ini lagi —
  // preferensi tersimpan keduanya dikoersi ke Forest ('').
  const DEFAULT_THEMES = ['', 'theme-pink', 'theme-blue', 'theme-pixel', 'theme-ramp'];
  const OPTIONAL_THEMES = { 'theme-blue': 'Blue', 'theme-pixel': 'Pixel' };
  let availableThemes = new Set(DEFAULT_THEMES);
  let savingTheme = false;

  function applyThemeCatalog(rows) {
    availableThemes = new Set(DEFAULT_THEMES);
    for (const { theme, enabled } of rows) {
      if (Object.hasOwn(OPTIONAL_THEMES, theme) && !enabled) availableThemes.delete(theme);
    }
    setTheme(localStorage.getItem('theme'));
    const controls = document.getElementById('mkThemeCatalogControls');
    if (!controls) return;
    controls.classList.toggle('hide', root.sessionRole !== 'admin');
    const buttons = controls.querySelectorAll('button');
    Object.keys(OPTIONAL_THEMES).forEach((theme, index) => {
      buttons[index].textContent = (availableThemes.has(theme) ? 'Sembunyikan ' : 'Tampilkan ') + OPTIONAL_THEMES[theme];
    });
  }

  async function loadThemeCatalog() {
    const client = root.__mkSb?.sb;
    if (!client) return;
    const status = document.getElementById('mkThemeCatalogStatus');
    try {
      const { data, error } = await client.from('theme_catalog').select('theme,enabled');
      if (error) throw error;
      applyThemeCatalog(data || []);
      if (status) status.textContent = '';
    } catch (_) {
      if (status) status.textContent = 'Pengaturan tema belum dapat dimuat.';
    }
  }

  async function toggleCatalogTheme(theme) {
    if (root.sessionRole !== 'admin' || !Object.hasOwn(OPTIONAL_THEMES, theme) || savingTheme) return;
    const status = document.getElementById('mkThemeCatalogStatus');
    savingTheme = true;
    try {
      const { data, error } = await root.__mkSb.sb.from('theme_catalog')
        .update({ enabled: !availableThemes.has(theme) }).eq('theme', theme).select('theme,enabled').single();
      if (error || !data) throw error || new Error('Theme update failed');
      await loadThemeCatalog();
    } catch (_) {
      if (status) status.textContent = 'Perubahan tema gagal disimpan.';
    } finally {
      savingTheme = false;
    }
  }

  /* Keputusan Liandi 16 Des 2026: tema/aset/font/animasi dibundel di
     dalam aplikasi — ukuran besar tidak masalah, yang penting
     animasi + pindah tema tidak lemot; database saja yang online.
     Semua aset tema memang sudah lokal (font Pixel/VT323/Plus
     Jakarta + backsound di web/pixel & web/plus-jakarta, disalin
     build ke dist/vendor — tidak ada fetch eksternal saat klik).
     Yang ditambah: panaskan (unduh lokal + decode) font semua tema
     + backsound Pixel saat IDLE sesudah boot, supaya klik ganti
     tema pertama tidak membayar fetch/decode font (sebelumnya
     woff2 Pixel + mp3 baru diminta tepat saat klik Pixel).
     Sekali saja, gagal diam-diam (klik tetap jalan seperti dulu). */
  let themeAssetsWarmed = false;
  function scheduleThemeAssetWarmup() {
    if (themeAssetsWarmed) return;
    themeAssetsWarmed = true;
    const warm = () => {
      try {
        if (document.fonts && typeof document.fonts.load === 'function') {
          ['12px "Press Start 2P"', '16px "VT323"', '700 16px "Plus Jakarta Sans"']
            .forEach((f) => { document.fonts.load(f).catch(() => {}); });
        }
      } catch (_) { /* abaikan */ }
      try {
        // Backsound diputar ui-pixel-bgm via fetch+decodeAudioData,
        // jadi panaskan jalur yang sama: fetch berkas lokal saat
        // idle, simpan janjinya; klik Pixel tinggal decode buffer
        // yang sudah ada, tanpa fetch saat klik.
        if (typeof root.fetch === 'function' && !root.__mkPixelBgmDataPromise) {
          const warmed = root.fetch('./vendor/pixel/pixel-backsound.mp3')
            .then((res) => {
              if (!res || !res.ok) throw new Error('backsound tidak ditemukan');
              return res.arrayBuffer();
            })
            .catch(() => {
              // S1 penantang: gagal pemanasan sekali tidak boleh
              // mematikan backsound se-sesi. Kosongkan janji supaya
              // klik Pixel berikutnya fetch biasa di loadBuffer
              // (ui-pixel-bgm juga punya fallback yang sama).
              if (root.__mkPixelBgmDataPromise === warmed) root.__mkPixelBgmDataPromise = null;
              return null;
            });
          root.__mkPixelBgmDataPromise = warmed;
        }
      } catch (_) { /* abaikan */ }
    };
    if (typeof root.requestIdleCallback === 'function') root.requestIdleCallback(warm, { timeout: 4000 });
    else setTimeout(warm, 1200);
  }
  root.scheduleThemeAssetWarmup = scheduleThemeAssetWarmup;

  /* P1: selector :has(details[open]) mahal (style recalc memindai
     keturunan tiap panel tiap perubahan DOM) diganti class
     .mk-panel-open-details yang dipasang listener toggle capture
     ini + pemindaian awal sekali. Event toggle tidak bubble,
     tapi fase capture di document tetap menerimanya. */
  function syncOpenDetailsPanel(detailsEl) {
    if (!detailsEl || !detailsEl.closest) return;
    const panel = detailsEl.closest('.view-section > *, #view-settings > div > *');
    if (!panel || !panel.querySelector) return;
    panel.classList.toggle('mk-panel-open-details', Boolean(panel.querySelector('details[open]')));
  }
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('toggle', (ev) => {
      if (ev.target && ev.target.tagName === 'DETAILS') syncOpenDetailsPanel(ev.target);
    }, true);
    // Details yang sudah open dari markup (filter Laporan) tidak
    // memicu toggle — pindai sekali saat DOM siap.
    const scanOpenDetails = () => {
      if (document.querySelectorAll) {
        document.querySelectorAll('details[open]').forEach(syncOpenDetailsPanel);
      }
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', scanOpenDetails, { once: true });
    } else {
      scanOpenDetails();
    }
  }

  /* RESTRUKTURISASI TEMA (16 Des 2026, laporan Liandi: v3.24.1
     masih lemot di HP fisik). Diagnosis terukur HP390 throttle 4x
     seed 5.000: kerja sinkron setTheme hanya 1-58 ms, tetapi paint
     212-1.059 ms dan RecalcStyle 348-560 ms per ganti tema, dengan
     34-110 transisi warna berjalan serentak. Akar: ganti class tema
     mengubah warna di mana-mana, dan SETIAP elemen bertransisi
     warna (mk-theme-anim 380 ms di kartu + transisi global
     tombol/tautan 150 ms + transition-colors Tailwind, 122 elemen
     terlihat) menganimasikan perubahan itu — browser me-recalc
     style + repaint seluruh viewport tiap frame selama ±380 ms.
     Isolasi: mematikan transisi memangkas RecalcStyle Ramp
     689 -> 329 ms; mengosongkan view tersembunyi tidak menolong
     (display:none memang sudah dilewati recalc).
     Restrukturisasi: ganti tema ATOMIK. Class .mk-theme-switching
     dipasang sebelum class tema berubah dan dilepas sesudah dua
     frame; CSS-nya mematikan semua transisi selama jendela itu,
     jadi tema baru tampil dalam satu paint tanpa badai transisi.
     mk-theme-anim (transisi warna 380 ms) dihapus total — identitas
     tiap tema tetap utuh, yang hilang hanya animasi pudar antar
     tema yang justru membuat HP terasa lemot. */
  let themeSwitchToken = 0;
  function beginAtomicThemeSwitch() {
    const token = ++themeSwitchToken;
    document.documentElement.classList.add('mk-theme-switching');
    const release = () => {
      if (themeSwitchToken === token) {
        document.documentElement.classList.remove('mk-theme-switching');
      }
    };
    if (typeof root.requestAnimationFrame === 'function') {
      root.requestAnimationFrame(() => root.requestAnimationFrame(() => root.requestAnimationFrame(release)));
    } else if (typeof root.setTimeout === 'function') {
      root.setTimeout(release, 0);
    } else {
      release();
    }
  }

  // Loading berdetail ganti tema/gelap: kartu logo hanya muncul
  // bila kerja nyata (recolor grafik + paint tema baru) belum
  // selesai sesudah ambang 140 ms di mkMotion.watchBrandLoading.
  // Tema atomik yang selesai cepat tidak menampilkan apa pun.
  // Kartu pre-show tema berat yang belum diambil alih
  // watchThemeWork: bila kerja sinkron di antaranya melempar,
  // penjaga di bawah menyembunyikan kartu (tidak nyangkut
  // sampai failsafe) lalu melempar ulang errornya.
  let heavyThemePreShown = false;
  function watchThemeWork(label, detail) {
    if (!root.mkMotion || typeof root.mkMotion.watchBrandLoading !== 'function') {
      if (heavyThemePreShown) {
        heavyThemePreShown = false;
        if (root.mkMotion && typeof root.mkMotion.hideBrandLoading === 'function') {
          root.mkMotion.hideBrandLoading();
        }
      }
      return;
    }
    heavyThemePreShown = false;
    const chartWork = root.__mkThemeChartWork || Promise.resolve();
    const painted = chartWork.then(() => new Promise((resolve) => {
      if (typeof root.requestAnimationFrame === 'function') {
        root.requestAnimationFrame(() => root.requestAnimationFrame(resolve));
      } else resolve();
    }));
    root.mkMotion.watchBrandLoading(label, detail, painted);
  }

  // Temuan penantang PR #94: kerja sinkron+paint ganti tema yang
  // melewati ambang 140 ms membuat kartu watch baru terpaint
  // SESUDAH kerja beratnya selesai (timer tidak bisa jalan
  // selama main thread sibuk). Untuk tema yang terprediksi
  // berat — Pixel (CRT/filter + backsound), masuk maupun keluar
  // — kartu ditampilkan SEBELUM class tema berubah, jadi ia
  // ikut terpaint bersama tema baru dan hilang segera kerja
  // grafik+paint selesai (watchThemeWork yang menyembunyikan).
  // Tema ringan tidak diubah sama sekali: tetap instan tanpa
  // kartu bila selesai sebelum ambang. Batas jujur: pada
  // perangkat sangat lambat paint tema baru tetap bisa mendahului
  // kartu sesaat; kartu tidak pernah menahan/menunda ganti tema.
  function preShowHeavyThemeWork(label, detail) {
    if (!root.mkMotion || typeof root.mkMotion.showBrandLoading !== 'function') return;
    // Hanya tandai bila kartu benar-benar tampil (show menolak
    // menimpa kartu hold akun) — penjaga throw tidak boleh
    // menyembunyikan kartu milik proses lain.
    if (root.mkMotion.showBrandLoading(label, detail, false)) heavyThemePreShown = true;
  }
  function guardHeavyThemeWork(work) {
    try {
      return work();
    } catch (err) {
      if (heavyThemePreShown) {
        heavyThemePreShown = false;
        if (root.mkMotion && typeof root.mkMotion.hideBrandLoading === 'function') {
          root.mkMotion.hideBrandLoading();
        }
      }
      throw err;
    }
  }
  function themeDisplayName(theme) {
    const names = [['', 'Forest'], ['theme-pink', 'Pink'], ['theme-blue', 'Biru'], ['theme-pixel', 'Pixel'], ['theme-ramp', 'Ramp']];
    const found = names.find((n) => n[0] === theme);
    return found ? found[1] : theme;
  }

  function setTheme(t) {
    return guardHeavyThemeWork(() => setThemeWork(t));
  }
  function setThemeWork(t) {
    const theme = availableThemes.has(t) ? t : '';
    const rootCls = document.documentElement.classList;
    // Tema sama + sudah terpasang: tidak ada yang perlu di-recalc
    // atau diwarnai ulang (klik ulang tema aktif / applyThemeCatalog
    // memanggil setTheme tema yang sama). Tombol pemilih tetap
    // disinkronkan di bawah (katalog bisa menyembunyikan opsi).
    const themeClasses = ['theme-indigo', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel', 'theme-mission', 'theme-ramp'];
    const alreadyApplied = themeClasses.every((c) => rootCls.contains(c) === (theme === c))
      && rootCls.contains('dark') === (localStorage.getItem('mode') === 'dark')
      && localStorage.getItem('theme') === theme;
    if (!alreadyApplied && root.isDataReady
      && (theme === 'theme-pixel' || rootCls.contains('theme-pixel'))) {
      preShowHeavyThemeWork('Mengganti tema…', 'Mewarnai ulang grafik tema ' + themeDisplayName(theme));
    }
    if (!alreadyApplied) {
      beginAtomicThemeSwitch();
      rootCls.remove('theme-indigo', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel', 'theme-mission', 'theme-ramp');
      rootCls.toggle('dark', localStorage.getItem('mode') === 'dark');
      if (theme) rootCls.add(theme);
      localStorage.setItem('theme', theme);
    }

    document.querySelectorAll('[data-theme-btn]').forEach((btn) => {
      const option = btn.getAttribute('data-theme-btn') || '';
      const isActive = option === theme;
      btn.classList.toggle('hide', !availableThemes.has(option));
      btn.classList.toggle('active-theme', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    });

    syncThemeColorMeta();
    // Backsound Pixel: hanya bunyi saat tema Pixel aktif (modul
    // menjaga sendiri aturan autoplay/bisu/terkunci/tersembunyi).
    try { if (root.mkPixelBgm) root.mkPixelBgm.sync(theme); } catch (_) { /* abaikan */ }

    if (root.isDataReady && !alreadyApplied) {
      /* FIX (v3.20.54): tooltip/gaya grafik ketinggalan tema lama.
         Chart.js membekukan gaya ke dalam config saat grafik dibuat
         — ganti tema TIDAK mengubah instance yang sudah ada, jadi
         grafik harus diwarnai ulang sesudah ganti tema (laporan
         Liandi 6 Des 2026: tooltip Pixel masih muncul di Ramp).
         PERF tahap 1 (16 Des): hanya grafik view AKTIF sekarang,
         view lain ditandai kotor + digambar switchView saat dibuka.
         PERF P1 (audit Claude, 16 Des): (a) kerja grafik dijadwalkan
         requestAnimationFrame sesudah class tema terpasang — paint
         tema baru jalan dulu, klik tidak terblokir gambar grafik;
         klik beruntun di-coalesce (hanya tema terakhir yang
         dikerjakan, token naik tiap klik). (b) Jalur utama bukan
         lagi hancurkan+buat-ulang chart: recolorThemeCharts()
         (ui-feat-charts) memulihkan gaya dasar, menerapkan palet
         tema baru ke instance yang sama, lalu update tanpa animasi
         — tanpa agregasi ulang data 5.000 transaksi. Render penuh
         hanya cadangan bila instance belum ada (data kosong/Chart
         belum termuat). Janji kerja disimpan di
         root.__mkThemeChartWork supaya gerbang perf/E2E mengukur
         sampai kerja selesai, bukan hanya bagian sinkron.
         Bila pengguna pindah view sebelum rAF jalan, view asal
         ditandai kotor (digambar ulang saat dibuka lagi) — tidak
         ada grafik basi yang bisa terlihat. */
      const chartViews = {
        dashboard: () => { if (typeof renderDashTrendSparkline === 'function') renderDashTrendSparkline(); },
        budgeting: () => { if (typeof renderBudgetCharts === 'function') renderBudgetCharts(); },
        aset: () => {
          try { renderPortfolioChart(); } catch (_) { /* ignore */ }
          try { if (typeof renderNetWorthChart === 'function') renderNetWorthChart(); } catch (_) { /* ignore */ }
          try { if (typeof renderAssetAllocation === 'function') renderAssetAllocation(); } catch (_) { /* ignore */ }
        }
      };
      const hasLazy = Boolean(root.mkLazyRender && typeof root.mkLazyRender.markDirty === 'function');
      const active = hasLazy ? activeViewId() : null;
      if (hasLazy) {
        for (const view of Object.keys(chartViews)) {
          if (view !== active) root.mkLazyRender.markDirty(view);
        }
      }
      const token = (root.__mkThemeChartToken || 0) + 1;
      root.__mkThemeChartToken = token;
      const work = () => {
        if (root.__mkThemeChartToken !== token) return; // klik lebih baru menang
        if (hasLazy && activeViewId() !== active) {
          root.mkLazyRender.markDirty(active);
          return;
        }
        const views = hasLazy ? [active] : Object.keys(chartViews);
        for (const view of views) {
          if (!chartViews[view]) continue;
          let recolored = false;
          try {
            recolored = typeof root.recolorThemeCharts === 'function'
              && root.recolorThemeCharts(view);
          } catch (_) { recolored = false; }
          if (!recolored) {
            try { chartViews[view](); } catch (_) { /* ignore */ }
          } else if (view === 'aset' && typeof renderAssetAllocation === 'function') {
            // Bar alokasi DOM: warna segmen inline, bukan canvas —
            // render ulang murah (tanpa agregasi transaksi: hanya
            // saldo dompet/aset) dan menjaga palet ikut tema.
            try { renderAssetAllocation(); } catch (_) { /* ignore */ }
          }
        }
      };
      if (typeof root.requestAnimationFrame === 'function') {
        root.__mkThemeChartWork = new Promise((resolve) => {
          root.requestAnimationFrame(() => { try { work(); } finally { resolve(); } });
        });
      } else {
        work();
        root.__mkThemeChartWork = Promise.resolve();
      }
      watchThemeWork('Mengganti tema…', 'Mewarnai ulang grafik tema ' + themeDisplayName(theme));
    }
  }

  function toggleDarkMode() {
    return guardHeavyThemeWork(() => toggleDarkModeWork());
  }
  function toggleDarkModeWork() {
    // Sama seperti ganti tema: atomik, tanpa badai transisi warna.
    beginAtomicThemeSwitch();
    // Di tema Pixel kerja paint-nya terprediksi berat: kartu
    // ditampilkan sebelum class dark berubah (lihat
    // preShowHeavyThemeWork); tema lain tetap jalur ambang.
    if (root.isDataReady && document.documentElement.classList.contains('theme-pixel')) {
      const nextDark = !document.documentElement.classList.contains('dark');
      preShowHeavyThemeWork(nextDark ? 'Mode gelap…' : 'Mode terang…',
        'Mewarnai ulang grafik mode ' + (nextDark ? 'gelap' : 'terang'));
    }
    // Audit lag 23 Des 2026: renderAll() di sini menggambar ulang
    // panel aktif penuh + memicu prewarm panel lain (terukur
    // 419-575 ms sinkron throttle 4x seed 5.000) padahal gelap/
    // terang murni class CSS — hanya canvas grafik yang perlu
    // diwarnai ulang, sama seperti setTheme. Panel grafik view
    // lain ditandai kotor, digambar saat dibuka.
    document.documentElement.classList.toggle('dark');
    const isDark = document.documentElement.classList.contains('dark');
    localStorage.setItem('mode', isDark ? 'dark' : 'light');
    syncThemeColorMeta();
    if (root.isDataReady) {
      const active = activeViewId();
      markViewsDirty(['dashboard', 'budgeting', 'aset'].filter((v) => v !== active));
      const token = (root.__mkThemeChartToken || 0) + 1;
      root.__mkThemeChartToken = token;
      const work = () => {
        if (root.__mkThemeChartToken !== token || activeViewId() !== active) { markViewsDirty([active]); return; }
        let recolored = false;
        try { recolored = typeof root.recolorThemeCharts === 'function' && root.recolorThemeCharts(active); } catch (_) { recolored = false; }
        if (!recolored && (active === 'dashboard' || active === 'budgeting' || active === 'aset')) {
          markViewsDirty([active]); renderViewPanels(active);
        }
      };
      if (typeof root.requestAnimationFrame === 'function') {
        root.__mkThemeChartWork = new Promise((resolve) => {
          root.requestAnimationFrame(() => { try { work(); } finally { resolve(); } });
        });
      } else { work(); root.__mkThemeChartWork = Promise.resolve(); }
    }
    if (root.isDataReady) {
      watchThemeWork(isDark ? 'Mode gelap…' : 'Mode terang…',
        'Mewarnai ulang grafik mode ' + (isDark ? 'gelap' : 'terang'));
    }
  }

  function toggleSidebar() {
    if (window.innerWidth < 1024) return;
    const sidebar = document.getElementById('sidebar');
    if (!sidebar) return;
    const collapsed = sidebar.classList.toggle('lg:-ml-72');
    sidebar.inert = collapsed;
    document.getElementById('sidebarToggleBtn')?.setAttribute('aria-expanded', String(!collapsed));
  }

  if (typeof document !== 'undefined' && document.addEventListener) {
    const markNavigated = () => { root.__mkUserNavigated = true; root.__mkLastInteractionAt = Date.now(); };
    document.addEventListener('pointerdown', markNavigated, { passive: true });
    document.addEventListener('keydown', markNavigated);
  }

  const DEMO_ALLOWED_VIEWS = new Set(['dashboard', 'form-transaction', 'laporan', 'histori', 'budgeting', 'updates']);

  function renderDemoModeBanner() {
    const main = document.getElementById('mainContent');
    if (!main) return;
    let banner = document.getElementById('mkDemoBanner');
    if (!root.__mkDemoMode) {
      if (banner) banner.remove();
      return;
    }
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'mkDemoBanner';
      banner.className = 'px-3 sm:px-6 pt-2.5'; // U1: tidak sticky di HP agar tidak menumpuk konten
      main.prepend(banner);
    }
    const en = typeof localStorage !== 'undefined' && localStorage.getItem('lang') === 'en';
    renderHtml(banner, `
      <div class="rounded-2xl border border-brand/30 bg-brand/10 dark:bg-slate-900/95 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div class="flex items-center gap-2 min-w-0">
          <span class="px-2 py-0.5 rounded-full bg-brand text-white font-extrabold uppercase tracking-wider shrink-0">Demo</span>
          <span class="font-semibold text-slate-700 dark:text-slate-200">${escapeHtmlJS(en ? 'Core Features Sandbox · Data is not saved to cloud' : 'Mode Demo (Fitur Inti) · Data sementara & tidak tersimpan ke server')}</span>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <button type="button" data-action="resetDemoMode" class="min-h-11 px-2.5 py-1 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold hover:border-brand">${escapeHtmlJS(en ? 'Reset' : 'Reset Demo')}</button>
          <button type="button" data-action="exitDemoMode" data-args='["register"]' class="min-h-11 px-3 py-1 rounded-xl bg-brand text-white font-bold hover:bg-brand-hover">${escapeHtmlJS(en ? 'Sign Up Free' : 'Daftar Gratis')}</button>
        </div>
        <div class="mk-pixel-bgm-only flex flex-wrap items-center gap-2 w-full">
          <span class="font-bold text-slate-700 dark:text-slate-200">${escapeHtmlJS(en ? 'Pixel Theme Backsound' : 'Backsound Tema Pixel')}</span>
          <button type="button" id="demoPixelBgmMuteBtn" data-action="togglePixelBgmMute" aria-pressed="false" class="min-h-11 px-2.5 py-1 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold inline-flex items-center gap-1.5">
            <i id="demoPixelBgmMuteIcon" class="ph ph-speaker-high text-base" aria-hidden="true"></i>
            <span id="demoPixelBgmMuteLabel">${escapeHtmlJS(en ? 'Sound' : 'Bunyi')}</span>
          </button>
          <input type="range" id="demoPixelBgmVolume" min="0" max="100" step="1" value="30" data-action="setPixelBgmVolume" data-args='["$value"]' data-action-on="input" aria-label="${escapeHtmlJS(en ? 'Pixel backsound volume' : 'Volume backsound Pixel')}" class="w-32 min-h-11 accent-brand">
          <span class="text-slate-500 dark:text-slate-400">${escapeHtmlJS(en ? 'Slider is music volume only; tap sounds follow phone volume.' : 'Slider hanya volume musik; bunyi pencet ikut volume HP.')}</span>
        </div>
      </div>`);
    // Kontrol demo baru dirender: sinkronkan label/volume tersimpan.
    if (root.mkPixelBgm && typeof root.mkPixelBgm.syncSettingsUi === 'function') root.mkPixelBgm.syncSettingsUi();
  }

  function showDemoFeatureGateDialog() {
    const en = typeof localStorage !== 'undefined' && localStorage.getItem('lang') === 'en';
    if (typeof Swal === 'undefined' || typeof Swal.fire !== 'function') return;
    Swal.fire({
      icon: 'info',
      title: en ? 'Available After Sign Up' : 'Tersedia Setelah Mendaftar',
      text: en
        ? 'Live Investments, Debt Tracking, Gemini AI, Telegram Bot, Shared Workspace, and Cloud Sync unlock for free when you sign up.'
        : 'Investasi Live, Utang/Piutang, Analisis AI Gemini, Bot Telegram, Workspace Bersama, dan Pengaturan Akun aktif penuh dan gratis setelah mendaftar.',
      showCancelButton: true,
      confirmButtonText: en ? 'Sign Up Free' : 'Daftar Gratis',
      cancelButtonText: en ? 'Keep Exploring Demo' : 'Lanjut Demo',
      customClass: { popup: typeof root.getSwalClass === 'function' ? root.getSwalClass() : '' }
    }).then((res) => {
      if (res && res.isConfirmed && typeof root.exitDemoMode === 'function') {
        root.exitDemoMode('register');
      }
    });
  }

  // Audit+rombak 7 Des 2026: hash routing ringan. View tercermin di
  // URL (#histori, #aset, ...) sehingga tombol Back browser/Android
  // kembali ke view sebelumnya, refresh tetap di view yang sama, dan
  // deep-link bisa dibagikan. Murni klien, tanpa router.
  const HASH_VIEWS = new Set(['dashboard', 'form-transaction', 'histori', 'laporan', 'aset', 'budgeting', 'utang', 'ai', 'settings', 'admin', 'updates']);
  let suppressHashPush = false;
  // Telegram opens the existing app. A URL may select a view, never authorize a write.
  function botReceiptId() {
    const match = /^#histori\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i.exec(String(root.location && root.location.hash));
    return match && match[1];
  }
  function botLaunchView() {
    if (!root.location || !root.location.search) return null;
    const view = new URLSearchParams(root.location.search).get('mkView');
    return ['dashboard', 'histori', 'aset', 'budgeting', 'settings'].includes(view) ? view : null;
  }
  async function reviewBotReceipt(id) {
    if (!id || root.__mkDemoMode || !root.isDataReady || typeof Swal === 'undefined') return;
    const tx = DB.transactions.find(row => String(row.id) === id);
    if (!tx) {
      await Swal.fire({ icon: 'info', text: t('bot.review_unavailable') });
      return;
    }
    const result = await Swal.fire({
      title: t('bot.review_title'),
      text: [tx.tanggal, tx.tipe, tx.kategori, tx.keterangan].filter(Boolean).join(' · '),
      showDenyButton: true, showCancelButton: true, confirmButtonText: t('btn.edit'),
      denyButtonText: t('btn.hapus'), cancelButtonText: t('btn.batal'),
      focusCancel: true, allowEnterKey: false
    });
    if (!root.isDataReady || !DB.transactions.includes(tx) || root.__mkDemoMode) return;
    if (result.isConfirmed) root.editTransaction(id);
    if (result.isDenied) root.deleteTransaction(id); // existing second confirmation + Undo
  }
  function viewFromHash() {
    if (botReceiptId()) return 'histori';
    const id = String((root.location && root.location.hash) || '').replace(/^#\/?/, '');
    return HASH_VIEWS.has(id) ? id : null;
  }
  if (typeof root.addEventListener === 'function') {
    root.addEventListener('hashchange', () => {
      const id = viewFromHash();
      if (!id || !root.isDataReady) return;
      suppressHashPush = true;
      try { root.switchView(id); } finally { suppressHashPush = false; }
    });
  }

  let lastViewId = null;
  const VIEW_ORDER = ['dashboard', 'form-transaction', 'histori', 'laporan', 'aset', 'budgeting', 'utang', 'ai', 'settings', 'admin', 'updates'];

  // Tambal lemot langkah 3: render malas per tab. renderAll (semua
  // jalur perubahan data bermuara ke sana: refreshFromServer,
  // ganti periode, sync offline, restore, ganti akun/workspace
  // lewat muat awal) menandai SEMUA view kotor lalu hanya
  // menggambar view aktif; view lain digambar switchView saat
  // dibuka, sinkron sebelum paint, jadi tidak pernah tampil basi.
  // Panel lintas-view yang dulu ikut tergambar renderDashboard/
  // renderWallets (daftar histori, total+daftar aset, transfer,
  // target keuangan, banner haul) didaftarkan ke view pemilik
  // DOM-nya supaya tetap mutakhir saat view itu dibuka.
  // Bagian global yang selalu terlihat (badge notifikasi header,
  // snapshot widget dari DB) tetap jalan di wrapper renderAll
  // ui-feat-hooks/ui-pro-hooks/widget-snapshot, bukan di sini.
  const VIEW_PANELS = {
    dashboard: ['renderDashboard', 'renderWallets', 'renderKalender', 'renderZakatHaulBanner'],
    'form-transaction': [],
    histori: [],
    laporan: ['renderLaporan'],
    aset: ['renderAssets', 'renderWallets', 'renderAssetsTotalInvestasi', 'renderPortfolioChart'],
    budgeting: ['renderRecurring', 'renderBudgeting', 'renderFinancialGoals', 'renderZakatPanel'],
    utang: ['renderDebtLists'],
    ai: ['updateAiKeyStatusUI'],
    settings: ['renderSettingsPrimaryWallet', 'renderReminderSettings', 'renderActivationSettings', 'renderScreenPrivacySettings'],
    admin: [],
    updates: []
  };
  const dirtyViews = new Set(VIEW_ORDER);
  const extraPanels = new Map(); // view -> Map(nama -> fn)
  // Gelombang 2 v3.28: status per PANEL, bukan hanya per view.
  // warmPanels = panel view kotor yang sudah digambar (prewarm per
  // panel) sejak view itu terakhir ditandai kotor; buka view hanya
  // menggambar sisanya. skippedPanels = panel yang dilewati karena
  // fungsinya belum ada (modul lazy belum tiba); begitu modulnya
  // tiba hanya panel itu yang digambar, bukan seluruh view lagi.
  // Setiap penandaan kotor (markViewsDirty) menghapus keduanya.
  const warmPanels = new Map(); // view -> Set(kunci panel)
  const skippedPanels = new Map(); // view -> Set(kunci panel)
  function activeViewId() { return lastViewId || 'dashboard'; }
  function markViewsDirty(views) {
    (views && views.length ? views : VIEW_ORDER).forEach((v) => {
      dirtyViews.add(v);
      warmPanels.delete(v);
      skippedPanels.delete(v);
    });
  }
  function pinLocked() {
    return typeof localStorage !== 'undefined' && !!localStorage.getItem('mk_app_pin_hash')
      && sessionStorage.getItem('mk_pin_unlocked') !== '1';
  }
  // Daftar panel view: panel tetap (nama fungsi global, dibaca saat
  // dipanggil — modul lazy bisa tiba kapan saja) lalu panel tambahan.
  function viewPanelList(id) {
    const list = (VIEW_PANELS[id] || []).map((name) => ({ key: name, name, fn: root[name] }));
    const extras = extraPanels.get(id);
    if (extras) extras.forEach((fn, name) => list.push({ key: 'x:' + name, name, fn }));
    return list;
  }
  function runPanel(panel) {
    try { panel.fn(); return true; } catch (e) { console.error(panel.name + ' err:', e); return false; }
  }
  function renderViewPanels(id) {
    if (!root.isDataReady || !dirtyViews.has(id)) return false;
    // Pagar PIN sama dengan finishReadyUiState: re-lock tengah sesi
    // tidak boleh menggambar data segar di balik blur; view tetap
    // kotor dan digambar sesudah unlock (renderAll wrapper).
    if (pinLocked()) return false;
    dirtyViews.delete(id);
    const warm = warmPanels.get(id);
    warmPanels.delete(id);
    const skipped = new Set(skippedPanels.get(id) || []);
    let failed = false;
    viewPanelList(id).forEach((panel) => {
      if (warm && warm.has(panel.key)) return; // sudah digambar prewarm, data belum berubah
      // Modul lazy belum termuat: dicatat, digambar saat modulnya tiba
      // (renderSkippedPanels dari switchView).
      if (typeof panel.fn !== 'function') { skipped.add(panel.key); return; }
      skipped.delete(panel.key);
      if (!runPanel(panel)) failed = true;
    });
    if (skipped.size) skippedPanels.set(id, skipped); else skippedPanels.delete(id);
    if (failed) markViewsDirty([id]); // coba lagi (penuh) saat view dibuka berikutnya
    return true;
  }
  // Modul lazy view baru tiba: gambar hanya panel yang tadi dilewati.
  // View yang kotor lagi (data berubah selagi modul diunduh) tetap
  // digambar penuh lewat renderViewPanels.
  function renderSkippedPanels(id) {
    if (dirtyViews.has(id)) return renderViewPanels(id);
    if (!root.isDataReady || pinLocked()) return false;
    const skipped = skippedPanels.get(id);
    if (!skipped || !skipped.size) return false;
    let failed = false;
    viewPanelList(id).forEach((panel) => {
      if (!skipped.has(panel.key) || typeof panel.fn !== 'function') return;
      skipped.delete(panel.key);
      if (!runPanel(panel)) failed = true;
    });
    if (!skipped.size) skippedPanels.delete(id);
    if (failed) markViewsDirty([id]);
    return true;
  }
  // Panel tambahan dari modul hooks (histori, rasio/alokasi aset,
  // banner jatuh tempo, template cepat, tag bar, cache AI, daftar
  // pembaruan) didaftarkan ke view pemiliknya, bukan digambar
  // membabi buta tiap renderAll.
  function registerLazyPanel(view, name, fn) {
    if (!extraPanels.has(view)) extraPanels.set(view, new Map());
    const map = extraPanels.get(view);
    if (map.has(name)) return;
    // View bersih: panel lain tetap mutakhir, hanya panel baru yang
    // perlu digambar (bukan seluruh view).
    if (!dirtyViews.has(view)) {
      warmPanels.set(view, new Set(viewPanelList(view).map((p) => p.key)));
    }
    map.set(name, fn);
    dirtyViews.add(view);
    if (root.isDataReady && activeViewId() === view) renderViewPanels(view);
  }
  root.mkLazyRender = {
    register: registerLazyPanel,
    renderView: renderViewPanels,
    markDirty: (...views) => markViewsDirty(views),
    markAllDirty: () => markViewsDirty(),
    // Kotor = masih ada panel yang belum digambar dari data terkini
    // (view kotor, atau panel lazy yang dilewati menunggu modulnya).
    isDirty: (id) => dirtyViews.has(id) || Boolean(skippedPanels.get(id) && skippedPanels.get(id).size),
    activeView: activeViewId
  };

  // S4 penantang PR #90: modul lazy gagal dimuat TIDAK boleh jadi
  // panel kosong diam-diam. Tampilkan pesan jujur + tombol coba lagi
  // di view itu; view tetap kotor supaya render dicoba lagi.
  function clearLazyLoadError(id) {
    const target = document.getElementById('view-' + id);
    const box = target && target.querySelector ? target.querySelector('.mk-lazy-error') : null;
    if (box && box.remove) box.remove();
  }
  function showLazyLoadError(id) {
    const target = document.getElementById('view-' + id);
    if (!target || !document.createElement) return;
    if (target.querySelector && target.querySelector('.mk-lazy-error')) return;
    const box = document.createElement('div');
    box.className = 'mk-lazy-error mt-4 rounded-2xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-4 text-center';
    box.setAttribute('role', 'alert');
    renderHtml(box, '<p class="text-sm font-bold text-rose-700 dark:text-rose-300">' + escapeHtmlJS(t('lazy.load_failed')) + '</p>'
      + '<button type="button" class="mt-3 min-h-11 px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 transition-colors">' + escapeHtmlJS(t('lazy.retry')) + '</button>');
    const btn = box.querySelector ? box.querySelector('button') : null;
    if (btn && btn.addEventListener) btn.addEventListener('click', () => {
      btn.disabled = true;
      const retry = (root.mkLazy && typeof root.mkLazy.ensureView === 'function')
        ? root.mkLazy.ensureView(id) : Promise.resolve();
      retry.then(() => {
        clearLazyLoadError(id);
        if (typeof root.__mkWrapViewRenderHooks === 'function') root.__mkWrapViewRenderHooks();
        if (activeViewId() === id) renderSkippedPanels(id);
      }).catch((e) => {
        console.error('lazy view retry err:', e);
        btn.disabled = false; // pesan tetap tampil, boleh coba lagi
      });
    });
    if (target.prepend) target.prepend(box); else target.appendChild(box);
  }

  // Jalankan fn sesudah frame berikutnya tampil (rAF lalu task baru),
  // jadi kerja yang memaksa hitung gaya/tata letak tidak menunda paint.
  function afterFirstPaint(fn) {
    if (typeof root.requestAnimationFrame === 'function' && typeof root.setTimeout === 'function') {
      root.requestAnimationFrame(() => root.setTimeout(fn, 0));
    } else if (typeof root.setTimeout === 'function') root.setTimeout(fn, 0);
    else fn();
  }

  function switchView(id) {
    if (root.__mkDemoMode && !DEMO_ALLOWED_VIEWS.has(id)) {
      showDemoFeatureGateDialog();
      return;
    }
    // Gulir ke atas SEBELUM view ditukar: tata letak masih bersih dari
    // frame sebelumnya, jadi tidak memaksa hitung tata letak view baru
    // (profil CPU 6x: scrollTo sesudah unhide = 795 ms / 9 pindah tab).
    window.scrollTo({ top: 0, behavior: 'auto' });
    document.querySelectorAll('.view-section').forEach((el) => el.classList.add('hide'));
    const target = document.getElementById('view-' + id);
    if (target) target.classList.remove('hide');
    // Lag pindah tab APK 27 Des 2026 (profil CPU 6x, seed 5.000): URL
    // dan fokus judul dulu dikerjakan sinkron di sini, masing-masing
    // memaksa hitung gaya/tata letak view yang baru tampil SEBELUM
    // frame pertama. Kini dikerjakan sesudah frame tampil; hanya bila
    // view ini masih aktif (ganti tab cepat tidak menumpuk entri URL).
    const pushHash = HASH_VIEWS.has(id) && !suppressHashPush;
    afterFirstPaint(() => {
      if (activeViewId() !== id) return;
      if (pushHash && root.history && root.location && root.location.hash !== '#' + id) {
        try { root.history.pushState({ mkView: id }, '', '#' + id); } catch (_) { /* abaikan */ }
      }
      if (target && root.__mkUserNavigated) {
        const heading = target.querySelector('h2');
        if (heading) {
          if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
          try { heading.focus({ preventScroll: true }); } catch (_) { /* abaikan */ }
        }
      }
    });
    // Motion masuk view (WAAPI mkMotion) + fokus ke judul view untuk keyboard/
    // screen reader. Fokus hanya dipindah bila pengguna memang
    // bernavigasi (bukan render awal tanpa interaksi): penanda
    // root.__mkUserNavigated diset listener klik/keydown pertama.
    const dir = root.__mkMotionPure
      ? root.__mkMotionPure.viewDirection(lastViewId, id, VIEW_ORDER) : 0;
    lastViewId = id;
    if (target && root.mkMotion) {
      try {
        // Pindah tab = aksi pengguna: arm gerbang stagger/fill supaya
        // render yang menyusul (termasuk renderAll pertama sesudah
        // boot) boleh beranimasi; renderAll latar tidak meng-arm.
        root.mkMotion.armUserMotion();
      } catch (_) { /* abaikan */ }
    }
    // Render malas: view kotor digambar sekarang, sinkron sesudah
    // unhide + arm motion, sebelum animasi masuk/paint — isi
    // selalu mutakhir dan stagger/fill bekerja di DOM baru.
    renderViewPanels(id);
    if (skippedPanels.has(id)) renderSkippedPanels(id);
    // Gelombang 1 v3.27: View Transitions API sengaja TIDAK dipakai.
    // startViewTransition menjalankan callback penukar DOM secara async
    // (sesudah snapshot lama di frame berikutnya), padahal pemanggil
    // switchView (render, tes, deep link) mengandalkan DOM sudah
    // tertukar saat fungsi kembali; menukar DOM dulu lalu memanggilnya
    // membuat snapshot "lama" = tampilan baru (tanpa transisi). Ia juga
    // menggambar dua snapshot layar penuh per pindah tab — biaya raster
    // yang justru dibuang dari APK. Masuk view tetap satu lapisan CSS
    // (mk-theme-enter via enterView).
    if (target && root.mkMotion) {
      try {
        root.mkMotion.enterView(target, dir);
        // Bar di view tujuan terisi saat tiba (render sebelumnya bisa
        // sudah lama saat panel tersembunyi) — WAAPI murah, maks 24.
        root.mkMotion.fillBars(target);
      } catch (_) { /* abaikan */ }
    }
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.classList.remove('active-nav', 'bg-brand-light', 'text-brand', 'dark:bg-slate-800', 'dark:text-white');
      btn.classList.add('text-slate-500', 'dark:text-slate-400');
      btn.removeAttribute('aria-current');
    });

    // Gelombang 6 (U1): setiap layar punya entri nav sendiri — termasuk
    // Utang & Piutang (nav-utang) — jadi id view dipakai apa adanya.
    // Dulu 'utang' dipetakan ke 'dashboard' karena belum ada nav utang.
    const nav = document.getElementById('nav-' + id);
    if (nav) {
      nav.classList.remove('text-slate-500', 'dark:text-slate-400');
      nav.classList.add('active-nav');
      nav.setAttribute('aria-current', 'page');
    }

    // Gelombang 1 muat bertahap: modul view berat dimuat saat view
    // pertama dibuka (dari cache SW, jadi instan + offline bisa).
    // Audit lag 23 Des 2026: view tanpa modul lazy (dashboard,
    // histori, budgeting, form) dulu tetap ditandai kotor dan
    // digambar ULANG di lazyReady.then di bawah — render dobel
    // tiap pindah tab (terukur long task 221-439 ms throttle 4x
    // seed 5.000 walau panel bersih). Gambar ulang hanya perlu
    // bila modul lazy view ini benar-benar belum termuat saat
    // switch (panel pertama bisa melewatkan fungsi lazy).
    const lazyModulesPending = !root.mkLazy || !root.mkLazy.viewModules
      || (root.mkLazy.viewModules[id] || []).some((f) => !root.mkLazy.isLoaded(f));
    const lazyReady = (root.mkLazy && typeof root.mkLazy.ensureView === 'function')
      ? root.mkLazy.ensureView(id).then(() => true).catch((e) => { console.error('lazy view err:', e); return false; })
      : Promise.resolve(true);
    // U19+S2+S4: panel digambar sesudah modul tiba, HANYA bila view
    // ini masih aktif (pengguna bisa sudah pindah tab); gagal muat =
    // pesan jujur + retry, view tetap kotor (tidak ditelan).
    lazyReady.then((ok) => {
      if (!lazyModulesPending && ok) {
        // Tidak ada modul baru tiba: panel sudah mutakhir dari
        // renderViewPanels sinkron di atas, jangan gambar ulang.
        if (id === 'laporan' && activeViewId() === id && typeof root.bindReportControls === 'function') root.bindReportControls();
        return;
      }
      // Pengguna sudah pindah tab: panel yang dilewati tetap tercatat
      // (skippedPanels) dan digambar saat view ini dibuka lagi.
      if (activeViewId() !== id) return;
      if (!ok) { showLazyLoadError(id); return; }
      clearLazyLoadError(id);
      if (typeof root.__mkWrapViewRenderHooks === 'function') root.__mkWrapViewRenderHooks();
      if (id === 'laporan' && typeof root.bindReportControls === 'function') root.bindReportControls();
      // Gelombang 2 v3.28: hanya panel yang tadi dilewati (fungsinya
      // dari modul yang baru tiba) — bukan gambar ulang seluruh view.
      renderSkippedPanels(id);
    });
    if (id === 'aset') {
      // Tambal lemot langkah 5: renderPortfolioChart TIDAK lagi
      // dijadwalkan ulang tiap switch — panel aset kotor sudah
      // menggambarnya sesudah unhide (renderViewPanels di atas),
      // panel bersih chart-nya sudah ada dan Chart.js me-resize
      // sendiri saat container tampil lagi.
      lazyReady.then((ok) => {
        if (!ok || activeViewId() !== id) return;
        try {
          if (root.__mkPro && typeof root.__mkPro.decorateAssetRebalanceStrip === 'function') {
            root.__mkPro.decorateAssetRebalanceStrip();
          }
        } catch (e) { console.error('decorateAssetRebalanceStrip err:', e); }
      });
    }
    if (id === 'admin') {
      lazyReady.then((ok) => {
        if (!ok || activeViewId() !== id) return;
        if (typeof loadAdminData === 'function') loadAdminData();
        loadThemeCatalog();
      });
    }
    if (id === 'ai') {
      lazyReady.then((ok) => {
        if (!ok || activeViewId() !== id) return;
        if (typeof updateAiKeyStatusUI === 'function') updateAiKeyStatusUI();
        if (typeof root.restoreAiAnalysisCache === 'function') root.restoreAiAnalysisCache();
      });
    }
    if (id === 'updates') {
      if (typeof root.ensureUpdatesLoaded === 'function') root.ensureUpdatesLoaded();
      if (typeof markLatestReleaseSeen === 'function') markLatestReleaseSeen();
    }
  }

  // Tambal lag 2 langkah 2 + 6b: sesudah panel aktif digambar,
  // panaskan agregat panel kotor di waktu idle, lalu GAMBAR panel
  // kotor prioritas (Dashboard + Budgeting — dua tab yang masih
  // di atas gerbang 400 ms sesudah catat pada seed berat) selagi
  // tersembunyi, supaya buka tab berikutnya tinggal unhide +
  // paint. Gelombang 2 v3.28: satu PANEL per giliran (dulu satu
  // view = 4-6 panel sekaligus, jadi satu long task 270-620 ms),
  // dengan jeda ke main thread di antara panel (yieldToMain), dan
  // versi/PIN/scroll/interaksi dicek ulang sebelum tiap panel.
  // Panel yang sudah digambar dicatat di warmPanels: view yang
  // dibuka di tengah prewarm hanya menggambar sisanya.
  // Coalesce per versi data: renderAll beruntun hanya menjadwalkan
  // sekali untuk versi terakhir; versi berubah sebelum idle =
  // jadwal basi dibuang (renderAll baru menjadwalkan lagi), jadi
  // panel tidak pernah digambar dari data lama. Versi yang
  // berubah DI TENGAH render panel (renderAll reentrant dari
  // panel itu sendiri) menandai view itu kotor lagi.
  // Motion ditekan selama gambar tersembunyi (withoutMotion):
  // stagger/fill/count tidak terbakar di balik layar — animasi
  // masuk (enterView + fillBars switchView) tetap milik aksi
  // pengguna membuka tab.
  const PREWARM_VIEWS = ['dashboard', 'budgeting'];
  const PREWARM_MAX_RETRIES = 20;
  let prewarmScheduledVersion = -1;
  // Beri giliran ke main thread (input, paint) lalu lanjutkan fn.
  // scheduler.yield (Chrome 129+) melanjutkan dengan prioritas tugas
  // asal (idle = background); cadangan requestIdleCallback, lalu
  // setTimeout 0.
  function yieldToMain(fn) {
    const sched = root.scheduler;
    if (sched && typeof sched.yield === 'function') {
      sched.yield().then(fn, fn);
    } else if (typeof root.requestIdleCallback === 'function') {
      root.requestIdleCallback(fn, { timeout: 1000 });
    } else {
      setTimeout(fn, 0);
    }
  }
  function scheduleAggPrewarm() {
    if (!root.mkAgg || typeof root.mkAgg.prewarm !== 'function') return;
    if (pinLocked()) return; // terkunci: jangan hitung/gambar apa pun
    const version = root.mkAgg.version();
    if (prewarmScheduledVersion === version) return;
    prewarmScheduledVersion = version;
    queueIdlePrewarm(version, true, 0);
  }
  function prewarmStillValid(version) {
    if (!root.isDataReady || !root.mkAgg || root.mkAgg.version() !== version) return false;
    return !pinLocked(); // re-lock sesudah jadwal dibuat: buang, unlock menjadwalkan lagi
  }
  // Jangan gambar panel berat di tengah scroll aktif (class dari
  // ui-motion, lepas 150 ms sesudah scroll terakhir) atau sesaat
  // sesudah interaksi (login, catat, ganti tema/gelap) — tunda
  // sampai pengguna benar-benar diam, maks ±6 dtk lalu serahkan ke
  // buka tab.
  function prewarmShouldWait() {
    const scrolling = typeof document !== 'undefined' && document.documentElement
      && document.documentElement.classList
      && document.documentElement.classList.contains('mk-scrolling');
    const justInteracted = root.__mkLastInteractionAt
      && (Date.now() - root.__mkLastInteractionAt) < 1500;
    return Boolean(scrolling || justInteracted);
  }
  // G7 performa: agregat prewarm dijalankan per langkah dalam jatah
  // waktu (sisa waktu idle dari requestIdleCallback, atau 40 ms).
  // Jatah habis = beri giliran ke main thread lalu lanjut langkah
  // berikutnya. Data kecil tetap selesai dalam satu giliran. Langkah
  // yang melempar menghentikan agregat seperti prewarm() utuh, lalu
  // panel tetap digambar.
  const PREWARM_SLICE_MS = 40;
  function prewarmClock() {
    return root.performance && typeof root.performance.now === 'function' ? root.performance.now() : Date.now();
  }
  function prewarmHasTime(deadline) {
    if (deadline && typeof deadline.timeRemaining === 'function') return () => deadline.timeRemaining() > 1;
    const started = prewarmClock();
    return () => prewarmClock() - started < PREWARM_SLICE_MS;
  }
  function runAggPrewarmSteps(version, steps, index, retries, deadline) {
    if (!prewarmStillValid(version)) return;
    const hasTime = prewarmHasTime(deadline);
    let i = index;
    while (i < steps.length) {
      if (i > index && !hasTime()) {
        const next = i;
        yieldToMain(() => runAggPrewarmSteps(version, steps, next, retries));
        return;
      }
      try { steps[i](); } catch (_) { i = steps.length; break; }
      i += 1;
      if (root.mkAgg.version() !== version) return;
    }
    yieldToMain(() => prewarmNextPanel(version, retries));
  }
  function queueIdlePrewarm(version, warmAgg, retries) {
    const run = (deadline) => {
      if (!prewarmStillValid(version)) return;
      if (prewarmShouldWait()) {
        if (retries < PREWARM_MAX_RETRIES) setTimeout(() => queueIdlePrewarm(version, warmAgg, retries + 1), 300);
        return;
      }
      if (warmAgg) {
        const today = typeof root.localToday === 'function' ? root.localToday() : '';
        if (typeof root.mkAgg.prewarmSteps === 'function') {
          runAggPrewarmSteps(version, root.mkAgg.prewarmSteps(today), 0, retries, deadline);
          return;
        }
        root.mkAgg.prewarm(today);
        if (root.mkAgg.version() !== version) return;
        yieldToMain(() => prewarmNextPanel(version, retries));
        return;
      }
      prewarmNextPanel(version, retries);
    };
    if (typeof root.requestIdleCallback === 'function') {
      root.requestIdleCallback(run, { timeout: 2500 });
    } else {
      setTimeout(run, 600);
    }
  }
  // Gambar SATU panel kotor berikutnya dari view prioritas yang
  // tersembunyi, lalu beri giliran ke main thread sebelum panel
  // berikutnya. View selesai = bersih (buka tab tanpa gambar ulang).
  function prewarmNextPanel(version, retries) {
    if (!prewarmStillValid(version)) return;
    if (prewarmShouldWait()) {
      if (retries < PREWARM_MAX_RETRIES) setTimeout(() => queueIdlePrewarm(version, false, retries + 1), 300);
      return;
    }
    const view = PREWARM_VIEWS.find((id) => id !== activeViewId() && dirtyViews.has(id));
    if (!view) return;
    if (!warmPanels.has(view)) warmPanels.set(view, new Set());
    const warm = warmPanels.get(view);
    const skipped = new Set(skippedPanels.get(view) || []);
    const panel = viewPanelList(view).find((p) => {
      if (warm.has(p.key)) return false;
      if (typeof p.fn === 'function') return true;
      warm.add(p.key); // modul lazy belum termuat: dicatat sebagai dilewati
      skipped.add(p.key);
      return false;
    });
    if (skipped.size) skippedPanels.set(view, skipped);
    if (!panel) {
      // Semua panel view ini sudah digambar dari versi data ini.
      dirtyViews.delete(view);
      warmPanels.delete(view);
      yieldToMain(() => prewarmNextPanel(version, 0));
      return;
    }
    let ok = true;
    const draw = () => { ok = runPanel(panel); };
    if (root.mkMotion && typeof root.mkMotion.withoutMotion === 'function') {
      root.mkMotion.withoutMotion(draw);
    } else {
      draw();
    }
    if (root.mkAgg.version() !== version) {
      markViewsDirty([view]); // data berubah di tengah gambar: hasil bisa basi, gambar ulang nanti
      return;
    }
    if (!ok) {
      // Panel gagal: view tetap kotor dan digambar penuh saat dibuka
      // (renderViewPanels mencoba lagi); prewarm berhenti untuk versi
      // ini supaya tidak mengulang panel yang sama tiap idle.
      warmPanels.delete(view);
      return;
    }
    warm.add(panel.key);
    yieldToMain(() => prewarmNextPanel(version, 0));
  }

  function renderAll() {
    if (!root.isDataReady) return;
    // Setiap renderAll = data/konteks berubah (transaksi, dompet,
    // budget, recurring, sync masuk, periode, akun/workspace,
    // restore, tema gelap, sembunyi nominal): semua view kotor,
    // hanya view aktif digambar sekarang.
    // Tambal lag 2: versi data naik SEBELUM panel mana pun
    // menggambar — cache agregat lama tidak bisa tampil basi,
    // termasuk mutasi in-place (push/replace/rename transaksi).
    if (root.mkAgg) root.mkAgg.bump();
    markViewsDirty();
    renderViewPanels(activeViewId());
    scheduleAggPrewarm();
  }

  let controlsInitialized = false;

  function applyLoadedInitialData(data) {
    if (root.mkAgg) root.mkAgg.bump(); // ganti akun/data awal: agregat akun lama wajib mati
    markViewsDirty(); // muat awal/restore/ganti akun: tak ada panel lama yang boleh dianggap bersih
    DB.transactions = data.transactions || [];
    DB.categories = data.categories || { pemasukan: [], pengeluaran: [] };
    DB.entities = data.entities || { UtangApp: [], UtangPerson: [], Piutang: [] };
    DB.assets = data.assets || [];
    DB.budgets = data.budgets || [];
    DB.currentPeriod = data.currentPeriod || DB.currentPeriod;
    DB.payrollDay = data.payrollDay || 1;
    DB.primaryBankWalletId = data.primaryBankWalletId || '';
    DB.snapshots = data.snapshots || [];
    DB.wallets = data.wallets || [];
    DB.transfers = data.transfers || [];
    DB.goals = data.goals || [];
    DB.recurring = data.recurring || [];
    DB.assetHistory = data.assetHistory || [];
    DB.goalHistory = data.goalHistory || [];
    DB.debtDueDates = data.debtDueDates || DB.debtDueDates || {};
    DB.quickTemplates = Array.isArray(data.quickTemplates) ? data.quickTemplates : (DB.quickTemplates || []);
    DB.categoryRules = Array.isArray(data.categoryRules) ? data.categoryRules : (DB.categoryRules || []);
    DB.categoryIcons = data.categoryIcons && typeof data.categoryIcons === 'object'
      ? data.categoryIcons : (DB.categoryIcons || { pengeluaran: {}, pemasukan: {} });
    DB.goalGoldGrams = data.goalGoldGrams && typeof data.goalGoldGrams === 'object'
      ? data.goalGoldGrams : (DB.goalGoldGrams || {});
    DB.creditWalletMeta = data.creditWalletMeta && typeof data.creditWalletMeta === 'object'
      ? data.creditWalletMeta : (DB.creditWalletMeta || {});
    DB.shoppingPlans = data.shoppingPlans || {};
    DB.arisanGroups = data.arisanGroups && typeof data.arisanGroups === 'object'
      ? data.arisanGroups : (DB.arisanGroups || {});
    DB.subscriptionTracker = data.subscriptionTracker && typeof data.subscriptionTracker === 'object'
      ? data.subscriptionTracker : (DB.subscriptionTracker || { confirmed: [], dismissed: [] });
    DB.zakatSettings = data.zakatSettings && typeof data.zakatSettings === 'object'
      ? data.zakatSettings : (DB.zakatSettings || null);
    DB.reminderSettings = data.reminderSettings && typeof data.reminderSettings === 'object'
      ? data.reminderSettings : (DB.reminderSettings || null);
    DB.telegramPrivatePanel = data.telegramPrivatePanel === true;
    // G7 K2: login pertama tanpa setting 'lang' di server = simpan
    // bahasa aplikasi sekarang (pesan Telegram siklus akun memakainya).
    if (!root.__mkDemoMode && data.langSetting === '' && typeof root.persistLangSetting === 'function') {
      root.persistLangSetting(typeof currentLang !== 'undefined' && currentLang === 'en' ? 'en' : 'id');
    }
    // Langkah 8: observasi aktivasi anonim (baseline diam untuk
    // pengguna lama; demo dilewati di dalam modulnya).
    try { if (root.mkActivation) root.mkActivation.observeActivationData(DB); } catch (e) { /* hitungan tidak boleh mengganggu muat */ }
    const uEl = document.getElementById('ui-username');
    const rEl = document.getElementById('ui-role');
    if (uEl) { uEl.innerText = root.sessionUser; uEl.title = root.sessionUser; }
    if (rEl) rEl.innerText = String(root.sessionRole || 'USER').toUpperCase();
    updateDashboardTitle();
  }

  function showLoadFailureBanner(err) {
    // U34: gagal muat bukan Rp0 — angka skeleton jadi tanda strip.
    (document.querySelectorAll ? document.querySelectorAll('[aria-busy="true"] .mk-skeleton') : []).forEach((el) => {
      const host = el.closest('[aria-busy="true"]');
      if (host) { host.removeAttribute('aria-busy'); host.textContent = '—'; }
    });
    const banner = document.getElementById('appLoadErrorBanner');
    if (!banner) return;
    banner.classList.remove('hide');
    renderHtml(banner, `
      <div role="alert" class="rounded-3xl border border-rose-200 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/30 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p class="text-sm font-extrabold text-rose-700 dark:text-rose-300">${escapeHtmlJS(typeof t === 'function' ? t('alert.load_failed') : 'Gagal memuat data')}</p>
          <p class="text-xs text-rose-600/90 dark:text-rose-400 mt-1">${escapeHtmlJS(typeof toUserErrorMessage === 'function' ? toUserErrorMessage(err) : 'Terjadi kesalahan. Coba lagi.')}</p>
        </div>
        <button type="button" data-action="retryInitialAppLoad" class="min-h-11 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shrink-0">
          ${escapeHtmlJS(typeof t === 'function' ? t('app.reload_data') : 'Muat Ulang Data')}
        </button>
      </div>
    `);
  }

  function showOfflineCacheBanner(savedAt) {
    const banner = document.getElementById('appLoadErrorBanner');
    if (!banner) return;
    let timeText = 'sebelumnya';
    if (savedAt) {
      try {
        timeText = new Date(savedAt).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' });
      } catch (_) {
        timeText = String(savedAt).slice(0, 16).replace('T', ' ');
      }
    }
    banner.classList.remove('hide');
    renderHtml(banner, `
      <div role="status" class="rounded-3xl border border-amber-300/80 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/30 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p class="text-sm font-extrabold text-amber-800 dark:text-amber-300">Mode Offline · Data Cache Lokal</p>
          <p class="text-xs text-amber-700/90 dark:text-amber-400 mt-0.5">Menampilkan data tersimpan terakhir (${escapeHtmlJS(timeText)}). Catatan baru tetap tersimpan ke antrean offline.</p>
        </div>
        <button type="button" data-action="retryInitialAppLoad" class="min-h-11 px-4 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold shrink-0">
          Coba Sinkronkan
        </button>
      </div>
    `);
  }

  function finishReadyUiState() {
    // Pertahanan berlapis (T1): jangan render bila PIN diset tapi sesi belum unlocked.
    if (typeof localStorage !== 'undefined' && localStorage.getItem('mk_app_pin_hash') && sessionStorage.getItem('mk_pin_unlocked') !== '1') return;
    root.isDataReady = true;
    if (!controlsInitialized) {
      initPickersAndControls();
      controlsInitialized = true;
    }
    const period = DB.currentPeriod;
    const monthInput = document.getElementById('dashMonthPicker');
    if (root.fpMonth) {
      root.fpMonth.setDate(period, false);
    } else if (monthInput && /^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
      const [year, month] = period.split('-').map(Number);
      const locale = localStorage.getItem('lang') === 'en' ? 'en' : 'id';
      monthInput.value = new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric' })
        .format(new Date(year, month - 1, 1));
    }
    // Render malas: preset view awal supaya renderAll menggambar
    // view itu sekali saja, lalu switchView (sudah bersih) hanya
    // mengurus nav/motion/hash — bukan render kedua.
    const receipt = botReceiptId();
    const initialView = viewFromHash() || botLaunchView() || 'dashboard';
    lastViewId = initialView;
    root.renderAll();
    root.switchView(initialView);
    // G7: Mini App mkView=settings membuka bagian Telegram (mode privat
    // bot hanya bisa dimatikan dari sana).
    if (initialView === 'settings' && !viewFromHash() && botLaunchView() === 'settings') {
      setTimeout(() => {
        const anchor = document.getElementById('settings-integrations');
        if (anchor && typeof anchor.scrollIntoView === 'function') anchor.scrollIntoView({ block: 'start' });
      }, 0);
    }
    if (receipt) void reviewBotReceipt(receipt);
    // Gelombang 1 muat bertahap: agregat server sebagai pembanding
    // bayangan di latar (tidak memblokir, tidak mengubah angka
    // tampil). Hasil + paritasnya disimpan untuk gelombang
    // berikutnya yang memuat transaksi berjendela.
    if (!root.__mkDemoMode && typeof callServer === 'function') {
      setTimeout(() => {
        callServer('getFinancialAggregates').then((serverAgg) => {
          if (!serverAgg) return;
          root.__mkServerAggregates = serverAgg;
          try {
            const clientAgg = FinanceAnalysis.aggregateWalletAndPeriodFlows(
              DB.transactions, DB.wallets, DB.transfers, DB.currentPeriod, DB.payrollDay);
            const parity = FinanceAnalysis.compareServerAggregates(serverAgg, clientAgg);
            root.__mkServerAggregatesParity = parity;
            if (!parity.match && typeof console !== 'undefined' && console.warn) {
              console.warn('[agregat] paritas server vs klien berbeda:', parity.diffs);
            }
          } catch (_) { /* abaikan — bayangan saja */ }
        }).catch(() => { /* abaikan — bayangan saja */ });
      }, 1500);
    }
    try { if (root.mkPixelBgm) root.mkPixelBgm.sync(); } catch (_) { /* abaikan */ }
    scheduleThemeAssetWarmup();
    if (typeof root.hideNativeSplash === 'function') root.hideNativeSplash();
  }

  // Label render pertama mengikuti view hash yang benar-benar
  // digambar (temuan ringan penantang PR #94: deep-link #histori
  // dulu tetap berlabel "Menggambar dashboard").
  function initialRenderDetail() {
    const names = {
      dashboard: 'dashboard', 'form-transaction': 'catat transaksi',
      histori: 'histori', laporan: 'laporan', aset: 'aset',
      budgeting: 'budgeting', utang: 'utang', ai: 'AI',
      settings: 'pengaturan', admin: 'admin', updates: 'pembaruan'
    };
    const view = viewFromHash() || 'dashboard';
    return view === 'dashboard' ? 'Menggambar dashboard' : 'Menggambar tampilan ' + (names[view] || view);
  }

  async function loadInitialAppData() {
    const banner = document.getElementById('appLoadErrorBanner');
    if (root.__mkInitialLoadInFlight) return;
    root.__mkInitialLoadInFlight = true;
    try {
      // T1: tampilkan layar kunci DULU — verifikasi PIN SEBELUM data dimuat ke
      // memori, diterapkan, atau dirender. Ini mencakup jalur snapshot offline
      // (snapshot tidak dirender sebelum PIN benar). Bila PIN tidak diset,
      // verifyAppPinIfEnabled langsung return true dan alur tidak berubah.
      // Bila pengguna memilih keluar saat terkunci, batalkan pemuatan.
      const feat = root.__mkFeat || {};
      if (!root.__mkDemoMode && typeof feat.verifyAppPinIfEnabled === 'function') {
        // Temuan penantang PR #94: kartu dari finishLogin sudah
        // berlabel "Mengambil dompet, transaksi, dan tema"
        // padahal fetch belum jalan selama prompt PIN, dan
        // failsafe 15 dtk bisa membunuhnya permanen (langkah
        // onlyIfActive sesudah PIN tidak menghidupkan lagi).
        // Jeda kartu selama verifikasi PIN (disembunyikan di
        // belakang prompt, failsafe dicabut); sesudah PIN benar
        // tampilkan lagi tepat sebelum fetch nyata di bawah.
        // Tanpa PIN, verifikasi kembali seketika dan jeda+lanjut
        // terjadi dalam tick yang sama — tidak ada kedip paint.
        if (root.mkMotion && typeof root.mkMotion.suspendBrandLoading === 'function') {
          root.mkMotion.suspendBrandLoading();
        }
        const unlocked = await feat.verifyAppPinIfEnabled();
        if (!unlocked) {
          root.isDataReady = false;
          return;
        }
        if (root.mkMotion && typeof root.mkMotion.resumeBrandLoading === 'function') {
          root.mkMotion.resumeBrandLoading('Mengambil dompet, transaksi, dan tema');
        }
        // Prompt kunci selesai -> animasi masuk baru boleh tampil.
        showPixelBootScreen();
      }
      // Batas waktu muat data awal: callServer menunggu core.ready
      // (resolve di finishLogin). Bila pemulihan sesi gagal di tengah
      // jalan, await ini bisa menggantung selamanya dan pengguna hanya
      // melihat skeleton blank tanpa jalan keluar. Timeout mengubahnya
      // menjadi jalur error yang sudah ada (snapshot offline / banner
      // + tombol Muat Ulang Data). Prompt PIN di atas TIDAK dibatasi —
      // pengguna boleh berpikir selama apa pun saat memasukkan PIN.
      // Langkah nyata: tepat sebelum mengambil data awal.
      if (root.mkMotion) root.mkMotion.stepBrandLoading('Mengambil dompet, transaksi, dan tema', undefined, true);
      let loadTimer = null;
      const data = await Promise.race([
        callServer('getInitialData'),
        new Promise((_, reject) => {
          loadTimer = setTimeout(() => reject(new Error('Memuat data terlalu lama. Periksa koneksi lalu coba lagi.')), 45000);
        })
      ]).finally(() => { if (loadTimer) clearTimeout(loadTimer); });
      if (root.mkMotion) root.mkMotion.stepBrandLoading('Menyusun data keuanganmu', undefined, true);
      applyLoadedInitialData(data);
      if (!root.__mkDemoMode && typeof root.saveOfflineSnapshot === 'function') root.saveOfflineSnapshot(data);
      if (banner) {
        banner.classList.add('hide');
        banner.textContent = '';
      }
      renderDemoModeBanner();
      // Langkah nyata: tepat sebelum render pertama. Beri satu
      // frame supaya labelnya sempat terpaint sebelum render sinkron
      // besar — hanya bila kartu loading memang sedang tampil.
      if (root.mkMotion && root.mkMotion.isBrandLoadingActive()) {
        root.mkMotion.stepBrandLoading(initialRenderDetail(), undefined, true);
        await new Promise((resolve) => {
          if (typeof root.requestAnimationFrame === 'function') root.requestAnimationFrame(resolve);
          else resolve();
        });
      }
      finishReadyUiState();
      if (!root.__mkDemoMode) {
        loadThemeCatalog();
        refreshMarketPricesInBackground();
      }
    } catch (e) {
      // Jalur snapshot offline juga tunduk pada gate PIN (T1): bila PIN diset
      // tapi sesi belum unlocked (mis. verifikasi di atas gagal/throw),
      // jangan terapkan snapshot ke memori maupun merendernya.
      if (typeof localStorage !== 'undefined' && localStorage.getItem('mk_app_pin_hash') && sessionStorage.getItem('mk_pin_unlocked') !== '1') {
        root.isDataReady = false;
        console.error('[INIT] error:', e);
        return;
      }
      const cached = typeof root.loadOfflineSnapshot === 'function' ? await root.loadOfflineSnapshot() : null;
      if (cached && cached.data) {
        const merged = typeof root.mergeQueuedOfflineTx === 'function' ? await root.mergeQueuedOfflineTx(cached.data) : cached.data;
        if (root.mkMotion) root.mkMotion.stepBrandLoading('Menyusun data keuanganmu', undefined, true);
        applyLoadedInitialData(merged);
        if (root.mkMotion && root.mkMotion.isBrandLoadingActive()) {
          root.mkMotion.stepBrandLoading(initialRenderDetail(), undefined, true);
          await new Promise((resolve) => {
            if (typeof root.requestAnimationFrame === 'function') root.requestAnimationFrame(resolve);
            else resolve();
          });
        }
        finishReadyUiState();
        showOfflineCacheBanner(cached.savedAt);
        return;
      }
      root.isDataReady = false;
      console.error('[INIT] error:', e);
      // Wave 3.5 / S30: snapshot kedaluwarsa (> 7 hari) tidak diterapkan —
      // beri tahu pengguna alasannya, bukan sekadar "gagal memuat".
      if (cached && cached.stale) {
        showLoadFailureBanner(new Error('Snapshot offline sudah kedaluwarsa (lebih dari 7 hari). Hubungkan ke internet untuk memuat data terbaru.'));
      } else {
        showLoadFailureBanner(e);
      }
    } finally {
      root.__mkInitialLoadInFlight = false;
      const loader = document.getElementById('appLoader');
      if (loader) loader.classList.add('hide');
      if (root.mkMotion) root.mkMotion.hideBrandLoading();
      // Tambal lag 2 langkah 3: jalur mana pun yang mengakhiri muat
      // awal (sukses, banner error, snapshot offline, tetap
      // terkunci PIN) harus melepas splash native — render pertama
      // sudah terjadi atau layar kunci/error yang tampil.
      if (typeof root.hideNativeSplash === 'function') root.hideNativeSplash();
    }
  }

  /* Tema Pixel v3 — CRT TOTAL: boot screen power-on tiap buka
    aplikasi. Hanya bila tema Pixel aktif dan pengguna tidak meminta
    reduced motion (bila reduce, tidak ada overlay sama sekali — tanpa
    kedip, tanpa ketukan ekstra). Overlay dekoratif (aria-hidden,
    dibuat dengan createElement — tanpa inline script/style, tanpa
    mengubah DOM yang ada): judul MYKEUGUECH + "▶ PRESS START", lalu
    menghapus dirinya sendiri sesudah ≤ 2,1 detik. Ketukan di overlay
    atau tombol apa pun menutupnya lebih cepat. Tidak menambah ketukan
    login: overlay berada di bawah Swal (z-1060) dan sesudah hilang
    tombol login tetap 1 ketukan seperti biasa; bila prompt PIN sudah
    muncul lebih dulu, prompt itu tetap di atas boot (z-1060). */
  const PX_BOOT_MS = 2100;
  function showPixelBootScreen() {
    if (typeof document === 'undefined' || !document.body) return;
    // Gelombang 7: animasi masuk TIDAK boleh menutupi layar/prompt
    // kunci (overlay boot z-1050 di atas overlay kunci z-90).
    // Saat terkunci boot ditunda; loadInitialAppData menampilkannya
    // sesudah buka kunci berhasil.
    try {
      if (localStorage.getItem('mk_app_pin_hash') && sessionStorage.getItem('mk_pin_unlocked') !== '1') return;
    } catch (_) { /* abaikan */ }
    if (!document.documentElement.classList.contains('theme-pixel')) return;
    if (typeof root.matchMedia === 'function' && root.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (document.getElementById('mkPxBootOverlay')) return;
    const ov = document.createElement('div');
    ov.id = 'mkPxBootOverlay';
    ov.setAttribute('aria-hidden', 'true');
    const title = document.createElement('p');
    title.className = 'mk-px-boot-title';
    title.textContent = 'MYKEUGUECH';
    const start = document.createElement('p');
    start.className = 'mk-px-boot-start';
    start.textContent = '▶ PRESS START';
    ov.appendChild(title);
    ov.appendChild(start);
    let done = false;
    let bootTimer = null;
    const dismiss = () => {
      if (done) return;
      done = true;
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', dismiss);
      if (bootTimer !== null) clearTimeout(bootTimer);
      if (ov.parentNode) ov.parentNode.removeChild(ov);
    };
    document.addEventListener('pointerdown', dismiss, { once: true });
    document.addEventListener('keydown', dismiss, { once: true });
    bootTimer = setTimeout(dismiss, PX_BOOT_MS);
    document.body.appendChild(ov);
  }

  // Sprint 1 UX (v3.20.34) — sheet "Lainnya" bottom nav mobile:
  // Laporan, Utang & Piutang, Analisis AI, Pembaruan, Pengaturan.
  // Pola yang sama dengan openQuickAddMenu (web/ui-feat-account.js):
  // satu Swal berisi daftar tombol; ketuk menutup sheet lalu
  // switchView ke tujuannya. Baris Pembaruan membawa titik merah
  // bila ada rilis yang belum dibaca (sumber kebenaran: #navUpdatesDot,
  // yang tombolnya disembunyikan di HP — lihat refreshUpdatesBadge).
  function openMoreSheet() {
    if (typeof Swal === 'undefined') return;
    const updateDot = document.getElementById('navUpdatesDot');
    const hasUpdate = Boolean(updateDot && !updateDot.classList.contains('hide'));
    const rows = [
      { view: 'aset', icon: 'piggy-bank', label: t('nav.aset') },
      { view: 'laporan', icon: 'file-pdf', label: t('nav.laporan') },
      { view: 'utang', icon: 'hand-coins', label: t('nav.utang') },
      { view: 'ai', icon: 'sparkle', label: t('nav.ai') },
      { view: 'updates', icon: 'megaphone-simple', label: t('nav.updates') },
      { view: 'settings', icon: 'gear-six', label: t('nav.settings') }
    ];
    if (root.sessionRole === 'admin') rows.push({ view: 'admin', icon: 'shield-check', label: t('nav.admin') });
    const html = '<div class="grid grid-cols-1 gap-2 text-left">' + rows.map((r) => {
      const locked = Boolean(root.__mkDemoMode) && !DEMO_ALLOWED_VIEWS.has(r.view);
      return `<button type="button" id="more-${r.view}" class="w-full min-h-11 px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700 font-bold text-sm text-slate-700 dark:text-slate-200 flex items-center gap-3 hover:border-brand/40 transition-colors"><i class="ph ph-${r.icon} text-lg text-brand dark:text-brand-ink" aria-hidden="true"></i><span>${escapeHtmlJS(r.label)}</span>${locked ? '<span class="ml-auto inline-flex items-center gap-1 text-xs font-bold text-amber-700 dark:text-amber-300"><i class="ph ph-lock-key" aria-hidden="true"></i>Daftar untuk buka</span>' : ''}${r.view === 'updates' && hasUpdate ? '<span class="ml-auto w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-white dark:ring-slate-900 shrink-0" aria-label="Pembaruan baru"></span>' : ''}</button>`;
    }).join('') + '</div>';
    Swal.fire({
      title: t('nav.more'),
      html,
      showConfirmButton: false,
      showCancelButton: true,
      cancelButtonText: t('btn.tutup'),
      customClass: { popup: getSwalClass() },
      didOpen: () => {
        rows.forEach((r) => {
          document.getElementById('more-' + r.view)?.addEventListener('click', () => {
            Swal.close();
            root.switchView(r.view);
          });
        });
      }
    });
  }

  // Sprint 1 UX (v3.20.34) Fase 2 — jalan pintas sidebar ke seksi di
  // dalam view Budgeting (Target Keuangan / Tagihan Rutin): pindah
  // view dulu, lalu gulir ke judul seksi (nav Budgeting tetap yang
  // aktif, karena seksi-seksi itu bagian dari view budgeting).
  // Audit tampilan 27 Des 2026: sub-tab Budgeting kini panel sungguhan
  // (Ringkasan / Kategori / Target+Zakat / Tagihan), bukan lompatan di
  // satu halaman 5-7 layar. Semua jalan masuk ke bagian tertentu
  // (sidebar Target/Tagihan, panel Zakat, What's New) membuka panel
  // yang memuat bagian itu lewat revealBudgetPanelFor().
  const BUDGET_PANEL_INACTIVE = ['bg-white', 'dark:bg-slate-900', 'border', 'border-slate-200', 'dark:border-slate-800'];
  function showBudgetPanel(name) {
    const panels = Array.from(document.querySelectorAll('#view-budgeting [data-budget-panel]'));
    if (!panels.length) return null;
    const target = panels.find((p) => p.dataset.budgetPanel === name) || panels[0];
    const previous = panels.find((p) => !p.classList.contains('hide'));
    panels.forEach((p) => p.classList.toggle('hide', p !== target));
    document.querySelectorAll('#view-budgeting [data-budget-tab]').forEach((btn) => {
      const on = btn.dataset.budgetTab === target.dataset.budgetPanel;
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.tabIndex = on ? 0 : -1;
      btn.classList.toggle('bg-brand', on);
      btn.classList.toggle('text-white', on);
      BUDGET_PANEL_INACTIVE.forEach((c) => btn.classList.toggle(c, !on));
    });
    if (previous !== target && root.mkMotion && typeof root.mkMotion.enterPanel === 'function') {
      const order = panels.map((p) => p.dataset.budgetPanel);
      root.mkMotion.enterPanel(target, order.indexOf(target.dataset.budgetPanel) > order.indexOf(previous ? previous.dataset.budgetPanel : '') ? 1 : -1);
    }
    return target;
  }
  function revealBudgetPanelFor(el) {
    const panel = el && el.closest ? el.closest('[data-budget-panel]') : null;
    if (panel && panel.classList.contains('hide')) showBudgetPanel(panel.dataset.budgetPanel);
    return panel;
  }
  function jumpToSettingsGroup(key) {
    if (!['preferences', 'integrations', 'privacy'].includes(key)) return;
    const heading = document.getElementById('settings-' + key);
    if (!heading || !heading.getClientRects().length) return;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  function openBudgetingSection(headingId) {
    switchView('budgeting');
    const el = document.getElementById(headingId);
    const panel = revealBudgetPanelFor(el);
    setTimeout(() => {
      // Tab Budgeting: gulir ke baris tab (konteks tetap terlihat),
      // bukan ke judul di tengah panel. Jalan masuk lain: ke judulnya.
      const tabs = document.querySelector('#view-budgeting [data-budget-subtabs]');
      const goal = panel && tabs ? (tabs.getBoundingClientRect().top < 0 ? tabs : null) : el;
      if (goal && typeof goal.scrollIntoView === 'function') {
        const reduced = typeof root.matchMedia === 'function' && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
        goal.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
      }
    }, 60);
  }
  // Panah kiri/kanan/Home/End di tablist Budgeting (pola ARIA tabs).
  document.addEventListener('keydown', (e) => {
    const tab = e.target && e.target.closest ? e.target.closest('[data-budget-tab]') : null;
    if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const tabs = Array.from(document.querySelectorAll('#view-budgeting [data-budget-tab]'));
    const i = tabs.indexOf(tab);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1
      : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    e.preventDefault();
    tabs[next].focus();
    tabs[next].click();
  });

  // Gelombang 2 v3.28: tinggi header aplikasi sticky (bisa 2 baris di
  // HP sempit + safe-area) sebagai --mk-app-header-h, dipakai header
  // tanggal Histori yang menempel di bawahnya saat halaman di-scroll.
  function trackAppHeaderHeight() {
    const header = document.getElementById('appHeader');
    if (!header || typeof root.ResizeObserver !== 'function') return;
    let last = -1;
    new root.ResizeObserver((entries) => {
      const box = entries[0] && entries[0].borderBoxSize && entries[0].borderBoxSize[0];
      const h = Math.round(box ? box.blockSize : header.offsetHeight);
      if (h === last) return;
      last = h;
      document.documentElement.style.setProperty('--mk-app-header-h', h + 'px');
    }).observe(header);
  }

  document.addEventListener('DOMContentLoaded', async () => {
    trackAppHeaderHeight();
    if (localStorage.getItem('mode') === 'dark') {
      document.documentElement.classList.add('dark');
    }
        setTheme(localStorage.getItem('theme') || '');
    showPixelBootScreen();

    const uEl = document.getElementById('ui-username');
    const rEl = document.getElementById('ui-role');
    if (uEl) { uEl.innerText = root.sessionUser; uEl.title = root.sessionUser; }
    if (rEl) rEl.innerText = String(root.sessionRole || 'USER').toUpperCase();
    updateDashboardTitle();

    await loadInitialAppData();
  });

  Object.assign(root, {
    setTheme,
    toggleCatalogTheme,
    toggleDarkMode,
    toggleSidebar,
    switchView,
    jumpToSettingsGroup,
    openBudgetingSection,
    showBudgetPanel,
    revealBudgetPanelFor,
    openMoreSheet,
    renderAll,
    refreshMarketPricesInBackground,
    retryInitialAppLoad: loadInitialAppData
  });
})(typeof window !== 'undefined' ? window : globalThis);
