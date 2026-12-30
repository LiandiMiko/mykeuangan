const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

// v3.20.30 (B1) — SESI TERIKAT PIN.
// Token sesi Supabase dienkripsi kunci turunan PIN (AES-GCM, PBKDF2
// 600.000, domain `mk-session-key:`) dan disimpan sebagai envelope
// `mk-pin-session-v1:` menggantikan plaintext di localStorage.
// Tes ini membuktikan:
//   (1) adapter storage di supabase-core.js mengenkripsi saat KEK
//       ada di memori, mengembalikan null + membuang tulisan saat
//       KEK tidak ada, dan passthrough plaintext bila PIN tidak aktif;
//   (2) REGRESI B1: hash PIN dihapus + envelope ada -> aplikasi TIDAK
//       terbuka (verifyAppPinIfEnabled false bila pemulihan password
//       dibatalkan; true + ikatan dihapus bila password benar);
//   (3) reload tab (sessionStorage 'mk_pin_unlocked' bertahan, KEK
//       tidak) tetap meminta PIN — shortcut sessionStorage tidak
//       boleh melewati gerbang;
//   (4) migrasi pengguna lama: PIN lama tetap berlaku, sesi diikat
//       saat unlock pertama setelah update (tanpa reset paksa);
//   (5) set PIN fail-closed bila bind gagal (hash tidak ditulis);
//   (6) hapus PIN mengembalikan sesi ke plaintext;
//   (7) restore sesi terikat di boot (setSession) bekerja.

const offlineJs = fs.readFileSync('web/ui-feat-offline.js', 'utf8');
const coreJs = fs.readFileSync('web/supabase-core.js', 'utf8');
const accountJs = fs.readFileSync('web/ui-feat-account.js', 'utf8');
const authJs = fs.readFileSync('web/supabase-auth.js', 'utf8');

const TOKEN_KEY = 'sb-usauytablxbiktnepwsi-auth-token';
const SESSION_JSON = JSON.stringify({
  access_token: 'at-rahasia-123',
  refresh_token: 'rt-rahasia-456',
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  token_type: 'bearer',
  user: { id: 'u1', email: 'demo@example.com' }
});

function createStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    _map: map,
    get length() { return map.size; },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

// IndexedDB palsu (disalin dari tests/pin-encryption-gating.test.js).
function createFakeIndexedDB() {
  const databases = new Map();
  const fireLater = (fn) => setTimeout(fn, 0);
  class Req {
    constructor() { this.result = undefined; this.onsuccess = null; this.onerror = null; this.onupgradeneeded = null; }
  }
  function makeStore(map, keyPath) {
    return {
      put(value) { const req = new Req(); map.set(value[keyPath], value); fireLater(() => { if (req.onsuccess) req.onsuccess({ target: req }); }); return req; },
      get(key) { const req = new Req(); req.result = map.has(key) ? map.get(key) : undefined; fireLater(() => { if (req.onsuccess) req.onsuccess({ target: req }); }); return req; },
      getAll() { const req = new Req(); req.result = [...map.values()]; fireLater(() => { if (req.onsuccess) req.onsuccess({ target: req }); }); return req; },
      delete(key) { const req = new Req(); map.delete(key); fireLater(() => { if (req.onsuccess) req.onsuccess({ target: req }); }); return req; }
    };
  }
  function makeDb(rec) {
    return {
      get objectStoreNames() { return { contains: (name) => rec.stores.has(name) }; },
      createObjectStore(name, opts) {
        if (!rec.stores.has(name)) rec.stores.set(name, new Map());
        rec.keyPaths.set(name, (opts && opts.keyPath) || 'key');
        return makeStore(rec.stores.get(name), rec.keyPaths.get(name));
      },
      transaction(storeName) {
        const tx = { objectStore: (n) => makeStore(rec.stores.get(n), rec.keyPaths.get(n)), oncomplete: null, onerror: null };
        fireLater(() => { if (tx.oncomplete) tx.oncomplete(); });
        return tx;
      },
      onversionchange: null, onclose: null, close() {}
    };
  }
  return {
    _databases: databases,
    open(name, version) {
      const req = new Req();
      fireLater(() => {
        let rec = databases.get(name);
        if (!rec) { rec = { version: 0, stores: new Map(), keyPaths: new Map() }; databases.set(name, rec); }
        req.result = makeDb(rec);
        if (version > rec.version) { if (req.onupgradeneeded) req.onupgradeneeded({ target: req }); rec.version = version; }
        if (req.onsuccess) req.onsuccess({ target: req });
      });
      return req;
    }
  };
}

