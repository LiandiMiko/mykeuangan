// Gelombang 7 · audit v3.30-3.42 sisi bot Telegram:
// S1 mode privat hanya dimatikan di aplikasi, Q-20 paritas tagihan kredit
// dengan web, Q-24 grup arsip di balances(), Q-22 nama arsip ditolak,
// Q-21 pengingat jatuh tempo utang terarsip dilewati.
const test = require('node:test');
const assert = require('node:assert/strict');
const {stripTypeScriptTypes} = require('node:module');
const vm = require('node:vm');
const fs = require('node:fs');
const web = require('../web/finance-analysis-core.js');

const read = name => fs.readFileSync('supabase/functions/telegram-bot/'+name+'.ts','utf8');
function load(name, deps = {}) {
  const code = stripTypeScriptTypes(read(name)).replace(/^import [^;]+;/gm,'').replace(/^export /gm,'');
  const ctx = vm.createContext({console, ...deps});
  vm.runInContext(code, ctx);
  return key => vm.runInContext(key, ctx);
}
const core = load('core',{Deno:{env:{get:()=>''}},createClient:()=>({}),supabaseSecretKey:()=>'x'});
const coreDeps = Object.fromEntries(['balances','isPiutang','isUtang','isIdrTxBot','isIdrCurrency','normCurrency',
  'esc','rp','moneyBot','parseNominal','validateNominal'].map(k => [k, core(k)]));
const plain = v => JSON.parse(JSON.stringify(v));

// Query builder palsu: mencatat filter dan mengembalikan baris yang lolos.
function fakeSb(tables, log = []) {
  return {from(table){
    const filters = [];
    let limit = Infinity;
    const q = {
      select(){return q;}, eq(k,v){filters.push(r=>r[k]===v);return q;},
      in(k,vs){filters.push(r=>vs.includes(r[k]));return q;},
      ilike(k,p){const re=new RegExp('^'+p.replace(/[.*+?^${}()|[\]]/g,'\\$&').replace(/\\\\([%_\\])/g,'$1').replace(/%/g,'.*')+'$','i');
        filters.push(r=>re.test(String(r[k])));return q;},
      limit(n){limit=n;return q;},
      upsert(row){log.push({table,upsert:row});return Promise.resolve({error:null});},
      then(res,rej){
        const rows=(tables[table]??[]).filter(r=>filters.every(f=>f(r))).slice(0,limit);
        return Promise.resolve({data:rows,error:null}).then(res,rej);
      },
    };
    return q;
  }};
}

/* ---------------- S1 ---------------- */
test('S1: callback privacy-off saat privat aktif tidak menulis settings dan tetap terkunci', async () => {
  const writes = [];
  const q = {select(){return q;},eq(){return q;},maybeSingle:async()=>({data:{value:'1'},error:null})};
  const nav = load('navigation',{sb:{from(){return q;}},setSetting:async(...a)=>writes.push(a)});
  const privatePanel = nav('privatePanel');
  assert.equal(await privatePanel({uid:'u1',chat:1},'privacy-off'),true,'tetap terkunci');
  assert.equal(writes.length,0,'tidak ada tulis telegramPrivatePanel');
  assert.equal(await privatePanel({uid:'u1',chat:1},'privacy-on'),true);
  assert.deepEqual(plain(writes),[['u1','telegramPrivatePanel','1']],'privacy-on dari chat tetap boleh');
});

test('S1: panel locked dan unlock tidak menawarkan privacy-off, mengarah ke Pengaturan aplikasi', () => {
  const panel = load('menu')('panel');
  for (const en of [false,true]) {
    for (const key of ['locked','unlock']) {
      const view = panel(key,en,'2026-12-31');
      const buttons = view.rows.flat();
      assert.ok(buttons.every(b=>b.callback_data!=='mk:privacy-off'),key);
      assert.ok(buttons.some(b=>b.web_app?.url.endsWith('?mkView=settings')),key+' punya tombol Pengaturan');
      assert.ok(view.text.includes(en ? "Turn off private mode in the app's Settings." : 'Matikan mode privat di Pengaturan aplikasi.'),key);
    }
  }
});

