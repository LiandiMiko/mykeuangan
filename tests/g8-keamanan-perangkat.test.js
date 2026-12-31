const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto, createHmac, randomBytes } = require('node:crypto');
const { pathToFileURL } = require('node:url');

// Gelombang 8 paket B (perangkat dan sesi):
//   1. PIN baru wajib 6 digit; PIN lama 4-5 digit tetap membuka lalu
//      diminta ganti. Di Android, PIN dicampur HMAC dari kunci Keystore
//      yang tidak bisa diekspor sebelum PBKDF2 (hash verifikasi, KEK DEK,
//      KEK sesi), dengan migrasi transparan dan jalur pemulihan bila
//      kuncinya hilang.
//   2. Patch Android menolak cadangan cloud dan transfer antar-HP.
//   3. Keluar dari semua perangkat + daftar periksa HP hilang.

const policyJs = fs.readFileSync('web/password-policy.js', 'utf8');
const offlineJs = fs.readFileSync('web/ui-feat-offline.js', 'utf8');
const coreJs = fs.readFileSync('web/supabase-core.js', 'utf8');
const accountJs = fs.readFileSync('web/ui-feat-account.js', 'utf8');
const bridgeJs = fs.readFileSync('web/native-bridge.js', 'utf8');
const authJs = fs.readFileSync('web/supabase-auth.js', 'utf8');

const TOKEN_KEY = 'sb-usauytablxbiktnepwsi-auth-token';
const PIN6 = '482917';
const PIN4 = '4829';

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

function cloneStorage(storage) {
  return createStorage(Object.fromEntries(storage._map));
}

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
      transaction() {
        const tx = { objectStore: (n) => makeStore(rec.stores.get(n), rec.keyPaths.get(n)), oncomplete: null, onerror: null };
        fireLater(() => { if (tx.oncomplete) tx.oncomplete(); });
        return tx;
      },
      onversionchange: null, onclose: null, close() {}
    };
  }
  return {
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

function makeFakeSb() {
  let current = {
    access_token: 'at-rahasia-123',
    refresh_token: 'rt-rahasia-456',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    token_type: 'bearer',
    user: { id: 'u1', email: 'demo@example.com' }
  };
  return {
    auth: {
      async getSession() { return { data: { session: current }, error: null }; },
      async setSession({ access_token, refresh_token }) {
        current = { ...current, access_token, refresh_token };
        return { data: { session: current, user: current.user }, error: null };
      },
      async getUser() { return { data: { user: current ? current.user : null }, error: null }; },
      async signInWithPassword({ email, password }) {
        if (email === 'demo@example.com' && password === 'password-yang-benar') return { data: { session: current, user: current.user }, error: null };
        return { data: {}, error: new Error('Invalid login credentials') };
      },
      async signOut() { current = null; return { error: null }; },
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; }
    },
    from() { throw new Error('tidak dipakai'); }
  };
}

// Kunci Keystore palsu: HMAC-SHA256 dengan rahasia yang hanya ada di
// "HP" ini. key = null berarti alias belum/tidak ada.
function makeKeystore(keyBytes) {
  const state = { key: keyBytes === undefined ? null : keyBytes, calls: [], failNext: 0, failAt: 0 };
  return {
    state,
    install(sandbox) {
      sandbox.isPinKeystoreAvailable = () => true;
      sandbox.hasPinKeystoreKey = async () => Boolean(state.key);
      sandbox.pinKeystoreHmac = async (data, opts) => {
        state.calls.push({ data, create: Boolean(opts && opts.create) });
        const failThis = state.failAt > 0 && state.calls.length === state.failAt;
        if (state.failNext > 0 || failThis) {
          if (!failThis) state.failNext -= 1;
          const err = new Error('Keystore sibuk');
          err.code = 'pepper_failed';
          throw err;
        }
        if (!state.key) {
          if (!(opts && opts.create)) {
            const err = new Error('PIN key missing');
            err.code = 'key_missing';
            throw err;
          }
          state.key = randomBytes(32);
        }
        return createHmac('sha256', state.key).update(String(data)).digest('hex');
      };
    }
  };
}

