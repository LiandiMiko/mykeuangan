// Gelombang 2 v3.28 (backend/DevOps/observability): tes eksekusi +
// struktural untuk webhook Telegram auth-first + batas body, job
// cron_watchdog, pencatat error klien, probe drift Edge Functions,
// ratchet deno check, migrasi/manifest/runner, dan workflow baru.
// SQL-nya sendiri dieksekusi di tests/sql/*-regression.sql (runner
// tests/sql/ci-run-release-migrations.sh, Postgres 17).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const { stripTypeScriptTypes } = require('node:module');
const { pathToFileURL } = require('node:url');

const read = (p) => fs.readFileSync(p, 'utf8');
const importScript = (rel) => import(pathToFileURL(path.resolve(rel)).href);

/* ---------- Harness Edge Function telegram-bot (pola wave5) ---------- */

function loadTsModule(sandbox, relPath) {
  let js = stripTypeScriptTypes(read(relPath), { mode: 'strip' });
  js = js.replace(/import\s*\{([\s\S]*?)\}\s*from\s*['"]npm:[^'"]+['"];?/g,
    (_m, names) => `const { ${names.split(',').map((s) => s.trim()).filter(Boolean).join(', ')} } = __deps.supabase;`);
  js = js.replace(/import\s*\{[^}]*\}\s*from\s*['"]\.\.\/_shared\/([\w-]+)\.ts['"];?/g,
    (_m, shared) => stripTypeScriptTypes(read(`supabase/functions/_shared/${shared}.ts`), { mode: 'strip' })
      .replace(/^export\s+/gm, ''));
  js = js.replace(/import\s*\{([\s\S]*?)\}\s*from\s*['"]\.\/([^'"]+)['"];?/g,
    (_m, names, mod) => `const { ${names.split(',').map((s) => s.trim()).filter(Boolean).join(', ')} } = __mods['./${mod}'];`);
  js = js.replace(/Deno\.serve\(/g, '__captureServe(');
  const exported = [...js.matchAll(/export\s+(?:const|let|var|async function|function)\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]);
  js = js.replace(/export\s+(const|let|var|async function|function)\s/g, '$1 ');
  const key = './' + relPath.split('/').pop();
  js += `\n__mods['${key}'] = { ${exported.join(', ')} };`;
  vm.runInNewContext(js, sandbox, { filename: relPath });
  return sandbox.__mods[key];
}

function createFakeDb(handlers = {}) {
  const calls = [];
  const builder = (table) => {
    const q = { table, op: 'select', cols: null, payload: null, filters: [] };
    const chain = {};
    for (const m of ['order', 'limit', 'range', 'lt', 'gt', 'gte', 'lte', 'neq', 'is', 'not']) {
      chain[m] = (...args) => { q.filters.push([m, ...args]); return chain; };
    }
    Object.assign(chain, {
      select: (cols) => { q.cols = cols; return chain; },
      insert: (p) => { q.op = 'insert'; q.payload = p; return chain; },
      update: (p) => { q.op = 'update'; q.payload = p; return chain; },
      upsert: (p) => { q.op = 'upsert'; q.payload = p; return chain; },
      delete: () => { q.op = 'delete'; return chain; },
      eq: (c, v) => { q.filters.push(['eq', c, v]); return chain; },
      in: (c, v) => { q.filters.push(['in', c, v]); return chain; },
      maybeSingle: () => { q.single = true; return chain; },
      single: () => { q.single = true; return chain; },
      then: (res, rej) => {
        calls.push(q);
        const h = handlers[table];
        return Promise.resolve(h ? h(q) : { data: null, error: null }).then(res, rej);
      },
    });
    return chain;
  };
  return {
    calls,
    from: (t) => builder(t),
    rpc: async (fn, args) => {
      calls.push({ rpc: fn, args });
      return handlers.rpc ? handlers.rpc(fn, args) : { data: null, error: null };
    },
    auth: { getUser: async (token) => (handlers.getUser ? handlers.getUser(token) : { data: { user: null } }) },
  };
}

function loadBot(db, fetchStub) {
  const registry = {};
  const env = new Map(Object.entries({
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    TELEGRAM_BOT_TOKEN: 'shared-token',
    TELEGRAM_WEBHOOK_SECRET: 'wh-secret',
    TELEGRAM_TOKEN_ENCRYPTION_KEY: 'enc-key-test-123',
    CRON_SECRET: 'cron-secret-123',
    APP_TIMEZONE: 'Asia/Jakarta',
  }));
  let handler = null;
  const load = (rel) => {
    const sandbox = {
      console: { ...console, error: () => {} },
      Deno: { env: { get: (k) => env.get(k) } },
      fetch: fetchStub,
      crypto: webcrypto,
      atob: (s) => Buffer.from(s, 'base64').toString('binary'),
      btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
      TextEncoder, TextDecoder, AbortSignal, Request, Response, Headers, URL,
      Math, Date, JSON, Object, Array, Promise, Number, String, Boolean, RegExp, Error, Map, Set, Intl,
      setTimeout, clearTimeout,
      __deps: { supabase: { createClient: () => db } },
      __mods: registry,
      __captureServe: (fn) => { handler = fn; },
    };
    sandbox.window = sandbox;
    return loadTsModule(sandbox, rel);
  };
  const core = load('supabase/functions/telegram-bot/core.ts');
  for (const m of ['wallets', 'planning', 'ai', 'commands', 'reminders', 'reminders-bot', 'fx-rates']) {
    load(`supabase/functions/telegram-bot/${m}.ts`);
  }
  const jobs = load('supabase/functions/telegram-bot/jobs.ts');
  load('supabase/functions/telegram-bot/menu.ts');
  load('supabase/functions/telegram-bot/chart.ts');
  load('supabase/functions/telegram-bot/wizard.ts');
  load('supabase/functions/telegram-bot/navigation.ts');
  load('supabase/functions/telegram-bot/index.ts');
  return { core, jobs, handler };
}

function fetchStub(respond = () => ({ ok: true })) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), body: init && init.body ? JSON.parse(init.body) : null });
    const r = await respond(String(url));
    return { ok: r.ok, status: r.ok ? 200 : 400, json: async () => ({ ok: r.ok }), text: async () => '' };
  };
  fn.calls = calls;
  return fn;
}

