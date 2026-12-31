import { Ctx, TOKEN, sb, setSetting, today, isValidCalendarDate, tgWithToken, sendWithToken,
  isIdrTxBot, isFlow, rp, moneyBot, esc, cycleFor, inPeriod, periodRange, fetchAll } from './core.ts';
import { telegramFetch } from '../_shared/telegram-fetch.ts';
import { wizard } from './wizard.ts';
import { loadMoney } from './wallets.ts';
import { button, panel, Panel } from './menu.ts';
import { cashChart, outlook } from './chart.ts';
import { handleBudget, handleRecurring } from './planning.ts';
import { handlePengingat } from './reminders-bot.ts';
import { handleBulan, handleKategori } from './commands.ts';

// Only the display language is cached. Never cache the ledger or access rights.
const languages = new Map<string,{en:boolean;until:number}>();
async function language(uid: string, key: string) {
  const cached = languages.get(uid);
  const remember = (en:boolean) => {
    if (languages.size >= 256) languages.delete(languages.keys().next().value!);
    languages.set(uid,{en,until: Date.now()+30000});
    return en;
  };
  if (key === 'en' || key === 'id') {
    await setSetting(uid,'telegramMenuLang',key);
    return remember(key === 'en');
  }
  if (cached && cached.until > Date.now()) return cached.en;
  const {data,error} = await sb.from('settings').select('value').eq('user_id',uid).eq('key','telegramMenuLang').maybeSingle();
  return !error && remember(data?.value === 'en');
}

async function summary(c: Ctx, key: string, en: boolean): Promise<Panel> {
  const hide = button(en ? '🙈 Hide' : '🙈 Sembunyikan',key === 'balance' ? 'wallet' : 'home');
  if (key === 'balance') {
    const {b,ws,bal} = await loadMoney(c.uid);
    const cash = '💰 <b>' + (en ? 'Cash' : 'Saldo kas') + ' · IDR</b>\n' + rp(b.kas);
    const lines = ws.slice(0,12).map(w => esc(w.name.slice(0,32)) + ' · ' + moneyBot(bal.get(w.id) ?? 0,w.currency));
    if (ws.length > 12) lines.push(en ? 'See all wallets in the app.' : 'Lihat semua dompet di aplikasi.');
    return {text: [cash,...lines].join('\n'),rows:[[hide,button(en ? 'Home' : 'Beranda','home')]]};
  }
  const date = today();
  const daily = key === 'today';
  const settings = daily ? {data:[],error:null} : await sb.from('settings').select('key,value')
    .eq('user_id',c.uid).in('key',['payrollDay','currentPeriod']);
  if (settings.error) throw settings.error;
  const st = Object.fromEntries((settings.data ?? []).map(row => [row.key,row.value]));
  const pd = Math.min(28, Math.max(1, Number(st.payrollDay) || 1));
  const period = /^\d{4}-(0[1-9]|1[0-2])$/.test(st.currentPeriod) ? st.currentPeriod : cycleFor(date,pd);
  const range = daily ? {start:date,end:date} : periodRange(period,pd);
  const trx = await fetchAll('transactions','tanggal,tipe,kategori,nominal,currency',c.uid,
    ['tanggal','id'],['tanggal',range.start],['tanggal',range.end]);
  let income = 0, expense = 0;
  const amounts = new Map<string, number>();
  for (const tx of trx) {
    const d = String(tx.tanggal).slice(0,10);
    if (!isIdrTxBot(tx) || !isFlow(tx.kategori) || !(daily ? d === date : inPeriod(d,period,pd))) continue;
    if (tx.tipe === 'Pemasukan') income += Number(tx.nominal);
    else {
      expense += Number(tx.nominal);
      const label = String(tx.kategori);
      amounts.set(label,(amounts.get(label) ?? 0) + Number(tx.nominal));
    }
  }
  if (key === 'tips') {
    const top = [...amounts].sort((a,b) => b[1] - a[1])[0];
    const text = top ? (en ? 'Largest expense category' : 'Pengeluaran terbesar') + ' · ' + esc(period) +
      '\n<b>' + esc(top[0].slice(0,60)) + '</b> · ' + rp(top[1]) +
      '\n' + (en ? 'If you can cut this by 5%, you save ' : 'Jika bisa dikurangi 5%, kamu menghemat ') + rp(top[1]*0.05)
      : (en ? 'No expenses this period.' : 'Belum ada pengeluaran di periode ini.');
    return {text,rows:[[button(en ? '‹ Back' : '‹ Kembali','ai'),hide]]};
  }
  return {text:['📊 IDR · ' + esc(daily ? date : period),
    (en ? 'Income  ' : 'Masuk  ') + rp(income),(en ? 'Expenses  ' : 'Keluar  ') + rp(expense),
    '<b>' + (en ? 'Net flow  ' : 'Arus kas  ') + rp(income-expense) + '</b>'].join('\n'),
    rows:[[button(en ? '💰 Show balances' : '💰 Lihat saldo','balance')], [button(daily ? (en ? 'Period' : 'Periode') : (en ? 'Today' : 'Hari ini'),daily ? 'summary' : 'today'),
      button(en ? '📊 Send chart' : '📊 Kirim grafik','chart')],[hide]]};
}

