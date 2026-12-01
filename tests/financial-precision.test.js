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

test('FIN-007: withdrawal dialog preserves fractional balance and 12-place unit quantity', async () => {
  const vm = require('node:vm');
  const fs = require('node:fs');
  const elements = {
    'wd-amount': {value: '100.13'},
    'wd-qty': {value: '0.000000010001'},
    'wd-wallet': {value: 'wallet-a'}
  };
  let submitted, dialog;
  const sandbox = {
    DB: {assets:[{id:'asset-a',name:'Asset',type:'Crypto',symbol:'BTC',value:100.13,quantity:0.000000010001}]},
    document: {getElementById: id => elements[id] || null},
    Swal: {fire: async options => {
      if (options.preConfirm) {
        dialog = options.html;
        return {isConfirmed:true,value:options.preConfirm()};
      }
      return {};
    },showValidationMessage: m => { throw new Error(m); }},
    escapeHtmlJS: String, formatRupiah: String, getSwalClass: () => '',
    walletOptions: () => '', t: k => k, localToday: () => '2026-12-01',
    callServer: async (...args) => { submitted = JSON.parse(JSON.stringify(args)); return {}; },
    refreshFromServer: async () => {}, showActionError: e => { throw e; }
  };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync('web/ui-asset-ops.js','utf8'),sandbox);
  await sandbox.withdrawAsset('asset-a');
  assert.match(dialog,/id="wd-amount" type="number" inputmode="decimal" min="0.01" step="0.01" value="100.13"/);
  assert.match(dialog,/step="0.000000000001"/);
  assert.equal(submitted[0],'api_withdrawAsset');
  assert.equal(submitted[2].amount,100.13);
  assert.equal(submitted[2].quantity,0.000000010001);
});
