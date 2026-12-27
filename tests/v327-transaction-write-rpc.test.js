// Gelombang 1 v3.27: tambah/ubah transaksi satu round-trip lewat RPC
// add_transaction_v2 / update_transaction_v2 (migrasi 20261227090200).
//
// Yang dikunci:
//  1. Jalur RPC: satu panggilan, tanpa query tabel, payload = trxRow +
//     kunci idempotensi / versi; currentPeriod dari server.
//  2. Fallback: RPC belum terpasang (PGRST202 / 404) -> jalur lama
//     persis (insert/update + syncPeriod), dan status "belum ada"
//     diingat sehingga tulis berikutnya tidak mencoba RPC lagi.
//  3. Error lain / respons rusak TIDAK jatuh ke jalur lama (RPC mungkin
//     sudah menulis -> jangan dobel).
//  4. Konflik versi / baris hilang -> MK_CONFLICT dengan bentuk sama
//     seperti jalur lama (dialog konflik + antrean offline tidak berubah).
//  5. Migrasi: SECURITY INVOKER, search_path kosong, grant authenticated,
//     gerbang drift melihat RPC klien terdefinisi.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const errorMessagesJs = read('web/error-messages.js');
const coreJs = read('web/supabase-core.js');
const recordsJs = read('web/supabase-records.js');
const offlineJs = read('web/ui-feat-offline.js');
const migrationSql = read('supabase/migrations/20261227090200_transaction_write_rpc_v2.sql');
const plain = (v) => JSON.parse(JSON.stringify(v));

const MISSING = { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.add_transaction_v2 in the schema cache' }, status: 404 };

function createSb({ rpc, seed } = {}) {
  const tables = { transactions: [], settings: [], ...(seed || {}) };
  for (const k of Object.keys(tables)) tables[k] = tables[k].map((r) => ({ ...r }));
  const calls = { rpc: [], from: [] };
  let idSeq = 1;
  const project = (row, cols) => {
    if (!cols || cols === '*') return { ...row };
    const out = {};
    for (const c of String(cols).split(',')) out[c.trim()] = row[c.trim()];
    return out;
  };
  class Q {
    constructor(table) { this.table = table; this.filters = []; this.cols = '*'; this.op = 'select'; this.payload = null; }
    select(cols) { this.cols = cols || '*'; return this; }
    eq(c, v) { this.filters.push([c, v]); return this; }
    order() { return this; }
    range() { return this; }
    insert(row) { this.op = 'insert'; this.payload = row; return this; }
    update(patch) { this.op = 'update'; this.payload = patch; return this; }
    upsert(row) { this.op = 'upsert'; this.payload = row; return this; }
    maybeSingle() { return this._run(true); }
    single() { return this._run(true); }
    then(res, rej) { return this._run(false).then(res, rej); }
    async _run(single) {
      calls.from.push({ table: this.table, op: this.op });
      const table = tables[this.table] || (tables[this.table] = []);
      const match = (r) => this.filters.every(([c, v]) => String(r[c]) === String(v));
      let rows;
      if (this.op === 'insert') {
        const row = { ...this.payload, id: 'srv-' + (idSeq++), version: 1 };
        table.push(row);
        rows = [row];
      } else if (this.op === 'update') {
        rows = table.filter(match);
        rows.forEach((r) => { Object.assign(r, this.payload); r.version = (r.version || 1) + 1; });
      } else if (this.op === 'upsert') {
        const found = table.find((r) => r.key === this.payload.key);
        if (found) Object.assign(found, this.payload); else table.push({ ...this.payload });
        return { data: null, error: null };
      } else {
        rows = table.filter(match);
      }
      const data = single ? (rows[0] ? project(rows[0], this.cols) : null) : rows.map((r) => project(r, this.cols));
      return { data, error: null };
    }
  }
  const sb = {
    from: (table) => new Q(table),
    auth: { getSession: async () => ({ data: { session: null } }) },
    rpc: async (fn, args) => {
      calls.rpc.push({ fn, args: plain(args || {}) });
      return rpc ? rpc(fn, args, tables) : MISSING;
    }
  };
  return { sb, tables, calls };
}

function loadHandlers(opts) {
  const { sb, tables, calls } = createSb(opts);
  const coreSandbox = {
    window: {
      supabase: { createClient: () => sb },
      APP_CONFIG: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'anon' }
    },
    console
  };
  coreSandbox.window.window = coreSandbox.window;
  vm.runInNewContext(errorMessagesJs, coreSandbox);
  vm.runInNewContext(coreJs, coreSandbox);
  const core = coreSandbox.window.__mkSb;
  const sandbox = { console, __mkSb: core, navigator: { onLine: true } };
  sandbox.window = sandbox;
  vm.runInNewContext(errorMessagesJs, sandbox);
  vm.runInNewContext(recordsJs, sandbox);
  return { handlers: core.handlers, tables, calls };
}