// Klien Supabase palsu: sesi di memori saja (seperti GoTrue), tanpa
// menyentuh storage — storage-nya milik adapter yang diuji.
function makeFakeSb(session) {
  let current = session || null;
  const sb = {
    auth: {
      async getSession() { return { data: { session: current }, error: null }; },
      async setSession({ access_token, refresh_token }) {
        if (!access_token || !refresh_token) return { data: { session: null, user: null }, error: new Error('Token tidak lengkap') };
        current = {
          access_token, refresh_token,
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          token_type: 'bearer',
          user: { id: 'u1', email: 'demo@example.com' }
        };
        return { data: { session: current, user: current.user }, error: null };
      },
      async getUser() { return { data: { user: current ? current.user : null }, error: null }; },
      async signInWithPassword({ email, password }) {
        if (email === 'demo@example.com' && password === 'password-yang-benar') {
          current = {
            access_token: 'at-fresh', refresh_token: 'rt-fresh',
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            token_type: 'bearer',
            user: { id: 'u1', email: 'demo@example.com' }
          };
          return { data: { session: current, user: current.user }, error: null };
        }
        return { data: {}, error: new Error('Invalid login credentials') };
      },
      async signOut() { current = null; return { error: null }; },
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; }
    },
    from() { throw new Error('fake sb.from tidak dipakai di tes ini'); }
  };
  sb.__getCurrent = () => current;
  sb.__setCurrent = (s) => { current = s; };
  return sb;
}

function makeSandbox({ storage, session, fakeSb, swalQueue } = {}) {
  const sb = fakeSb || makeFakeSb(JSON.parse(SESSION_JSON));
  let capturedCreateClientOpts = null;
  const sandbox = {
    crypto: webcrypto,
    TextEncoder,
    TextDecoder,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (b) => Buffer.from(b, 'base64').toString('binary'),
    localStorage: storage || createStorage(),
    sessionStorage: session || createStorage(),
    indexedDB: createFakeIndexedDB(),
    navigator: { onLine: true },
    document: {
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      visibilityState: 'visible',
      readyState: 'complete'
    },
    addEventListener: () => {},
    setTimeout,
    clearTimeout,
    console,
    sessionUser: 'demo',
    APP_CONFIG: { SUPABASE_URL: 'https://usauytablxbiktnepwsi.supabase.co', SUPABASE_ANON_KEY: 'anon-palsu' },
    supabase: {
      createClient: (url, key, opts) => { capturedCreateClientOpts = opts || null; return sb; }
    },
    Swal: {
      _queue: swalQueue || [],
      _calls: [],
      close: () => {},
      fire: async (opts) => {
        sandbox.Swal._calls.push(opts || {});
        const next = sandbox.Swal._queue.shift();
        return next === undefined ? {} : next;
      }
    },
    getSwalClass: () => '',
    t: (k) => k,
    escapeHtmlJS: (s) => String(s ?? ''),
    toUserErrorMessage: (e) => (e && e.message) || String(e),
    showActionError: (e) => { sandbox.__lastActionError = e; },
    updateDashboardTitle: () => {},
    callServer: async () => ({})
  };
  sandbox.window = sandbox;
  sandbox.__fakeSb = sb;
  sandbox.__capturedCreateClientOpts = () => capturedCreateClientOpts;
  return sandbox;
}

function loadPinStack(sandbox) {
  vm.runInNewContext(offlineJs, sandbox);
  vm.runInNewContext(coreJs, sandbox);
  vm.runInNewContext(accountJs, sandbox);
  return sandbox;
}

const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

test('B1: adapter passthrough plaintext bila PIN tidak aktif', async () => {
  const sandbox = loadPinStack(makeSandbox());
  const storage = sandbox.__capturedCreateClientOpts().auth.storage;
  assert.ok(storage, 'createClient harus menerima auth.storage (adapter terikat PIN)');
  assert.equal(sandbox.__mkSb.getAuthStorageKey(), TOKEN_KEY);

  await storage.setItem(TOKEN_KEY, SESSION_JSON);
  assert.equal(sandbox.localStorage.getItem(TOKEN_KEY), SESSION_JSON, 'tanpa PIN, token tetap plaintext seperti dulu');
  assert.equal(await storage.getItem(TOKEN_KEY), SESSION_JSON);
  await storage.removeItem(TOKEN_KEY);
  assert.equal(sandbox.localStorage.getItem(TOKEN_KEY), null);
});

