// Tambal lag putaran 2 langkah 4 — muat awal satu RPC
// get_initial_data + indeks recurring/assets + bungkus
// (select auth.uid()) policy RLS.
//
// Yang dikunci:
//  1. Kontrak: hasil getInitialData lewat RPC == lewat 14 query
//     lama pada fixture yang sama (bentuk data tidak berubah),
//     dan jalur RPC tidak menyentuh query tabel sama sekali.
//  2. Fallback: RPC belum terpasang (PGRST202), bentuk rusak, atau
//     throw -> jalur lama jalan (web live sebelum migrasi dipasang
//     tidak boleh pecah).
//  3. Dompet kosong lewat RPC tetap membuat dompet bawaan.
//  4. Guard migrasi: SECURITY INVOKER, search_path kosong, grant
//     authenticated saja, indeks ada, 26 policy dibungkus tanpa
//     auth.uid() telanjang tersisa di bagian policy.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const coreJs = fs.readFileSync('web/supabase-core.js', 'utf8');
const migrationSql = fs.readFileSync(
  'supabase/migrations/20261210040000_initial_data_rpc.sql', 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));

function seedTables() {
  return {
    transactions: [{
      id: 'tx-1', tanggal: '2026-12-01', tipe: 'Pengeluaran', kategori: 'Makan',
      nominal: 50000, keterangan: 'Nasi', wallet_id: 'w1', version: 2,
      legacy_id: 'leg-1', split_group_id: null, currency: 'IDR'
    }],
    categories: [
      { tipe: 'pengeluaran', name: 'Makan' },
      { tipe: 'pemasukan', name: 'Gaji' }
    ],
    entities: [{ grp: 'Piutang', name: 'Budi' }],
    assets: [{
      id: 'a1', name: 'Emas', type: 'Gold', symbol: 'XAU', quantity: 2,
      buy_price: 1000000, value: 2400000, version: 1
    }],
    budgets: [{
      id: 'b1', kategori: 'Makan', bulan: '2026-12', jumlah: 1000000,
      rollover_enabled: true, rollover_cap: 200000, version: 3
    }],
    recurring: [{
      id: 'r1', tipe: 'Pengeluaran', kategori: 'Listrik', nominal: 200000,
      keterangan: '', day_of_month: 5, frequency: 'monthly',
      is_subscription: false, anchor_date: '2026-01-05', last_run: '2026-12-05',
      active: true, version: 1, posting_starts_on: '2026-01-05',
      interval_count: 1, ends_on: null, skipped_dates: []
    }],
    settings: [
      { key: 'payrollDay', value: '25' },
      { key: 'currentPeriod', value: '2026-12' },
      { key: 'primaryBankWalletId', value: 'w1' }
    ],
    portfolio_snapshots: [{
      tanggal: '2026-12-01', total_value: 5000000, crypto_value: 1000000,
      cash_value: 3000000, other_value: 1000000
    }],
    wallets: [
      {
        id: 'w1', name: 'BCA', kind: 'bank', currency: 'IDR',
        opening_balance: 1000000, credit_limit: null, billing_day: null,
        due_day: null, sort: 1, version: 1
      },
      {
        id: 'w2', name: 'Cash', kind: 'cash', currency: 'IDR',
        opening_balance: 50000, credit_limit: null, billing_day: null,
        due_day: null, sort: 2, version: 1
      }
    ],
    transfers: [{
      id: 'tr1', tanggal: '2026-12-02', kind: 'transfer', from_wallet: 'w1',
      to_wallet: 'w2', nominal: 100000, fee: 0, keterangan: '',
      legacy_id: null, to_nominal: null, from_currency: 'IDR',
      to_currency: 'IDR', exchange_rate: null
    }],
    financial_goals: [{
      id: 'g1', name: 'Dana Darurat', target_amount: 5000000,
      current_amount: 1000000, target_date: '2027-06-01',
      created_at: '2026-11-01T00:00:00+00:00', version: 1
    }],
    asset_value_history: [{
      id: 'ah1', asset_id: 'a1', asset_name: 'Emas', source: 'manual',
      old_quantity: 1, new_quantity: 2, old_buy_price: 900000,
      new_buy_price: 1000000, old_value: 1100000, new_value: 2400000,
      wallet_id: 'w1', created_at: '2026-12-01T00:00:00+00:00',
      realized_pnl: 0, cost_basis: 0, proceeds: 0
    }],
    financial_goal_history: [{
      id: 'gh1', goal_id: 'g1', goal_name: 'Dana Darurat', source: 'manual',
      old_target_amount: 4000000, new_target_amount: 5000000,
      old_current_amount: 500000, new_current_amount: 1000000,
      created_at: '2026-12-01T00:00:00+00:00'
    }],
    transaction_attachments: [{
      id: 'at1', transaction_id: 'tx-1', storage_path: 'u/tx-1/at1.jpg',
      mime_type: 'image/jpeg', size_bytes: 12345, width: 800, height: 600,
      created_at: '2026-12-01T00:00:00+00:00'
    }]
  };
}

