const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const json = (v) => JSON.parse(JSON.stringify(v));
const operationId = '70000000-0000-4000-8000-000000000101';
const payload = {
  splitGroupId: operationId, tanggal: '2026-12-05', tipe: 'Pengeluaran', totalNominal: '0.30',
  rows: [{ kategori: 'Makanan', nominal: '0.10', keterangan: '' }, { kategori: 'Transport', nominal: '0.20', keterangan: '' }]
};

test('split write dispatches one RPC with exact cents and does not retry through the single-row path', async () => {
  const calls = [];
  const window = { __mkSb: {
    handlers: {}, trxFromRow: (r) => r,
    sb: {
      from: () => assert.fail('must not dispatch any individual inserts'),
      rpc: async (...args) => {
        calls.push(json(args));
        if (calls.length === 1) return { error: { message: 'lost response' } };
        return { data: { transactions: [{ id: 'committed', split_group_id: operationId }] } };
      }
    },
    fail: (err) => { if (err) throw new Error(err.message); }
  } };
  vm.runInNewContext(read('web/supabase-records.js'), { window });
  const split = window.__mkSb.handlers.api_addSplitTransaction;
  await assert.rejects(split(payload), /lost response/);
  const response = await split(payload);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(calls[0][0], 'add_split_transaction');
  assert.equal(calls[0][1].p_operation_id, operationId);
  assert.equal(calls[0][1].p_total, '0.30');
  assert.equal(response.addedTransactions[0].split_group_id, operationId);
});

test('demo split writes are atomic and replay-safe without external calls', async () => {
  const window = { __mkDemoMode: true };
  vm.runInNewContext(read('web/supabase-api.js'), { window });
  const initial = await window.callServer('getInitialData');
  await assert.rejects(window.callServer('api_addSplitTransaction', { ...payload, totalNominal: '0.31' }), /tidak valid/);
  assert.equal((await window.callServer('getInitialData')).transactions.length, initial.transactions.length);
  const results = await window.callServer('api_addSplitTransaction', payload);
  const replay = await window.callServer('api_addSplitTransaction', payload);
  assert.deepEqual(json(results), json(replay));
  assert.equal((await window.callServer('getInitialData')).transactions.length, initial.transactions.length + 2);
});

test('offline split is one queue item with a stable key, loaded groups keep their IDs, and flush merges only committed rows', () => {
  const offline = read('web/ui-feat-offline.js');
  const hooks = read('web/ui-feat-hooks.js');
  assert.match(offline, /localId = 'offline-split-' \+ key;/);
  assert.match(offline, /saveOfflineQueueItem\(\{ localId, op, targetId: localId, payload/);
  assert.match(offline, /addedTransactions\.push\(\.\.\.res\.addedTransactions\)/);
  assert.match(read('web/supabase-core.js'), /includeTransactions \? fetchAllOptionalCols\('transactions', '[^']+split_group_id/);
  assert.match(hooks, /splitCategoryDraft = \{ fingerprint, splitGroupId: root\.crypto\.randomUUID\(\) \}/);
  assert.match(hooks, /outcome = await callServer\('api_addSplitTransaction', payload\)/);
  assert.match(hooks, /Transaksi tersimpan, tetapi tampilan gagal diperbarui/);
});

test('online split journals before dispatch and survives a lost response plus reload without generating a new server operation', async () => {
  const items = new Map();
  const localStorage = {
    get length() { return items.size; },
    key: (i) => [...items.keys()][i] ?? null,
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => items.set(k, String(v)),
    removeItem: (k) => items.delete(k)
  };
  const sent = [];
  const persisted = new Map();
  const newPage = (handler) => {
    const s = {
      localStorage, sessionStorage: {},
      __mkAuthUserId: 'split-fixture-user', navigator: { onLine: true }, crypto: require('node:crypto').webcrypto,
      __mkFeat: {}, callServer: handler, document: { getElementById: () => null, addEventListener() {} },
      addEventListener() {}, refreshFromServer: async () => {}, setTimeout, clearTimeout, console
    };
    s.window = s;
    vm.runInNewContext(read('web/ui-feat-offline.js'), s);
    s.__mkFeat.waitAndWrapCallServer();
    return s;
  };
  const persistAndRead = async (fn, row) => {
    assert.equal(fn, 'api_addSplitTransaction');
    // Verify a durable queue item exists before the first request.
    assert.ok([...items.values()].some((v) => v.includes(row.splitGroupId)));
    sent.push(row.splitGroupId);
    if (!persisted.has(row.splitGroupId)) persisted.set(row.splitGroupId, { addedTransactions: [{ id: 'first' }, { id: 'second' }] });
    return persisted.get(row.splitGroupId);
  };
  const firstPage = newPage(async (...args) => {
    await persistAndRead(...args);
    throw new Error('Failed to fetch');
  });
  assert.equal((await firstPage.callServer('api_addSplitTransaction', payload))._offlineQueued, true);
  const reloadedPage = newPage(persistAndRead);
  const retried = await reloadedPage.callServer('api_addSplitTransaction', { ...payload, splitGroupId: '70000000-0000-4000-8000-000000000102' });
  assert.deepEqual(sent, [operationId, operationId]);
  assert.equal(persisted.size, 1);
  assert.deepEqual(json(retried.addedTransactions), [{ id: 'first' }, { id: 'second' }]);
  assert.equal((await reloadedPage.__mkFeat.getOwnedOfflineQueueItems()).length, 0);
});
