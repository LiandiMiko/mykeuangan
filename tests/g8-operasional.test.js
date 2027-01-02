// Gelombang 8 paket C (operasional):
// - workflow deploy Edge manual, arsip backup ke bucket privat, Dependabot,
//   npm audit non-blocking, suite UTC/WIB paralel, regresi DB saat push main
// - migrasi SQL edge_errors + retensi tabel percobaan (dieksekusi di
//   tests/sql/g8-edge-errors-regression.sql lewat runner CI)
// - helper _shared/edge-error-log.ts (saringan + best-effort)
// - bot: /undo mati dihapus, klaim /batch atomik, sumber kurs kedua
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const { stripTypeScriptTypes } = require('node:module');

const read = (p) => fs.readFileSync(p, 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));
const FUNCS = ['account-cleanup', 'admin-password', 'admin-reauth', 'admin-user-ops',
  'delete-account', 'telegram-bot', 'telegram-setup', 'webauthn'];

// Blok run: semua baris berindentasi lebih dalam dari `run: |`.
function runBlocks(yml) {
  const lines = yml.split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)(?:- )?run: \|/.exec(lines[i]);
    if (!m) continue;
    const indent = m[1].length;
    const body = [];
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j].trim() && lines[j].search(/\S/) <= indent) break;
      body.push(lines[j]);
    }
    out.push(body.join('\n'));
  }
  return out;
}

/* ============================================================
   1. Workflow deploy Edge
   ============================================================ */

test('G8 edge-deploy: hanya workflow_dispatch, pilihan 8 fungsi + all, Environment production, contents read', () => {
  const wf = read('.github/workflows/edge-deploy.yml');
  const triggers = wf.split(/\r?\npermissions:/)[0];
  assert.match(triggers, /on:\r?\n  workflow_dispatch:/);
  assert.doesNotMatch(triggers, /pull_request|push:|schedule:/);
  const options = [...triggers.matchAll(/^ {10}- ([a-z-]+)$/gm)].map((m) => m[1]);
  assert.deepEqual(options, [...FUNCS, 'all']);
  assert.match(wf, /^permissions:\r?\n  contents: read\r?\n/m);
  assert.doesNotMatch(wf, /write/, 'tidak ada izin tulis');
  assert.match(wf, /^ {4}environment: production$/m);
  assert.match(wf, /"\$GIT_REF" != "refs\/heads\/main"/);
  assert.match(wf, /SUPABASE_ACCESS_TOKEN: \$\{\{ secrets\.SUPABASE_ACCESS_TOKEN \}\}/);
  assert.match(wf, /SUPABASE_PROJECT_REF: \$\{\{ secrets\.SUPABASE_PROJECT_REF \}\}/);
  // Gagal tertutup: secret kosong = exit 1, bukan notice hijau.
  const gate = runBlocks(wf)[0];
  assert.match(gate, /missing="\$missing SUPABASE_ACCESS_TOKEN"/);
  assert.match(gate, /::error title=Deploy Edge ditolak::Secret Environment 'production'/);
  assert.match(gate, /exit 1/);
  assert.doesNotMatch(gate, /::notice/);
});

