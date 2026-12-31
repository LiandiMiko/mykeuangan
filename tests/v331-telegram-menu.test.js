const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const { inflateSync } = require('node:zlib');
const read = name => fs.readFileSync('supabase/functions/telegram-bot/' + name + '.ts','utf8');
function load(name, deps = {}) {
  const code = stripTypeScriptTypes(read(name)).replace(/^import [^;]+;/gm,'').replace(/^export /gm,'');
  const sandbox = { ...deps, Blob, Response, CompressionStream, TextEncoder, Uint8Array };
  vm.runInNewContext(code,sandbox);
  if (name === 'menu') sandbox.button = vm.runInNewContext('button',sandbox);
  return sandbox;
}
const menu = load('menu');
const date = '2026-12-29';
test('home has 8 bilingual shortcuts, private by default, all static screens fit Telegram', () => {
  for (const en of [true,false]) {
    const home = menu.panel('home',en,date);
    assert.equal(home.rows.flat().length,8);
    assert.doesNotMatch(home.text,/Rp|IDR/);
    for (const key of ['home','add','plan','wallet','history','ai','help','more','lang','cal:2026-12','cash','debt','photo','income']) {
      const view = menu.panel(key,en,date);
      for (const btn of view.rows.flat()) {
        if (btn.callback_data) {
          assert.match(btn.callback_data,/^mk:/);
          assert.ok(Buffer.byteLength(btn.callback_data)<=64);
        } else assert.match(btn.url || btn.web_app.url,/^https:\/\/liandimiko\.github\.io\/mykeuangan\//);
      }
    }
  }
});
test('calendar handles Monday start, leap day, year rollover and invalid month', () => {
  const keys = menu.calendar('2024-02',false).flat().map(b => b.callback_data);
  assert.ok(keys.includes('mk:day:2024-02-29'));
  assert.ok(!keys.includes('mk:day:2024-02-30'));
  assert.equal(menu.calendar('2024-01',true)[1][0].text,'1');
  assert.equal(menu.calendar('2026-12',true).at(-1)[2].callback_data,'mk:cal:2027-01');
  assert.equal(menu.calendar('2026-13',true).length,0);
});
test('financial chart is a valid PNG with deflated RGB rows', async () => {
  const png = Buffer.from(await (await load('chart').cashChart([[99,1],[0,0],[25,70],[0,9],[0,4],[0,1],[50,50]])).arrayBuffer());
  assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  const raw = inflateSync(png.subarray(41,41+png.readUInt32BE(33)));
  assert.equal(raw.length,420*(840*3+1));
  assert.equal(raw[50*2521+1+42*3],52);
});
test('navigation edits only the supplied panel with the matching bot, no ledger writes',async () => {
  const sent = [], filters = [];
  const q = {select(){return this},eq(k,v){filters.push([k,v]);return this},maybeSingle(){return {data:{value:'en'}}}};
  const nav = load('navigation',{...menu,sb:{from(table){assert.equal(table,'settings');return q}},
    today:()=>date,tgWithToken:async (...a)=>{sent.push(a);return true},sendWithToken:async (...a)=>sent.push(a)});
  const c = {chat:5,uid:'owner',token:'personal'};
  await nav.navigate(c,'noop',7);
  await nav.navigate(c,'wallet',7);
  assert.equal(sent.length,1);
  assert.equal(sent[0][0],'personal');
  assert.equal(sent[0][1],'editMessageText');
  assert.equal(sent[0][2].message_id,7);
  assert.match(sent[0][2].text,/Amounts hidden/);
  assert.deepEqual(filters[0],['user_id','owner']);
  await nav.navigate(c,'unrecognized');
  assert.equal(sent[1][1],5);
});
test('receipt links require matching transaction and explicit choice, delete uses existing flow',async () => {
  const src = fs.readFileSync('web/ui-shell.js','utf8');
  const id = 'abcd1234-1111-4111-8111-111111111111';
  const calls = [];
  const root = {isDataReady:true,location:{hash:'#histori/'+id,search:'?mkView=admin'},deleteTransaction:x=>calls.push(x)};
  const ctx = {root,URLSearchParams,document:{documentElement:{lang:'id'}},DB:{transactions:[]},Swal:{fire:async()=>({isDenied:true})},t:k=>k};
  vm.runInNewContext(src.slice(src.indexOf('  function botReceiptId'),src.indexOf('  function viewFromHash')),ctx);
  assert.equal(ctx.botReceiptId(),id);
  assert.equal(ctx.botLaunchView(),null);
  await ctx.reviewBotReceipt(id);
  assert.equal(calls.length,0);
  ctx.DB.transactions.push({id});
  await ctx.reviewBotReceipt(id);
  assert.deepEqual(calls,[id]);
  root.__mkDemoMode=true;
  await ctx.reviewBotReceipt(id);
  assert.equal(calls.length,1);
});

test('v334 daily summary bounds both dates and never loads assets, transfers or wallets',async()=>{
  const args = [];
  const nav = load('navigation',{...menu,today:()=>date,cycleFor:()=>date.slice(0,7),
    fetchAll:async(...a)=>{args.push(a);return [{tipe:'Pengeluaran',nominal:45,tanggal:date}]},
    isIdrTxBot:()=>true,isFlow:()=>true,rp:String,esc:String});
  const view = await nav.summary({uid:'a'},'today',true);
  assert.match(view.text,/Net flow  -45/);
  assert.equal(args.length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(args[0].slice(-2))),[['tanggal',date],['tanggal',date]]);
});
test('v334 language cache separates owners and writes through on change',async()=>{
  const reads=[];
  const q={select(){return this},eq(k,v){if(k==='user_id')reads.push(v);return this},maybeSingle(){return {data:{value:'en'}}}};
  const nav=load('navigation',{sb:{from:()=>q},setSetting:async()=>{}});
  await nav.language('a','home');
  await nav.language('a','add');
  await nav.language('b','home');
  await nav.language('a','id');
  assert.equal(await nav.language('a','wallet'),false);
  assert.deepEqual(reads,['a','b']);
});