test('B1: bind menulis envelope (bukan plaintext) + adapter mendekripsi saat KEK ada', async () => {
  const sandbox = loadPinStack(makeSandbox());
  const ps = sandbox.__mkFeat.pinSession;
  assert.ok(ps, '__mkFeat.pinSession harus diekspor');

  // Sesi plaintext di storage seperti sebelum update (pengguna lama).
  sandbox.localStorage.setItem(TOKEN_KEY, SESSION_JSON);
  assert.equal(await ps.bindCurrentSessionToPin('1234'), 'bound', 'bind harus berhasil saat sesi ada di memori');

  const stored = sandbox.localStorage.getItem(TOKEN_KEY);
  assert.ok(stored.startsWith('mk-pin-session-v1:'), 'nilai token harus berupa envelope, bukan JSON sesi');
  assert.doesNotMatch(stored, /at-rahasia-123|rt-rahasia-456/, 'token plaintext tidak boleh tersisa di storage');
  assert.equal(sandbox.localStorage.getItem('mk_session_pin_bound'), '1');
  assert.equal(sandbox.__mkSb.hasPinSessionKey(), true, 'KEK sesi harus ada di memori setelah bind');

  const storage = sandbox.__capturedCreateClientOpts().auth.storage;
  assert.equal(await storage.getItem(TOKEN_KEY), SESSION_JSON, 'adapter mendekripsi envelope kembali ke JSON sesi');

  // Refresh token: tulisan baru lewat adapter tetap terenkripsi.
  const rotated = JSON.stringify({ ...JSON.parse(SESSION_JSON), access_token: 'at-rotasi-789', refresh_token: 'rt-rotasi-012' });
  await storage.setItem(TOKEN_KEY, rotated);
  const stored2 = sandbox.localStorage.getItem(TOKEN_KEY);
  assert.ok(stored2.startsWith('mk-pin-session-v1:'));
  assert.doesNotMatch(stored2, /at-rotasi-789|rt-rotasi-012/);
  assert.equal(await storage.getItem(TOKEN_KEY), rotated);
});

test('B1: adapter tanpa KEK — getItem null, setItem dibuang (token tidak bocor ke disk)', async () => {
  const sandbox = loadPinStack(makeSandbox());
  const ps = sandbox.__mkFeat.pinSession;
  await ps.bindCurrentSessionToPin('1234');
  const envelope = sandbox.localStorage.getItem(TOKEN_KEY);

  // Simulasi reload: KEK hilang dari memori, envelope tetap di disk.
  sandbox.__mkSb.clearPinSessionKey();
  assert.equal(sandbox.__mkSb.hasPinSessionKey(), false);

  const storage = sandbox.__capturedCreateClientOpts().auth.storage;
  assert.equal(await storage.getItem(TOKEN_KEY), null, 'tanpa KEK, klien mengira belum ada sesi');
  await storage.setItem(TOKEN_KEY, SESSION_JSON);
  assert.equal(sandbox.localStorage.getItem(TOKEN_KEY), envelope, 'tulisan tanpa KEK dibuang — plaintext tidak boleh mendarat di disk');
  assert.doesNotMatch(sandbox.localStorage.getItem(TOKEN_KEY), /at-rahasia-123/);
});

