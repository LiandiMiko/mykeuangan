// Gelombang 7 · T1: konfirmasi pratinjau Telegram harus sekali pakai.
// handleCallback dan startPreview dijalankan dengan stub telegram_pending
// yang meniru DELETE/UPDATE ... RETURNING bersyarat di PostgREST.
const test = require('node:test');
const assert = require('node:assert/strict');
const {stripTypeScriptTypes} = require('node:module');
const vm = require('node:vm');
const fs = require('node:fs');

const read = name => fs.readFileSync('supabase/functions/telegram-bot/'+name+'.ts','utf8');
const index = read('index').split('function acknowledge')[1].split('const GREETINGS')[0];
const ai = read('ai');
const preview = ai.slice(ai.indexOf('export async function startPreview'),
  ai.indexOf('\n}',ai.indexOf('export function confirmPreview'))+2);
const owner = {uid:'akun-a',chat:42};
const draft = {tipe:'Pengeluaran',nominal:25000,kategori:'Makan',tanggal:'2026-12-31',
  wallet_id:'w1',walletName:'Tunai'};

function setup({claimError}={}) {
  const sent = [];
  const saved = [];
  let row = null;
  let keyboard = [];
  const env = {
    crypto, mainKb:()=>null, savedMsg:()=>'', receiptKb:()=>null, esc:String, rp:String,
    handleReminderCallback:async()=>false, getCategories:async()=>['Makan','Minum'],
    getWallets:async()=>[{id:'w1',name:'Tunai'},{id:'w2',name:'Bank'}], idrWallets:ws=>ws,
    send:async(_chat,text,kb)=>{sent.push(text);if(kb?.inline_keyboard) keyboard=kb.inline_keyboard.flat();return true;},
    setTemp:async(chat,kind,payload)=>{
      row = {chat_id:chat,kind,payload,expires_at:new Date(Date.now()+300000).toISOString()};
    },
    getTemp:async()=>row ? structuredClone(row.payload) : null,
    saveTx:async(_c,p,key)=>{saved.push({key,p});return 'id-'+saved.length;},
    sb:{from(){
      const checks = [];
      let change;
      return {
        delete(){return this;}, update(value){change=value;return this;},
        eq(key,value){checks.push(r=>(key.startsWith('payload->>')?r.payload[key.slice(10)]:r[key])===value);return this;},
        gt(key,value){checks.push(r=>r[key]>value);return this;},
        select(){return this;},
        async maybeSingle(){
          if (claimError) return {data:null,error:Error('column does not exist')};
          // Satu giliran event loop = satu pernyataan atomik di Postgres.
          if (!row || !checks.every(f=>f(row))) return {data:null,error:null};
          const data = row;
          row = change ? {...row,...change} : null;
          return {data,error:null};
        },
      };
    }},
  };
  vm.runInNewContext(stripTypeScriptTypes('function acknowledge'+index+preview.replaceAll('export ','')),env);
  const find = prefix => keyboard.find(b=>b.callback_data.startsWith(prefix)).callback_data;
  return {
    sent, saved, row:()=>row,
    start:async(p=draft)=>{await env.startPreview(owner,{...p});return find('confirm_save:');},
    find,
    press:(data,who=owner)=>env.handleCallback(who,{data}),
  };
}

const isExpiredReply = text => text.includes('kedaluwarsa') && text.includes('expired');

test('ketuk ganda Simpan hanya mencatat satu transaksi', async () => {
  const m = setup();
  const save = await m.start();
  assert.equal(m.saved.length,0,'pratinjau saja tidak boleh menyimpan');
  await Promise.all([m.press(save),m.press(save),m.press(save)]);
  assert.equal(m.saved.length,1);
  assert.equal(m.saved[0].key,'preview:'+save.split(':')[1]);
  assert.equal(m.row(),null,'draf habis terpakai');
  await m.press(save);
  assert.equal(m.saved.length,1);
  assert.ok(isExpiredReply(m.sent.at(-1)),'ketukan berikutnya dijawab kedaluwarsa ID+EN');
});

test('Simpan pada pratinjau lama tidak menyimpan draf yang lebih baru', async () => {
  const m = setup();
  const old = await m.start();
  const current = await m.start({...draft,nominal:99000,kategori:'Minum'});
  assert.notEqual(old,current);
  await m.press(old);
  assert.equal(m.saved.length,0);
  assert.ok(isExpiredReply(m.sent.at(-1)));
  assert.equal(m.row().payload.nominal,99000,'draf baru tetap utuh');
  await m.press(current);
  assert.equal(m.saved.length,1);
  assert.equal(m.saved[0].p.nominal,99000);
});

test('tombol pratinjau sebelum Ganti Dompet tidak bisa menyimpan', async () => {
  const m = setup();
  const old = await m.start();
  await m.press(m.find('confirm_wallet:'));
  const fresh = m.find('confirm_save:');
  assert.notEqual(fresh,old);
  await m.press(old);
  assert.equal(m.saved.length,0);
  assert.ok(isExpiredReply(m.sent.at(-1)));
  await m.press(fresh);
  assert.equal(m.saved.length,1);
  assert.equal(m.saved[0].p.wallet_id,'w2');
});

test('callback statis lama dan nonce asing tidak menyimpan', async () => {
  const m = setup();
  await m.start();
  for (const data of ['confirm_save','confirm_save:00000000-0000-4000-8000-000000000000','confirm_save:x']) {
    await m.press(data);
    assert.ok(isExpiredReply(m.sent.at(-1)),data);
  }
  assert.equal(m.saved.length,0);
  assert.ok(m.row(),'draf aktif tidak terhapus oleh tombol asing');
});

test('gagal mengklaim draf berarti gagal tertutup, tanpa simpan', async () => {
  const m = setup({claimError:true});
  const save = await m.start();
  await assert.rejects(m.press(save));
  assert.equal(m.saved.length,0);
});
