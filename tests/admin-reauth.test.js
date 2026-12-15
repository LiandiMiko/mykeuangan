const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto, createHash } = require('node:crypto');
const { stripTypeScriptTypes } = require('node:module');

// Gelombang 6 update besar — re-auth segar operasi admin destruktif.
// Handler Edge Function asli dijalankan di vm dengan fake Supabase
// (pola tests/wave3-edge-functions.test.js + tests/webauthn.test.js):
// bukti diterbitkan admin-reauth (password/OAuth) dan webauthn
// (assertion DER asli), dikonsumsi admin-user-ops/admin-password.
// Ini bukti mock/demo lokal — Edge Function + migrasi TIDAK
// diterapkan ke produksi dari sini.

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const TARGET_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_ID = '33333333-3333-4333-8333-333333333333';
const ORIGIN = 'https://example.com';
const sha256Hex = (t) => createHash('sha256').update(t).digest('hex');
const plain = (v) => JSON.parse(JSON.stringify(v));

function createFakeDb(seed = {}) {
  const tables = {};
  for (const [name, rows] of Object.entries(seed)) tables[name] = rows.map((r) => ({ ...r }));
  const calls = { inserts: [], updates: [], deletes: [], rpc: [] };
  let idCounter = 1;
  const state = {
    tables, calls,
    updateUserByIdCalls: [], deleteUserCalls: [], signOutCalls: [],
    authGetUser: async (token) => {
      if (token === 'admin-token') return { data: { user: { id: ADMIN_ID, email: 'admin@example.com', app_metadata: { providers: ['email'] } } }, error: null };
      if (token === 'google-admin-token') return { data: { user: { id: ADMIN_ID, email: 'admin@example.com', app_metadata: { providers: ['google'] } } }, error: null };
      if (token === 'user-token') return { data: { user: { id: OTHER_ID, email: 'user@example.com', app_metadata: { providers: ['email'] } } }, error: null };
      if (String(token).startsWith('oauth-jwt')) {
        return { data: { user: { id: ADMIN_ID, email: 'admin@example.com', app_metadata: { providers: ['google'] } } }, error: null };
      }
      return { data: { user: null }, error: { message: 'invalid token' } };
    },
  };
  const match = (row, filters) => filters.every(([op, col, val]) => {
    const v = row[col];
    if (op === 'eq') return String(v) === String(val);
    if (op === 'neq') return String(v) !== String(val);
    if (op === 'gte') return v >= val;
    if (op === 'gt') return v > val;
    if (op === 'is') return val === null ? v == null : v === val;
    return true;
  });
  class Builder {
    constructor(table) { this.table = table; this.filters = []; this.op = null; this.payload = null; this.limitN = null; }
    select() { return this; }
    eq(c, v) { this.filters.push(['eq', c, v]); return this; }
    neq(c, v) { this.filters.push(['neq', c, v]); return this; }
    gte(c, v) { this.filters.push(['gte', c, v]); return this; }
    gt(c, v) { this.filters.push(['gt', c, v]); return this; }
    is(c, v) { this.filters.push(['is', c, v]); return this; }
    limit(n) { this.limitN = n; return this; }
    insert(rows) { this.op = 'insert'; this.payload = rows; return this; }
    update(patch) { this.op = 'update'; this.payload = patch; return this; }
    delete() { this.op = 'delete'; return this; }
    async maybeSingle() { const r = await this._exec(); return { data: (r.data || [])[0] ?? null, error: r.error }; }
    then(res, rej) { return this._exec().then(res, rej); }
    _exec() {
      const table = (tables[this.table] = tables[this.table] || []);
      let rows = table.filter((r) => match(r, this.filters));
      if (this.op === 'insert') {
        const list = (Array.isArray(this.payload) ? this.payload : [this.payload]).map((r) => {
          const row = { ...r };
          if (row.id == null) row.id = `gen-${idCounter++}`;
          if (row.created_at == null) row.created_at = new Date().toISOString();
          if (this.table === 'admin_reauth_proofs' && row.used_at === undefined) row.used_at = null;
          return row;
        });
        table.push(...list);
        calls.inserts.push({ table: this.table, rows: plain(list) });
        return Promise.resolve({ data: list, error: null });
      }
      if (this.op === 'update') {
        rows.forEach((r) => Object.assign(r, this.payload));
        calls.updates.push({ table: this.table, patch: plain(this.payload) });
        return Promise.resolve({ data: rows, error: null });
      }
      if (this.op === 'delete') {
        tables[this.table] = table.filter((r) => !match(r, this.filters));
        calls.deletes.push({ table: this.table, rows: plain(rows) });
        return Promise.resolve({ data: rows, error: null });
      }
      if (this.limitN !== null) rows = rows.slice(0, this.limitN);
      return Promise.resolve({ data: rows, error: null });
    }
  }
  function makeClient(label) {
    return {
      from: (table) => new Builder(table),
      rpc: async (fn, args) => {
        calls.rpc.push({ fn, args: plain(args || {}), via: label });
        return { data: fn === 'admin_revoke_user_sessions' ? 1 : null, error: null };
      },
      auth: {
        getUser: (token) => state.authGetUser(token),
        signInWithPassword: async ({ email, password }) => (
          email === 'admin@example.com' && password === 'Admin#2026!'
            ? { data: { user: { id: ADMIN_ID } }, error: null }
            : { data: { user: null }, error: { message: 'Invalid login credentials' } }
        ),
        signOut: async (opts) => { state.signOutCalls.push(plain(opts || {})); return { error: null }; },
        admin: {
          updateUserById: async (id, attrs) => { state.updateUserByIdCalls.push({ id, attrs: plain(attrs) }); return { data: { user: { id } }, error: null }; },
          deleteUser: async (id) => { state.deleteUserCalls.push(id); return { data: {}, error: null }; },
        },
      },
    };
  }
  return { state, makeClient };
}

