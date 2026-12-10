// Tambalan audit penantang PR #83 (10 Des 2026): K-1 kritis
// kebocoran legacy antar akun + S-1..S-5 + ringan R-2/R-6/R-7.
// K-1 diuji lewat URUTAN LOGIN ASLI finishLogin ->
// switchQueueIdentity -> renderQuickTemplates (bukan menyetel
// mk_last_user_id manual lalu langsung migrasi, yang dulu memberi
// rasa aman palsu karena finishLogin menimpa identitas itu).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const FinancePro = require('../web/finance-pro.js');
const R = require('../supabase/functions/telegram-bot/reminders.ts');
const authJs = fs.readFileSync('web/supabase-auth.js', 'utf8');
const quickJs = fs.readFileSync('web/ui-pro-quick.js', 'utf8');
const read = (p) => fs.readFileSync(p, 'utf8');
const tick = () => new Promise((r) => setImmediate(r));

function fakeEl() {
  return {
    innerHTML: '', textContent: '', value: '', checked: false, open: false,
    dataset: {}, options: [], style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {}, addEventListener() {}, removeEventListener() {},
    appendChild() {}, remove() {}, focus() {}, dispatchEvent() { return true; }
  };
}

// Satu sandbox = satu perangkat: supabase-auth + ui-pro-quick
// berbagi localStorage yang sama, seperti di aplikasi asli.
function loadDevice(initialStorage, dbOverrides = {}) {
  const storage = new Map(Object.entries(initialStorage || {}));
  const els = {};
  const calls = [];
  const chain = (result) => {
    const q = {
      select: () => q, eq: () => q, is: () => q, order: () => q,
      limit: () => q, update: () => q,
      maybeSingle: async () => result
    };
    return q;
  };
  const sandbox = {
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: (cb) => cb(),
    Event: class { constructor(type) { this.type = type; } },
    navigator: { onLine: true },
    location: { reload() {}, origin: 'https://example.test', pathname: '/' },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
      key: (i) => [...storage.keys()][i] ?? null,
      get length() { return storage.size; }
    },
    sessionStorage: {
      getItem: () => null, setItem() {}, removeItem() {}
    },
    document: {
      hidden: false,
      body: { appendChild(el) { els.__toast = el; } },
      createElement: () => fakeEl(),
      getElementById: (id) => els[id] || (els[id] = fakeEl()),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {}, removeEventListener() {}
    },
    addEventListener() {},
    DB: Object.assign({
      transactions: [], wallets: [{ id: 'w1', name: 'BCA' }],
      categories: { pemasukan: ['Gaji'], pengeluaran: ['Makanan', 'Transport', 'Lainnya'] },
      quickTemplates: [], categoryRules: [],
      currentPeriod: '2026-12', primaryBankWalletId: 'w1'
    }, dbOverrides),
    FinancePro,
    Swal: {
      fire: async () => ({ isConfirmed: false }),
      close() {}, showValidationMessage() {}
    },
    callServer: async (fn, ...args) => {
      calls.push([fn, ...args]);
      if (fn === 'api_saveQuickTemplates') return { quickTemplates: args[0] };
      if (fn === 'api_saveCategoryRules') return { categoryRules: args[0] };
      if (fn === 'api_addTransaction') return { transaction: { id: 'tx-baru', ...args[0] } };
      return {};
    },
    refreshFromServer: async () => {},
    formatRupiah: (n) => 'Rp' + Number(n).toLocaleString('id-ID'),
    formatShortIDR: (n) => String(n),
    escapeHtmlJS: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'),
    renderHtml: (el, html) => { el.innerHTML = html; },
    renderSelectOptions: (el, list, _x, sel) => {
      el.options = list.map((v) => ({ value: v }));
      el.value = sel || list[0] || '';
    },
    walletOptions: () => '',
    formatNominalInputValue: (n) => String(n),
    parseFormattedNominal: (v) => Number(String(v).replace(/\D/g, '')) || 0,
    bindNominalInputs: () => {},
    getSwalClass: () => '',
    showActionError: (e) => { sandbox.__actionError = e; },
    cycleOfDate: () => '2026-12',
    localToday: () => '2026-12-10',
    t: (k) => k,
    mkActionAttrs: (action, args) =>
      `data-action="${action}" data-args='${JSON.stringify(args)}'`,
    isDataReady: true
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.__mkSb = {
    sb: {
      from: (table) => chain(table === 'profiles'
        ? { data: { display_name: 'Pengguna', role: 'user', status: 'active' }, error: null }
        : { data: null, error: null }),
      rpc: async () => ({ error: null }),
      auth: {
        signOut: async () => ({ error: null }),
        getUser: async () => ({ data: { user: null }, error: null }),
        getSession: async () => ({ data: { session: null }, error: null }),
        onAuthStateChange: () => {}
      }
    },
    fail: (error) => { if (error) throw error; },
    resolveReady: () => {},
    showCoreNotice: async () => {}
  };
  vm.createContext(sandbox);
  vm.runInContext(authJs, sandbox);
  vm.runInContext(quickJs, sandbox);
  return { sandbox, storage, calls, els };
}

