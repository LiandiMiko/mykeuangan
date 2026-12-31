/* tests/rotasi-kunci-s1-s2-s5.test.js — Rotasi kunci K1 (15 Des 2026)
   S1 rate limit refresh_prices, S2 kuota Gemini persisten,
   S5 probe drift role baca-saja, kesiapan kunci sb_publishable/
   sb_secret, gitleaks, dan gerbang wajib-update APK.
   Tes eksekusi memakai fake DB (bukan akun/data asli); semantik
   atomik SQL-nya dibuktikan regresi Postgres CI
   tests/sql/rotasi-kunci-s1-s2-s5-regression.sql. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

let stripTypeScriptTypes = null;
try { ({ stripTypeScriptTypes } = require('node:module')); } catch (_) { /* di bawah */ }
if (typeof stripTypeScriptTypes !== 'function') {
  throw new Error('Tes ini butuh Node >= 22.13 (stripTypeScriptTypes).');
}
const read = (p) => fs.readFileSync(p, 'utf8');

/* ---------- Fake Supabase secukupnya untuk telegram-bot ---------- */
function createFakeDb(opts = {}) {
  const tables = {
    profiles: [{ id: 'user-a', status: 'active' }],
    assets: [],
    cron_job_runs: [],
    telegram_chats: [],
    settings: [],
  };
  const calls = { rpc: [] };
  let seq = 0;
  class Builder {
    constructor(name) { this.name = name; this.mode = 'select'; this.filters = []; this.patch = null; this.rows = null; }
    select() { return this; }
    eq(col, val) { this.filters.push([col, val]); return this; }
    gte() { return this; }
    order() { return this; }
    range() { return this; }
    insert(rows) { this.mode = 'insert'; this.rows = Array.isArray(rows) ? rows : [rows]; return this; }
    update(patch) { this.mode = 'update'; this.patch = patch; return this; }
    upsert(row) { this.mode = 'insert'; this.rows = [row]; return this; }
    _matched() {
      return (tables[this.name] || []).filter((r) =>
        this.filters.every(([c, v]) => r[c] === v));
    }
    async maybeSingle() {
      const rows = this._matched();
      return { data: rows.length ? { ...rows[0] } : null, error: null };
    }
    then(resolve, reject) { return this._exec().then(resolve, reject); }
    async _exec() {
      if (this.mode === 'select') return { data: this._matched().map((r) => ({ ...r })), error: null };
      if (this.mode === 'insert') {
        const inserted = this.rows.map((r) => {
          const row = { ...r };
          if (row.id === undefined) row.id = `fake-${++seq}`;
          (tables[this.name] = tables[this.name] || []).push(row);
          return row;
        });
        return { data: inserted, error: null };
      }
      if (this.mode === 'update') {
        for (const r of this._matched()) Object.assign(r, this.patch);
        return { data: this._matched(), error: null };
      }
      return { data: [], error: null };
    }
  }
  return {
    tables, calls,
    from: (name) => new Builder(name),
    rpc: async (fn, args) => {
      calls.rpc.push({ fn, args });
      if (opts.rpc) return opts.rpc(fn, args);
      return { data: null, error: null };
    },
    auth: {
      getUser: async (token) => ({
        data: { user: token === 'valid-user-token' ? { id: 'user-a' } : null },
        error: null,
      }),
    },
  };
}

