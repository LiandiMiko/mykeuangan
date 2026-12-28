// Gelombang 7 — kunci aplikasi biometrik tanpa PIN.
// Guard: migrasi PIN->biometrik, fallback password offline, tidak
// terkunci permanen, widget termask saat terkunci, antrean offline
// terenkripsi tetap bisa dibuka pemilik, pengguna tanpa kunci tidak
// dipaksa, PRF tidak didukung = PIN lama dipertahankan.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const offlineJs = fs.readFileSync('web/ui-feat-offline.js', 'utf8');
const accountJs = fs.readFileSync('web/ui-feat-account.js', 'utf8');
const nativeUxJs = fs.readFileSync('web/ui-feat-native-ux.js', 'utf8');
const widgetJs = fs.readFileSync('web/widget-snapshot.js', 'utf8');
const shellJs = fs.readFileSync('web/ui-shell.js', 'utf8');
const patchJs = fs.readFileSync('scripts/patch-android-project.mjs', 'utf8');
const i18nHtml = fs.readFileSync('src/i18n.html', 'utf8');

function createStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    _map: map,
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

// Plugin native palsu: meniru kontrak Keystore+CryptoObject —
// rahasia hanya keluar bila "sidik jari" benar (state.ok).
function fakeNativePlugin(state) {
  const enc = (s) => Buffer.from([...Buffer.from(s, 'utf8')].map((b) => b ^ 0x5a)).toString('base64');
  const dec = (s) => Buffer.from([...Buffer.from(s, 'base64')].map((b) => b ^ 0x5a)).toString('utf8');
  return {
    isAvailable: async () => ({ isAvailable: true, reason: 'available' }),
    verifyIdentity: async () => { if (!state.ok) throw Object.assign(new Error('cancel'), { code: '13' }); return { verified: true }; },
    wrapLockSecret: async ({ secret }) => {
      state.prompts += 1;
      if (!state.ok) throw Object.assign(new Error('cancel'), { code: '13' });
      return { iv: 'aXY=', ct: enc(secret) };
    },
    unwrapLockSecret: async ({ ct }) => {
      state.prompts += 1;
      if (state.invalidated) throw Object.assign(new Error('key_invalidated'), { code: 'key_invalidated' });
      if (!state.ok) throw Object.assign(new Error('cancel'), { code: '13' });
      return { secret: dec(ct) };
    },
    deleteLockKey: async () => { state.deleted = true; return { deleted: true }; }
  };
}

function makeSandbox(opts = {}) {
  const storage = createStorage();
  const session = createStorage();
  const swalQueue = opts.swalQueue || [];
  const swalCalls = [];
  const sandbox = {
    crypto: webcrypto,
    TextEncoder, TextDecoder,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (b) => Buffer.from(b, 'base64').toString('binary'),
    localStorage: storage,
    sessionStorage: session,
    navigator: { onLine: true, userAgent: 'test', credentials: opts.credentials },
    location: { hostname: 'example.test', origin: 'https://example.test', pathname: '/', search: '', hash: '' },
    isSecureContext: true,
    PublicKeyCredential: opts.publicKeyCredential,
    document: {
      addEventListener: () => {}, getElementById: () => null,
      createElement: () => ({ classList: { add() {}, remove() {} }, setAttribute() {}, appendChild() {} }),
      body: null, documentElement: { classList: { contains: () => false } }, visibilityState: 'visible'
    },
    addEventListener: () => {},
    setTimeout, clearTimeout, console,
    DB: { transactions: [] },
    Swal: {
      fire: async (o) => { swalCalls.push(o); return swalQueue.length ? swalQueue.shift() : { isConfirmed: true }; },
      close: () => {}, isVisible: () => false,
      DismissReason: { cancel: 'cancel', deny: 'deny' }
    },
    getSwalClass: () => '',
    t: (k) => k,
    escapeHtmlJS: (s) => String(s ?? ''),
    sessionUser: 'tester',
    __mkAuthUserId: 'user-1',
    APP_CONFIG: { SUPABASE_URL: 'https://ref.supabase.co' }
  };
  sandbox.window = sandbox;
  sandbox.__swalCalls = swalCalls;
  // Klien Supabase palsu: password akun 'password-benar'.
  const sessionObj = { access_token: 'at', refresh_token: 'rt', user: { id: 'user-1', email: 'a@b.c', app_metadata: { providers: ['email'] } } };
  sandbox.__mkSb = {
    sb: {
      auth: {
        getUser: async () => ({ data: { user: sessionObj.user } }),
        getSession: async () => ({ data: { session: sessionObj } }),
        signInWithPassword: async ({ password }) => ({ error: password === 'password-benar' ? null : new Error('invalid') }),
        onAuthStateChange: () => {}
      }
    },
    getAuthStorageKey: () => 'sb-ref-auth-token',
    setPinSessionKey: (kek, salt, it) => { sandbox.__sessionKek = { kek, salt, it }; },
    hasPinSessionKey: () => Boolean(sandbox.__sessionKek),
    getPinSessionKey: () => sandbox.__sessionKek && sandbox.__sessionKek.kek,
    clearPinSessionKey: () => { sandbox.__sessionKek = null; }
  };
  if (opts.nativeState) {
    sandbox.Capacitor = {
      isNativePlatform: () => true,
      isPluginAvailable: () => true,
      Plugins: { NativeBiometric: fakeNativePlugin(opts.nativeState) }
    };
  }
  vm.runInNewContext(offlineJs, sandbox);
  vm.runInNewContext(accountJs, sandbox);
  vm.runInNewContext(nativeUxJs, sandbox);
  return sandbox;
}

