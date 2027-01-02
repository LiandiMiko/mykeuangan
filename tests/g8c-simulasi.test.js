const test = require('node:test');
const assert = require('node:assert/strict');
const {simulateBudgetSpend: simulate, getPeriodRange} = require('../web/finance-analysis-core.js');
const cycle = Object.freeze(getPeriodRange('2027-01',25));

test('Simulasi mengikuti tanggal gajian dan membulatkan batas ke bawah', () => {
  assert.deepEqual(simulate(500000,'25.000',cycle,'2027-01-02'),{days:23,after:475000,daily:20652});
  assert.deepEqual(simulate(100,'',cycle,'2027-01-24'),{days:1,after:100,daily:100});
  assert.equal(simulate(100,'',cycle,'2027-01-25'), null);
  assert.equal(simulate(31000,'0',cycle,'2026-12-15').days,31);
  assert.equal(simulate(29000,'0',getPeriodRange('2028-02',1),'2028-02-01').daily,1000);
});
test('Simulasi kategori tidak memberi jatah negatif saat melampaui anggaran', () => {
  assert.deepEqual(simulate(500,'500',cycle,'2027-01-24'),{days:1,after:0,daily:0});
  assert.deepEqual(simulate(-200,'800',cycle,'2027-01-24'),{days:1,after:-1000,daily:0});
});
test('Tolak angka dan tanggal ambigu', () => {
  for(const input of ['-1','1,99','1.2','1e3','3+4','9007199254740992']) assert.equal(simulate(500,input,cycle,'2027-01-01'),null);
  assert.equal(simulate(100,'0',cycle,'2026-12-32'),null);
  assert.equal(simulate(100,'0',cycle,'2027-01-01x'),null);
});