function rpcPayloadFrom(tables) {
  return {
    transactions: tables.transactions,
    categories: tables.categories,
    entities: tables.entities,
    assets: tables.assets,
    budgets: tables.budgets,
    recurring: tables.recurring,
    settings: tables.settings,
    snapshots: tables.portfolio_snapshots,
    wallets: tables.wallets,
    transfers: tables.transfers,
    goals: tables.financial_goals,
    asset_history: tables.asset_value_history,
    goal_history: tables.financial_goal_history,
    receipt_attachments: tables.transaction_attachments
  };
}

function loadCore({ tables, rpcImpl }) {
  const calls = { selects: [], inserts: [], rpc: [] };
  let idSeq = 100;
  class Q {
    constructor(table) {
      this.table = table; this.cols = '*'; this.op = 'select';
      this.rows = null; this.rangeFrom = 0; this.rangeTo = Infinity;
      this.gteFilter = null;
    }
    select(cols) { this.cols = cols || '*'; return this; }
    order() { return this; }
    range(a, b) { this.rangeFrom = a; this.rangeTo = b; return this; }
    limit(n) { this.rangeTo = this.rangeFrom + n - 1; return this; }
    gte(c, v) { this.gteFilter = [c, v]; return this; }
    insert(rows) { this.op = 'insert'; this.rows = rows; return this; }
    then(res, rej) { return this._run().then(res, rej); }
    async _run() {
      const table = tables[this.table] || (tables[this.table] = []);
      if (this.op === 'insert') {
        for (const r of this.rows) {
          table.push({ ...r, id: 'new-' + (idSeq++), opening_balance: 0, version: 1 });
        }
        calls.inserts.push(this.table);
        return { data: null, error: null };
      }
      calls.selects.push(this.table);
      let rows = table.slice();
      if (this.gteFilter) {
        rows = rows.filter((r) => String(r[this.gteFilter[0]]) >= String(this.gteFilter[1]));
      }
      rows = rows.slice(this.rangeFrom, this.rangeTo + 1);
      const data = rows.map((row) => {
        if (this.cols === '*') return { ...row };
        const out = {};
        for (const c of this.cols.split(',').map((x) => x.trim())) out[c] = row[c];
        return out;
      });
      return { data, error: null };
    }
  }
  const sb = {
    from: (table) => new Q(table),
    rpc: async (fn, args) => {
      calls.rpc.push(fn);
      return rpcImpl(fn, args);
    }
  };
  const sandbox = {
    console,
    window: {
      supabase: { createClient: () => sb },
      APP_CONFIG: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'anon' }
    }
  };
  sandbox.window.window = sandbox.window;
  vm.runInNewContext(coreJs, sandbox);
  return { core: sandbox.window.__mkSb, calls };
}

