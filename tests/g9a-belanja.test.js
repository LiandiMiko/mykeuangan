const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const FP = require('../web/finance-pro.js');
const read = (p) => fs.readFileSync(p, 'utf8');
function loadAdmin(server) {
  const writes = [];
  const values = server;
  const tokens = {};
  const fakeSb = {
    from(table) {

      assert.equal(table, 'settings');
      const filters = {};
      let write;
      const q = {
        select() { return q; },
        eq(k,v) { filters[k]=v; return q; },
        is(k,v) { return q.eq(k,v); },
        insert(row) { Object.assign(filters,row); write=row; return q; },
        update(row) { write=row; return q; },
        async maybeSingle() {
          assert.equal(filters.user_id,'owner');
          const key=filters.key;
          const token=tokens[key] || null;
          if (!write) return { data: values[key] === undefined ? null : {value:values[key],write_token:token} };
          if (write.key ? values[key] !== undefined : filters.write_token !== token) return { data:null };
          writes.push([key,write.value]);
          values[key]=write.value;
          assert.ok(write.write_token); assert.notEqual(write.write_token,token); tokens[key]=write.write_token;
          return {data:{key}};
        }
      };
      return q;
    }
  };
  const sandbox = {
    __mkAuthUserId: "owner",
    console, crypto: require('node:crypto'), FinancePro: FP,
    __mkSb: {
      sb: fakeSb, handlers: {}, fail: (e) => { if (e) throw e; }, fetchAll: async () => [],
      setSetting: async (key, value) => { writes.push([key, value]); server[key] = value; }
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/supabase-admin.js'), sandbox);
  return { handlers: sandbox.__mkSb.handlers, writes, sandbox };
}
const plan = {name:'Makan',people:2,meals:Array(7).fill(''),items:[
  {label:'Teh',qty:2,price:5000,done:true},{label:'Nasi',qty:3,price:2000,done:false}
]};
const planId = FP.shoppingId(plan.name);
test('Jumlah terpilih, kelebihan anggaran dan sisa per orang',()=>{
  assert.deepEqual(FP.shoppingTotals(plan,14000),{total:16000,checked:10000,after:-2000,daily:1000});
  assert.equal(FP.shoppingTotals(plan,-100).daily,0);
});
test('Daftar rusak atau harga pecahan ditolak',()=>{
  for (const price of [-1,0,0.1,Infinity,NaN,'3',1e10]) {
    assert.ok(FP.normalizeShoppingPatch({planId,plan:{...plan,items:[{...plan.items[0],price}]}}).errors.length);
  }
  assert.ok(FP.normalizeShoppingPatch({planId:'__proto__',plan}).errors.length);
  assert.ok(FP.normalizeShoppingPatch({planId,plan:null}).errors.length);
  assert.ok(FP.normalizeShoppingPatch({planId,plan:{...plan,people:0}}).errors.length);
});
test('Dua pembaruan bersamaan tidak saling menimpa dan percobaan ulang aman',async()=>{
  const {handlers}=loadAdmin({});
  const save=patch=>handlers.api_saveShoppingPlans(patch);
  await save({planId,plan});
  await save({planId,plan});
  const baseHash=FP.shoppingHash(plan);
  const results=await Promise.allSettled([3,4].map(people=>save({planId,baseHash,plan:{...plan,people}})));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.code,'MK_SETTING_CONFLICT');
  await assert.rejects(save({planId,baseHash,plan:null}),e=>e.code==='MK_SHOPPING_CONFLICT');
});
test('Pertahankan pengaturan versi baru saat mencoba menyimpan daftar',async()=>{
  const {handlers}=loadAdmin({shoppingPlans:JSON.stringify({[planId]:{...plan,newField:1}})});
  await assert.rejects(handlers.api_saveShoppingPlans({planId,plan}));
});
test('Restore tidak menimpa rencana lama atau mengimpor baris rusak',()=>{
  const restore = require('../web/finance-analysis-restore.js');
  const input = {[planId]:plan, other:{people:2}};
  const initial = restore.filterNewBackupShoppingPlans(input,{});
  assert.equal(initial.added.length,1);
  assert.equal(initial.skipped,1);
  const first = restore.planShoppingPlanPatches(initial.added,{});
  assert.deepEqual(first.map[planId],plan);
  assert.equal(restore.planShoppingPlanPatches(initial.added,first.map).patches.length,0);
  assert.equal(restore.filterNewBackupShoppingPlans(input,first.map).added.length,0);
});
