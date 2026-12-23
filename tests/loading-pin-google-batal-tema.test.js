// Tambal temuan sedang audit penantang amend PR #94 (23 Des 2026):
// PIN menjeda kartu, batal Google native menyembunyikan kartu,
// tema Pixel terprediksi berat menampilkan kartu sejak awal,
// plus ringan (label logout force, label view hash, aria-live
// tunggal, purge best-effort).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

function makeMotion({ lang = 'id' } = {}) {
  const timers = [];
  const classes = new Set(['hide']);
  const labelEl = { textContent: '' };
  const detailEl = { textContent: '' };
  const el = {
    classList: {
      add: (c) => classes.add(c), remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c), toggle: () => {}
    },
    setAttribute: () => {},
    querySelector: (sel) => (sel.includes('label') ? labelEl : detailEl)
  };
  const sandbox = {
    console, localStorage: { getItem: () => lang },
    document: {
      hidden: false, documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      getElementById: () => el, addEventListener: () => {}
    },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (fn) => fn(),
    setTimeout: (fn, ms) => { timers.push({ fn, ms, cleared: false }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].cleared = true; },
    addEventListener: () => {}
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-motion.js'), sandbox);
  const fire = (ms) => timers.filter((t) => t.ms === ms && !t.cleared).forEach((t) => t.fn());
  return { motion: sandbox.mkMotion, classes, labelEl, detailEl, timers, fire };
}

test('PIN: kartu dijeda selama prompt, failsafe dicabut, tampil lagi sesudah PIN benar', () => {
  const { motion, classes, detailEl, timers, fire } = makeMotion();
  motion.showBrandLoading('Masuk ke akunmu…', 'Mengambil dompet, transaksi, dan tema', true);
  assert.equal(motion.isBrandLoadingActive(), true);
  // Prompt PIN muncul: kartu sembunyi, failsafe 15 dtk dicabut.
  assert.equal(motion.suspendBrandLoading(), true);
  assert.equal(motion.isBrandLoadingActive(), false);
  assert.equal(classes.has('mk-brand-loading-open'), false);
  assert.equal(classes.has('hide'), true);
  assert.ok(timers.filter((t) => t.ms === 15000).every((t) => t.cleared),
    'failsafe tidak boleh membunuh kartu selama pengguna memasukkan PIN');
  fire(15000); // lewat 15 dtk saat PIN: tidak ada yang berubah
  // Langkah selama jeda hanya dicatat, tidak menampilkan kartu.
  motion.stepBrandLoading('Menyusun data keuanganmu');
  assert.equal(classes.has('mk-brand-loading-open'), false);
  // PIN benar sesudah >15 dtk: kartu tampil lagi mengikuti fetch.
  assert.equal(motion.resumeBrandLoading('Mengambil dompet, transaksi, dan tema'), true);
  assert.equal(motion.isBrandLoadingActive(), true);
  assert.equal(classes.has('mk-brand-loading-open'), true);
  assert.equal(detailEl.textContent, 'Mengambil dompet, transaksi, dan tema');
  motion.stepBrandLoading('Menyusun data keuanganmu');
  assert.equal(detailEl.textContent, 'Menyusun data keuanganmu');
  motion.hideBrandLoading();
  assert.equal(motion.isBrandLoadingActive(), false);
});

test('PIN: jeda tanpa kartu tidak memulai apa pun; hide membatalkan jeda', () => {
  const a = makeMotion();
  assert.equal(a.motion.suspendBrandLoading(), false, 'cold start tamu tidak ditutupi kartu');
  assert.equal(a.motion.resumeBrandLoading('Mengambil dompet, transaksi, dan tema'), false);
  assert.equal(a.motion.isBrandLoadingActive(), false);

  const b = makeMotion();
  b.motion.showBrandLoading('Masuk ke akunmu…', 'Memeriksa profil akun', true);
  b.motion.suspendBrandLoading();
  b.motion.hideBrandLoading(); // PIN dibatalkan / keluar saat terkunci
  assert.equal(b.motion.resumeBrandLoading('Mengambil dompet, transaksi, dan tema'), false,
    'resume sesudah hide tidak menghidupkan kartu');
  assert.equal(b.motion.isBrandLoadingActive(), false);
});

