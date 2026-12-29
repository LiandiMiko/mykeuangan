import { Ctx, Tx, sb, setTemp, getCategories, today, validateNominal, isFlow,
  esc, rp, saveTx, receiptKb, sendWithToken, TOKEN, isIdrCurrency } from './core.ts';
import { getWallets, idrWallets } from './wallets.ts';
import { button, Panel, Button } from './menu.ts';
import { checkBudgetAlert } from './planning.ts';

type Draft = {
  uid:string; nonce:string; step:'wallet'|'category'|'amount'|'review';
  tipe:Tx['tipe']; date:string; amount:string; wallet?:string; name?:string;
  category?:string; edit?:string; version?:number; original?:string;
  choices?:{id:string;name:string}[];
};

// Only one callback may consume each step, including the final confirmation.
// An old keyboard cannot mutate a newer session. A new attempt starts with a new nonce.
async function take(c:Ctx, nonce:string):Promise<Draft|null> {
  const {data,error} = await sb.from('telegram_pending').delete()
    .eq('chat_id',c.chat).eq('kind','wizard').eq('payload->>uid',c.uid)
    .eq('payload->>nonce',nonce).gt('expires_at',new Date().toISOString()).select('payload').maybeSingle();
  if (error) throw error;
  return data?.payload ?? null;
}

export async function wizard(c:Ctx,key:string,en:boolean):Promise<Panel|null> {
  const l = (id:string,english:string) => en ? english : id;
  const home = button(l('🏠 Beranda','🏠 Home'),'home');
  const end = (text:string):Panel => ({text,rows:[[home]]});
  const expired = () => end(l('Sesi berubah atau berakhir. Buka Catat lagi.','Session changed or expired. Open Record again.'));
  let d:Draft;
  let page = 0;
  if (key === 'income' || key === 'expense') {
    d = {uid:c.uid,nonce:'',date:today(),amount:'',tipe:key === 'income'?'Pemasukan':'Pengeluaran',step:'wallet'};
    d.choices = idrWallets(await getWallets(c.uid)).map(w=>({id:w.id,name:w.name}));
  } else if (/^edit:[0-9a-f-]{36}$/i.test(key)) {
    const {data:t,error} = await sb.from('transactions').select('id,version,tipe,tanggal,kategori,nominal,wallet_id,currency')
      .eq('id',key.slice(5)).eq('user_id',c.uid).eq('source','telegram').is('split_group_id',null).maybeSingle();
    if (error) throw error;
    if (!t || !isIdrCurrency(t.currency) || !isFlow(t.kategori)) return end(l('Ubah lewat aplikasi.','Edit in the app.'));
    d = {uid:c.uid,nonce:'',date:t.tanggal,amount:String(t.nominal),tipe:t.tipe,step:'category',
      edit:t.id,version:t.version,original:t.kategori,wallet:t.wallet_id};
  } else {
    const match = /^w:([0-9a-f]{32}):(cancel|save|clear|ok|back|d\d|p\d{1,4}|c\d{1,5})$/.exec(key);
    if (!match) return expired();
    const action = match[2];
    const current = await take(c,match[1]);
    if (!current || current.uid !== c.uid || current.nonce !== match[1]) return expired();
    d = current;
    if (action === 'cancel') return end(l('Dibatalkan.','Cancelled.'));
    if (action.startsWith('p') && d.choices) page = Number(action.slice(1));
    else if (action.startsWith('c') && d.choices) {
      const choice = d.choices[Number(action.slice(1))];
      if (!choice) return expired();
      if (d.step === 'wallet') {
        d.wallet = choice.id; d.name = choice.name; d.step = 'category';
      } else if (d.step === 'category') {
        d.category = choice.name; d.step = d.edit ? 'review':'amount';
      } else return expired();
      delete d.choices;
    } else if (d.step === 'amount') {
      if (/^d\d$/.test(action) && d.amount.length < 12) d.amount = (d.amount+action[1]).replace(/^0+/,'');
      else if (action === 'clear') d.amount = d.amount.slice(0,-1);
      else if (action === 'ok' && validateNominal(Number(d.amount)).ok) d.step = 'review';
    } else if (d.step === 'review' && action === 'back') d.step = d.edit ? 'category':'amount';
    else if (d.step === 'review' && action === 'save' && d.category && isFlow(d.category)) {
      if (d.edit) {
        const {data,error} = await sb.from('transactions').update({kategori:d.category})
          .eq('user_id',c.uid).eq('id',d.edit).eq('source','telegram').eq('version',d.version)
          .is('split_group_id',null).select('id').maybeSingle();
        if (error) throw error;
        return end(data ? l('✅ Kategori diperbarui.','✅ Category updated.') : l('Transaksi berubah. Buka ulang.','Transaction changed. Reopen it.'));
      }
      if (!d.wallet || !validateNominal(Number(d.amount)).ok) return expired();
      const id = await saveTx(c,{tanggal:d.date,tipe:d.tipe,kategori:d.category,nominal:Number(d.amount),
        wallet_id:d.wallet,walletName:d.name},'wizard:'+d.nonce);
      await sendWithToken(c.token ?? TOKEN,c.chat,l('✅ Tersimpan','✅ Saved')+' · '+esc(d.category)+' · '+rp(Number(d.amount)),receiptKb(id));
      if (d.tipe === 'Pengeluaran') await checkBudgetAlert(c,d.category);
      return end(l('Selesai.','Done.'));
    } else return expired();
  }
  if (d.step === 'category' && !d.choices) {
    const list = await getCategories(c.uid,d.tipe==='Pemasukan'?'pemasukan':'pengeluaran');
    d.choices = list.filter(isFlow).map(name=>({id:name,name}));
  }
  d.nonce = crypto.randomUUID().replaceAll('-','');
  const b = (label:string,action:string) => button(label,'w:'+d.nonce+':'+action);
  const rows:Button[][] = [];
  let text = d.tipe==='Pemasukan'?l('🟢 Pemasukan','🟢 Income'):l('🔴 Pengeluaran','🔴 Expense');
  if (d.name) text+=' · '+esc(d.name);
  if (d.choices) {
    if (!d.choices.length) return end(l('Tambahkan dompet IDR dan kategori di aplikasi.','Add an IDR wallet and category in the app.'));
    text+='\n'+(d.step==='wallet'?l('Pilih dompet','Choose wallet'):l('Pilih kategori','Choose category'));
    const start = page*8;
    for (let i=start;i<Math.min(start+8,d.choices.length);i+=2) {
      rows.push(d.choices.slice(i,i+2).map((x,j)=>b(x.name.slice(0,40),'c'+(i+j))));
    }
    const paging = [];
    if (page) paging.push(b('‹','p'+(page-1)));
    if (start+8<d.choices.length) paging.push(b('›','p'+(page+1)));
    if (paging.length) rows.push(paging);
  } else {
    text+='\n'+esc(d.original ? d.original+' → ' : '')+esc(d.category)+' · <b>'+rp(Number(d.amount))+'</b>\n'+esc(d.date);
    if (d.step==='amount') {
      for (const line of ['123','456','789']) rows.push([...line].map(n=>b(n,'d'+n)));
      rows.push([b('⌫','clear'),b('0','d0'),b(l('Lanjut','Next'),'ok')]);
    } else rows.push([b(l('‹ Ubah','‹ Change'),'back'),b(l('✅ Simpan','✅ Save'),'save')]);
  }
  rows.push([b(l('Batal','Cancel'),'cancel')]);
  await setTemp(c.chat,'wizard',d,300);
  return {text,rows};
}