const URL_BOT = 'https://x.supabase.co/functions/v1/telegram-bot';
const update = (id, text = '/start') => ({
  update_id: id,
  message: { text, from: { first_name: 'Budi' }, chat: { id: 555, type: 'private' } },
});

/* ---------- Item 7: webhook auth-first + batas body ---------- */

test('v3.28 webhook: secret salah ditolak 403 SEBELUM body dibaca', async () => {
  const db = createFakeDb();
  const f = fetchStub();
  const { handler } = loadBot(db, f);
  const req = new Request(URL_BOT, {
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': 'salah', 'content-type': 'application/json' },
    body: JSON.stringify(update(1)),
  });
  const res = await handler(req);
  assert.equal(res.status, 403);
  assert.equal(req.bodyUsed, false, 'body tidak boleh dibaca sebelum autentikasi');
  assert.equal(db.calls.length, 0);
  assert.equal(f.calls.length, 0);
});

test('v3.28 webhook: tanpa header Telegram, tanpa cron/JWT -> 403 tanpa baca body', async () => {
  const { handler } = loadBot(createFakeDb(), fetchStub());
  const req = new Request(URL_BOT, { method: 'POST', body: JSON.stringify({ job: 'recurring' }) });
  const res = await handler(req);
  assert.equal(res.status, 403);
  assert.equal(await res.text(), 'forbidden');
  assert.equal(req.bodyUsed, false);
});

test('v3.28 webhook: Content-Length > 64 KB ditolak 413 sesudah auth, tanpa parse', async () => {
  const db = createFakeDb();
  const { handler } = loadBot(db, fetchStub());
  const big = JSON.stringify({ ...update(2), pad: 'x'.repeat(70 * 1024) });
  const res = await handler(new Request(URL_BOT, {
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': 'wh-secret', 'content-length': String(Buffer.byteLength(big)) },
    body: big,
  }));
  assert.equal(res.status, 413);
  assert.equal(db.calls.filter((c) => c.table === 'telegram_updates').length, 0);
});

test('v3.28 webhook: body stream > 64 KB tanpa Content-Length tetap 413', async () => {
  const { handler } = loadBot(createFakeDb(), fetchStub());
  const chunk = new TextEncoder().encode('x'.repeat(16 * 1024));
  let sent = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (sent >= 10) { controller.close(); return; }
      sent += 1;
      controller.enqueue(chunk);
    },
  });
  const res = await handler(new Request(URL_BOT, {
    method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'wh-secret' }, body, duplex: 'half',
  }));
  assert.equal(res.status, 413);
  assert.ok(sent < 10, 'pembacaan berhenti begitu batas terlewati');
});

test('v3.28 webhook: JSON rusak dengan secret benar -> 400; update sah tetap diproses', async () => {
  const db = createFakeDb({
    telegram_updates: () => ({ error: null }),
    telegram_chats: () => ({ data: null, error: null }),
  });
  const f = fetchStub();
  const { handler } = loadBot(db, f);
  const bad = await handler(new Request(URL_BOT, {
    method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'wh-secret' }, body: '{rusak',
  }));
  assert.equal(bad.status, 400);
  const ok = await handler(new Request(URL_BOT, {
    method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'wh-secret' }, body: JSON.stringify(update(3)),
  }));
  assert.equal(ok.status, 200);
  assert.ok(db.calls.some((c) => c.table === 'telegram_updates' && c.op === 'insert'), 'dedup update tetap tercatat');
  assert.equal(f.calls.length, 1, 'chat belum terhubung tetap dibalas');
  assert.match(f.calls[0].body.text, /Chat belum terhubung/);
});

/* ---------- Item 4: job cron_watchdog ---------- */

const ALERT = {
  job: 'snapshot', period_key: '2026-12-27:stale', reason: 'stale', threshold: '26:00:00',
  last_ok_at: '2026-12-25T16:00:00Z', last_status: 'ok', last_error: null,
};

function watchdogDb({ rpcResult, edgeResult = { data: [], error: null }, admins = [{ id: 'admin-1' }], chats = [{ chat_id: 777, user_id: 'admin-1' }] }) {
  return createFakeDb({
    rpc: (fn) => (fn === 'cron_watchdog_claim_alerts' ? rpcResult : fn === 'edge_errors_claim_alerts' ? edgeResult : { data: null, error: null }),
    cron_job_runs: (q) => (q.op === 'insert' ? { data: [{ id: 'run-1' }], error: null } : { error: null }),
    profiles: () => ({ data: admins, error: null }),
    telegram_chats: (q) => (q.cols === 'user_id'
      ? { data: { user_id: 'admin-1' }, error: null }
      : { data: chats, error: null }),
    telegram_bots: () => ({ data: null, error: null }),
    cron_alert_deliveries: () => ({ error: null }),
  });
}

const cronReq = (job, secret = 'cron-secret-123') => new Request(URL_BOT, {
  method: 'POST',
  headers: { 'x-cron-secret': secret, 'content-type': 'application/json' },
  body: JSON.stringify({ job }),
});