test('B1 REGRESI: hash PIN dihapus + envelope ada -> aplikasi TIDAK terbuka tanpa PIN/login ulang', async () => {
  // Keadaan setelah penyerang menghapus mk_app_pin_hash (dan
  // mk_pin_lock_state_v1): envelope sesi masih ada, KEK tidak ada.
  const sandbox = loadPinStack(makeSandbox());
  const ps = sandbox.__mkFeat.pinSession;
  await ps.bindCurrentSessionToPin('1234');
  sandbox.localStorage.setItem('mk_app_pin_hash', 'pbkdf2$600000$' + 'a'.repeat(64));
  // "Reload": KEK hilang; sessionStorage 'mk_pin_unlocked' bertahan.
  sandbox.__mkSb.clearPinSessionKey();
  sandbox.sessionStorage.setItem('mk_pin_unlocked', '1');
  // Serangan: hapus kedua kunci localStorage.
  sandbox.localStorage.removeItem('mk_app_pin_hash');
  sandbox.localStorage.removeItem('mk_pin_lock_state_v1');
  assert.equal(ps.hasPinBoundSession(), true, 'envelope sesi masih ada setelah penghapusan kunci');

  // 1) Pemulihan password DIBATALKAN -> tetap terkunci (false).
  sandbox.Swal._queue.push({}); // prompt password: tidak dikonfirmasi
  assert.equal(await sandbox.__mkFeat.verifyAppPinIfEnabled(), false,
    'hash hilang + sesi terikat PIN: verifyAppPinIfEnabled TIDAK BOLEH return true');
  assert.equal(ps.hasPinBoundSession(), true, 'ikatan belum boleh dihapus bila pemulihan batal');

  // 2) Pemulihan password BERHASIL -> terbuka + ikatan dihapus +
  //    pengguna diminta buat PIN baru (jalur pemulihan, bukan jalan buntu).
  sandbox.Swal._queue.push({ isConfirmed: true, value: 'password-yang-benar' }); // prompt password
  sandbox.Swal._queue.push({}); // dialog info "buat PIN baru"
  assert.equal(await sandbox.__mkFeat.verifyAppPinIfEnabled(), true,
    'password akun benar harus memulihkan akses');
  assert.equal(ps.hasPinBoundSession(), false, 'ikatan sesi lama harus dihapus setelah pemulihan password');
  assert.equal(sandbox.localStorage.getItem('mk_session_pin_bound'), null);
  assert.equal(sandbox.localStorage.getItem(TOKEN_KEY), null, 'envelope lama harus hilang');
});

test('B1: reload tab tetap meminta PIN — shortcut sessionStorage tidak melewati gerbang', async () => {
  const sandbox = loadPinStack(makeSandbox());
  // Buat PIN + ikatan lewat jalur resmi (saveInitialAppPin).
  assert.equal(await sandbox.__mkFeat.saveInitialAppPin('1234'), true);
  assert.ok(sandbox.localStorage.getItem('mk_app_pin_hash'));
  assert.equal(sandbox.__mkFeat.pinSession.hasPinBoundSession(), true);

  // Simulasi reload di tab yang sama: sessionStorage bertahan,
  // KEK + DEK hilang dari memori.
  sandbox.__mkSb.clearPinSessionKey();
  sandbox.__mkFeat.clearPinDataKey();
  sandbox.sessionStorage.setItem('mk_pin_unlocked', '1');

  const callsBefore = sandbox.Swal._calls.length;
  sandbox.Swal._queue.push({ value: '1234' }); // prompt PIN
  assert.equal(await sandbox.__mkFeat.verifyAppPinIfEnabled(), true, 'PIN benar harus membuka');
  assert.ok(sandbox.Swal._calls.length > callsBefore, 'prompt PIN HARUS tampil walau sessionStorage bilang unlocked');
  assert.equal(sandbox.__mkSb.hasPinSessionKey(), true, 'KEK sesi harus diturunkan lagi setelah PIN benar');
  assert.equal(sandbox.__mkFeat.pinSession.hasPinBoundSession(), true, 'ikatan sesi tetap ada');
});

test('B1: PIN salah tidak membuka + lockout tercatat (tidak bisa ditebak ulang tanpa batas)', async () => {
  const sandbox = loadPinStack(makeSandbox());
  assert.equal(await sandbox.__mkFeat.saveInitialAppPin('1234'), true);
  sandbox.__mkSb.clearPinSessionKey();
  sandbox.__mkFeat.clearPinDataKey();
  sandbox.sessionStorage.removeItem('mk_pin_unlocked');

  // PIN salah sekali, lalu tolak (isDenied) di prompt berikut -> logout.
  sandbox.Swal._queue.push({ value: '9999' }); // prompt PIN: salah
  sandbox.Swal._queue.push({}); // dialog error "PIN salah"
  sandbox.Swal._queue.push({ isDenied: true }); // prompt PIN kedua: keluar
  let loggedOut = false;
  sandbox.logout = () => { loggedOut = true; };
  assert.equal(await sandbox.__mkFeat.verifyAppPinIfEnabled(), false, 'PIN salah + keluar -> tetap terkunci');
  assert.equal(loggedOut, true, 'penolakan saat terkunci harus memanggil logout');
  const st = await sandbox.__mkFeat.pinLock.readPinLockState();
  assert.equal(st.attempts, 1, 'percobaan salah harus tercatat (tidak bisa ditebak ulang tanpa batas)');
  assert.equal(sandbox.__mkSb.hasPinSessionKey(), false, 'KEK tidak boleh ada setelah PIN salah');
});

