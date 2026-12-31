// Gelombang 4 v3.40: kurs valas harian otomatis sebagai USULAN.
// - fungsi murni Edge Function (supabase/functions/telegram-bot/fx-rates.ts)
// - job 'fx_rates' lewat handler telegram-bot (fake DB + fetch)
// - migrasi/manifest/README/jadwal/runner regresi SQL
// - klien: handler baca api_getFxRateSuggestions + panel usulan
//   web/ui-kurs-usulan.js (dimuat malas), tanpa penimpaan diam-diam.
// SQL-nya sendiri dieksekusi di tests/sql/fx-rates-daily-regression.sql.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const { stripTypeScriptTypes } = require('node:module');

const read = (p) => fs.readFileSync(p, 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));

/* ---------- Harness TypeScript (pola v328) ---------- */

function loadTsModule(sandbox, relPath) {
  let js = stripTypeScriptTypes(read(relPath), { mode: 'strip' });
  js = js.replace(/import\s*\{([\s\S]*?)\}\s*from\s*['"]npm:[^'"]+['"];?/g,
    (_m, names) => `const { ${names.split(',').map((s) => s.trim()).filter(Boolean).join(', ')} } = __deps.supabase;`);
  js = js.replace(/import\s*\{[\s\S]*?\}\s*from\s*['"]\.\.\/_shared\/supabase-key-from-env\.ts['"];?/g,
    () => stripTypeScriptTypes(read('supabase/functions/_shared/supabase-key-from-env.ts'), { mode: 'strip' })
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

function loadFxPure() {
  const sandbox = { __mods: {}, Math, Date, JSON, Number, String, Object, Array, Record: undefined };
  return loadTsModule(sandbox, 'supabase/functions/telegram-bot/fx-rates.ts');
}

function createFakeDb(handlers = {}) {
  const calls = [];
  const builder = (table) => {
    const q = { table, op: 'select', cols: null, payload: null, opts: null, filters: [] };
    const chain = {};
    for (const m of ['order', 'limit', 'range', 'lt', 'gt', 'gte', 'lte', 'neq', 'is', 'not']) {
      chain[m] = (...args) => { q.filters.push([m, ...args]); return chain; };
    }
    Object.assign(chain, {
      select: (cols) => { q.cols = cols; return chain; },
      insert: (p) => { q.op = 'insert'; q.payload = p; return chain; },
      update: (p) => { q.op = 'update'; q.payload = p; return chain; },
      upsert: (p, opts) => { q.op = 'upsert'; q.payload = p; q.opts = opts || null; return chain; },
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

function loadBot(db, fetchFn) {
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
      fetch: fetchFn,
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
  load('supabase/functions/telegram-bot/core.ts');
  for (const m of ['wallets', 'planning', 'ai', 'commands', 'reminders', 'reminders-bot', 'fx-rates']) {
    load(`supabase/functions/telegram-bot/${m}.ts`);
  }
  const jobs = load('supabase/functions/telegram-bot/jobs.ts');
  for (const name of ['menu','chart','wizard','navigation']) load('supabase/functions/telegram-bot/' + name + '.ts');
  load('supabase/functions/telegram-bot/index.ts');
  return { jobs, handler };
}

/* ---------- Data uji ---------- */

// Kurs Rupiah per unit akhir Des 2026 (dari payload currency-api asli).
const RATES = { USD: 18444.8967, SGD: 14180.0402, MYR: 4436.2392, EUR: 19702.105, JPY: 113.6086, SAR: 4918.6391, AUD: 11978.1571, CNY: 2759.2522, GBP: 23543.1793 };

function payloadFor(date, overrides = {}) {
  const idr = { '1inch': 0.0011, btc: 6.1e-10, usdt: 0.0000542608 };
  for (const [code, rate] of Object.entries(RATES)) idr[code.toLowerCase()] = 1 / rate;
  return { date, idr: Object.assign(idr, overrides) };
}

const wibDay = (offsetDays = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' })
  .format(new Date(Date.now() + offsetDays * 86400000));
function isoShift(iso, delta) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

/* ============================================================
   1. Fungsi murni fx-rates.ts
   ============================================================ */

test('v3.40 fx: daftar mata uang = ISO tiga huruf, bukan IDR, semua punya rentang wajar', () => {
  const fx = loadFxPure();
  const list = plain(fx.FX_CURRENCIES);
  assert.deepEqual([...list].sort(), ['AUD', 'CNY', 'EUR', 'GBP', 'JPY', 'MYR', 'SAR', 'SGD', 'USD']);
  for (const code of list) {
    assert.match(code, /^[A-Z]{3}$/, `${code} cocok CHECK kolom currency`);
    assert.notEqual(code, 'IDR');
    const [lo, hi] = fx.FX_RATE_BOUNDS[code];
    assert.ok(lo > 0 && hi < 1000000 && lo < hi, `${code} rentang di dalam CHECK tabel`);
    assert.ok(RATES[code] >= lo && RATES[code] <= hi, `${code} kurs nyata Des 2026 lolos rentang`);
  }
  // Mata uang dompet aplikasi (fiat) ikut diambil.
  const core = require('../web/finance-analysis-core.js');
  const fiat = core.SUPPORTED_CURRENCIES.map((c) => c.code).filter((c) => /^[A-Z]{3}$/.test(c) && c !== 'IDR');
  for (const code of fiat) assert.ok(list.includes(code), `mata uang dompet ${code} diambil job`);
  assert.equal(fx.FX_SOURCE, 'currency-api');
  assert.equal(fx.FX_KEEP_DAYS, 90);
});

test('v3.40 fx: payload sah -> 9 baris, kurs = 1/nilai dibulatkan 4 desimal, sumber + tanggal + fetched_at', () => {
  const fx = loadFxPure();
  const res = plain(fx.parseFxPayload(payloadFor('2026-12-27'), {
    todayIso: '2026-12-28', fetchedAt: '2026-12-28T00:00:05Z', expectedDate: '2026-12-27',
  }));
  assert.equal(res.ok, true);
  assert.equal(res.rows.length, 9);
  const usd = res.rows.find((r) => r.currency === 'USD');
  assert.deepEqual(usd, { currency: 'USD', rate_date: '2026-12-27', rate_idr: 18444.8967, source: 'currency-api', fetched_at: '2026-12-28T00:00:05.000Z' });
  assert.equal(res.rows.find((r) => r.currency === 'JPY').rate_idr, 113.6086);
  assert.ok(res.rows.every((r) => !('usdt' in r) && r.currency !== 'USDT'), 'kripto tidak ikut');
});

test('v3.40 fx: satu nilai aneh/hilang menolak SELURUH payload (tanpa tulis sebagian)', () => {
  const fx = loadFxPure();
  const opts = { todayIso: '2026-12-28', fetchedAt: '2026-12-28T00:00:05Z' };
  const cases = [
    [{ usd: 0.5 }, /USD/],                 // 1 USD = Rp 2 -> di luar rentang
    [{ jpy: 1 / 5000 }, /JPY/],            // 1 JPY = Rp 5.000
    [{ sgd: 0 }, /SGD/],
    [{ eur: -0.00005 }, /EUR/],
    [{ gbp: '0.0000424' }, /GBP/],         // string, bukan angka
    [{ myr: undefined }, /MYR/],           // hilang
    [{ aud: Infinity }, /AUD/],
  ];
  for (const [override, re] of cases) {
    const res = plain(fx.parseFxPayload(payloadFor('2026-12-28', override), opts));
    assert.equal(res.ok, false, JSON.stringify(override));
    assert.match(res.error, re);
    assert.equal(res.rows, undefined, 'tidak ada baris yang dikembalikan');
  }
  const two = plain(fx.parseFxPayload(payloadFor('2026-12-28', { usd: 2, cny: 9 }), opts));
  assert.match(two.error, /USD,CNY|CNY,USD/);
});

test('v3.40 fx: tanggal payload — tidak valid, masa depan, terlalu lama, beda dari URL -> ditolak', () => {
  const fx = loadFxPure();
  const base = { todayIso: '2026-12-28', fetchedAt: '2026-12-28T00:00:05Z' };
  const bad = [
    [payloadFor('2026-02-30'), base, /tanggal payload tidak valid/],
    [payloadFor('28-12-2026'), base, /tanggal payload tidak valid/],
    [payloadFor('2026-12-29'), base, /masa depan/],
    [payloadFor('2026-12-24'), base, /terlalu lama/],
    [payloadFor('2026-12-27'), { ...base, expectedDate: '2026-12-28' }, /tidak sama/],
    [payloadFor('2026-12-28'), { ...base, fetchedAt: 'bukan-tanggal' }, /fetched_at/],
    [null, base, /bukan objek/],
    [[], base, /bukan objek/],
    [{ date: '2026-12-28' }, base, /tanpa tabel idr/],
    [{ date: '2026-12-28', idr: [] }, base, /tanpa tabel idr/],
  ];
  for (const [payload, opts, re] of bad) {
    const res = plain(fx.parseFxPayload(payload, opts));
    assert.equal(res.ok, false);
    assert.match(res.error, re);
  }
  assert.equal(fx.parseFxPayload(payloadFor('2026-12-25'), base).ok, true, 'tepat 3 hari masih diterima');
});

test('v3.40 fx: URL bertanggal (bukan @latest, bukan versi beku), tanggal tidak valid = tanpa URL', () => {
  const fx = loadFxPure();
  assert.deepEqual(plain(fx.fxCandidateDates('2026-01-01')), ['2026-01-01', '2025-12-31']);
  assert.deepEqual(plain(fx.fxCandidateDates('2026-03-01')), ['2026-03-01', '2026-02-28']);
  assert.deepEqual(plain(fx.fxCandidateDates('bukan')), []);
  const urls = plain(fx.fxSourceUrls('2026-12-27'));
  assert.deepEqual(urls, [
    'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@2026-12-27/v1/currencies/idr.min.json',
    'https://2026-12-27.currency-api.pages.dev/v1/currencies/idr.min.json',
  ]);
  for (const evil of ['2026-12-27.evil.example', '../2026-12-27', '2026-13-01', '']) {
    assert.deepEqual(plain(fx.fxSourceUrls(evil)), [], `tanggal ${evil} ditolak`);
  }
  const src = read('supabase/functions/telegram-bot/fx-rates.ts').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(src, /@latest|latest\.currency-api/);
  assert.doesNotMatch(src, /Deno\.|fetch\(|from\('/, 'fx-rates.ts murni: tanpa jaringan/DB/env');
});

/* ============================================================
   2. Job 'fx_rates' lewat handler telegram-bot
   ============================================================ */

const URL_BOT = 'https://x.supabase.co/functions/v1/telegram-bot';
const cronReq = (job = 'fx_rates') => new Request(URL_BOT, {
  method: 'POST',
  headers: { 'x-cron-secret': 'cron-secret-123', 'content-type': 'application/json' },
  body: JSON.stringify({ job }),
});

function fxDb({ upsertError = null, purgeError = null, previous = [], selectError = null } = {}) {
  return createFakeDb({
    cron_job_runs: (q) => (q.op === 'insert' ? { data: [{ id: 'run-fx' }], error: null } : { error: null }),
    fx_rates_daily: (q) => q.op === 'delete' ? {count:4,error:purgeError} : (q.op === 'select'
      ? { data: selectError ? null : previous, error: selectError }
      : { error: upsertError }),
    rpc: (fn) => (fn === 'purge_fx_rates_daily'
      ? (purgeError ? { data: null, error: purgeError } : { data: 4, error: null })
      : { data: null, error: null }),
  });
}

function fxFetch(respond) {
  const calls = [];
  const fn = async (url) => {
    calls.push(String(url));
    const r = await respond(String(url));
    if (r instanceof Error) throw r;
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body };
  };
  fn.calls = calls;
  return fn;
}

const runUpdate = (db) => db.calls.find((c) => c.table === 'cron_job_runs' && c.op === 'update');

test('v3.40 job fx_rates: sukses -> satu upsert 9 baris onConflict currency,rate_date, purge 90 hari, run ok', async () => {
  const today = wibDay(0);
  const db = fxDb();
  const f = fxFetch((url) => (url.includes(today) ? { status: 200, body: payloadFor(today) } : { status: 404 }));
  const { handler } = loadBot(db, f);
  const res = await handler(cronReq());
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.written, 9);
  assert.equal(body.rate_date, today);
  assert.equal(body.created, 9);
  const fxCalls = db.calls.filter((c) => c.table === 'fx_rates_daily');
  assert.deepEqual(fxCalls.map((c) => c.op), ['select', 'upsert', 'delete'], 'baca pembanding, upsert lalu retensi');
  const upserts = fxCalls.filter((c) => c.op !== 'select');
  assert.equal(upserts[0].op, 'upsert');
  assert.deepEqual(plain(upserts[0].opts), { onConflict: 'currency,rate_date' });
  assert.equal(upserts[0].payload.length, 9);
  assert.ok(upserts[0].payload.every((r) => r.rate_date === today && r.source === 'currency-api'));
  const purge = db.calls.find((c) => c.table === 'fx_rates_daily' && c.op === 'delete');
  assert.deepEqual(plain(purge.filters), [['lt', 'rate_date', isoShift(today,-90)]]);
  const run = runUpdate(db);
  assert.equal(run.payload.status, 'ok');
  assert.equal(run.payload.created_count, 9);
  const insert = db.calls.find((c) => c.table === 'cron_job_runs' && c.op === 'insert');
  assert.equal(insert.payload.job, 'fx_rates');
  assert.equal(insert.payload.invoked_by, 'cron');
  // G8: panggilan sisanya ke sumber kedua (Frankfurter), bukan mirror lain.
  const primary = f.calls.filter((u) => !u.includes('api.frankfurter.dev'));
  assert.equal(primary.length, 1, 'mirror pertama hari ini sudah cukup');
  assert.match(primary[0], /currency-api@\d{4}-\d{2}-\d{2}\//);
  // Tidak ada penulisan data pengguna sama sekali.
  const tables = new Set(db.calls.filter((c) => c.table).map((c) => c.table));
  assert.deepEqual([...tables].sort(), ['cron_job_runs', 'fx_rates_daily']);
});

test('v3.40 job fx_rates: data hari ini belum terbit -> mirror lain lalu kemarin; rate_date = kemarin', async () => {
  const today = wibDay(0);
  const yesterday = isoShift(today, -1);
  const db = fxDb();
  const f = fxFetch((url) => (url.includes(yesterday) ? { status: 200, body: payloadFor(yesterday) } : { status: 404 }));
  const { handler } = loadBot(db, f);
  const res = await handler(cronReq());
  assert.equal(res.status, 200);
  assert.equal((await res.json()).rate_date, yesterday);
  const primary = f.calls.filter((u) => !u.includes('api.frankfurter.dev'));
  assert.equal(primary.length, 3);
  assert.ok(primary[0].includes(`@${today}/`) && primary[1].startsWith(`https://${today}.`) && primary[2].includes(`@${yesterday}/`));
  const up = db.calls.find((c) => c.table === 'fx_rates_daily' && c.op === 'upsert');
  assert.ok(up.payload.every((r) => r.rate_date === yesterday));
});

test('v3.40 job fx_rates: nilai aneh -> run error, TIDAK menulis apa pun, tidak mencari mirror lain', async () => {
  const today = wibDay(0);
  const db = fxDb();
  const f = fxFetch(() => ({ status: 200, body: payloadFor(today, { usd: 1 }) }));
  const { handler } = loadBot(db, f);
  const res = await handler(cronReq());
  assert.equal(res.status, 500);
  const body = await res.json();
  assert.equal(body.code, 'job_failed');
  assert.equal(db.calls.filter((c) => c.table === 'fx_rates_daily').length, 0, 'tidak ada upsert');
  assert.equal(db.calls.filter((c) => c.table === 'fx_rates_daily' && c.op === 'delete').length, 0, 'tidak ada purge');
  assert.equal(f.calls.length, 1, 'payload tidak lolos validasi menghentikan run');
  const run = runUpdate(db);
  assert.equal(run.payload.status, 'error');
  assert.match(run.payload.error, /fx_rates: kurs hilang\/di luar rentang: USD/);
});

test('v3.40 job fx_rates: semua sumber gagal -> error tanpa tulis; upsert gagal -> tanpa purge', async () => {
  const db = fxDb();
  const f = fxFetch(() => new Error('network down'));
  const { handler } = loadBot(db, f);
  const res = await handler(cronReq());
  assert.equal(res.status, 500);
  assert.equal(f.calls.length, 4, 'dua mirror x dua tanggal dicoba');
  assert.equal(db.calls.filter((c) => c.table === 'fx_rates_daily').length, 0);
  assert.match(runUpdate(db).payload.error, /sumber kurs tidak tersedia \(fetch gagal\)/);

  const today = wibDay(0);
  const db2 = fxDb({ upsertError: { message: 'permission denied' } });
  const { handler: h2 } = loadBot(db2, fxFetch(() => ({ status: 200, body: payloadFor(today) })));
  const res2 = await h2(cronReq());
  assert.equal(res2.status, 500);
  assert.equal(db2.calls.filter((c) => c.table === 'fx_rates_daily' && c.op === 'delete').length, 0);
  assert.match(runUpdate(db2).payload.error, /fx_rates upsert: permission denied/);

  const db3 = fxDb({ purgeError: { message: 'function missing' } });
  const { handler: h3 } = loadBot(db3, fxFetch(() => ({ status: 200, body: payloadFor(today) })));
  const res3 = await h3(cronReq());
  assert.equal(res3.status, 500, 'purge gagal = run error (watchdog mengabarkan)');
  assert.equal(db3.calls.filter((c) => c.table === 'fx_rates_daily' && c.op === 'upsert').length, 1, 'kurs hari ini tetap tersimpan');
  assert.match(runUpdate(db3).payload.error, /fx_rates purge: function missing/);
});

test('v3.40 fx L1 murni: compareFxWithPrevious — lompatan > 10% dari baris terakhir ditolak, tanpa baris lama lolos', () => {
  const fx = loadFxPure();
  const rows = plain(fx.parseFxPayload(payloadFor('2026-12-28'), { todayIso: '2026-12-28', fetchedAt: '2026-12-28T00:00:00Z' })).rows;
  assert.deepEqual(plain(fx.compareFxWithPrevious(rows, [])), { ok: true }, 'belum ada baris lama = lolos');
  const prev = [
    { currency: 'USD', rate_idr: '18000', rate_date: '2026-12-27' },
    { currency: 'USD', rate_idr: 9000, rate_date: '2026-12-01' }, // lebih lama, diabaikan
    { currency: 'JPY', rate_idr: 112, rate_date: '2026-12-27' },
  ];
  assert.deepEqual(plain(fx.compareFxWithPrevious(rows, prev)), { ok: true }, 'USD +2,5% dan JPY +1,4% wajar');
  const hijack = rows.map((r) => (r.currency === 'USD' ? { ...r, rate_idr: r.rate_idr * 2 } : r));
  const bad = plain(fx.compareFxWithPrevious(hijack, prev));
  assert.equal(bad.ok, false);
  assert.match(bad.error, /perubahan kurs > 10% dibanding kurs tersimpan: USD \+104\.9% dari 2026-12-27/);
  // Tepat di batas lolos; sedikit di atas batas ditolak (turun juga).
  const edge = [{ ...rows[0], currency: 'USD', rate_idr: 19800 }];
  assert.equal(fx.compareFxWithPrevious(edge, [{ currency: 'USD', rate_idr: 18000, rate_date: '2026-12-27' }]).ok, true);
  const down = [{ ...rows[0], currency: 'USD', rate_idr: 16000 }];
  assert.match(plain(fx.compareFxWithPrevious(down, [{ currency: 'USD', rate_idr: 18000, rate_date: '2026-12-27' }])).error, /USD -11\.1%/);
  // Baris bertanggal sama/lebih baru (jalan ulang) bukan pembanding.
  assert.equal(fx.compareFxWithPrevious(hijack, [{ currency: 'USD', rate_idr: 18000, rate_date: '2026-12-28' }]).ok, true);
  assert.equal(fx.FX_MAX_DAILY_CHANGE, 0.1);
  assert.equal(fx.fxPreviousSince('2026-12-28'), '2026-11-28');
});

test('v3.40 job fx_rates L1: kurs 2x lipat dari kemarin -> run error TANPA tulis, alasan di cron_job_runs', async () => {
  const today = wibDay(0);
  const yesterday = isoShift(today, -1);
  const previous = Object.entries(RATES).map(([currency, rate]) => ({ currency, rate_idr: rate, rate_date: yesterday }));
  const db = fxDb({ previous });
  const f = fxFetch(() => ({ status: 200, body: payloadFor(today, { usd: 1 / (RATES.USD * 2) }) }));
  const { handler } = loadBot(db, f);
  const res = await handler(cronReq());
  assert.equal(res.status, 500);
  const fx = db.calls.filter((c) => c.table === 'fx_rates_daily');
  assert.deepEqual(fx.map((c) => c.op), ['select'], 'hanya membaca pembanding, tidak ada upsert');
  const sel = fx[0];
  assert.deepEqual(plain(sel.filters.find((x) => x[0] === 'lt')), ['lt', 'rate_date', today]);
  assert.deepEqual(plain(sel.filters.find((x) => x[0] === 'gte')), ['gte', 'rate_date', isoShift(today, -30)]);
  assert.equal(db.calls.filter((c) => c.table === 'fx_rates_daily' && c.op === 'delete').length, 0);
  const run = runUpdate(db);
  assert.equal(run.payload.status, 'error');
  assert.match(run.payload.error, /^fx_rates: perubahan kurs > 10% dibanding kurs tersimpan: USD \+100\.0% dari \d{4}-\d{2}-\d{2}/);

  // Perubahan wajar -> lolos dan menulis.
  const ok = fxDb({ previous });
  const { handler: h2 } = loadBot(ok, fxFetch(() => ({ status: 200, body: payloadFor(today) })));
  assert.equal((await h2(cronReq())).status, 200);
  assert.equal(ok.calls.filter((c) => c.table === 'fx_rates_daily' && c.op === 'upsert').length, 1);

  // Gagal membaca pembanding -> tidak menulis (gagal tertutup).
  const broken = fxDb({ selectError: { message: 'timeout' } });
  const { handler: h3 } = loadBot(broken, fxFetch(() => ({ status: 200, body: payloadFor(today) })));
  assert.equal((await h3(cronReq())).status, 500);
  assert.equal(broken.calls.filter((c) => c.table === 'fx_rates_daily' && c.op === 'upsert').length, 0);
  assert.match(runUpdate(broken).payload.error, /fx_rates baca kurs lama: timeout/);
});

test('v3.40 job fx_rates: JWT pengguna tidak bisa memicu job (hanya cron)', async () => {
  const db = createFakeDb({
    getUser: () => ({ data: { user: { id: 'user-1' } } }),
    profiles: () => ({ data: { status: 'active' }, error: null }),
  });
  const f = fxFetch(() => ({ status: 200, body: payloadFor(wibDay(0)) }));
  const { handler } = loadBot(db, f);
  const res = await handler(new Request(URL_BOT, {
    method: 'POST',
    headers: { authorization: 'Bearer user-jwt', 'content-type': 'application/json' },
    body: JSON.stringify({ job: 'fx_rates' }),
  }));
  assert.equal(res.status, 403);
  assert.equal(f.calls.length, 0);
  assert.equal(db.calls.filter((c) => c.table === 'fx_rates_daily' || c.table === 'cron_job_runs').length, 0);
});

/* ============================================================
   3. Migrasi, manifest, docs/SETUP.md, jadwal, runner, config
   ============================================================ */

const MIGRATION = 'supabase/migrations/20261230130000_fx_rates_daily.sql';

test('v3.40 migrasi fx_rates_daily: kolom, CHECK, RLS, grant minimal, purge INVOKER, watchdog', () => {
  const sql = read(MIGRATION);
  assert.match(sql, /^begin;$/m);
  assert.match(sql, /^commit;$/m);
  assert.match(sql, /create table if not exists public\.fx_rates_daily \(/);
  for (const col of [/currency\s+text not null/, /rate_date\s+date not null/, /rate_idr\s+numeric not null/, /source\s+text not null/, /fetched_at timestamptz not null/]) {
    assert.match(sql, col);
  }
  assert.match(sql, /constraint fx_rates_daily_pkey primary key \(currency, rate_date\)/);
  assert.match(sql, /check \(currency ~ '\^\[A-Z\]\{3\}\$' and currency <> 'IDR'\)/);
  assert.match(sql, /check \(rate_idr > 0 and rate_idr < 1000000\)/);
  assert.match(sql, /alter table public\.fx_rates_daily enable row level security;/);
  assert.match(sql, /revoke all on table public\.fx_rates_daily from public, anon, authenticated;/);
  assert.match(sql, /grant select on table public\.fx_rates_daily to authenticated;/);
  assert.match(sql, /grant select, insert, update, delete on table public\.fx_rates_daily to service_role;/);
  assert.doesNotMatch(sql, /grant [^;]*(insert|update|delete)[^;]* to authenticated/i, 'klien tidak menulis');
  assert.doesNotMatch(sql, /grant [^;]* to (anon|public)\b/i);
  assert.match(sql, /create policy fx_rates_daily_select_authenticated on public\.fx_rates_daily\s+for select to authenticated\s+using \(true\);/);
  assert.equal((sql.match(/create policy/g) || []).length, 1, 'satu policy, hanya SELECT');
  const bodies = sql.split(/create or replace function /).slice(1);
  assert.equal(bodies.length, 2);
  for (const b of bodies) {
    const head = b.slice(0, b.indexOf('as $$'));
    assert.match(head, /security invoker/);
    assert.match(head, /set search_path = ''/);
  }
  assert.match(sql, /revoke all on function public\.purge_fx_rates_daily\(integer\) from public, anon, authenticated;/);
  assert.match(sql, /grant execute on function public\.purge_fx_rates_daily\(integer\) to service_role;/);
  assert.match(sql, /\('fx_rates', interval '26 hours'\)/);
  // Badan watchdog identik dengan v3.28 kecuali satu baris job baru.
  const fnBlock = (s) => s.slice(s.indexOf('create or replace function public.cron_watchdog_claim_alerts'), s.lastIndexOf('commit;'));
  const before = fnBlock(read('supabase/migrations/20261227130100_cron_watchdog_alerts.sql'));
  const after = fnBlock(sql).replace("      ('fx_rates', interval '26 hours'),\n", '');
  assert.equal(after, before);
});

test('v3.40 manifest applied + docs/SETUP.md Step 81 terpasang + runner + jadwal + config', () => {
  const manifest = JSON.parse(read('supabase/migrations-manifest.json'));
  assert.deepEqual(plain(manifest.migrations.filter(m => ['fx_rates_daily','setting_write_token'].includes(m.name))), [
  {
    "file": "20261230130000_fx_rates_daily.sql",
    "version": "20261230130000",
    "name": "fx_rates_daily",
    "ledgerVersion": "20261230110910",
    "status": "applied"
  },
  {
    "file": "20261230130100_setting_write_token.sql",
    "version": "20261230130100",
    "name": "setting_write_token",
    "ledgerVersion": "20261230110928",
    "status": "applied"
  }
]);
  assert.ok(read('tests/sql/ci-run-release-migrations.sh').includes('for migration in supabase/migrations/*.sql'));
  const setupDoc = read('docs/SETUP.md');
  const block = setupDoc.split('#### Step 81')[1].split('####')[0];
  assert.match(block, /20261230130000_fx_rates_daily\.sql/);
  assert.match(block, /\*\*Sudah terpasang di produksi\.\*\*/);
  assert.match(block, /Jalankan sesudah Step 80\./);
  assert.match(setupDoc, /supabase\/migrations\/20261230130000_fx_rates_daily\.sql/);
  const runner = read('tests/sql/ci-run-release-migrations.sh');
  assert.match(runner, /apply tests\/sql\/fx-rates-daily-regression\.sql/);
  const reg = read('tests/sql/fx-rates-daily-regression.sql');
  assert.match(reg, /authenticated seharusnya tidak bisa INSERT/);
  assert.match(reg, /anon seharusnya tidak bisa membaca/);
  assert.match(reg, /^rollback;$/m);
  const schedule = read('supabase/schedule.sql');
  assert.match(schedule, /select cron\.unschedule\('mk-fx-rates'\) where exists \(select 1 from cron\.job where jobname = 'mk-fx-rates'\);/);
  const block2 = schedule.slice(schedule.indexOf("select cron.schedule('mk-fx-rates'"));
  assert.match(block2, /^select cron\.schedule\('mk-fx-rates', '0 0 \* \* \*', \$\$/);
  assert.match(block2, /'x-cron-secret', \(select decrypted_secret from vault\.decrypted_secrets where name = 'cron_secret'\)/);
  assert.match(block2, /body := jsonb_build_object\('job', 'fx_rates'\)/);
  assert.match(schedule, /fx-rates\s+07:00 WIB = 00:00 UTC/);
  const toml = read('supabase/config.toml');
  assert.match(toml, /\[functions\.telegram-bot\]\nverify_jwt = false/);
  const jobs = read('supabase/functions/telegram-bot/jobs.ts');
  assert.match(jobs, /import \{\n  FX_KEEP_DAYS, FX_SECOND_SOURCE, compareFxWithPrevious, crossCheckFx, fxCandidateDates, fxPreviousSince,\n  fxSecondSourceUrl, fxSourceUrls, parseFxPayload, parseSecondSourcePayload,\n\} from '\.\/fx-rates\.ts';/);
  // L1: pembanding dibaca SEBELUM upsert.
  const fxFn = jobs.slice(jobs.indexOf('async function fxRatesDaily()'));
  assert.ok(fxFn.indexOf('compareFxWithPrevious(parsed.rows') < fxFn.indexOf(".upsert(parsed.rows"));
  assert.match(jobs, /fx_rates: fxRatesDaily/);
  assert.match(jobs, /!\['refresh_prices', 'reminder_test'\]\.includes\(job\)/, 'jalur JWT tetap hanya dua job');
});

/* ============================================================
   4. Klien: handler baca + panel usulan (lazy)
   ============================================================ */

test('v3.40 klien: api_getFxRateSuggestions hanya membaca 7 hari terakhir; tabel belum ada = available:false', async () => {
  const calls = [];
  let mode = 'ok';
  const sb = {
    from: (table) => {
      const q = { table, ops: [] };
      const chain = {
        select: (c) => { q.ops.push(['select', c]); return chain; },
        gte: (c, v) => { q.ops.push(['gte', c, v]); return chain; },
        order: (c, o) => { q.ops.push(['order', c, o]); return chain; },
        limit: (n) => { q.ops.push(['limit', n]); return chain; },
        then: (res, rej) => {
          calls.push(q);
          const out = mode === 'missing'
            ? { data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.fx_rates_daily' in the schema cache" } }
            : mode === 'denied'
              ? { data: null, error: { code: '42501', message: 'permission denied' } }
              : { data: [{ currency: 'USD', rate_idr: 18444.8967, source: 'currency-api', rate_date: '2026-12-27', fetched_at: 'x' }], error: null };
          return Promise.resolve(out).then(res, rej);
        },
      };
      return chain;
    },
  };
  const core = {
    sb, handlers: {},
    fail: (error) => { if (error) throw Object.assign(new Error(error.message), { code: error.code }); },
    num: Number, ymd: (d) => d.toISOString().slice(0, 10),
  };
  const sandbox = { console, window: null, Date, JSON, Math, Promise, Object, Array, Number, String, Set, Map, RegExp, Error };
  sandbox.window = sandbox;
  sandbox.__mkSb = core;
  vm.runInNewContext(read('web/supabase-portfolio.js'), sandbox, { filename: 'supabase-portfolio.js' });
  const res = plain(await core.handlers.api_getFxRateSuggestions());
  assert.equal(res.available, true);
  assert.equal(res.rows.length, 1);
  assert.equal(calls[0].table, 'fx_rates_daily');
  assert.deepEqual(plain(calls[0].ops.map((o) => o[0])), ['select', 'gte', 'order', 'limit']);
  assert.equal(calls[0].ops[0][1], 'currency,rate_idr,source,rate_date,fetched_at');
  assert.equal(calls[0].ops[1][1], 'rate_date');
  mode = 'missing';
  assert.deepEqual(plain(await core.handlers.api_getFxRateSuggestions()), { available: false, rows: [] });
  mode = 'denied';
  await assert.rejects(core.handlers.api_getFxRateSuggestions(), /permission denied/);
  // Tidak ada jalur klien yang MENULIS tabel kurs global.
  for (const f of fs.readdirSync('web').filter((x) => x.endsWith('.js'))) {
    const src = read(`web/${f}`);
    assert.doesNotMatch(src, /from\('fx_rates_daily'\)\s*\.(insert|upsert|update|delete)/, f);
  }
  assert.doesNotMatch(read('web/supabase-core.js'), /fx_rates_daily/, 'tidak ikut getInitialData');
});

function loadI18n() {
  const html = read('src/i18n.html');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const sandbox = {
    localStorage: { getItem: () => 'id', setItem: () => {} },
    document: { addEventListener: () => {}, querySelectorAll: () => [] },
    window: {},
    console,
  };
  return vm.runInNewContext(`${script}\n({ id: I18N.id, en: I18N.en });`, sandbox);
}

function loadKursUi({ wallets, currencyRates = {}, serverRes, swalResponses = [] } = {}) {
  const i18n = loadI18n();
  const elements = {};
  const panel = { id: 'fxSuggestPanel', html: '', textContent: '', classList: { set: new Set(['hide']), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); } } };
  elements.fxSuggestPanel = panel;
  const calls = [];
  const swalCalls = [];
  const refreshes = [];
  const sandbox = {
    console, Intl, Date, JSON, Math, Promise, Object, Array, Number, String, Set, Map, RegExp, Error,
    document: { getElementById: (id) => elements[id] || null },
    DB: { wallets, currencyRates: plain(currencyRates) },
    t: (k) => i18n.id[k] || k,
    escapeHtmlJS: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    renderHtml: (el, html) => { el.html = html; },
    getSwalClass: () => '',
    showActionError: (e) => { throw e; },
    Swal: { fire: async (opts) => { swalCalls.push(opts); const n = swalResponses.shift(); return n || { isConfirmed: false }; } },
    callServer: async (fn, ...args) => {
      calls.push(plain({ fn, args }));
      if (fn === 'api_getFxRateSuggestions') {
        if (serverRes instanceof Error) throw serverRes;
        return serverRes;
      }
      if (fn === 'api_saveCurrencyRates') return { currencyRates: args[0] };
      throw new Error('tak terduga ' + fn);
    },
    refreshFromServer: async (payload) => {
      refreshes.push(plain(payload));
      if (payload && payload.currencyRates) sandbox.DB.currencyRates = payload.currencyRates;
    },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(read('web/finance-analysis-core.js'), sandbox, { filename: 'finance-analysis-core.js' });
  vm.runInNewContext(read('web/ui-kurs-usulan.js'), sandbox, { filename: 'ui-kurs-usulan.js' });
  return { sandbox, panel, calls, swalCalls, refreshes, api: sandbox.mkKursUsulan };
}

const W = (id, currency) => ({ id, name: id, kind: 'bank', currency });
const SERVER_ROWS = [
  { currency: 'USD', rate_idr: 18400, source: 'currency-api', rate_date: '2026-12-26', fetched_at: '2026-12-26T00:00:01Z' },
  { currency: 'USD', rate_idr: 18444.8967, source: 'currency-api', rate_date: '2026-12-27', fetched_at: '2026-12-27T00:00:01Z' },
  { currency: 'SGD', rate_idr: 14180.0402, source: 'currency-api', rate_date: '2026-12-27', fetched_at: '2026-12-27T00:00:01Z' },
  { currency: 'JPY', rate_idr: 113.6086, source: 'currency-api', rate_date: '2026-12-27', fetched_at: '2026-12-27T00:00:01Z' },
  { currency: 'EUR', rate_idr: -5, source: 'x', rate_date: '2026-12-27' },
  { currency: 'eur', rate_idr: 19702.1, source: 'x', rate_date: 'bukan-tanggal' },
];
const tick = () => new Promise((r) => setTimeout(r, 0));

test('v3.40 usulan kurs: baris terbaru per mata uang, baris rusak dibuang, hanya mata uang dompet', () => {
  const { api } = loadKursUi({ wallets: [] });
  const latest = plain(api.latestRatesByCurrency(SERVER_ROWS));
  assert.deepEqual(Object.keys(latest).sort(), ['JPY', 'SGD', 'USD']);
  assert.equal(latest.USD.rate, 18444.8967);
  assert.equal(latest.USD.rateDate, '2026-12-27');
  const rows = plain(api.buildFxSuggestionRows({
    wallets: [W('a', 'IDR'), W('b', 'USD'), W('c', 'USDT'), W('d', 'USD')],
    savedRates: { USD: { rate: 16000, updatedAt: '2026-12-01', source: 'manual' } },
    rows: SERVER_ROWS,
  }));
  assert.deepEqual(rows.map((r) => r.code), ['USD', 'USDT']);
  assert.equal(rows[0].suggestion.rate, 18444.8967);
  assert.equal(rows[0].saved.rate, 16000);
  assert.equal(rows[0].applied, false);
  assert.equal(rows[1].suggestion, null, 'USDT tanpa usulan otomatis (bukan ISO tiga huruf)');
});

test('v3.40 usulan kurs: applyFxSuggestions hanya mengganti kode yang dipilih, kurs lain utuh', () => {
  const { api } = loadKursUi({ wallets: [] });
  const saved = { USD: { rate: 16000, updatedAt: '2026-12-01', source: 'manual' }, SGD: { rate: 12000, updatedAt: '2026-11-01', source: 'manual' } };
  const rows = api.buildFxSuggestionRows({ wallets: [W('u', 'USD'), W('s', 'SGD'), W('j', 'JPY')], savedRates: saved, rows: SERVER_ROWS });
  const next = plain(api.applyFxSuggestions(saved, rows, ['USD']));
  assert.deepEqual(next.USD, { rate: 18444.8967, updatedAt: '2026-12-27', source: 'currency-api' });
  assert.deepEqual(next.SGD, saved.SGD, 'SGD tidak disentuh');
  assert.equal(next.JPY, undefined, 'JPY tidak dipilih -> tidak ditambahkan');
  const all = plain(api.applyFxSuggestions(saved, rows, ['USD', 'SGD', 'JPY']));
  assert.equal(all.JPY.rate, 113.6086);
  // Lolos normalisasi server-side yang sama (api_saveCurrencyRates).
  const core = require('../web/finance-analysis-core.js');
  assert.deepEqual(plain(core.normalizeManualRates(all)), all);
});

test('v3.40 panel: pengguna Rupiah saja -> panel tersembunyi tanpa query apa pun', async () => {
  const ctx = loadKursUi({ wallets: [W('a', 'IDR')], serverRes: { available: true, rows: SERVER_ROWS } });
  ctx.panel.classList.remove('hide');
  ctx.sandbox.renderFxSuggestPanel();
  await tick();
  assert.equal(ctx.panel.classList.contains('hide'), true);
  assert.deepEqual(ctx.calls, []);
});

test('v3.40 panel: tampil "1 USD = Rp X (sumber, tanggal)" + Pakai/Pakai semua; render TIDAK menyimpan kurs', async () => {
  const ctx = loadKursUi({
    wallets: [W('a', 'IDR'), W('b', 'USD'), W('c', 'SGD')],
    currencyRates: { USD: { rate: 16000, updatedAt: '2026-12-01', source: 'manual' } },
    serverRes: { available: true, rows: SERVER_ROWS },
  });
  ctx.sandbox.renderFxSuggestPanel();
  assert.match(ctx.panel.html, /Memuat usulan kurs/);
  assert.match(ctx.panel.html, /role="status"/);
  await tick(); await tick();
  const html = ctx.panel.html;
  assert.equal(ctx.panel.classList.contains('hide'), false);
  assert.match(html, /Usulan kurs hari ini/);
  assert.match(html, /1 USD = Rp 18\.444,9 \(currency-api, 27 Des 2026\)/);
  assert.match(html, /1 SGD = Rp 14\.180,04 \(currency-api, 27 Des 2026\)/);
  assert.match(html, /Tersimpan: Rp 16\.000 · diubah 1 Des 2026/);
  // L1: perubahan % terhadap kurs tersimpan, peringatan bila > 10%.
  assert.match(html, /<p class="text-xs tabular-nums break-words font-bold text-amber-700 dark:text-amber-400"><i class="ph ph-warning" aria-hidden="true"><\/i> Berubah \+15,3% dari kurs tersimpan\. Lebih dari 10% — periksa dulu sebelum dipakai\.<\/p>/);
  const sgdItem = html.split('<li').find((li) => li.includes('1 SGD ='));
  assert.doesNotMatch(sgdItem, /Berubah/, 'SGD tanpa kurs tersimpan dan tanpa usulan sebelumnya: tanpa persen');
  assert.match(html, /data-action="useFxSuggestion" data-arg="USD"/);
  assert.match(html, /data-action="useFxSuggestion" data-arg="SGD"/);
  assert.match(html, /aria-label="Pakai kurs usulan USD"/);
  assert.match(html, /data-action="useAllFxSuggestions"/);
  assert.match(html, /data-action="openCurrencyRatesModal"/, 'kurs manual tetap bisa diedit');
  assert.match(html, /min-h-11/, 'target sentuh >= 44px');
  assert.doesNotMatch(html, /onclick=/i);
  assert.deepEqual(ctx.calls.map((c) => c.fn), ['api_getFxRateSuggestions'], 'render hanya membaca');
  assert.deepEqual(ctx.refreshes, []);
  // Render ulang dalam 30 menit memakai cache (tanpa query ulang).
  ctx.sandbox.renderFxSuggestPanel();
  await tick();
  assert.equal(ctx.calls.length, 1);
});

test('v3.40 panel: sumber dari server di-escape (tidak ada HTML mentah)', async () => {
  const ctx = loadKursUi({
    wallets: [W('b', 'USD')],
    serverRes: { available: true, rows: [{ currency: 'USD', rate_idr: 18000, source: '<img src=x onerror=alert(1)>', rate_date: '2026-12-27', fetched_at: 'a' }] },
  });
  ctx.sandbox.renderFxSuggestPanel();
  await tick(); await tick();
  assert.doesNotMatch(ctx.panel.html, /<img/);
  assert.match(ctx.panel.html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('v3.40 panel: "Pakai" menyimpan lewat api_saveCurrencyRates atas aksi pengguna, lalu "Sudah dipakai"', async () => {
  const ctx = loadKursUi({
    wallets: [W('b', 'USD'), W('c', 'SGD')],
    currencyRates: { SGD: { rate: 12000, updatedAt: '2026-11-01', source: 'manual' } },
    serverRes: { available: true, rows: SERVER_ROWS },
    swalResponses: [{ isConfirmed: true }],
  });
  ctx.sandbox.renderFxSuggestPanel();
  await tick(); await tick();
  const ok = await ctx.sandbox.useFxSuggestion('USD');
  assert.equal(ok, true);
  // USD belum punya kurs tersimpan -> konfirmasi dulu (L1).
  assert.equal(ctx.swalCalls[0].title, 'Pakai kurs usulan USD?');
  assert.match(ctx.swalCalls[0].html, /USD: belum ada → Rp 18\.444,9 \(\+0,2%\)/, 'persen dari usulan sebelumnya');
  const save = ctx.calls.find((c) => c.fn === 'api_saveCurrencyRates');
  assert.deepEqual(save.args[0], {
    SGD: { rate: 12000, updatedAt: '2026-11-01', source: 'manual' },
    USD: { rate: 18444.8967, updatedAt: '2026-12-27', source: 'currency-api' },
  });
  assert.equal(ctx.refreshes.length, 1);
  assert.match(ctx.panel.html, /Sudah dipakai/);
  assert.doesNotMatch(ctx.panel.html, /data-arg="USD"/);
  assert.match(ctx.panel.html, /data-arg="SGD"/);
  // Usulan yang sudah dipakai tidak disimpan ulang.
  assert.equal(await ctx.sandbox.useFxSuggestion('USD'), false);
  assert.equal(ctx.calls.filter((c) => c.fn === 'api_saveCurrencyRates').length, 1);
});

test('v3.40 panel: "Pakai semua" minta konfirmasi; batal = tidak menyimpan; setuju = semua usulan', async () => {
  const ctx = loadKursUi({
    wallets: [W('b', 'USD'), W('c', 'SGD'), W('d', 'USDC')],
    currencyRates: { USD: { rate: 16000, updatedAt: '2026-12-01', source: 'manual' } },
    serverRes: { available: true, rows: SERVER_ROWS },
    swalResponses: [{ isConfirmed: false }, { isConfirmed: true }, undefined],
  });
  ctx.sandbox.renderFxSuggestPanel();
  await tick(); await tick();
  assert.equal(await ctx.sandbox.useAllFxSuggestions(), false);
  assert.equal(ctx.calls.filter((c) => c.fn === 'api_saveCurrencyRates').length, 0);
  assert.match(ctx.swalCalls[0].html, /USD: Rp 16\.000 → Rp 18\.444,9 \(\+15,3%\) Lebih dari 10%/);
  assert.match(ctx.swalCalls[0].html, /class="py-1 tabular-nums font-bold text-amber-700 dark:text-amber-400">USD/);
  assert.match(ctx.swalCalls[0].html, /SGD: belum ada → Rp 14\.180,04<\/li>/);
  assert.equal(await ctx.sandbox.useAllFxSuggestions(), true);
  const save = ctx.calls.find((c) => c.fn === 'api_saveCurrencyRates');
  assert.deepEqual(Object.keys(save.args[0]).sort(), ['SGD', 'USD']);
  assert.equal(save.args[0].USDC, undefined, 'USDC tanpa usulan tidak diubah');
});

test('v3.40 panel L1: "Pakai" satu mata uang — perubahan kecil langsung; > 10% minta konfirmasi, batal = tidak menyimpan', async () => {
  const small = loadKursUi({
    wallets: [W('b', 'USD')],
    currencyRates: { USD: { rate: 18300, updatedAt: '2026-12-20', source: 'manual' } },
    serverRes: { available: true, rows: SERVER_ROWS },
  });
  small.sandbox.renderFxSuggestPanel();
  await tick(); await tick();
  assert.match(small.panel.html, /<p class="text-xs tabular-nums break-words text-slate-500 dark:text-slate-400">Berubah \+0,8% dari kurs tersimpan\.<\/p>/);
  assert.equal(await small.sandbox.useFxSuggestion('USD'), true);
  assert.equal(small.swalCalls.filter((c) => c.showCancelButton).length, 0, 'tanpa dialog konfirmasi');
  assert.equal(small.calls.filter((c) => c.fn === 'api_saveCurrencyRates').length, 1);

  const big = loadKursUi({
    wallets: [W('b', 'USD')],
    currencyRates: { USD: { rate: 16000, updatedAt: '2026-12-01', source: 'manual' } },
    serverRes: { available: true, rows: SERVER_ROWS },
    swalResponses: [{ isConfirmed: false }, { isConfirmed: true }],
  });
  big.sandbox.renderFxSuggestPanel();
  await tick(); await tick();
  assert.equal(await big.sandbox.useFxSuggestion('USD'), false);
  assert.equal(big.swalCalls[0].icon, 'warning');
  assert.match(big.swalCalls[0].html, /USD: Rp 16\.000 → Rp 18\.444,9 \(\+15,3%\)/);
  assert.match(big.swalCalls[0].html, /Perubahannya lebih dari 10%/);
  assert.equal(big.calls.filter((c) => c.fn === 'api_saveCurrencyRates').length, 0, 'batal = tidak ada simpan');
  assert.equal(await big.sandbox.useFxSuggestion('USD'), true);
  assert.equal(big.calls.filter((c) => c.fn === 'api_saveCurrencyRates').length, 1);

  const api = big.api;
  const rows = api.buildFxSuggestionRows({ wallets: [W('b', 'USD')], savedRates: {}, rows: SERVER_ROWS });
  assert.equal(rows[0].changeBasis, 'previous');
  assert.equal(api.needsConfirm(rows[0]), true, 'belum ada kurs tersimpan -> konfirmasi');
  assert.equal(api.formatPct(-12.34), '−12,3%');
  assert.equal(api.BIG_CHANGE_PCT, 10);
});

test('v3.40 panel: tabel belum terpasang / gagal muat -> pesan jujur, kurs manual tetap bisa diatur', async () => {
  const off = loadKursUi({ wallets: [W('b', 'USD')], serverRes: { available: false, rows: [] } });
  off.sandbox.renderFxSuggestPanel();
  await tick(); await tick();
  assert.match(off.panel.html, /Usulan kurs belum tersedia/);
  assert.match(off.panel.html, /openCurrencyRatesModal/);
  assert.doesNotMatch(off.panel.html, /useFxSuggestion/);

  const err = loadKursUi({ wallets: [W('b', 'USD')], serverRes: new Error('offline') });
  err.sandbox.renderFxSuggestPanel();
  await tick(); await tick();
  assert.match(err.panel.html, /gagal dimuat/);
  assert.match(err.panel.html, /data-action="retryFxSuggestions"/);
  err.sandbox.renderFxSuggestPanel();
  await tick();
  assert.equal(err.calls.length, 1, 'gagal tidak memicu query ulang tiap render');
});

/* ============================================================
   5. Wiring lazy + i18n
   ============================================================ */

function parseArray(src, name) {
  const m = new RegExp(`(?:const|var) ${name} = \\[([\\s\\S]*?)\\];`).exec(src);
  return [...m[1].replace(/\/\/.*$/gm, '').matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

test('v3.40 wiring: modul lazy sebelum ui-category-icons.js, panel berpagar dompet valas, markup tersembunyi', () => {
  const build = parseArray(read('build.mjs'), 'LAZY_MODULES');
  const lazySrc = read('web/lazy-modules.js');
  const loader = parseArray(lazySrc, 'LAZY_MODULE_FILES');
  assert.deepEqual(build, loader);
  for (const list of [build, loader]) {
    assert.ok(list.indexOf('ui-kurs-usulan.js') !== -1 && list.indexOf('ui-kurs-usulan.js') < list.indexOf('ui-category-icons.js'));
  }
  assert.match(lazySrc, /installLazyProxy\('renderFxSuggestPanel', 'ui-kurs-usulan\.js'/);
  assert.match(lazySrc, /register\('settings', 'renderFxSuggestPanel'/);
  const settings = read('src/settings.html');
  // Tanpa aria-live di wadah: render ulang panel tidak dibacakan ulang
  // seluruhnya; pesan muat/gagal memakai role="status" sendiri.
  assert.match(settings, /<div id="fxSuggestPanel" class="hide [^"]*"><\/div>/);
  // Gerbang proxy: tanpa dompet valas = tidak memuat modul.
  const sandbox = { document: undefined, console, isDataReady: true, DB: { wallets: [{ currency: 'IDR' }] } };
  sandbox.window = sandbox;
  vm.runInNewContext(lazySrc, sandbox, { filename: 'lazy-modules.js' });
  assert.equal(sandbox.mkLazy.__gates.fxSuggestMayShow(), false);
  sandbox.DB.wallets.push({ currency: 'SGD' });
  assert.equal(sandbox.mkLazy.__gates.fxSuggestMayShow(), true);
  sandbox.isDataReady = false;
  assert.equal(sandbox.mkLazy.__gates.fxSuggestMayShow(), false);
});

test('v3.40 i18n: kunci fx.* berpasangan ID/EN dan tidak kosong', () => {
  const { id, en } = loadI18n();
  const ids = Object.keys(id).filter((k) => k.startsWith('fx.')).sort();
  const ens = Object.keys(en).filter((k) => k.startsWith('fx.')).sort();
  assert.ok(ids.length >= 20);
  assert.deepEqual(ids, ens);
  for (const k of ids) {
    assert.ok(id[k].trim() && en[k].trim(), k);
  }
  assert.equal(id['fx.suggest_line'], '1 {cur} = {rate} ({source}, {date})');
  const src = read('web/ui-kurs-usulan.js');
  for (const k of src.matchAll(/tr\('(fx\.[a-z_]+)'/g)) assert.ok(id[k[1]], `kunci ${k[1]} ada`);
});