test('G8 edge-deploy: action terpin, deno check --frozen, CLI supabase terpin, --no-verify-jwt hanya 2 fungsi', () => {
  const wf = read('.github/workflows/edge-deploy.yml');
  for (const m of wf.matchAll(/uses: (\S+)/g)) assert.match(m[1], /@[0-9a-f]{40}$/, m[1]);
  assert.match(wf, /deno-version: v2\.9\.10/);
  assert.match(wf, /deno check --frozen "\$\{targets\[@\]\}"/);
  assert.match(wf, /node scripts\/check-edge-functions\.mjs/);
  const versions = [...wf.matchAll(/SUPABASE_CLI_VERSION: (\S+)/g)].map((m) => m[1]);
  assert.ok(versions.length >= 2);
  for (const v of versions) assert.match(v, /^\d+\.\d+\.\d+$/, 'versi CLI persis');
  assert.equal(new Set(versions).size, 1);
  assert.match(wf, /npx --yes "supabase@\$\{SUPABASE_CLI_VERSION\}" functions deploy "\$fn" \\\r?\n\s+--remote="\$SUPABASE_PROJECT_REF" --use-api --yes "\$\{flags\[@\]\}"/);
  assert.match(wf, /telegram-bot\|account-cleanup\) want=false; flags=\(--no-verify-jwt\) ;;/);
  assert.match(wf, /\*\) want=true; flags=\(\) ;;/);
  const deployBody = runBlocks(wf).join('\n');
  assert.equal((deployBody.match(/--no-verify-jwt/g) || []).length, 1, 'flag hanya muncul di cabang dua fungsi');
  // Daftar di skrip = daftar opsi = direktori fungsi.
  const all = /all=\(([^)]+)\)/.exec(wf)[1].split(/\s+/);
  assert.deepEqual(all, FUNCS);
  const dirs = fs.readdirSync('supabase/functions', { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== '_shared').map((d) => d.name).sort();
  assert.deepEqual(dirs, FUNCS);
  // verify_jwt=false di config.toml tepat dua fungsi yang diberi flag.
  const toml = read('supabase/config.toml');
  const off = [...toml.matchAll(/\[functions\.([a-z-]+)\]\r?\nverify_jwt = false/g)].map((m) => m[1]).sort();
  assert.deepEqual(off, ['account-cleanup', 'telegram-bot']);
  assert.match(wf, /\[functions\.\$fn\]/, 'skrip membaca config.toml per fungsi');
  assert.match(wf, /functions list --remote="\$SUPABASE_PROJECT_REF"/);
  for (const body of runBlocks(wf)) assert.doesNotMatch(body, /\$\{\{/, 'tanpa interpolasi ${{ }} di run');
});

test('G8 edge-deploy: langkah pemilik terdokumentasi', () => {
  const doc = read('docs/EDGE-FUNCTIONS.md');
  assert.match(doc, /### Deploy lewat workflow \(G8\)/);
  assert.match(doc, /#### Langkah pemilik \(sekali\)/);
  assert.match(doc, /Required reviewers/);
  assert.match(doc, /SUPABASE_ACCESS_TOKEN/);
  assert.match(doc, /SUPABASE_PROJECT_REF/);
  assert.match(doc, /--no-verify-jwt` hanya untuk `telegram-bot` dan `account-cleanup`/);
  assert.match(doc, /gagal tertutup/);
});

/* ============================================================
   2. Backup ke bucket privat
   ============================================================ */

test('G8 db-backup: arsip R2/S3 opsional sesudah latihan restore, tanpa secret = notice, sebagian = merah', () => {
  const wf = read('.github/workflows/db-backup.yml');
  const drill = wf.indexOf('bash scripts/db-restore-drill.sh');
  const upload = wf.indexOf('- name: Simpan backup terenkripsi ke bucket privat (opsional)');
  assert.ok(drill > 0 && upload > drill, 'unggah hanya sesudah restore lolos');
  const step = wf.slice(upload, wf.indexOf('- name: Unggah backup terenkripsi (opt-in, 7 hari)'));
  assert.match(step, /if: steps\.gate\.outputs\.ran == 'true'/);
  for (const s of ['BACKUP_S3_BUCKET', 'BACKUP_S3_ENDPOINT', 'BACKUP_S3_ACCESS_KEY_ID', 'BACKUP_S3_SECRET_ACCESS_KEY']) {
    assert.match(step, new RegExp(`\\$\\{\\{ secrets\\.${s} \\}\\}`), s);
  }
  assert.match(step, /if \[ "\$set_count" -eq 0 \]; then[\s\S]*?::notice title=Arsip bucket dilewati::[\s\S]*?exit 0/);
  assert.match(step, /if \[ "\$set_count" -ne 4 \]; then[\s\S]*?::error[\s\S]*?exit 1/);
  assert.match(step, /https:\/\/\*\) ;;/);
  assert.match(step, /aws s3 cp "\$f" "s3:\/\/\$BACKUP_S3_BUCKET\/db-backup\/\$\(basename "\$f"\)"/);
  assert.match(step, /--endpoint-url "\$BACKUP_S3_ENDPOINT"/);
  assert.match(step, /backup-out\/\*\.tar\.age/, 'hanya bundel terenkripsi');
  assert.doesNotMatch(step, /db\.dump|\.sql\b/);
  const docs = read('docs/BACKUP-DB.md');
  assert.match(docs, /## Arsip otomatis ke bucket privat \(G8, opsional\)/);
  assert.match(docs, /Cloudflare R2/);
  assert.match(docs, /Supabase Storage bucket privat/);
  assert.match(docs, /Object lifecycle rules/);
  assert.match(docs, /35 hari/);
});

/* ============================================================
   3. Dependabot, npm audit, CI paralel, regresi DB saat push
   ============================================================ */

test('G8 dependabot: mingguan, grup, github-actions + npm + docker', () => {
  const y = read('.github/dependabot.yml');
  assert.match(y, /^version: 2$/m);
  const eco = [...y.matchAll(/package-ecosystem: (\S+)/g)].map((m) => m[1]);
  assert.deepEqual(eco, ['github-actions', 'npm', 'docker']);
  assert.equal((y.match(/interval: weekly/g) || []).length, 3);
  assert.equal((y.match(/^ {4}groups:$/gm) || []).length, 3);
});

test('G8 deploy.yml: suite UTC + WIB paralel (matrix), verify menunggu keduanya, npm audit non-blocking', () => {
  const y = read('.github/workflows/deploy.yml');
  const regression = y.split(/\r?\n  regression:\r?\n/)[1].split(/\r?\n  npm-audit:\r?\n/)[0];
  assert.match(regression, /matrix:\r?\n\s+include:/);
  assert.match(regression, /tz: UTC/);
  assert.match(regression, /tz: Asia\/Jakarta/);
  assert.match(regression, /if: matrix\.tz == 'UTC'\r?\n\s+env:\r?\n\s+TZ: UTC\r?\n\s+run: npm run check/);
  assert.match(regression, /if: matrix\.tz == 'Asia\/Jakarta'\r?\n\s+env:\r?\n\s+TZ: Asia\/Jakarta\r?\n\s+run: npm test/);
  assert.match(regression, /fail-fast: false/);
  const verify = y.split(/\r?\n  verify:\r?\n/)[1].split(/\r?\n  deploy:\r?\n/)[0];
  assert.match(verify, /needs: \[gitleaks, regression\]/);
  assert.match(verify, /REGRESSION_RESULT: \$\{\{ needs\.regression\.result \}\}/);
  assert.doesNotMatch(verify, /run: npm run check|run: npm test/, 'suite tidak dijalankan dua kali');
  // Cek lain di verify tetap ada.
  for (const s of ['check-migration-drift.mjs', 'check-edge-functions.mjs', 'npm ci', 'node build.mjs', 'SMOKE FAIL']) {
    assert.ok(verify.includes(s), `verify masih menjalankan ${s}`);
  }
  assert.match(y, /needs: \[gitleaks, verify\]/);
  const audit = y.split(/\r?\n  npm-audit:\r?\n/)[1].split(/\r?\n  verify:\r?\n/)[0];
  assert.match(audit, /continue-on-error: true/);
  assert.match(audit, /npm audit --omit=dev --audit-level=high/);
  assert.doesNotMatch(verify, /npm-audit/, 'verify tidak bergantung pada audit');
});

test('G8 database-regression.yml: jalan di PR dan push main', () => {
  const y = read('.github/workflows/database-regression.yml');
  const on = y.split(/\r?\npermissions:/)[0];
  assert.match(on, /pull_request:\r?\n\s+branches: \[main\]/);
  assert.match(on, /push:\r?\n\s+branches: \[main\]/);
});

/* ============================================================
   4. Kandidat SQL edge_errors + retensi
   ============================================================ */

test('G8 migrasi SQL: edge_errors RLS tertutup, saringan trigger, alarm per jam, retensi tabel percobaan', () => {
  const sql = read('supabase/migrations/20270101090300_g8_edge_errors.sql');
  assert.match(sql, /^-- Kandidat untuk regresi sintetis sebelum izin migrasi\. Tidak diterapkan oleh deploy\./);
  assert.match(sql, /alter table public\.edge_errors enable row level security;/);
  assert.match(sql, /revoke all on table public\.edge_errors from public, anon, authenticated;/);
  assert.doesNotMatch(sql, /create policy/i);
  const table = sql.slice(sql.indexOf('create table if not exists public.edge_errors ('), sql.indexOf('create index if not exists edge_errors_fn_created_at_idx'));
  assert.deepEqual([...table.matchAll(/^  ([a-z_]+)\s+(?:bigint|text|timestamptz)/gm)].map((m) => m[1]), ['id', 'fn', 'code', 'message', 'created_at'], 'tanpa kolom identitas');
  assert.match(sql, /check \(char_length\(message\) <= 300\)/);
  assert.match(sql, /before insert on public\.edge_errors/);
  assert.match(sql, />= 500 then\s+return null;/);
  assert.match(sql, /on conflict on constraint edge_error_alerts_pkey do nothing/);
  assert.match(sql, /grant execute on function public\.edge_errors_claim_alerts\(timestamptz, integer\)\s+to service_role;/);
  for (const [table, days] of [['edge_errors', 30], ['edge_error_alerts', 30], ['admin_reauth_attempts', 90],
    ['telegram_pairing_attempts', 90], ['telegram_otp_creation_attempts', 90], ['admin_notifications', 180]]) {
    assert.match(sql, new RegExp(`delete from public\\.${table} where [^']*''${days} days''`), table);
    assert.match(sql, new RegExp(`to_regclass\\('public\\.${table}'\\)`), `${table} dijaga to_regclass`);
  }
  assert.match(sql, /admin_notifications where read_at is not null and read_at </, 'yang belum dibaca tidak dihapus');
  // Bagian lama purge_cron_logs tetap.
  assert.match(sql, /delete from public\.client_errors where created_at < pg_catalog\.now\(\) - interval ''30 days''/);
  assert.match(sql, /revoke all on function public\.purge_cron_logs\(integer\) from public, anon, authenticated;/);
  const runner = read('tests/sql/ci-run-release-migrations.sh');
  const tail = runner.slice(runner.indexOf('apply supabase/migrations/20270101090300_g8_edge_errors.sql'));
  assert.match(tail, /^apply supabase\/migrations\/20270101090300_g8_edge_errors\.sql\napply tests\/sql\/g8-edge-errors-regression\.sql\napply tests\/sql\/cron-watchdog-regression\.sql/);
  assert.ok(fs.existsSync('supabase/migrations/20270101090300_g8_edge_errors.sql'));
  assert.match(read('supabase/schedule.sql'), /G8 \(migrasi supabase\/migrations\/20270101090300_g8_edge_errors\.sql\)/);
});

/* ============================================================
   5. Helper _shared/edge-error-log.ts
   ============================================================ */

function loadHelper(sandboxExtra = {}) {
  let js = stripTypeScriptTypes(read('supabase/functions/_shared/edge-error-log.ts'), { mode: 'strip' });
  const exported = [...js.matchAll(/export\s+(?:const|async function|function)\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]);
  js = js.replace(/export\s+(const|async function|function)\s/g, '$1 ');
  js = js.replace(/^export\s+type\s.*$/gm, '');
  js += `\n__out = { ${exported.join(', ')} };`;
  const sandbox = { __out: null, setTimeout, clearTimeout, Promise, Math, Number, String, Error, ...sandboxExtra };
  vm.runInNewContext(js, sandbox, { filename: 'edge-error-log.ts' });
  return sandbox.__out;
}

test('G8 helper: saringan pesan menghapus token, URL bertoken, JWT, kunci, email, UUID, chat id, query', () => {
  const h = loadHelper();
  const raw = 'error sending request for url (https://api.telegram.org/bot123456789:AAH-rahasia_pribadi_panjang/sendMessage?chat_id=-1001234567890) '
    + 'token 987654321:ZZZ-abcdefghijklmnopqrstuv user budi@example.com id 3f2b9c1e-1111-4222-8333-444455556666 '
    + 'Authorization: Bearer abc.def eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln sb_secret_AbC123 nomor 081234567890';
  const out = h.sanitizeEdgeErrorMessage(new TypeError(raw));
  for (const leak of ['AAH-rahasia', '123456789:', '987654321:', 'ZZZ-abc', 'budi@example.com', '3f2b9c1e',
    'abc.def', 'eyJhbGci', 'sb_secret_', '1001234567890', '081234567890', 'chat_id=']) {
    assert.ok(!out.includes(leak), `bocor: ${leak} -> ${out}`);
  }
  assert.match(out, /^TypeError: /);
  assert.match(out, /api\.telegram\.org\/bot\[redacted\]/);
  assert.match(out, /\[email\]/);
  assert.match(out, /\[id\]/);
  assert.match(out, /\[jwt\]/);
  assert.match(out, /\[key\]/);
  assert.match(out, /Bearer \[redacted\]/);
  assert.ok(h.sanitizeEdgeErrorMessage('x'.repeat(5000)).length === 300);
  assert.equal(h.sanitizeEdgeErrorMessage({ message: 'a\n\n b' }), 'a b');
  assert.equal(h.sanitizeEdgeErrorMessage(null), '');
  assert.equal(h.sanitizeEdgeErrorCode('send_failed'), 'send_failed');
  assert.equal(h.sanitizeEdgeErrorCode('kode dengan spasi'), 'unknown');
  assert.equal(h.sanitizeEdgeErrorCode(42), 'unknown');
  assert.deepEqual(plain(h.EDGE_ERROR_FUNCTIONS), FUNCS);
});

test('G8 helper: logEdgeError best-effort (sukses, error DB, lempar, timeout, fungsi asing)', async () => {
  const h = loadHelper();
  const rows = [];
  const ok = { from: (t) => ({ insert: async (row) => { rows.push([t, row]); return { error: null }; } }) };
  assert.equal(await h.logEdgeError(ok, 'telegram-bot', 'send_failed', new Error('gagal ke budi@example.com')), true);
  assert.deepEqual(plain(rows), [['edge_errors', { fn: 'telegram-bot', code: 'send_failed', message: 'Error: gagal ke [email]' }]]);
  const dbErr = { from: () => ({ insert: async () => ({ error: { message: 'relation does not exist' } }) }) };
  assert.equal(await h.logEdgeError(dbErr, 'webauthn', 'x', 'y'), false);
  const throws = { from: () => { throw new Error('boom'); } };
  assert.equal(await h.logEdgeError(throws, 'webauthn', 'x', 'y'), false);
  const rejects = { from: () => ({ insert: () => Promise.reject(new Error('net')) }) };
  assert.equal(await h.logEdgeError(rejects, 'webauthn', 'x', 'y'), false);
  const hang = { from: () => ({ insert: () => new Promise(() => {}) }) };
  const t0 = Date.now();
  assert.equal(await h.logEdgeError(hang, 'webauthn', 'x', 'y', { timeoutMs: 150 }), false);
  assert.ok(Date.now() - t0 < 2000, 'timeout menghentikan penantian');
  assert.equal(await h.logEdgeError(ok, 'fungsi-lain', 'x', 'y'), false);
  assert.equal(await h.logEdgeError(null, 'webauthn', 'x', 'y'), false);
  assert.equal(rows.length, 1, 'fungsi asing / tanpa klien tidak menulis');
});

test('G8 helper: pesan alarm admin di-escape dan menyebut ambang; monitor dipasang di seluruh fungsi', () => {
  const h = loadHelper();
  const text = h.formatEdgeErrorAlert([{ fn: 'telegram-bot', period_key: '2026-12-31 10', error_count: 31, top_code: '<b>x' }], 20);
  assert.match(text, /<b>telegram-bot<\/b>: 31 error dalam 60 menit, terbanyak <code>&lt;b&gt;x<\/code>\./);
  assert.match(text, /Ambang 20 error per jam/);
  for (const f of FUNCS) {
    const dir = `supabase/functions/${f}`;
    const entry = read(dir + '/index.ts');
    assert.ok(entry.includes("from '../_shared/edge-error-log.ts'"));
    assert.ok(entry.includes("Deno.serve(monitorEdge('" + f + "'"));
  }
});

/* ============================================================
   6. Bot telegram: /undo, /batch, kurs sumber kedua
   ============================================================ */

function loadTsModule(sandbox, relPath) {
  let js = stripTypeScriptTypes(read(relPath), { mode: 'strip' });
  js = js.replace(/import\s*\{([\s\S]*?)\}\s*from\s*['"]npm:[^'"]+['"];?/g,
    (_m, names) => `const { ${names.split(',').map((s) => s.trim()).filter(Boolean).join(', ')} } = __deps.supabase;`);
  // Semua helper ../_shared/ (supabase-key-from-env, telegram-fetch, ...)
  // di-inline dari berkas aslinya, sama seperti harness v340-kurs-otomatis.
  js = js.replace(/import\s*\{[\s\S]*?\}\s*from\s*['"]\.\.\/_shared\/([\w-]+)\.ts['"];?/g,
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

// Fake DB dengan primary key telegram_pending (chat_id, kind) yang nyata:
// upsert ignoreDuplicates = ON CONFLICT DO NOTHING.
function createDb(handlers = {}) {
  const calls = [];
  const pending = new Map();
  const builder = (table) => {
    const q = { table, op: 'select', payload: null, opts: null, filters: [] };
    const chain = {};
    for (const m of ['order', 'limit', 'range', 'lt', 'gt', 'gte', 'lte', 'neq', 'is', 'not', 'in']) {
      chain[m] = (...args) => { q.filters.push([m, ...args]); return chain; };
    }
    Object.assign(chain, {
      select: () => chain,
      insert: (p) => { q.op = 'insert'; q.payload = p; return chain; },
      update: (p) => { q.op = 'update'; q.payload = p; return chain; },
      upsert: (p, opts) => { q.op = 'upsert'; q.payload = p; q.opts = opts || null; return chain; },
      delete: () => { q.op = 'delete'; return chain; },
      eq: (c, v) => { q.filters.push(['eq', c, v]); return chain; },
      maybeSingle: () => chain,
      single: () => chain,
      then: (res, rej) => {
        calls.push(q);
        let out;
        if (table === 'telegram_pending') {
          const f = Object.fromEntries(q.filters.filter((x) => x[0] === 'eq').map((x) => [x[1], x[2]]));
          if (q.op === 'delete') {
            const key = `${f.chat_id}:${f.kind}`;
            const lte = q.filters.find((x) => x[0] === 'lte');
            const row = pending.get(key);
            if (row && (!lte || row.expires_at <= lte[2])) pending.delete(key);
            out = { error: null };
          } else if (q.op === 'upsert') {
            const key = `${q.payload.chat_id}:${q.payload.kind}`;
            if (pending.has(key) && q.opts && q.opts.ignoreDuplicates) out = { data: [], error: null };
            else { pending.set(key, { ...q.payload }); out = { data: [{ chat_id: q.payload.chat_id }], error: null }; }
          } else {
            const row = pending.get(`${f.chat_id}:${f.kind}`);
            out = { data: row ? { payload: row.payload } : null, error: null };
          }
        } else {
          const h = handlers[table];
          out = h ? h(q) : { data: [], error: null };
        }
        return Promise.resolve(out).then(res, rej);
      },
    });
    return chain;
  };
  return {
    calls, pending,
    from: (t) => builder(t),
    rpc: async (fn, args) => { calls.push({ rpc: fn, args }); return handlers.rpc ? handlers.rpc(fn, args) : { data: null, error: null }; },
    auth: { getUser: async () => ({ data: { user: null } }) },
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
  const warnings = [];
  const load = (rel) => {
    const sandbox = {
      console: { ...console, error: () => {}, warn: (...a) => warnings.push(a.join(' ')), log: () => {} },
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
  const core = load('supabase/functions/telegram-bot/core.ts');
  const mods = {};
  for (const m of ['wallets', 'planning', 'ai', 'commands', 'reminders', 'reminders-bot', 'fx-rates']) {
    mods[m] = load(`supabase/functions/telegram-bot/${m}.ts`);
  }
  load('supabase/functions/telegram-bot/jobs.ts');
  for (const name of ['menu', 'chart', 'wizard', 'navigation']) load('supabase/functions/telegram-bot/' + name + '.ts');
  load('supabase/functions/telegram-bot/index.ts');
  return { core, commands: mods.commands, fx: mods['fx-rates'], handler, warnings };
}

const okFetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) });

test('G8 bot: /undo dihapus (handler, routing, menu, tipe slot)', () => {
  const dir = 'supabase/functions/telegram-bot';
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.ts'))) {
    const src = read(`${dir}/${f}`);
    assert.doesNotMatch(src, /handleUndo|undo terakhir|'\/undo'|cmd === 'undo'/, f);
  }
  const core = read(`${dir}/core.ts`);
  assert.match(core, /export type TempKind = 'pending' \| 'lock' \| 'batch' \| 'confirm' \| 'wizard';/);
  assert.equal((core.match(/kind: TempKind/g) || []).length >= 4, true);
  assert.doesNotMatch(core, /'pending' \| 'undo'/);
});

test('G8 bot: klaim /batch atomik - dua /batch serentak hanya satu yang insert', async () => {
  const inserts = [];
  const db = createDb({
    wallets: () => ({ data: [{ id: 'w1', user_id: 'u1', name: 'BCA', kind: 'bank', currency: 'IDR', opening_balance: 0, sort: 1 }], error: null }),
    categories: () => ({ data: [], error: null }),
    transactions: (q) => { if (q.op === 'insert') inserts.push(q.payload); return { data: [], error: null }; },
    settings: () => ({ data: [], error: null }),
  });
  const { commands } = loadBot(db, okFetch);
  const ctx = { chat: 4242, uid: 'u1', name: 'T' };
  await Promise.all([
    commands.handleBatch(ctx, '/batch\nPengeluaran | Makan | 10000'),
    commands.handleBatch(ctx, '/batch\nPengeluaran | Kopi | 20000'),
  ]);
  assert.equal(inserts.length, 1, 'hanya satu batch yang lolos');
  const claims = db.calls.filter((c) => c.table === 'telegram_pending' && c.op === 'upsert');
  assert.equal(claims.length, 2);
  for (const c of claims) assert.deepEqual(plain(c.opts), { onConflict: 'chat_id,kind', ignoreDuplicates: true });
  // Slot kedaluwarsa dibuang dulu, jadi batch berikutnya boleh lagi.
  db.pending.get('4242:batch').expires_at = new Date(Date.now() - 1000).toISOString();
  await commands.handleBatch(ctx, '/batch\nPengeluaran | Makan | 10000');
  assert.equal(inserts.length, 2, 'slot kedaluwarsa tidak mengunci selamanya');
  const src = read('supabase/functions/telegram-bot/commands.ts');
  assert.match(src, /if \(!await claimTemp\(c\.chat, 'batch', \{ at: Date\.now\(\) \}, BATCH_MIN_INTERVAL_SECONDS\)\)/);
  assert.doesNotMatch(src, /getTemp\(c\.chat, 'batch'\)/);
});

test('G8 bot: claimTemp melempar bila DB gagal (bukan diam-diam membuka batas)', async () => {
  const db = createDb();
  const { core } = loadBot(db, okFetch);
  assert.equal(await core.claimTemp(1, 'batch', {}, 60), true);
  assert.equal(await core.claimTemp(1, 'batch', {}, 60), false, 'slot aktif tidak bisa diklaim lagi');
  const original = db.from;
  const failing = (err, upsertErr) => (table) => (table !== 'telegram_pending' ? original(table) : {
    delete: () => ({ eq: () => ({ eq: () => ({ lte: async () => ({ error: err }) }) }) }),
    upsert: () => ({ select: async () => ({ data: null, error: upsertErr }) }),
  });
  db.from = failing({ message: 'down' }, null);
  await assert.rejects(core.claimTemp(2, 'batch', {}, 60), (e) => e.message === 'down');
  db.from = failing(null, { message: 'insert gagal' });
  await assert.rejects(core.claimTemp(2, 'batch', {}, 60), (e) => e.message === 'insert gagal');
});

// Kurs Rupiah per unit akhir Des 2026 (sama dengan v340-kurs-otomatis).
const RATES = { USD: 18444.8967, SGD: 14180.0402, MYR: 4436.2392, EUR: 19702.105, JPY: 113.6086, SAR: 4918.6391, AUD: 11978.1571, CNY: 2759.2522, GBP: 23543.1793 };
function primaryPayload(date) {
  const idr = {};
  for (const [code, rate] of Object.entries(RATES)) idr[code.toLowerCase()] = 1 / rate;
  return { date, idr };
}
// Frankfurter: unit per 1 EUR. scale menggeser satu mata uang (mis. 1.05 = 5% lebih murah di ECB).
function ecbPayload(date, scale = {}) {
  const eurIdr = RATES.EUR;
  const rates = { IDR: eurIdr };
  for (const [code, rate] of Object.entries(RATES)) {
    if (code === 'EUR' || code === 'SAR') continue;
    rates[code] = (eurIdr / rate) * (scale[code] || 1);
  }
  return { amount: 1, base: 'EUR', date, rates };
}
const wibDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
function isoShift(iso, delta) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

test('G8 fx murni: URL Frankfurter bertanggal, parse EUR->IDR, SAR dilewati, toleransi 2%', () => {
  const { fx } = loadBot(createDb(), okFetch);
  assert.equal(fx.FX_SECOND_SOURCE, 'frankfurter-ecb');
  assert.equal(fx.FX_CROSS_TOLERANCE, 0.02);
  assert.equal(fx.fxSecondSourceUrl('2026-12-30'),
    'https://api.frankfurter.dev/v1/2026-12-30?base=EUR&symbols=IDR,USD,SGD,MYR,JPY,SAR,AUD,CNY,GBP');
  assert.equal(fx.fxSecondSourceUrl('2026-12-30/../x'), null);
  const second = plain(fx.parseSecondSourcePayload(ecbPayload('2026-12-29'), { expectedDate: '2026-12-30' }));
  assert.equal(second.ok, true);
  assert.ok(Math.abs(second.rates.USD - RATES.USD) < 0.001);
  assert.equal(second.rates.EUR, RATES.EUR);
  assert.equal(second.rates.SAR, undefined);
  assert.match(plain(fx.parseSecondSourcePayload({ ...ecbPayload('2026-12-20') }, { expectedDate: '2026-12-30' })).error, /terlalu lama/);
  assert.match(plain(fx.parseSecondSourcePayload({ ...ecbPayload('2026-12-31') }, { expectedDate: '2026-12-30' })).error, /sesudah/);
  assert.match(plain(fx.parseSecondSourcePayload({ ...ecbPayload('2026-12-30'), base: 'USD' }, { expectedDate: '2026-12-30' })).error, /base bukan EUR/);
  assert.match(plain(fx.parseSecondSourcePayload(primaryPayload('2026-12-30'), { expectedDate: '2026-12-30' })).error, /base bukan EUR/);
  const rows = plain(fx.parseFxPayload(primaryPayload('2026-12-30'), { todayIso: '2026-12-30', fetchedAt: '2026-12-30T00:00:00Z' })).rows;
  const ok = plain(fx.crossCheckFx(rows, second));
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.skipped, ['SAR']);
  assert.equal(ok.compared.length, 8);
  // 1,9% masih lolos; 2,5% ditolak dengan nama mata uang + persen.
  const near = plain(fx.parseSecondSourcePayload(ecbPayload('2026-12-30', { JPY: 1 / 1.019 }), { expectedDate: '2026-12-30' }));
  assert.equal(fx.crossCheckFx(rows, near).ok, true);
  const far = plain(fx.parseSecondSourcePayload(ecbPayload('2026-12-30', { USD: 1 / 1.025 }), { expectedDate: '2026-12-30' }));
  const bad = plain(fx.crossCheckFx(rows, far));
  assert.equal(bad.ok, false);
  assert.match(bad.error, /beda > 2% dari frankfurter-ecb 2026-12-30: USD -2\.4%/);
});

function fxDb() {
  const db = createDb({
    cron_job_runs: (q) => (q.op === 'insert' ? { data: [{ id: 'run-fx' }], error: null } : { error: null }),
    fx_rates_daily: (q) => (q.op === 'delete' ? { count: 0, error: null } : q.op === 'select' ? { data: [], error: null } : { error: null }),
  });
  return db;
}
const cronReq = () => new Request('https://x.supabase.co/functions/v1/telegram-bot', {
  method: 'POST',
  headers: { 'x-cron-secret': 'cron-secret-123', 'content-type': 'application/json' },
  body: JSON.stringify({ job: 'fx_rates' }),
});
function fxFetch(ecb) {
  const calls = [];
  const fn = async (url) => {
    calls.push(String(url));
    if (String(url).includes('api.frankfurter.dev')) {
      const r = typeof ecb === 'function' ? ecb(String(url)) : ecb;
      if (r instanceof Error) throw r;
      return { ok: r.status === 200, status: r.status, json: async () => r.body };
    }
    return { ok: true, status: 200, json: async () => primaryPayload(wibDay()) };
  };
  fn.calls = calls;
  return fn;
}
const runUpdate = (db) => db.calls.find((c) => c.table === 'cron_job_runs' && c.op === 'update');

test('G8 job fx_rates: sumber kedua cocok -> upsert, fx_check ok, URL bertanggal sama', async () => {
  const today = wibDay();
  const db = fxDb();
  const f = fxFetch({ status: 200, body: ecbPayload(isoShift(today, -1)) });
  const { handler } = loadBot(db, f);
  const res = await handler(cronReq());
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.written, 9);
  assert.equal(body.fx_check, 'ok');
  assert.equal(body.fx_compared, 8);
  assert.deepEqual(body.fx_skipped, ['SAR']);
  assert.ok(f.calls.some((u) => u.startsWith(`https://api.frankfurter.dev/v1/${today}?`)));
  assert.equal(db.calls.filter((c) => c.table === 'fx_rates_daily' && c.op === 'upsert').length, 1);
  assert.equal(runUpdate(db).payload.status, 'ok');
});

test('G8 job fx_rates: beda > 2% dengan sumber kedua -> run error tercatat, tanpa tulis', async () => {
  const today = wibDay();
  const db = fxDb();
  const f = fxFetch({ status: 200, body: ecbPayload(today, { GBP: 1.05 }) });
  const { handler } = loadBot(db, f);
  const res = await handler(cronReq());
  assert.equal(res.status, 500);
  assert.equal(db.calls.filter((c) => c.table === 'fx_rates_daily' && c.op !== 'select').length, 0, 'tidak ada upsert/purge');
  const run = runUpdate(db);
  assert.equal(run.payload.status, 'error');
  assert.match(run.payload.error, /fx_rates: beda > 2% dari frankfurter-ecb .*GBP \+5\.0%/);
});

test('G8 job fx_rates: sumber kedua tidak tersedia -> lanjut dengan peringatan di hasil job', async () => {
  for (const ecb of [new Error('network down'), { status: 503, body: null }, { status: 200, body: { nonsense: true } }]) {
    const db = fxDb();
    const { handler, warnings } = loadBot(db, fxFetch(ecb));
    const res = await handler(cronReq());
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.written, 9);
    assert.equal(body.fx_check, 'unavailable');
    assert.match(body.warning, /^frankfurter-ecb: /);
    assert.equal(db.calls.filter((c) => c.table === 'fx_rates_daily' && c.op === 'upsert').length, 1);
    assert.equal(runUpdate(db).payload.status, 'ok');
    assert.ok(warnings.some((w) => w.includes('fx_rates sumber kedua')));
  }
});

/* ============================================================
   7. Tes Windows (path) + baseline
   ============================================================ */

test('G8 Windows: import dinamis lewat file URL, serve.mjs memakai fileURLToPath + sep', () => {
  const gate = read('tests/migration-drift-gate.test.js');
  assert.match(gate, /await import\(pathToFileURL\(path\.join\(root, 'scripts', 'check-migration-drift\.mjs'\)\)\.href\)/);
  assert.match(gate, /await import\(pathToFileURL\(path\.join\(root, 'scripts', 'probe-migration-drift\.mjs'\)\)\.href\)/);
  const serve = read('e2e/serve.mjs');
  assert.match(serve, /const root = normalize\(fileURLToPath\(new URL\('\.\.\/dist\/', import\.meta\.url\)\)\);/);
  assert.match(serve, /const rootPrefix = root\.endsWith\(sep\) \? root : root \+ sep;/);
  assert.match(serve, /if \(!file\.startsWith\(rootPrefix\)\) throw new Error\('forbidden'\);/);
  assert.doesNotMatch(serve, /\.pathname;/);
  const base = JSON.parse(read('tests/guardrail-baseline.json')).berkas;
  assert.ok(base['tests/g8-operasional.test.js'], 'tes G8 terkunci di baseline');
  assert.ok(base['tests/sql/g8-edge-errors-regression.sql'], 'regresi SQL G8 terkunci di baseline');
});

test('G8b monitor melewatkan sukses dan 4xx, kegagalan tidak membawa isi privat', async () => {
  const h = loadHelper();
  const rows = [];
  const client = () => ({ from: () => ({ insert: (row) => { rows.push(row); return Promise.resolve({ error: null }); } }) });
  for (const status of [200, 401, 403, 429, 500, 503]) {
    const response = new Response('isi privat', { status });
    const handle = h.monitorEdge('admin-password', client, async () => response);
    assert.equal(await handle({}), response);
  }
  const err = new Error('isi privat');
  await assert.rejects(h.monitorEdge('admin-password', client, async () => { throw err; })({}), e => e === err);
  assert.deepEqual(rows.map(r => r.code), ['http_5xx', 'http_5xx', 'exception']);
  assert.doesNotMatch(JSON.stringify(rows), /isi privat/);
  const broken = h.monitorEdge('webauthn', () => { throw err; }, async () => new Response(null, { status: 500 }));
  assert.equal((await broken({})).status, 500);
});