test('B1: migrasi pengguna lama — PIN lama tetap berlaku, sesi diikat saat unlock pertama', async () => {
  const sandbox = loadPinStack(makeSandbox());
  assert.equal(await sandbox.__mkFeat.saveInitialAppPin('1234'), true);
  // Keadaan pra-v3.20.30: hash ada, token masih plaintext, tanpa envelope.
  sandbox.localStorage.setItem(TOKEN_KEY, SESSION_JSON);
  sandbox.localStorage.removeItem('mk_session_pin_bound');
  sandbox.__mkSb.clearPinSessionKey();
  sandbox.__mkFeat.clearPinDataKey();
  sandbox.sessionStorage.removeItem('mk_pin_unlocked');
  assert.equal(sandbox.__mkFeat.pinSession.hasPinBoundSession(), false);

  sandbox.Swal._queue.push({ value: '1234' });
  assert.equal(await sandbox.__mkFeat.verifyAppPinIfEnabled(), true, 'PIN lama harus tetap membuka (tanpa reset paksa)');
  assert.equal(sandbox.__mkFeat.pinSession.hasPinBoundSession(), true, 'sesi harus terikat setelah unlock pertama');
  assert.doesNotMatch(sandbox.localStorage.getItem(TOKEN_KEY), /at-rahasia-123/, 'plaintext harus sudah diganti envelope');
});

test('B1: set PIN fail-closed bila bind gagal — hash tidak ditulis', async () => {
  // Tanpa sesi di memori (getSession null) bind tidak mungkin.
  const noSessionSb = makeFakeSb(null);
  const sandbox = loadPinStack(makeSandbox({ fakeSb: noSessionSb }));
  assert.equal(await sandbox.__mkFeat.saveInitialAppPin('1234'), false,
    'tanpa sesi, PIN tidak boleh jadi dibuat');
  assert.equal(sandbox.localStorage.getItem('mk_app_pin_hash'), null,
    'hash TIDAK BOLEH ditulis bila sesi gagal diikat (jika tidak, celah bypass kembali)');
  assert.equal(sandbox.__mkFeat.pinSession.hasPinBoundSession(), false);
});

test('B1: hapus PIN mengembalikan sesi ke plaintext + menghapus KEK', async () => {
  const sandbox = loadPinStack(makeSandbox());
  assert.equal(await sandbox.__mkFeat.saveInitialAppPin('1234'), true);
  const ps = sandbox.__mkFeat.pinSession;
  assert.equal(await ps.unbindSessionFromPin(), undefined);
  const raw = sandbox.localStorage.getItem(TOKEN_KEY);
  assert.ok(raw && !raw.startsWith('mk-pin-session-v1:'), 'sesi kembali plaintext setelah PIN dihapus');
  assert.equal(JSON.parse(raw).access_token, 'at-rahasia-123');
  assert.equal(sandbox.localStorage.getItem('mk_session_pin_bound'), null);
  assert.equal(sandbox.__mkSb.hasPinSessionKey(), false);
});

test('B1: restore sesi terikat di boot — PIN benar lalu setSession memulihkan sesi', async () => {
  const sandbox = loadPinStack(makeSandbox());
  assert.equal(await sandbox.__mkFeat.saveInitialAppPin('1234'), true);
  const ps = sandbox.__mkFeat.pinSession;

  // Simulasi reload + boot baru: klien Supabase segar tanpa sesi.
  const freshSb = makeFakeSb(null);
  sandbox.__mkSb.sb = freshSb;
  sandbox.__fakeSb = freshSb;
  sandbox.__mkSb.clearPinSessionKey();
  sandbox.__mkFeat.clearPinDataKey();
  sandbox.sessionStorage.removeItem('mk_pin_unlocked');
  assert.equal((await freshSb.auth.getSession()).data.session, null);

  sandbox.Swal._queue.push({ value: '1234' });
  assert.equal(await sandbox.__mkFeat.verifyAppPinIfEnabled(), true);
  const restored = await ps.restorePinBoundSession();
  assert.ok(restored && restored.session, 'restore harus mengembalikan sesi');
  assert.equal(restored.session.access_token, 'at-rahasia-123');
  assert.equal((await freshSb.auth.getSession()).data.session.access_token, 'at-rahasia-123');
});