function loadFunction(db, relPath) {
  const envMap = new Map(Object.entries({
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    ALLOWED_ORIGIN: ORIGIN,
  }));
  const registry = {};
  const sandbox = {
    console,
    Deno: { env: { get: (k) => envMap.get(k) } },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '' }),
    crypto: webcrypto,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    TextEncoder, TextDecoder, AbortSignal, Request, Response, Headers, URL,
    setTimeout, clearTimeout,
    __deps: { supabase: { createClient: (_url, key) => db.makeClient(key === 'service-key' ? 'service' : 'anon') } },
    __mods: registry,
    __captureServe: (fn) => { sandbox.__handler = fn; },
    __handler: null,
  };
  sandbox.window = sandbox;
  let js = stripTypeScriptTypes(fs.readFileSync(relPath, 'utf8'), { mode: 'strip' });
  js = js.replace(/await import\(['"]npm:[^'"]+['"]\)/g, '__deps.supabase');
  js = js.replace(/import\s*\{([\s\S]*?)\}\s*from\s*['"]npm:[^'"]+['"];?/g,
    (_m, names) => `const { ${names.split(',').map((s) => s.trim()).filter(Boolean).join(', ')} } = __deps.supabase;`);
  // B3: import helper bersama ../_shared/ di-inline dari file aslinya
  // (kode nyata, bukan stub) supaya harness vm tetap menguji perilaku asli.
  js = js.replace(/import\s*\{[\s\S]*?\}\s*from\s*['"]\.\.\/_shared\/supabase-key-from-env\.ts['"];?/g,
    () => stripTypeScriptTypes(
      fs.readFileSync('supabase/functions/_shared/supabase-key-from-env.ts', 'utf8'),
      { mode: 'strip' }).replace(/^export\s+/gm, ''));
  js = js.replace(/Deno\.serve\(/g, '__captureServe(');
  js = js.replace(/if \(typeof Deno !== 'undefined'\) \{\s*__captureServe\(handleRequest\);\s*\}/,
    '__captureServe(handleRequest);');
  const exported = [...js.matchAll(/export\s+(?:const|let|var|async function|function)\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]);
  js = js.replace(/export\s+(const|let|var|async function|function)\s/g, '$1 ');
  js += `\n__mods['./index'] = { ${exported.join(', ')} };`;
  vm.runInNewContext(js, sandbox, { filename: relPath });
  assert.ok(sandbox.__handler, `handler ${relPath} harus tertangkap`);
  return { mod: sandbox.__mods['./index'], handler: sandbox.__handler };
}

async function post(handler, token, body) {
  const req = new Request('https://example.supabase.co/functions/v1/x', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, origin: ORIGIN },
    body: JSON.stringify(body),
  });
  const res = await handler(req);
  let parsed = null;
  try { parsed = await res.json(); } catch (_) { parsed = null; }
  return { status: res.status, body: parsed };
}

