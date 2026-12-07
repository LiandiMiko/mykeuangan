/* tests/ux-dashboard-forest.test.js — Sprint 1 UX (v3.20.34):
   Dashboard Modern Fintech Premium, Forest jadi default baru.
   (1) token Forest di :root + Indigo pindah ke .theme-indigo (snapshot);
   (2) kontras teks vs brand/hover >= 4,5:1 di SEMUA 9 tema (terburuk
   Pink 4,60:1; Ramp memakai ink di atas lime, bukan putih); (3) migrasi preferensi tema lama ('' -> theme-indigo,
   sekali, tidak untuk pengguna baru); (4) 5 swatch urut, Forest pertama;
   (5) layout desktop: sidebar 240px + konten maks 1440px; (6) bottom nav
   Budget + Lainnya; (7) view Pengaturan sungguhan; (8) B3: flag wizard
   hanya setelah langkah 3; (9) B6: lang dokumen dinamis; (10) role="img"
   sparkline + dot Pembaruan; (11) bg-emerald-600 -> bg-emerald-700;
   (12) strip hero putih solid; (13) elemen Fase 1 (Investasi, delta
   siklus lalu, Money Insights, batas Histori) + Fase 4 (chip kategori,
   segmented, disclosure, duplikat); (14) Plus Jakarta Sans self-host;
   (15) kunci i18n baru ada ID+EN.
   Semua fixture ada di dalam repo (baca source); tidak ada file di luar
   repo. Tes lolos di TZ=Asia/Jakarta dan TZ=UTC (tidak ada logika
   tanggal host). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const stylesHtml = fs.readFileSync('src/styles.html', 'utf8');
const indexHtml = fs.readFileSync('src/Index.html', 'utf8');
const dashboardHtml = fs.readFileSync('src/dashboard.html', 'utf8');
const historiHtml = fs.readFileSync('src/histori.html', 'utf8');
const formHtml = fs.readFileSync('src/form.html', 'utf8');
const settingsHtml = fs.readFileSync('src/settings.html', 'utf8');
const i18nHtml = fs.readFileSync('src/i18n.html', 'utf8');
const uiShellJs = fs.readFileSync('web/ui-shell.js', 'utf8');
const uiDashboardJs = fs.readFileSync('web/ui-dashboard.js', 'utf8');
const uiOnboardingJs = fs.readFileSync('web/ui-feat-onboarding.js', 'utf8');
const uiFormJs = fs.readFileSync('web/ui-form.js', 'utf8');
const uiOfflineJs = fs.readFileSync('web/ui-feat-offline.js', 'utf8');
const buildMjs = fs.readFileSync('build.mjs', 'utf8');

/* WCAG: luminans relatif + rasio kontras (rumus yang sama dengan
   tests/wave6a-contrast-a11y.test.js dan tests/tema-pixel.test.js). */
