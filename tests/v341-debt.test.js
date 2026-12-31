const { test } = require('node:test');
const assert = require('node:assert/strict');
const core = require('../web/finance-analysis-core.js');
const vm = require('node:vm');
const fs = require('node:fs');
for (const [group, archive] of [['UtangApp','Utang#A'], ['UtangPerson','Utang#U'], ['Piutang','Piutang#P']]) {
  test(group + ' arsip dan pemulihan menjaga kas, arus dan saldo dompet', () => {
    const tx = ['Pemasukan','Pengeluaran'].map((tipe,i) => ({
      tipe, tanggal:'2026-12-20', nominal: i ? 20000 : 50000, walletId:'a', currency:'IDR'
    }));
    const run = kategori => core.aggregateWalletAndPeriodFlows(tx.map(t => ({ ...t, kategori })),
      [{ id:'a', currency:'IDR', openingBalance:100000 }], [], '2026-12',1);
    const orig = run(group+' - Tes');
    const after = run(archive+': Tes');
    assert.notEqual(orig.utangTotal + orig.piutangTotal, 0);
    assert.equal(after.utangTotal,0);
    assert.equal(after.piutangTotal,0);
    assert.equal(after.expenseTotal,0);
    assert.equal(after.incomeTotal,0);
    assert.deepEqual(after.walletBalances,orig.walletBalances);
    assert.equal(after.walletsTotal,orig.walletsTotal);
    assert.deepEqual(run(group+' - Tes'),orig);
  });
}
test('Arsip perlu konfirmasi pemilik, duplikat ditandai tanpa hapus', async () => {
  const transactions = [1,2].map(id => ({id,version:2,tipe:'Pemasukan',tanggal:'2026-12-12',kategori:'UtangApp - Tes', nominal:100}));
  const calls = [];
  const ctx = { __mkAuthUserId:'a', DB:{transactions}, t:k=>k, getSwalClass:()=>'', formatRupiah:String, escapeHtmlJS:String,
    Swal:{fire: async o => { ctx.prompt=o; return { isConfirmed:false }; }},
    callServer:async (...args)=>calls.push(args), refreshFromServer:async()=>{} };
  vm.runInNewContext(fs.readFileSync('web/ui-debts.js','utf8'),ctx);
  const run = () => ctx.manageDebtEntity('delete','UtangApp','Tes');
  await run();
  assert.match(ctx.prompt.html,/possible_duplicate/);
  assert.equal(calls.length,0);
  ctx.Swal.fire=async()=>{ctx.__mkAuthUserId='b';return {isConfirmed:true};};
  await run();
  assert.equal(calls.length,0);
  ctx.hideNominal=true;
  await run();
  assert.equal(calls.length,0);
  ctx.hideNominal=false;
  await run();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)),[['api_archiveDebt','b','UtangApp','Tes',false,{'1':2,'2':2}]]);
});

test('Perbedaan kapitalisasi dan perpindahan akun menghentikan perubahan', async () => {
  const ctx = { __mkAuthUserId:'a', DB:{transactions:[{kategori:'UtangApp - Tes'},{kategori:'utangapp - Tes'}]},
    t:k=>k, getSwalClass:()=>'', Swal:{fire:async o=>{ctx.prompt=o;return {};}} };
  vm.runInNewContext(fs.readFileSync('web/ui-debts.js','utf8'),ctx);
  await ctx.manageDebtEntity('delete','UtangApp','Tes');
  assert.equal(ctx.prompt.text,'utang.reconcile');
  const calls = [];
  ctx.callServer = async (...args) => { calls.push(args); return {}; };
  ctx.refreshFromServer = async () => { calls.push(['refresh']); };
  ctx.Swal.fire=async()=>{ctx.__mkAuthUserId='b';return {value:'Contoh'};};
  await ctx.manageDebtEntity('edit','UtangApp','Tes');
  // Q-24 (G7): akun berpindah selama dialog = tidak ada tulisan ke server.
  assert.deepEqual(calls, []);
  assert.equal(ctx.prompt.text,'utang.reconcile', 'prompt rekonsiliasi tidak tertimpa');
});

test('Adapter arsip meneruskan versi dan menolak hasil setelah pindah akun', async () => {
  const candidate = (core, session) => {
    session.__mkSb = { ...core, handlers:{} };
    vm.runInNewContext(fs.readFileSync('web/supabase-records.js','utf8'),{ window:session });
    return session.__mkSb.handlers;
  };
  const session = {__mkAuthUserId:'owner'};
  let calls = 0;
  const handler = candidate({
    sb:{rpc:async (fn,params) => {
      assert.equal(fn,'archive_debt_v1');
      assert.deepEqual(structuredClone(params),{p_group:'Piutang',p_owner:'owner',p_name:'Tes',p_restore:false,p_expected:{x:3}});
      if (++calls === 2) session.__mkAuthUserId = 'other';
      return {data:[{id:'x',version:4}]};
    }},
    fail:e=>assert.ifError(e), fetchEntitiesOnly:async()=>({entities:{}}), trxFromRow:t=>t
  },session);
  const run=()=>handler.api_archiveDebt('owner','Piutang','Tes',false,{x:3});
  assert.deepEqual(structuredClone(await run()),{entities:{},addedTransactions:[{id:'x',version:4}]});
  await assert.rejects(run(),/Account changed/);
});