function loadTsModule(sandbox, relPath) {
  const src = read(relPath);
  let js = stripTypeScriptTypes(src, { mode: 'strip' });
  js = js.replace(/import\s*\{([\s\S]*?)\}\s*from\s*['"]npm:[^'"]+['"];?/g,
    (_m, names) => `const { ${names.split(',').map((s) => s.trim()).filter(Boolean).join(', ')} } = __deps.supabase;`);
  // B3: import helper bersama ../_shared/ di-inline dari file aslinya
  // (kode nyata, bukan stub) supaya harness vm tetap menguji perilaku asli.
  js = js.replace(/import\s*\{[\s\S]*?\}\s*from\s*['"]\.\.\/_shared\/supabase-key-from-env\.ts['"];?/g,
    () => stripTypeScriptTypes(
      fs.readFileSync('supabase/functions/_shared/supabase-key-from-env.ts', 'utf8'),
      { mode: 'strip' }).replace(/^export\s+/gm, ''));
  js = js.replace(/import\s*\{([\s\S]*?)\}\s*from\s*['"]\.\/([^'"]+)['"];?/g,
    (_m, names, mod) => `const { ${names.split(',').map((s) => s.trim()).filter(Boolean).join(', ')} } = __mods['./${mod}'];`);
  const exported = [...js.matchAll(/export\s+(?:const|let|var|async function|function)\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]);
  js = js.replace(/export\s+(const|let|var|async function|function)\s/g, '$1 ');
  const key = './' + relPath.split('/').pop();
  js += `\n__mods['${key}'] = { ${exported.join(', ')} };`;
  vm.runInNewContext(js, sandbox, { filename: relPath });
  return sandbox.__mods[key];
}

function loadBot(db, envOverrides = {}) {
  const registry = {};
  const envMap = new Map(Object.entries({
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    TELEGRAM_BOT_TOKEN: 'bot-token',
    TELEGRAM_WEBHOOK_SECRET: 'wh-secret',
    TELEGRAM_TOKEN_ENCRYPTION_KEY: 'enc-key-test',
    GEMINI_API_KEY: 'gemini-key',
    CRON_SECRET: 'cron-secret-test',
    APP_TIMEZONE: 'Asia/Jakarta',
    ...envOverrides,
  }));
  const createClientCalls = [];
  const load = (rel) => {
    const sandbox = {
      console,
      Deno: { env: { get: (k) => envMap.get(k) } },
      fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }),
      crypto: webcrypto,
      atob: (s) => Buffer.from(s, 'base64').toString('binary'),
      btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
      TextEncoder, TextDecoder, AbortSignal, Request, Response, Headers, URL,
      Math, Date, JSON, Object, Array, Promise, Number, String, Boolean, RegExp, Error, Map, Set, Intl,
      setTimeout, clearTimeout,
      __deps: {
        supabase: {
          createClient: (url, key) => { createClientCalls.push({ url, key }); return db; },
        },
      },
      __mods: registry,
    };
    sandbox.window = sandbox;
    return loadTsModule(sandbox, rel);
  };
  load('supabase/functions/telegram-bot/core.ts');
  load('supabase/functions/telegram-bot/wallets.ts');
  load('supabase/functions/telegram-bot/planning.ts');
  const ai = load('supabase/functions/telegram-bot/ai.ts');
  load('supabase/functions/telegram-bot/commands.ts');
  load('supabase/functions/telegram-bot/reminders.ts');
  load('supabase/functions/telegram-bot/reminders-bot.ts');
  load('supabase/functions/telegram-bot/fx-rates.ts');
  const jobs = load('supabase/functions/telegram-bot/jobs.ts');
  return { ai, jobs, createClientCalls };
}

const userReq = () => new Request('https://x.supabase.co/functions/v1/telegram-bot', {
  method: 'POST',
  headers: { authorization: 'Bearer valid-user-token', 'content-type': 'application/json' },
});

/* ---------- S1: rate limit refresh_prices ---------- */

test('S1: klaim ditolak server -> 429 rate_limited, harga tidak di-refresh', async () => {
  const db = createFakeDb({
    rpc: async (fn) => fn === 'claim_refresh_prices_slot'
      ? { data: [{ allowed: false, retry_after_seconds: 180 }], error: null }
      : { data: null, error: null },
  });
  const { jobs } = loadBot(db);
  const res = await jobs.handleJob(userReq(), 'refresh_prices', {});
  assert.equal(res.status, 429);
  const body = await res.json();
  assert.equal(body.code, 'rate_limited');
  assert.equal(body.retry_after_seconds, 180);
  assert.match(body.error, /1x per 5 menit/);
  assert.match(body.error, /3 menit lagi/);
});

test('S1: klaim lolos -> refresh jalan (aset kosong = updated 0)', async () => {
  const db = createFakeDb({
    rpc: async (fn) => fn === 'claim_refresh_prices_slot'
      ? { data: [{ allowed: true, retry_after_seconds: 0 }], error: null }
      : { data: null, error: null },
  });
  const { jobs } = loadBot(db);
  const res = await jobs.handleJob(userReq(), 'refresh_prices', {});
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.updated, 0);
});