function luminance(hex) {
  const c = hex.replace('#', '');
  const rgb = [0, 2, 4].map((i) => {
    const v = parseInt(c.substr(i, 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(fg, bg) {
  const [hi, lo] = luminance(fg) > luminance(bg)
    ? [luminance(fg), luminance(bg)] : [luminance(bg), luminance(fg)];
  return (hi + 0.05) / (lo + 0.05);
}
function themeVars(block, name) {
  const vars = {};
  for (const key of ['--color-brand', '--color-brand-hover', '--color-brand-accent', '--color-brand-light', '--color-brand-ink', '--color-brand-rgb']) {
    const m = block.match(new RegExp(`${key}:\\s*([^;]+);`));
    assert.ok(m, `${name}: ${key} tidak ditemukan`);
    vars[key] = m[1].trim();
  }
  return vars;
}
function lightThemeBlock(name) {
  const m = stylesHtml.match(new RegExp(`^  \\.${name} \\{([\\s\\S]*?)\\}`, 'm'));
  assert.ok(m, `blok .${name} (terang) tidak ditemukan di styles.html`);
  return m[1];
}

function loadI18nDictionary() {
  const scriptMatch = i18nHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'expected <script> block in src/i18n.html');
  const sandbox = {
    localStorage: { getItem: () => 'id', setItem: () => {} },
    document: { addEventListener: () => {}, querySelectorAll: () => [] },
    window: {}
  };
  return vm.runInNewContext(`${scriptMatch[1]}\n({ id: I18N.id, en: I18N.en });`, sandbox);
}

/* Sandbox migrasi tema — pola yang sama dengan makeThemeSandbox di
   tests/tema-pixel.test.js, tapi hanya untuk migrateLegacyThemePreference
   (diekspos di Object.assign ui-shell.js). */
function makeMigrationSandbox(seed) {
  const store = new Map(Object.entries(seed || {}));
  const classSet = new Set();
  const sandbox = {
    document: {
      documentElement: {
        classList: {
          add: (...cls) => cls.forEach((c) => classSet.add(c)),
          remove: (...cls) => cls.forEach((c) => classSet.delete(c)),
          toggle: (cls, force) => (force ? classSet.add(cls) : classSet.delete(cls)),
          contains: (cls) => classSet.has(cls)
        }
      },
      querySelectorAll: () => [],
      getElementById: () => null,
      addEventListener: () => {}
    },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v))
    },
    isDataReady: false,
    updateDashboardTitle: () => {},
    console
  };
  sandbox.window = sandbox;
  vm.runInNewContext(uiShellJs, sandbox);
  return { sandbox, store };
}

test('ux-forest (1): token Forest di :root + Indigo pindah ke .theme-indigo (snapshot)', () => {
  const rootBlock = stylesHtml.match(/:root \{([\s\S]*?)\}/);
  assert.ok(rootBlock, 'blok :root tidak ditemukan');
  assert.deepEqual(themeVars(rootBlock[1], ':root'), {
    '--color-brand': '#176B4D', '--color-brand-hover': '#12563E',
    '--color-brand-accent': '#1F7A5C', '--color-brand-light': '#E7F0EB',
    '--color-brand-ink': '#176B4D', '--color-brand-rgb': '23 107 77'
  });
  assert.deepEqual(themeVars(lightThemeBlock('theme-indigo'), 'theme-indigo'), {
    '--color-brand': '#4f46e5', '--color-brand-hover': '#4338ca',
    '--color-brand-accent': '#6366f1', '--color-brand-light': '#eef2ff',
    '--color-brand-ink': '#4f46e5', '--color-brand-rgb': '79 70 229'
  });
  // Token semantik + radius + sentuh (Fase 5) ada di :root.
  for (const token of ['--mk-text: #17241E', '--mk-text-muted: #5F7166', '--mk-border: #E6ECE8',
    '--mk-success: #16865B', '--mk-warning: #9A6B1A', '--mk-danger: #BE3A40',
    '--mk-radius-sm: 12px', '--mk-radius-md: 16px', '--mk-radius-lg: 18px', '--mk-touch: 44px']) {
    assert.ok(stylesHtml.includes(token), `:root harus punya ${token}`);
  }
  // Muted/warning/danger blueprint (#718078 / #C58A2C / #D84B50) GAGAL AA
  // (4,15 / 2,98 / 4,16:1) — nilai di atas adalah pengganti yang lolos
  // (>= 4,5:1, lihat audit-061).
  assert.ok(contrast('#5F7166', '#ffffff') >= 4.5, 'muted pengganti harus >= 4,5:1');
  assert.ok(contrast('#9A6B1A', '#ffffff') >= 4.5, 'warning pengganti harus >= 4,5:1');
  assert.ok(contrast('#BE3A40', '#ffffff') >= 4.5, 'danger pengganti harus >= 4,5:1');
});

test('ux-forest (2): kontras teks vs brand/hover >= 4,5:1 di SEMUA 9 tema', () => {
  const themes = [[':root (Forest)', stylesHtml.match(/:root \{([\s\S]*?)\}/)[1]]];
  for (const name of ['theme-indigo', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel', 'theme-mission', 'theme-ramp']) {
    themes.push([name, lightThemeBlock(name)]);
  }
  assert.equal(themes.length, 9, 'harus ada 9 tema (Forest + 8 lama)');
  for (const [name, block] of themes) {
    const vars = themeVars(block, name);
    // Ramp membalik polaritas: brand-nya lime #e4f222 (putih di atasnya
    // hanya 1,23:1) — teks di atas brand/hover adalah INK #0c0a08,
    // bukan putih (D-R4, tests/tema-ramp.test.js). Tema lain tetap putih.
    const fg = name === 'theme-ramp' ? '#0c0a08' : '#ffffff';
    const brandC = contrast(fg, vars['--color-brand']);
    const hoverC = contrast(fg, vars['--color-brand-hover']);
    assert.ok(brandC >= 4.5, `${name}: ${fg} vs brand ${brandC.toFixed(2)}:1 < 4,5:1`);
    assert.ok(hoverC >= 4.5, `${name}: ${fg} vs hover ${hoverC.toFixed(2)}:1 < 4,5:1`);
  }
  // Kasus terburuk: Pink 4,60:1 (brand) — kunci angkanya.
  const pink = themeVars(lightThemeBlock('theme-pink'), 'theme-pink');
  assert.ok(Math.abs(contrast('#ffffff', pink['--color-brand']) - 4.60) < 0.05,
    `Pink brand harus ~4,60:1, ketemu ${contrast('#ffffff', pink['--color-brand']).toFixed(2)}:1`);
});

test('ux-forest (3): migrasi preferensi tema lama — sekali, hanya untuk pengguna lama', () => {
  // A: pengguna lama (theme '') tanpa marker -> jadi theme-indigo.
  const a = makeMigrationSandbox({ theme: '' });
  a.sandbox.migrateLegacyThemePreference();
  assert.equal(a.store.get('theme'), 'theme-indigo', 'pengguna lama theme "" harus jadi theme-indigo');
  assert.equal(a.store.get('mk_theme_migrated_v1'), '1', 'marker harus ditulis');
  // Idempotent: migrasi kedua tidak mengubah apa pun.
  a.sandbox.migrateLegacyThemePreference();
  assert.equal(a.store.get('theme'), 'theme-indigo', 'migrasi kedua harus tidak mengubah tema');
  // B: pengguna Forest yang menyimpan '' + marker sudah ada -> tetap ''.
  const b = makeMigrationSandbox({ theme: '', mk_theme_migrated_v1: '1' });
  b.sandbox.migrateLegacyThemePreference();
  assert.equal(b.store.get('theme'), '', 'pengguna Forest (marker ada) harus tetap ""');
  // C: pengguna baru (tanpa kunci theme) -> tetap tanpa kunci (Forest),
  // marker tetap ditulis supaya tidak dimigrasi nanti.
  const c = makeMigrationSandbox({});
  c.sandbox.migrateLegacyThemePreference();
  assert.equal(c.store.get('theme'), undefined, 'pengguna baru harus tetap tanpa kunci theme (Forest)');
  assert.equal(c.store.get('mk_theme_migrated_v1'), '1', 'marker harus ditulis untuk pengguna baru');
  // Migrasi dipanggil SEBELUM setTheme pertama di DOMContentLoaded.
  assert.match(uiShellJs, /migrateLegacyThemePreference\(\);\s*setTheme\(localStorage\.getItem\('theme'\) \|\| ''\);/);
});

test('ux-forest (4): 7 swatch tema urut — Forest pertama (Indigo+Mission hidup lagi 7 Des 2026)', () => {
  const themeBtns = indexHtml.match(/<button[^>]*data-theme-btn[^>]*>/g);
  assert.ok(themeBtns, 'tombol tema tidak ditemukan');
  assert.equal(themeBtns.length, 7, `harus ada 7 tombol tema (Indigo+Mission hidup lagi, audit 7 Des 2026), ketemu ${themeBtns.length}`);
  const order = themeBtns.map((b) => b.match(/data-theme-btn="([^"]*)"/)[1]);
  assert.deepEqual(order, ['', 'theme-indigo', 'theme-pink', 'theme-blue', 'theme-pixel', 'theme-mission', 'theme-ramp']);
  // Forest: swatch inline #176B4D (bukan class Tailwind) — gayanya ada
  // di <span> dalam tombol, jadi periksa elemen tombol utuh.
  const forestBtn = indexHtml.match(/<button[^>]*data-theme-btn=""[^>]*>([\s\S]*?)<\/button>/);
  assert.ok(forestBtn, 'tombol tema Forest tidak ditemukan');
  assert.match(forestBtn[1], /style="background:#176B4D"/);
  assert.match(themeBtns[0], /aria-label="Tema warna Forest \(Default\)"/);
  // Semua swatch 44px (w-11 h-11) — target sentuh Fase 5.
  themeBtns.forEach((btn) => assert.match(btn, /w-11 h-11/));
});

test('ux-forest (5): layout desktop — sidebar 240px, konten maks 1440px', () => {
  const aside = indexHtml.match(/<aside[^>]*>/);
  assert.ok(aside, 'elemen <aside> sidebar tidak ditemukan');
  assert.match(aside[0], /lg:w-60/, 'sidebar harus lg:w-60 (240px)');
  assert.doesNotMatch(aside[0], /lg:w-72/, 'sidebar tidak boleh lagi lg:w-72 (288px)');
  assert.match(indexHtml, /max-w-\[1440px\]/, 'konten harus maks 1440px');
  assert.match(indexHtml, /md:p-8/, 'padding konten 32px di md+');
});

test('ux-forest (6): bottom nav — slot Budget + Lainnya (sheet)', () => {
  assert.match(indexHtml, /data-mobile-nav="budgeting"/, 'slot 4 bottom nav harus Budget');
  assert.match(indexHtml, /data-action="openMoreSheet"/, 'slot 5 bottom nav harus Lainnya (openMoreSheet)');
  assert.match(uiShellJs, /function openMoreSheet\(\) \{/, 'openMoreSheet harus ada di ui-shell.js');
  assert.match(uiShellJs, /openMoreSheet,/, 'openMoreSheet harus diekspor');
  // Sheet Lainnya berisi Laporan, Utang & Piutang, Analisis AI,
  // Pembaruan, Pengaturan (label lewat kamus i18n — di sini dikunci
  // view-nya; nilai label dikunci tes (15)).
  const sheetStart = uiShellJs.indexOf('function openMoreSheet() {');
  const sheetEnd = uiShellJs.indexOf('function openBudgetingSection(', sheetStart);
  assert.ok(sheetStart >= 0 && sheetEnd > sheetStart, 'badan openMoreSheet tidak ditemukan');
  const sheet = uiShellJs.slice(sheetStart, sheetEnd);
  for (const view of ["view: 'laporan'", "view: 'utang'", "view: 'ai'", "view: 'updates'", "view: 'settings'"]) {
    assert.ok(sheet.includes(view), `sheet Lainnya harus berisi ${view}`);
  }
});

test('ux-forest (7): Pengaturan adalah view sungguhan dengan baris yang diharapkan', () => {
  assert.ok(settingsHtml.includes('id="view-settings"'), 'src/settings.html harus punya view-settings');
  assert.match(indexHtml, /include\('settings'\)/, 'Index.html harus include settings');
  assert.match(indexHtml, /data-action="switchView" data-args='\["settings"\]'/, 'sidebar harus punya entri Pengaturan');
  for (const marker of ['settingsPrimaryWalletName', 'openPrimaryWalletPicker', 'openAccountSettingsModal',
    'settingPayrollDay', 'openTelegramPairingModal', 'deleteOwnAccountFlow',
    'installPwaApp', 'openPrimaryWalletPicker']) {
    assert.ok(settingsHtml.includes(marker), `settings.html harus berisi ${marker}`);
  }
  // 7 swatch juga di Pengaturan (bukan hanya sidebar).
  const swatches = settingsHtml.match(/data-theme-btn/g) || [];
  assert.equal(swatches.length, 7, `Pengaturan harus punya 7 swatch tema, ketemu ${swatches.length}`);
});

test('ux-forest (8): B3 — flag wizard HANYA ditulis setelah langkah 3 selesai', () => {
  // Potong badan fungsi dengan batas fungsi berikut (lebih kuat daripada
  // regex non-greedy yang bisa berhenti di penutup blok dalam).
  const fnStart = uiOnboardingJs.indexOf('async function openOnboardingWizard(force) {');
  const fnEnd = uiOnboardingJs.indexOf('function maybeRunNewUserOnboarding()', fnStart);
  assert.ok(fnStart >= 0 && fnEnd > fnStart, 'openOnboardingWizard tidak ditemukan');
  const body = uiOnboardingJs.slice(fnStart, fnEnd);
  const step3Idx = body.indexOf('runStepThreeQuickActions()');
  const flagIdx = body.indexOf("localStorage.setItem(ONBOARDING_DONE_KEY, '1')");
  assert.ok(step3Idx > 0, 'wizard harus memanggil runStepThreeQuickActions');
  assert.ok(flagIdx > step3Idx, 'flag mk_onboarding_done_v1 harus ditulis SETELAH langkah 3 (bukan di awal)');
  // Hanya satu penulisan flag di fungsi ini (tidak ada di awal).
  assert.equal(body.split("localStorage.setItem(ONBOARDING_DONE_KEY, '1')").length - 1, 1,
    'openOnboardingWizard hanya boleh menulis flag sekali, setelah langkah 3');
  // Langkah 1 tanpa dompet: ada jalur info + "Buat Dompet" / lewati.
  assert.match(uiOnboardingJs, /function runStepOneNoWallet\(\) \{/);
  assert.match(uiOnboardingJs, /ob\.no_wallet_title/);
  assert.match(uiOnboardingJs, /ob\.create_wallet/);
  // A5: status kartu "Mulai di sini" diturunkan dari DATA, bukan ketukan.
  assert.match(uiOnboardingJs, /\(DB\.wallets \|\| \[\]\)\.length > 1 \|\| \(DB\.primaryBankWalletId \|\| ''\)/);
  assert.match(uiOnboardingJs, /Number\.isFinite\(pd\) && pd !== 28/, 'langkah gajian selesai bila tanggal gajian diubah dari default 28 (nilai hilang bukan selesai)');
  // Pemanggilan markStartStepDone(step) dari handler klik harus hilang
  // (definisi function markStartStepDone(stepId) + ekspornya boleh ada
  // untuk kompatibilitas — yang dilarang adalah pemanggilan dengan arg
  // `step` dari handler).
  assert.doesNotMatch(uiOnboardingJs, /markStartStepDone\(step\)/, 'klik langkah TIDAK boleh menandai selesai');
});

test('ux-forest (9): B6 — lang dokumen mengikuti bahasa aktif', () => {
  assert.match(i18nHtml, /document\.documentElement\.lang = lang/, 'setLang harus mengatur documentElement.lang');
});

test('ux-forest (10): role="img" di sparkline dashboard + dot Pembaruan', () => {
  assert.match(dashboardHtml, /<canvas id="dashTrendChart"[^>]*role="img"/, 'sparkline #dashTrendChart harus role="img"');
  assert.match(indexHtml, /<span id="navUpdatesDot" role="img"/, '#navUpdatesDot harus role="img"');
});

test('ux-forest (11): bg-emerald-600 -> bg-emerald-700 (teks putih)', () => {
  // Tidak ada lagi bg-emerald-600 di kode JS (kecuali vendor) — yang
  // tersisa di src/*.html hanyalah swatch warna tema Emerald itu sendiri.
  for (const name of fs.readdirSync('web').filter((n) => n.endsWith('.js'))) {
    const text = fs.readFileSync(`web/${name}`, 'utf8');
    assert.doesNotMatch(text, /bg-emerald-600/, `web/${name} masih memakai bg-emerald-600`);
  }
  for (const name of fs.readdirSync('src').filter((n) => n.endsWith('.html'))) {
    const text = fs.readFileSync(`src/${name}`, 'utf8');
    const lines = text.split('\n').filter((l) => l.includes('bg-emerald-600'));
    for (const line of lines) {
      assert.match(line, /data-theme-btn="theme-emerald"/, `src/${name}: bg-emerald-600 hanya boleh di swatch tema Emerald: ${line.trim().slice(0, 80)}`);
    }
  }
  // Titik yang diubah audit memakai emerald-700.
  assert.match(historiHtml, /bg-emerald-700/);
  assert.match(uiDashboardJs, /text-emerald-700/);
  assert.doesNotMatch(uiDashboardJs, /bg-emerald-600/);
});

test('ux-forest (12): strip hero putih SOLID (bukan white/80-90)', () => {
  // Komentar boleh menyebut white/80 — markup strip tidak boleh.
  // (Ikon tombol Pengeluaran memakai text-rose-200 — itu IKON dekoratif
  // di atas tombol gelap, bukan teks strip; di luar cakupan tes ini.)
  const stripStart = dashboardHtml.indexOf('mk-hero-strip');
  const stripEnd = dashboardHtml.indexOf('id="quickAddCard"', stripStart);
  assert.ok(stripStart >= 0 && stripEnd > stripStart, 'strip hero tidak ditemukan');
  const strip = dashboardHtml.slice(stripStart, stripEnd).replace(/<!--[\s\S]*?-->/g, '');
  assert.doesNotMatch(strip, /text-white\/\d+/, 'strip hero tidak boleh memakai text-white/NN');
  assert.doesNotMatch(strip, /text-emerald-200/, 'sub-nilai hero tidak boleh emerald-200');
  assert.doesNotMatch(strip, /text-rose-200/, 'sub-nilai hero tidak boleh rose-200');
  // Delta vs siklus lalu ada + aria-live.
  assert.match(dashboardHtml, /id="dash-in-delta" aria-live="polite"/);
  assert.match(dashboardHtml, /id="dash-out-delta" aria-live="polite"/);
  // Delta dihitung vs siklus lalu (bukan "bulan lalu" kalender).
  assert.match(uiDashboardJs, /FinanceAnalysis\.shiftPeriod\(period, -1\)/);
  assert.match(uiDashboardJs, /prevCycleDelta\(monthIn, prevIn\)/);
  assert.match(uiDashboardJs, /prevCycleDelta\(monthOut, prevOut\)/);
});

test('ux-forest (13): elemen Fase 1 + Fase 4 ada dan terhubung', () => {
  // Fase 1: Investasi di hero + wadah Money Insights + hero expand.
  assert.match(dashboardHtml, /id="dash-total-investasi"/, 'hero harus punya sel Investasi');
  assert.match(dashboardHtml, /id="moneyInsights"/, 'dashboard harus punya wadah Money Insights');
  assert.match(dashboardHtml, /data-action="toggleHeroNominal"/, 'hero harus bisa diketuk untuk expand');
  assert.match(dashboardHtml, /role="button"[^>]*tabindex="0"/, 'hero expand harus keyboard-focusable');
  assert.match(uiDashboardJs, /function renderMoneyInsights\(/, 'renderMoneyInsights harus ada');
  assert.match(uiDashboardJs, /function toggleHeroNominal\(\) \{/, 'toggleHeroNominal harus ada');
  assert.match(uiDashboardJs, /function dismissInsight\(id\) \{/, 'dismissInsight harus ada');
  assert.match(uiDashboardJs, /mk_insights_dismissed_v1/, 'dismiss insight harus persisten per periode');
  assert.match(uiDashboardJs, /HISTORI_LIMIT = 50/, 'Histori dibatasi 50 baris per kolom');
  assert.match(uiDashboardJs, /function showAllHistori\(\) \{/, 'showAllHistori harus ada');
  // Money Insights: maks 3, sumber jelas, tanpa klaim AI.
  assert.match(uiDashboardJs, /return out\.slice\(0, 3\)/, 'insights maks 3');
  assert.match(uiDashboardJs, /insight\.source/, 'insight harus mencantumkan sumber');
  // "rekomendasi AI" hanya boleh disebut di KOMENTAR kode (penjelasan
  // batasan) — bukan di string yang dirender ke pengguna.
  const uiDashboardNoComments = uiDashboardJs.replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(uiDashboardNoComments, /rekomendasi AI|AI merekomendasikan/i, 'insight tidak boleh mengklaim rekomendasi AI');
  // Fase 4: chip kategori + segmented + disclosure + duplikat.
  assert.match(formHtml, /id="tr_kategori_chips"/, 'form harus punya wadah chip kategori');
  assert.match(formHtml, /id="tr_type_in" data-action="setFormType" data-args='\["Pemasukan"\]'/, 'segmented Pemasukan harus ada');
  assert.match(formHtml, /id="tr_type_out" data-action="setFormType" data-args='\["Pengeluaran"\]'/, 'segmented Pengeluaran harus ada');
  assert.match(formHtml, /<details id="tr_advanced_details"/, 'form harus punya disclosure Lanjutan');
  assert.match(uiFormJs, /function setFormType\(tipe\) \{/, 'setFormType harus ada');
  assert.match(uiFormJs, /function pickFormCategory\(name\) \{/, 'pickFormCategory harus ada');
  assert.match(uiFormJs, /mk_last_category_/, 'memori kategori terakhir harus ada');
  assert.match(uiFormJs, /form\.duplicate_title/, 'peringatan duplikat harus ada');
  assert.match(uiFormJs, /form\.nominal_invalid/, 'validasi nominal blur harus ada');
  assert.match(uiFormJs, /fillWalletSelect\('tr_wallet', \(DB\.primaryBankWalletId/, 'dompet default harus Dompet Utama');
  assert.match(uiFormJs, /\.focus\(\{ preventScroll: true \}\)/, 'autofocus nominal harus ada');
  // Scan Struk jadi tautan teks kecil (bukan tombol gradien).
  assert.doesNotMatch(formHtml, /id="btnScanReceipt"[^>]*brand-gradient/, 'Scan Struk tidak boleh lagi tombol gradien');
  assert.match(formHtml, /id="btnScanReceipt"[^>]*text-brand/, 'Scan Struk harus tautan teks');
  assert.match(uiOfflineJs, /if \(!offline && pendingCount === 0 && failedCount === 0\) \{\s*pill\.classList\.add\('hide'\)/);
  assert.match(uiOfflineJs, /ph-wifi-slash/);
});

test('ux-forest (14): Plus Jakarta Sans self-host (bukan hotlink)', () => {
  const woff2 = fs.readFileSync('web/plus-jakarta/plus-jakarta-sans-latin-wght-normal.woff2');
  assert.equal(woff2.subarray(0, 4).toString('ascii'), 'wOF2', 'file font harus WOFF2 valid');
  assert.equal(woff2.length, 27444, 'ukuran woff2 harus 27.444 byte');
  assert.ok(fs.existsSync('web/plus-jakarta/OFL.txt'), 'lisensi OFL harus ada');
  assert.ok(fs.existsSync('web/plus-jakarta/plus-jakarta.css'), 'plus-jakarta.css harus ada');
  assert.match(stylesHtml, /@fontsource-variable\/plus-jakarta-sans@5\.2\.5\/index\.css/, 'styles.html harus punya jangkar fontsource');
  assert.match(buildMjs, /verifyPlusJakartaFontFiles/, 'build harus memverifikasi font Plus Jakarta');
  assert.match(buildMjs, /plus-jakarta/, 'build harus menyalin web/plus-jakarta ke dist');
  // Plus Jakarta TIDAK boleh dimuat dari Google Fonts (jangkar Inter
  // yang sudah ada sebelumnya memakai fonts.googleapis.com dan
  // di-rewrite build ke Inter self-hosted — di luar cakupan tes ini).
  assert.doesNotMatch(stylesHtml, /fonts\.googleapis\.com\/css2\?family=Plus\+Jakarta/, 'Plus Jakarta tidak boleh hotlink Google Fonts');
});

test('ux-forest (15): kunci i18n baru ada di ID dan EN', () => {
  const i18n = loadI18nDictionary();
  const keys = [
    'nav.kelola', 'nav.lainnya', 'nav.record', 'nav.more', 'nav.settings',
    'nav.aset', 'nav.histori', 'nav.laporan', 'nav.utang', 'nav.ai', 'nav.updates',
    'start.welcome', 'start.welcome_sub',
    'ob.step1_title', 'ob.step1_text', 'ob.primary_wallet', 'ob.next', 'ob.skip',
    'ob.step2_title', 'ob.step2_text', 'ob.step2_label', 'ob.step2_invalid', 'ob.step2_save_next',
    'ob.step3_title', 'ob.step3_text', 'ob.step3_pin', 'ob.step3_tg', 'ob.step3_goal',
    'ob.step3_first_tx', 'ob.step3_dashboard',
    'ob.no_wallet_title', 'ob.no_wallet_text', 'ob.create_wallet',
    'quick.help',
    'dash.investasi', 'dash.vs_prev_cycle', 'dash.hero_expand', 'dash.hero_collapse',
    'dash.show_all', 'dash.showing_all',
    'insight.title', 'insight.source', 'insight.dismiss',
    'insight.spending_up', 'insight.spending_down', 'insight.income_up', 'insight.income_down',
    'insight.top_category', 'insight.budget_near', 'insight.runway_low',
    'offline.synced',
    'form.type', 'form.advanced', 'form.notes_tags', 'form.nominal_invalid',
    'form.duplicate_title', 'form.duplicate_text', 'form.duplicate_save',
    'wallet.primary_badge', 'wallet.set_primary', 'wallet.add_title',
    'settings.title', 'settings.theme', 'settings.delete'
  ];
  for (const key of keys) {
    assert.ok(typeof i18n.id[key] === 'string' && i18n.id[key].length > 0, `kunci ID ${key} harus ada dan tidak kosong`);
    assert.ok(typeof i18n.en[key] === 'string' && i18n.en[key].length > 0, `kunci EN ${key} harus ada dan tidak kosong`);
  }
  // B6: setLang mengatur lang dokumen (kunci 9 mengunci implementasinya).
  assert.match(i18nHtml, /document\.documentElement\.lang = lang/);
});

test('ux-forest (16): syncThemeColorMeta membaca token --mk-surface-canvas dengan fallback aman', () => {
  assert.match(uiShellJs, /getPropertyValue\('--mk-surface-canvas'\)/);
  const metas = [{ attr: '', setAttribute(k, v) { if (k === 'content') this.attr = v; } }];
  const classes = new Set();
  const storage = new Map();
  let canvasToken = '#FFF1F5';
  const sandbox = {
    console,
    document: {
      documentElement: {
        classList: {
          add: (...items) => items.forEach((cls) => classes.add(cls)),
          remove: (...items) => items.forEach((cls) => classes.delete(cls)),
          toggle: (cls, force) => {
            const next = force === undefined ? !classes.has(cls) : Boolean(force);
            if (next) classes.add(cls);
            else classes.delete(cls);
            return next;
          },
          contains: (cls) => classes.has(cls)
        }
      },
      querySelectorAll: (sel) => (sel === 'meta[name="theme-color"]' ? metas : []),
      addEventListener: () => {}
    },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v))
    },
    getComputedStyle: () => ({ getPropertyValue: (prop) => (prop === '--mk-surface-canvas' ? canvasToken : '') })
  };
  sandbox.window = sandbox;
  vm.runInNewContext(uiShellJs, sandbox);

  sandbox.setTheme('theme-pink');
  assert.equal(metas[0].attr, '#FFF1F5');

  canvasToken = '';
  sandbox.setTheme('');
  assert.equal(metas[0].attr, '#F5F7F5');

  storage.set('mode', 'dark');
  canvasToken = '#140F1C';
  sandbox.setTheme('theme-pixel');
  assert.equal(metas[0].attr, '#140F1C');

  canvasToken = '';
  sandbox.setTheme('');
  assert.equal(metas[0].attr, '#0C1512');
});
