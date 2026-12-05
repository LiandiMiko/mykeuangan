const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

function harness(writeError = null) {
  const calls = [];
  const query = {
    select(columns) { calls.push({ select: columns }); return this; },
    order() { return this; },
    limit() { return this; },
    eq() { return this; },
    maybeSingle() { return Promise.resolve({ data: { id: 'w', sort: 1 }, error: this.updating ? writeError : null }); },
    async insert(payload) { calls.push({ insert: { ...payload } }); return { error: writeError }; },
    update(payload) { calls.push({ update: { ...payload } }); this.updating = true; return this; }
  };
  const core = {
    handlers: {},
    sb: { from() { return query; } },
    fail(e) { if (e) throw Error(e.message); },
    resolveExpectedVersion: async () => ({ expected: 1 }),
    fetchWalletsOnly: async () => [{ id: 'w' }]
  };
  runInNewContext(readFileSync(require.resolve('../web/supabase-portfolio.js'), 'utf8'), { window: { __mkSb: core } });
  return { api: core.handlers, calls };
}
const columnMissing = { message: "Could not find the 'due_day' column of 'wallets' in the schema cache" };

test('FIN-06: credit add on incomplete schema fails without trying a reduced insert', async () => {
  const { api, calls } = harness(columnMissing);
  await assert.rejects(api.api_addWallet({ name: 'Uji', kind: 'paylater', openingBalance: 0, creditLimit: 100, dueDay: 15 }), /tidak disimpan.*Step 49/);
  const writes = calls.filter(x => x.insert);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].insert.credit_limit, 100);
  assert.equal(writes[0].insert.billing_day, null);
  assert.equal(writes[0].insert.due_day, 15);
});

test('FIN-06: name plus credit metadata never retries with a name-only update', async () => {
  const { api, calls } = harness(columnMissing);
  await assert.rejects(api.api_updateWallet('w', { name: 'Uji baru', dueDay: 21 }, 1), /tidak disimpan.*Step 49/);
  assert.deepEqual(calls.filter(x => x.update), [{ update: { name: 'Uji baru', due_day: 21 } }]);
});
test('FIN-06: ordinary wallet create on old schema does not send empty metadata', async () => {
  const { api, calls } = harness();
  await api.api_addWallet({ name: 'Tunai', kind: 'cash', openingBalance: 0, dueDay: null });
  assert.deepEqual(calls.find(x => x.insert), { insert: { name: 'Tunai', kind: 'cash', opening_balance: 0, sort: 2 } });
});
test('FIN-06: kind-only update checks credit schema without clearing existing credit details', async () => {
  const { api, calls } = harness();
  await api.api_updateWallet('w', { kind: 'credit_card' }, 1);
  assert.deepEqual(calls, [{ update: { kind: 'credit_card' } }, { select: 'id,credit_limit,billing_day,due_day' }]);
});
