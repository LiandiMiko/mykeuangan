const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const fs = require('node:fs');
const { getDueRecurringBills } = require('../web/finance-analysis.js');

const shape = (overrides) => ({ id: 'rule-a', active: true, tipe: 'Pengeluaran', kategori: 'Internet',
  nominal: 25.25, dayOfMonth: 1, ...overrides });
const due = (rule, today, period) => getDueRecurringBills([shape(rule)], [], today, period, 1)
  .dueBills.map(b => [b.dueDate, b.nominal]);

test('FIN-02: weekly dates keep phase, do not cross cutover, and preserve decimals', () => {
  assert.deepEqual(due({ frequency: 'weekly', anchorDate: '2026-11-30', postingStartsOn: '2026-12-10' },
    '2026-12-31', '2026-12'), [['2026-12-14', 25.25], ['2026-12-21', 25.25], ['2026-12-28', 25.25]]);
  assert.deepEqual(due({ frequency: 'biweekly', anchorDate: '2026-11-30' }, '2026-12-31', '2026-12'),
    [['2026-12-14', 25.25], ['2026-12-28', 25.25]]);
  assert.deepEqual(due({ frequency: 'weekly' }, '2026-12-31', '2026-12'), []);
  assert.deepEqual(due({ frequency: 'weekly', anchorDate: '2026-02-30' }, '2026-12-31', '2026-12'), []);
});

test('FIN-02: yearly Feb 29 clips to Feb 28 but never creates a different month', () => {
  assert.deepEqual(due({ frequency: 'yearly', anchorDate: '2024-02-29' }, '2026-02-28', '2026-02'),
    [['2026-02-28', 25.25]]);
  assert.deepEqual(due({ frequency: 'yearly', anchorDate: '2024-02-29' }, '2026-03-31', '2026-03'), []);
  assert.deepEqual(due({ frequency: 'yearly', anchorDate: '2028-02-29' }, '2026-02-28', '2026-02'), []);
  assert.deepEqual(due({ frequency: 'monthly', dayOfMonth: 31 }, '2026-02-28', '2026-02'),
    [['2026-02-28', 25.25]]);
});

test('FIN-02: batch puts all frequencies through one API and reports partial confirmation honestly', async () => {
  const calls = [], notices = [], refreshed = [];
  const bills = [
    shape({ id: 'weekly', frequency: 'weekly', dueDate: '2026-11-21' }),
    shape({ id: 'weekly', frequency: 'weekly', dueDate: '2026-11-28' }),
    shape({ id: 'yearly', frequency: 'yearly', dueDate: '2026-11-22' }),
    shape({ id: 'monthly', frequency: 'monthly', dueDate: '2026-11-22' })
  ];
  const scope = {
    DB: { recurring: [], transactions: [], wallets: [{ id: 'w' }] },
    isDataReady: true,
    FinanceAnalysis: { getDueRecurringBills: () => ({ count: 4, totalDueAmount: 101, dueBills: bills }) },
    callServer: async (...a) => {
      calls.push(a);
      if (a[1] === 'weekly') throw Error('timeout');
      return { created: true, transaction: { id: a[1] }, recurringRefreshPending: a[1] === 'yearly' };
    },
    refreshFromServer: async (p) => refreshed.push(p),
    Swal: { fire: async (p) => { notices.push(p); return { isConfirmed: true }; } },
    t: (s) => s, formatRupiah: String, escapeHtmlJS: String, getSwalClass: () => '', window: null
  };
  scope.window = scope;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../web/ui-feat-recurring.js'),'utf8'), scope);
  await scope.batchRecordRecurring();
  assert.deepEqual(calls.map(a => a.slice(0, 3)), [
    ['api_postRecurringOccurrence', 'weekly', '2026-11-21'],
    ['api_postRecurringOccurrence', 'yearly', '2026-11-22'],
    ['api_postRecurringOccurrence', 'monthly', '2026-11-22']
  ]);
  assert.equal(refreshed[0].addedTransactions.length, 2);
  assert.match(notices.at(-1).text, /2 dicatat, 1 dilewati, 1 belum dapat dikonfirmasi/);
});