function seedDb(extra = {}) {
  return createFakeDb({
    profiles: [
      { id: ADMIN_ID, email: 'admin@example.com', role: 'admin', status: 'active' },
      { id: TARGET_ID, email: 'korban@example.com', role: 'user', status: 'active' },
      { id: OTHER_ID, email: 'user@example.com', role: 'user', status: 'active' },
    ],
    telegram_chats: [{ chat_id: 111, user_id: TARGET_ID }],
    ...extra,
  });
}

function oauthJwt(amrAgeSeconds) {
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({
    sub: ADMIN_ID, iat: now - amrAgeSeconds,
    amr: [{ method: 'oauth', timestamp: now - amrAgeSeconds }],
  })).toString('base64url');
  return `oauth-jwt.${payload}.sig`;
}

/* ================= penerbitan bukti (admin-reauth) ================= */

test('G6 binding: detail wajib cocok varian aksi', () => {
  const { mod } = loadFunction(seedDb(), 'supabase/functions/admin-reauth/index.ts');
  assert.equal(mod.isValidReauthBinding('delete_user', TARGET_ID, ''), true);
  assert.equal(mod.isValidReauthBinding('delete_user', TARGET_ID, 'admin'), false);
  assert.equal(mod.isValidReauthBinding('set_user_role', TARGET_ID, 'admin'), true);
  assert.equal(mod.isValidReauthBinding('set_user_role', TARGET_ID, 'superadmin'), false);
  assert.equal(mod.isValidReauthBinding('set_user_status', TARGET_ID, 'suspended'), true);
  assert.equal(mod.isValidReauthBinding('reset_password', TARGET_ID, sha256Hex('Baru#2026!')), true);
  assert.equal(mod.isValidReauthBinding('reset_password', TARGET_ID, 'Baru#2026!'), false,
    'password mentah tidak boleh jadi detail — hanya hash');
  assert.equal(mod.isValidReauthBinding('hapus_semua', TARGET_ID, ''), false);
  assert.equal(mod.isValidReauthBinding('delete_user', 'bukan-uuid', ''), false);
  assert.equal(mod.REAUTH_PROOF_TTL_MS, 5 * 60 * 1000);
  assert.equal(mod.isReauthLockedOut(4), false);
  assert.equal(mod.isReauthLockedOut(5), true);
});