const LEGACY_TPL = JSON.stringify([
  { label: 'Kopi A', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 20000, walletId: 'w1' }
]);
const LEGACY_RULES = JSON.stringify([
  { keyword: 'boba|kopi', category: 'Makanan', tipe: 'Pengeluaran' }
]);
const session = (id) => ({ user: { id, email: id + '@example.com' } });

test('K-1: login asli A(legacy)->B tanpa logout: template+aturan A dihapus, tidak dimigrasi ke B', async () => {
  const dev = loadDevice({
    mk_last_user_id: 'user-a',
    mk_quick_templates_v1: LEGACY_TPL,
    mk_autocat_rules_v1: LEGACY_RULES
  });
  await dev.sandbox.__mkAuthTest.finishLogin(session('user-b'));
  assert.equal(dev.sandbox.__mkAuthUserId, 'user-b');
  assert.equal(dev.storage.get('mk_last_user_id'), 'user-b');
  assert.equal(dev.storage.has('mk_quick_templates_v1'), false,
    'template legacy A sudah dihapus di titik pergantian identitas');
  assert.equal(dev.storage.has('mk_autocat_rules_v1'), false,
    'aturan legacy A sudah dihapus di titik pergantian identitas');
  dev.sandbox.renderQuickTemplates();
  await tick(); await tick();
  assert.deepEqual(dev.calls, [],
    'tidak ada migrasi template/aturan A ke settings akun B');
});

test('K-1: login asli A->A (pemilik sama): legacy tetap dimigrasi ke akunnya', async () => {
  const dev = loadDevice({
    mk_last_user_id: 'user-a',
    mk_quick_templates_v1: LEGACY_TPL,
    mk_autocat_rules_v1: LEGACY_RULES
  });
  await dev.sandbox.__mkAuthTest.finishLogin(session('user-a'));
  assert.equal(dev.storage.has('mk_quick_templates_v1'), true,
    'pemilik sama: kunci legacy dipertahankan untuk migrasi');
  dev.sandbox.renderQuickTemplates();
  await tick(); await tick();
  const fns = dev.calls.map((c) => c[0]).sort();
  assert.deepEqual(fns, ['api_saveCategoryRules', 'api_saveQuickTemplates'],
    'template DAN aturan termigrasi ke settings akun pemilik');
  assert.equal(dev.calls.find((c) => c[0] === 'api_saveQuickTemplates')[1][0].label, 'Kopi A');
  assert.equal(dev.storage.has('mk_quick_templates_v1'), false, 'kunci lama dibersihkan sesudah migrasi');
  assert.equal(dev.storage.has('mk_autocat_rules_v1'), false);
});

test('K-1: pemilik legacy tidak diketahui (mk_last_user_id kosong): dihapus, tidak dimigrasi', async () => {
  const dev = loadDevice({
    mk_quick_templates_v1: LEGACY_TPL,
    mk_autocat_rules_v1: LEGACY_RULES
  });
  await dev.sandbox.__mkAuthTest.finishLogin(session('user-b'));
  assert.equal(dev.storage.has('mk_quick_templates_v1'), false);
  assert.equal(dev.storage.has('mk_autocat_rules_v1'), false);
  dev.sandbox.renderQuickTemplates();
  await tick(); await tick();
  assert.deepEqual(dev.calls, []);
});

test('S-3: template dompet hilang membuka form terisi+peringatan, tidak mencatat', async () => {
  const dev = loadDevice({}, {
    quickTemplates: [{
      id: 'tpl-x', label: 'Kopi e-wallet', tipe: 'Pengeluaran',
      kategori: 'Makanan', nominal: 25000, keterangan: 'Kopi',
      walletId: 'dompet-sudah-dihapus', pinned: true
    }]
  });
  let opened = null;
  dev.sandbox.openForm = (tipe) => { opened = tipe; };
  dev.els.tr_kategori = Object.assign(fakeEl(), { options: [{ value: 'Makanan' }] });
  dev.els.tr_wallet = fakeEl();
  dev.els.tr_keterangan = fakeEl();
  dev.els.tr_nominal = fakeEl();
  dev.els.trRuleMarker = fakeEl();
  dev.sandbox.renderQuickTemplates();
  await dev.sandbox.applyQuickTemplate(0);
  assert.equal(opened, 'Pengeluaran', 'form dibuka, bukan catat diam-diam ke dompet utama');
  assert.equal(dev.calls.length, 0, 'tidak ada transaksi tercatat sebelum pilihan+Simpan pengguna');
  assert.equal(dev.els.tr_nominal.value, '25000', 'nominal ikut terisi untuk diperiksa');
  assert.match(dev.els.trRuleMarker.textContent, /Dompet template sudah tidak ada/,
    'peringatan tampil di form SEBELUM tercatat');
  assert.match(dev.els.trRuleMarker.textContent, /Belum ada yang tercatat/);
});

