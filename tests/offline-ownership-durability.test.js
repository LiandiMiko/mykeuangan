const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const {webcrypto}=require('node:crypto');
const src=fs.readFileSync('web/ui-feat-offline.js','utf8');
const plain=x=>JSON.parse(JSON.stringify(x));
function storage(){
 const m=new Map();
 return {m,get length(){return m.size;},key:i=>[...m.keys()][i]??null,
 getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};
}
function fakeIdb(){
 const stores=new Map(); let abort=false,hold=null,commits=0;
 const db={objectStoreNames:{contains:k=>stores.has(k)},createObjectStore(k,o){stores.set(k,{key:o.keyPath,rows:new Map()});},
 transaction(k,mode){
  const store=stores.get(k);const tx={objectStore:()=>({
   getAll(){const q={};queueMicrotask(()=>{q.result=[...store.rows.values()].map(plain);q.onsuccess?.();});return q;},
   put(row){const q={};const finish=()=>{if(abort){tx.onabort?.();return;}store.rows.set(row[store.key],plain(row));commits++;tx.oncomplete?.();};if(hold)hold.push(finish);else queueMicrotask(finish);return q;}
  })};return tx;
 }};
 return {stores,db,get commits(){return commits;},setAbort:v=>abort=v,hold(){hold=[];},release(){const jobs=hold;hold=null;jobs.forEach(f=>f());},get waiting(){return hold?.length||0;},indexedDB:{open(){const q={result:db};queueMicrotask(()=>{q.onupgradeneeded?.();q.onsuccess?.();});return q;}}};
}
function sandbox({local=storage(),idb=fakeIdb(),owner='a'}={}){
 const s={localStorage:local,sessionStorage:storage(),indexedDB:idb.indexedDB,__mkAuthUserId:owner,crypto:webcrypto,TextEncoder,TextDecoder,btoa:x=>Buffer.from(x,'binary').toString('base64'),atob:x=>Buffer.from(x,'base64').toString('binary'),navigator:{onLine:false},document:{getElementById:()=>null,addEventListener(){}},addEventListener(){},setTimeout,clearTimeout,console,__mkFeat:{}};
 s.window=s;s.callServer=async()=>({});vm.runInNewContext(src,s);s.__mkFeat.waitAndWrapCallServer();return {s,local,idb};
}
const payload={tanggal:'2026-12-01',tipe:'Pengeluaran',kategori:'A',nominal:10};
const add=s=>s.callServer('api_addTransaction',payload);
const items=s=>s.__mkFeat.getOwnedOfflineQueueItems();
const keyFor=(local,owner)=>[...local.m.keys()].find(k=>k.startsWith('mk_offline_owned_v2:'+owner+':'));
test('REL-001: ownerless legacy stays untouched; switching account cannot render, export or send old items',async()=>{
 const {s,local,idb}=sandbox();local.setItem('mk_offline_tx_queue_v1',JSON.stringify([{localId:'legacy',payload}]));
 await s.__mkFeat.openOfflineDb();idb.stores.get('pending_transactions').rows.set('old-id',{localId:'old-id',payload});
 await add(s);assert.equal((await items(s)).length,1);
 s.__mkAuthUserId='b';s.navigator.onLine=true;
 let sent=0;s._rawCallServer=async()=>{sent++;return {};};
 assert.equal(await s.flushOfflineQueue(true),0);assert.equal(sent,0);
 assert.equal((await s.__mkFeat.exportOfflineQueuePlaintext()).length,0);
 assert.equal(await s.__mkFeat.getLegacyOfflineQueueCount(),2);
 assert.equal(JSON.parse(local.getItem('mk_offline_tx_queue_v1')).length,1);
 s.__mkAuthUserId='a';assert.equal((await items(s)).length,1);
});
test('REL-001: no verified owner cannot enqueue',async()=>{
 const {s}=sandbox({owner:''});await assert.rejects(add(s),/Sesi antrean offline/);
});
test('REL-001: session switch before flush prevents dispatch',async()=>{
 const {s}=sandbox();await add(s);s.navigator.onLine=true;
 s.__mkSb={sb:{auth:{getSession:async()=>({data:{session:{user:{id:'b'}}}})}}};
 s._rawCallServer=async()=>{throw Error('must not dispatch');};
 assert.equal(await s.flushOfflineQueue(true),0);assert.equal((await items(s)).length,1);
});
test('REL-001: lost online response after switch cannot be queued under new account',async()=>{
 const {s}=sandbox();s.navigator.onLine=true;
 s._rawCallServer=async()=>{s.__mkAuthUserId='b';throw Error('failed to fetch');};
 await assert.rejects(add(s),/Sesi antrean offline/);
 assert.equal((await items(s)).length,0);s.__mkAuthUserId='a';assert.equal((await items(s)).length,0);
});
test('REL-003: optimistic response waits until IDB commit settles',async()=>{
 const {s,idb}=sandbox();idb.hold();let done=false;
 const p=add(s).then(v=>{done=true;return v;});
 for(let i=0;i<100&&!idb.waiting;i++)await new Promise(r=>setTimeout(r,1));
 assert.equal(idb.waiting,1);assert.equal(done,false);idb.release();assert.equal((await p)._offlineQueued,true);assert.ok(idb.commits>0);
});
test('REL-003: aborted IDB write is recoverable from verified local journal',async()=>{
 const {s,idb,local}=sandbox();idb.setAbort(true);await add(s);
 assert.equal(idb.stores.get('owned_pending_transactions').rows.size,0);assert.ok(keyFor(local,'a'));
 idb.setAbort(false);assert.equal((await items(s)).length,1);
 assert.equal(idb.stores.get('owned_pending_transactions').rows.size,1);
});
test('REL-003: failed local write cannot pretend success',async()=>{
 const {s,local}=sandbox();const put=local.setItem;
 local.setItem=(k,v)=>{if(k.startsWith('mk_offline_owned_v2:'))throw Error('quota');put(k,v);};
 await assert.rejects(add(s),/quota/);assert.equal((await items(s)).length,0);
});
test('REL-003: tombstone wins over stale IDB row after failed acknowledgement copy',async()=>{
 const {s,idb,local}=sandbox();const result=await add(s);const key=keyFor(local,'a');idb.setAbort(true);
 await s.callServer('api_deleteTransaction',result.transaction.id);
 assert.equal(JSON.parse(local.getItem(key)).deleted,true);
 assert.equal(idb.stores.get('owned_pending_transactions').rows.get(key).deleted,false);
 idb.setAbort(false);assert.equal((await items(s)).length,0);
 assert.equal(idb.stores.get('owned_pending_transactions').rows.get(key).deleted,true);
});
test('REL-003: IDB-only row restores a missing journal without touching foreign owner',async()=>{
 const {s,idb,local}=sandbox();await add(s);const key=keyFor(local,'a');local.removeItem(key);
 assert.equal((await items(s)).length,1);assert.ok(local.getItem(key));
 s.__mkAuthUserId='b';assert.equal((await items(s)).length,0);assert.ok(local.getItem(key));
});
test('REL-003: same revision conflicting copies are retained and not replayed',async()=>{
 const {s,idb,local}=sandbox();await add(s);const key=keyFor(local,'a');
 const row=JSON.parse(local.getItem(key));row.item.payload.nominal=999;local.setItem(key,JSON.stringify(row));
 await assert.rejects(items(s),/Konflik penyimpanan/);
 assert.equal(JSON.parse(local.getItem(key)).item.payload.nominal,999);
 assert.equal(idb.stores.get('owned_pending_transactions').rows.get(key).item.payload.nominal,10);
});