async function trendPanel(c:Ctx,en:boolean):Promise<Panel> {
  const {trx,b,st} = await loadMoney(c.uid);
  const date = today(), end = Date.parse(date+'T00:00:00Z');
  const days = Array<number>(29).fill(0);
  for (const t of trx) {
    if (!isIdrTxBot(t) || !isFlow(t.kategori) || t.tipe !== 'Pengeluaran') continue;
    const age = (end-Date.parse(String(t.tanggal).slice(0,10)+'T00:00:00Z'))/86400000;
    if (Number.isInteger(age) && age>=0 && age<29) days[28-age]+=Number(t.nominal);
  }
  const pd = Number(st.payrollDay);
  const configured = Number.isInteger(pd) && pd>=1 && pd<=28;
  const o = outlook(days,date,configured ? pd : 1,b.kas);
  const lines = [en ? '<b>Spending · IDR</b>' : '<b>Belanja · IDR</b>',
    (en?'Last 7 days · ':'7 hari terakhir · ')+rp(o.recent),
    (en?'Previous 7 days · ':'7 hari sebelumnya · ')+rp(o.previous)];
  if (o.unusual) lines.push(en?'Today exceeds twice the median spending day.':'Hari ini melebihi dua kali median hari belanja.');
  if (!configured) lines.push(en?'Set payday in Settings.':'Atur tanggal gajian di Pengaturan.');
  else if (o.estimate === null) lines.push(en?'Need 7 spending days in the preceding 28 days.':'Butuh 7 hari belanja dalam 28 hari sebelumnya.');
  else lines.push('',(en?'Estimated cash before ':'Perkiraan kas menjelang ')+o.next+' · '+rp(o.estimate),
    en?'Based on the last 28 complete days. Assumes no new income and excludes future bills.':'Berdasarkan 28 hari penuh terakhir. Tanpa tambahan pemasukan atau tagihan mendatang.');
  return {text:lines.join('\n'),rows:[[button(en?'‹ Back':'‹ Kembali','ai'),button(en?'Hide':'Sembunyikan','home')]]};
}

