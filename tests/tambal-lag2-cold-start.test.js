// Tambal lag 2 langkah 3 — cold start APK: splash auto-hide saat
// frame pertama siap (bukan durasi tetap), SweetAlert2 malas,
// kamus EN malas. Yang dikunci:
//  1. capacitor.config.json launchAutoHide false tanpa
//     launchShowDuration; hide dipanggil sesudah render pertama /
//     form auth / overlay PIN / akhir muat awal, PLUS fallback
//     timeout di native-bridge supaya splash tidak menggantung.
//  2. Stub Swal: dialog pertama memuat vendor lalu mendelegasikan
//     opsi persis (dialog tetap jalan), API sinkron aman sebelum
//     vendor termuat, gagal muat resolve sebagai dibatalkan.
//  3. i18n: t() jatuh ke ID selama kamus EN belum tiba,
//     ensureLangDict memuat app/i18n-en.js, setLang('en')
//     menerapkan sesudah kamus datang; build memisah kamus EN.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('splash: launchAutoHide false, tanpa durasi tetap, hide di semua layar pertama', () => {
  const cfg = JSON.parse(fs.readFileSync('capacitor.config.json', 'utf8'));
  assert.equal(cfg.plugins.SplashScreen.launchAutoHide, false);
  assert.equal('launchShowDuration' in cfg.plugins.SplashScreen, false,
    'launchShowDuration tetap tidak boleh kembali (1,5 dtk splash paksa)');

  const bridge = fs.readFileSync('web/native-bridge.js', 'utf8');
  assert.match(bridge, /armSplashFallback\(\)/);
  assert.match(bridge, /SPLASH_FALLBACK_MS = 4000/);
  // Render pertama (finishReadyUiState + finally muat awal),
  // form auth, overlay PIN + verifikasi password.
  assert.match(fs.readFileSync('web/ui-shell.js', 'utf8'), /hideNativeSplash/);
  assert.match(fs.readFileSync('web/supabase-auth.js', 'utf8'), /hideNativeSplash/);
  const account = fs.readFileSync('web/ui-feat-account.js', 'utf8');
  assert.ok((account.match(/hideNativeSplash/g) || []).length >= 2,
    'overlay PIN dan prompt password wajib melepas splash');
});

function loadBridge({ native }) {
  const timers = [];
  let hideCalls = 0;
  const sandbox = {
    console,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: {
      addEventListener: () => {},
      documentElement: { classList: { add: () => {}, contains: () => false } },
      getElementById: () => null
    },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {}
  };
  sandbox.window = sandbox;
  if (native) {
    sandbox.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: {
        SplashScreen: { hide: async () => { hideCalls += 1; } },
        App: { addListener: () => {} }
      }
    };
  }
  vm.runInNewContext(fs.readFileSync('web/native-bridge.js', 'utf8'), sandbox);
  return { sandbox, timers, hideCalls: () => hideCalls };
}

test('splash fallback: timeout menyembunyikan splash walau render pertama macet', async () => {
  const { sandbox, timers, hideCalls } = loadBridge({ native: true });
  assert.equal(sandbox.SPLASH_FALLBACK_MS, 4000);
  const fallback = timers.find((t) => t.ms === 4000);
  assert.ok(fallback, 'fallback splash harus terpasang saat bridge init');
  assert.equal(hideCalls(), 0, 'splash belum hilang sebelum render/fallback');
  fallback.fn();
  await Promise.resolve();
  assert.equal(hideCalls(), 1, 'fallback wajib memanggil SplashScreen.hide()');
  await sandbox.hideNativeSplash();
  assert.equal(hideCalls(), 1, 'hide idempoten — panggilan kedua tidak mengulang native');
});

test('splash: hide sesudah render pertama menang atas fallback; web tidak menyentuh native', async () => {
  const native = loadBridge({ native: true });
  await native.sandbox.hideNativeSplash();
  assert.equal(native.hideCalls(), 1);
  const fallback = native.timers.find((t) => t.ms === 4000);
  fallback.fn();
  await Promise.resolve();
  assert.equal(native.hideCalls(), 1, 'fallback sesudah hide tidak memanggil ulang');

  const web = loadBridge({ native: false });
  assert.equal(web.timers.filter((t) => t.ms === 4000).length, 0, 'web tidak memasang fallback splash');
  await web.sandbox.hideNativeSplash(); // tidak throw
});

function loadLazyVendors() {
  const appended = [];
  const sandbox = {
    console,
    setTimeout: () => 0,
    requestIdleCallback: () => 0, // jangan panaskan di tes
    document: {
      createElement: () => ({}),
      head: { appendChild: (el) => appended.push(el) }
    }
  };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync('web/lazy-vendors.js', 'utf8'), sandbox);
  return { sandbox, appended };
}