test('S1: RPC klaim gagal -> 503 fail-closed, bukan refresh tanpa batas', async () => {
  const db = createFakeDb({
    rpc: async (fn) => fn === 'claim_refresh_prices_slot'
      ? { data: null, error: { code: 'PGRST202', message: 'function not found' } }
      : { data: null, error: null },
  });
  const { jobs } = loadBot(db);
  const res = await jobs.handleJob(userReq(), 'refresh_prices', {});
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, 'rate_limit_unavailable');
});

test('S1 migrasi: RPC atomik service_role saja, jendela 5 menit', () => {
  const mig = read('supabase/migrations/20261215090000_rate_limit_refresh_prices.sql');
  assert.match(mig, /on conflict \(user_id\) do update/);
  assert.match(mig, /interval '5 minutes'/);
  assert.match(mig, /revoke all on function public\.claim_refresh_prices_slot\(uuid\)\s*\n\s*from public, anon, authenticated/);
  assert.match(mig, /grant execute on function public\.claim_refresh_prices_slot\(uuid\)\s*\n\s*to service_role/);
  assert.match(mig, /enable row level security/);
});

test('S1 web: 429 server tidak jatuh ke refresh langsung browser', () => {
  const src = read('web/supabase-portfolio.js');
  assert.match(src, /info\.code === 'rate_limited' \|\| info\.status === 429/);
  assert.match(src, /err\.code === 'rate_limited'\) throw err/);
});

/* ---------- S2: kuota Gemini persisten ---------- */

test('S2: consumeGeminiQuota memakai RPC Postgres dengan batas per jenis', async () => {
  const seen = [];
  const db = createFakeDb({
    rpc: async (fn, args) => { seen.push([fn, args]); return { data: true, error: null }; },
  });
  const { ai } = loadBot(db);
  assert.equal(await ai.consumeGeminiQuota('user-a', 'ocr'), true);
  assert.equal(await ai.consumeGeminiQuota('user-a', 'parse'), true);
  assert.equal(await ai.consumeGeminiQuota('user-a', 'insight'), true);
  assert.deepEqual(seen.map(([, a]) => [a.p_kind, a.p_limit]),
    [['ocr', 10], ['parse', 30], ['insight', 3]]);
  assert.ok(seen.every(([fn]) => fn === 'consume_gemini_quota'));
});

test('S2: kuota habis dan DB gagal sama-sama menolak (fail-closed)', async () => {
  const habis = loadBot(createFakeDb({ rpc: async () => ({ data: false, error: null }) }));
  assert.equal(await habis.ai.consumeGeminiQuota('user-a', 'ocr'), false);
  const rusak = loadBot(createFakeDb({
    rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'missing' } }),
  }));
  assert.equal(await rusak.ai.consumeGeminiQuota('user-a', 'ocr'), false);
  const meledak = loadBot(createFakeDb({
    rpc: async () => { throw new Error('jaringan putus'); },
  }));
  assert.equal(await meledak.ai.consumeGeminiQuota('user-a', 'ocr'), false);
});

test('S2: tidak ada lagi counter in-memory; semua pemanggil menunggu kuota', () => {
  const ai = read('supabase/functions/telegram-bot/ai.ts');
  assert.doesNotMatch(ai, /new Map.*geminiQuota|geminiQuota\.set/);
  assert.match(ai, /await consumeGeminiQuota\(c\.uid, 'ocr'\)/);
  assert.match(ai, /await consumeGeminiQuota\(c\.uid, 'insight'\)/);
  assert.match(read('supabase/functions/telegram-bot/commands.ts'),
    /await consumeGeminiQuota\(c\.uid, 'parse'\)/);
  const mig = read('supabase/migrations/20261215090100_gemini_quota_persistent.sql');
  assert.match(mig, /on conflict \(user_id, kind\) do update/);
  assert.match(mig, /revoke all on function public\.consume_gemini_quota\(uuid, text, int\)\s*\n\s*from public, anon, authenticated/);
});

