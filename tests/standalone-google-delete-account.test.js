const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Update besar paket aman, item 1 — Google-only delete di halaman
// STANDALONE web/delete-account.html (lanjutan Gelombang 7c Item 3 /
// PR #19, yang hanya mengubah alur di aplikasi utama).
//
// Halaman ini dulunya mentok di jalur password: akun Google-only tidak
// bisa hapus akun dari halaman ini ("belum bisa menghapus akun dari
// halaman ini"). Sekarang halaman memakai alur yang SAMA seperti
// web/ui-feat-account.js: deteksi Google-only dari app_metadata,
// sesi segar → kirim oauth_token tanpa password, sesi basi → login
// ulang Google (prompt select_account) + resume otomatis via penanda
// sessionStorage 10 menit, akun ber-password → alur lama tak berubah.
// Server (supabase/functions/delete-account/index.ts, function v9)
// SUDAH mendukung alur ini — tidak diubah di sini.
//
// Skrip inline halaman dieksekusi nyata di vm (pola
// tests/google-only-delete-account.test.js §4): DOM + klien Supabase
// di-stub; TIDAK ada panggilan Supabase sungguhan. Semua waktu memakai
// epoch supaya lolos di TZ=Asia/Jakarta DAN TZ=UTC.

const PAGE_HTML = fs.readFileSync('web/delete-account.html', 'utf8');
// Gelombang 8: skrip halaman pindah dari blok inline ke web/delete-account.js
// (CSP script-src 'self'); halaman memuatnya lewat <script src>.
const INLINE_SCRIPT = (() => {
  assert.match(PAGE_HTML, /<script src="\.\/delete-account\.js"><\/script>/, 'halaman memuat skrip eksternalnya');
  assert.doesNotMatch(PAGE_HTML, /<script>/, 'tidak ada blok <script> inline');
  return fs.readFileSync('web/delete-account.js', 'utf8');
})();

const GOOGLE_ID = 'aaaaaaaa-0000-4000-8000-000000000001';
const EMAIL_ID = 'aaaaaaaa-0000-4000-8000-000000000002';
const googleUser = { id: GOOGLE_ID, email: 'google@example.com', app_metadata: { provider: 'google', providers: ['google'] } };
const emailUser = { id: EMAIL_ID, email: 'email@example.com', app_metadata: { provider: 'email', providers: ['email'] } };

/* JWT rakitan tes (pola tests/google-only-delete-account.test.js) */
const b64url = (obj) => Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj)).toString('base64url');
const makeJwt = (payload) => `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url(payload)}.sig`;
const nowSec = () => Math.floor(Date.now() / 1000);
function googleJwt({ sub = GOOGLE_ID, iatAgeSec = 120, amrAgeSec = 120, providers = ['google'], amrMethod = 'oauth' } = {}) {
  const now = nowSec();
  const payload = {
    sub, iat: now - iatAgeSec, exp: now + 3600, aud: 'authenticated',
    app_metadata: { provider: providers[0], providers },
  };
  if (amrMethod !== null) payload.amr = [{ method: amrMethod, timestamp: now - amrAgeSec }];
  return makeJwt(payload);
}

/* ============================================================
   Harness vm — skrip inline halaman + DOM stub + Supabase stub
   ============================================================ */
function createStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    _map: map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

function makeEl(id) {
  const classes = new Set();
  const listeners = {};
  return {
    id,
    textContent: '',
    value: '',
    disabled: false,
    required: false,
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
    },
    _classes: classes,
    _listeners: listeners,
    addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
    click: async () => { for (const fn of (listeners.click || [])) await fn(); },
  };
}

const ELEMENT_IDS = [
  'delStatus', 'delForm', 'delSubmitBtn', 'sessionBanner', 'activeEmail',
  'emailFields', 'passFields', 'delPass', 'delEmail', 'delConfirm',
  'googleNote', 'googleLoginBox', 'googleLoginBtn',
];