async function setupLegacyPin(sandbox, pin = '2580') {
  const feat = sandbox.__mkFeat;
  assert.equal(await feat.saveInitialAppPin(pin), true);
  // Antrean offline terenkripsi dengan DEK PIN lama.
  await feat.saveOfflineQueueItem({
    localId: 'q1', op: 'api_addTransaction', createdAt: '2026-12-08T00:00:00.000Z',
    payload: { tanggal: '2026-12-08', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 50000, keterangan: 'rahasia antrean', walletId: 'w1' }
  });
  return feat;
}

test('G7 migrasi: PIN lama sekali -> biometrik, PIN pensiun, antrean tetap terbaca', async () => {
  const state = { ok: true, prompts: 0 };
  const sandbox = makeSandbox({ nativeState: state, swalQueue: [
    { isConfirmed: true, value: '2580' },          // verifikasi PIN lama sekali
    { isConfirmed: true, value: 'password-benar' }, // password jalan pulang
    { isConfirmed: true }                            // sukses
  ] });
  const feat = await setupLegacyPin(sandbox);
  assert.ok(sandbox.localStorage.getItem('mk_pin_data_key_wrap'));
  feat.clearPinDataKey(); sandbox.sessionStorage.removeItem('mk_pin_unlocked');

  assert.equal(await feat.enableBiolockFlow(), true);
  const blob = JSON.parse(sandbox.localStorage.getItem('mk_biolock_v1'));
  assert.equal(blob.method, 'native');
  assert.ok(blob.passwordWrap && blob.biometricWrap);
  // Cek per nilai teks, bukan JSON utuh: timestamp createdAt (angka)
  // atau ciphertext base64 bisa kebetulan memuat digit "2580".
  const leaves = [];
  (function walk(v) {
    if (typeof v === 'string') leaves.push(v);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  })(blob);
  assert.ok(leaves.every((v) => v !== '2580' && !v.includes('password-benar')), 'PIN/sandi polos tidak boleh tersimpan di blob biolock');
  // PIN lama tidak lagi memverifikasi hash bahan kunci.
  assert.equal(await feat.wave3Auth.verifyPinMatches('2580', sandbox.localStorage.getItem('mk_app_pin_hash')), false);
  // Antrean terenkripsi lama tetap bisa dibuka pemilik (DEK sama).
  const exported = await feat.exportOfflineQueuePlaintext();
  assert.equal(exported[0].payload.keterangan, 'rahasia antrean');
  // Sesi terikat bahan kunci baru, bukan plaintext.
  assert.match(sandbox.localStorage.getItem('sb-ref-auth-token'), /^mk-pin-session-v1:/);

  // Kunci lagi (idle) -> buka hanya dengan biometrik, tanpa PIN.
  feat.clearPinDataKey(); sandbox.sessionStorage.removeItem('mk_pin_unlocked');
  assert.equal(await feat.verifyAppPinIfEnabled(), true);
  assert.equal(sandbox.sessionStorage.getItem('mk_pin_unlocked'), '1');
  assert.ok(feat.hasPinDataKey());
});