/* ---------- Kesiapan kunci format baru ---------- */

test('Edge: SUPABASE_SECRET_KEYS JSON default diutamakan atas legacy', () => {
  const db = createFakeDb();
  const { createClientCalls } = loadBot(db, {
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_contoh' }),
  });
  assert.equal(createClientCalls[0].key, 'sb_secret_contoh');
});

test('Edge: tanpa kunci baru, legacy tetap dipakai (deploy tidak mengganti kunci)', () => {
  const db = createFakeDb();
  const { createClientCalls } = loadBot(db);
  assert.equal(createClientCalls[0].key, 'service-key');
});

test('Edge: semua fungsi membaca kunci baru + supabase-js 2.119.2', () => {
  const files = [
    'supabase/functions/account-cleanup/index.ts',
    'supabase/functions/admin-password/index.ts',
    'supabase/functions/admin-reauth/index.ts',
    'supabase/functions/admin-user-ops/index.ts',
    'supabase/functions/delete-account/index.ts',
    'supabase/functions/telegram-setup/index.ts',
    'supabase/functions/webauthn/index.ts',
    'supabase/functions/telegram-bot/core.ts',
  ];
  for (const f of files) {
    const src = read(f);
    // B3: pembacaan env kunci baru hidup satu-satunya di _shared;
    // tiap fungsi wajib mengimpornya, bukan menyalin helper lagi.
    assert.match(src, /from '\.\.\/_shared\/supabase-key-from-env\.ts'/, f);
    assert.doesNotMatch(src, /function supabaseKeyFromEnv/, f);
    assert.match(src, /@supabase\/supabase-js@2\.119\.2/, f);
    assert.doesNotMatch(src, /Deno\.env\.get\('SUPABASE_SERVICE_ROLE_KEY'\)/, f);
    assert.doesNotMatch(src, /Deno\.env\.get\('SUPABASE_ANON_KEY'\)/, f);
  }
  const shared = read('supabase/functions/_shared/supabase-key-from-env.ts');
  assert.match(shared, /SUPABASE_SECRET_KEYS/);
  assert.match(shared, /SUPABASE_PUBLISHABLE_KEYS/);
});

