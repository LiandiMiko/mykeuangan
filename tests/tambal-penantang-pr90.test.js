// Tambal penantang PR #90 Gelombang U — tes PERILAKU S1–S4 + ringan.
// Bukan grep: fungsi produksi dijalankan (vm / require) dengan data
// penyesuaian, valas, kategori utang huruf kecil, modul lazy yang
// datang belakangan, dan lazy yang gagal dimuat.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const FA = require('../web/finance-analysis.js');
const FP = require('../web/finance-pro.js');
const WALLETS = [
  { id: 'w-idr', name: 'BCA', currency: 'IDR' },
  { id: 'w-usd', name: 'Wise', currency: 'USD' }
];
const tick = () => new Promise((r) => setImmediate(r));
const tx = (kategori, tipe, nominal, extra = {}) => ({
  id: Math.random().toString(36).slice(2), kategori, tipe, nominal,
  tanggal: '2026-12-15', walletId: 'w-idr', currency: 'IDR', ...extra
});

test('S3 core: isCountableFlowTx menolak penyesuaian/utang/valas, terima arus IDR', () => {
  assert.equal(FA.isCountableFlowTx(tx('Makanan', 'Pengeluaran', 100), WALLETS), true);
  assert.equal(FA.isCountableFlowTx(tx(' Penyesuaian Saldo ', 'Pemasukan', 100), WALLETS), false);
  assert.equal(FA.isCountableFlowTx(tx('utang spinjam', 'Pemasukan', 100), WALLETS), false);
  assert.equal(FA.isCountableFlowTx(tx(' PIUTANG - Budi', 'Pengeluaran', 100), WALLETS), false);
  assert.equal(FA.isCountableFlowTx(tx('Gaji', 'Pemasukan', 100, { currency: 'USD', walletId: 'w-usd' }), WALLETS), false);
  // Snapshot currency kosong -> dompet pemiliknya yang menentukan.
  assert.equal(FA.isCountableFlowTx(tx('Gaji', 'Pemasukan', 100, { currency: '', walletId: 'w-usd' }), WALLETS), false);
  assert.equal(FA.isCountableFlowTx(tx('Gaji', 'Pemasukan', 100, { currency: '', walletId: 'w-idr' }), WALLETS), true);
});

test('S3 finance-pro: computePeriodIncome abaikan penyesuaian + valas + utang kecil', () => {
  const rows = [
    tx('Gaji', 'Pemasukan', 1000),
    tx('Penyesuaian Saldo', 'Pemasukan', 500),
    tx('utang spinjam', 'Pemasukan', 300),
    tx('Gaji USD', 'Pemasukan', 200, { currency: 'USD', walletId: 'w-usd' }),
    tx('Bonus', 'Pemasukan', 50, { currency: '', walletId: 'w-usd' }),
    tx('Makanan', 'Pengeluaran', 100)
  ];
  assert.equal(FP.computePeriodIncome(rows, '2026-12', 1, FA, WALLETS), 1000);
  const recap = FP.computeAnnualRecap(rows, [], '2026', 1, FA, WALLETS);
  assert.equal(recap.totalIncome, 1000, 'rekap tahunan satu sumber dengan computePeriodIncome');
});

