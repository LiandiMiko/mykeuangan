const test=require('node:test');const assert=require('node:assert/strict');
const FA=require('../web/finance-analysis.js');
const tx=(kategori,tipe,nominal,tanggal='2026-12-10')=>({kategori,tipe,nominal,tanggal,currency:'IDR'});
test('U28/U36 penyesuaian+utang bukan arus, varian spasi/kapital sama',()=>{
 assert.equal(FA.isNonFlowCategory(' Penyesuaian Saldo '),true);
 assert.equal(FA.isNonFlowCategory('utang spinjam'),true);
 const f=FA.aggregateWalletAndPeriodFlows([tx('Gaji','Pemasukan',1000),tx('Penyesuaian Saldo','Pemasukan',500),tx('Makanan','Pengeluaran',200),tx('Penyesuaian Saldo','Pengeluaran',50),tx(' Utang Spinjam','Pemasukan',300)],[],[],'2026-12',1);
 assert.equal(f.incomeTotal,1000);assert.equal(f.expenseTotal,200);assert.equal(f.utangTotal,300);
});
test('U28 budget realisasi abaikan penyesuaian',()=>{
 const s=FA.summarizePeriod([{kategori:'Makanan',bulan:'2026-12',jumlah:1000}],[tx('Makanan','Pengeluaran',200),tx('Penyesuaian Saldo','Pengeluaran',900)],'2026-12',1);
 assert.equal(s.actualTotal,200);
});
test('U37 seri bulanan abaikan penyesuaian',()=>{
 const s=FA.monthlyCashflowSeries([tx('Gaji','Pemasukan',1000),tx('Penyesuaian Saldo','Pemasukan',500)],'2026-12',1,1);
 assert.equal(s[0].incomeTotal,1000);
});
