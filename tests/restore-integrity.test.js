const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../web/finance-analysis-core.js');
const backup = require('../web/finance-analysis-backup.js');
test('FIN-010: debt principal and receivable payments preserve existing net-worth convention',()=>{
 const tx = [
 ['Pemasukan','uTaNgPerson - A',100],['Pengeluaran','UtangPerson - A',40],
 ['Pengeluaran','Piutang - B',80],['Pemasukan','PIUTANG - B',30],
 ['Pengeluaran','Bunga',5]
 ].map(([tipe,kategori,nominal])=>({tipe,kategori,nominal,tanggal:'2026-12-01',walletId:'w'}));
 const f=core.aggregateWalletAndPeriodFlows(tx,[{id:'w',openingBalance:500}],[],'2026-12',1);
 assert.equal(f.walletsTotal,405); assert.equal(f.utangTotal,60); assert.equal(f.piutangTotal,50);
 assert.equal(f.expenseTotal,5); assert.equal(f.incomeTotal,0);
 assert.equal(f.walletsTotal+f.piutangTotal-f.utangTotal,395);
});
test('FIN-012: preserve recurring marker, false string and fractional fingerprint',()=>{
 const plan=backup.prepareBackupRestorePayload({
  transactions:[{tanggal:'2026-12-01',tipe:'Pengeluaran',kategori:'A',nominal:1.21},{tanggal:'2026-12-01',tipe:'Pengeluaran',kategori:'A',nominal:1.22}],
  recurring:[{tipe:'Pengeluaran',kategori:'A',nominal:1.25,dayOfMonth:1,lastRun:'2026-12-01',active:'false'}]
 },{});
 assert.equal(plan.newTransactions.length,2);
 assert.equal(plan.newRecurring[0].lastRun,'2026-12-01');
 assert.equal(plan.newRecurring[0].active,false);
});
test('FIN-012: reject unsupported negative opening balance rather than silently zero it',()=>{
 const p=backup.prepareBackupRestorePayload({wallets:[{name:'Legacy',openingBalance:-1}]},{});
 assert.equal(p.valid,false); assert.match(p.error,/saldo awal negatif/i);
});
test('FIN-012: stable source identity survives subsequent export and import',()=>{
 const t={id:'current-id',legacyId:'original-id',tanggal:'2026-12-01',tipe:'Pengeluaran',kategori:'A',nominal:1};
 const p=backup.prepareBackupRestorePayload({transactions:[t]},{transactions:[{...t,id:'new-id'}]});
 assert.equal(p.newTransactions.length,0);
});
