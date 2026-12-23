// Tambal kecil audit penantang ulang PR #94 (23 Des 2026):
// SEDANG — langkah "Menunggu kamu selesai di Google" tanpa
// onlyIfActive menciptakan kartu "Masuk ke akunmu…" di jalur
// reauth hapus akun/reset biolock yang tak pernah menampilkan
// kartu; kartu juga tidak boleh hidup lagi bila openExternalUrl
// resolve sesudah watcher menyembunyikannya.
// RINGAN — callback TTL kedaluwarsa & tanpa code menyembunyikan
// kartu sebelum notice; label purge tidak tertimpa sinkron +
// log catch non-sensitif; pre-show Pixel yang melempar sebelum
// watchThemeWork menyembunyikan kartu.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

// ui-motion ASLI + native-bridge ASLI dalam satu sandbox, supaya
// perilaku kartu (onlyIfActive/hide) yang diuji adalah kode
// produksi, bukan stub yang meniru semantiknya.
function makeNativeWithMotion({ browserOpen } = {}) {
  const store = new Map();
  const browserListeners = {};
  const classes = new Set(['hide']);
  const labelEl = { textContent: '' };
  const detailEl = { textContent: '' };
  const cardEl = {
    classList: {
      add: (c) => classes.add(c), remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c), toggle: () => {}
    },
    setAttribute: () => {},
    querySelector: (sel) => (sel.includes('label') ? labelEl : detailEl)
  };
  const notices = [];
  const sb = {
    auth: {
      signInWithOAuth: async () => ({ data: { url: 'https://accounts.google.com/o/oauth2/v2/auth?x=1' }, error: null }),
      exchangeCodeForSession: async () => ({ data: { session: { user: { id: 'u1' } } }, error: null })
    }
  };
  const sandbox = {
    console, URL, Date, JSON, Promise,
    setTimeout: () => 1, clearTimeout: () => {},
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    document: {
      hidden: false, readyState: 'complete',
      documentElement: { classList: { add() {}, remove() {}, contains: () => false } },
      addEventListener: () => {}, removeEventListener: () => {},
      getElementById: (id) => (id === 'mkBrandLoading' ? cardEl : null)
    },
    addEventListener: () => {}, removeEventListener: () => {},
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (fn) => fn(),
    Capacitor: {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: {
        Browser: {
          open: browserOpen || (async () => {}), close: async () => {},
          addListener: (ev, fn) => { browserListeners[ev] = fn; return Promise.resolve({ remove: () => { delete browserListeners[ev]; } }); }
        },
        App: { addListener: () => Promise.resolve({ remove: () => {} }) },
        SplashScreen: { hide: async () => {} }
      }
    }
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  sandbox.__mkSb = {
    sb,
    showCoreNotice: (title, body) => notices.push({
      title, body, cardActiveAtNotice: sandbox.mkMotion.isBrandLoadingActive()
    })
  };
  sandbox.__mkHandleNativeAuthSession = () => {};
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-motion.js'), sandbox);
  vm.runInContext(read('web/native-bridge.js'), sandbox);
  const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
  return { sandbox, sb, store, browserListeners, classes, labelEl, detailEl, notices, flush };
}

test('reauth tanpa kartu: startNativeOAuth tidak menciptakan kartu "Masuk ke akunmu…"', async () => {
  // Jalur hapus akun (ui-feat-account.js) & reset biolock memanggil
  // startNativeOAuth tanpa showBrandLoading sebelumnya.
  const n = makeNativeWithMotion();
  const res = await n.sandbox.startNativeOAuth(n.sb, 'google');
  assert.equal(res.error, undefined);
  await n.flush();
  assert.equal(n.sandbox.mkMotion.isBrandLoadingActive(), false,
    'langkah menunggu Google tidak boleh memulai kartu di jalur reauth');
  assert.equal(n.classes.has('mk-brand-loading-open'), false);
  assert.equal(n.labelEl.textContent, '', 'label "Masuk ke akunmu…" tidak pernah dipasang');
  assert.equal(n.detailEl.textContent, '');
});