test('v334 wizard only saves after review, rejects stale, foreign and double taps',async()=>{
  let draft, n=0;
  const saved=[];
  const deps={button:menu.button,crypto:{randomUUID:()=>String(++n).padStart(32,'0')},
    today:()=>date,getWallets:async()=>[{id:'w',name:'Cash'}],idrWallets:x=>x,
    getCategories:async()=>['Makan'],isFlow:()=>true,rp:String,esc:String,validateNominal:v=>({ok:v>0}),
    setTemp:async(_chat,kind,d)=>{assert.equal(kind,'wizard');draft=structuredClone(d)},
    sb:{from(){const f={};return {delete(){return this},eq(k,v){f[k]=v;return this},gt(){return this},select(){return this},
      maybeSingle(){if(!draft || draft.uid!==f['payload->>uid'] || draft.nonce!==f['payload->>nonce'])return {data:null};
        const payload=draft;draft=null;return {data:{payload}}}}}},
    saveTx:async(_c,p,id)=>{saved.push([p,id]);return 'tx'},sendWithToken:async()=>true,receiptKb:()=>({}),checkBudgetAlert:async()=>{}};
  const {wizard}=load('wizard',deps);
  const c={uid:'a',chat:8,token:'test'};
  const key = action=>'w:'+draft.nonce+':'+action;
  await wizard(c,'expense',true);
  const start=key('c0');
  assert.match((await wizard({...c,uid:'b'},start,true)).text,/expired/);
  await wizard(c,start,true);
  assert.match((await wizard(c,start,true)).text,/expired/);
  for (const step of ['c0','d2','d5','d0','ok']) await wizard(c,key(step),true);
  assert.equal(saved.length,0);
  const save=key('save');
  await Promise.all([wizard(c,save,true),wizard(c,save,true)]);
  assert.equal(saved.length,1);
  assert.equal(saved[0][0].nominal,250);
  assert.equal(saved[0][0].wallet_id,'w');
  assert.match(saved[0][1],/^wizard:/);
});
test('v334 persistent panel privacy is scoped to the owner and fails closed',async()=>{
  let value='0',fail=false;
  const q={select(){return this},eq(k,v){if(k==='user_id')assert.equal(v,'me');return this},maybeSingle(){return {data:{value},error:fail?Error('offline'):null}}};
  const nav=load('navigation',{sb:{from:()=>q},setSetting:async(uid,k,v)=>{assert.equal(uid,'me');value=v}});
  const c={uid:'me'};
  assert.equal(await nav.privatePanel(c,'privacy-on'),true);
  assert.equal(await nav.privatePanel(c,'balance'),true);
  // G7 S1: mode privat hanya dimatikan di aplikasi; privacy-off dari chat diabaikan.
  assert.equal(await nav.privatePanel(c,'privacy-off'),true);
  assert.equal(value,'1');
  fail=true;
  await assert.rejects(nav.privatePanel(c,'summary'),/offline/);
});
test('v334 outlook uses complete days, guards sparse data and handles new year',()=>{
  const {outlook}=load('chart');
  const result=outlook([...Array(28).fill(100),250],'2026-12-30',2,1000);
  assert.equal(result.next,'2027-01-02');
  assert.equal(result.estimate,700);
  assert.equal(result.unusual,true);
  assert.equal(result.recent,850);
  assert.equal(result.previous,700);
  assert.equal(outlook(Array(29).fill(0),'2028-02-29',1,1000).estimate,null);
});