function makeSandbox({ storage, keystore, withPolicy = true, swalQueue } = {}) {
  const sb = makeFakeSb();
  let createOpts = null;
  const sandbox = {
    crypto: webcrypto,
    TextEncoder,
    TextDecoder,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (b) => Buffer.from(b, 'base64').toString('binary'),
    localStorage: storage || createStorage(),
    sessionStorage: createStorage(),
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
    supabase: { createClient: (url, key, opts) => { createOpts = opts; return sb; } },
    Swal: {
      _queue: swalQueue || [],
      _calls: [],
      close: () => {},
      showValidationMessage: () => {},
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
  sandbox.__authStorage = () => createOpts.auth.storage;
  if (keystore) keystore.install(sandbox);
  if (withPolicy) vm.runInNewContext(policyJs, sandbox);
  vm.runInNewContext(offlineJs, sandbox);
  vm.runInNewContext(coreJs, sandbox);
  vm.runInNewContext(accountJs, sandbox);
  return sandbox;
}

async function exportDekHex(sandbox) {
  const dek = sandbox.__mkFeat.getPinDataKey();
  assert.ok(dek, 'DEK harus ada di memori');
  return Buffer.from(await webcrypto.subtle.exportKey('raw', dek)).toString('hex');
}

function readEnvelope(storage) {
  const raw = storage.getItem(TOKEN_KEY);
  assert.ok(raw && raw.startsWith('mk-pin-session-v1:'), 'sesi harus berupa envelope');
  return JSON.parse(Buffer.from(raw.slice('mk-pin-session-v1:'.length), 'base64').toString('binary'));
}

async function waitFor(pred, ms = 20000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (await pred()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

// ---------- 1a. kebijakan PIN ----------

test('G8: PIN baru wajib 6 digit, PIN 4/5 digit ditolak dengan pesan jujur', () => {
  const sandbox = { window: undefined };
  sandbox.window = sandbox;
  vm.runInNewContext(policyJs, sandbox);
  const policy = sandbox.__mkPasswordPolicy;
  for (const pin of ['4829', '48291', '4829170']) {
    const res = policy.validatePin(pin);
    assert.equal(res.ok, false, `${pin} harus ditolak`);
    assert.equal(res.errors[0].code, 'pin_format');
  }
  assert.equal(policy.validatePin(PIN6).ok, true);
  assert.equal(policy.firstPinError('4829'), 'PIN harus 6 angka.');
  assert.equal(policy.firstPinError('4829', { lang: 'en' }), 'PIN must be 6 digits.');
});

test('G8: saveInitialAppPin menolak PIN 4 digit baru saat kebijakan dimuat', async () => {
  const sandbox = makeSandbox({ keystore: makeKeystore() });
  assert.equal(await sandbox.__mkFeat.saveInitialAppPin(PIN4), false);
  assert.equal(sandbox.localStorage.getItem('mk_app_pin_hash'), null, 'hash tidak boleh tertulis');
  assert.equal(sandbox.__mkFeat.wave3Auth.isShortLegacyPin('4829'), true);
  assert.equal(sandbox.__mkFeat.wave3Auth.isShortLegacyPin('48291'), true);
  assert.equal(sandbox.__mkFeat.wave3Auth.isShortLegacyPin(PIN6), false);
});

// ---------- 1b. turunan kunci ----------

test('G8: Android — hash, wrap DEK, dan envelope sesi memakai HMAC Keystore', async () => {
  const ks = makeKeystore();
  const sandbox = makeSandbox({ keystore: ks });
  assert.equal(await sandbox.__mkFeat.saveInitialAppPin(PIN6), true);

  const hash = sandbox.localStorage.getItem('mk_app_pin_hash');
  assert.match(hash, /^pbkdf2\$600000\$ks1\$[0-9a-f]{64}$/, 'hash bertanda ks1');
  const wrap = JSON.parse(sandbox.localStorage.getItem('mk_pin_data_key_wrap'));
  assert.equal(wrap.pepper, 'ks-hmac-v1', 'wrap DEK bertanda pepper');
  assert.equal(readEnvelope(sandbox.localStorage).pepper, 'ks-hmac-v1', 'envelope sesi bertanda pepper');

  assert.ok(ks.state.calls.length >= 3, 'Keystore dipanggil untuk hash, DEK, dan sesi');
  assert.ok(ks.state.calls.every((c) => c.data === 'mk-pin-pepper-v1:' + PIN6), 'input HMAC ber-domain');
  assert.ok(ks.state.calls.some((c) => c.create === true), 'pembuatan PIN boleh membuat kunci');

  const w3 = sandbox.__mkFeat.wave3Auth;
  assert.equal(await w3.verifyPinMatches(PIN6, hash), true);
  assert.equal(await w3.verifyPinMatches('135790', hash), false);
  assert.deepEqual(JSON.parse(JSON.stringify(w3.parsePinHash(hash))), {
    iterations: 600000, pepper: 'ks-hmac-v1', hex: hash.split('$')[3]
  });
  assert.equal(w3.parsePinHashIterations(hash), 600000);
  assert.equal(w3.isHwBoundPinHash(hash), true);

  // Penyerang dengan salinan localStorage menghitung PBKDF2 dari PIN polos:
  // hasilnya TIDAK cocok dengan hash tersimpan.
  const salt = sandbox.localStorage.getItem('mk_app_pin_salt');
  const plainGuess = await w3.derivePinHashHex(PIN6, salt, 600000);
  assert.notEqual(plainGuess, hash.split('$')[3], 'tebakan offline tanpa Keystore harus gagal');
});

test('G8: salinan data ke HP lain (kunci Keystore berbeda) tidak bisa membuka PIN', async () => {
  const deviceA = makeSandbox({ keystore: makeKeystore() });
  assert.equal(await deviceA.__mkFeat.saveInitialAppPin(PIN6), true);
  const stolen = cloneStorage(deviceA.localStorage);

  const deviceB = makeSandbox({ storage: stolen, keystore: makeKeystore(randomBytes(32)) });
  const hash = stolen.getItem('mk_app_pin_hash');
  assert.equal(await deviceB.__mkFeat.wave3Auth.verifyPinMatches(PIN6, hash), false, 'PIN benar pun gagal di HP lain');
  assert.equal(await deviceB.__mkFeat.pinDataKey.unwrapPinDataKey(PIN6), false, 'DEK tidak terbuka di HP lain');
});

test('G8: web tanpa Keystore — format lama dipertahankan (fallback jujur)', async () => {
  const sandbox = makeSandbox();
  assert.equal(await sandbox.__mkFeat.saveInitialAppPin(PIN6), true);
  assert.match(sandbox.localStorage.getItem('mk_app_pin_hash'), /^pbkdf2\$600000\$[0-9a-f]{64}$/);
  assert.equal(JSON.parse(sandbox.localStorage.getItem('mk_pin_data_key_wrap')).pepper, undefined);
  assert.equal(readEnvelope(sandbox.localStorage).pepper, undefined);
  assert.equal(await sandbox.__mkFeat.wave3Auth.verifyPinMatches(PIN6, sandbox.localStorage.getItem('mk_app_pin_hash')), true);
});

test('G8: Keystore gagal saat membuat PIN -> jatuh ke PIN polos, PIN tetap bisa dibuat', async () => {
  const ks = makeKeystore();
  ks.state.failNext = 99;
  const sandbox = makeSandbox({ keystore: ks });
  assert.equal(await sandbox.__mkFeat.saveInitialAppPin(PIN6), true);
  assert.match(sandbox.localStorage.getItem('mk_app_pin_hash'), /^pbkdf2\$600000\$[0-9a-f]{64}$/);
});

test('G8: rahasia biolock (bukan angka) tidak dicampur Keystore dan tidak dimigrasi berulang', async () => {
  const ks = makeKeystore();
  const sandbox = makeSandbox({ keystore: ks });
  const secret = 'Zk3_abcdefghijklmnopqrstuvwxyz0123456789ABC';
  const w3 = sandbox.__mkFeat.wave3Auth;
  const hash = await w3.hashPin(secret);
  assert.match(hash, /^pbkdf2\$600000\$[0-9a-f]{64}$/);
  sandbox.localStorage.setItem('mk_app_pin_hash', hash);
  assert.equal(await w3.verifyPinMatches(secret, hash), true);
  assert.equal(sandbox.localStorage.getItem('mk_app_pin_hash'), hash, 'hash tidak ditulis ulang');
  assert.equal(ks.state.calls.length, 0, 'Keystore tidak dipanggil untuk rahasia biolock');
});

// ---------- 1c. migrasi format ----------

test('G8: migrasi transparan — pengguna lama tanpa rahasia perangkat terbuka lalu dimigrasi, DEK sama', async () => {
  const web = makeSandbox();
  assert.equal(await web.__mkFeat.saveInitialAppPin(PIN6), true);
  const dekBefore = await exportDekHex(web);
  const storage = cloneStorage(web.localStorage);

  const ks = makeKeystore();
  const android = makeSandbox({ storage, keystore: ks, swalQueue: [{ value: PIN6 }] });
  assert.equal(await android.__mkFeat.verifyAppPinIfEnabled(), true, 'PIN lama tetap membuka');
  assert.match(storage.getItem('mk_app_pin_hash'), /^pbkdf2\$600000\$ks1\$/, 'hash dimigrasi');
  assert.equal(JSON.parse(storage.getItem('mk_pin_data_key_wrap')).pepper, 'ks-hmac-v1', 'wrap dimigrasi');
  assert.equal(readEnvelope(storage).pepper, 'ks-hmac-v1', 'envelope sesi dimigrasi');
  assert.equal(await exportDekHex(android), dekBefore, 'DEK tidak berganti');
  const lock = await android.__mkFeat.pinLock.readPinLockState();
  assert.equal(lock.attempts, 0);

  // Adapter storage tetap bisa membaca sesi dengan KEK baru di memori.
  const plain = await android.__authStorage().getItem(TOKEN_KEY);
  assert.match(plain, /at-rahasia-123/);

  // Reload: hanya artefak bertanda yang tersisa, PIN sama tetap membuka.
  const reload = makeSandbox({ storage, keystore: ks, swalQueue: [{ value: PIN6 }] });
  assert.equal(await reload.__mkFeat.verifyAppPinIfEnabled(), true);
  assert.equal(await exportDekHex(reload), dekBefore);
  const restored = await reload.__mkFeat.pinSession.restorePinBoundSession();
  assert.ok(restored && restored.session, 'sesi terikat pulih sesudah migrasi');
});

test('G8: artefak campuran (crash di tengah migrasi) tetap terbuka', async () => {
  const ks = makeKeystore();
  const web = makeSandbox();
  assert.equal(await web.__mkFeat.saveInitialAppPin(PIN6), true);
  const storage = cloneStorage(web.localStorage);
  // Hanya hash yang sempat dimigrasi; wrap + envelope masih format lama.
  const half = makeSandbox({ storage, keystore: ks });
  storage.setItem('mk_app_pin_hash', await half.__mkFeat.wave3Auth.hashPin(PIN6));
  assert.match(storage.getItem('mk_app_pin_hash'), /\$ks1\$/);
  assert.equal(JSON.parse(storage.getItem('mk_pin_data_key_wrap')).pepper, undefined);

  const next = makeSandbox({ storage, keystore: ks, swalQueue: [{ value: PIN6 }] });
  assert.equal(await next.__mkFeat.verifyAppPinIfEnabled(), true);
  assert.equal(JSON.parse(storage.getItem('mk_pin_data_key_wrap')).pepper, 'ks-hmac-v1');
  assert.equal(readEnvelope(storage).pepper, 'ks-hmac-v1');
});

test('G8: PIN lama 4 digit tetap membuka, lalu diminta ganti ke 6 digit', async () => {
  // Data dibuat sebelum aturan 6 digit (kebijakan lama = fallback 4-6).
  const old = makeSandbox({ withPolicy: false });
  assert.equal(await old.__mkFeat.saveInitialAppPin(PIN4), true);
  const storage = cloneStorage(old.localStorage);
  const dekBefore = await exportDekHex(old);

  const ks = makeKeystore();
  const sandbox = makeSandbox({ storage, keystore: ks, swalQueue: [{ value: PIN4 }] });
  assert.equal(await sandbox.__mkFeat.verifyAppPinIfEnabled(), true, 'PIN 4 digit lama tetap membuka');
  // Prompt ganti PIN muncul otomatis sesudah unlock; isi PIN 6 digit.
  sandbox.Swal._queue.push({ isConfirmed: true, value: PIN6 });
  const changed = await waitFor(async () => sandbox.Swal._calls.some((c) => c.title === 'security.pin_upgrade_title')
    && await sandbox.__mkFeat.wave3Auth.verifyPinMatches(PIN6, storage.getItem('mk_app_pin_hash')));
  assert.equal(changed, true, 'PIN berganti ke 6 digit lewat prompt');
  const prompt = sandbox.Swal._calls.find((c) => c.title === 'security.pin_upgrade_title');
  assert.equal(prompt.preConfirm('4829'), false, 'prompt menolak PIN 4 digit baru');
  assert.equal(await sandbox.__mkFeat.wave3Auth.verifyPinMatches(PIN4, storage.getItem('mk_app_pin_hash')), false);
  assert.match(storage.getItem('mk_app_pin_hash'), /\$ks1\$/);

  const reload = makeSandbox({ storage, keystore: ks, swalQueue: [{ value: PIN6 }] });
  assert.equal(await reload.__mkFeat.verifyAppPinIfEnabled(), true);
  assert.equal(await exportDekHex(reload), dekBefore, 'ganti PIN tidak mengganti DEK');
});

// ---------- 1d. kunci Keystore hilang / error sesaat ----------

test('G8: kunci Keystore hilang -> langsung verifikasi password, tidak dihitung PIN salah', async () => {
  const deviceA = makeSandbox({ keystore: makeKeystore() });
  assert.equal(await deviceA.__mkFeat.saveInitialAppPin(PIN6), true);
  const storage = cloneStorage(deviceA.localStorage);

  const sandbox = makeSandbox({
    storage,
    keystore: makeKeystore(null),
    swalQueue: [{ isConfirmed: true, value: 'password-yang-benar' }]
  });
  assert.equal(await sandbox.__mkFeat.verifyAppPinIfEnabled(), true);
  const titles = sandbox.Swal._calls.map((c) => c.title);
  assert.ok(!titles.includes('pin.enter_app'), 'PIN tidak ditanya bila kuncinya pasti hilang');
  assert.ok(titles.includes('security.pin_device_key_lost_title'), 'pengguna diberi tahu PIN perlu dibuat ulang');
  assert.equal(storage.getItem('mk_app_pin_hash'), null, 'PIN aktif dihapus supaya bisa dibuat ulang');
  const archived = [...storage._map.keys()].filter((k) => k.startsWith('mk_offline_pin_retired_v2:'));
  assert.equal(archived.length, 1, 'wrap lama diarsipkan sebagai bahan pemulihan');
  assert.equal((await sandbox.__mkFeat.pinLock.readPinLockState()).attempts, 0);
});

test('G8: kunci terdeteksi ada tetapi HMAC melapor key_missing -> pemulihan, bukan PIN salah', async () => {
  const deviceA = makeSandbox({ keystore: makeKeystore() });
  assert.equal(await deviceA.__mkFeat.saveInitialAppPin(PIN6), true);
  const storage = cloneStorage(deviceA.localStorage);
  const ks = makeKeystore(null);
  const sandbox = makeSandbox({
    storage,
    keystore: ks,
    swalQueue: [{ value: PIN6 }, { isConfirmed: true, value: 'password-yang-benar' }]
  });
  sandbox.hasPinKeystoreKey = async () => true;
  assert.equal(await sandbox.__mkFeat.verifyAppPinIfEnabled(), true);
  assert.equal((await sandbox.__mkFeat.pinLock.readPinLockState()).attempts, 0);
  assert.equal(storage.getItem('mk_app_pin_hash'), null);
});

test('G8: Keystore error sesaat tidak dihitung PIN salah dan tidak menghapus apa pun', async () => {
  const ks = makeKeystore();
  const deviceA = makeSandbox({ keystore: ks });
  assert.equal(await deviceA.__mkFeat.saveInitialAppPin(PIN6), true);
  const storage = cloneStorage(deviceA.localStorage);
  const hashBefore = storage.getItem('mk_app_pin_hash');

  ks.state.failNext = 1;
  const sandbox = makeSandbox({ storage, keystore: ks, swalQueue: [{ value: PIN6 }, {}, { value: PIN6 }] });
  assert.equal(await sandbox.__mkFeat.verifyAppPinIfEnabled(), true);
  const texts = sandbox.Swal._calls.map((c) => c.text);
  assert.ok(texts.includes('security.pin_device_key_error'));
  assert.equal((await sandbox.__mkFeat.pinLock.readPinLockState()).attempts, 0);
  assert.equal(storage.getItem('mk_app_pin_hash'), hashBefore);
});

test('G8: Keystore error sesaat saat membuka wrap DEK (hash sudah cocok) -> coba lagi, bukan layar pemulihan', async () => {
  const ks = makeKeystore();
  const deviceA = makeSandbox({ keystore: ks });
  assert.equal(await deviceA.__mkFeat.saveInitialAppPin(PIN6), true);
  const storage = cloneStorage(deviceA.localStorage);
  const wrapBefore = storage.getItem('mk_pin_data_key_wrap');
  const dekBefore = await exportDekHex(deviceA);

  // Panggilan HMAC ke-1 = cek hash (lolos), ke-2 = buka wrap DEK (gagal sesaat).
  ks.state.calls.length = 0;
  ks.state.failAt = 2;
  const sandbox = makeSandbox({ storage, keystore: ks, swalQueue: [{ value: PIN6 }, {}, { value: PIN6 }] });
  assert.equal(await sandbox.__mkFeat.verifyAppPinIfEnabled(), true, 'percobaan berikutnya membuka');
  const titles = sandbox.Swal._calls.map((c) => c.title);
  assert.ok(!titles.includes('Pemulihan PIN diperlukan'), 'error sesaat tidak menahan di layar pemulihan');
  assert.ok(sandbox.Swal._calls.some((c) => c.text === 'security.pin_device_key_error'));
  assert.equal((await sandbox.__mkFeat.pinLock.readPinLockState()).attempts, 0);
  assert.equal(storage.getItem('mk_pin_data_key_wrap'), wrapBefore, 'wrap DEK tidak disentuh');
  assert.equal(await exportDekHex(sandbox), dekBefore);
});

// ---------- bridge native ----------

test('G8: native-bridge meneruskan create, memetakan key_missing, menolak keluaran bukan hex', async () => {
  const calls = [];
  let mode = 'ok';
  const plugin = {
    async hasPinKey() { return { exists: mode !== 'missing' }; },
    async pinKeyHmac(args) {
      calls.push(args);
      if (mode === 'missing') { const e = new Error('PIN key missing'); e.code = 'key_missing'; throw e; }
      if (mode === 'junk') return { hmac: 'bukan-hex' };
      return { hmac: 'AB'.repeat(32) };
    }
  };
  let native = false;
  const sandbox = {
    console, setTimeout, clearTimeout,
    localStorage: createStorage(),
    Capacitor: { isNativePlatform: () => native, getPlatform: () => 'android', Plugins: { NativeBiometric: plugin } }
  };
  sandbox.window = sandbox;
  vm.runInNewContext(bridgeJs, sandbox);
  assert.equal(sandbox.isPinKeystoreAvailable(), false, 'web/PWA tidak punya Keystore');
  native = true;
  assert.equal(sandbox.isPinKeystoreAvailable(), true);
  assert.equal(await sandbox.pinKeystoreHmac('mk-pin-pepper-v1:482917', { create: true }), 'ab'.repeat(32));
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), { data: 'mk-pin-pepper-v1:482917', create: true });
  assert.equal(await sandbox.hasPinKeystoreKey(), true);
  mode = 'missing';
  await assert.rejects(sandbox.pinKeystoreHmac('x'), (err) => err.code === 'key_missing');
  assert.equal(calls[1].create, false, 'bawaan create=false');
  assert.equal(await sandbox.hasPinKeystoreKey(), false);
  mode = 'junk';
  await assert.rejects(sandbox.pinKeystoreHmac('x'), (err) => err.code === 'pepper_invalid');
});

// ---------- 2. patch Android ----------

test('G8: plugin Java punya HMAC Keystore tanpa syarat biometrik dan tanpa membuat kunci saat verifikasi', async () => {
  const mod = await import(pathToFileURL(path.resolve('scripts/patch-android-project.mjs')).href);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g8-java-'));
  try {
    const java = fs.readFileSync(mod.writeNativeBiometricPlugin(dir), 'utf8');
    assert.match(java, /import javax\.crypto\.Mac;/);
    assert.match(java, /PIN_PEPPER_KEY_ALIAS = "mk_pin_pepper_key_v1"/);
    assert.match(java, /KeyProperties\.KEY_ALGORITHM_HMAC_SHA256, "AndroidKeyStore"/);
    assert.match(java, /KeyProperties\.PURPOSE_SIGN/);
    assert.match(java, /public void pinKeyHmac\(PluginCall call\)/);
    assert.match(java, /public void hasPinKey\(PluginCall call\)/);
    assert.match(java, /"key_missing"/);
    const pepperBlock = java.slice(java.indexOf('getPinPepperKey(boolean create)'), java.indexOf('public void hasPinKey'));
    assert.match(pepperBlock, /if \(!create\) return null;/, 'verifikasi tidak pernah membuat kunci baru');
    assert.doesNotMatch(pepperBlock, /setUserAuthenticationRequired/, 'PIN tidak boleh butuh biometrik');
    assert.match(java, /mk_biometric_lock_key_v1/, 'biolock G7 tetap ada');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('G8: patch menolak cadangan cloud dan transfer antar-HP, idempoten', async () => {
  const mod = await import(pathToFileURL(path.resolve('scripts/patch-android-project.mjs')).href);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g8-d2d-'));
  try {
    const rulesPath = mod.writeDataExtractionRules(dir);
    assert.equal(rulesPath, path.join(dir, 'app', 'src', 'main', 'res', 'xml', 'data_extraction_rules.xml'));
    const rules = fs.readFileSync(rulesPath, 'utf8');
    for (const section of ['cloud-backup', 'device-transfer']) {
      const body = rules.slice(rules.indexOf(`<${section}>`), rules.indexOf(`</${section}>`));
      for (const domain of ['root', 'file', 'database', 'sharedpref', 'external', 'device_root', 'device_file', 'device_database', 'device_sharedpref']) {
        assert.match(body, new RegExp(`<exclude domain="${domain}" path="\\." />`), `${section} harus menolak ${domain}`);
      }
      assert.doesNotMatch(body, /<include/);
    }

    const manifest = path.join(dir, 'AndroidManifest.xml');
    fs.writeFileSync(manifest, [
      '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
      '    <application android:allowBackup="true" android:fullBackupContent="@xml/backup_rules" android:label="x">',
      '        <activity android:name=".MainActivity">',
      '        </activity>',
      '    </application>',
      '</manifest>'
    ].join('\n'));
    mod.patchAndroidManifest(manifest);
    mod.patchAndroidManifest(manifest);
    const xml = fs.readFileSync(manifest, 'utf8');
    assert.equal((xml.match(/android:allowBackup="false"/g) || []).length, 1);
    assert.equal((xml.match(/android:fullBackupContent="false"/g) || []).length, 1);
    assert.equal((xml.match(/android:dataExtractionRules="@xml\/data_extraction_rules"/g) || []).length, 1);
    assert.doesNotMatch(xml, /backup_rules/);

    const fresh = path.join(dir, 'Fresh.xml');
    fs.writeFileSync(fresh, '<manifest>\n    <application android:label="x">\n        <activity android:name=".MainActivity">\n        </activity>\n    </application>\n</manifest>');
    mod.patchAndroidManifest(fresh);
    const freshXml = fs.readFileSync(fresh, 'utf8');
    assert.match(freshXml, /android:fullBackupContent="false"/);
    assert.match(freshXml, /android:dataExtractionRules="@xml\/data_extraction_rules"/);

    const src = fs.readFileSync('scripts/patch-android-project.mjs', 'utf8');
    assert.match(src, /writeDataExtractionRules\(androidDir\);\n\s+patchAndroidManifest\(/, 'aturan ditulis sebelum manifest merujuknya');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- 3. keluar dari semua perangkat ----------

function loadAuth({ swalScript = [], online = true, signOutResult } = {}) {
  const ls = createStorage({
    lang: 'id',
    mk_offline_tx_queue_v1: '[]',
    mk_app_pin_hash: 'h',
    mk_app_pin_salt: 's',
    mk_pin_data_key_wrap: '{}',
    mk_session_pin_bound: '1',
    [TOKEN_KEY]: 'mk-pin-session-v1:abc'
  });
  const ss = createStorage();
  const signOutCalls = [];
  const swalCalls = [];
  let reloaded = false;
  const sandbox = {
    console, setTimeout, clearTimeout, setInterval: () => 0,
    document: { documentElement: { classList: { contains: () => false } }, addEventListener: () => {}, getElementById: () => null, body: { appendChild: () => {} } },
    localStorage: ls,
    sessionStorage: ss,
    navigator: { onLine: online },
    location: { reload: () => { reloaded = true; } },
    caches: { keys: async () => [], delete: async () => true },
    Swal: { fire: async (opts) => { swalCalls.push(opts); return swalScript.length ? swalScript.shift() : {}; } },
    sessionUser: 'Tester',
    getSwalClass: () => '',
    t: (k) => k
  };
  sandbox.window = sandbox;
  sandbox.__mkSb = {
    sb: { auth: { signOut: async (opts) => { signOutCalls.push(opts); return signOutResult === undefined ? { error: null } : signOutResult; } } },
    fail: (e) => { if (e) throw e; },
    resolveReady: () => {},
    showCoreNotice: async () => {}
  };
  sandbox.__mkFeat = { readLocalQueue: () => [], openOfflineDb: async () => null };
  vm.runInNewContext(authJs, sandbox);
  return { sandbox, ls, ss, signOutCalls, swalCalls, get reloaded() { return reloaded; } };
}

test('G8: logout biasa tetap memakai bawaan supabase-js dan tidak mencatat hasil "keluar semua"', async () => {
  const h = loadAuth();
  await h.sandbox.logout();
  assert.equal(h.signOutCalls[0], undefined, 'signOut() tanpa argumen seperti sebelumnya (dikunci wave2-sessions T4)');
  assert.deepEqual(JSON.parse(JSON.stringify(h.signOutCalls[1])), { scope: 'local' });
  assert.equal(h.ss.getItem('mk_logout_all_result'), null);
  assert.equal(h.reloaded, true);
});

test('G8: logout scope global mencabut semua sesi dan membersihkan data lokal seperti logout biasa', async () => {
  const h = loadAuth();
  await h.sandbox.logout({ scope: 'global' });
  assert.deepEqual(JSON.parse(JSON.stringify(h.signOutCalls[0])), { scope: 'global' });
  for (const k of ['mk_app_pin_hash', 'mk_app_pin_salt', 'mk_pin_data_key_wrap', 'mk_session_pin_bound', TOKEN_KEY]) {
    assert.equal(h.ls.getItem(k), null, `${k} harus dibersihkan`);
  }
  assert.equal(h.ls.getItem('mk_offline_tx_queue_v1'), '[]', 'antrean offline tetap dipertahankan seperti logout biasa');
  assert.equal(h.ss.getItem('mk_logout_all_result'), 'ok');
  assert.equal(h.reloaded, true);

  const failed = loadAuth({ signOutResult: { error: new Error('500') } });
  await failed.sandbox.logout({ scope: 'global' });
  assert.equal(failed.ss.getItem('mk_logout_all_result'), 'failed', 'gagal server dilaporkan jujur');
  assert.equal(failed.ls.getItem('mk_app_pin_hash'), null, 'perangkat ini tetap keluar walau server gagal');

  const auth = fs.readFileSync('web/supabase-auth.js', 'utf8');
  assert.match(auth, /const start = async \(\) => \{\n\s+const feat = window\.__mkFeat \|\| \{\};\n\s+announceLogoutAllResult\(\)\.catch/, 'hasil diumumkan saat boot sesudah reload');
});

test('G8: tombol keluar semua — konfirmasi, batal, dan offline', async () => {
  const confirm = makeSandbox({ swalQueue: [{ isConfirmed: true }] });
  const logoutCalls = [];
  confirm.logout = async (opts) => { logoutCalls.push(opts); };
  assert.equal(await confirm.logoutAllDevices(), true);
  assert.equal(confirm.Swal._calls[0].title, 'security.logout_all_title');
  assert.equal(confirm.Swal._calls[0].focusCancel, true, 'tombol aman (batal) yang terfokus');
  assert.deepEqual(JSON.parse(JSON.stringify(logoutCalls)), [{ scope: 'global' }]);

  const cancel = makeSandbox({ swalQueue: [{ isConfirmed: false }] });
  let cancelled = 0;
  cancel.logout = async () => { cancelled += 1; };
  assert.equal(await cancel.logoutAllDevices(), false);
  assert.equal(cancelled, 0);

  const offline = makeSandbox();
  offline.navigator.onLine = false;
  let offlineCalls = 0;
  offline.logout = async () => { offlineCalls += 1; };
  assert.equal(await offline.logoutAllDevices(), false);
  assert.equal(offlineCalls, 0);
  assert.equal(offline.Swal._calls[0].title, 'security.logout_all_offline_title');
});

test('G8: daftar periksa HP hilang menautkan ganti password, bot Telegram, passkey, dan keluar semua', async () => {
  const sandbox = makeSandbox();
  await sandbox.openLostPhoneChecklist();
  const html = sandbox.Swal._calls[0].html;
  assert.match(html, /data-action="swalClose\|changeOwnPassword"/);
  assert.match(html, /data-action="swalClose\|openTelegramPairingModal"/);
  assert.match(html, /data-action="swalClose\|logoutAllDevices"/);
  assert.match(html, /href="https:\/\/passwords\.google\.com\/" target="_blank" rel="noopener noreferrer"/);
  assert.ok(html.indexOf('logoutAllDevices') > html.indexOf('changeOwnPassword'), 'keluar semua dikerjakan paling akhir');
});

test('G8: Pengaturan punya tombol keamanan, dan semua kunci I18N baru ada di ID dan EN', () => {
  const settings = fs.readFileSync('src/settings.html', 'utf8');
  assert.match(settings, /data-action="logoutAllDevices"[^>]*>/);
  assert.match(settings, /data-action="openLostPhoneChecklist"[^>]*>/);
  assert.match(settings, /data-i18n="security\.logout_all"/);
  assert.match(settings, /data-i18n="security\.lost_phone"/);

  const html = fs.readFileSync('src/i18n.html', 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const dict = vm.runInNewContext(`${script}\n({ id: I18N.id, en: I18N.en });`, {
    localStorage: { getItem: () => 'id', setItem: () => {} },
    document: { addEventListener: () => {}, querySelectorAll: () => [] },
    window: {}
  });
  const used = new Set();
  for (const src of [authJs, accountJs, settings]) {
    for (const m of src.matchAll(/['"](security\.(?:logout_all|lost_phone|pin_)[a-z_]*)['"]/g)) used.add(m[1]);
  }
  assert.ok(used.size >= 30, `kunci baru terpakai: ${used.size}`);
  for (const key of used) {
    assert.ok(dict.id[key], `ID hilang: ${key}`);
    assert.ok(dict.en[key], `EN hilang: ${key}`);
  }
});