async function chart(c: Ctx, en: boolean, monthly:boolean) {
  const now = today();
  const end = Date.parse(now + 'T00:00:00Z');
  const count = monthly ? Number(now.slice(-2)) : 7;
  const dates = Array.from({length:count},(_,i) => new Date(end - (count-1-i)*86400000).toISOString().slice(0,10));
  const rows = await fetchAll('transactions','tanggal,tipe,kategori,nominal,currency',c.uid,['tanggal','id'],['tanggal',dates[0]],['tanggal',now]);
  const days = dates.map(() => [0,0]);
  for (const row of rows) {
    const day = dates.indexOf(String(row.tanggal).slice(0,10));
    if (day >= 0 && isFlow(row.kategori) && isIdrTxBot(row)) days[day][row.tipe === 'Pemasukan' ? 0 : 1] += Number(row.nominal);
  }
  const total = (k:number)=>days.reduce((sum,pair)=>sum+pair[k],0);
  const caption = [dates[0]+' → '+now+' · IDR',
    (en?'🟢 Income · ':'🟢 Masuk · ')+rp(total(0)),(en?'🔴 Expenses · ':'🔴 Keluar · ')+rp(total(1)),
    ...(monthly ? [en?'One pair per day, oldest first.':'Sepasang batang per hari, dari tanggal terlama.'] :
      days.map(([a,b],i) => dates[i].slice(5) + '   ' + rp(a) + ' / ' + rp(b)))].join('\n');
  const form = new FormData();
  form.set('chat_id',String(c.chat));
  form.set('caption',caption);
  form.set('protect_content','true');
  form.set('photo',await cashChart(days),'mykeuguech.png');
  const token = c.token ?? TOKEN;
  const result = await telegramFetch('https://api.telegram.org/bot' + token + '/sendPhoto',{method:'POST',body:form,signal:AbortSignal.timeout(12000)},'sendPhoto');
  if (!result.ok) await sendWithToken(token,c.chat,caption);
}

async function historyDay(c: Ctx,date: string,en: boolean): Promise<Panel> {
  const {data,error} = await sb.from('transactions').select('kategori,tipe,nominal,currency')
    .eq('user_id',c.uid).eq('tanggal',date).order('id').limit(13);
  if (error) throw error;
  const lines = (data ?? []).slice(0,12).map(t => (t.tipe === 'Pemasukan' ? '🟢 ' : '🔴 ') +
    esc(String(t.kategori).slice(0,30)) + ' · ' + moneyBot(Number(t.nominal),t.currency));
  if (!lines.length) lines.push(en ? 'No transactions.' : 'Belum ada transaksi.');
  if ((data ?? []).length > 12) lines.push(en ? 'More in the app.' : 'Selengkapnya di aplikasi.');
  return {text:['📆 ' + date,...lines].join('\n'),rows:[[button(en ? '‹ Calendar' : '‹ Kalender','cal:' + date.slice(0,7)),button(en ? 'Hide' : 'Sembunyikan','home')]]};
}

// Privacy applies to interactive requests, including commands and old keyboards.
// Scheduled opt-in notices have separate permissions in reminder settings.
export async function privatePanel(c:Ctx, key:string):Promise<boolean> {
  const {data,error} = await sb.from('settings').select('value').eq('user_id',c.uid)
    .eq('key','telegramPrivatePanel').maybeSingle();
  if (error) throw error;
  // Mode privat hanya bisa dimatikan di aplikasi. Callback privacy-off lama
  // atau palsu tidak menulis apa pun; bila privat aktif, panel tetap terkunci.
  if (key === 'privacy-on') {
    await setSetting(c.uid,'telegramPrivatePanel','1');
    return true;
  }
  return data?.value === '1';
}

export async function navigate(c: Ctx,key: string,messageId?: number) {
  if (key === 'noop') return;
  switch (key) {
    case 'alerts': return handlePengingat(c,'');
    case 'budget': return handleBudget(c,'');
    case 'repeat': return handleRecurring(c,'');
    case 'cats': return handleKategori(c,'');
    case 'month': return handleBulan(c);
  }
  const en = await language(c.uid,key);
  if (key === 'chart' || key === 'monthly') return chart(c,en,key === 'monthly');
  const view = key === 'income' || key === 'expense' || key.startsWith('w:') || key.startsWith('edit:')
    ? await wizard(c,key,en)
    : key === 'outlook' ? await trendPanel(c,en)
    : ['balance','summary','today','tips'].includes(key) ? await summary(c,key,en)
    : /^day:20\d\d-\d\d-\d\d$/.test(key) && isValidCalendarDate(key.slice(4)) ? await historyDay(c,key.slice(4),en)
    : panel(key,en,today());
  if (!view) return;
  const markup = {inline_keyboard:view.rows};
  const token = c.token ?? TOKEN;
  if (messageId && await tgWithToken(token,'editMessageText',{chat_id:c.chat,message_id:messageId,
    text:view.text,parse_mode:'HTML',reply_markup:markup})) return;
  await sendWithToken(token,c.chat,view.text,markup);
}