test('G7 fallback: biometrik gagal berulang -> password akun membuka, tanpa lockout permanen', async () => {
  const state = { ok: true, prompts: 0 };
  const sandbox = makeSandbox({ nativeState: state, swalQueue: [
    { isConfirmed: true, value: 'password-benar' }, { isConfirmed: true }
  ] });
  const feat = sandbox.__mkFeat;
  assert.equal(await feat.enableBiolockFlow(), true); // tanpa PIN lama, persetujuan eksplisit

  state.ok = false; // sidik jari selalu gagal
  feat.clearPinDataKey(); sandbox.sessionStorage.removeItem('mk_pin_unlocked');
  sandbox.__swalQueue = null;
  // Dialog kunci: pilih password (cancel), password salah, ulangi, password benar.
  const queue = [
    { isConfirmed: false, dismiss: 'cancel' },
    { isConfirmed: true, value: 'salah' },
    { isConfirmed: true }, // alert password salah
    { isConfirmed: false, dismiss: 'cancel' },
    { isConfirmed: true, value: 'password-benar' }
  ];
  sandbox.Swal.fire = async (o) => { sandbox.__swalCalls.push(o); return queue.shift() || { isConfirmed: true }; };
  assert.equal(await feat.verifyAppPinIfEnabled(), true, 'password benar harus membuka meski biometrik gagal');
  assert.ok(feat.hasPinDataKey());
});

test('G7: pengguna tanpa kunci tidak dipaksa terkunci', async () => {
  const sandbox = makeSandbox({ nativeState: { ok: true, prompts: 0 } });
  assert.equal(await sandbox.__mkFeat.verifyAppPinIfEnabled(), true);
  assert.equal(sandbox.__swalCalls.length, 0);
});

test('G7 web PRF: output PRF membungkus rahasia; tanpa PRF PIN lama dipertahankan', async () => {
  const prfOut = new Uint8Array(32).fill(7);
  const cred = {
    rawId: new Uint8Array([1, 2, 3]).buffer,
    getClientExtensionResults: () => ({ prf: { results: { first: prfOut.buffer } } })
  };
  const credentials = {
    create: async () => cred,
    get: async () => cred
  };
  const sandbox = makeSandbox({
    credentials,
    publicKeyCredential: { isUserVerifyingPlatformAuthenticatorAvailable: async () => true },
    swalQueue: [{ isConfirmed: true, value: 'password-benar' }, { isConfirmed: true }]
  });
  const feat = sandbox.__mkFeat;
  assert.equal(await feat.enableBiolockFlow(), true);
  const blob = JSON.parse(sandbox.localStorage.getItem('mk_biolock_v1'));
  assert.equal(blob.method, 'prf');
  feat.clearPinDataKey(); sandbox.sessionStorage.removeItem('mk_pin_unlocked');
  assert.equal(await feat.verifyAppPinIfEnabled(), true);

  // Tanpa PRF: pendaftaran gagal jujur, tidak ada blob, PIN tetap.
  const noPrfCred = { rawId: new Uint8Array([9]).buffer, getClientExtensionResults: () => ({}) };
  const sandbox2 = makeSandbox({
    credentials: { create: async () => noPrfCred, get: async () => noPrfCred },
    publicKeyCredential: { isUserVerifyingPlatformAuthenticatorAvailable: async () => true },
    swalQueue: [
      { isConfirmed: true, value: '2580' },
      { isConfirmed: true, value: 'password-benar' },
      { isConfirmed: true }
    ]
  });
  const feat2 = await setupLegacyPin(sandbox2);
  const hashBefore = sandbox2.localStorage.getItem('mk_app_pin_hash');
  assert.equal(await feat2.enableBiolockFlow(), false);
  assert.equal(sandbox2.localStorage.getItem('mk_biolock_v1'), null);
  assert.equal(sandbox2.localStorage.getItem('mk_app_pin_hash'), hashBefore, 'PIN lama utuh');
});

