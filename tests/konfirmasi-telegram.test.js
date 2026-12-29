const test = require('node:test');
const assert = require('node:assert/strict');
const {stripTypeScriptTypes} = require('node:module');
const vm = require('node:vm');
const fs = require('node:fs');
const read = name => fs.readFileSync('supabase/functions/telegram-bot/'+name+'.ts','utf8');
const source = read('index').split('function acknowledge')[1].split('const GREETINGS')[0];
const c = {uid:'akun-a',chat:42};
function setup(fail=false) {
  const messages=[];
  let row=null, count=0, buttons;
  const env = {
    crypto, mainKb:()=>null, savedMsg:()=>'', receiptKb:()=>null,
    send:async(_chat,_text,kb)=>{messages.push(_text);if(kb?.inline_keyboard) buttons=kb.inline_keyboard.flat();return true;},
    handleReminderCallback:async()=>false, getCategories:async()=>['Makan','Minum'],
    esc:String,rp:String, setTemp:(chat,kind,payload)=>{row={chat_id:chat,kind,payload,expires_at:new Date(Date.now()+300000).toISOString()};},
    getTemp:()=>structuredClone(row?.payload),saveTx:async(_c,_p,key)=>{ assert.match(key,/^preview:/); count++; if(fail) throw Error('sync'); },
    sb:{from(name){
      assert.equal(name,'telegram_pending');
      const checks=[];
      let change;
      return {
        delete(){return this;},update(value){change=value;return this;},
        eq(key,value){checks.push(r=>(key.startsWith('payload->>')?r.payload[key.slice(10)]:r[key])===value);return this;},
        gt(key,value){checks.push(r=>r[key]>value);return this;},
        select(){return this;},
        async maybeSingle(){
          if(!row || !checks.every(f=>f(row))) return {data:null};
          const data=row;
          row=change?{...row,...change}:null;
          return {data};
        }
      };
    }}
  };
  const ai=read('ai');
  const block=ai.slice(ai.indexOf('export async function startPreview'),ai.indexOf('\n}',ai.indexOf('export function confirmPreview'))+2);
  vm.runInNewContext(stripTypeScriptTypes('function acknowledge'+source+block.replaceAll('export ','')),env);
  return {
    messages, start:async()=>{await env.startPreview(c,{tipe:'Pemasukan',nominal:1000,kategori:'Lain'});return buttons[0].callback_data;},
    press:(data,owner=c)=>env.handleCallback(owner,{data}), count:()=>count, row:()=>row, buttons:()=>buttons
  };
}

test('tombol lama, akun lain, masa berlaku dan ketuk ganda',async()=>{
  const m=setup(),old=await m.start(),current=await m.start();
  assert.notEqual(old,current);
  for(const b of m.buttons()) assert.ok(Buffer.byteLength(b.callback_data)<=64);
  await m.press(old);
  await m.press('confirm_save');
  await m.press(current,{...c,uid:'akun-b'});
  await m.press(current,{...c,chat:43});
  assert.equal(m.count(),0);
  await Promise.all([m.press(current),m.press(current)]);
  assert.equal(m.count(),1);
  const expired=await m.start();
  m.row().expires_at='2000-01-01';
  await m.press(expired);
  assert.equal(m.count(),1);
});
test('mengubah kategori merotasi tombol dan batal lama tidak menghapus pratinjau baru',async()=>{
  const m=setup(),old=await m.start();
  await m.press(old.replace('save','edit_cat'));
  await m.press(m.buttons()[1].callback_data);
  const current=m.buttons()[0].callback_data;
  await m.press(old.replace('save','cancel'));
  await m.press(old);
  assert.equal(m.row().payload.kategori,'Minum');
  assert.notEqual(old,current);
  await m.press(current);
  assert.equal(m.count(),1);
});

test('status simpan tidak pasti mengarahkan pengguna untuk memeriksa riwayat',async()=>{
  const m=setup(true);
  const button=await m.start();
  await m.press(button);
  assert.match(m.messages.at(-1),/Periksa Riwayat/);
  await m.press(button);
  assert.equal(m.count(),1);
});
