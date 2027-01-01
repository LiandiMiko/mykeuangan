// Gelombang 8 paket B (keamanan & privasi), sisi server dan halaman statis:
// telegramFetch bersama, berkas struk dari storage + antrean purge, CSP
// connect-src persis host proyek, halaman hapus akun tanpa skrip inline,
// anti-clickjacking, balasan chat belum terpasang sekali per jam, dan
// penyamaran email log admin. Migrasi SQL diuji di tests/sql (runner CI).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { stripTypeScriptTypes } = require('node:module');

const REPO_ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(REPO_ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const fnSrc = (name, file = 'index') => read(`supabase/functions/${name}/${file}.ts`);
const TOKEN = '123456789:AAH-rahasia_pribadi';
const UID = '11111111-2222-4333-8444-555555555555';

function loadShared(file, globals = {}) {
  const js = stripTypeScriptTypes(read(`supabase/functions/_shared/${file}.ts`), { mode: 'strip' })
    .replace(/^export\s+/gm, '');
  const names = [...js.matchAll(/^(?:async\s+)?(?:function|const)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  const env = { console: { error() {} }, Set, Map, Promise, Error, String, ...globals };
  vm.runInNewContext(js + `\n;globalThis.__out = { ${names.join(', ')} };`, env);
  return env.__out;
}

/* ---------- 1. telegramFetch bersama ---------- */

const TELEGRAM_USERS = [
  ['admin-password', 'index'], ['admin-user-ops', 'index'], ['delete-account', 'index'],
  ['telegram-setup', 'index'], ['account-cleanup', 'index'],
  ['telegram-bot', 'core'], ['telegram-bot', 'ai'], ['telegram-bot', 'navigation'],
];

test('G8 telegramFetch: satu definisi di _shared, dipakai semua fungsi', () => {
  for (const [fn, file] of TELEGRAM_USERS) {
    const src = fnSrc(fn, file);
    assert.match(src, /^import \{ telegramFetch \} from '\.\.\/_shared\/telegram-fetch\.ts';$/m, `${fn}/${file}`);
    assert.doesNotMatch(src, /function telegramFetch\(/, `${fn}/${file} masih punya salinan lokal`);
  }
  const all = [];
  for (const dir of fs.readdirSync(path.join(REPO_ROOT, 'supabase/functions'))) {
    const abs = path.join(REPO_ROOT, 'supabase/functions', dir);
    if (!fs.statSync(abs).isDirectory()) continue;
    for (const f of fs.readdirSync(abs).filter((x) => x.endsWith('.ts'))) all.push([`${dir}/${f}`, read(`supabase/functions/${dir}/${f}`)]);
  }
  const defs = all.filter(([, s]) => /function telegramFetch\(/.test(s)).map(([f]) => f);
  assert.deepEqual(defs, ['_shared/telegram-fetch.ts']);
  for (const [f, s] of all) {
    assert.doesNotMatch(s, /[^.\w]fetch\(\s*[`'"]https:\/\/api\.telegram\.org/, `fetch Telegram mentah di ${f}`);
  }
});

test('G8 telegramFetch: error jaringan dilempar ulang tanpa token dan tanpa cause', async () => {
  const leaky = loadShared('telegram-fetch', {
    fetch: async (url) => { throw new TypeError('error sending request for url (' + url + '): connection reset'); },
  });
  const err = await leaky.telegramFetch('https://api.telegram.org/bot' + TOKEN + '/sendMessage', {}, 'sendMessage')
    .then(() => null, (e) => e);
  assert.ok(err, 'kegagalan jaringan tetap melempar');
  assert.equal(err.message, 'telegram sendMessage network: TypeError');
  assert.ok(!String(err.stack).includes(TOKEN));
  assert.equal(err.cause, undefined);
  const ok = loadShared('telegram-fetch', { fetch: async () => ({ ok: false, status: 403 }) });
  assert.equal((await ok.telegramFetch('u', {}, 'x')).status, 403, 'respons HTTP diteruskan apa adanya');
});

test('G8 account-cleanup: dua jalur Telegram lewat telegramFetch, log tanpa user.id', () => {
  const src = fnSrc('account-cleanup');
  assert.equal((src.match(/telegramFetch\(`https:\/\/api\.telegram\.org\/bot\$\{token\}/g) || []).length, 2);
  assert.match(src, /console\.error\('account-cleanup: gagal kirim peringatan Telegram', res\.status\);/);
  assert.match(src, /console\.error\('account-cleanup: gagal kirim peringatan Telegram', \(e as Error\)\?\.name \?\? 'Error'\);/);
  assert.doesNotMatch(src, /peringatan Telegram', user\.id/);
});

/* ---------- 2. Berkas struk dari storage ---------- */

function fakeStorage(objects, opts = {}) {
  const calls = { list: [], remove: [] };
  const bucket = {
    list: async (prefix, o) => {
      calls.list.push([prefix, o.limit, o.offset]);
      if (opts.listError) return { data: null, error: { message: 'boom' } };
      const depth = prefix.split('/').length;
      const names = new Map();
      for (const p of objects) {
        if (!p.startsWith(prefix + '/')) continue;
        const parts = p.split('/');
        const name = parts[depth];
        const isFile = parts.length === depth + 1;
        names.set(name, isFile ? { name, id: 'obj-' + name } : { name, id: null });
      }
      const all = [...names.values()].sort((a, b) => a.name.localeCompare(b.name));
      return { data: all.slice(o.offset, o.offset + o.limit), error: null };
    },
    remove: async (paths) => {
      calls.remove.push(paths.slice());
      if (opts.removeError) return { data: null, error: { message: 'gagal' } };
      for (const p of paths) objects.delete(p);
      return { data: paths.map((name) => ({ name })), error: null };
    },
  };
  return { calls, storage: { from: (b) => { calls.bucket = b; return bucket; } } };
}

test('G8 struk: hapus akun mendaftar storage per prefix uid dengan paginasi, termasuk yatim', async () => {
  const { listReceiptObjectPaths, removeReceiptFiles } = loadShared('receipt-storage');
  const objects = new Set();
  for (let t = 0; t < 150; t++) objects.add(`${UID}/tx-${String(t).padStart(3, '0')}/a.jpg`);
  objects.add(`${UID}/tx-000/b.jpg`);
  objects.add(`99999999-2222-4333-8444-555555555555/tx-x/z.jpg`);
  const st = fakeStorage(objects);
  const paths = await listReceiptObjectPaths(st, UID);
  assert.equal(st.calls.bucket, 'receipt-attachments');
  assert.equal(paths.length, 151);
  assert.ok(paths.every((p) => p.startsWith(UID + '/')), 'hanya prefix pemilik');
  assert.deepEqual(st.calls.list.slice(0, 2).map((c) => c.slice(0, 3)), [[UID, 100, 0], [UID, 100, 100]],
    'folder transaksi dipaginasi 100 per halaman');

  const r = await removeReceiptFiles(st, UID);
  assert.deepEqual(JSON.parse(JSON.stringify(r)), { removed: 151, failed: 0 });
  assert.deepEqual(st.calls.remove.map((b) => b.length), [100, 51]);
  assert.deepEqual([...objects], ['99999999-2222-4333-8444-555555555555/tx-x/z.jpg'], 'akun lain tidak tersentuh');

  await assert.rejects(listReceiptObjectPaths(fakeStorage(new Set()), '../etc'), /invalid user id/);
  const failed = await removeReceiptFiles(fakeStorage(new Set(), { listError: true }), UID);
  assert.equal(failed.failed, -1, 'list gagal = best-effort, tidak melempar');
});

function fakeQueueClient({ queue, live = [], storageOpts = {}, queueError = null }) {
  const st = fakeStorage(new Set(queue.map((q) => q.storage_path)), storageOpts);
  const ops = [];
  const client = {
    storage: st.storage,
    from(table) {
      const q = { table, op: 'select', filters: [] };
      const chain = {
        select() { return chain; },
        order() { return chain; },
        limit() { return chain; },
        in(c, v) { q.filters.push(['in', c, v.slice()]); return chain; },
        eq(c, v) { q.filters.push(['eq', c, v]); return chain; },
        update(p) { q.op = 'update'; q.payload = p; return chain; },
        delete() { q.op = 'delete'; return chain; },
        then(res, rej) {
          ops.push(q);
          let out = { data: null, error: null };
          if (table === 'receipt_purge_queue' && q.op === 'select') out = queueError ? { data: null, error: queueError } : { data: queue, error: null };
          if (table === 'transaction_attachments') {
            const wanted = q.filters.find((f) => f[0] === 'in')[2];
            out = { data: live === null ? null : live.filter((p) => wanted.includes(p)).map((p) => ({ storage_path: p })), error: null };
          }
          return Promise.resolve(out).then(res, rej);
        },
      };
      return chain;
    },
  };
  return { client, ops, st };
}

test('G8 struk: antrean purge menghapus berkas mati, melewati yang hidup lagi, mencatat gagal', async () => {
  const { purgeQueuedReceipts } = loadShared('receipt-storage');
  const files = ['a', 'b', 'c'].map((c) => `${UID}/${UID}/${c.repeat(8)}-1111-4222-8333-444444444444.jpg`);
  const queue = [
    { user_id: UID, storage_path: files[0], attempts: 0 },
    { user_id: UID, storage_path: files[1], attempts: 0 },
    { user_id: UID, storage_path: files[2], attempts: 2 },
  ];
  const ok = fakeQueueClient({ queue, live: [files[1]] });
  const r = await purgeQueuedReceipts(ok.client);
  assert.deepEqual(JSON.parse(JSON.stringify(r)), { purged: 2, kept: 1, failed: 0, queueMissing: false });
  assert.deepEqual(ok.st.calls.remove, [[files[0], files[2]]], 'path yang hidup lagi tidak dihapus');
  const del = ok.ops.find((o) => o.table === 'receipt_purge_queue' && o.op === 'delete');
  assert.deepEqual(del.filters[0][2], queue.map((q) => q.storage_path), 'semua path keluar dari antrean');

  const bad = fakeQueueClient({ queue, live: [files[1]], storageOpts: { removeError: true } });
  const r2 = await purgeQueuedReceipts(bad.client);
  assert.equal(r2.failed, 2);
  assert.equal(r2.purged, 0);
  const updates = bad.ops.filter((o) => o.op === 'update');
  assert.deepEqual(updates.map((u) => [u.filters[0][2], u.payload.attempts]),
    [[files[0], 1], [files[2], 3]], 'attempts naik, path tetap di antrean');
  const del2 = bad.ops.find((o) => o.table === 'receipt_purge_queue' && o.op === 'delete');
  assert.deepEqual(del2.filters[0][2], [files[1]], 'hanya path hidup yang keluar dari antrean');

  const missing = fakeQueueClient({ queue: [], queueError: { code: 'PGRST205', message: 'not found' } });
  assert.equal((await purgeQueuedReceipts(missing.client)).queueMissing, true, 'tabel belum terpasang bukan kegagalan run');
  const broken = fakeQueueClient({ queue: [], queueError: { code: '500', message: 'down' } });
  await assert.rejects(purgeQueuedReceipts(broken.client), /queue read failed/);

  const invalid = fakeQueueClient({ queue: [
    { ...queue[0], user_id: '99999999-1111-4222-8333-444444444444' },
    { ...queue[1], storage_path: `${UID}/../foto.jpg` },
    { ...queue[2], storage_path: files[2].replace('cccccccc', 'CCCCCCCC') },
  ], live: [] });
  assert.equal((await purgeQueuedReceipts(invalid.client)).failed, 3);
  const unknown = fakeQueueClient({ queue, live: null });
  await assert.rejects(purgeQueuedReceipts(unknown.client), /invalid response/);
  assert.equal(unknown.st.calls.remove.length, 0);
  assert.equal(unknown.ops.some((o) => o.op === 'delete'), false);
  assert.equal(invalid.st.calls.remove.length, 0);
  assert.equal(invalid.ops.some((o) => o.op === 'delete'), false);
});

test('G8 struk: tiga jalur hapus akun memakai helper storage, sesudah deleteUser sukses', () => {
  for (const fn of ['delete-account', 'admin-user-ops', 'account-cleanup']) {
    const src = fnSrc(fn);
    assert.match(src, /from '\.\.\/_shared\/receipt-storage\.ts';/, fn);
    assert.doesNotMatch(src, /from\('transaction_attachments'\)\s*\.select\('storage_path'\)/, `${fn} masih mendaftar berkas dari tabel`);
    assert.doesNotMatch(src, /function (removeReceiptFiles|listReceiptPaths)\(/, `${fn} masih punya salinan lokal`);
  }
  for (const [fn, call] of [['delete-account', 'removeReceiptFiles(adminClient, userId)'],
    ['admin-user-ops', 'removeReceiptFiles(adminClient, userId)'],
    ['account-cleanup', 'removeReceiptFiles(getAdminClient(), user.id)']]) {
    const src = fnSrc(fn);
    const del = src.lastIndexOf('auth.admin.deleteUser(');
    assert.ok(del > 0 && src.indexOf(call) > del, `${fn}: berkas dihapus sesudah deleteUser`);
  }
  const cleanup = fnSrc('account-cleanup');
  assert.match(cleanup, /purgeQueuedReceipts\(getAdminClient\(\)\)/);
  assert.match(cleanup, /if \(req\.headers\.get\('x-dry-run'\) !== 'true'\) \{\s*try \{\s*receiptPurge = await purgeQueuedReceipts/);
});

test('G8 struk: migrasi SQL — antrean, trigger AFTER DELETE, kuota dari storage.objects', () => {
  const sql = read('supabase/migrations/20270101090000_g8_receipt_integrity.sql');
  assert.match(sql, /create table if not exists public\.receipt_purge_queue/);
  assert.match(sql, /revoke all on table public\.receipt_purge_queue from public, anon, authenticated;/);
  assert.match(sql, /after delete on public\.transaction_attachments\s+for each row execute function public\.queue_receipt_purge\(\)/);
  assert.match(sql, /from storage\.objects o\s+where o\.bucket_id = 'receipt-attachments'\s+and o\.name like \$1::text \|\| '\/%'/);
  assert.match(sql, /from public\.receipt_usage\(new\.user_id\) u;/);
  assert.match(sql, /delete from public\.receipt_purge_queue q where q\.storage_path = new\.storage_path;/);
  const runner = read('tests/sql/ci-run-release-migrations.sh');
  for (const f of ['supabase/migrations/20270101090000_g8_receipt_integrity', 'tests/sql/g8-receipt-integrity-regression', 'supabase/migrations/20270101090100_g8_admin_log_email_mask',
    'tests/sql/g8-admin-log-email-mask-regression', 'supabase/migrations/20270101090200_g8_telegram_unpaired', 'tests/sql/g8-telegram-unpaired-regression']) {
    assert.match(runner, new RegExp(`^apply ${f}\\.sql$`, 'm'), f);
  }
  assert.ok(runner.indexOf('20270101090000_g8_receipt_integrity.sql') < runner.indexOf('g8-receipt-integrity-regression.sql'));
});

/* ---------- 3. Email tersamar di log admin ---------- */

test('G8 log admin: penyamaran lewat trigger sebelum hash chain, tanpa rahasia di repo', () => {
  const sql = read('supabase/migrations/20270101090100_g8_admin_log_email_mask.sql');
  assert.match(sql, /create trigger trg_admin_audit_logs_0_mask_email\s+before insert on public\.admin_audit_logs/);
  assert.ok('trg_admin_audit_logs_0_mask_email' < 'trg_admin_audit_logs_hash_chain', 'urutan nama trigger BEFORE');
  assert.match(sql, /create trigger trg_admin_notifications_0_mask_email\s+before insert on public\.admin_notifications/);
  assert.match(sql, /encode\(extensions\.digest\(lower\(btrim\(p_email\)\), 'sha256'\), 'hex'\)/);
  assert.doesNotMatch(sql, /pepper\s*:=|vault\.decrypted_secrets/i, 'tidak ada pepper/rahasia di migrasi');
  assert.doesNotMatch(sql, /update public\.admin_audit_logs|disable trigger/i, 'baris lama tidak diubah');
});

/* ---------- 4. Balasan chat belum terpasang ---------- */

function loadClaimUnpaired(store) {
  const src = fnSrc('telegram-bot');
  const start = src.indexOf('const UNPAIRED_REPLY_MS');
  const end = src.indexOf('\n}\n', src.indexOf('async function claimUnpairedReply')) + 3;
  assert.ok(start > 0 && end > start, 'claimUnpairedReply ada');
  const sb = {
    from: () => {
      const q = { filters: {} };
      const chain = {
        delete() { q.op = 'delete'; return chain; },
        eq(c, v) { q.filters[c] = v; return chain; },
        lt(c, v) { q.lt = v; return chain; },
        insert(row) { q.op = 'insert'; q.row = row; return chain; },
        then(res, rej) {
          let out = { error: null };
          const key = (r) => `${r.chat_id}:${r.kind}`;
          if (q.op === 'delete') {
            const k = `${q.filters.chat_id}:${q.filters.kind}`;
            const cur = store.get(k);
            if (cur && cur.expires_at < q.lt) store.delete(k);
          } else if (store.has(key(q.row))) {
            out = { error: { code: '23505' } };
          } else {
            store.set(key(q.row), q.row);
          }
          return Promise.resolve(out).then(res, rej);
        },
      };
      return chain;
    },
  };
  const env = { sb, Date, console: { error() {} } };
  vm.runInNewContext(stripTypeScriptTypes(src.slice(start, end)) + '\n;globalThis.claim = claimUnpairedReply;', env);
  return env.claim;
}

test('G8 bot: chat belum terpasang dibalas sekali per chat per jam, selebihnya diam', async () => {
  const store = new Map();
  const claim = loadClaimUnpaired(store);
  assert.equal(await claim(42), true, 'pesan pertama dibalas');
  assert.equal(await claim(42), false, 'pesan kedua dalam jam yang sama diam');
  assert.equal(await claim(43), true, 'chat lain tetap dibalas');
  store.get('42:unpaired').expires_at = new Date(Date.now() - 1000).toISOString();
  assert.equal(await claim(42), true, 'sesudah satu jam dibalas lagi');
  const row = store.get('42:unpaired');
  const ttl = Date.parse(row.expires_at) - Date.now();
  assert.ok(ttl > 3_590_000 && ttl <= 3_600_000, 'penanda berlaku satu jam');
  assert.deepEqual(JSON.parse(JSON.stringify(row.payload)), {});

  const src = fnSrc('telegram-bot');
  const block = src.slice(src.indexOf('if (!reg) {'), src.indexOf("if (knownUid && reg.user_id !== knownUid)"));
  assert.ok(block.indexOf('claimUnpairedReply(chat)') >= 0 &&
    block.indexOf('claimUnpairedReply(chat)') < block.indexOf('sendWithToken('), 'klaim sebelum kirim');
  assert.match(read('supabase/migrations/20270101090200_g8_telegram_unpaired.sql'),
    /check \(kind in \('pending','undo','lock','batch','confirm','wizard','unpaired'\)\)/);
});

/* ---------- 5. Halaman statis: hapus akun, anti-frame ---------- */

test('G8 delete-account.html: tanpa skrip inline, CSP setara aplikasi, anti-frame', () => {
  const html = read('web/delete-account.html');
  assert.equal([...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)].length, 0, 'tidak ada <script> inline');
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/);
  assert.ok(csp, 'meta CSP ada');
  assert.match(csp[1], /script-src 'self';/);
  assert.doesNotMatch(csp[1], /'unsafe-eval'|script-src[^;]*'unsafe-inline'/);
  assert.match(csp[1], /connect-src 'self' https:\/\/\*\.supabase\.co wss:\/\/\*\.supabase\.co;/, 'host dipin build');
  assert.match(csp[1], /object-src 'none'/);
  assert.match(csp[1], /base-uri 'self'/);
  assert.match(csp[1], /form-action 'self'/);
  const srcs = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(srcs[0], './anti-frame.js', 'anti-frame dimuat pertama');
  assert.ok(srcs.includes('./delete-account.js'));
  assert.ok(html.indexOf('./anti-frame.js') < html.indexOf('<body'), 'anti-frame di head');
  const index = read('src/Index.html');
  const cspAt = index.indexOf('http-equiv="Content-Security-Policy"');
  const frameAt = index.indexOf('<script src="./anti-frame.js"></script>');
  assert.ok(frameAt > cspAt && frameAt < index.indexOf('</head>'), 'anti-frame di head aplikasi');
});

function runAntiFrame(framed) {
  const doc = { documentElement: { style: {} } };
  const self = { location: { href: 'https://liandimiko.github.io/mykeuangan/' } };
  const top = framed ? { location: 'https://jahat.example/' } : null;
  const win = { self, top: framed ? top : self, document: doc };
  self.window = win;
  vm.runInNewContext(read('web/anti-frame.js'), { window: win, document: doc, self, top: win.top });
  return { doc, top };
}

test('G8 anti-frame: dalam frame pindah ke top dan sembunyikan halaman; normal tidak berubah', () => {
  const framed = runAntiFrame(true);
  assert.equal(framed.top.location, 'https://liandimiko.github.io/mykeuangan/');
  assert.equal(framed.doc.documentElement.style.display, 'none');
  const normal = runAntiFrame(false);
  assert.equal(normal.doc.documentElement.style.display, undefined);
});

function runDeletePage(cfg) {
  const created = [];
  const el = () => ({ classList: { add() {}, remove() {} }, addEventListener() {}, style: {}, textContent: '', value: '' });
  const elements = {};
  const sb = {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      getUser: async () => ({ data: { user: null } }),
      onAuthStateChange() {},
    },
  };
  const sandbox = {
    console, setTimeout, clearTimeout, TextDecoder, atob,
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    localStorage: { length: 0, key: () => null, getItem: () => null },
    location: { origin: 'https://example.com', pathname: '/delete-account.html' },
    APP_CONFIG: cfg,
    supabase: { createClient: (...args) => { created.push(args); return sb; } },
    document: { getElementById: (id) => (elements[id] ||= el()) },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/delete-account.js'), sandbox);
  return { created, elements, sandbox };
}

test('G8 delete-account.js: kunci publishable dari config, sesi terpisah di sessionStorage', () => {
  const r = runDeletePage({ SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x' });
  assert.equal(r.created.length, 1, 'config produksi (publishable) memuat klien');
  const [url, key, opts] = r.created[0];
  assert.equal(url, 'https://abcdefghijklmnopqrst.supabase.co');
  assert.equal(key, 'sb_publishable_x');
  assert.equal(opts.auth.storageKey, 'mk-delete-page-auth');
  assert.equal(opts.auth.storage, r.sandbox.sessionStorage, 'sesi halaman tidak menimpa sesi PIN aplikasi');
  assert.equal(opts.auth.persistSession, true);
  const legacy = runDeletePage({ SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co', SUPABASE_ANON_KEY: 'anon' });
  assert.equal(legacy.created[0][1], 'anon', 'kunci legacy tetap diterima');
  const none = runDeletePage({});
  assert.equal(none.created.length, 0);
  assert.equal(none.elements.delStatus.textContent, 'Konfigurasi Supabase belum dimuat.');
});

/* ---------- 6. Build: CSP connect-src persis host proyek ---------- */

const SKIP_TOP_DIRS = new Set(['.git', 'node_modules', 'dist', 'android', 'supabase', 'tests', 'docs']);
function tempRepo(t, configJs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g8-csp-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(REPO_ROOT, dir, {
    recursive: true,
    filter: (src) => {
      const rel = path.relative(REPO_ROOT, src);
      return !rel || !SKIP_TOP_DIRS.has(rel.split(path.sep)[0]);
    },
  });
  fs.writeFileSync(path.join(dir, 'web', 'config.js'), configJs);
  const result = spawnSync(process.execPath, ['build.mjs'], { cwd: dir, encoding: 'utf8', timeout: 600000 });
  return { dir, result };
}

test('G8 build: connect-src dipin ke host proyek di index dan delete-account', (t) => {
  const ref = 'g8testrefabcdefghijk';
  const { dir, result } = tempRepo(t,
    `window.APP_CONFIG = {\n  SUPABASE_URL: 'https://${ref}.supabase.co',\n  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test'\n};\n`);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  for (const page of ['index.html', 'delete-account.html']) {
    const html = fs.readFileSync(path.join(dir, 'dist', page), 'utf8');
    const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
    const connect = csp.split(';').find((d) => d.trim().startsWith('connect-src'));
    assert.match(connect, new RegExp(`https://${ref}\\.supabase\\.co wss://${ref}\\.supabase\\.co`), page);
    assert.doesNotMatch(csp, /\*\.supabase\.co/, `${page}: wildcard supabase hilang`);
    // JSON-LD (type="application/ld+json") adalah data, bukan skrip yang dieksekusi.
    assert.equal([...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*type="application\/ld\+json")[^>]*>/g)].length, 0, `${page}: nol skrip inline`);
    for (const src of [...html.matchAll(/<script[^>]*\bsrc="(\.[^"]+)"/g)].map((m) => m[1])) {
      assert.ok(fs.existsSync(path.join(dir, 'dist', src)), `${page}: ${src} ada di dist`);
    }
    assert.match(html, /<script src="\.\/anti-frame\.js"><\/script>/, `${page}: anti-frame`);
  }
  const sw = fs.readFileSync(path.join(dir, 'dist', 'sw.js'), 'utf8');
  assert.match(sw, /"\.\/anti-frame\.js"/, 'anti-frame ikut precache');
  assert.ok(fs.existsSync(path.join(dir, 'dist', 'anti-frame.js')), 'anti-frame.js ada di dist');
});

test('G8 build: URL Supabase bukan https gagal (CSP tidak boleh dilonggarkan diam-diam)', (t) => {
  const { result } = tempRepo(t, "window.APP_CONFIG = { SUPABASE_URL: 'http://localhost:54321', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x' };\n");
  assert.notEqual(result.status, 0);
  assert.match(`${result.stderr}${result.stdout}`, /SUPABASE_URL/);
});

/* ---------- 7. Privasi ---------- */

test('G8 privacy.html: retensi log admin dan email tersamar, ID dan EN', () => {
  const html = read('web/privacy.html');
  assert.match(html, /Log admin/);
  assert.match(html, /a\*\*\*@domain/);
  assert.match(html, /Admin logs/);
  assert.match(html, /antrean penghapusan|dijadwalkan untuk dihapus/);
  assert.match(html, /queued for deletion/);
});