/* ---------------- Q-20 ---------------- */
const WALLETS = [
  {id:'bca',name:'BCA',kind:'bank',currency:'IDR',opening:1000000},
  {id:'cash',name:'Tunai',kind:'cash',currency:'IDR',opening:200000},
  {id:'spl',name:'SPayLater',kind:'paylater',currency:'IDR',opening:0},
  {id:'cc',name:'Kartu',kind:'credit_card',currency:'IDR',opening:0},
  {id:'cc2',name:'Kartu Lebih Bayar',kind:'Credit_Card',currency:'IDR',opening:50000},
  {id:'ccusd',name:'Card USD',kind:'credit_card',currency:'USD',opening:0},
];
const TXS = [
  {tanggal:'2026-12-01',tipe:'Pemasukan',kategori:'Gaji',nominal:5000000,wallet:'bca',currency:'IDR'},
  {tanggal:'2026-12-05',tipe:'Pengeluaran',kategori:'Makanan',nominal:300000,wallet:'spl',currency:'IDR'},
  {tanggal:'2026-12-06',tipe:'Pengeluaran',kategori:'Belanja',nominal:700000,wallet:'cc',currency:'IDR'},
  {tanggal:'2026-12-07',tipe:'Pemasukan',kategori:'UtangPerson - Budi',nominal:500000,wallet:'bca',currency:'IDR'},
  {tanggal:'2026-12-08',tipe:'Pengeluaran',kategori:'Piutang - Sari',nominal:100000,wallet:'cash',currency:'IDR'},
  {tanggal:'2026-12-09',tipe:'Pengeluaran',kategori:'Utang#U: Joko',nominal:50000,wallet:'bca',currency:'IDR'},
  {tanggal:'2026-12-10',tipe:'Pengeluaran',kategori:'Langganan',nominal:20,wallet:'ccusd',currency:'USD'},
];
const TRANSFERS = [{from:'bca',to:'spl',nominal:100000,fee:0}];

function webTotals() {
  const wallets = WALLETS.map(w=>({id:w.id,name:w.name,kind:w.kind,currency:w.currency,openingBalance:w.opening}));
  const txs = TXS.map(t=>({tanggal:t.tanggal,tipe:t.tipe,kategori:t.kategori,nominal:t.nominal,walletId:t.wallet,currency:t.currency}));
  const transfers = TRANSFERS.map(x=>({fromWallet:x.from,toWallet:x.to,nominal:x.nominal,fee:x.fee}));
  const h = web.headlineTotals(web.aggregateWalletAndPeriodFlows(txs,wallets,transfers,'2026-12',1),0);
  return {kas:h.saldoKas,utang:h.utangTotal,piutang:h.piutangTotal,net:h.netWorth};
}
function loadWallets(extra = {}) {
  const tables = {
    transactions: TXS.map(t=>({tanggal:t.tanggal,tipe:t.tipe,kategori:t.kategori,nominal:t.nominal,wallet_id:t.wallet,currency:t.currency})),
    assets: [],
    wallets: WALLETS.map((w,i)=>({id:w.id,name:w.name,kind:w.kind,currency:w.currency,opening_balance:w.opening,sort:i})),
    transfers: TRANSFERS.map(x=>({from_wallet:x.from,to_wallet:x.to,nominal:x.nominal,fee:x.fee,to_nominal:null})),
  };
  return load('wallets',{...coreDeps,fetchAll:async t=>structuredClone(tables[t]),getSettings:async()=>({}),...extra});
}

test('Q-20: kas, utang dan kekayaan bersih bot sama dengan web untuk tagihan kredit', async () => {
  const {b} = await loadWallets()('loadMoney')('u1');
  const w = webTotals();
  assert.equal(w.utang,500000+900000,'web: utang Budi + tagihan SPayLater 200rb + kartu 700rb');
  assert.deepEqual({kas:b.kas,utang:b.utang,piutang:b.piutang,net:b.net},w);
});

test('Q-20: kekayaan bersih tidak bergeser oleh pemindahan tagihan', async () => {
  const m = await loadWallets()('loadMoney')('u1');
  const raw = [...m.bal.entries()].filter(([id])=>id!=='ccusd').reduce((a,[,v])=>a+v,0);
  assert.equal(m.b.net, raw + m.b.piutang - (m.b.utang - 900000));
  assert.equal(m.b.kas - raw, 900000);
});