test('kontrak: RPC satu round-trip, hasil identik jalur 14 query lama', async () => {
  const tables = seedTables();
  const viaRpc = loadCore({
    tables: seedTables(),
    rpcImpl: async () => ({ data: plain(rpcPayloadFrom(tables)), error: null })
  });
  const rpcData = await viaRpc.core.handlers.getInitialData();
  assert.deepEqual(viaRpc.calls.rpc, ['get_initial_data']);
  assert.deepEqual(viaRpc.calls.selects, [], 'jalur RPC tidak boleh query tabel');

  const viaLegacy = loadCore({
    tables: seedTables(),
    rpcImpl: async () => ({
      data: null,
      error: { message: 'Could not find the function public.get_initial_data in the schema cache', code: 'PGRST202' }
    })
  });
  const legacyData = await viaLegacy.core.handlers.getInitialData();
  assert.ok(viaLegacy.calls.selects.length >= 14, 'fallback memakai query lama');
  assert.deepEqual(plain(rpcData), plain(legacyData));
  assert.equal(rpcData.transactions[0].legacyId, 'leg-1');
  assert.equal(rpcData.payrollDay, 25);
  assert.equal(rpcData.receiptAttachments[0].storagePath, 'u/tx-1/at1.jpg');
  assert.equal(rpcData.snapshots[0].total, 5000000);
});

test('fallback: RPC bentuk rusak / throw -> jalur lama, bukan pecah', async () => {
  for (const rpcImpl of [
    async () => ({ data: { transactions: [] }, error: null }),
    async () => ({ data: null, error: null }),
    async () => { throw new Error('network down'); }
  ]) {
    const { core, calls } = loadCore({ tables: seedTables(), rpcImpl });
    const data = await core.handlers.getInitialData();
    assert.equal(data.transactions.length, 1);
    assert.equal(data.wallets.length, 2);
    assert.ok(calls.selects.length >= 14);
  }
});

test('dompet kosong lewat RPC tetap membuat dompet bawaan', async () => {
  const tables = seedTables();
  tables.wallets = [];
  const { core, calls } = loadCore({
    tables,
    rpcImpl: async () => ({ data: plain(rpcPayloadFrom(tables)), error: null })
  });
  const data = await core.handlers.getInitialData();
  assert.deepEqual(calls.inserts, ['wallets']);
  assert.deepEqual(plain(data.wallets.map((w) => w.name)), ['BCA (m-banking)', 'Cash']);
});

test('guard migrasi: invoker, grant, indeks, 26 policy terbungkus', () => {
  assert.match(migrationSql, /create or replace function public\.get_initial_data\(\)/);
  assert.match(migrationSql, /security invoker/);
  assert.doesNotMatch(migrationSql, /security definer/i);
  assert.match(migrationSql, /set search_path = ''/);
  assert.match(migrationSql,
    /revoke all on function public\.get_initial_data\(\) from public, anon;/);
  assert.match(migrationSql,
    /grant execute on function public\.get_initial_data\(\) to authenticated;/);
  assert.match(migrationSql,
    /create index if not exists recurring_user_idx\s+on public\.recurring \(user_id\);/);
  assert.match(migrationSql,
    /create index if not exists assets_user_idx\s+on public\.assets \(user_id\);/);
  for (const key of ['transactions', 'categories', 'entities', 'assets', 'budgets',
    'recurring', 'settings', 'snapshots', 'wallets', 'transfers', 'goals',
    'asset_history', 'goal_history', 'receipt_attachments']) {
    assert.ok(migrationSql.includes(`'${key}'`), `kunci RPC ${key} hilang`);
  }
  const policySection = migrationSql.slice(migrationSql.indexOf('alter policy'));
  const alterCount = (policySection.match(/alter policy/g) || []).length;
  assert.equal(alterCount, 26, '23 policy public + 3 storage.objects');
  const bare = policySection
    .replaceAll('(select auth.uid())', '')
    .match(/auth\.uid\(\)/g);
  assert.equal(bare, null, 'tidak boleh ada auth.uid() telanjang di bagian policy');
  // Timestamp migrasi sesudah yang terakhir di origin/main & unik.
  const files = fs.readdirSync('supabase/migrations')
    .filter((f) => f.startsWith('20261210040000'));
  assert.deepEqual(files, ['20261210040000_initial_data_rpc.sql']);
});