const PAYLOAD = { tanggal: '2026-12-26', tipe: 'Pengeluaran', kategori: 'Makan ', nominal: 45000, keterangan: 'Bakso', walletId: 'w1' };
const SERVER_TX = { id: 'tx-9', tanggal: '2026-12-26', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 45000, keterangan: 'Bakso', wallet_id: 'w1', version: 1 };

test('add v2: satu RPC, tanpa query tabel, payload trxRow + kunci idempotensi, periode dari server', async () => {
  const { handlers, calls } = loadHandlers({
    rpc: (fn) => (fn === 'add_transaction_v2'
      ? { data: { transaction: SERVER_TX, currentPeriod: '2027-01', replayed: false }, error: null, status: 200 }
      : MISSING)
  });
  const res = await handlers.api_addTransaction({ ...PAYLOAD, idempotencyKey: ' kunci-1 ' });
  assert.equal(calls.rpc.length, 1);
  assert.equal(calls.from.length, 0, 'jalur RPC tidak boleh menyentuh tabel');
  assert.equal(calls.rpc[0].fn, 'add_transaction_v2');
  assert.deepEqual(calls.rpc[0].args, {
    p_row: { tanggal: '2026-12-26', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 45000, keterangan: 'Bakso', wallet_id: 'w1' },
    p_idempotency_key: 'kunci-1'
  });
  assert.equal(res.transaction.id, 'tx-9');
  assert.equal(res.transaction.walletId, 'w1');
  assert.equal(res.transaction.version, 1);
  assert.equal(res.currentPeriod, '2027-01');
});

test('add v2: periode kosong dari server -> tanpa kunci currentPeriod (sama seperti jalur lama)', async () => {
  const { handlers } = loadHandlers({
    rpc: () => ({ data: { transaction: SERVER_TX, currentPeriod: '' }, error: null, status: 200 })
  });
  const res = await handlers.api_addTransaction(PAYLOAD);
  assert.equal('currentPeriod' in res, false);
});

test('add fallback: PGRST202 -> insert + syncPeriod lama; RPC tidak dicoba lagi di tulis berikutnya', async () => {
  const { handlers, calls, tables } = loadHandlers({ seed: { settings: [{ key: 'payrollDay', value: '25' }] } });
  const first = await handlers.api_addTransaction({ ...PAYLOAD, idempotencyKey: 'k-a' });
  assert.equal(first.transaction.id, 'srv-1');
  assert.equal(first.currentPeriod, '2027-01', 'payrollDay 25, tanggal 26 -> siklus bulan berikutnya');
  assert.equal(tables.transactions[0].idempotency_key, 'k-a');
  assert.equal(tables.transactions[0].source, 'web');
  assert.equal(tables.settings.find((s) => s.key === 'currentPeriod').value, '2027-01');
  await handlers.api_addTransaction({ ...PAYLOAD, tanggal: '2026-12-01' });
  assert.equal(calls.rpc.filter((c) => c.fn === 'add_transaction_v2').length, 1, 'status RPC hilang diingat');
  assert.equal(tables.transactions.length, 2);
});

test('add fallback: status 404 tanpa kode juga dianggap RPC belum terpasang', async () => {
  const { handlers, tables } = loadHandlers({
    rpc: () => ({ data: null, error: { message: 'Not Found' }, status: 404 })
  });
  const res = await handlers.api_addTransaction(PAYLOAD);
  assert.equal(res.transaction.id, 'srv-1');
  assert.equal(tables.transactions.length, 1);
});