test('sweetalert malas: stub aman, dialog pertama memuat vendor lalu mendelegasikan persis', async () => {
  const styles = fs.readFileSync('src/styles.html', 'utf8');
  assert.doesNotMatch(styles, /<script[^>]*sweetalert2/, 'tag eager SweetAlert2 tidak boleh kembali');
  const lazy = fs.readFileSync('web/lazy-vendors.js', 'utf8');
  assert.match(lazy, /'sweetalert2\.all\.min\.js': 'sha384-YB\/DdIkloKoRpclWB8bNcYXWakt57USgtQPDzvnIDHYU0lasD5eWlXVo1S4ODukY'/,
    'SRI vendor malas sama dengan tag eager lama');

  const { sandbox, appended } = loadLazyVendors();
  assert.equal(typeof sandbox.Swal.fire, 'function', 'stub Swal terpasang sejak awal');
  assert.equal(sandbox.Swal.isVisible(), false);
  assert.equal(sandbox.Swal.getPopup(), null);
  assert.equal(sandbox.Swal.DismissReason.cancel, 'cancel');
  sandbox.Swal.close(); // no-op, tidak throw
  assert.equal(appended.length, 0, 'vendor belum dimuat sebelum dialog/idle');

  const opts = { title: 'Hapus?', showCancelButton: true };
  const pending = sandbox.Swal.fire(opts);
  assert.equal(appended.length, 1, 'dialog pertama memicu muat vendor');
  assert.equal(appended[0].src, './vendor/sweetalert2.all.min.js');
  assert.match(appended[0].integrity, /^sha384-/);

  // Vendor asli menimpa window.Swal lalu onload.
  let firedWith = null;
  sandbox.Swal = {
    fire: async (o) => { firedWith = o; return { isConfirmed: true }; },
    isVisible: () => true
  };
  appended[0].onload();
  const result = await pending;
  assert.equal(firedWith, opts, 'opsi dialog diteruskan persis ke vendor asli');
  assert.deepEqual(result, { isConfirmed: true }, 'hasil dialog asli sampai ke pemanggil (await)');
  assert.equal(sandbox.Swal.isVisible(), true, 'sesudah termuat API sinkron milik vendor asli');
});

test('sweetalert malas: gagal muat resolve dibatalkan, tidak menggantung', async () => {
  const { sandbox, appended } = loadLazyVendors();
  const pending = sandbox.Swal.fire({ title: 'Info' });
  appended[0].onerror();
  const result = await pending;
  assert.equal(result.isConfirmed, false);
  assert.equal(result.isDismissed, true);
});

test('i18n malas: EN dimuat saat dipilih, t() jatuh ke ID selama menunggu', async () => {
  const html = fs.readFileSync('src/i18n.html', 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const helpers = script.slice(script.indexOf('/* ============================================================\n   LANGUAGE STATE & HELPERS'));
  const appended = [];
  const store = { lang: 'en' };
  const sandbox = {
    console,
    Promise,
    setTimeout: () => 0,
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = v; }
    },
    document: {
      documentElement: {},
      addEventListener: () => {},
      querySelectorAll: () => [],
      createElement: () => ({}),
      head: { appendChild: (el) => appended.push(el) }
    }
  };
  // Simulasikan i18n-dict.js eager hasil build: hanya kamus ID.
  const api = vm.runInNewContext(
    `const I18N = { id: { 'nav.dashboard': 'Dasbor' } };\n${helpers}\n({ t, setLang, ensureLangDict, I18N, lang: () => currentLang });`,
    sandbox
  );
  assert.equal(api.lang(), 'en');
  assert.equal(api.t('nav.dashboard'), 'Dasbor', 'sebelum kamus EN tiba tampil ID, bukan kunci mentah');

  const pending = api.setLang('en');
  assert.equal(appended.length, 1);
  assert.equal(appended[0].src, './app/i18n-en.js');
  appended[0].onload();
  assert.equal(await pending, false, 'skrip tanpa kamus tidak dianggap berhasil');
  const retry = api.setLang('en');
  assert.equal(appended.length, 2, 'klik ulang memuat ulang kamus');
  api.I18N.en = { 'nav.dashboard': 'Dashboard' };
  appended[1].onload();
  assert.equal(await retry, true);
  assert.equal(api.t('nav.dashboard'), 'Dashboard', 'sesudah kamus tiba teks EN aktif');

  // Build memisah kamus EN tanpa tag script (precache SW saja).
  const build = fs.readFileSync('build.mjs', 'utf8');
  assert.match(build, /appFiles\.set\('app\/i18n-en\.js'/);
  assert.match(build, /const I18N = \{ id:/, 'eager hanya kamus ID');
});