test('REL-001: legacy parked conflicts are retained and current-owner conflicts isolated',()=>{
 const {s,local}=sandbox();const scSource=fs.readFileSync('web/sync-conflict.js','utf8');
 local.setItem('mk_sync_conflicts_v1',JSON.stringify([{key:'legacy',kind:'transaction'}]));
 vm.runInNewContext(scSource,s);
 const sc=s.__mkFeat.syncConflict;
 sc.parkSyncConflict({key:'a-1',kind:'transaction',mine:{nominal:10}});
 assert.equal(sc.getParkedSyncConflicts().length,1);
 s.__mkAuthUserId='b';assert.equal(sc.getParkedSyncConflicts().length,0);
 sc.clearAllParkedSyncConflicts();
 assert.equal(JSON.parse(local.getItem('mk_sync_conflicts_v1')).length,1);
 s.__mkAuthUserId='a';assert.equal(sc.getParkedSyncConflicts().length,1);
});
test('REL-001: transport rejects a mismatched JWT subject before sending',async()=>{
 const core=fs.readFileSync('web/supabase-core.js','utf8');
 const start=core.indexOf('  function guardedQueueFetch('),end=core.indexOf('  const sb =',start);
 assert.ok(start>=0&&end>start);
 let calls=0;
 const s={URL,Headers,atob:x=>Buffer.from(x,'base64').toString('binary'),cfg:{SUPABASE_URL:'https://fixture.supabase.co'},__mkQueueDispatchOwner:'a',__mkAuthUserId:'a',fetch:async()=>{calls++;return 'ok';}};
 s.window=s;
 vm.runInNewContext(core.slice(start,end)+'\nwindow.guardedQueueFetch=guardedQueueFetch;',s);
 const token=sub=>'fixture.'+Buffer.from(JSON.stringify({sub})).toString('base64url')+'.fixture';
 const url='https://fixture.supabase.co/rest/v1/transactions';
 await assert.rejects(s.guardedQueueFetch(url,{headers:{Authorization:'Bearer '+token('b')}}),/Sesi berubah/);
 assert.equal(calls,0);
 assert.equal(await s.guardedQueueFetch(url,{headers:{Authorization:'Bearer '+token('a')}}),'ok');
 s.__mkAuthUserId='b';await assert.rejects(s.guardedQueueFetch(url,{headers:{Authorization:'Bearer '+token('a')}}),/Sesi berubah/);
 assert.equal(calls,1);
});