test('login berkartu: label berubah jadi menunggu Google, kartu tetap tampil', async () => {
  const n = makeNativeWithMotion();
  n.sandbox.mkMotion.showBrandLoading('Masuk dengan Google…', 'Membuka halaman Google', true);
  const res = await n.sandbox.startNativeOAuth(n.sb, 'google');
  assert.equal(res.error, undefined);
  await n.flush();
  assert.equal(n.sandbox.mkMotion.isBrandLoadingActive(), true);
  assert.equal(n.detailEl.textContent, 'Menunggu kamu selesai di Google');
  // Batal manual tetap menyembunyikan seketika (watcher lama utuh).
  n.browserListeners.browserFinished();
  assert.equal(n.sandbox.mkMotion.isBrandLoadingActive(), false);
});

test('balapan: openExternalUrl resolve sesudah watcher hide tidak menghidupkan kartu', async () => {
  let resolveOpen;
  const n = makeNativeWithMotion({
    browserOpen: () => new Promise((r) => { resolveOpen = r; })
  });
  n.sandbox.mkMotion.showBrandLoading('Masuk dengan Google…', 'Membuka halaman Google', true);
  const pending = n.sandbox.startNativeOAuth(n.sb, 'google');
  await n.flush();
  assert.equal(typeof resolveOpen, 'function', 'tab Google sedang dibuka');
  // Pengguna menutup tab sangat cepat: watcher menyembunyikan kartu
  // SEBELUM Browser.open resolve.
  n.browserListeners.browserFinished();
  assert.equal(n.sandbox.mkMotion.isBrandLoadingActive(), false);
  resolveOpen();
  const res = await pending;
  assert.equal(res.error, undefined);
  await n.flush();
  assert.equal(n.sandbox.mkMotion.isBrandLoadingActive(), false,
    'langkah sesudah open tidak menghidupkan kartu yang sudah disembunyikan watcher');
  assert.equal(n.detailEl.textContent, 'Membuka halaman Google',
    'langkah menunggu dilewati penuh (penjaga generasi), bukan sekadar tidak tampil');
});

test('callback TTL kedaluwarsa: kartu disembunyikan sebelum notice', async () => {
  const n = makeNativeWithMotion();
  n.sandbox.mkMotion.showBrandLoading('Masuk dengan Google…', 'Menunggu kamu selesai di Google', true);
  n.store.set('mk_native_google_login_started', String(Date.now() - 11 * 60 * 1000));
  await n.sandbox.handleNativeAppUrlOpen('com.mykeuguech.app://auth-callback?code=sample-code');
  await n.flush();
  assert.equal(n.notices.length, 1);
  assert.equal(n.notices[0].cardActiveAtNotice, false,
    'notice tidak tampil di bawah kartu loading yang masih hidup');
  assert.equal(n.sandbox.mkMotion.isBrandLoadingActive(), false);
});

test('callback tanpa code: kartu disembunyikan sebelum notice', async () => {
  const n = makeNativeWithMotion();
  n.sandbox.mkMotion.showBrandLoading('Masuk dengan Google…', 'Menunggu kamu selesai di Google', true);
  n.store.set('mk_native_google_login_started', String(Date.now()));
  await n.sandbox.handleNativeAppUrlOpen('com.mykeuguech.app://auth-callback?state=sample');
  await n.flush();
  assert.equal(n.notices.length, 1);
  assert.match(n.notices[0].body, /tidak berisi kode otorisasi/);
  assert.equal(n.notices[0].cardActiveAtNotice, false);
  assert.equal(n.sandbox.mkMotion.isBrandLoadingActive(), false);
});

