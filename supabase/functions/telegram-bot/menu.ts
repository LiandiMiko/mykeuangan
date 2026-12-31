// Static callback IDs only. No account, amount, URL or free-form input in callback_data.
export const app = 'https://liandimiko.github.io/mykeuangan/';
export type Button = { text: string; callback_data?: string; web_app?: { url: string }; url?: string };
export type Panel = { text: string; rows: Button[][] };
export const button = (text: string, key: string): Button => ({ text, callback_data: 'mk:' + key });
const web = (text: string, view: string): Button => ({ text, web_app: { url: app + '?mkView=' + view } });

export function calendar(month: string, en: boolean): Button[][] {
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) return [];
  const [y, m] = month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const offset = (first.getUTCDay() + 6) % 7;
  const rows = [(en ? 'Mo Tu We Th Fr Sa Su' : 'Sn Sl Rb Km Jm Sb Mg').split(' ').map(x => button(x,'noop'))];
  for (let i = 0; i < offset + count; i += 7) {
    rows.push(Array.from({length:7}, (_, j) => {
      const d = i + j - offset + 1;
      return d < 1 || d > count ? button('·','noop') : button(String(d),'day:' + month + '-' + String(d).padStart(2,'0'));
    }));
  }
  const move = (delta: number) => 'cal:' + new Date(Date.UTC(y,m - 1 + delta,1)).toISOString().slice(0,7);
  rows.push([button('‹',month === '2000-01' ? 'noop' : move(-1)),button(month,'noop'),button('›',month === '2099-12' ? 'noop' : move(1))]);
  return rows;
}

