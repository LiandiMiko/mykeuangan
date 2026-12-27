// Gelombang 1 v3.27: batas percobaan password di Edge Function
// delete-account (5 gagal / 15 menit per pengguna, sama dengan
// admin-reauth). Handler asli dijalankan di vm (stripTypeScriptTypes)
// dengan fake Supabase yang meniru RPC migrasi 20261227090100;
// perilaku SQL aslinya dikunci tests/sql/delete-account-password-attempts-regression.sql.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const { stripTypeScriptTypes } = require('node:module');

const USER_ID = '44444444-4444-4444-8444-444444444444';
const EMAIL = 'pemilik@example.com';
const PASSWORD = 'Benar#2026!';
const ORIGIN = 'https://example.com';
const fnSource = fs.readFileSync('supabase/functions/delete-account/index.ts', 'utf8');
const migrationSql = fs.readFileSync(
  'supabase/migrations/20261227090100_delete_account_password_attempts.sql', 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));

function createFakeDb({ profiles, rpcOverride } = {}) {
  const tables = {
    profiles: (profiles || [{ id: USER_ID, role: 'user', status: 'active', password_changed_at: null }])
      .map((r) => ({ ...r })),
    telegram_bots: [],
    transaction_attachments: [],
  };
  const state = {
    tables,
    now: Date.now(),
    failures: [],
    rpcCalls: [],
    signInCalls: [],
    deleteUserCalls: [],
  };
  const WINDOW_MS = 15 * 60 * 1000;
  function fakeRpc(fn, args) {
    state.rpcCalls.push({ fn, args: plain(args || {}) });
    if (rpcOverride) {
      const r = rpcOverride(fn, args);
      if (r !== undefined) return r;
    }
    if (fn === 'delete_account_begin_password_attempt') {
      state.failures = state.failures.filter((f) => f.user_id !== args.p_user_id || f.at >= state.now - WINDOW_MS);
      const mine = state.failures.filter((f) => f.user_id === args.p_user_id)
        .sort((a, b) => b.at - a.at);
      if (mine.length >= 5) {
        const retry = Math.max(1, Math.ceil((mine[4].at + WINDOW_MS - state.now) / 1000));
        return { data: [{ allowed: false, retry_after_seconds: retry }], error: null };
      }
      state.failures.push({ user_id: args.p_user_id, at: state.now });
      return { data: [{ allowed: true, retry_after_seconds: 0 }], error: null };
    }
    if (fn === 'delete_account_clear_password_attempts') {
      state.failures = state.failures.filter((f) => f.user_id !== args.p_user_id);
      return { data: null, error: null };
    }
    return { data: null, error: null };
  }
  class Builder {
    constructor(table) { this.table = table; this.filters = []; this.limitN = null; }
    select() { return this; }
    eq(c, v) { this.filters.push(['eq', c, v]); return this; }
    neq(c, v) { this.filters.push(['neq', c, v]); return this; }
    limit(n) { this.limitN = n; return this; }
    async maybeSingle() { const r = await this._exec(); return { data: r.data[0] ?? null, error: null }; }
    then(res, rej) { return this._exec().then(res, rej); }
    _exec() {
      let rows = (tables[this.table] || []).filter((r) => this.filters.every(([op, c, v]) =>
        (op === 'eq' ? String(r[c]) === String(v) : String(r[c]) !== String(v))));
      if (this.limitN !== null) rows = rows.slice(0, this.limitN);
      return Promise.resolve({ data: rows, error: null });
    }
  }
  function makeClient() {
    return {
      from: (table) => new Builder(table),
      rpc: async (fn, args) => fakeRpc(fn, args),
      storage: { from: () => ({ remove: async () => ({ error: null }) }) },
      auth: {
        getUser: async (token) => (token === 'sesi-pemilik'
          ? { data: { user: { id: USER_ID, email: EMAIL, app_metadata: { providers: ['email'] } } }, error: null }
          : { data: { user: null }, error: { message: 'invalid token' } }),
        signInWithPassword: async ({ email, password }) => {
          state.signInCalls.push(email);
          return email === EMAIL && password === PASSWORD
            ? { data: { user: { id: USER_ID } }, error: null }
            : { data: { user: null }, error: { message: 'Invalid login credentials' } };
        },
        admin: {
          deleteUser: async (id) => { state.deleteUserCalls.push(id); return { data: {}, error: null }; },
        },
      },
    };
  }
  return { state, makeClient };
}