test('add: error RPC lain / respons rusak dilempar, TIDAK jatuh ke insert lama (anti dobel)', async () => {
  for (const reply of [
    { data: null, error: { code: '42501', message: 'new row violates row-level security policy' }, status: 403 },
    { data: null, error: { code: '23505', message: 'duplicate key value' }, status: 409 },
    { data: { transaction: null }, error: null, status: 200 },
    { data: [], error: null, status: 200 }
  ]) {
    const { handlers, calls } = loadHandlers({ rpc: () => reply });
    await assert.rejects(handlers.api_addTransaction(PAYLOAD));
    assert.equal(calls.from.length, 0, JSON.stringify(reply));
  }
  const { handlers } = loadHandlers({
    rpc: () => ({ data: null, error: { code: '42501', message: 'new row violates row-level security policy' }, status: 403 })
  });
  const err = await handlers.api_addTransaction(PAYLOAD).catch((e) => e);
  assert.equal(err.code, '42501', 'kode error tetap terbawa untuk klasifikasi antrean offline');
});

test('update v2: versi angka diteruskan, tanpa baca versi dulu; hasil + periode dari server', async () => {
  const { handlers, calls } = loadHandlers({
    rpc: (fn) => (fn === 'update_transaction_v2'
      ? { data: { status: 'ok', transaction: { ...SERVER_TX, nominal: 50000, version: 3 }, currentPeriod: '2026-12' }, error: null, status: 200 }
      : MISSING)
  });
  const res = await handlers.api_updateTransaction('tx-9', { ...PAYLOAD, nominal: 50000 }, 2);
  assert.equal(calls.from.length, 0);
  assert.deepEqual(calls.rpc[0], {
    fn: 'update_transaction_v2',
    args: {
      p_id: 'tx-9',
      p_row: { tanggal: '2026-12-26', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 50000, keterangan: 'Bakso', wallet_id: 'w1' },
      p_expected_version: 2
    }
  });
  assert.equal(res.transaction.version, 3);
  assert.equal(res.transaction.nominal, 50000);
  assert.equal(res.currentPeriod, '2026-12');
});

test("update v2: 'force' dan undefined -> p_expected_version null (versi terkini di server)", async () => {
  const { handlers, calls } = loadHandlers({
    rpc: () => ({ data: { status: 'ok', transaction: SERVER_TX, currentPeriod: '' }, error: null, status: 200 })
  });
  await handlers.api_updateTransaction('tx-9', PAYLOAD, 'force');
  await handlers.api_updateTransaction('tx-9', PAYLOAD);
  assert.deepEqual(calls.rpc.map((c) => c.args.p_expected_version), [null, null]);
});

test('update v2: konflik / baris hilang -> MK_CONFLICT berbentuk sama dengan jalur lama', async () => {
  const current = { ...SERVER_TX, nominal: 99000, keterangan: 'diubah perangkat lain', version: 4 };
  const conflict = loadHandlers({
    rpc: () => ({ data: { status: 'conflict', current }, error: null, status: 200 })
  });
  const base = { nominal: 45000 };
  const err = await conflict.handlers.api_updateTransaction('tx-9', { ...PAYLOAD, __base: base }, 2).catch((e) => e);
  assert.equal(err.code, 'MK_CONFLICT');
  assert.equal(err.conflict.kind, 'transaction');
  assert.equal(err.conflict.operation, 'update');
  assert.equal(err.conflict.deletedByOther, false);
  assert.equal(err.conflict.current.nominal, 99000);
  assert.equal(err.conflict.current.version, 4);
  assert.deepEqual(plain(err.conflict.base), base);
  assert.equal(err.conflict.mine.kategori, 'Makan ');
  assert.equal(err.conflict.op, 'api_updateTransaction');
  assert.equal(err.conflict.args[0], 'tx-9');
  assert.equal(conflict.calls.from.length, 0);

  const missing = loadHandlers({ rpc: () => ({ data: { status: 'missing' }, error: null, status: 200 }) });
  const gone = await missing.handlers.api_updateTransaction('tx-9', PAYLOAD, 2).catch((e) => e);
  assert.equal(gone.code, 'MK_CONFLICT');
  assert.equal(gone.conflict.deletedByOther, true);
  assert.equal(gone.conflict.current, null);

  const broken = loadHandlers({ rpc: () => ({ data: { status: 'aneh' }, error: null, status: 200 }) });
  await assert.rejects(broken.handlers.api_updateTransaction('tx-9', PAYLOAD, 2), /tidak valid/);
  assert.equal(broken.calls.from.length, 0);
});