test('G7 matikan kunci: re-auth wajib, data kembali plaintext, bahan kunci hilang', async () => {
  const state = { ok: true, prompts: 0 };
  const sandbox = makeSandbox({ nativeState: state, swalQueue: [
    { isConfirmed: true, value: 'password-benar' }, { isConfirmed: true }, { isConfirmed: true }
  ] });
  const feat = sandbox.__mkFeat;
  assert.equal(await feat.enableBiolockFlow(), true);
  assert.equal(await feat.disableBiolockFlow(), true);
  assert.equal(sandbox.localStorage.getItem('mk_biolock_v1'), null);
  assert.equal(sandbox.localStorage.getItem('mk_app_pin_hash'), null);
  assert.equal(state.deleted, true, 'kunci Keystore dihapus');
  assert.equal(await feat.verifyAppPinIfEnabled(), true);
});

test('G7 widget termask saat terkunci biometrik; boot Pixel tidak menutupi prompt', () => {
  const sandbox = makeSandbox({ nativeState: { ok: true, prompts: 0 } });
  sandbox.localStorage.setItem('mk_app_pin_hash', 'pbkdf2$600000$abc');
  sandbox.localStorage.setItem('mk_biolock_v1', '{"format":"mk-biolock-v1"}');
  sandbox.localStorage.setItem('mk_widget_show_balance', '1');
  vm.runInNewContext(widgetJs, sandbox);
  assert.equal(sandbox.__mkWidgetSnapshot.isWidgetBalanceMasked(), true, 'terkunci selalu menang atas saklar widget');
  sandbox.sessionStorage.setItem('mk_pin_unlocked', '1');
  assert.equal(sandbox.__mkWidgetSnapshot.isWidgetBalanceMasked(), false);
  // Animasi boot Pixel ditunda saat terkunci, tampil sesudah unlock.
  assert.match(shellJs, /mk_app_pin_hash'\) && sessionStorage\.getItem\('mk_pin_unlocked'\) !== '1'\) return;/);
  assert.match(shellJs, /Prompt kunci selesai -> animasi masuk baru boleh tampil\.\s*\n\s*showPixelBootScreen\(\);/);
});

test('G7 native: plugin Keystore CryptoObject + invalidasi biometrik baru', () => {
  assert.match(patchJs, /AndroidKeyStore/);
  assert.match(patchJs, /setUserAuthenticationRequired\(true\)/);
  assert.match(patchJs, /setInvalidatedByBiometricEnrollment\(true\)/);
  assert.match(patchJs, /new BiometricPrompt\.CryptoObject\(cipher\)/);
  assert.match(patchJs, /AUTH_BIOMETRIC_STRONG\);/);
  assert.doesNotMatch(patchJs, /AUTH_BIOMETRIC_WEAK/, 'simbol itu tidak ada di KeyProperties — build APK CI gagal karenanya');
  assert.match(patchJs, /strongAvailable/);
  assert.match(patchJs, /wrapLockSecret/);
  assert.match(patchJs, /unwrapLockSecret/);
  assert.match(patchJs, /key_invalidated/);
});

test('G7 copy ID+EN lengkap dan tanpa janji PIN di seksi kunci', () => {
  for (const key of ['biolock.settings_label', 'biolock.locked_text', 'biolock.password_text', 'biolock.migrate_text', 'biolock.unsupported_text']) {
    assert.equal(i18nHtml.split(`'${key}':`).length - 1, 2, `${key} harus ada ID+EN`);
  }
  assert.doesNotMatch(accountJs, /id="acc-pin-input"/);
  assert.match(accountJs, /id="acc-biolock-section"/);
});