function loadDeleteAccount(db) {
  const envMap = new Map(Object.entries({
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    ALLOWED_ORIGIN: ORIGIN,
  }));
  const sandbox = {
    console: { ...console, error: () => {} },
    Deno: { env: { get: (k) => envMap.get(k) } },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' }),
    crypto: webcrypto,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    TextEncoder, TextDecoder, AbortSignal, Request, Response, Headers,
    setTimeout, clearTimeout,
    __deps: { supabase: { createClient: () => db.makeClient() } },
    __captureServe: (fn) => { sandbox.__handler = fn; },
    __handler: null,
  };
  sandbox.window = sandbox;
  let js = stripTypeScriptTypes(fnSource, { mode: 'strip' });
  js = js.replace(/import\s*\{([\s\S]*?)\}\s*from\s*['"]npm:[^'"]+['"];?/g,
    (_m, names) => `const { ${names.split(',').map((s) => s.trim()).filter(Boolean).join(', ')} } = __deps.supabase;`);
  js = js.replace(/import\s*\{[\s\S]*?\}\s*from\s*['"]\.\.\/_shared\/supabase-key-from-env\.ts['"];?/g,
    () => stripTypeScriptTypes(
      fs.readFileSync('supabase/functions/_shared/supabase-key-from-env.ts', 'utf8'),
      { mode: 'strip' }).replace(/^export\s+/gm, ''));
  js = js.replace(/Deno\.serve\(/g, '__captureServe(');
  vm.runInNewContext(js, sandbox, { filename: 'supabase/functions/delete-account/index.ts' });
  return sandbox.__handler;
}

async function call(handler, password) {
  const req = new Request('https://example.supabase.co/functions/v1/delete-account', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer sesi-pemilik', origin: ORIGIN },
    body: JSON.stringify({ confirmation: 'HAPUS', password }),
  });
  const res = await handler(req);
  return { status: res.status, json: await res.json() };
}

test('lockout: 5 password salah -> percobaan ke-6 429 walau password benar, signIn tidak dipanggil', async () => {
  const db = createFakeDb();
  const handler = loadDeleteAccount(db);
  for (let i = 0; i < 5; i++) {
    const r = await call(handler, `Salah#${i}`);
    assert.equal(r.status, 401);
    assert.equal(r.json.error, 'Kata sandi tidak valid.');
  }
  assert.equal(db.state.signInCalls.length, 5);
  const locked = await call(handler, PASSWORD);
  assert.equal(locked.status, 429);
  assert.equal(locked.json.code, 'delete_account_locked');
  assert.ok(locked.json.retry_after_seconds > 0 && locked.json.retry_after_seconds <= 900);
  assert.match(locked.json.error, /Coba lagi dalam \d+ menit/);
  assert.equal(db.state.signInCalls.length, 5, 'saat terkunci password tidak boleh dicoba');
  assert.deepEqual(db.state.deleteUserCalls, []);
  assert.equal(db.state.failures.length, 5, 'percobaan saat terkunci tidak memperpanjang jendela');
});

test('lockout: jendela 15 menit lewat -> boleh mencoba lagi dan password benar menghapus akun', async () => {
  const db = createFakeDb();
  const handler = loadDeleteAccount(db);
  for (let i = 0; i < 5; i++) await call(handler, 'Salah#x');
  db.state.now += 15 * 60 * 1000 + 1000;
  const r = await call(handler, PASSWORD);
  assert.equal(r.status, 200);
  assert.equal(r.json.success, true);
  assert.deepEqual(db.state.deleteUserCalls, [USER_ID]);
});

test('sukses membersihkan catatan: 4 gagal + benar -> clear RPC dipanggil, catatan kosong', async () => {
  const db = createFakeDb();
  const handler = loadDeleteAccount(db);
  for (let i = 0; i < 4; i++) await call(handler, 'Salah#y');
  assert.equal(db.state.failures.length, 4);
  const r = await call(handler, PASSWORD);
  assert.equal(r.status, 200);
  assert.equal(db.state.failures.length, 0);
  const fns = db.state.rpcCalls.map((c) => c.fn);
  assert.equal(fns.filter((f) => f === 'delete_account_begin_password_attempt').length, 5);
  assert.equal(fns.at(-1), 'delete_account_clear_password_attempts');
  assert.deepEqual(db.state.rpcCalls.at(-1).args, { p_user_id: USER_ID });
});

test('fail-closed: RPC error / bentuk tak dikenal / throw -> 500, password tidak dicoba, akun utuh', async () => {
  const variants = [
    () => ({ data: null, error: { code: 'PGRST202', message: 'missing' } }),
    () => ({ data: null, error: null }),
    () => ({ data: [{ allowed: 'ya' }], error: null }),
    () => { throw new Error('jaringan putus'); },
  ];
  for (const make of variants) {
    const db = createFakeDb({
      rpcOverride: (fn) => (fn === 'delete_account_begin_password_attempt' ? make() : undefined),
    });
    const handler = loadDeleteAccount(db);
    const r = await call(handler, PASSWORD);
    assert.equal(r.status, 500);
    assert.match(r.json.error, /tidak tersedia/);
    assert.equal(db.state.signInCalls.length, 0);
    assert.deepEqual(db.state.deleteUserCalls, []);
  }
});

test('bukan tebakan password: kosong / baru diganti tidak dicatat sebagai percobaan', async () => {
  const db = createFakeDb({
    profiles: [{ id: USER_ID, role: 'user', status: 'active', password_changed_at: new Date().toISOString() }],
  });
  const handler = loadDeleteAccount(db);
  const kosong = await call(handler, '');
  assert.equal(kosong.status, 401);
  const baru = await call(handler, PASSWORD);
  assert.equal(baru.status, 403);
  assert.equal(baru.json.code, 'password_recently_changed');
  assert.equal(db.state.rpcCalls.length, 0);
  assert.equal(db.state.signInCalls.length, 0);
});

test('guard statis: gerbang sebelum signInWithPassword, clear sesudahnya, verify_jwt tetap true', () => {
  const gateAt = fnSource.indexOf('readPasswordAttemptGate(adminClient, userId)');
  const signInAt = fnSource.indexOf('userClient.auth.signInWithPassword');
  const clearAt = fnSource.indexOf("'delete_account_clear_password_attempts'");
  assert.ok(gateAt > 0 && gateAt < signInAt && signInAt < clearAt);
  assert.ok(clearAt < fnSource.indexOf('adminClient.auth.admin.deleteUser(userId)'));
  const config = fs.readFileSync('supabase/config.toml', 'utf8');
  assert.match(config, /\[functions\.delete-account\]\r?\nverify_jwt = true/);
});

test('migrasi: tabel deny-all service_role saja, RPC definer + search_path kosong + kunci per pengguna', () => {
  const sql = migrationSql.replace(/--.*$/gm, '');
  assert.match(sql, /create table if not exists public\.delete_account_password_failures/);
  assert.match(sql, /references auth\.users \(id\) on delete cascade/);
  assert.match(sql, /alter table public\.delete_account_password_failures enable row level security/);
  assert.match(sql, /for all\s+using \(false\) with check \(false\)/);
  assert.match(sql, /revoke all on table public\.delete_account_password_failures\s+from public, anon, authenticated/);
  assert.doesNotMatch(sql, /grant [^;]* to (anon|authenticated)/);
  for (const fn of ['delete_account_begin_password_attempt', 'delete_account_clear_password_attempts']) {
    assert.match(sql, new RegExp(`revoke all on function public\\.${fn}\\(uuid\\)\\s+from public, anon, authenticated`));
    assert.match(sql, new RegExp(`grant execute on function public\\.${fn}\\(uuid\\)\\s+to service_role`));
  }
  assert.equal((sql.match(/security definer/g) || []).length, 2);
  assert.equal((sql.match(/set search_path = ''/g) || []).length, 2);
  assert.equal((sql.match(/pg_advisory_xact_lock/g) || []).length, 2);
  assert.match(sql, /v_window constant interval := interval '15 minutes'/);
  assert.match(sql, /v_max\s+constant int := 5/);
  assert.match(sql, /^begin;[\s\S]*commit;\s*$/m);
});