test('update fallback: PGRST202 -> update bersyarat versi + konflik lama tetap jalan', async () => {
  const seed = { transactions: [{ ...SERVER_TX, version: 2 }], settings: [] };
  const ok = loadHandlers({ seed });
  const res = await ok.handlers.api_updateTransaction('tx-9', { ...PAYLOAD, nominal: 47000 }, 2);
  assert.equal(res.transaction.version, 3);
  assert.equal(ok.tables.transactions[0].nominal, 47000);
  assert.equal(res.currentPeriod, '2026-12');
  const stale = await ok.handlers.api_updateTransaction('tx-9', { ...PAYLOAD, nominal: 48000 }, 2).catch((e) => e);
  assert.equal(stale.code, 'MK_CONFLICT');
  assert.equal(stale.conflict.current.version, 3);
  assert.equal(ok.calls.rpc.filter((c) => c.fn === 'update_transaction_v2').length, 1);
});

test('antrean offline: nama op tetap api_addTransaction/api_updateTransaction, handler terdaftar', () => {
  const { handlers } = loadHandlers();
  assert.equal(typeof handlers.api_addTransaction, 'function');
  assert.equal(typeof handlers.api_updateTransaction, 'function');
  assert.match(offlineJs, /_rawCallServer\('api_addTransaction', Object\.assign\(\{\}, payload\)\)/);
  assert.match(offlineJs, /op === 'api_updateTransaction' \|\| op === 'api_deleteTransaction'/);
  assert.doesNotMatch(offlineJs, /add_transaction_v2|update_transaction_v2/);
});

test('migrasi: INVOKER, search_path kosong, grant authenticated saja, idempotensi + kunci baris', () => {
  const sql = migrationSql.replace(/--.*$/gm, '');
  for (const sig of ['add_transaction_v2(jsonb, text)', 'update_transaction_v2(uuid, jsonb, integer)', 'sync_current_period_for_date(date)']) {
    const esc = sig.replace(/[()]/g, '\\$&');
    assert.match(sql, new RegExp(`revoke all on function public\\.${esc} from public, anon;`));
    assert.match(sql, new RegExp(`grant execute on function public\\.${esc} to authenticated;`));
  }
  assert.equal((sql.match(/security invoker/g) || []).length, 3);
  assert.doesNotMatch(sql, /security definer/);
  assert.equal((sql.match(/set search_path = ''/g) || []).length, 3);
  assert.match(sql, /exception when unique_violation then/);
  assert.match(sql, /t\.user_id = v_uid and t\.idempotency_key = v_key/);
  assert.match(sql, /for update;/);
  assert.match(sql, /p_expected_version is not null and v_cur\.version <> p_expected_version/);
  assert.match(sql, /if p_row \? 'wallet_id' then/);
  assert.match(sql, /collate "C"/);
  assert.match(sql, /^begin;[\s\S]*commit;\s*$/m);
});

test('gerbang drift: RPC klien v2 terdefinisi migrasi repo', async () => {
  const gate = await import(pathToFileURL(path.join(root, 'scripts', 'check-migration-drift.mjs')).href);
  const data = gate.collectFromRepo(root);
  for (const rpc of ['add_transaction_v2', 'update_transaction_v2']) {
    assert.ok(data.clientRpcs.has(rpc), `RPC klien tidak terdeteksi: ${rpc}`);
    assert.ok(data.definedFunctions.has(rpc), `RPC tidak terdefinisi migrasi: ${rpc}`);
  }
  const rpcProblems = gate.checkDrift(data).filter((p) => /RPC dipanggil klien/.test(p));
  assert.deepEqual(rpcProblems, []);
});