test('v3.28 cron_watchdog: klaim baru dikirim ke chat admin, klaim dipertahankan', async () => {
  const db = watchdogDb({ rpcResult: { data: [ALERT, { ...ALERT, job: 'reminders', reason: 'failed', threshold: '03:00:00', last_error: '<b>boom</b>' }], error: null } });
  const f = fetchStub();
  const { handler } = loadBot(db, f);
  const res = await handler(cronReq('cron_watchdog'));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.notified_count ?? body.notified, 1);
  assert.equal(f.calls.length, 1);
  assert.match(f.calls[0].url, /\/botshared-token\/sendMessage$/);
  assert.equal(f.calls[0].body.chat_id, 777);
  assert.match(f.calls[0].body.text, /<b>snapshot<\/b>: tidak ada run sukses dalam 26 jam/);
  assert.match(f.calls[0].body.text, /<b>reminders<\/b>: run terakhir gagal \(&lt;b&gt;boom&lt;\/b&gt;\)/);
  assert.equal(db.calls.filter((c) => c.table === 'cron_alert_deliveries' && c.op === 'delete').length, 0);
  const finish = db.calls.find((c) => c.table === 'cron_job_runs' && c.op === 'update');
  assert.equal(finish.payload.status, 'ok');
  assert.ok(db.calls.find((c) => c.table === 'cron_job_runs' && c.op === 'insert').payload.job === 'cron_watchdog');
});

test('v3.28 cron_watchdog: tanpa klaim baru tidak mengirim apa pun (anti-spam)', async () => {
  const db = watchdogDb({ rpcResult: { data: [], error: null } });
  const f = fetchStub();
  const { handler } = loadBot(db, f);
  const res = await handler(cronReq('cron_watchdog'));
  assert.equal(res.status, 200);
  assert.equal(f.calls.length, 0);
  assert.equal(db.calls.filter((c) => c.table === 'profiles').length, 0);
});

test('v3.28 cron_watchdog: tidak ada chat admin / Telegram menolak -> klaim dilepas, run error', async () => {
  for (const scenario of ['no-chat', 'rejected']) {
    const db = watchdogDb({
      rpcResult: { data: [ALERT], error: null },
      chats: scenario === 'no-chat' ? [] : [{ chat_id: 777, user_id: 'admin-1' }],
    });
    const f = fetchStub(() => ({ ok: scenario !== 'rejected' }));
    const { handler } = loadBot(db, f);
    const res = await handler(cronReq('cron_watchdog'));
    assert.equal(res.status, 500, scenario);
    const release = db.calls.filter((c) => c.table === 'cron_alert_deliveries' && c.op === 'delete');
    assert.equal(release.length, 1, `${scenario}: klaim dilepas supaya dicoba lagi`);
    assert.deepEqual(release[0].filters, [['eq', 'job', 'snapshot'], ['eq', 'period_key', '2026-12-27:stale']]);
    assert.equal(db.calls.find((c) => c.table === 'cron_job_runs' && c.op === 'update').payload.status, 'error');
  }
});

test('v3.28 cron_watchdog: timeout kirim = nasib tak diketahui, klaim TIDAK dilepas', async () => {
  const db = watchdogDb({ rpcResult: { data: [ALERT], error: null } });
  const f = async () => { throw new Error('timeout'); };
  const { handler } = loadBot(db, f);
  const res = await handler(cronReq('cron_watchdog'));
  assert.equal(res.status, 200);
  assert.equal(db.calls.filter((c) => c.table === 'cron_alert_deliveries' && c.op === 'delete').length, 0);
});

test('v3.28 cron_watchdog: RPC belum terpasang -> error tercatat, tanpa kiriman', async () => {
  const db = watchdogDb({ rpcResult: { data: null, error: { message: 'function not found' } } });
  const f = fetchStub();
  const { handler } = loadBot(db, f);
  const res = await handler(cronReq('cron_watchdog'));
  assert.equal(res.status, 500);
  assert.equal(f.calls.length, 0);
});

test('v3.28 cron_watchdog: tidak bisa dipicu JWT pengguna atau secret salah', async () => {
  const db = watchdogDb({ rpcResult: { data: [ALERT], error: null } });
  db.auth.getUser = async () => ({ data: { user: { id: 'user-1' } } });
  const f = fetchStub();
  const { handler } = loadBot(db, f);
  const viaJwt = await handler(new Request(URL_BOT, {
    method: 'POST', headers: { authorization: 'Bearer user-token' }, body: JSON.stringify({ job: 'cron_watchdog' }),
  }));
  assert.equal(viaJwt.status, 403);
  const wrongSecret = await handler(cronReq('cron_watchdog', 'salah'));
  assert.equal(wrongSecret.status, 403);
  assert.equal(db.calls.filter((c) => c.rpc === 'cron_watchdog_claim_alerts').length, 0);
});

/* ---------- Item 3: pencatat error klien ---------- */

function loadReporter({ signedIn = true, online = true, random = 0, rpc } = {}) {
  const listeners = {};
  const timers = [];
  const rpcCalls = [];
  const win = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    navigator: { onLine: online },
    document: { querySelector: () => ({ getAttribute: () => '3.28.0' }) },
    __mkAuthUserId: signedIn ? 'user-1' : '',
    __mkSb: {
      sb: {
        rpc: async (fn, args) => {
          rpcCalls.push({ fn, args });
          return rpc ? rpc(fn, args) : { data: true, error: null };
        },
      },
    },
    Math: Object.assign(Object.create(Math), { random: () => random }),
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    Date, Number, String, Map, Intl,
  };
  win.window = win;
  vm.runInNewContext(read('web/client-error-reporter.js'), win, { filename: 'web/client-error-reporter.js' });
  const runTimers = async () => {
    while (timers.length) await timers.shift()();
    await new Promise((r) => setImmediate(r));
  };
  return { win, listeners, rpcCalls, runTimers, api: win.__mkClientErrorReporter };
}