/* ---------------- Q-24 ---------------- */
test('Q-24: balances() grup arsip Utang#A, Utang#U, Piutang#P hanya menggeser kas', () => {
  const balances = core('balances');
  const tx = (kategori,tipe,nominal) => ({kategori,tipe,nominal,currency:'IDR'});
  const cases = [
    [tx('Utang#A: Kredivo','Pengeluaran',40000),{kas:-40000,utang:0,piutang:0}],
    [tx('Utang#A: Kredivo','Pemasukan',40000),{kas:0,utang:0,piutang:0}],
    [tx('Utang#U: Joko','Pengeluaran',50000),{kas:-50000,utang:0,piutang:0}],
    [tx('Utang#U: Joko','Pemasukan',50000),{kas:0,utang:0,piutang:0}],
    [tx('Piutang#P: Sari','Pengeluaran',30000),{kas:-30000,utang:0,piutang:0}],
    [tx('Piutang#P: Sari','Pemasukan',30000),{kas:30000,utang:0,piutang:0}],
  ];
  for (const [t,expected] of cases) {
    const b = balances([t],[]);
    assert.deepEqual({kas:b.kas,utang:b.utang,piutang:b.piutang},expected,t.kategori+' '+t.tipe);
    const w = web.aggregateWalletAndPeriodFlows([{...t,tanggal:'2026-12-01'}],[],[],'2026-12',1);
    assert.deepEqual({kas:w.walletsTotal,utang:w.utangTotal,piutang:w.piutangTotal},expected,'paritas web '+t.kategori);
  }
});

/* ---------------- Q-22 ---------------- */
async function debt(arg, kind, rows) {
  const sent = [], saved = [], log = [];
  const mod = loadWallets({
    sb:fakeSb({transactions:rows},log), send:async(_c,text)=>sent.push(text), mainKb:()=>null,
    saveTx:async(_c,p)=>saved.push(p), today:()=>'2026-12-31', NO_IDR_WALLET_MSG:'x',
  });
  await mod('handleDebtCommand')({uid:'u1',chat:1},arg,kind);
  return {sent,saved,log};
}

test('Q-22: /utang pinjam dengan nama arsip ditolak (ID+EN), tanpa entitas dan transaksi baru', async () => {
  const archived = [{user_id:'u1',kategori:'Utang#U: Budi'},{user_id:'u2',kategori:'Utang#U: Rina'}];
  const r = await debt('pinjam budi 500rb','utang',archived);
  assert.equal(r.saved.length,0);
  assert.equal(r.log.length,0,'entitas tidak dibuat');
  assert.match(r.sent[0],/arsip/);
  assert.match(r.sent[0],/archive/);
  const p = await debt('beri Sari 100rb','piutang',[{user_id:'u1',kategori:'Piutang#P: Sari'}]);
  assert.equal(p.saved.length,0);
  const other = await debt('pinjam Rina 100rb','utang',archived);
  assert.equal(other.saved.length,1,'arsip akun lain tidak menghalangi');
  const fresh = await debt('pinjam Budi_ 100rb','utang',archived);
  assert.equal(fresh.saved.length,1,'garis bawah bukan wildcard');
});

/* ---------------- Q-21 ---------------- */
function loadReminders(tables) {
  const pure = load('reminders');
  return load('reminders-bot',{
    sb:fakeSb(tables), fetchAll:async()=>[], parseSettingsJson:v=>JSON.parse(v||'{}'),
    isValidIsoDay:pure('isValidIsoDay'), daysBetweenIso:pure('daysBetweenIso'), addDaysIso:pure('addDaysIso'),
  });
}

test('Q-21: pengingat H-3/H-1 melewati utang terarsip tanpa entitas aktif', async () => {
  const tables = {
    transactions:[{user_id:'u1',kategori:'Utang#U: Joko'},{user_id:'u1',kategori:'Utang#A: Kredivo'}],
    entities:[{user_id:'u1',grp:'UtangApp',name:'Kredivo'},{user_id:'u1',grp:'UtangPerson',name:'Sari'}],
  };
  const billDueItems = loadReminders(tables)('billDueItems');
  const items = await billDueItems('u1','2026-12-28',{debtDueDates:JSON.stringify({
    'UtangPerson::Joko':'2026-12-31', 'UtangApp::Kredivo':'2026-12-29', 'UtangPerson::Sari':'2026-12-31',
  })});
  assert.deepEqual(plain(items.map(i=>i.sourceKey).sort()),['debt:UtangApp::Kredivo','debt:UtangPerson::Sari']);
});