function loadDashboard() {
  const sandbox = {
    console,
    DB: { wallets: WALLETS, transactions: [], currentPeriod: '2026-12', payrollDay: 1 },
    escapeHtmlJS: (s) => String(s ?? ''),
    escapeAttrJS: (s) => String(s ?? ''),
    formatRupiah: (n) => 'Rp ' + Number(n || 0).toLocaleString('id-ID'),
    formatTxMoney: (t) => 'Rp ' + Number(t.nominal || 0).toLocaleString('id-ID'),
    formatTanggalLokal: (d) => String(d),
    mkActionAttrs: () => '',
    t: (k) => (k === 'histori.day_total' ? 'Total hari ini (Rp)' : k),
    renderHtml: (el, html) => { el.innerHTML = html; },
    document: { getElementById: () => null, querySelectorAll: () => [] },
    localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    addEventListener() {}
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/finance-analysis-core.js', 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync('web/ui-dashboard.js', 'utf8'), sandbox);
  return sandbox;
}

test('S3+S1 dashboard: total harian Histori hanya arus IDR; baris punya kolom teks ber-min-width', () => {
  const sb = loadDashboard();
  const rows = [
    tx('Makanan', 'Pengeluaran', 100000),
    tx('Penyesuaian Saldo', 'Pengeluaran', 900000),
    tx('Belanja USD', 'Pengeluaran', 500, { currency: 'USD', walletId: 'w-usd' }),
    tx('utang spinjam', 'Pengeluaran', 700000)
  ];
  // Gelombang 2 v3.28: parameter ikon/latar yang tak terpakai dibuang.
  const html = sb.__mkDashPure.historiGroupedHtml(rows, 'c', rows);
  assert.match(html, /Total hari ini \(Rp\): Rp 100\.000/, 'total harian tidak mencampur penyesuaian/valas/utang');
  assert.match(html, /mk-tx-main/, 'kolom teks memakai kelas min-width S1');
  assert.match(html, /Makanan/);
  const styles = fs.readFileSync('src/styles.html', 'utf8');
  assert.match(styles, /\.mk-tx-main \{ min-width: min\(10rem, 100%\); \}/);
});

test('S3 dashboard: Rangkuman Minggu tidak menjumlah valas sebagai rupiah', () => {
  const sb = loadDashboard();
  const rows = [
    tx('Makanan', 'Pengeluaran', 100000, { tanggal: '2026-12-15' }),
    tx('Belanja USD', 'Pengeluaran', 500, { tanggal: '2026-12-15', currency: 'USD', walletId: 'w-usd' }),
    tx('Penyesuaian Saldo', 'Pengeluaran', 900000, { tanggal: '2026-12-15' }),
    tx('Gaji', 'Pemasukan', 1000000, { tanggal: '2026-12-14' }),
    tx('Gaji USD', 'Pemasukan', 300, { tanggal: '2026-12-14', currency: 'USD', walletId: 'w-usd' })
  ];
  const w = sb.__mkDashPure.computeWeeklySummary(rows, '2026-12-15');
  assert.equal(w.out, 100000);
  assert.equal(w.inn, 1000000);
  assert.deepEqual(JSON.parse(JSON.stringify(w.top)), [['Makanan', 100000]]);
});

test('S3 analytics: filterHistoriView buang utang huruf kecil, total harian IDR saja', () => {
  const els = {};
  const mkEl = () => ({ innerHTML: '', value: '', classList: { toggle() {} }, insertAdjacentHTML() {} });
  const sandbox = {
    console,
    DB: {
      wallets: WALLETS, currentPeriod: '2026-12', payrollDay: 1,
      transactions: [
        tx('Makanan', 'Pengeluaran', 100000),
        tx('utang spinjam', 'Pengeluaran', 700000),
        tx('Penyesuaian Saldo', 'Pengeluaran', 900000),
        tx('Belanja USD', 'Pengeluaran', 500, { currency: 'USD', walletId: 'w-usd' })
      ]
    },
    escapeHtmlJS: (s) => String(s ?? ''),
    escapeAttrJS: (s) => String(s ?? ''),
    formatRupiah: (n) => 'Rp ' + Number(n || 0).toLocaleString('id-ID'),
    formatTxMoney: (t) => 'Rp ' + Number(t.nominal || 0).toLocaleString('id-ID'),
    formatTanggalLokal: (d) => String(d),
    walletName: () => 'BCA',
    mkActionAttrs: () => '',
    t: (k) => (k === 'histori.day_total' ? 'Total hari ini (Rp)' : k),
    renderHtml: (el, html) => { el.innerHTML = html; },
    renderSelectOptions() {},
    buildEmptyTxPlaceholder: () => '<p>kosong</p>',
    document: { getElementById: (id) => (els[id] = els[id] || mkEl()), querySelectorAll: () => [] },
    localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    addEventListener() {}
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/finance-analysis-core.js', 'utf8'), sandbox);
  sandbox.isInPeriod = sandbox.FinanceAnalysisCore.isInPeriod;
  // Baris Histori dibangun pembangun bersama di ui-dashboard.js
  // (root.buildTxRowHtml, Gelombang 1 v3.27) — urutan muat sama
  // dengan build.mjs.
  vm.runInContext(fs.readFileSync('web/ui-dashboard.js', 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync('web/ui-feat-analytics.js', 'utf8'), sandbox);
  sandbox.filterHistoriView();
  const out = els.listViewOut.innerHTML;
  assert.match(out, /Makanan/);
  assert.doesNotMatch(out, /utang spinjam/, 'baris utang huruf kecil tidak tampil di Histori');
  assert.match(out, /Total hari ini \(Rp\): Rp 100\.000/);
  assert.match(out, /mk-tx-main/);
});

test('S2: wrapper utang/aset terpasang sesudah modul lazy tiba, idempoten, jatuh tempo tampil', () => {
  const appended = [];
  const card = { querySelector: () => null, appendChild: (el) => appended.push(el) };
  const editBtn = { dataset: { debtGroup: 'UtangApp', debtName: 'Kredivo' }, closest: () => card };
  let allocCalls = 0;
  const sandbox = {
    console,
    DB: { wallets: WALLETS, transactions: [], debtDueDates: { 'UtangApp::Kredivo': '2026-12-20' } },
    __mkFeat: {},
    escapeHtmlJS: (s) => String(s ?? ''),
    renderHtml: (el, html) => { el.innerHTML = html; },
    localToday: () => '2026-12-15',
    renderAssetAllocation: () => { allocCalls += 1; },
    navigator: { userAgent: 'node', onLine: true },
    document: {
      addEventListener() {},
      getElementById: () => null,
      querySelectorAll: (sel) => (sel.includes('data-debt-action') ? [editBtn] : []),
      createElement: () => ({ className: '', innerHTML: '', querySelector: () => ({ addEventListener() {} }) })
    },
    addEventListener() {},
    setTimeout: () => 0
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  // Boot: fungsi lazy BELUM ada (persis kondisi penantang).
  vm.runInContext(fs.readFileSync('web/ui-feat-hooks.js', 'utf8'), sandbox);
  assert.equal(sandbox._origRenderDebtLists, undefined);
  // Modul lazy tiba belakangan.
  let origDebt = 0; let origAssets = 0;
  sandbox.renderDebtLists = () => { origDebt += 1; };
  sandbox.renderAssets = () => { origAssets += 1; };
  sandbox.__mkWrapViewRenderHooks();
  sandbox.__mkWrapViewRenderHooks(); // idempoten: tidak membungkus dua kali
  assert.equal(typeof sandbox._origRenderDebtLists, 'function');
  assert.equal(typeof sandbox._origRenderAssets, 'function');
  sandbox.renderDebtLists();
  assert.equal(origDebt, 1, 'render asli jalan tepat sekali');
  assert.equal(appended.length, 1, 'baris jatuh tempo ditambahkan');
  assert.match(appended[0].innerHTML, /Tempo: 2026-12-20/);
  sandbox.renderAssets();
  assert.equal(origAssets, 1);
  assert.equal(allocCalls, 1, 'alokasi aset ikut digambar wrapper');
});

test('S2: lazy-modules onload memanggil pemasang wrapper', async () => {
  const scripts = [];
  let wrapCalls = 0;
  const sandbox = {
    console,
    __mkWrapViewRenderHooks: () => { wrapCalls += 1; },
    document: {
      createElement: () => ({}),
      head: { appendChild: (s) => scripts.push(s) }
    }
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/lazy-modules.js', 'utf8'), sandbox);
  const p = sandbox.mkLazy.ensureView('utang');
  await tick();
  assert.equal(scripts.length, 1);
  scripts[0].onload();
  await p;
  assert.equal(wrapCalls, 1);
});

function fakeEl() {
  return {
    children: [], innerHTML: '', className: '', disabled: false,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, removeAttribute() {},
    querySelector(sel) {
      if (sel === '.mk-lazy-error') return this.children.find((c) => c.className.includes('mk-lazy-error')) || null;
      if (sel === 'button') return this._btn || (this._btn = fakeEl());
      if (sel === 'h2') return null;
      return null;
    },
    prepend(el) { this.children.unshift(el); el._parent = this; },
    appendChild(el) { this.children.push(el); el._parent = this; },
    remove() { if (this._parent) this._parent.children = this._parent.children.filter((c) => c !== this); },
    addEventListener(ev, fn) { this._click = fn; }
  };
}
function loadShell(ensureView) {
  const views = {};
  const sandbox = {
    console,
    DB: { wallets: WALLETS, transactions: [], currentPeriod: '2026-12', payrollDay: 1 },
    isDataReady: true,
    mkLazy: { ensureView },
    escapeHtmlJS: (s) => String(s ?? ''),
    renderHtml: (el, html) => { el.innerHTML = html; },
    t: (k) => ({ 'lazy.load_failed': 'Bagian ini gagal dimuat.', 'lazy.retry': 'Coba lagi' }[k] || k),
    localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    location: { hash: '' }, history: { pushState() {} },
    scrollTo() {}, addEventListener() {}, setTimeout: () => 0,
    document: {
      addEventListener() {},
      querySelectorAll: () => [],
      getElementById: (id) => (id.startsWith('view-') ? (views[id] = views[id] || fakeEl()) : null),
      createElement: () => fakeEl(),
      documentElement: { classList: { contains: () => false, add() {}, remove() {}, toggle() {} } }
    }
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/ui-shell.js', 'utf8'), sandbox);
  return { sandbox, views };
}
test('S4: lazy gagal = pesan jujur + retry berhasil menggambar panel', async () => {
  let attempt = 0; let debtRenders = 0;
  const { sandbox, views } = loadShell(() => {
    attempt += 1;
    if (attempt === 1) return Promise.reject(new Error('offline'));
    sandbox.renderDebtLists = () => { debtRenders += 1; };
    return Promise.resolve();
  });
  sandbox.switchView('utang');
  await tick(); await tick();
  const box = views['view-utang'].querySelector('.mk-lazy-error');
  assert.ok(box, 'pesan gagal tampil, bukan panel kosong diam-diam');
  assert.match(box.innerHTML, /gagal dimuat/);
  assert.match(box.innerHTML, /Coba lagi/);
  assert.equal(sandbox.mkLazyRender.isDirty('utang'), true, 'view tetap kotor sesudah gagal');
  await box.querySelector('button')._click();
  await tick(); await tick();
  assert.equal(views['view-utang'].querySelector('.mk-lazy-error'), null, 'pesan hilang sesudah retry sukses');
  assert.equal(debtRenders, 1, 'panel digambar sesudah retry');
});

test('S4: lazy tiba sesudah pindah tab tidak menggambar view non-aktif', async () => {
  let resolveLazy; let debtRenders = 0; let dashRenders = 0;
  const { sandbox, views } = loadShell((id) => (id === 'utang' ? new Promise((r) => { resolveLazy = r; }) : Promise.resolve()));
  sandbox.renderDashboard = () => { dashRenders += 1; };
  sandbox.switchView('utang');
  sandbox.switchView('dashboard');
  sandbox.renderDebtLists = () => { debtRenders += 1; };
  resolveLazy();
  await tick(); await tick();
  assert.equal(debtRenders, 0, 'view utang non-aktif tidak digambar');
  assert.equal(sandbox.mkLazyRender.isDirty('utang'), true, 'utang tetap kotor untuk dibuka berikutnya');
  assert.equal(views['view-utang'].querySelector('.mk-lazy-error'), null);
  assert.ok(dashRenders >= 1);
});

test('ringan: entitas belum transaksi bukan Lunas; total utang saring currency dompet', () => {
  const els = {};
  const sandbox = {
    console,
    DB: {
      wallets: WALLETS,
      entities: { UtangApp: ['Kredivo', 'Baru'], UtangPerson: [], Piutang: [] },
      transactions: [
        tx('UtangApp - Kredivo', 'Pemasukan', 100000),
        tx('UtangApp - Kredivo', 'Pengeluaran', 100000),
        // Valas tanpa snapshot currency: dompet USD -> bukan total IDR.
        tx('UtangApp - Wise', 'Pemasukan', 999, { currency: '', walletId: 'w-usd' })
      ]
    },
    escapeHtmlJS: (s) => String(s ?? ''),
    formatRupiah: (n) => 'Rp ' + Number(n || 0).toLocaleString('id-ID'),
    renderHtml: (el, html) => { el.innerHTML = html; },
    t: (k) => k,
    document: { getElementById: (id) => (els[id] = els[id] || { innerHTML: '', querySelectorAll: () => [] }) },
    addEventListener() {}
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/finance-analysis-core.js', 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync('web/ui-debts.js', 'utf8'), sandbox);
  sandbox.renderDebtLists();
  const list = els['list-utang-app'].innerHTML;
  assert.match(list, /Belum ada transaksi/, 'entitas baru tidak dilabeli Lunas');
  assert.match(list, /Lunas \(1\)/, 'yang benar-benar lunas tetap dilipat sebagai Lunas');
  assert.match(els.debtSummary.innerHTML, /Total utang \(sama dengan Dashboard\)<\/p><p[^>]*>Rp 0</,
    'utang valas dompet USD tidak masuk total rupiah');
});

test('ringan: email di body/title notifikasi admin disamarkan + suffix i18n', () => {
  const sandbox = {
    console,
    DB: {}, __mkFeat: {},
    escapeHtmlJS: (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;'),
    t: (k) => ({
      'adm.notif_warning': 'Peringatan', 'adm.notif_deleted': 'Dihapus', 'adm.notif_new': 'Baru',
      'adm.notif_delete_on': 'Akan dihapus pada',
      'adm.notif_delete_suffix': 'pukul 02.00 WIB — login saja cukup untuk membatalkan.',
      'adm.notif_mark_read': 'Tandai dibaca'
    }[k] || k),
    document: { getElementById: () => null, querySelectorAll: () => [], addEventListener() {} },
    addEventListener() {}, setTimeout: () => 0,
    localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: () => null, setItem() {} }
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/ui-admin.js', 'utf8'), sandbox);
  const html = sandbox.__mkFeat.adminActivity.buildAdminNotificationHtml({
    type: 'deletion_warning', read_at: null,
    title: 'Akun budi.santoso@example.com akan dihapus',
    body: 'Halo budi.santoso@example.com, akunmu dormant.',
    target_email: 'budi.santoso@example.com',
    created_at: '2026-12-15T02:00:00+07:00'
  });
  assert.doesNotMatch(html, /budi\.santoso@example\.com/, 'email utuh tidak tampil di mana pun');
  assert.match(html, /b•••@example\.com/);
  assert.match(html, /pukul 02\.00 WIB — login saja cukup untuk membatalkan\./);
});