test('v3.28 reporter: error window dikirim tersaring (tanpa email/nominal/token/query)', async () => {
  const r = loadReporter();
  r.listeners.error({
    message: 'x',
    error: { message: 'Gagal simpan budi@contoh.id Rp 25.000 eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig', stack: 'Error: Gagal simpan budi@contoh.id Rp 25.000\n    at f (https://a.example/app/x.js?token=abc:1:2)' },
    filename: 'https://a.example/app/x.js?v=1#access_token=rahasia', lineno: 10, colno: 5,
  });
  await r.runTimers();
  assert.equal(r.rpcCalls.length, 1);
  const { fn, args } = r.rpcCalls[0];
  assert.equal(fn, 'log_client_error');
  assert.equal(args.p_kind, 'error');
  assert.doesNotMatch(args.p_message, /budi@|25\.000|eyJ/);
  assert.match(args.p_message, /\[email\].*\[n\].*\[token\]/);
  assert.equal(args.p_source, 'https://a.example/app/x.js');
  assert.doesNotMatch(args.p_stack, /token=abc/);
  // Review F4: baris "Nama: pesan" V8 tidak ikut di stack.
  assert.equal(args.p_stack, 'at f (https://a.example/app/x.js)');
  assert.equal(args.p_line, 10);
  assert.equal(args.p_app_version, '3.28.0');
  assert.equal(args.p_platform, 'web');
  assert.match(args.p_fingerprint, /^[a-z0-9]{1,64}$/);
  assert.deepEqual(Object.keys(args).sort(), ['p_app_version', 'p_col', 'p_fingerprint', 'p_kind', 'p_line',
    'p_message', 'p_platform', 'p_source', 'p_stack']);
});

test('review F4: stackFrames hanya baris frame V8 + Firefox/Safari', () => {
  const { api } = loadReporter();
  const v8 = 'TypeError: gagal budi@contoh.id\n    at simpan (https://a/x.js:1:2)\r\n    at async Promise.all (index 0)';
  assert.equal(api.stackFrames(v8), '    at simpan (https://a/x.js:1:2)\n    at async Promise.all (index 0)');
  const ff = 'simpan@https://a/x.js:3:4\ncatatan bebas budi@contoh.id\n@https://a/y.js:5:6';
  assert.equal(api.stackFrames(ff), 'simpan@https://a/x.js:3:4\n@https://a/y.js:5:6');
  assert.equal(api.stackFrames('Error: hanya pesan'), null);
  assert.equal(api.stackFrames(null), null);
  // Filter sama persis dengan server (migrasi client_errors).
  const sql = read('supabase/migrations/20261227130000_client_errors.sql');
  assert.match(sql, /create or replace function public\.client_error_stack_frames\(p_stack text\)/);
  assert.match(sql, /where t\.line ~ '\^\[\[:space:\]\]\+at\[\[:space:\]\]'/);
  assert.match(sql, /or t\.line ~ '\^\[\^\[:space:\]\]\*@\[\^\[:space:\]\]\*:\[0-9\]\+:\[0-9\]\+\$'/);
  assert.match(sql, /public\.client_error_scrub\(public\.client_error_stack_frames\(p_stack\), 2000, false\)/);
});