function loadDeletePage({ session = null, user = null, sessionQueue = null, presetSession = null } = {}) {
  const localStorage = createStorage({ mk_offline_tx_queue_v1: '[]' });
  const sessionStorage = createStorage(presetSession || {});
  const elements = {};
  for (const id of ELEMENT_IDS) elements[id] = makeEl(id);
  elements.delPass.required = true; // seperti atribut required di HTML

  const invokeCalls = [];
  const oauthCalls = [];
  const signInCalls = [];
  const signOutCalls = [];
  const authCallbacks = [];
  const state = { session, user, sessionQueue, sessionCalls: 0 };
  const sb = {
    auth: {
      getSession: async () => {
        const s = state.sessionQueue
          ? state.sessionQueue[Math.min(state.sessionCalls, state.sessionQueue.length - 1)]
          : state.session;
        state.sessionCalls += 1;
        return { data: { session: s }, error: null };
      },
      getUser: async () => ({ data: { user: state.user }, error: null }),
      signInWithOAuth: async (opts) => {
        oauthCalls.push(JSON.parse(JSON.stringify(opts)));
        return { data: {}, error: null };
      },
      signInWithPassword: async (args) => {
        signInCalls.push(JSON.parse(JSON.stringify(args)));
        return { data: {}, error: null };
      },
      signOut: async () => { signOutCalls.push(true); return { error: null }; },
      onAuthStateChange: (cb) => {
        authCallbacks.push(cb);
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
    },
    functions: {
      invoke: async (fnName, opts) => {
        // Salinan polos (JSON) — objek lintas-realm vm gagal
        // deepStrictEqual karena prototipe berbeda.
        invokeCalls.push(JSON.parse(JSON.stringify({ fnName, body: opts && opts.body })));
        return { data: { success: true }, error: null };
      },
    },
  };

  const sandbox = {
    console,
    setTimeout, clearTimeout,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    TextEncoder, TextDecoder,
    localStorage, sessionStorage,
    location: { origin: 'https://example.com', pathname: '/delete-account.html' },
    confirm: () => true,
    APP_CONFIG: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'anon-key' },
    supabase: { createClient: () => sb },
    document: {
      getElementById: (id) => elements[id] || null,
      createElement: () => ({ style: {}, click: () => {}, remove: () => {} }),
      body: { appendChild: () => {} },
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(INLINE_SCRIPT, sandbox, { filename: 'web/delete-account.js' });
  assert.ok(sandbox.__mkDeleteAccountPage, 'halaman harus mengekspos __mkDeleteAccountPage');

  const flush = async (n = 4) => {
    for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
  };
  const submitForm = async () => {
    const handler = elements.delForm._listeners.submit && elements.delForm._listeners.submit[0];
    assert.ok(handler, 'form harus mendaftarkan handler submit');
    await handler({ preventDefault: () => {} });
  };
  return {
    sandbox, elements, localStorage, sessionStorage,
    invokeCalls, oauthCalls, signInCalls, signOutCalls, authCallbacks,
    pageApi: sandbox.__mkDeleteAccountPage,
    flush, submitForm,
    setInput: (id, value) => { elements[id].value = value; },
    setSession: (sess) => { state.session = sess; },
    isHidden: (id) => elements[id].classList.contains('hide'),
    statusText: () => elements.delStatus.textContent,
  };
}

const freshGoogleSession = (token) => ({ access_token: token, user: googleUser });
const staleGoogleSession = () => freshGoogleSession(googleJwt({ iatAgeSec: 1800, amrAgeSec: 1800 }));

/* ============================================================
   §1 Statis — arsitektur muat skrip + teks + wiring
   ============================================================ */
test('standalone §1: tag supabase tetap sinkron (placeholder ada, tanpa defer) + createClient saat parse', () => {
  // Temuan 7d: halaman ini memanggil window.supabase.createClient
  // dari skrip inline saat parse — tag supabase.js HARUS tetap
  // sinkron. Arsitektur muat skrip halaman ini tidak diubah.
  assert.match(PAGE_HTML, /<!-- __SUPABASE_SCRIPT__ -->/);
  assert.doesNotMatch(PAGE_HTML, /<script[^>]*defer[^>]*supabase/, 'tidak ada defer pada supabase.js');
  assert.doesNotMatch(PAGE_HTML, /<script[^>]*defer[^>]*>/, 'tidak ada tag defer baru di halaman ini');
  assert.match(INLINE_SCRIPT, /window\.supabase\.createClient\(sbUrl, sbAnonKey, \{\s*auth: \{ storageKey: 'mk-delete-page-auth', storage: window\.sessionStorage, persistSession: true \}/);
});

test('standalone §1: catatan lama "belum bisa" hilang, penjelasan jalur Google ada', () => {
  assert.doesNotMatch(PAGE_HTML, /belum bisa menghapus akun dari halaman ini/);
  assert.match(PAGE_HTML, /juga bisa dihapus dari halaman ini/);
  assert.match(PAGE_HTML, /verifikasi login ulang Google/);
  assert.match(PAGE_HTML, /kurang dari 10 menit/);
});

test('standalone §1: wiring Google-only terpasang di sumber halaman', () => {
  assert.match(INLINE_SCRIPT, /mk_delete_account_google_pending_v1/);
  assert.match(INLINE_SCRIPT, /signInWithOAuth\(\{/);
  assert.match(INLINE_SCRIPT, /provider: 'google'/);
  assert.match(INLINE_SCRIPT, /prompt: 'select_account'/);
  assert.match(INLINE_SCRIPT, /oauth_token: accessToken/);
  assert.match(INLINE_SCRIPT, /isFreshGoogleSessionToken/);
  assert.match(INLINE_SCRIPT, /onAuthStateChange/);
  assert.match(INLINE_SCRIPT, /SIGNED_IN/);
  assert.match(PAGE_HTML, /id="googleNote"/);
  assert.match(PAGE_HTML, /id="googleLoginBtn"/);
});

/* ============================================================
   §2 Helper — deteksi akun + kesegaran token lokal
   ============================================================ */
test('standalone §2: deteksi Google-only + kesegaran token lokal (via __mkDeleteAccountPage)', () => {
  const ctx = loadDeletePage();
  const api = ctx.pageApi;
  assert.equal(api.isGoogleOnlyAccount({ app_metadata: { providers: ['google'] } }), true);
  assert.equal(api.isGoogleOnlyAccount({ app_metadata: { providers: ['email'] } }), false);
  assert.equal(api.isGoogleOnlyAccount({ app_metadata: { providers: ['google', 'email'] } }), false);
  assert.equal(api.isGoogleOnlyAccount({ app_metadata: { provider: 'google' } }), true);
  assert.equal(api.isGoogleOnlyAccount({ app_metadata: {} }), false);
  assert.equal(api.isGoogleOnlyAccount(null), false);
  assert.deepEqual(api.authProvidersOf({ app_metadata: { providers: ['google'] } }), ['google']);
  // Kesegaran lokal — sama seperti server + aplikasi: amr oauth dan iat
  // keduanya ≤ 10 menit; refresh hanya menggeser iat, bukan amr.
  assert.equal(api.isFreshGoogleSessionToken(googleJwt({})), true);
  assert.equal(api.isFreshGoogleSessionToken(googleJwt({ iatAgeSec: 1800, amrAgeSec: 1800 })), false);
  assert.equal(api.isFreshGoogleSessionToken(googleJwt({ iatAgeSec: 60, amrAgeSec: 7200 })), false);
  assert.equal(api.isFreshGoogleSessionToken(googleJwt({ amrMethod: null })), false);
  assert.equal(api.isFreshGoogleSessionToken(googleJwt({ amrMethod: 'password' })), false);
  assert.equal(api.isFreshGoogleSessionToken('bukan-jwt'), false);
  assert.equal(api.isFreshGoogleSessionToken(null), false);
  assert.equal(api.isFreshGoogleSessionToken(googleJwt({ iatAgeSec: -3600 })), false);
  assert.equal(api.pendingKey, 'mk_delete_account_google_pending_v1');
  assert.equal(api.freshWindowMs, 10 * 60 * 1000);
});

/* ============================================================
   §3 Perilaku vm — jalur Google-only
   ============================================================ */
test('standalone §3: Google-only + sesi segar → kolom password disembunyikan, submit kirim oauth_token tanpa password', async () => {
  const freshToken = googleJwt({});
  const ctx = loadDeletePage({ session: freshGoogleSession(freshToken), user: googleUser });
  await ctx.flush();
  assert.equal(ctx.isHidden('passFields'), true, 'kolom password disembunyikan untuk Google-only');
  assert.equal(ctx.isHidden('googleNote'), false, 'catatan jalur Google tampil');
  assert.equal(ctx.elements.delPass.required, false, 'required dimatikan supaya validasi browser tidak menghalangi');
  assert.match(ctx.elements.googleNote.textContent, /login ulang Google/);
  assert.equal(ctx.elements.delSubmitBtn.textContent, 'Hapus Akun Saya Secara Permanen');
  ctx.setInput('delConfirm', 'HAPUS');
  await ctx.submitForm();
  assert.deepEqual(ctx.invokeCalls, [
    { fnName: 'delete-account', body: { confirmation: 'HAPUS', oauth_token: freshToken } },
  ]);
  assert.deepEqual(ctx.signInCalls, []);
  assert.deepEqual(ctx.oauthCalls, []);
  assert.equal(ctx.statusText(), 'Akun dan data di server telah dihapus. Antrean lokal dipertahankan untuk pemulihan.');
  assert.equal(ctx.signOutCalls.length, 1);
});

test('standalone §3: Google-only + sesi basi → tombol "Lanjutkan dengan Google", submit simpan penanda + signInWithOAuth (select_account), tanpa invoke', async () => {
  const ctx = loadDeletePage({ session: staleGoogleSession(), user: googleUser });
  await ctx.flush();
  assert.equal(ctx.isHidden('passFields'), true);
  assert.equal(ctx.elements.delSubmitBtn.textContent, 'Lanjutkan dengan Google');
  assert.match(ctx.elements.googleNote.textContent, /login ulang dengan Google/);
  ctx.setInput('delConfirm', 'HAPUS');
  await ctx.submitForm();
  assert.equal(ctx.oauthCalls.length, 1);
  assert.equal(ctx.oauthCalls[0].provider, 'google');
  assert.equal(ctx.oauthCalls[0].options.redirectTo, 'https://example.com/delete-account.html');
  assert.equal(ctx.oauthCalls[0].options.queryParams.prompt, 'select_account');
  assert.deepEqual(ctx.invokeCalls, []);
  const pending = JSON.parse(ctx.sessionStorage.getItem('mk_delete_account_google_pending_v1'));
  assert.equal(pending.confirmation, 'HAPUS');
  assert.ok(Date.now() - pending.startedAt < 5000);
});

test('standalone §3: resume saat muat (penanda ada + token segar) → penanda dibersihkan + pesan "Login Google berhasil"', async () => {
  const freshToken = googleJwt({});
  const ctx = loadDeletePage({
    session: freshGoogleSession(freshToken),
    user: googleUser,
    presetSession: { mk_delete_account_google_pending_v1: JSON.stringify({ confirmation: 'HAPUS', startedAt: Date.now() }) },
  });
  await ctx.flush();
  assert.equal(ctx.sessionStorage.getItem('mk_delete_account_google_pending_v1'), null);
  assert.match(ctx.statusText(), /Login Google berhasil/);
  assert.match(ctx.statusText(), /ketik HAPUS sekali lagi/);
  assert.equal(ctx.isHidden('passFields'), true, 'tetap jalur Google segar setelah resume');
  assert.deepEqual(ctx.invokeCalls, []);
});

test('standalone §3: resume dengan token basi (penanda ada, login ulang sudah > 10 menit) → penanda dibersihkan + pesan kedaluwarsa, tanpa hapus', async () => {
  const ctx = loadDeletePage({
    session: staleGoogleSession(),
    user: googleUser,
    presetSession: { mk_delete_account_google_pending_v1: JSON.stringify({ confirmation: 'HAPUS', startedAt: Date.now() }) },
  });
  await ctx.flush();
  assert.equal(ctx.sessionStorage.getItem('mk_delete_account_google_pending_v1'), null);
  assert.match(ctx.statusText(), /kedaluwarsa/);
  assert.equal(ctx.elements.delSubmitBtn.textContent, 'Lanjutkan dengan Google');
  assert.deepEqual(ctx.invokeCalls, []);
  assert.deepEqual(ctx.oauthCalls, []);
});

test('standalone §3: penanda kedaluwarsa (> 10 menit) dibersihkan diam-diam saat muat; mode segar tetap jalan', async () => {
  const freshToken = googleJwt({});
  const ctx = loadDeletePage({
    session: freshGoogleSession(freshToken),
    user: googleUser,
    presetSession: { mk_delete_account_google_pending_v1: JSON.stringify({ confirmation: 'HAPUS', startedAt: Date.now() - 11 * 60 * 1000 }) },
  });
  await ctx.flush();
  assert.equal(ctx.sessionStorage.getItem('mk_delete_account_google_pending_v1'), null);
  assert.equal(ctx.statusText(), '', 'tidak ada pesan kedaluwarsa — penanda sudah basi sebelum dibaca');
  assert.equal(ctx.isHidden('passFields'), true);
});

test('standalone §3: token keburu basi saat submit (segar saat muat, basi saat kirim) → alih ke reauth, tanpa invoke; submit lagi → OAuth', async () => {
  const freshToken = googleJwt({});
  const staleToken = googleJwt({ iatAgeSec: 1800, amrAgeSec: 1800 });
  const ctx = loadDeletePage({
    sessionQueue: [freshGoogleSession(freshToken), freshGoogleSession(staleToken)],
    user: googleUser,
  });
  await ctx.flush();
  assert.equal(ctx.elements.delSubmitBtn.textContent, 'Hapus Akun Saya Secara Permanen');
  ctx.setInput('delConfirm', 'HAPUS');
  await ctx.submitForm();
  assert.deepEqual(ctx.invokeCalls, [], 'token basi tidak boleh dikirim ke server');
  assert.match(ctx.statusText(), /kedaluwarsa/);
  assert.equal(ctx.elements.delSubmitBtn.textContent, 'Lanjutkan dengan Google');
  // Submit lagi (HAPUS masih terisi) → login ulang Google.
  await ctx.submitForm();
  assert.equal(ctx.oauthCalls.length, 1);
  assert.equal(ctx.oauthCalls[0].options.queryParams.prompt, 'select_account');
  assert.ok(ctx.sessionStorage.getItem('mk_delete_account_google_pending_v1'), 'penanda resume tersimpan');
});

/* ============================================================
   §4 Perilaku vm — regresi akun ber-password + tanpa sesi + batal
   ============================================================ */
test('standalone §4: akun ber-password (regresi) → kolom password tampil + wajib, submit kirim password, tanpa OAuth', async () => {
  const ctx = loadDeletePage({ session: { access_token: 'email-session-token', user: emailUser }, user: emailUser });
  await ctx.flush();
  assert.equal(ctx.isHidden('passFields'), false, 'kolom password tetap tampil untuk akun ber-password');
  assert.equal(ctx.elements.delPass.required, true);
  assert.equal(ctx.isHidden('googleNote'), true);
  assert.equal(ctx.elements.delSubmitBtn.textContent, 'Hapus Akun Saya Secara Permanen');
  ctx.setInput('delConfirm', 'HAPUS');
  ctx.setInput('delPass', 'KataSandi#1');
  await ctx.submitForm();
  assert.deepEqual(ctx.invokeCalls, [
    { fnName: 'delete-account', body: { confirmation: 'HAPUS', password: 'KataSandi#1' } },
  ]);
  assert.deepEqual(ctx.oauthCalls, []);
  assert.deepEqual(ctx.signInCalls, [], 'sesi aktif: tidak perlu signInWithPassword lagi');
  assert.equal(ctx.statusText(), 'Akun dan data di server telah dihapus. Antrean lokal dipertahankan untuk pemulihan.');
});

test('standalone §4: tanpa sesi + jalur password lama → signInWithPassword dulu, lalu invoke password', async () => {
  const ctx = loadDeletePage({ session: null, user: null });
  await ctx.flush();
  assert.equal(ctx.isHidden('googleLoginBox'), false, 'tombol Masuk dengan Google tampil saat tanpa sesi');
  ctx.setInput('delEmail', 'email@example.com');
  ctx.setInput('delPass', 'KataSandi#1');
  ctx.setInput('delConfirm', 'HAPUS');
  await ctx.submitForm();
  assert.deepEqual(ctx.signInCalls, [{ email: 'email@example.com', password: 'KataSandi#1' }]);
  assert.deepEqual(ctx.invokeCalls, [
    { fnName: 'delete-account', body: { confirmation: 'HAPUS', password: 'KataSandi#1' } },
  ]);
  assert.deepEqual(ctx.oauthCalls, []);
});

test('standalone §4: tanpa sesi → klik "Masuk dengan Google" → signInWithOAuth (select_account), tanpa penanda hapus', async () => {
  const ctx = loadDeletePage({ session: null, user: null });
  await ctx.flush();
  await ctx.elements.googleLoginBtn.click();
  assert.equal(ctx.oauthCalls.length, 1);
  assert.equal(ctx.oauthCalls[0].provider, 'google');
  assert.equal(ctx.oauthCalls[0].options.redirectTo, 'https://example.com/delete-account.html');
  assert.equal(ctx.oauthCalls[0].options.queryParams.prompt, 'select_account');
  assert.equal(ctx.sessionStorage.getItem('mk_delete_account_google_pending_v1'), null, 'ini hanya login, bukan penghapusan');
  assert.deepEqual(ctx.invokeCalls, []);
});

test('standalone §4: batal — HAPUS tidak diketik di jalur reauth → tidak ada OAuth, tidak ada penanda', async () => {
  const ctx = loadDeletePage({ session: staleGoogleSession(), user: googleUser });
  await ctx.flush();
  ctx.setInput('delConfirm', '');
  await ctx.submitForm();
  assert.match(ctx.statusText(), /Ketik HAPUS terlebih dahulu/);
  assert.deepEqual(ctx.oauthCalls, []);
  assert.equal(ctx.sessionStorage.getItem('mk_delete_account_google_pending_v1'), null);
  assert.deepEqual(ctx.invokeCalls, []);
});

test('standalone §4: SIGNED_IN setelah muat menerapkan jalur Google (callback belakangan / kembali dari Google)', async () => {
  const ctx = loadDeletePage({ session: null, user: null });
  await ctx.flush();
  assert.equal(ctx.authCallbacks.length, 1);
  assert.equal(ctx.isHidden('googleLoginBox'), false, 'tanpa sesi: tombol Masuk dengan Google tampil');
  // Sesi Google segar kini tersedia (mis. supabase-js selesai
  // memulihkan sesi dari URL setelah kembali dari Google) → event
  // SIGNED_IN menerapkan jalur Google-only. getUser stub mengembalikan
  // state.user (null di sini) → fallback ke sess.user (googleUser).
  ctx.setSession(freshGoogleSession(googleJwt({})));
  await ctx.authCallbacks[0]('SIGNED_IN');
  await ctx.flush();
  assert.equal(ctx.isHidden('passFields'), true);
  assert.equal(ctx.isHidden('sessionBanner'), false);
  assert.equal(ctx.isHidden('emailFields'), true);
  assert.equal(ctx.isHidden('googleLoginBox'), true);
  assert.equal(ctx.elements.delSubmitBtn.textContent, 'Hapus Akun Saya Secara Permanen');
  // Guard sekali-jalan: SIGNED_IN kedua tidak mengubah mode lagi.
  ctx.setSession(staleGoogleSession());
  await ctx.authCallbacks[0]('SIGNED_IN');
  await ctx.flush();
  assert.equal(ctx.elements.delSubmitBtn.textContent, 'Hapus Akun Saya Secara Permanen');
});