test('S-4: chip saran berlabel Saran+putus-putus+nominal; saran besar lewat form, saran kecil 1-ketuk', async () => {
  const txs = [
    { tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 1600000, keterangan: 'Belanja bulanan', walletId: 'w1', tanggal: '2026-11-10' },
    { tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 1600000, keterangan: 'Belanja bulanan', walletId: 'w1', tanggal: '2026-12-09' },
    { tipe: 'Pengeluaran', kategori: 'Transport', nominal: 50000, keterangan: 'Parkir', walletId: 'w1', tanggal: '2026-12-08' },
    { tipe: 'Pengeluaran', kategori: 'Transport', nominal: 50000, keterangan: 'Parkir', walletId: 'w1', tanggal: '2026-12-09' }
  ];
  const dev = loadDevice({}, { transactions: txs });
  let opened = null;
  dev.sandbox.openForm = (tipe) => { opened = tipe; };
  dev.els.tr_kategori = Object.assign(fakeEl(), { options: [{ value: 'Makanan' }, { value: 'Transport' }] });
  dev.els.tr_wallet = fakeEl();
  dev.els.tr_keterangan = fakeEl();
  dev.els.tr_nominal = fakeEl();
  dev.els.trRuleMarker = fakeEl();
  dev.sandbox.renderQuickTemplates();
  const html = dev.els.quickTemplateChips.innerHTML;
  assert.match(html, /Saran: Belanja bulanan · 1600000/,
    'label Saran + nominal terlihat di chip, bukan hanya tooltip');
  assert.match(html, /border-dashed/, 'chip saran bergaris putus-putus, beda dari template');

  // Urutan saran: count sama, nominal terakhir sama-sama terbaru;
  // cari indeks dari label di html tidak cukup — pakai urutan
  // buildFrequentTemplates yang sama dengan render.
  const mined = FinancePro.buildFrequentTemplates(txs, 12)
    .filter((m) => m.count >= 2).slice(0, 4);
  const bigIdx = mined.findIndex((m) => m.nominal >= 500000);
  const smallIdx = mined.findIndex((m) => m.nominal < 500000);
  assert.ok(bigIdx >= 0 && smallIdx >= 0, 'fixture punya saran besar + kecil');

  await dev.sandbox.applyQuickTemplate(bigIdx);
  assert.equal(opened, 'Pengeluaran', 'saran besar membuka form periksa');
  assert.equal(dev.calls.length, 0, 'saran besar tidak tercatat 1-ketuk');
  assert.equal(dev.els.tr_nominal.value, '1600000');
  assert.match(dev.els.trRuleMarker.textContent, /saran dari kebiasaanmu dengan nominal besar/i);

  await dev.sandbox.applyQuickTemplate(smallIdx);
  assert.equal(dev.calls.length, 1, 'saran kecil tetap catat 1-ketuk');
  assert.equal(dev.calls[0][0], 'api_addTransaction');
  assert.equal(dev.calls[0][1].nominal, 50000);
});