export function panel(key: string, en: boolean, date: string): Panel {
  const l = (id: string, english: string) => en ? english : id;
  const b = (key: string, id: string, english: string) => button(l(id,english),key);
  const home = b('home','🏠 Beranda','🏠 Home');
  const help = b('help','❓ Bantuan','❓ Help');
  const photo = b('photo','📷 Pindai struk','📷 Scan receipt');
  const voice = b('voice','🎙 Pesan suara','🎙 Voice note');
  const transfer = b('transfer','🔄 Transfer','🔄 Transfer');
  const tarik = b('cash','🏧 Tarik tunai','🏧 Withdraw');
  const cal = b('cal:' + date.slice(0,7),'📆 Pilih tanggal','📆 Pick a date');
  const mini = web(l('📱 Buka aplikasi','📱 Open app'),'dashboard');
  const settings = web(l('⚙️ Pengaturan','⚙️ Settings'),'settings');
  const sub = (text: string, rows: Button[][], parent = 'home'): Panel => ({
    text, rows: [...rows, parent === 'home' ? [home] : [b(parent,'‹ Kembali','‹ Back'),home]]
  });
  const tips: Record<string,[string,string,string]> = {
    transfer:['add',l('Ketik dompet asal, tujuan, dan jumlah','Enter source, destination and amount'),'/transfer bca cash 200rb'],
    cash:['add',l('Ketik jumlah penarikan','Enter the withdrawal amount'),'/tarik 500rb'],
    debt:['add',l('Catat pinjaman','Record a loan'),'/utang pinjam Budi 500rb'],
    credit:['add',l('Catat piutang','Record money lent'),'/piutang beri Andi 300rb'],
    photo:['add',l('Kirim foto struk yang jelas. Periksa hasil sebelum menyimpan.','Send a clear receipt photo. Review before saving.'),''],
    voice:['add',l('Kirim pesan suara dalam bahasa Indonesia. Sebutkan barang dan harga.','Send an Indonesian voice note with the item and price.'),'kopi 25 ribu'],
    find:['history',l('Cari dengan kata kunci','Search by keyword'),'/cari laundry']
  };
  if (Object.hasOwn(tips,key)) {
    const [parent,label,sample] = tips[key];
    return sub(label + (sample ? '\n\n<code>' + sample + '</code>' + (['income','expense','transfer','cash','debt','credit'].includes(key) ? l('\nPerintah ini langsung mencatat setelah validasi.','\nThis command saves immediately after validation.') : '') : ''),[],parent);
  }
  if (key.startsWith('cal:')) {
    const rows = calendar(key.slice(4),en);
    if (rows.length) return sub(l('📆 Pilih tanggal transaksi','📆 Pick a transaction date'),rows,'history');
  }
  switch (key) {
    case 'add': return sub(l('➕ <b>Catat transaksi</b>\nKetik langsung, misalnya <i>kopi 25rb</i>, atau pilih panduan.','➕ <b>Record a transaction</b>\nType <i>kopi 25rb</i> or choose a guide.'),[
      [b('income','🟢 Pemasukan','🟢 Income'),b('expense','🔴 Pengeluaran','🔴 Expense')],
      [transfer,tarik],[b('debt','Utang','Borrow'),b('credit','Piutang','Lend')],[photo,voice]]);
    case 'wallet': return sub(l('💰 <b>Dompet</b> · Nominal disembunyikan','💰 <b>Wallets</b> · Amounts hidden'),[
      [b('balance','👁 Lihat saldo','👁 Show balances')],[transfer,tarik],[b('history','📜 Riwayat','📜 History')]]);
    case 'history': return sub(l('📜 <b>Riwayat</b>','📜 <b>History</b>'),[
      [b('month','Bulan ini','This month'),cal],[b('find','🔎 Cari','🔎 Search'),web(l('Kelola histori','Manage history'),'histori')]]);
    case 'plan': return sub(l('🎯 <b>Anggaran</b>','🎯 <b>Budget</b>'),[
      [b('budget','📈 Pemakaian','📈 Usage'),b('repeat','🔄 Transaksi rutin','🔄 Recurring')],
      [web(l('🎯 Target','🎯 Goals'),'budgeting')]]);
    case 'analysis': return sub(l('Ketik /insight untuk menganalisis ringkasan keuangan dengan Gemini. Perintah ini memakai kuota AI.','Type /insight to analyze your financial summary with Gemini. This uses AI quota.'),[],'ai');
    case 'ai': return sub(l('🤖 <b>Asisten AI</b>\nAnalisis memakai kuota AI. Tips dihitung lokal.','🤖 <b>AI assistant</b>\nAnalysis uses AI quota. Tips are calculated locally.'),[
      [b('analysis','Analisis','Analysis'),b('tips','Tips hemat','Saving tips')],
      [b('outlook','Pola & estimasi','Trends & outlook'),b('monthly','Grafik bulan ini','Monthly chart')],[photo,voice],
      [web(l('Tinjau target','Review goals'),'budgeting')]]);
    case 'more': return sub(l('⚙️ <b>Lainnya</b>','⚙️ <b>More</b>'),[
      [b('cats','🏷 Kategori','🏷 Categories'),web(l('📈 Investasi','📈 Investments'),'aset')],
      [settings,b('lang','🌐 Bahasa','🌐 Language')],
      [b('privacy','🔒 Privasi','🔒 Privacy'),help],[mini],[{text:l('Buka di browser','Open in browser'),url:app}]]);
    case 'privacy': return sub(l('🔒 Mode privat membatasi balasan interaktif. Pesan lama dan notifikasi terjadwal tetap terlihat.','🔒 Private mode limits interactive replies. Existing messages and scheduled notifications remain visible.'),[[b('privacy-on','Aktifkan','Enable')]],'more');
    case 'locked': return {text:l('🔒 Mode privat aktif. Buka aplikasi untuk melihat data. Pesan lama dan notifikasi tetap terlihat.\nMatikan mode privat di Pengaturan aplikasi.','🔒 Private mode is on. Open the app to see your data. Existing messages and notifications remain visible.\nTurn off private mode in the app\'s Settings.'),rows:[[mini],[settings]]};
    case 'unlock': return {text:l('Matikan mode privat di Pengaturan aplikasi.','Turn off private mode in the app\'s Settings.'),rows:[[settings],[b('home','Batal','Cancel')]]};
    case 'lang': return sub(l('Bahasa menu bot','Bot menu language'),[[button('🇮🇩 Indonesia','id'),button('🇬🇧 English','en')]],'more');
    case 'help': return sub(l('💚 <b>Mulai di sini</b>\n1. Ketik <i>kopi 25rb</i>.\n2. Periksa kategori dan dompet.\n3. Konfirmasi untuk menyimpan.\n\n/menu membuka beranda. /status dan /saldo menampilkan nominal di chat.','💚 <b>Get started</b>\n1. Type <i>kopi 25rb</i>.\n2. Check category and wallet.\n3. Confirm to save.\n\n/menu opens home. /status and /saldo show amounts in chat.'),[[b('add','➕ Catat','➕ Record'),mini]],'more');
    default: return {text:l('💚 <b>MyKeuGuech</b>\nKetik <i>kopi 25rb</i> atau pilih menu.\n🔒 Nominal disembunyikan di beranda.','💚 <b>MyKeuGuech</b>\nType <i>kopi 25rb</i> or choose a menu.\n🔒 Amounts are hidden on home.'),rows:[
      [b('add','➕ Catat','➕ Record'),b('wallet','💰 Dompet','💰 Wallets')],
      [b('summary','📊 Ringkasan','📊 Summary'),b('history','📜 Riwayat','📜 History')],
      [b('plan','🎯 Anggaran','🎯 Budget'),b('ai','🤖 Asisten AI','🤖 AI assistant')],
      [b('alerts','🔔 Pengingat','🔔 Reminders'),b('more','☰ Lainnya','☰ More')]]};
  }
}