test('PIN terikat di loadInitialAppData: suspend sebelum verify, resume sebelum fetch', () => {
  const shell = read('web/ui-shell.js');
  const body = shell.slice(shell.indexOf('async function loadInitialAppData'));
  const order = [
    body.indexOf('suspendBrandLoading()'),
    body.indexOf('await feat.verifyAppPinIfEnabled()'),
    body.indexOf("resumeBrandLoading('Mengambil dompet, transaksi, dan tema')"),
    body.indexOf("callServer('getInitialData')")
  ];
  assert.ok(order.every((i) => i > -1), 'semua pengikat PIN ada');
  assert.deepEqual(order, [...order].sort((x, y) => x - y),
    'suspend -> verify PIN -> resume -> fetch nyata');
});

function makeNative() {
  const store = new Map();
  const browserListeners = {};
  const appListeners = {};
  const docListeners = {};
  const winListeners = {};
  const motionCalls = [];
  const sb = {
    auth: {
      signInWithOAuth: async () => ({ data: { url: 'https://accounts.google.com/o/oauth2/v2/auth?x=1' }, error: null }),
      exchangeCodeForSession: async () => ({ data: { session: { user: { id: 'u1' } } }, error: null })
    }
  };
  const sandbox = {
    console, URL, Date, JSON, Promise, setTimeout: () => 1, clearTimeout: () => {},
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    document: {
      hidden: false, readyState: 'complete',
      documentElement: { classList: { add() {}, remove() {}, contains: () => false } },
      addEventListener: (ev, fn) => { docListeners[ev] = fn; },
      removeEventListener: (ev) => { delete docListeners[ev]; },
      getElementById: () => null
    },
    addEventListener: (ev, fn) => { winListeners[ev] = fn; },
    removeEventListener: (ev) => { delete winListeners[ev]; },
    Capacitor: {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: {
        Browser: {
          open: async () => {}, close: async () => {},
          addListener: (ev, fn) => { browserListeners[ev] = fn; return Promise.resolve({ remove: () => { delete browserListeners[ev]; } }); }
        },
        App: {
          addListener: (ev, fn) => { appListeners[ev] = fn; return Promise.resolve({ remove: () => { delete appListeners[ev]; } }); }
        },
        SplashScreen: { hide: async () => {} }
      }
    },
    mkMotion: {
      showBrandLoading: (label, detail, hold) => motionCalls.push(['show', label, detail, hold]),
      stepBrandLoading: (detail, label, onlyIfActive) => motionCalls.push(['step', detail, label, onlyIfActive]),
      hideBrandLoading: () => motionCalls.push(['hide'])
    }
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  sandbox.__mkSb = { sb, showCoreNotice: () => {} };
  sandbox.__mkHandleNativeAuthSession = () => motionCalls.push(['session']);
  vm.createContext(sandbox);
  vm.runInContext(read('web/native-bridge.js'), sandbox);
  const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
  return { sandbox, sb, store, browserListeners, appListeners, docListeners, winListeners, motionCalls, flush };
}

test('batal Google native: browserFinished menyembunyikan kartu, label menunggu jujur', async () => {
  const n = makeNative();
  const res = await n.sandbox.startNativeOAuth(n.sb, 'google');
  assert.equal(res.error, undefined);
  await n.flush();
  assert.deepEqual(n.motionCalls, [['step', 'Menunggu kamu selesai di Google', undefined, true]],
    'sesudah tab terbuka labelnya menunggu pengguna, bukan membuka');
  assert.equal(typeof n.browserListeners.browserFinished, 'function');
  // Pengguna menutup halaman Google manual tanpa callback.
  n.browserListeners.browserFinished();
  assert.deepEqual(n.motionCalls[1], ['hide'], 'kartu hilang seketika, bukan menunggu failsafe 15 dtk');
  assert.ok(n.store.has('mk_native_google_login_started'),
    'kunci pending dipertahankan untuk callback yang datang belakangan (TTL menjaga)');
});

test('batal Google native: kembali terlihat sesudah pergi menyembunyikan; tanpa pergi tidak', async () => {
  const n = makeNative();
  await n.sandbox.startNativeOAuth(n.sb, 'google');
  await n.flush();
  // Fokus/terlihat tanpa pernah pergi (event sisa saat tab dibuka):
  // kartu tidak boleh hilang sebelum pengguna benar-benar kembali.
  n.docListeners.visibilitychange();
  n.winListeners.focus();
  assert.equal(n.motionCalls.filter((c) => c[0] === 'hide').length, 0);
  // Pergi ke tab Google lalu kembali tanpa callback = batal.
  n.sandbox.document.hidden = true;
  n.docListeners.visibilitychange();
  n.sandbox.document.hidden = false;
  n.docListeners.visibilitychange();
  assert.equal(n.motionCalls.filter((c) => c[0] === 'hide').length, 1);
});

test('callback Google sungguhan: watcher batal tidak menyembunyikan kartu tukar kode', async () => {
  const n = makeNative();
  await n.sandbox.startNativeOAuth(n.sb, 'google');
  await n.flush();
  const staleBrowserFinished = n.browserListeners.browserFinished;
  await n.sandbox.handleNativeAppUrlOpen('com.mykeuguech.app://auth-callback?code=sample-code');
  await n.flush();
  assert.ok(n.motionCalls.some((c) => c[0] === 'show' && c[2] === 'Menukar kode Google menjadi sesi'));
  assert.ok(n.motionCalls.some((c) => c[0] === 'session'));
  const hidesBefore = n.motionCalls.filter((c) => c[0] === 'hide').length;
  // browserFinished akibat Browser.close() yang terantre belakangan:
  if (staleBrowserFinished) staleBrowserFinished();
  assert.equal(n.motionCalls.filter((c) => c[0] === 'hide').length, hidesBefore,
    'event basi tidak menyembunyikan kartu tukar kode');
});

test('tema Pixel: kartu tampil sejak awal lalu hilang saat kerja selesai; tema ringan tetap ambang', async () => {
  const { motion, classes } = makeMotion();
  // Pre-show non-hold (jalur Pixel) + watch penyelesaian:
  motion.showBrandLoading('Mengganti tema…', 'Mewarnai ulang grafik tema Pixel', false);
  assert.equal(classes.has('mk-brand-loading-open'), true, 'kartu sudah tampil sebelum kerja sinkron');
  let resolveWork;
  const work = new Promise((r) => { resolveWork = r; });
  motion.watchBrandLoading('Mengganti tema…', 'Mewarnai ulang grafik tema Pixel', work);
  resolveWork();
  await work; await Promise.resolve();
  assert.equal(classes.has('mk-brand-loading-open'), false, 'hilang segera kerja selesai');

  const shell = read('web/ui-shell.js');
  const setTheme = shell.slice(shell.indexOf('function setTheme(t)'), shell.indexOf('function toggleDarkMode()'));
  assert.ok(setTheme.indexOf('preShowHeavyThemeWork(') > -1
    && setTheme.indexOf('preShowHeavyThemeWork(') < setTheme.indexOf('rootCls.remove('),
    'pre-show Pixel sebelum class tema berubah');
  assert.match(setTheme, /theme === 'theme-pixel' \|\| rootCls\.contains\('theme-pixel'\)/);
  assert.match(setTheme, /!alreadyApplied && root\.isDataReady/);
  const toggle = shell.slice(shell.indexOf('function toggleDarkMode()'), shell.indexOf('function toggleSidebar()'));
  assert.ok(toggle.indexOf('preShowHeavyThemeWork(') < toggle.indexOf("classList.toggle('dark')"),
    'pre-show gelap Pixel sebelum class dark berubah');
  assert.match(toggle, /contains\('theme-pixel'\)/);
});

test('ringan: label logout force, purge best-effort, aria-live tunggal, label view hash', () => {
  const auth = read('web/supabase-auth.js');
  assert.match(auth, /force \? 'Keluar dari akun…' : 'Mengganti akun…'/);
  assert.match(auth, /force \? \(purgeDeleted \? 'Membersihkan data akun terhapus'/);
  assert.match(auth, /try \{\s*await purgeDeletedAccountLocalData\(deletingUid\);\s*\} catch/);

  const index = read('src/Index.html');
  const card = index.slice(index.indexOf('id="mkBrandLoading"'), index.indexOf('</div>', index.indexOf('mk-brand-loading-track')));
  assert.equal((card.match(/aria-live/g) || []).length, 1, 'satu aria-live (induk role=status), tidak bersarang');

  const shell = read('web/ui-shell.js');
  assert.match(shell, /function initialRenderDetail\(\)/);
  assert.match(shell, /viewFromHash\(\) \|\| 'dashboard'/);
  assert.equal((shell.match(/stepBrandLoading\(initialRenderDetail\(\)/g) || []).length, 2,
    'jalur utama + snapshot offline memakai label view nyata');

  const updates = read('src/updates.html');
  assert.match(updates, /kartu dijeda di belakang prompt/);
  assert.match(updates, /membatalkan masuk Google di aplikasi Android/);
  assert.match(updates, /tema baru bisa tampil sesaat sebelum kartunya/);
  assert.match(updates, /the new theme can appear a moment before the card/);
});