test('S-1/S-2: run pengingat per pengguna terisolasi, klaim dilepas hanya gagal pasti, urutan berputar', () => {
  const bot = read('supabase/functions/telegram-bot/reminders-bot.ts');
  const core = read('supabase/functions/telegram-bot/core.ts');
  // try/catch per pengguna + errors terlihat di hasil.
  assert.match(bot, /catch \(e\) \{\s*\n\s*errors\+\+;/, 'kegagalan satu pengguna dicatat, run lanjut');
  assert.match(bot, /errors: number;/);
  // Isi disusun sebelum klaim; klaim sebelum kirim.
  assert.ok(bot.indexOf('loadMoney(uid)') < bot.indexOf('claimDelivery(uid, d.kind'),
    'gagal susun isi tidak menghanguskan klaim');
  assert.ok(bot.indexOf('claimDelivery(uid, d.kind') < bot.indexOf('await send(chatId, text'),
    'klaim tetap sebelum kirim (anti-dobel)');
  // Gagal pasti -> lepas klaim; sent palsu tidak dihitung.
  assert.match(bot, /releaseDelivery\(uid, d\.kind, d\.periodKey\)/);
  assert.match(bot, /if \(delivered > 0\) \{/);
  assert.match(core, /Promise<boolean>/, 'send melaporkan HTTP error Telegram');
  assert.match(core, /return false;/);
  // S-2: urutan rotasi deterministik per tanggal+jam.
  assert.match(bot, /orderReminderCandidates\(/);
  const ids = Array.from({ length: 300 }, (_, i) => 'user-' + i);
  const monday = R.orderReminderCandidates(ids, '2026-12-14:19');
  assert.deepEqual(R.orderReminderCandidates(ids, '2026-12-14:19'), monday,
    'seed sama = urutan sama (run dobel tidak mengacak ulang)');
  assert.equal(new Set(monday).size, 300, 'tidak ada kandidat hilang/dobel');
  const nextMonday = R.orderReminderCandidates(ids, '2026-12-21:19');
  assert.notDeepEqual(nextMonday.slice(0, 200), monday.slice(0, 200),
    'periode berikutnya jendela plafon 200 berputar');
  const behindMonday = monday.slice(200);
  const servedNext = new Set(nextMonday.slice(0, 200));
  assert.ok(behindMonday.some((id) => servedNext.has(id)),
    'pengguna belakang plafon minggu ini masuk jendela minggu depan');
  // Dalam beberapa periode, setiap pengguna pernah masuk jendela.
  const everServed = new Set();
  for (let w = 0; w < 12; w++) {
    const d = new Date(Date.UTC(2026, 11, 14 + w * 7)).toISOString().slice(0, 10);
    for (const id of R.orderReminderCandidates(ids, d + ':19').slice(0, 200)) everServed.add(id);
  }
  assert.equal(everServed.size, 300, 'tidak ada kelaparan permanen dalam 12 periode');
});

test('S-5: landing menyebut hitungan aktivasi default-menyala + opt-out Pengaturan (ID+EN)', () => {
  const landing = read('web/landing.html');
  assert.match(landing, /Hitungan aktivasi anonim, menyala secara bawaan/);
  assert.match(landing, /Pengaturan &rarr; Privasi &rarr; Hitungan Aktivasi Anonim/);
  assert.match(landing, /Kebijakan Privasi<\/a> bagian 7/);
  assert.match(landing, /count anonymous aggregate activation steps by default/);
  assert.match(landing, /turn that counting off anytime in Settings/);
  // Selaras Privasi §7 yang memang mengungkapkannya.
  assert.match(read('web/privacy.html'), /<h2>7\. Hitungan Agregat Anonim \(Bisa Dimatikan\)<\/h2>/);
});

test('R-2/R-6/R-7: basis zakat+ringkasan tanpa transfer/reimburse, pratinjau restore rinci, nyala-semua tanpa haul', () => {
  const income = FinancePro.zakatIncomeFromTransactions([
    { tipe: 'Pemasukan', kategori: 'Gaji', nominal: 10000000, tanggal: '2026-12-05' },
    { tipe: 'Pemasukan', kategori: 'Reimburse', nominal: 5000000, tanggal: '2026-12-06' },
    { tipe: 'Pemasukan', kategori: 'Transfer Masuk', nominal: 9000000, tanggal: '2026-12-07' }
  ], [], { start: '2026-12-01', end: '2026-12-31' });
  assert.equal(income.total, 10000000, 'reimburse/transfer bukan penghasilan zakat');
  assert.equal(income.count, 1);

  const summary = R.computeWeeklySummary({
    today: '2026-12-14', cashBalance: 1000000, cycleEnd: '2026-12-31',
    transactions: [
      { tanggal: '2026-12-09', tipe: 'Pemasukan', kategori: 'Gaji', nominal: 10000000 },
      { tanggal: '2026-12-09', tipe: 'Pemasukan', kategori: 'Transfer Masuk', nominal: 9000000 }
    ]
  });
  assert.equal(summary.income, 10000000, 'ringkasan mingguan tidak menggelembungkan transfer');

  const backupUi = read('web/ui-feat-backup.js');
  assert.match(backupUi, /Pengingat Telegram yang akan menyala dari backup/,
    'jenis pengingat dirinci sebelum konfirmasi restore');

  const on = R.normalizeReminderSettings({}).settings;
  const allNoHaul = R.withKindToggled(on, 'all', true, false);
  assert.equal(allNoHaul.haulTelegram, false,
    'nyala semua tanpa opt-in haul zakat tidak menyalakan kanal haul');
  assert.equal(allNoHaul.weeklySummary, true);
  const allHaul = R.withKindToggled(on, 'all', true, true);
  assert.equal(allHaul.haulTelegram, true, 'opt-in haul menyala: nyala semua ikut menyalakan kanal');
});