test('B1: envelope rusak -> ikatan dihapus (fail-closed), PIN benar tetap membuka sesi di memori', async () => {
  const sandbox = loadPinStack(makeSandbox());
  assert.equal(await sandbox.__mkFeat.saveInitialAppPin('1234'), true);
  const ps = sandbox.__mkFeat.pinSession;
  // Rusak ciphertext di envelope.
  const stored = sandbox.localStorage.getItem(TOKEN_KEY);
  const body = JSON.parse(Buffer.from(stored.slice('mk-pin-session-v1:'.length), 'base64').toString('binary'));
  body.ct = body.ct.slice(0, -4) + 'AAAA';
  sandbox.localStorage.setItem(TOKEN_KEY,
    'mk-pin-session-v1:' + Buffer.from(JSON.stringify(body), 'binary').toString('base64'));
  sandbox.__mkSb.clearPinSessionKey();
  sandbox.__mkFeat.clearPinDataKey();
  sandbox.sessionStorage.removeItem('mk_pin_unlocked');

  sandbox.Swal._queue.push({ value: '1234' });
  assert.equal(await sandbox.__mkFeat.verifyAppPinIfEnabled(), true,
    'PIN benar tetap membuka sesi di memori walau envelope rusak');
  assert.equal(ps.hasPinBoundSession(), false, 'ikatan rusak harus dihapus (reload berikut butuh login password)');
});