test('review H2: try-lock + batas laju sebelum regex penyaring', () => {
  const sql = read('supabase/migrations/20261227130000_client_errors.sql');
  const body = sql.split('create or replace function public.log_client_error(')[1];
  assert.match(body, /if not pg_catalog\.pg_try_advisory_xact_lock\(/);
  assert.doesNotMatch(body, /perform pg_catalog\.pg_advisory_xact_lock\(/);
  const lock = body.indexOf('pg_try_advisory_xact_lock');
  const perDay = body.indexOf("interval '24 hours'");
  const scrub = body.indexOf('client_error_scrub(p_message');
  assert.ok(lock > 0 && lock < perDay && perDay < scrub, 'lock -> batas laju -> scrub');
  assert.match(read('tests/sql/ci-run-release-migrations.sh'), /bash tests\/sql\/client-errors-trylock\.sh/);
});

test('v3.28 reporter: dedupe, sampling, noise, dan rejection', async () => {
  const r = loadReporter();
  const ev = { error: { message: 'TypeError: a is undefined', stack: '' }, filename: 'https://a/app.js', lineno: 1 };
  r.listeners.error(ev);
  r.listeners.error(ev);
  r.listeners.error({ message: 'Script error.' });
  r.listeners.error({ message: 'ResizeObserver loop limit exceeded' });
  r.listeners.error({ message: 'x', filename: 'chrome-extension://abc/inject.js' });
  r.listeners.unhandledrejection({ reason: new Error('fetch gagal') });
  await r.runTimers();
  assert.deepEqual(r.rpcCalls.map((c) => c.args.p_kind), ['error', 'unhandledrejection']);

  const sampled = loadReporter({ random: 0.99 });
  sampled.listeners.error(ev);
  await sampled.runTimers();
  assert.equal(sampled.rpcCalls.length, 0, 'sampling 0,5 membuang kejadian dengan random >= 0,5');
});

test('v3.28 reporter: anon dan offline tidak mengirim; RPC menolak mematikan reporter', async () => {
  const anon = loadReporter({ signedIn: false });
  anon.listeners.error({ error: { message: 'boom anon' } });
  for (let i = 0; i < 8; i += 1) await anon.runTimers();
  assert.equal(anon.rpcCalls.length, 0);
  assert.equal(anon.api.state.queue.length, 0, 'laporan anon dibuang sesudah menunggu sesi');

  const off = loadReporter({ online: false });
  off.listeners.error({ error: { message: 'boom offline' } });
  await off.runTimers();
  assert.equal(off.rpcCalls.length, 0);
  assert.equal(off.api.state.queue.length, 1, 'antre sampai online');
  off.win.navigator.onLine = true;
  off.listeners.online();
  await new Promise((r) => setImmediate(r));
  assert.equal(off.rpcCalls.length, 1);

  const denied = loadReporter({ rpc: () => ({ data: null, error: { code: 'PGRST202' } }) });
  denied.listeners.error({ error: { message: 'satu' } });
  await denied.runTimers();
  denied.listeners.error({ error: { message: 'dua' } });
  await denied.runTimers();
  assert.equal(denied.rpcCalls.length, 1, 'RPC belum ada/ditolak: berhenti untuk sisa sesi');
  assert.equal(denied.api.state.disabled, true);
});

test('v3.28 reporter: disambung tepat di satu titik (WEB_MODULES build.mjs) + RPC terdefinisi migrasi', () => {
  const build = read('build.mjs');
  const web = /const WEB_MODULES = \[([\s\S]*?)\];/.exec(build)[1];
  assert.match(web, /'client-error-reporter\.js'/);
  const hits = build.split('client-error-reporter.js').length - 1;
  assert.equal(hits, 1, 'satu titik sambung');
  for (const f of fs.readdirSync('src')) {
    assert.doesNotMatch(read(path.join('src', f)), /client-error-reporter/, `src/${f} tidak disentuh`);
  }
  assert.match(read('supabase/migrations/20261227130000_client_errors.sql'),
    /create or replace function public\.log_client_error\(/);
});

/* ---------- Item 2: probe drift Edge Functions + ratchet deno ---------- */

test('v3.28 probe Edge Functions: repo konsisten; drift buatan terdeteksi', async () => {
  const probe = await importScript('scripts/check-edge-functions.mjs');
  const data = probe.collectFromRepo(path.resolve('.'));
  assert.deepEqual(probe.checkEdgeFunctions(data), []);
  assert.ok(data.functionDirs.length >= 8);

  const files = new Map(data.files);
  files.set('telegram-bot/extra.ts', "import { tidakAda } from '../_shared/supabase-key-from-env.ts';\nimport x from '../webauthn/index.ts';\nimport y from 'npm:foo@^1';\nimport z from 'https://esm.sh/z';\n");
  const config = new Map(data.config);
  config.set('fungsi-hantu', { verifyJwt: true });
  config.set('telegram-bot', { verifyJwt: true });
  const problems = probe.checkEdgeFunctions({ ...data, files, config, hasDenoLock: false });
  const text = problems.join('\n');
  assert.match(text, /tidakAda tidak diekspor/);
  assert.match(text, /impor lintas fungsi/);
  assert.match(text, /tidak dipin versi persis: npm:foo@\^1/);
  assert.match(text, /impor URL mentah dilarang/);
  assert.match(text, /fungsi yang tidak ada di repo: fungsi-hantu/);
  assert.match(text, /verify_jwt telegram-bot beda: config\.toml=true docs=false/);
  assert.match(text, /deno\.lock tidak ada/);

  const noSecret = new Map(data.files);
  noSecret.set('account-cleanup/index.ts', 'Deno.serve(() => new Response("ok"));');
  noSecret.set('account-cleanup/logic.ts', '');
  assert.match(probe.checkEdgeFunctions({ ...data, files: noSecret }).join('\n'),
    /account-cleanup verify_jwt=false tanpa pemeriksaan secret/);
});

test('v3.28 ratchet deno check: error baru dan fatal gagal, error lama lolos', async () => {
  const r = await importScript('scripts/deno-check-ratchet.mjs');
  const out = [
    'Check file:///w/supabase/functions/x/index.ts',
    "TS2322 [ERROR]: Type 'string | undefined' is not assignable to type 'string'.",
    '      email: user.email,',
    '    at file:///home/runner/work/r/r/supabase/functions/delete-account/index.ts:295:7',
    '',
    "TS2339 [ERROR]: Property 'x' does not exist on type 'never'.",
    '    at file:///fn/admin-user-ops/index.ts:10:2',
    '        at file:///deno-dir/npm/registry.npmjs.org/@supabase/auth-js/2.119.2/dist/types.d.ts:1:1',
    '',
    'Found 2 errors.',
    'error: Type checking failed.',
  ].join('\n');
  const parsed = r.parseDenoCheck(out);
  assert.deepEqual(parsed.fatal, []);
  assert.deepEqual(parsed.errors.map((e) => e.file), ['delete-account/index.ts', 'admin-user-ops/index.ts']);
  const counts = r.fingerprintCounts(parsed.errors);
  const baseline = { errors: { [Object.keys(counts)[0]]: 1 } };
  const cmp = r.compareToBaseline(counts, baseline);
  assert.equal(cmp.added.length, 1);
  assert.match(cmp.added[0].key, /^admin-user-ops\/index\.ts\|TS2339\|/);
  assert.equal(r.compareToBaseline({}, baseline).removed.length, 1);

  const fatal = r.parseDenoCheck("error: Module not found \"file:///fn/x/hilang.ts\".\nerror: Type checking failed.");
  assert.equal(fatal.fatal.length, 1);

  const base = JSON.parse(read('supabase/functions/deno-check-baseline.json'));
  assert.equal(base.denoVersion, '2.9.10');
  assert.equal(Object.values(base.errors).reduce((a, b) => a + b, 0), base.total);
  assert.ok(!Object.keys(base.errors).some((k) => k.startsWith('telegram-bot/')),
    'telegram-bot (diubah v3.28) tidak boleh punya utang tipe di baseline');
});

test('v3.28 deno.json + lockfile + workflow edge-functions', () => {
  const cfg = JSON.parse(read('supabase/functions/deno.json'));
  assert.equal(cfg.lock, true);
  assert.deepEqual(cfg.lint.rules.exclude.sort(), ['no-explicit-any', 'require-await']);
  const lock = JSON.parse(read('supabase/functions/deno.lock'));
  assert.ok(lock.specifiers['npm:@supabase/supabase-js@2.119.2']);
  const wf = read('.github/workflows/edge-functions.yml');
  assert.match(wf, /denoland\/setup-deno@[0-9a-f]{40} # v2\.\d+\.\d+/);
  assert.match(wf, /deno-version: v2\.9\.10/);
  assert.match(wf, /deno lint/);
  assert.match(wf, /deno check --frozen/);
  assert.match(wf, /deno-check-ratchet\.mjs/);
  assert.match(wf, /check-edge-functions\.mjs/);
  assert.match(read('.github/workflows/deploy.yml'), /node scripts\/check-edge-functions\.mjs/);
});

/* ---------- Item 1/4/6: migrasi, manifest, runner, schedule ---------- */

const NEW_MIGRATIONS = [
  '20261227130000_client_errors.sql',
  '20261227130100_cron_watchdog_alerts.sql',
  '20261227130200_cron_log_retention.sql',
];

test('v3.28 migrasi: search_path kosong, DEFINER hanya log_client_error, grant minimal, idempoten', () => {
  for (const f of NEW_MIGRATIONS) {
    const sql = read(`supabase/migrations/${f}`);
    assert.match(sql, /^begin;$/m, f);
    assert.match(sql, /^commit;$/m, f);
    const fns = [...sql.matchAll(/create or replace function (public\.\w+)\(/g)].map((m) => m[1]);
    assert.ok(fns.length >= 1, f);
    const bodies = sql.split(/create or replace function /).slice(1);
    for (const b of bodies) {
      const head = b.slice(0, b.indexOf('as $$'));
      assert.match(head, /set search_path = ''/, `${f}: ${b.slice(0, 40)}`);
      const definer = /security definer/.test(head);
      assert.equal(definer, b.startsWith('public.log_client_error('), `${f}: DEFINER hanya untuk log_client_error`);
    }
    assert.doesNotMatch(sql, /create table (?!if not exists)/i, f);
    assert.doesNotMatch(sql, /grant [^;]* to (anon|public)\b/i, `${f}: tidak ada grant ke anon/public`);
  }
  const ce = read('supabase/migrations/20261227130000_client_errors.sql');
  assert.match(ce, /revoke all on table public\.client_errors from public, anon, authenticated;/);
  assert.match(ce, /grant select on table public\.client_errors to authenticated;/);
  assert.match(ce, /using \(\(select public\.is_admin\(\)\)\)/);
  assert.match(ce, /v_per_min   constant integer := 10;/);
  assert.match(ce, /v_max_bytes constant integer := 16384;/);
  const wd = read('supabase/migrations/20261227130100_cron_watchdog_alerts.sql');
  assert.match(wd, /on conflict on constraint cron_alert_deliveries_pkey do nothing/);
  assert.match(wd, /grant execute on function public\.cron_watchdog_claim_alerts\(timestamptz\)\s+to service_role;/);
  const rt = read('supabase/migrations/20261227130200_cron_log_retention.sql');
  assert.match(rt, /to_regclass\('cron\.job_run_details'\) is not null/);
  assert.match(rt, /revoke all on function public\.purge_cron_logs\(integer\) from public, anon, authenticated;/);
});

test('v3.28 manifest applied + runner regresi + README + schedule', () => {
  // Dipasang ke produksi 27 Des 2026 lewat MCP Supabase (buku besar
  // 20261227164650 / 164718 / 164740).
  const ledger = {
    '20261227130000_client_errors.sql': '20261227164650',
    '20261227130100_cron_watchdog_alerts.sql': '20261227164718',
    '20261227130200_cron_log_retention.sql': '20261227164740',
  };
  const manifest = JSON.parse(read('supabase/migrations-manifest.json'));
  for (const f of NEW_MIGRATIONS) {
    const e = manifest.migrations.find((m) => m.file === f);
    assert.ok(e, `manifest ${f}`);
    assert.equal(e.status, 'applied', `${f} tercatat terpasang`);
    assert.equal(e.ledgerVersion, ledger[f], `${f} ledgerVersion`);
  }
  const runner = read('tests/sql/ci-run-release-migrations.sh');
  assert.match(runner, /apply tests\/sql\/client-errors-regression\.sql/);
  assert.match(runner, /apply tests\/sql\/cron-watchdog-regression\.sql/);
  const setupDoc = read('docs/SETUP.md');
  for (const step of ['Step 75', 'Step 76', 'Step 77']) {
    const block = setupDoc.split(`#### ${step}`)[1].split('####')[0];
    assert.match(block, /\*\*Sudah terpasang ke produksi\*\* \(buku besar `20261227164[0-9]{3}`\)/, step);
    assert.doesNotMatch(block, /Belum terpasang ke produksi/, step);
  }
  const schedule = read('supabase/schedule.sql');
  for (const job of ['mk-cron-watchdog', 'mk-cron-log-retention']) {
    assert.match(schedule, new RegExp(`select cron\\.unschedule\\('${job}'\\) where exists`));
    assert.match(schedule, new RegExp(`select cron\\.schedule\\('${job}'`));
  }
  assert.match(schedule, /body := jsonb_build_object\('job', 'cron_watchdog'\)/);
  assert.match(schedule, /select public\.purge_cron_logs\(14\);/);
});

/* ---------- Item 1/5/9: workflow ---------- */

test('v3.28 db-backup: lewati dengan notice bila secret kosong, terenkripsi, retensi terbatas', () => {
  const wf = read('.github/workflows/db-backup.yml');
  assert.match(wf, /schedule:/);
  assert.match(wf, /::notice title=Backup DB dilewati::/);
  assert.match(wf, /echo "ran=false" >> "\$GITHUB_OUTPUT"/);
  assert.match(wf, /retention-days: 7/);
  assert.match(wf, /BACKUP_ENCRYPTION_PUBLIC_KEY: \$\{\{ secrets\.BACKUP_ENCRYPTION_PUBLIC_KEY \}\}/);
  assert.match(wf, /SUPABASE_DB_URL: \$\{\{ secrets\.SUPABASE_DB_URL \}\}/);
  for (const m of wf.matchAll(/uses: ([^\s]+)/g)) {
    assert.match(m[1], /@[0-9a-f]{40}$/, `action dipin SHA penuh: ${m[1]}`);
  }
  // Tidak ada interpolasi ${{ }} langsung di blok run (injeksi).
  for (const block of wf.split(/\n\s+run: \|/).slice(1)) {
    const body = block.split(/\n\s{6}- /)[0];
    assert.doesNotMatch(body, /\$\{\{/);
  }
  assert.match(wf, /run: bash scripts\/install-age\.sh/);
  assert.doesNotMatch(wf, /apt-get install[^\n]*\bage\b/, 'age apt (1.1.x) tidak mengenal kunci age1pq1');
  const installAge = read('scripts/install-age.sh');
  assert.match(installAge, /^AGE_VERSION=1\.4\.0$/m);
  assert.match(installAge, /^AGE_SHA256=[0-9a-f]{64}$/m);
  assert.match(installAge, /sha256sum -c/);
  assert.match(installAge, /install -m 0755 "\$work\/age\/age-keygen" \/usr\/local\/bin\/age-keygen/);
  const backup = read('scripts/db-backup.sh');
  assert.match(backup, /recipients=\(-r "\$BACKUP_ENCRYPTION_PUBLIC_KEY"\)/);
  assert.match(backup, /recipients\+=\(-r "\$BACKUP_EXTRA_RECIPIENT"\)/);
  assert.match(backup, /env -u SUPABASE_DB_URL age "\$\{recipients\[@\]\}"/);
  assert.match(backup, /-e SUPABASE_DB_URL /, 'URL lewat env docker, bukan argumen docker run');
  assert.match(backup, /trap cleanup EXIT/);
  assert.match(backup, /--schema=public --schema=auth/);
  const drill = read('scripts/db-restore-drill.sh');
  assert.match(drill, /age -d -i "\$AGE_IDENTITY_FILE"/);
  assert.match(drill, /db-backup-counts\.sql/);
  assert.doesNotMatch(drill, /\$before\.\.\$after/, 'angka baris tidak dicetak ke log publik');
  assert.ok(fs.existsSync('docs/BACKUP-DB.md'));
});

test('review F1: tanpa kunci privat di GitHub, Environment backup, artifact opt-in', () => {
  const wf = read('.github/workflows/db-backup.yml');
  const docs = read('docs/BACKUP-DB.md');
  for (const [name, text] of [['db-backup.yml', wf], ['BACKUP-DB.md', docs],
    ['db-backup.sh', read('scripts/db-backup.sh')], ['db-restore-drill.sh', read('scripts/db-restore-drill.sh')]]) {
    assert.doesNotMatch(text, /BACKUP_ENCRYPTION_PRIVATE_KEY/, name);
  }
  // Satu job: backup + latihan restore, service Postgres di job itu.
  const jobs = wf.split(/\njobs:\r?\n/)[1];
  assert.equal([...jobs.matchAll(/^ {2}[a-z-]+:\r?\n/gm)].length, 1, 'hanya satu job');
  assert.match(jobs, /^ {4}environment: backup$/m);
  assert.match(jobs, /^ {4}services:\r?\n {6}postgres:/m);
  // Identitas efemeral sejenis kunci pemilik, dua recipient, dihapus.
  assert.match(wf, /age1pq1\*\) age-keygen -o "\$keydir\/drill\.agekey"/);
  assert.match(wf, /\*\) age-keygen -pq=false -o "\$keydir\/drill\.agekey"/);
  assert.match(wf, /drill_recipient="\$\(age-keygen -y "\$keydir\/drill\.agekey"\)"/);
  assert.match(wf, /BACKUP_EXTRA_RECIPIENT="\$drill_recipient"/);
  assert.match(wf, /trap 'rm -rf -- "\$keydir"' EXIT/);
  assert.match(wf, /AGE_IDENTITY_FILE="\$keydir\/drill\.agekey"/);
  // Upload artifact hanya bila variabel opt-in.
  assert.match(wf, /if: steps\.gate\.outputs\.ran == 'true' && vars\.BACKUP_UPLOAD_ARTIFACT == 'true'\r?\n\s+uses: actions\/upload-artifact@/);
  assert.match(docs, /BACKUP_UPLOAD_ARTIFACT/);
  assert.match(docs, /Environment `backup`/);
  assert.match(docs, /trust on first use/);
});

test('review F2/F3: data sesi/token auth tidak di-dump; image postgres dipin digest', () => {
  const backup = read('scripts/db-backup.sh');
  for (const t of ['refresh_tokens', 'sessions', 'mfa_amr_claims', 'mfa_challenges', 'flow_state',
    'one_time_tokens', 'audit_log_entries']) {
    assert.match(backup, new RegExp(`--exclude-table-data=auth\\.${t} `), t);
  }
  const digest = /postgres:17@sha256:([0-9a-f]{64})/;
  const wf = read('.github/workflows/db-backup.yml');
  const fromScript = digest.exec(backup);
  const fromWf = digest.exec(wf);
  assert.ok(fromScript && fromWf, 'digest dipin di skrip dan workflow');
  assert.equal(fromScript[1], fromWf[1], 'digest skrip = digest service container');
  assert.doesNotMatch(wf, /image: postgres:17\s*$/m);
});

test('v3.28 workflow baru dipin SHA + suite Node jalan di UTC dan WIB + cache npm', () => {
  for (const wf of ['db-backup.yml', 'edge-functions.yml', 'secret-scan.yml', 'deploy.yml', 'e2e.yml']) {
    const text = read(`.github/workflows/${wf}`);
    for (const m of text.matchAll(/uses: ([^\s]+)( # v\d+\.\d+\.\d+)?/g)) {
      assert.match(m[1], /@[0-9a-f]{40}$/, `${wf}: ${m[1]}`);
      assert.ok(m[2], `${wf}: komentar versi untuk ${m[1]}`);
    }
  }
  const deploy = read('.github/workflows/deploy.yml');
  assert.match(deploy, /TZ: UTC\r?\n\s+run: npm run check/);
  assert.match(deploy, /TZ: Asia\/Jakarta\r?\n\s+run: npm test/);
  for (const wf of ['deploy.yml', 'e2e.yml']) {
    assert.match(read(`.github/workflows/${wf}`), /cache: npm/, wf);
  }
});

test('v3.28 perf-gate relatif terhadap baseline runner', () => {
  const spec = read('e2e/perf-gate.spec.js');
  const helper = read('e2e/perf-baseline.js');
  assert.match(spec, /require\('\.\/perf-baseline'\)/);
  for (const name of ['tabBudget', 'firstBudget', 'themeBudget', 'paintBudget']) {
    assert.match(spec, new RegExp(`toBeLessThan\\(${name}\\.budget\\)`));
  }
  assert.doesNotMatch(spec, /toBeLessThan\((TAB|FIRST_RENDER|THEME|THEME_PAINT)_BUDGET_MS\)/);
  assert.match(helper, /const MAX_SCALE = 3;/);
  const ctx = { module: { exports: {} }, performance, document: {} };
  vm.runInNewContext(helper, ctx);
  const { relativeBudget, BASELINE_REF_MS } = ctx.module.exports;
  assert.equal(relativeBudget(150, BASELINE_REF_MS / 2).budget, 150, 'runner cepat: ambang acuan tetap');
  assert.equal(relativeBudget(150, BASELINE_REF_MS * 2).budget, 300, 'runner 2x lebih lambat: ambang 2x');
  assert.equal(relativeBudget(150, BASELINE_REF_MS * 10).budget, 450, 'skala dibatasi 3x');
});

const edgeResult = { data: [{ fn: 'delete-account', period_key: '2027-01-02:10', error_count: 21, top_code: 'http_5xx' }], error: null };
test('G8b alarm Edge mandiri hanya ke chat pribadi admin aktif, tanpa duplikat', async () => {
  const db = watchdogDb({ rpcResult: { data: [], error: null }, edgeResult, chats: [
    { chat_id: 777, user_id: 'admin-1' }, { chat_id: 777, user_id: 'admin-1' },
    { chat_id: -456, user_id: 'admin-1' }, { chat_id: 123, user_id: 'lain' },
  ] });
  const f = fetchStub();
  const res = await loadBot(db, f).handler(cronReq('cron_watchdog'));
  assert.equal(res.status, 200);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].body.chat_id, 777);
  assert.match(f.calls[0].body.text, /delete-account.*21 error/);
  assert.equal(db.calls.filter(c => c.table === 'edge_error_alerts').length, 0);
});

test('G8b alarm Edge gagal total melepas hanya klaim periode itu', async () => {
  const db = watchdogDb({ rpcResult: { data: [], error: null }, edgeResult, chats: [] });
  const res = await loadBot(db, fetchStub()).handler(cronReq('cron_watchdog'));
  assert.equal(res.status, 500);
  const released = db.calls.filter(c => c.table === 'edge_error_alerts' && c.op === 'delete');
  assert.equal(released.length, 1);
  assert.deepEqual(released[0].filters, [['eq', 'fn', 'delete-account'], ['eq', 'period_key', '2027-01-02:10']]);
});

test('G8b RPC Edge gagal tidak membungkam alarm cron', async () => {
  const db = watchdogDb({ rpcResult: { data: [ALERT], error: null }, edgeResult: { error: { message: 'offline' } } });
  const f = fetchStub();
  const res = await loadBot(db, f).handler(cronReq('cron_watchdog'));
  assert.equal(res.status, 500);
  assert.equal(f.calls.length, 1);
  assert.match(f.calls[0].body.text, /snapshot/);
});

test('G8b kedua alarm mempertahankan klaim jika timeout, hanya satu tujuan privat', async () => {
  const db = watchdogDb({ rpcResult: { data: [ALERT], error: null }, edgeResult, chats: [
    { chat_id: 777, user_id: 'admin-1' }, { chat_id: 777, user_id: 'admin-1' },
    { chat_id: -456, user_id: 'admin-1' }, { chat_id: 123, user_id: 'lain' },
  ] });
  const destinations = [];
  const f = async (_, opts) => { destinations.push(JSON.parse(opts.body).chat_id); throw new Error('timeout'); };
  const res = await loadBot(db, f).handler(cronReq('cron_watchdog'));
  assert.equal(res.status, 200);
  assert.deepEqual(destinations, [777, 777]);
  assert.equal(db.calls.filter(c => c.op === 'delete').length, 0);
});

test('G8b penolakan Telegram melepas klaim Edge agar bisa dicoba lagi', async () => {
  const db = watchdogDb({ rpcResult: { data: [], error: null }, edgeResult });
  const f = async () => new Response('forbidden', {status: 403});
  const res = await loadBot(db, f).handler(cronReq('cron_watchdog'));
  assert.equal(res.status, 500);
  assert.equal(db.calls.filter(c => c.table === 'edge_error_alerts' && c.op === 'delete').length, 1);
});
