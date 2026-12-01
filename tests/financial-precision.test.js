const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../web/finance-analysis-core.js');

test('FIN-005: wallet balance matches SQL fixture including case-insensitive debt and transfer fee', () => {
  const wallets = [{ id: 'a', openingBalance: 100 }, { id: 'c', openingBalance: 100 }];
  const transactions = [
    ['Pemasukan','Salary',20.15], ['Pemasukan','uTaNg - test',50], ['Pengeluaran','UTANG - test',5.25],
    ['Pengeluaran','PIUTANG - test',10.10], ['Pemasukan','piutang - test',3.05], ['Pengeluaran','Food',2.35]
  ].map(([tipe,kategori,nominal]) => ({tipe,kategori,nominal,walletId:'a',tanggal:'2026-12-01'}));
  const transfers = [{fromWallet:'a',toWallet:'c',nominal:10.25,fee:0.15}];
  const direct = core.computeWalletBalances(wallets,transactions,transfers);
  assert.equal(direct.a.toFixed(2),'95.10');
  assert.equal(direct.c.toFixed(2),'110.25');
  const summary = core.aggregateWalletAndPeriodFlows(transactions,wallets,transfers,'2026-12',1);
  assert.deepEqual(summary.walletBalances,direct);
  assert.equal(core.walletCashDelta({tipe:'Pemasukan',kategori:'UTANG - test',nominal:50}),0);
  assert.equal(core.isDebtCategory('piutang - test'),true);
});