test('B1: kunci pengaman statis — baris bypass lama hilang, jalur baru ada', () => {
  assert.doesNotMatch(accountJs, /if \(!savedHash \|\| sessionStorage\.getItem\('mk_pin_unlocked'\)/,
    'baris bypass lama (return true bila hash kosong) harus sudah dihapus');
  assert.match(accountJs, /hasPinBoundSession\(\)/, 'gerbang baru harus memeriksa ikatan sesi');
  assert.match(accountJs, /restorePinBoundSession/, 'pemulihan sesi terikat harus ada');
  assert.match(accountJs, /mk-pin-session-v1:/, 'format envelope sesi harus ada');
  assert.match(coreJs, /const authOptions = \{ storage: pinAwareStorage \}/, 'klien Supabase harus memakai adapter terikat PIN');
  assert.match(coreJs, /PIN_SESSION_ENVELOPE_PREFIX/, 'adapter harus mengenal envelope sesi');
  assert.match(authJs, /restorePinBoundSession/, 'bootAuth harus mendahulukan prompt PIN untuk sesi terikat');
  assert.match(authJs, /hasPinBoundSession/, 'bootAuth harus memeriksa ikatan sesi');
  // KEK sesi memakai domain berbeda dari KEK data (tidak boleh sama).
  const offline = fs.readFileSync('web/ui-feat-offline.js', 'utf8');
  assert.match(offline, /mk-session-key:/, 'KEK sesi harus berdomain sendiri');
  assert.match(offline, /mk-data-key:/, 'KEK data harus tetap berdomain sendiri');
  assert.match(offline, /derivePinSessionKek/, 'turunan KEK sesi harus ada di pinCrypto');
});

test('Konoha Wave 1 P0: bootAuth pada defer interactive menunggu DOMContentLoaded lalu memulihkan sesi via __mkFeat.pinSession', async () => {
  // Langkah 1: simpan PIN awal & envelope sesi di localStorage seperti sesi login sebelumnya.
  const setupBox = loadPinStack(makeSandbox());
  assert.equal(await setupBox.__mkFeat.saveInitialAppPin('4829'), true);
  assert.equal(setupBox.__mkFeat.hasPinBoundSession, undefined, 'pinSession berada di __mkFeat.pinSession, bukan root __mkFeat');

  // Langkah 2: simulasi reload penuh dengan storage yang sama, Supabase client segar (sesi memori null),
  // dan document.readyState === 'interactive' saat supabase-api.js memanggil bootAuth() sebelum ui-feat-account.js dimuat.
  const listeners = {};
  const freshSb = makeFakeSb(null);
  freshSb.from = () => ({
    select: () => ({
      eq: () => ({ maybeSingle: async () => ({ data: { display_name: 'Demo', role: 'user', status: 'active' }, error: null }) })
    })
  });
  const sandbox = makeSandbox({ storage: setupBox.localStorage, fakeSb: freshSb });
  sandbox.document.readyState = 'interactive';
  sandbox.document.addEventListener = (evt, fn) => {
    (listeners[evt] = listeners[evt] || []).push(fn);
  };
  sandbox.history = { replaceState: () => {} };
  sandbox.location = { pathname: '/', search: '', hash: '', reload: () => {} };
  sandbox.navigator = { onLine: true };
  sandbox.setInterval = () => 0;
  sandbox.clearInterval = () => {};
  sandbox.isAuthEn = () => false;

  vm.runInNewContext(offlineJs, sandbox);
  vm.runInNewContext(coreJs, sandbox);
  let readyCalls = 0;
  sandbox.__mkSb.resolveReady = () => { readyCalls += 1; };
  sandbox.__mkSb.fail = (e) => { if (e) throw e; };
  vm.runInNewContext(authJs, sandbox);

  const beforeCount = (listeners.DOMContentLoaded || []).length;
  sandbox.__mkSb.bootAuth();
  assert.equal((listeners.DOMContentLoaded || []).length, beforeCount + 1, 'bootAuth pada interactive sebelum pinSession ada harus menunggu DOMContentLoaded');

  // Script defer berikutnya selesai memuat __mkFeat.pinSession lalu DOMContentLoaded terpicu.
  vm.runInNewContext(accountJs, sandbox);
  sandbox.Swal._queue.push({ value: '4829' });
  for (const fn of listeners.DOMContentLoaded) await fn();
  for (let i = 0; i < 100 && readyCalls === 0; i += 1) await tick(25);

  const cur = await freshSb.auth.getSession();
  assert.ok(cur.data.session && cur.data.session.access_token === 'at-rahasia-123',
    'sesi terikat PIN harus dipulihkan via __mkFeat.pinSession saat bootAuth');
  assert.equal(readyCalls, 1, 'resolveReady harus dipanggil setelah restorePinBoundSession berhasil');
});

test('PIN unlock single-flight: dua verify bersamaan (shell + bootAuth) berbagi satu prompt', async () => {
  // Regresi blank setelah PIN (7 Des 2026): saat boot, ui-shell
  // loadInitialAppData dan supabase-auth bootAuth sama-sama memanggil
  // verifyAppPinIfEnabled. Dulu panggilan kedua bisa return true
  // sebelum PIN dimasukkan (pinPromptShown) atau membuka prompt kedua
  // yang menggantikan prompt pertama (ter-dismiss -> dihitung PIN
  // salah, satu pemanggil menggantung). Kini keduanya berbagi satu
  // prompt dan satu hasil.
  const sandbox = loadPinStack(makeSandbox());
  assert.equal(await sandbox.__mkFeat.saveInitialAppPin('1234'), true);
  sandbox.__mkSb.clearPinSessionKey();
  sandbox.__mkFeat.clearPinDataKey();
  sandbox.sessionStorage.removeItem('mk_pin_unlocked');

  // Swal terkendali: dialog tidak resolve sampai tes memasukkan PIN.
  // fire() kedua saat dialog terbuka menggantikan dialog lama
  // (perilaku SweetAlert2) — tes ini membuktikan itu tidak terjadi.
  let openDialog = null;
  const prompts = [];
  sandbox.Swal.fire = (opts) => {
    prompts.push(opts || {});
    if (openDialog) { const d = openDialog; openDialog = null; d.resolve({ isDismissed: true, dismiss: 'replaced' }); }
    return new Promise((resolve) => { openDialog = { opts: opts || {}, resolve }; });
  };
  sandbox.Swal.close = () => {
    if (openDialog) { const d = openDialog; openDialog = null; d.resolve({ isDismissed: true, dismiss: 'close' }); }
  };

  const shellVerify = sandbox.__mkFeat.verifyAppPinIfEnabled();
  const authVerify = sandbox.__mkFeat.verifyAppPinIfEnabled();
  await tick(150);

  const pinPrompts = prompts.filter((p) => p.input === 'password');
  assert.equal(pinPrompts.length, 1, 'hanya boleh ada SATU prompt PIN untuk pemanggil bersamaan');
  assert.ok(openDialog, 'prompt PIN harus masih terbuka menunggu pengguna');
  assert.equal(sandbox.sessionStorage.getItem('mk_pin_unlocked'), null,
    'belum boleh unlocked sebelum PIN dimasukkan');
  const early = await Promise.race([
    Promise.all([shellVerify, authVerify]).then(() => 'resolved'),
    tick(50).then(() => 'pending')
  ]);
  assert.equal(early, 'pending', 'tidak ada pemanggil yang boleh resolve sebelum PIN benar');

  // Pengguna memasukkan PIN benar sekali.
  const d = openDialog; openDialog = null;
  d.resolve({ isConfirmed: true, value: '1234' });
  assert.deepEqual(await Promise.all([shellVerify, authVerify]), [true, true],
    'kedua pemanggil harus resolve true setelah satu kali PIN benar');
  assert.equal(sandbox.sessionStorage.getItem('mk_pin_unlocked'), '1');
  const st = await sandbox.__mkFeat.pinLock.readPinLockState();
  assert.equal(st.attempts, 0, 'tidak boleh ada kegagalan PIN palsu dari prompt yang tergantikan');
  assert.equal(st.failuresTotal, 0);
  assert.equal(prompts.filter((p) => p.title === 'pin.wrong').length, 0,
    'dialog PIN salah tidak boleh muncul');
});

test('v3.30 review F7: toast "tersimpan" yang menggantikan prompt PIN tidak dihitung PIN salah', async () => {
  // Simpan arisan/dompet kredit selesai SESUDAH app terkunci karena idle:
  // Swal.fire(toast sukses) menggantikan prompt PIN (SweetAlert2 hanya
  // satu popup). Prompt lama resolve isDismissed — dulu dihitung PIN
  // salah (recordFailedPinAttempt). Kini prompt PIN tampil lagi.
  const sandbox = loadPinStack(makeSandbox());
  assert.equal(await sandbox.__mkFeat.saveInitialAppPin('1234'), true);
  sandbox.__mkSb.clearPinSessionKey();
  sandbox.__mkFeat.clearPinDataKey();
  sandbox.sessionStorage.removeItem('mk_pin_unlocked');

  let openDialog = null;
  const prompts = [];
  sandbox.Swal.fire = (opts) => {
    prompts.push(opts || {});
    if (openDialog) { const d = openDialog; openDialog = null; d.resolve({ isDismissed: true, dismiss: undefined }); }
    return new Promise((resolve) => { openDialog = { opts: opts || {}, resolve }; });
  };
  const verify = sandbox.__mkFeat.verifyAppPinIfEnabled();
  await tick(100);
  assert.equal(prompts.filter((p) => p.input === 'password').length, 1);

  // Modul lain menampilkan toast sukses -> prompt PIN tergantikan.
  sandbox.Swal.fire({ icon: 'success', title: 'arisan.saved', timer: 1100, showConfirmButton: false });
  await tick(100);
  // Toast itu digantikan lagi oleh prompt PIN baru (bukan dialog "PIN salah").
  const pinPrompts = prompts.filter((p) => p.input === 'password');
  assert.equal(pinPrompts.length, 2, 'prompt PIN ditampilkan lagi');
  assert.equal(prompts.filter((p) => p.title === 'pin.wrong').length, 0, 'tidak ada dialog PIN salah');
  let st = await sandbox.__mkFeat.pinLock.readPinLockState();
  assert.equal(st.attempts, 0, 'popup tergantikan bukan percobaan salah');
  assert.equal(st.failuresTotal, 0);

  const d = openDialog; openDialog = null;
  d.resolve({ isConfirmed: true, value: '1234' });
  assert.equal(await verify, true);
  st = await sandbox.__mkFeat.pinLock.readPinLockState();
  assert.equal(st.attempts, 0);

  // Keluar yang sah (tombol "Keluar" = isDenied) tetap logout.
  sandbox.__mkSb.clearPinSessionKey();
  sandbox.__mkFeat.clearPinDataKey();
  sandbox.sessionStorage.removeItem('mk_pin_unlocked');
  let loggedOut = false;
  sandbox.logout = () => { loggedOut = true; };
  const verify2 = sandbox.__mkFeat.verifyAppPinIfEnabled();
  await tick(100);
  const d2 = openDialog; openDialog = null;
  d2.resolve({ isDenied: true });
  assert.equal(await verify2, false);
  assert.equal(loggedOut, true);
  // PIN salah sungguhan tetap tercatat.
  const account = fs.readFileSync('web/ui-feat-account.js', 'utf8');
  assert.match(account, /if \(res\.isDenied\) \{ if \(typeof root\.logout === 'function'\) root\.logout\(\); return false; \}\n[\s\S]{0,600}if \(res\.isDismissed\) continue;\n        const pin = String\(res\.value \|\| ''\)\.trim\(\);/);
});