test('purge: label purge tampil saat purge jalan, tidak tertimpa "Mengamankan…"', async () => {
  const store = new Map([['mk_last_user_id', 'u1']]);
  const storage = {
    get length() { return store.size; },
    key: (i) => Array.from(store.keys())[i] ?? null,
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  const motionCalls = [];
  const sandbox = {
    console, crypto: webcrypto, setTimeout, clearTimeout,
    setInterval: () => 0, clearInterval: () => {},
    localStorage: storage, sessionStorage: storage,
    navigator: { onLine: true },
    document: { addEventListener: () => {}, getElementById: () => null },
    history: { replaceState: () => {} },
    location: { pathname: '/', search: '', hash: '', reload: () => {} },
    __mkAuthUserId: 'u1',
    __mkFeat: {},
    mkMotion: {
      showBrandLoading: (label, detail, hold) => motionCalls.push(['show', label, detail, hold]),
      stepBrandLoading: (detail) => motionCalls.push(['step', detail]),
      hideBrandLoading: () => motionCalls.push(['hide'])
    },
    __mkSb: {
      sb: { auth: { signOut: async () => ({ error: null }), onAuthStateChange: () => {} } },
      fail: () => {}, resolveReady: () => {}, showCoreNotice: async () => {}
    }
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.runInNewContext(read('web/supabase-auth.js'), sandbox);
  await sandbox.logout({ force: true, purgeDeletedAccount: true });
  const steps = motionCalls.filter((c) => c[0] === 'step').map((c) => c[1]);
  assert.equal(steps[0], 'Membersihkan data akun terhapus',
    'langkah pertama sesudah show adalah label purge itu sendiri');
  assert.ok(!steps.includes('Mengamankan sesi dan data lokal'),
    'label purge tidak tertimpa sinkron sebelum purge jalan');
  assert.ok(steps.indexOf('Membersihkan data akun terhapus') < steps.indexOf('Menutup sesi di server'));

  // Catch purge: log generik non-sensitif (tanpa uid/error mentah).
  const auth = read('web/supabase-auth.js');
  assert.match(auth, /catch \(_\) \{ console\.warn\('Purge data akun terhapus gagal; lanjut menutup sesi\.'\); \}/);
});

// Harness ui-shell pola tests/pindah-tema-lemot.test.js.
function makeShell({ throwOnSetItem = null, initialClasses = [] } = {}) {
  const classSet = new Set(initialClasses);
  const store = new Map();
  const motionCalls = [];
  const sandbox = {
    document: {
      documentElement: {
        classList: {
          add: (...c) => c.forEach((x) => classSet.add(x)),
          remove: (...c) => c.forEach((x) => classSet.delete(x)),
          toggle: (c, force) => (force === undefined
            ? (classSet.has(c) ? classSet.delete(c) : classSet.add(c))
            : (force ? classSet.add(c) : classSet.delete(c))),
          contains: (c) => classSet.has(c)
        }
      },
      querySelectorAll: () => [],
      getElementById: () => null,
      addEventListener: () => {}
    },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        if (k === throwOnSetItem) throw new Error('storage penuh (simulasi)');
        store.set(k, String(v));
      }
    },
    isDataReady: true,
    console,
    __rafQueue: [],
    requestAnimationFrame: (cb) => { sandbox.__rafQueue.push(cb); return sandbox.__rafQueue.length; },
    mkMotion: {
      showBrandLoading: (label, detail, hold) => { motionCalls.push(['show', label, detail, hold]); return true; },
      watchBrandLoading: (label, detail) => { motionCalls.push(['watch', label, detail]); },
      hideBrandLoading: () => { motionCalls.push(['hide']); return true; }
    }
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.runInNewContext(read('web/ui-shell.js'), sandbox);
  return { sandbox, motionCalls, classSet };
}

test('pre-show Pixel: throw sebelum watchThemeWork menyembunyikan kartu, error diteruskan', () => {
  const { sandbox, motionCalls } = makeShell({ throwOnSetItem: 'theme' });
  assert.throws(() => sandbox.setTheme('theme-pixel'), /storage penuh/);
  assert.deepEqual(motionCalls.map((c) => c[0]), ['show', 'hide'],
    'kartu pre-show tampil lalu disembunyikan saat throw, watch tidak pernah jalan');
});

test('pre-show gelap Pixel: throw sebelum watchThemeWork menyembunyikan kartu', () => {
  const { sandbox, motionCalls } = makeShell({
    throwOnSetItem: 'mode', initialClasses: ['theme-pixel']
  });
  assert.throws(() => sandbox.toggleDarkMode(), /storage penuh/);
  assert.deepEqual(motionCalls.map((c) => c[0]), ['show', 'hide']);
});

test('pre-show Pixel normal: watch mengambil alih, guard tidak menyembunyikan', () => {
  const { sandbox, motionCalls } = makeShell();
  sandbox.setTheme('theme-pixel');
  assert.deepEqual(motionCalls.map((c) => c[0]), ['show', 'watch'],
    'jalur normal: pre-show lalu watch, tanpa hide dari penjaga');
});