test('Web: publishable diutamakan, activation sb_ tanpa Authorization Bearer', () => {
  const core = read('web/supabase-core.js');
  assert.match(core, /cfg\.SUPABASE_PUBLISHABLE_KEY \|\| cfg\.SUPABASE_ANON_KEY/);
  const sandbox = {
    console, setTimeout, clearTimeout, JSON, Set, Map, Promise,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    APP_CONFIG: {},
    escapeHtmlJS: (s) => String(s),
    mkActionAttrs: (a) => `data-action="${a}"`,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-activation.js'), sandbox);
  const req = sandbox.mkActivation.buildActivationRequest('app_open', {
    SUPABASE_URL: 'https://contoh.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_dummy',
    SUPABASE_ANON_KEY: 'anon-lama',
  });
  assert.equal(req.init.headers.apikey, 'sb_publishable_dummy');
  assert.equal(req.init.headers.Authorization, undefined);
});

/* ---------- S5: probe role baca-saja ---------- */

test('S5 migrasi: role tanpa password, hanya SELECT buku besar', () => {
  const mig = read('supabase/migrations/20261215090200_drift_probe_readonly_role.sql');
  assert.match(mig, /create role drift_probe_ro/);
  assert.doesNotMatch(mig, /password\s+'(?!\.\.\.)[^']+'/i);
  assert.match(mig, /grant select on table supabase_migrations\.schema_migrations\s*\n\s*to drift_probe_ro/);
  assert.match(mig, /nobypassrls/);
  assert.doesNotMatch(mig, /grant .* on table public\./i);
});

test('S5 workflow+probe: secret baru, tanpa service_role', async () => {
  const yml = read('.github/workflows/migration-drift-probe.yml');
  assert.match(yml, /DRIFT_PROBE_DATABASE_URL/);
  assert.doesNotMatch(yml, /SUPABASE_SERVICE_ROLE_KEY/);
  const probe = await import('../scripts/probe-migration-drift.mjs');
  assert.deepEqual(
    probe.parseLedgerTsv('20261211120000\tmigration_drift_probe\nbukan-baris\n'),
    [{ version: '20261211120000', name: 'migration_drift_probe' }]
  );
  // Jalur buku-besar-saja (tanpa functions) tetap membandingkan ledger.
  const manifest = {
    migrations: [{
      file: '20261211120000_migration_drift_probe.sql',
      version: '20261211120000', name: 'migration_drift_probe',
      ledgerVersion: '20261211120000', status: 'applied',
    }],
  };
  assert.deepEqual(
    probe.compareSnapshot({ manifest, clientRpcs: new Set(['rpc_apa_pun']) },
      { ledger: [{ version: '20261211120000', name: 'migration_drift_probe' }] }),
    []
  );
});

/* ---------- Gitleaks + wajib update ---------- */

test('gitleaks: aturan service_role/sb_secret + allowlist commit lama eksplisit', () => {
  const cfg = read('.gitleaks.toml');
  assert.match(cfg, /supabase-service-role-jwt/);
  assert.match(cfg, /sb_secret_/);
  assert.match(cfg, /1dcb5ef6144fcbf92918473c37064319c3b110f9/);
  // v3.28 dedupe: versi + checksum hanya di scripts/gitleaks-scan.sh;
  // kedua workflow memanggil skrip itu dengan riwayat penuh.
  const script = read('scripts/gitleaks-scan.sh');
  assert.match(script, /^GITLEAKS_VERSION=8\.30\.1$/m);
  assert.match(script, /^GITLEAKS_SHA256=[0-9a-f]{64}$/m);
  assert.match(script, /sha256sum -c/);
  assert.match(script, /is-shallow-repository/);
  for (const wf of ['deploy.yml', 'secret-scan.yml']) {
    const yml = read(`.github/workflows/${wf}`);
    assert.match(yml, /fetch-depth: 0/, wf);
    assert.match(yml, /run: bash scripts\/gitleaks-scan\.sh/, wf);
    assert.doesNotMatch(yml, /GITLEAKS_VERSION|GITLEAKS_SHA256/, `${wf}: versi gitleaks hanya di skrip`);
  }
});

test('v3.28 dedupe gitleaks: satu pemindaian per PR/push, verify required bergantung padanya', () => {
  const deploy = read('.github/workflows/deploy.yml');
  const scan = read('.github/workflows/secret-scan.yml');
  // deploy.yml memicu PR + push main; secret-scan.yml tidak lagi.
  assert.match(deploy.split(/\r?\njobs:/)[0], /pull_request:/);
  assert.match(deploy.split(/\r?\njobs:/)[0], /push:\s*\r?\n\s+branches: \[main\]/);
  const scanTriggers = scan.split(/\r?\npermissions:/)[0];
  assert.doesNotMatch(scanTriggers, /pull_request:|push:/, 'secret-scan.yml tidak boleh memindai ulang PR/push');
  assert.match(scanTriggers, /workflow_dispatch:/);
  assert.match(scanTriggers, /schedule:/);
  // Job gitleaks memakai nama check lama; verify needs + gagal bila gitleaks tidak sukses.
  assert.match(deploy, /\n  gitleaks:\r?\n    name: Secret scanning \(gitleaks\)\r?\n/);
  assert.doesNotMatch(scan, /name: Secret scanning \(gitleaks\)\r?\n\s+runs-on/, 'nama check tidak boleh dobel');
  const verify = deploy.split(/\r?\n  verify:\r?\n/)[1].split(/\r?\n  deploy:\r?\n/)[0];
  // G8: verify juga menunggu job regression (suite UTC + WIB paralel).
  assert.match(verify, /needs: \[gitleaks, regression\]/);
  assert.match(verify, /"\$REGRESSION_RESULT" != "success"/);
  // Review F5: always(), bukan !cancelled(); langkah pertama gagal bila
  // gitleaks bukan success (termasuk cancelled/skipped).
  assert.match(verify, /if: \$\{\{ always\(\) \}\}/);
  assert.doesNotMatch(verify, /!cancelled\(\)/);
  // Grup concurrency PR memakai nomor PR, bukan head_ref.
  assert.match(deploy, /format\('pr-\{0\}', github\.event\.pull_request\.number\)/);
  assert.doesNotMatch(deploy, /github\.head_ref/);
  assert.match(verify, /GITLEAKS_RESULT: \$\{\{ needs\.gitleaks\.result \}\}/);
  assert.match(verify, /"\$GITLEAKS_RESULT" != "success"/);
  assert.doesNotMatch(verify, /gitleaks git \./, 'verify tidak memindai ulang');
  assert.match(deploy, /needs: \[gitleaks, verify\]/);
});

test('APK: minSupportedVersion memaksa update hanya bila APK pengganti terbit', () => {
  const sandbox = {
    console,
    navigator: { onLine: true },
    location: { protocol: 'https:' },
    isNativeApp: () => true,
    document: {
      getElementById: () => null,
      querySelector: () => ({ getAttribute: () => '3.22.3' }),
    },
    escapeHtmlJS: String,
  };
  sandbox.window = sandbox;
  vm.runInNewContext(read('web/ui-feat-updates.js'), sandbox);
  const release = {
    tag_name: 'v3.23.0', draft: false, prerelease: false, name: 'MyKeuGuech v3.23.0',
    assets: [{ name: 'MyKeuGuech-v3.23.0-debug.apk', state: 'uploaded', size: 1024 }],
  };
  const manifest = { version: '3.23.0', minSupportedVersion: '3.23.0', notes: [] };
  const forced = sandbox.evaluatePublishedAndroidRelease('3.22.3', release, manifest);
  assert.equal(forced.hasUpdate, true);
  assert.equal(forced.forceUpdate, true);
  // Tanpa manifest minimum: lunak seperti dulu.
  assert.equal(
    sandbox.evaluatePublishedAndroidRelease('3.22.3', release, null).forceUpdate, false);
  // Tanpa APK terbit: tidak dikunci tanpa jalan keluar.
  assert.equal(
    sandbox.evaluatePublishedAndroidRelease('3.22.3',
      { ...release, assets: [] }, manifest).forceUpdate, false);
  // Sudah di versi minimum: tidak dipaksa.
  assert.equal(
    sandbox.evaluatePublishedAndroidRelease('3.23.0', release, manifest).hasUpdate, false);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.version, '3.43.0');
  assert.equal(pkg.appUpdate.minSupportedVersion, '3.23.0');
});

