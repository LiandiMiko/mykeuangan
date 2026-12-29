const test = require('node:test');
const assert = require('node:assert/strict');
const { reviewCashFlow } = require('../web/finance-analysis-core.js');
const row = (nominal, kategori, tanggal = '2026-11-25', tipe = 'Pengeluaran') =>
  ({ tanggal, nominal, kategori, tipe });
test('Evaluasi lokal menghormati gajian, valuta, target, dan transaksi non-arus', () => {
  const db = { currentPeriod: '2026-12', payrollDay: 25, transactions: [
    row(1000, 'Gaji', '2026-12-24', 'Pemasukan'), row(900, 'Makan'), row(500, 'makan', '2026-11-24'),
    row(8000, 'Utang'), row(2000, 'Penyesuaian Saldo'), row(999, 'Lain', '2026-12-25'),
    { ...row(3000, 'Kurs'), currency: 'USD' }
  ], goals: [{ name: 'A', targetAmount: 500, currentAmount: 120 }] };
  const r = reviewCashFlow(db);
  assert.deepEqual([r.score, r.previous, r.rise.delta, r.saving, r.months], [50, 500, 400, 90, 2]);
  assert.equal(reviewCashFlow(db, 0).months, 4);
  assert.equal(reviewCashFlow({ ...db, transactions: [] }).score, null);
});
for (const n of [10000, 50000]) test('Evaluasi ' + n + ' transaksi sintetis', () => {
  const transactions = Array.from({length:n}, (_,i) => row(100, 'K' + (i%10)));
  const start = performance.now(), heap = process.memoryUsage().heapUsed;
  const r = reviewCashFlow({currentPeriod:'2026-11',transactions});
  console.log(n, (performance.now()-start).toFixed(1), 'ms, delta heap', process.memoryUsage().heapUsed-heap);
  assert.equal(r.expense, n*100);
  assert.equal(r.largest.value,n*10);
});

test('Simulasi memakai ulang agregat tanpa membaca ulang transaksi dan memakai target terbaru', () => {
  const { reviewTotals } = require('../web/finance-analysis-core.js');
  const totals = reviewTotals({ currentPeriod:'2026-11', transactions: [
    row(1000, 'Gaji', '2026-11-01', 'Pemasukan'), row(900, 'Makan')
  ] });
  const db = { get transactions() { throw new Error('rescan'); },
    goals:[{ id:1, name:'Dana', targetAmount:560, currentAmount:0 }] };
  assert.equal(reviewCashFlow(db, 20, totals).months, 2);
  assert.equal(reviewCashFlow(db, 10, totals).months, 3);
  db.goals[0].currentAmount = 500;
  assert.equal(reviewCashFlow(db, 0, totals).months, 1);
});