test('REL-003: replay pauses while IndexedDB reconciliation cannot commit',async()=>{
 const {s,idb}=sandbox();await add(s);s.navigator.onLine=true;idb.setAbort(true);
 let sends=0;s._rawCallServer=async()=>{sends++;return {};};
 assert.equal(await s.flushOfflineQueue(true),0);assert.equal(sends,0);
 idb.setAbort(false);assert.equal(await s.flushOfflineQueue(true),1);assert.equal(sends,1);
});
test('REL-003: failed tombstone copy stops replay, later reconciliation does not resend',async()=>{
 const {s,idb}=sandbox();await add(s);await add(s);s.navigator.onLine=true;
 let sends=0;s._rawCallServer=async()=>{sends++;if(sends===1)idb.setAbort(true);return {};};
 await s.flushOfflineQueue(true);assert.equal(sends,1);
 idb.setAbort(false);await s.flushOfflineQueue(true);assert.equal(sends,2);assert.equal((await items(s)).length,0);
});
test('REL-003: offline edit cannot race an in-flight flush',async()=>{
 const {s}=sandbox();const result=await add(s);s.navigator.onLine=true;
 let release,started;const startedP=new Promise(r=>started=r);
 s._rawCallServer=()=>{started();return new Promise(r=>release=r);};
 const flushing=s.flushOfflineQueue(true);await startedP;
 s.navigator.onLine=false;
 await assert.rejects(s.callServer('api_updateTransaction',result.transaction.id,{...payload,nominal:99}),/Antrean sedang diproses/);
 release({});await flushing;
});