test('runbook rotasi ada dan menandai klik Liandi vs Paijo', () => {
  const doc = read('docs/ROTASI-KUNCI.md');
  for (const needle of [
    '[Liandi]', '[Paijo]', 'sb_publishable_', 'sb_secret_',
    'DRIFT_PROBE_DATABASE_URL', 'Prevent use of leaked passwords',
    'Push protection', 'jangan merge sebelum migrasi',
    // Tambal penantang K-1/S-3: revoke wajib, bukan opsional.
    'Migrate JWT secret', 'Rotate keys', 'Revoke',
    '20 menit', '15 menit', 'Jangan re-activate legacy',
    'dipindahkan ke kunci baru', 'LARANGAN APK',
    'tidak berpengaruh apa-apa',
    'rotate-leaked-api-keys', 'auth/signing-keys',
  ]) {
    assert.ok(doc.includes(needle), `runbook kehilangan: ${needle}`);
  }
  assert.doesNotMatch(doc, /membunuh JWT bocor[^\n]*selamanya/);
  assert.doesNotMatch(doc, /Pertimbangkan migrasi terpisah ke \*\*JWT signing keys/);
});

/* ---------- Tambal penantang 15 Des 2026 (K-1, S-1..S-4) ---------- */

function dummyJwt(role, pad) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.` +
    `${b64({ pad: 'x'.repeat(pad), role, exp: 1999999999 })}.${'A'.repeat(43)}`;
}

// Perilaku regex .gitleaks.toml diuji langsung (bukan hanya teks
// config): fragmen alignment ketiga pernah salah ketik dan tes
// teks tidak menangkapnya. Bukti gitleaks asli ada di
// scripts/check-secret-scan-rules.mjs yang jalan di CI.
test('S-1/S-2 gitleaks: perilaku regex dummy tiga alignment + format proyek', () => {
  const cfg = read('.gitleaks.toml');
  const rules = [];
  for (const block of cfg.split('[[rules]]').slice(1)) {
    const id = (block.match(/id = "([^"]+)"/) || [])[1];
    const regexSrc = (block.match(/regex = '''([\s\S]*?)'''/) || [])[1];
    const allowSrc = (block.match(/regexes = \['''([\s\S]*?)'''\]/) || [])[1];
    const toRegExp = (src) => src.startsWith('(?i)')
      ? new RegExp(src.slice(4), 'i') : new RegExp(src);
    rules.push({
      id,
      regex: toRegExp(regexSrc),
      allow: allowSrc ? toRegExp(allowSrc) : null,
    });
  }
  assert.ok(rules.length >= 9, `aturan gitleaks kurang: ${rules.length}`);
  const caught = (text) => rules.some(
    (r) => r.regex.test(text) && !(r.allow && r.allow.test(text)));
  const longFake = 'Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk';
  for (const pad of [0, 1, 2]) {
    assert.equal(caught(dummyJwt('service_role', pad)), true,
      `service_role alignment pad${pad} harus tertangkap`);
  }
  assert.equal(caught(dummyJwt('anon', 0)), false, 'anon publik lolos');
  assert.equal(caught('sb_secret_' + 'Ab1'.repeat(12)), true);
  assert.equal(caught('sb_publishable_' + 'Ab1'.repeat(12)), false);
  assert.equal(caught('123456789:AA' + 'aB3_-xY9'.repeat(4) + 'abcd'), true);
  assert.equal(caught('AIza' + 'Ab1_-xY9'.repeat(4) + 'abc'), true);
  assert.equal(caught(`CRON_SECRET = '${longFake}'`), true);
  assert.equal(caught(`GEMINI_API_KEY: '${longFake}'`), true);
  assert.equal(caught('postgresql://probe.contoh:' + 'SandiPalsu123@host:5432/db'), true);
  assert.equal(caught('sbp_' + 'a1b2c3d4'.repeat(5)), true);
  assert.equal(caught('ghp_' + 'Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2'), true);
  assert.equal(caught('postgresql://user:<PASSWORD>@host:5432/db'), false);
  assert.equal(caught("CRON_SECRET = 'GANTI-DENGAN-SECRET-ACAK-PANJANG'"), false);
  // Secret scan + bukti aturan jalan di skrip bersama yang dipanggil
  // job gitleaks deploy.yml (verify required bergantung padanya).
  const script = read('scripts/gitleaks-scan.sh');
  assert.match(script, /gitleaks" git \. --config \.gitleaks\.toml --redact/);
  assert.match(script, /check-secret-scan-rules\.mjs/);
  assert.match(read('.github/workflows/deploy.yml'), /bash scripts\/gitleaks-scan\.sh/);
});

test('S-4 Edge: prefix tertukar / tanpa default gagal tertutup, bukan fallback legacy', () => {
  // sb_publishable di tempat secret: ditolak, legacy TIDAK dipakai.
  let bot = loadBot(createFakeDb(), {
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_publishable_contoh' }),
  });
  assert.equal(bot.createClientCalls[0].key, undefined);
  // JSON tanpa nama "default": jangan pilih kunci sembarang.
  bot = loadBot(createFakeDb(), {
    SUPABASE_SECRET_KEYS: JSON.stringify({ lain: 'sb_secret_contoh' }),
  });
  assert.equal(bot.createClientCalls[0].key, undefined);
  // JWT anon legacy di tempat service_role: ditolak.
  bot = loadBot(createFakeDb(), {
    SUPABASE_SERVICE_ROLE_KEY: dummyJwt('anon', 0),
  });
  assert.equal(bot.createClientCalls[0].key, undefined);
  // JWT service_role legacy yang benar: tetap diterima.
  const srJwt = dummyJwt('service_role', 1);
  bot = loadBot(createFakeDb(), { SUPABASE_SERVICE_ROLE_KEY: srJwt });
  assert.equal(bot.createClientCalls[0].key, srJwt);
  // B3: pagar "hanya default" sekarang satu tempat di _shared.
  assert.doesNotMatch(
    read('supabase/functions/_shared/supabase-key-from-env.ts'),
    /Object\.values\(parsed\)/);
});

test('S-4 klien: build menolak sb_secret/service_role, activation menolak sb_secret', () => {
  const build = read('build.mjs');
  assert.match(build, /sb_secret_\[A-Za-z0-9_-\]\{8,\}/);
  assert.match(build, /config klien hanya boleh publishable\/anon/);
  assert.match(read('web/supabase-core.js'), /sb_secret_/);
  const sandbox = {
    console, setTimeout, clearTimeout, JSON, Set, Map, Promise,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    APP_CONFIG: {},
    escapeHtmlJS: (s) => String(s),
    mkActionAttrs: (a) => `data-action="${a}"`,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-activation.js'), sandbox);
  assert.equal(sandbox.mkActivation.buildActivationRequest('app_open', {
    SUPABASE_URL: 'https://contoh.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_secret_' + 'Ab1'.repeat(8),
  }), null);
});

test('S-3 gerbang rilis APK: config legacy diblokir, publishable lolos', async () => {
  const gate = await import('../scripts/check-publishable-before-release.mjs');
  const fsx = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const mkRoot = (configText) => {
    const dir = fsx.mkdtempSync(path.join(os.tmpdir(), 'gate-apk-'));
    fsx.mkdirSync(path.join(dir, 'web'));
    fsx.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      version: '3.23.0', appUpdate: { minSupportedVersion: '3.23.0' },
    }));
    if (configText !== null) {
      fsx.writeFileSync(path.join(dir, 'web', 'config.js'), configText);
    }
    return dir;
  };
  const legacy = mkRoot("window.APP_CONFIG={SUPABASE_ANON_KEY:'eyJ-anon'};");
  assert.equal(gate.checkPublishableBeforeRelease({ root: legacy, env: {} }).length, 1);
  // Secret GitHub publishable tidak menolong selama config ter-track legacy.
  assert.equal(gate.checkPublishableBeforeRelease({
    root: legacy, env: { SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_contoh123' },
  }).length, 1);
  const pub = mkRoot("window.APP_CONFIG={SUPABASE_PUBLISHABLE_KEY:'sb_publishable_contoh123'};");
  assert.deepEqual(gate.checkPublishableBeforeRelease({ root: pub, env: {} }), []);
  const noCfg = mkRoot(null);
  assert.equal(gate.checkPublishableBeforeRelease({ root: noCfg, env: {} }).length, 1);
  assert.deepEqual(gate.checkPublishableBeforeRelease({
    root: noCfg, env: { SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_contoh123' },
  }), []);
  const android = read('.github/workflows/android-build.yml');
  assert.match(android, /check-publishable-before-release\.mjs/);
});

test('ringan: probe psql via env, atribut role ditegaskan, notes tanpa tombol', async () => {
  const probe = await import('../scripts/probe-migration-drift.mjs');
  const env = probe.psqlEnvFromDatabaseUrl(
    'postgresql://drift_probe_ro.contoh:' + 'Sandi%40Palsu@host.contoh:6543/postgres?sslmode=require');
  assert.equal(env.PGHOST, 'host.contoh');
  assert.equal(env.PGPORT, '6543');
  assert.equal(env.PGUSER, 'drift_probe_ro.contoh');
  assert.equal(env.PGPASSWORD, 'Sandi@Palsu');
  assert.equal(env.PGSSLMODE, 'require');
  const probeSrc = read('scripts/probe-migration-drift.mjs');
  assert.doesNotMatch(probeSrc, /execFileSync\('psql', \[\s*\n\s*databaseUrl,/);
  const mig = read('supabase/migrations/20261215090200_drift_probe_readonly_role.sql');
  assert.match(mig, /rolsuper or r\.rolcreatedb[\s\S]*?raise exception/);
  assert.match(mig, /alter role drift_probe_ro connection limit 2;/);
  assert.match(read('build.mjs'), /replace\(\/<button/);
});