test('G6 issue password benar: token sekali tampil, hanya hash tersimpan, terikat aksi+target+detail', async () => {
  const db = seedDb();
  const { handler } = loadFunction(db, 'supabase/functions/admin-reauth/index.ts');
  const res = await post(handler, 'admin-token', {
    action: 'issue', adminAction: 'set_user_role', targetUserId: TARGET_ID,
    detail: 'admin', method: 'password', password: 'Admin#2026!',
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(res.body.reauthToken.length >= 40);
  const proofs = db.state.tables.admin_reauth_proofs;
  assert.equal(proofs.length, 1);
  assert.equal(proofs[0].token_hash, sha256Hex(res.body.reauthToken));
  assert.notEqual(proofs[0].token_hash, res.body.reauthToken);
  assert.equal(proofs[0].actor_user_id, ADMIN_ID);
  assert.equal(proofs[0].action, 'set_user_role');
  assert.equal(proofs[0].target_user_id, TARGET_ID);
  assert.equal(proofs[0].detail, sha256Hex('admin:' + ADMIN_ID + ':service-key'),
    'detail tersimpan ber-pepper, bukan mentah');
  assert.equal(proofs[0].method, 'password');
  const ttl = new Date(proofs[0].expires_at).getTime() - Date.now();
  assert.ok(ttl > 4 * 60 * 1000 && ttl <= 5 * 60 * 1000, 'TTL bukti 5 menit');
  assert.deepEqual(db.state.signOutCalls, [{ scope: 'local' }],
    'sesi segar hasil verifikasi dicabut lokal, sesi lain tidak disentuh');
  assert.equal(db.state.tables.admin_reauth_attempts[0].success, true);
});

test('G6 issue password salah: 401 generik + percobaan & audit reauth_failed; non-admin 403; binding rusak 400', async () => {
  const db = seedDb();
  const { handler } = loadFunction(db, 'supabase/functions/admin-reauth/index.ts');
  const wrong = await post(handler, 'admin-token', {
    action: 'issue', adminAction: 'delete_user', targetUserId: TARGET_ID,
    detail: '', method: 'password', password: 'Salah#2026!',
  });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.body.code, 'reauth_failed');
  assert.ok(!/password salah|tidak cocok/i.test(wrong.body.error), 'pesan tidak membocorkan cek mana yang gagal');
  assert.equal((db.state.tables.admin_reauth_proofs || []).length, 0);
  assert.equal(db.state.tables.admin_reauth_attempts[0].success, false);
  const audit = db.state.calls.rpc.find((r) => r.fn === 'admin_log_action');
  assert.equal(audit.args.p_action, 'reauth_failed');
  assert.equal(audit.args.p_actor_user_id, ADMIN_ID);

  const nonAdmin = await post(handler, 'user-token', {
    action: 'issue', adminAction: 'delete_user', targetUserId: TARGET_ID,
    detail: '', method: 'password', password: 'Admin#2026!',
  });
  assert.equal(nonAdmin.status, 403);

  const badBinding = await post(handler, 'admin-token', {
    action: 'issue', adminAction: 'set_user_role', targetUserId: TARGET_ID,
    detail: '', method: 'password', password: 'Admin#2026!',
  });
  assert.equal(badBinding.status, 400);
});

test('G6 lockout: 5 gagal/15 menit -> 429 walau password benar, jendela tidak diperpanjang', async () => {
  const failures = Array.from({ length: 5 }, () => ({
    actor_user_id: ADMIN_ID, method: 'password', success: false,
    action: 'delete_user', target_user_id: TARGET_ID,
    created_at: new Date(Date.now() - 60 * 1000).toISOString(),
  }));
  const db = seedDb({ admin_reauth_attempts: failures });
  const { handler } = loadFunction(db, 'supabase/functions/admin-reauth/index.ts');
  const res = await post(handler, 'admin-token', {
    action: 'issue', adminAction: 'delete_user', targetUserId: TARGET_ID,
    detail: '', method: 'password', password: 'Admin#2026!',
  });
  assert.equal(res.status, 429);
  assert.equal(res.body.code, 'reauth_locked');
  assert.equal(db.state.tables.admin_reauth_attempts.length, 5,
    'percobaan saat terkunci tidak dicatat — kunci tidak permanen/memanjan');
  const status = await post(handler, 'admin-token', { action: 'status' });
  assert.equal(status.body.lockedOut, true);
  assert.equal(status.body.hasPassword, true);
});

test('G6 OAuth: admin Google-only token segar lolos; basi ditolak; akun ber-password tidak bisa jalan pintas OAuth', async () => {
  const db = seedDb();
  const { handler } = loadFunction(db, 'supabase/functions/admin-reauth/index.ts');
  const fresh = await post(handler, 'google-admin-token', {
    action: 'issue', adminAction: 'unlink_telegram', targetUserId: TARGET_ID,
    detail: '', method: 'oauth', oauth_token: oauthJwt(60),
  });
  assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
  assert.equal(db.state.tables.admin_reauth_proofs[0].method, 'oauth');

  const stale = await post(handler, 'google-admin-token', {
    action: 'issue', adminAction: 'unlink_telegram', targetUserId: TARGET_ID,
    detail: '', method: 'oauth', oauth_token: oauthJwt(3600),
  });
  assert.equal(stale.status, 401);

  const shortcut = await post(handler, 'admin-token', {
    action: 'issue', adminAction: 'unlink_telegram', targetUserId: TARGET_ID,
    detail: '', method: 'oauth', oauth_token: oauthJwt(60),
  });
  assert.equal(shortcut.status, 401, 'akun email/password wajib password/passkey');
});

/* ================= konsumsi bukti (fungsi operasi) ================= */

async function issueProof(db, adminAction, detail) {
  const { handler } = loadFunction(db, 'supabase/functions/admin-reauth/index.ts');
  const res = await post(handler, 'admin-token', {
    action: 'issue', adminAction, targetUserId: TARGET_ID, detail,
    method: 'password', password: 'Admin#2026!',
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.reauthToken;
}

test('G6 admin-user-ops tanpa bukti: 401 reauth_required, tidak ada mutasi (sesi lama saja tidak cukup)', async () => {
  const db = seedDb();
  const { handler } = loadFunction(db, 'supabase/functions/admin-user-ops/index.ts');
  for (const body of [
    { action: 'set_user_role', userId: TARGET_ID, role: 'admin' },
    { action: 'set_user_status', userId: TARGET_ID, status: 'suspended' },
    { action: 'unlink_telegram', userId: TARGET_ID },
    { action: 'delete_user', userId: TARGET_ID, confirmation: 'HAPUS' },
  ]) {
    const res = await post(handler, 'admin-token', body);
    assert.equal(res.status, 401, body.action);
    assert.equal(res.body.code, 'reauth_required');
  }
  const target = db.state.tables.profiles.find((p) => p.id === TARGET_ID);
  assert.equal(target.role, 'user');
  assert.equal(target.status, 'active');
  assert.equal(db.state.tables.telegram_chats.length, 1);
  assert.equal(db.state.deleteUserCalls.length, 0);
});

test('G6 bukti kedaluwarsa / beda target / beda detail / replay: semua ditolak generik yang sama', async () => {
  const db = seedDb();
  const token = await issueProof(db, 'set_user_role', 'admin');
  const { handler } = loadFunction(db, 'supabase/functions/admin-user-ops/index.ts');

  // Beda detail: bukti role->admin dipakai role->user.
  let res = await post(handler, 'admin-token', {
    action: 'set_user_role', userId: TARGET_ID, role: 'user', reauthToken: token,
  });
  assert.equal(res.status, 401);
  assert.equal(res.body.code, 'reauth_required');

  // Beda target.
  res = await post(handler, 'admin-token', {
    action: 'set_user_role', userId: OTHER_ID, role: 'admin', reauthToken: token,
  });
  assert.equal(res.status, 401);

  // Pemakaian benar lolos sekali...
  res = await post(handler, 'admin-token', {
    action: 'set_user_role', userId: TARGET_ID, role: 'admin', reauthToken: token,
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(db.state.tables.profiles.find((p) => p.id === TARGET_ID).role, 'admin');
  const audit = db.state.calls.rpc.find((r) => r.args.p_action === 'role_admin');
  assert.equal(audit.args.p_details.reauth_method, 'password');

  // ...replay token yang sama ditolak.
  res = await post(handler, 'admin-token', {
    action: 'set_user_role', userId: TARGET_ID, role: 'admin', reauthToken: token,
  });
  assert.equal(res.status, 401, 'bukti sekali pakai');

  // Kedaluwarsa.
  const token2 = await issueProof(db, 'set_user_status', 'suspended');
  db.state.tables.admin_reauth_proofs.at(-1).expires_at = new Date(Date.now() - 1000).toISOString();
  res = await post(handler, 'admin-token', {
    action: 'set_user_status', userId: TARGET_ID, status: 'suspended', reauthToken: token2,
  });
  assert.equal(res.status, 401, 'bukti kedaluwarsa ditolak');
  assert.equal(db.state.tables.profiles.find((p) => p.id === TARGET_ID).status, 'active');
});

test('G6 non-admin tetap 403 walau memegang token bukti admin', async () => {
  const db = seedDb();
  const token = await issueProof(db, 'delete_user', '');
  const { handler } = loadFunction(db, 'supabase/functions/admin-user-ops/index.ts');
  const res = await post(handler, 'user-token', {
    action: 'delete_user', userId: TARGET_ID, confirmation: 'HAPUS', reauthToken: token,
  });
  assert.equal(res.status, 403);
  assert.equal(db.state.deleteUserCalls.length, 0);
  assert.equal(db.state.tables.admin_reauth_proofs[0].used_at, null,
    'bukti tidak terbakar oleh penolakan otorisasi');
});

test('G6 admin-password: bukti terikat hash password baru; tanpa/beda bukti ditolak, benar lolos + audit metode', async () => {
  const db = seedDb();
  const { handler } = loadFunction(db, 'supabase/functions/admin-password/index.ts');
  let res = await post(handler, 'admin-token', { userId: TARGET_ID, password: 'Kuat#2026!' });
  assert.equal(res.status, 401);
  assert.equal(res.body.code, 'reauth_required');
  assert.equal(db.state.updateUserByIdCalls.length, 0);

  const token = await issueProof(db, 'reset_password', sha256Hex('Lain#2026!'));
  res = await post(handler, 'admin-token', { userId: TARGET_ID, password: 'Kuat#2026!', reauthToken: token });
  assert.equal(res.status, 401, 'bukti untuk password lain tidak bisa menukar password');
  assert.equal(db.state.updateUserByIdCalls.length, 0);

  const token2 = await issueProof(db, 'reset_password', sha256Hex('Kuat#2026!'));
  res = await post(handler, 'admin-token', { userId: TARGET_ID, password: 'Kuat#2026!', reauthToken: token2 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(db.state.updateUserByIdCalls.length, 1);
  const audit = db.state.calls.rpc.find((r) => r.args.p_action === 'reset_password');
  assert.equal(audit.args.p_details.reauth_method, 'password');
});

/* ================= jalur passkey (webauthn) ================= */

function b64url(bytes) {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function p1363ToDer(rawSig) {
  const enc = (v) => {
    let start = 0;
    while (start < v.length - 1 && v[start] === 0x00) start++;
    const bytes = Array.from(v.slice(start));
    if (bytes[0] & 0x80) bytes.unshift(0x00);
    return [0x02, bytes.length, ...bytes];
  };
  const body = [...enc(rawSig.slice(0, 32)), ...enc(rawSig.slice(32, 64))];
  return new Uint8Array([0x30, body.length, ...body]);
}
async function makeAssertion(pair, challenge, counter) {
  const rpHash = new Uint8Array(await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode('example.com')));
  const authData = new Uint8Array(37);
  authData.set(rpHash, 0);
  authData[32] = 0x05; // UP + UV
  authData[36] = counter;
  const clientData = new TextEncoder().encode(JSON.stringify({
    type: 'webauthn.get', challenge, origin: ORIGIN,
  }));
  const clientHash = new Uint8Array(await webcrypto.subtle.digest('SHA-256', clientData));
  const signed = new Uint8Array(authData.length + clientHash.length);
  signed.set(authData, 0);
  signed.set(clientHash, authData.length);
  const p1363 = new Uint8Array(await webcrypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, signed));
  return { authData, clientData, signature: p1363ToDer(p1363) };
}

test('G6 webauthn admin_reauth: begin terikat + assertion DER asli menerbitkan bukti; tanda tangan rusak tercatat gagal', async () => {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await webcrypto.subtle.exportKey('jwk', pair.publicKey);
  const credIdB64 = b64url(new TextEncoder().encode('cred-admin-1'));
  const db = seedDb({
    webauthn_credentials: [{
      user_id: ADMIN_ID, credential_id: credIdB64,
      public_key: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, counter: 0,
    }],
    webauthn_challenges: [],
  });
  const { handler } = loadFunction(db, 'supabase/functions/webauthn/index.ts');

  const nonAdmin = await post(handler, 'user-token', {
    action: 'begin', purpose: 'admin_reauth', adminAction: 'delete_user',
    targetUserId: TARGET_ID, detail: '',
  });
  assert.equal(nonAdmin.status, 403);

  const badBinding = await post(handler, 'admin-token', {
    action: 'begin', purpose: 'admin_reauth', adminAction: 'set_user_role',
    targetUserId: TARGET_ID, detail: '',
  });
  assert.equal(badBinding.status, 400);

  const begun = await post(handler, 'admin-token', {
    action: 'begin', purpose: 'admin_reauth', adminAction: 'delete_user',
    targetUserId: TARGET_ID, detail: '',
  });
  assert.equal(begun.status, 200, JSON.stringify(begun.body));
  const challengeRow = db.state.tables.webauthn_challenges.at(-1);
  assert.equal(challengeRow.admin_action, 'delete_user');
  assert.equal(challengeRow.target_user_id, TARGET_ID);

  const assertion = await makeAssertion(pair, begun.body.challenge, 1);
  const done = await post(handler, 'admin-token', {
    action: 'finish-assertion', purpose: 'admin_reauth', credentialId: credIdB64,
    clientDataJSON: b64url(assertion.clientData),
    authenticatorData: b64url(assertion.authData),
    signature: b64url(assertion.signature),
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.ok(done.body.reauthToken);
  const proof = db.state.tables.admin_reauth_proofs.at(-1);
  assert.equal(proof.method, 'webauthn');
  assert.equal(proof.action, 'delete_user');
  assert.equal(proof.token_hash, sha256Hex(done.body.reauthToken));

  // Bukti passkey benar-benar bisa dikonsumsi operasi destruktif.
  const ops = loadFunction(db, 'supabase/functions/admin-user-ops/index.ts').handler;
  const del = await post(ops, 'admin-token', {
    action: 'delete_user', userId: TARGET_ID, confirmation: 'HAPUS',
    reauthToken: done.body.reauthToken,
  });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.deepEqual(db.state.deleteUserCalls, [TARGET_ID]);

  // Tanda tangan rusak: ditolak + percobaan gagal tercatat (rate-limit).
  const begun2 = await post(handler, 'admin-token', {
    action: 'begin', purpose: 'admin_reauth', adminAction: 'unlink_telegram',
    targetUserId: OTHER_ID, detail: '',
  });
  const bad = await makeAssertion(pair, begun2.body.challenge, 2);
  bad.signature[10] ^= 0xff;
  const rejected = await post(handler, 'admin-token', {
    action: 'finish-assertion', purpose: 'admin_reauth', credentialId: credIdB64,
    clientDataJSON: b64url(bad.clientData),
    authenticatorData: b64url(bad.authData),
    signature: b64url(bad.signature),
  });
  assert.equal(rejected.status, 400);
  const attempts = db.state.tables.admin_reauth_attempts;
  assert.equal(attempts.at(-1).success, false);
  assert.equal(attempts.at(-1).method, 'webauthn');
});

/* ================= migrasi + klien + config ================= */

test('G6 migrasi: tabel deny-all, ikatan challenge, allowlist audit, bypass RPC ditutup', () => {
  const sql = fs.readFileSync('supabase/migrations/20261208040000_admin_reauth.sql', 'utf8');
  assert.match(sql, /create table if not exists public\.admin_reauth_proofs/);
  assert.match(sql, /create table if not exists public\.admin_reauth_attempts/);
  assert.match(sql, /token_hash text not null unique/);
  assert.doesNotMatch(sql, /proof_token|raw_token/, 'hanya hash yang disimpan');
  assert.match(sql, /revoke all on table public\.admin_reauth_proofs from public, anon, authenticated/);
  assert.match(sql, /revoke all on table public\.admin_reauth_attempts from public, anon, authenticated/);
  assert.match(sql, /purpose in \('enrollment', 'assertion', 'admin_reauth'\)/);
  assert.match(sql, /webauthn_challenges_admin_binding_check/);
  assert.match(sql, /reauth_failed\|reauth_lockout/);
  assert.match(sql, /revoke all on function public\.admin_unlink_user_telegram\(uuid\) from public, anon, authenticated/);
  assert.match(sql, /revoke all on function public\.admin_log_action\(text, uuid, text, jsonb, uuid, text\) from public, anon, authenticated/);
  for (const action of ['delete_user', 'set_user_role', 'set_user_status', 'unlink_telegram', 'reset_password']) {
    assert.ok(sql.includes(`'${action}'`), `allowlist aksi ${action}`);
  }
});

test('G6 klien: modal menyebut aksi+target, 5 operasi membawa token, fallback RPC unlink hilang, copy ID+EN', () => {
  const ui = fs.readFileSync('web/ui-admin.js', 'utf8');
  assert.match(ui, /promptAdminReauth/);
  assert.match(ui, /adm\.reauth_action_' \+ opts\.adminAction/);
  assert.match(ui, /escapeHtmlJS\(opts\.email \|\| opts\.uid\)/);
  assert.match(ui, /admin-reauth-passkey/);
  assert.match(ui, /reauth_passkey_failed/, 'passkey gagal -> cadangan password, modal tidak tertutup paksa');
  for (const action of ['delete_user', 'set_user_role', 'set_user_status', 'unlink_telegram', 'reset_password']) {
    assert.ok(ui.includes(`adminAction: '${action}'`), `wiring modal ${action}`);
  }
  assert.match(ui, /sha256HexClient\(password\)/, 'detail reset = hash password baru');

  const api = fs.readFileSync('web/supabase-admin.js', 'utf8');
  assert.doesNotMatch(api, /rpc\('admin_unlink_user_telegram'/, 'fallback bypass re-auth dihapus');
  assert.doesNotMatch(api, /rpc\('admin_log_action'/, 'klien tidak mencatat audit sendiri');
  assert.match(api, /invokeEdgeFunction\('admin-reauth', \{ action: 'status' \}/);
  assert.equal((api.match(/reauthToken/g) || []).length >= 10, true);

  const nativeUx = fs.readFileSync('web/ui-feat-native-ux.js', 'utf8');
  assert.match(nativeUx, /adminReauthWithWebAuthn/);
  assert.match(nativeUx, /purpose: 'admin_reauth'/);

  const i18n = fs.readFileSync('src/i18n.html', 'utf8');
  for (const key of ['adm.reauth_title', 'adm.reauth_body', 'adm.reauth_why',
    'adm.reauth_confirm', 'adm.reauth_passkey', 'adm.reauth_passkey_failed',
    'adm.reauth_locked', 'adm.reauth_google_only']) {
    assert.equal(i18n.split(`'${key}':`).length - 1, 2, `${key} ada ID + EN`);
  }

  const config = fs.readFileSync('supabase/config.toml', 'utf8');
  assert.match(config, /\[functions\.admin-reauth\]\nverify_jwt = true/);
  assert.match(config, /\[functions\.admin-user-ops\]\nverify_jwt = true/);
  assert.match(config, /\[functions\.admin-password\]\nverify_jwt = true/);
  assert.match(config, /\[functions\.webauthn\]\nverify_jwt = true/);
});
