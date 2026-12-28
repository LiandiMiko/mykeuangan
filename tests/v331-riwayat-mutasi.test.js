// v3.31 Gelombang 4 — log mutasi & investasi di Riwayat.
// Mengunci: transfer (DB.transfers: mutasi antardompet, tarik tunai,
// bayar kartu, top-up investasi) tampil di Histori + Transaksi
// Terakhir dengan urutan stabil, filter tipe/dompet/cari, ringkasan
// "Ditabung & diinvestasikan" tanpa hitungan ganda, laci aksi yang
// memakai aksi transfer (bukan aksi transaksi), dan wiring build/lazy.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const core = require('../web/finance-analysis-core.js');
const RL = require('../web/riwayat-log.js');
const DETAIL = require('../web/ui-riwayat-mutasi.js');

const read = (p) => fs.readFileSync(p, 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));

const WALLETS = [
  { id: 'w-bca', name: 'BCA', kind: 'bank', currency: 'IDR' },
  { id: 'w-gopay', name: 'GoPay', kind: 'ewallet', currency: 'IDR' },
  { id: 'w-cash', name: 'Tunai', kind: 'cash', currency: 'IDR' },
  { id: 'w-cc', name: 'Kartu Kredit', kind: 'credit_card', currency: 'IDR' },
  { id: 'w-usd', name: 'Wise USD', kind: 'bank', currency: 'USD' }
];
const tf = (id, tanggal, fromWallet, toWallet, nominal, extra) => Object.assign({
  id, tanggal, kind: toWallet ? 'transfer' : 'investasi', fromWallet, toWallet, nominal, fee: 0, keterangan: ''
}, extra || {});
const tx = (id, tanggal, tipe, kategori, nominal, extra) => Object.assign({
  id, tanggal, tipe, kategori, nominal, keterangan: '', walletId: 'w-bca'
}, extra || {});
const inDec = (d) => core.isInPeriod(d, '2026-12', 1);

test('subtipe transfer: investasi, tarik tunai, bayar kartu, mutasi biasa', () => {
  const map = RL.walletMapOf(WALLETS);
  assert.equal(RL.transferSubtype(tf('a', '2026-12-01', 'w-bca', '', 1), map), 'investasi');
  assert.equal(RL.transferSubtype({ id: 'b', kind: 'investasi', fromWallet: 'w-bca', toWallet: '' }, map), 'investasi');
  assert.equal(RL.transferSubtype(tf('c', '2026-12-01', 'w-bca', 'w-cash', 1), map), 'tarik_tunai', 'bank -> tunai');
  assert.equal(RL.transferSubtype(tf('d', '2026-12-01', 'w-gopay', 'w-cash', 1, { kind: 'tarik_tunai' }), map), 'tarik_tunai', 'kind lama/Telegram');
  assert.equal(RL.transferSubtype(tf('e', '2026-12-01', 'w-bca', 'w-cc', 1), map), 'bayar_kartu');
  assert.equal(RL.transferSubtype(tf('f', '2026-12-01', 'w-bca', 'w-gopay', 1), map), 'transfer');
  assert.equal(RL.transferFromCurrency(tf('g', '2026-12-01', 'w-usd', 'w-bca', 1), map), 'USD');
  assert.equal(RL.transferFromCurrency(tf('h', '2026-12-01', 'w-usd', 'w-bca', 1, { fromCurrency: 'usd' }), map), 'USD');
});

test('urutan transfer stabil: tanggal terbaru dulu, tanggal sama = yang lebih belakang di array dulu', () => {
  const list = [
    tf('t1', '2026-12-02', 'w-bca', 'w-gopay', 1),
    tf('t2', '2026-12-05', 'w-bca', 'w-gopay', 1),
    tf('t3', '2026-12-02', 'w-bca', 'w-cash', 1),
    null,
    tf('t4', '2026-12-05T08:00:00', 'w-bca', '', 1)
  ];
  const ids = RL.sortTransfersDesc(list).map((x) => x.id);
  assert.deepEqual(ids, ['t4', 't2', 't3', 't1']);
  assert.deepEqual(RL.sortTransfersDesc(list).map((x) => x.id), ids, 'hasil sama tiap panggilan');
  assert.equal(list[0].id, 't1', 'array asli tidak diubah');
});

test('gabung transaksi + transfer: satu lintasan, tanggal sama transaksi dulu, urutan sumber dipertahankan', () => {
  const txs = [
    tx('x1', '2026-12-09', 'Pengeluaran', 'Makan', 10),
    tx('x2', '2026-12-05', 'Pengeluaran', 'Makan', 20),
    tx('x3', '2026-12-05', 'Pemasukan', 'Gaji', 30),
    tx('x4', '2026-12-01', 'Pengeluaran', 'Makan', 40)
  ];
  const tfs = RL.sortTransfersDesc([
    tf('y1', '2026-12-05', 'w-bca', 'w-gopay', 1),
    tf('y2', '2026-12-10', 'w-bca', '', 2),
    tf('y3', '2026-12-03', 'w-bca', 'w-cash', 3)
  ]);
  const merged = RL.mergeLogEntries(txs, tfs).map((e) => e.type + ':' + e.item.id);
  assert.deepEqual(merged, ['tf:y2', 'tx:x1', 'tx:x2', 'tx:x3', 'tf:y1', 'tf:y3', 'tx:x4']);
  assert.deepEqual(RL.mergeLogEntries(txs, tfs, 3).map((e) => e.item.id), ['y2', 'x1', 'x2'], 'batas 5/limit memotong tanpa menggabung semua');
  assert.deepEqual(RL.mergeLogEntries([], tfs).map((e) => e.item.id), ['y2', 'y1', 'y3']);
  assert.deepEqual(RL.mergeLogEntries(txs, null).map((e) => e.item.id), ['x1', 'x2', 'x3', 'x4']);
});

test('filter Histori transfer: siklus, dompet asal ATAU tujuan, cari catatan/nama dompet/label/tanggal', () => {
  const list = [
    tf('a', '2026-12-02', 'w-bca', 'w-gopay', 500000, { keterangan: 'Top-up GoPay' }),
    tf('b', '2026-12-04', 'w-gopay', 'w-cash', 100000),
    tf('c', '2026-12-06', 'w-bca', '', 1000000, { keterangan: 'Top-up Bitcoin' }),
    tf('d', '2026-11-28', 'w-bca', 'w-gopay', 7),
    tf('e', '2027-01-01', 'w-bca', 'w-gopay', 8)
  ];
  const labelOf = (s) => ({ investasi: 'Top-up investasi', tarik_tunai: 'Tarik tunai', transfer: 'Mutasi antardompet' }[s] || s);
  const base = { inPeriod: inDec, wallets: WALLETS, labelOf, investLabel: 'Investasi' };
  const ids = (o) => RL.filterHistoriTransfers(list, Object.assign({}, base, o)).map((x) => x.id);
  assert.deepEqual(ids({}), ['c', 'b', 'a'], 'di luar siklus dibuang, terbaru dulu');
  assert.deepEqual(ids({ walletId: 'w-gopay' }), ['b', 'a'], 'dompet tujuan ikut cocok');
  assert.deepEqual(ids({ walletId: 'w-cash' }), ['b']);
  assert.deepEqual(ids({ query: 'bitcoin' }), ['c'], 'catatan');
  assert.deepEqual(ids({ query: 'tunai' }), ['b'], 'nama dompet tujuan + label tarik tunai');
  assert.deepEqual(ids({ query: 'INVESTASI' }), ['c'], 'label tujuan investasi, tidak peka huruf');
  assert.deepEqual(ids({ query: '2026-12-04' }), ['b'], 'tanggal');
  assert.deepEqual(ids({ query: 'tidak ada' }), []);
});

test('total harian mutasi: satu lintasan, rupiah saja (dompet asal IDR)', () => {
  const map = RL.walletMapOf(WALLETS);
  const totals = RL.transferDayTotals([
    tf('a', '2026-12-02', 'w-bca', 'w-gopay', 500000),
    tf('b', '2026-12-02', 'w-bca', '', 250000, { fee: 6500 }),
    tf('c', '2026-12-02', 'w-usd', 'w-bca', 30),
    tf('d', '2026-12-03', 'w-usd', 'w-bca', 10)
  ], map);
  assert.equal(totals.get('2026-12-02'), 750000, 'valas tidak dijumlah, biaya admin tidak ikut');
  assert.equal(totals.get('2026-12-03'), 0, 'hari valas saja = 0, header tetap ada');
});

test('ringkasan tabungan: transfer investasi + kategori Investasi/Tabungan, kembar dihitung sekali', () => {
  const s = RL.computeSavingsSummary({
    core, wallets: WALLETS, inPeriod: inDec,
    transfers: [
      tf('t-inv', '2026-12-05', 'w-bca', '', 1000000, { keterangan: 'Top-up Bitcoin', fee: 2500 }),
      tf('t-twin', '2026-12-07', 'w-bca', '', 300000, { keterangan: 'Top-up Reksa Dana' }),
      tf('t-move', '2026-12-05', 'w-bca', 'w-gopay', 900000),
      tf('t-usd', '2026-12-05', 'w-usd', '', 50, { kind: 'investasi' }),
      tf('t-nov', '2026-11-30', 'w-bca', '', 777)
    ],
    transactions: [
      tx('c-inv', '2026-12-03', 'Pengeluaran', 'Investasi', 400000),
      tx('c-goal', '2026-12-04', 'Pengeluaran', 'Tabungan & Target', 250000, { walletId: 'w-gopay' }),
      tx('c-twin', '2026-12-07', 'Pengeluaran', 'Investasi', 300000, { keterangan: 'catat manual juga' }),
      tx('c-in', '2026-12-08', 'Pemasukan', 'Investasi', 5000000, { keterangan: 'Pencairan aset' }),
      tx('c-bunga', '2026-12-08', 'Pengeluaran', 'Bunga Tabungan', 1000),
      tx('c-usd', '2026-12-08', 'Pengeluaran', 'Investasi', 20, { walletId: 'w-usd' }),
      tx('c-utang', '2026-12-08', 'Pengeluaran', 'Utang - Tabungan', 99),
      tx('c-nov', '2026-11-30', 'Pengeluaran', 'Investasi', 555)
    ]
  });
  assert.deepEqual(plain(s), {
    total: 1950000, transferTotal: 1300000, categoryTotal: 650000,
    transferCount: 2, categoryCount: 2, pairedCount: 1
  });
});

test('ringkasan tabungan: kembar butuh tanggal + dompet + nominal sama; tanpa dompet = dompet pertama; satu transfer satu kembar', () => {
  const run = (transactions, transfers) => plain(RL.computeSavingsSummary({ core, wallets: WALLETS, inPeriod: inDec, transactions, transfers }));
  const inv = tf('t', '2026-12-10', 'w-bca', '', 200000);
  assert.equal(run([tx('a', '2026-12-10', 'Pengeluaran', 'Investasi', 200000, { walletId: '' })], [inv]).total, 200000, 'tanpa walletId = dompet pertama (BCA)');
  assert.equal(run([tx('a', '2026-12-11', 'Pengeluaran', 'Investasi', 200000)], [inv]).total, 400000, 'beda tanggal = dua gerakan');
  assert.equal(run([tx('a', '2026-12-10', 'Pengeluaran', 'Investasi', 200000, { walletId: 'w-gopay' })], [inv]).total, 400000, 'beda dompet');
  assert.equal(run([tx('a', '2026-12-10', 'Pengeluaran', 'Investasi', 200001)], [inv]).total, 400001, 'beda nominal');
  const two = run([
    tx('a', '2026-12-10', 'Pengeluaran', 'Investasi', 200000),
    tx('b', '2026-12-10', 'Pengeluaran', 'Tabungan', 200000)
  ], [inv]);
  assert.equal(two.pairedCount, 1, 'satu transfer hanya menutup satu transaksi');
  assert.equal(two.total, 400000);
  assert.equal(run([], []).total, 0);
  assert.equal(RL.isSavingsCategory('Investasi/Tabungan'), true);
  assert.equal(RL.isSavingsCategory('  tabungan baru '), true);
  assert.equal(RL.isSavingsCategory('Tabunganku'), false);
  assert.equal(RL.isSavingsCategory('Biaya tabungan'), false);
});

test('Total Pengeluaran Dashboard tidak berubah: transfer di luar, kategori Investasi tetap di dalam', () => {
  const src = read('web/ui-dashboard.js');
  const fn = src.slice(src.indexOf('function computeDashboardPeriod('), src.indexOf('function renderDashboard('));
  assert.doesNotMatch(fn, /transfers|computeSavingsSummary|isSavingsCategory/, 'monthIn/monthOut hanya dari transaksi seperti sebelumnya');
  assert.match(fn, /if \(!isCountableFlow\(tx\)\) return;\s*if \(tx\.tipe === 'Pemasukan'\) monthIn \+= tx\.nominal;\s*else monthOut \+= tx\.nominal;/);
  assert.match(src, /setMoney\('dash-cash-out', monthOut, '−'\)/);
});

test('detail transfer: model murni (rute, valas, total keluar dengan biaya)', () => {
  const m = DETAIL.transferDetailModel(tf('d1', '2026-12-05', 'w-usd', 'w-bca', 10, { fee: 1, toNominal: 162000, fromCurrency: 'USD', toCurrency: 'IDR', keterangan: 'Tukar' }), WALLETS);
  assert.equal(m.subtype, 'transfer');
  assert.equal(m.from, 'Wise USD');
  assert.equal(m.to, 'BCA');
  assert.equal(m.cross, true);
  assert.equal(m.toNominal, 162000);
  assert.equal(m.rate, 16200);
  assert.equal(m.totalOut, 11);
  const inv = DETAIL.transferDetailModel(tf('d2', '2026-12-05', 'w-bca', '', 1000000), WALLETS);
  assert.equal(inv.subtype, 'investasi');
  assert.equal(inv.to, '');
  assert.equal(inv.cross, false);
});

/* ---------------- Render Histori + Dashboard (vm) ---------------- */

function mkEl(id) {
  const classes = new Set();
  const attrs = {};
  return {
    id, innerHTML: '', value: '', textContent: '',
    classList: {
      toggle(c, on) { const want = on === undefined ? !classes.has(c) : Boolean(on); if (want) classes.add(c); else classes.delete(c); return want; },
      add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, contains(c) { return classes.has(c); }
    },
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return k in attrs ? attrs[k] : null; },
    insertAdjacentHTML(_, html) { this.innerHTML += html; },
    _classes: classes, _attrs: attrs
  };
}

function loadHistori(db, counters) {
  const els = {};
  const chips = ['all', 'in', 'out', 'mutasi'].map((type) => {
    const c = mkEl('chip-' + type);
    c.setAttribute('data-histori-type', type);
    return c;
  });
  const sandbox = {
    console,
    DB: db,
    escapeHtmlJS: (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    escapeAttrJS: (s) => String(s ?? ''),
    formatRupiah: (n) => 'Rp ' + Number(n || 0).toLocaleString('id-ID'),
    formatMoney: (n, cur) => (String(cur || 'IDR') === 'IDR' ? 'Rp ' : cur + ' ') + Number(n || 0).toLocaleString('id-ID'),
    formatTxMoney: (t) => 'Rp ' + Number(t.nominal || 0).toLocaleString('id-ID'),
    formatTanggalLokal: (d) => String(d).slice(0, 10),
    walletName: () => 'BCA',
    mkActionAttrs: (a, args) => 'data-action="' + a + '" data-args=\'' + JSON.stringify(args || []) + '\'',
    t: (k) => k,
    renderHtml: (el, html) => { el.innerHTML = html; },
    renderSelectOptions() {},
    buildEmptyTxPlaceholder: () => '<p>kosong</p>',
    document: {
      getElementById: (id) => (els[id] = els[id] || mkEl(id)),
      querySelectorAll: (sel) => (sel === '[data-histori-type]' ? chips : [])
    },
    localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    addEventListener() {}
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/finance-analysis-core.js'), sandbox);
  if (counters) {
    const orig = sandbox.FinanceAnalysisCore.isCountableFlowTx;
    sandbox.FinanceAnalysisCore.isCountableFlowTx = (a, b) => { counters.countable += 1; return orig(a, b); };
  }
  sandbox.isInPeriod = (d, p) => sandbox.FinanceAnalysisCore.isInPeriod(d, p, 1);
  vm.runInContext(read('web/riwayat-log.js'), sandbox);
  vm.runInContext(read('web/ui-dashboard.js'), sandbox);
  vm.runInContext(read('web/ui-feat-analytics.js'), sandbox);
  return { sandbox, els, chips };
}

function demoDb() {
  return {
    wallets: [
      { id: 'w-bca', name: 'BCA', kind: 'bank', currency: 'IDR' },
      { id: 'w-gopay', name: '<img src=x onerror=alert(1)>', kind: 'ewallet', currency: 'IDR' }
    ],
    currentPeriod: '2026-12', payrollDay: 1,
    transactions: [
      tx('m1', '2026-12-03', 'Pengeluaran', 'Makanan', 50000),
      tx('g1', '2026-12-01', 'Pemasukan', 'Gaji', 9000000)
    ],
    transfers: [
      tf('tf-1', '2026-12-02', 'w-bca', 'w-gopay', 500000, { keterangan: 'Top-up <b>GoPay</b>', fee: 2500 }),
      tf('tf-2', '2026-12-05', 'w-bca', '', 1000000, { keterangan: 'Top-up Bitcoin' }),
      tf('tf-old', '2026-11-20', 'w-bca', 'w-gopay', 1)
    ]
  };
}

test('Histori: kartu Mutasi & Investasi, baris netral data-tf-id, escape nama/catatan, lencana jumlah', () => {
  const { sandbox, els, chips } = loadHistori(demoDb());
  sandbox.filterHistoriView();
  const html = els.listViewTf.innerHTML;
  assert.equal((html.match(/data-tf-id="/g) || []).length, 2, 'hanya transfer siklus ini');
  assert.doesNotMatch(html, /data-tx-id=/, 'baris transfer tidak pernah membawa id transaksi');
  assert.ok(html.indexOf('tf-2') < html.indexOf('tf-1'), 'terbaru dulu');
  assert.match(html, /data-tf-kind="investasi"[\s\S]*?ph ph-chart-line-up/);
  assert.match(html, /data-tf-kind="transfer"[\s\S]*?ph ph-arrows-left-right/);
  assert.match(html, /border-dashed/, 'gaya netral beda dari baris transaksi');
  assert.doesNotMatch(html, /[+−]Rp/, 'tanpa tanda +/−');
  assert.doesNotMatch(html, /<img src=x|<b>GoPay/, 'nama dompet & catatan di-escape');
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /tf\.fee_short/, 'biaya admin tampil di meta');
  assert.match(html, /tf\.to_investasi/, 'tujuan top-up = Investasi');
  // HP: "Ke <tujuan>" di judul, "dari <asal>" di baris kedua; desktop: rute utuh.
  assert.match(html, /<span class="hidden sm:inline">BCA <span aria-hidden="true">→<\/span><span class="sr-only">tf\.to_word<\/span> <\/span><span class="sm:hidden">tf\.to_prefix <\/span>tf\.to_investasi/);
  assert.match(html, /<span class="sm:hidden">tf\.from_prefix BCA · <\/span>/);
  assert.match(html, /mk-histori-day[\s\S]*?histori\.tf_day_total: Rp 1\.000\.000/, 'grup tanggal sticky + total dipindah');
  assert.equal(els.historiTfCard._classes.has('hide'), false, 'mode Semua: kartu tampil bila ada transfer');
  assert.equal(els.historiTfCount.textContent, '2');
  assert.equal(chips[0].getAttribute('aria-pressed'), 'true');
  assert.equal(chips[3].getAttribute('aria-pressed'), 'false');
  assert.doesNotMatch(els.listViewOut.innerHTML, /data-tf-id/, 'kolom Pengeluaran tetap transaksi saja');
});

test('Histori: filter tipe (Pemasukan/Pengeluaran/Mutasi), filter dompet + cari ikut, reset kembali ke Semua', () => {
  const { sandbox, els, chips } = loadHistori(demoDb());
  sandbox.setHistoriTypeFilter('mutasi');
  assert.equal(els.historiInCard._classes.has('hide'), true);
  assert.equal(els.historiOutCard._classes.has('hide'), true);
  assert.equal(els.historiTfCard._classes.has('hide'), false);
  assert.equal(chips[3].getAttribute('aria-pressed'), 'true');
  assert.equal(els.historiResetFilterBtn._classes.has('hide'), false, 'filter tipe aktif = tombol reset tampil');
  sandbox.setHistoriTypeFilter('in');
  assert.equal(els.historiInCard._classes.has('hide'), false);
  assert.equal(els.historiInCard._classes.has('lg:col-span-2'), true, 'satu kolom melebar penuh');
  assert.equal(els.historiOutCard._classes.has('hide'), true);
  assert.equal(els.historiTfCard._classes.has('hide'), true);
  sandbox.setHistoriTypeFilter('out');
  assert.equal(els.historiOutCard._classes.has('lg:col-span-2'), true);
  assert.equal(els.historiInCard._classes.has('lg:col-span-2'), false);
  sandbox.setHistoriTypeFilter('bukan-tipe');
  assert.equal(chips[0].getAttribute('aria-pressed'), 'true', 'nilai asing = Semua');
  // Cari + dompet ikut menyaring transfer.
  els.historiSearch = mkEl('historiSearch');
  els.historiSearch.value = 'bitcoin';
  sandbox.setHistoriTypeFilter('mutasi');
  assert.equal((els.listViewTf.innerHTML.match(/data-tf-id="/g) || []).length, 1);
  els.historiSearch.value = 'tidak-ada';
  sandbox.filterHistoriView();
  assert.match(els.listViewTf.innerHTML, /data-action="resetHistoriFilters"/, 'kosong karena filter = tawarkan reset');
  sandbox.resetHistoriFilters();
  assert.equal(chips[0].getAttribute('aria-pressed'), 'true', 'reset mengembalikan tipe ke Semua');
  assert.equal(els.historiSearch.value, '');
});

test('Histori: tanpa transfer, mode Semua menyembunyikan kartu; mode Mutasi menampilkan keadaan kosong + pintasan Transfer', () => {
  const db = demoDb();
  db.transfers = [];
  const { sandbox, els } = loadHistori(db);
  sandbox.filterHistoriView();
  assert.equal(els.historiTfCard._classes.has('hide'), true);
  assert.equal(els.historiTfCount._classes.has('hide'), true, 'lencana disembunyikan bila 0');
  sandbox.setHistoriTypeFilter('mutasi');
  assert.match(els.listViewTf.innerHTML, /histori\.tf_empty/);
  assert.match(els.listViewTf.innerHTML, /data-action="openTransferModal" data-args='\["transfer"\]'/);
});

test('Histori: paginasi 50 baris + tombol tampilkan semua juga berlaku untuk transfer', () => {
  const db = demoDb();
  db.transfers = Array.from({ length: 60 }, (_, i) => tf('p' + i, '2026-12-' + String((i % 28) + 1).padStart(2, '0'), 'w-bca', 'w-gopay', 1000 + i));
  const { sandbox, els } = loadHistori(db);
  sandbox.setHistoriTypeFilter('mutasi');
  assert.equal((els.listViewTf.innerHTML.match(/data-tf-id="/g) || []).length, 50);
  assert.match(els.listViewTf.innerHTML, /data-action="showAllHistori"/);
  sandbox.__mkHistoriShowAll = true;
  sandbox.filterHistoriView();
  assert.equal((els.listViewTf.innerHTML.match(/data-tf-id="/g) || []).length, 60);
});

test('Dashboard: Transaksi Terakhir menggabungkan transfer siklus ini (maks 5, urutan stabil)', () => {
  const db = demoDb();
  db.transactions.push(
    tx('m2', '2026-12-06', 'Pengeluaran', 'Transport', 20000),
    tx('m3', '2026-12-05', 'Pengeluaran', 'Belanja', 30000)
  );
  const { sandbox, els } = loadHistori(db);
  sandbox.renderRecentTransactions([
    tx('m2', '2026-12-06', 'Pengeluaran', 'Transport', 20000),
    tx('m3', '2026-12-05', 'Pengeluaran', 'Belanja', 30000),
    tx('m1', '2026-12-03', 'Pengeluaran', 'Makanan', 50000),
    tx('u1', '2026-12-02', 'Pengeluaran', 'Utang - Budi', 1),
    tx('g1', '2026-12-01', 'Pemasukan', 'Gaji', 9000000)
  ]);
  const html = els.dashRecentList.innerHTML;
  const order = [...html.matchAll(/data-(tx|tf)-id="([^"]+)"/g)].map((m) => m[2]);
  assert.deepEqual(order, ['m2', 'm3', 'tf-2', 'm1', 'tf-1'], 'tanggal sama: transaksi dulu; utang dibuang; maks 5');
});

test('Dashboard: sel Ditabung & diinvestasikan terpisah, tersembunyi bila nol, privasi nominal', () => {
  const html = read('src/dashboard.html');
  const strip = html.slice(html.indexOf('mk-hero-strip'), html.indexOf('mk-cycle-ribbon'));
  assert.match(strip, /id="dashSavedCell" class="hide col-span-2 sm:col-span-4/);
  assert.match(strip, /class="[^"]*mk-privacy-target[^"]*" id="dash-saved-total"/);
  assert.match(strip, /data-i18n="saved\.title"/);
  assert.match(strip, /id="dash-saved-note"/);
  const { sandbox } = loadHistori(demoDb());
  const s = sandbox.__mkDashPure.computeSavedSummary('2026-12');
  assert.equal(s.total, 1000000, 'top-up investasi siklus ini');
  const src = read('web/ui-dashboard.js');
  assert.match(src, /cell\.classList\.toggle\('hide', !show\)/);
  assert.match(src, /t\('saved\.note'\)\.replace\('\{tf\}'[\s\S]*?\.replace\('\{cat\}'/);
});

test('laci aksi bersama: baris transfer memakai aksi transfer yang ada, bukan aksi transaksi', () => {
  const src = read('web/ui-dashboard.js');
  const tfActions = src.slice(src.indexOf('const TF_ACTIONS = ['), src.indexOf('];', src.indexOf('const TF_ACTIONS = [')));
  assert.match(tfActions, /action: 'openTransferDetail'/);
  assert.match(tfActions, /action: 'duplicateTransfer'/);
  assert.match(tfActions, /action: 'deleteTransfer'/);
  assert.doesNotMatch(tfActions, /Transaction'/, 'tidak ada aksi transaksi di set transfer');
  assert.match(src, /const tfId = row\.getAttribute\('data-tf-id'\);/);
  assert.match(src, /if \(tfId\) fillTfSheet\(sheet, transferById\(tfId\), tfId\);\s*else fillTxSheet\(sheet, txById\(id\), id\);/);
  assert.match(src, /btn\.setAttribute\('data-action', 'closeTxActions\|' \+ a\.action\)/);
  // Aksi edit-transaksi (ui-form.js) hanya mencari baris data-tx-id.
  assert.match(read('web/ui-form.js'), /\.mk-tx-row\[data-tx-id\]/);
  const lazy = read('web/lazy-modules.js');
  assert.match(lazy, /openTransferDetail: 'ui-riwayat-mutasi\.js',/);
  const wallets = read('web/ui-wallets.js');
  assert.match(wallets, /function duplicateTransfer\(id\)/);
  assert.match(wallets, /function deleteTransfer\(id\)/);
  // Detail tidak menulis apa pun sendiri: meneruskan ke aksi yang ada.
  const detail = read('web/ui-riwayat-mutasi.js');
  const detailCode = detail.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(detailCode, /callServer|api_/, 'detail hanya membaca');
  assert.match(detail, /root\.duplicateTransfer\(m\.id\)/);
  assert.match(detail, /root\.deleteTransfer\(m\.id\)/);
});

test('performa: total harian Histori + penyaring transfer satu lintasan (tanpa O(n²))', () => {
  const counters = { countable: 0 };
  const db = demoDb();
  const rows = Array.from({ length: 3000 }, (_, i) => tx('r' + i, '2026-12-' + String((i % 28) + 1).padStart(2, '0'), 'Pengeluaran', 'Makanan', 1000));
  const { sandbox } = loadHistori(db, counters);
  counters.countable = 0;
  sandbox.historiGroupedHtml(rows.slice(0, 50), 'c', rows);
  assert.equal(counters.countable, rows.length, 'predikat arus dipanggil tepat sekali per baris');
  let labels = 0;
  let periods = 0;
  const tfs = Array.from({ length: 20000 }, (_, i) => tf('q' + i, '2026-12-' + String((i % 28) + 1).padStart(2, '0'), 'w-bca', i % 3 ? 'w-gopay' : '', 1000));
  const started = process.hrtime.bigint();
  const out = RL.filterHistoriTransfers(tfs, {
    inPeriod: (d) => { periods += 1; return inDec(d); },
    wallets: WALLETS, query: 'zzz', labelOf: (s) => { labels += 1; return s; }
  });
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.equal(out.length, 0);
  assert.equal(periods, tfs.length);
  assert.equal(labels, tfs.length);
  assert.ok(ms < 1500, `penyaring 20.000 transfer terlalu lambat: ${ms.toFixed(1)} ms`);
});

/* ---------------- Wiring ---------------- */

function parseArray(src, name) {
  const m = new RegExp(`(?:const|var) ${name} = \\[([\\s\\S]*?)\\];`).exec(src);
  assert.ok(m, name);
  return [...m[1].replace(/\/\/[^\n]*/g, '').matchAll(/'([^']+\.js)'/g)].map((x) => x[1]);
}

test('wiring: riwayat-log.js eager (WEB_MODULES), tiga modul baru lazy sebelum ui-category-icons.js', () => {
  const build = read('build.mjs');
  const web = parseArray(build, 'WEB_MODULES');
  assert.ok(web.indexOf('riwayat-log.js') > web.indexOf('finance-analysis-core.js'));
  const lazyBuild = parseArray(build, 'LAZY_MODULES');
  const lazyLoader = parseArray(read('web/lazy-modules.js'), 'LAZY_MODULE_FILES');
  assert.deepEqual(lazyBuild, lazyLoader);
  for (const f of ['ui-riwayat-mutasi.js', 'ui-pola-tagihan.js', 'ui-jatuh-tempo.js']) {
    assert.ok(lazyBuild.includes(f), f);
    assert.ok(lazyBuild.indexOf(f) < lazyBuild.indexOf('ui-category-icons.js'), f + ' sebelum ui-category-icons.js');
  }
  assert.equal(lazyBuild[lazyBuild.length - 1], 'ui-category-icons.js', 'ui-category-icons.js tetap terakhir');
  assert.ok(!web.includes('ui-riwayat-mutasi.js'));
});

test('wiring Histori: chip tipe pakai data-action, kartu + daftar transfer ada, tanpa inline handler', () => {
  const html = read('src/histori.html');
  for (const type of ['all', 'in', 'out', 'mutasi']) {
    assert.match(html, new RegExp(`data-histori-type="${type}" data-action="setHistoriTypeFilter" data-args='\\["${type}"\\]' aria-pressed="(true|false)"`));
  }
  assert.match(html, /id="historiTypeFilter" role="group"/);
  assert.match(html, /id="historiInCard"/);
  assert.match(html, /id="historiOutCard"/);
  assert.match(html, /id="historiTfCard" class="hide lg:col-span-2/);
  assert.match(html, /class="mk-long-list[^"]*" id="listViewTf"/);
  assert.match(html, /id="historiTfCount"/);
  assert.doesNotMatch(html, /on(click|change|input)=/);
  for (const m of html.matchAll(/class="mk-hfilter ([^"]+)"/g)) assert.match(m[1], /min-h-11/, 'target sentuh 44px');
  const styles = read('src/styles.html');
  assert.match(styles, /html \.mk-hfilter\.mk-hfilter\[aria-pressed="true"\] \{\s*background-color: var\(--color-brand\);/);
  assert.match(styles, /\.theme-pixel #listViewTf > div:not\(\.py-8\)/);
});

test('i18n: kunci baru ada di ID dan EN', () => {
  const src = read('src/i18n.html');
  const keys = ['histori.type_filter', 'histori.type_all', 'histori.type_mutasi', 'histori.tf_title', 'histori.tf_sub',
    'histori.tf_add', 'histori.tf_day_total', 'histori.tf_day_total_hint', 'histori.tf_empty', 'histori.tf_empty_cta',
    'tf.kind_transfer', 'tf.kind_tarik_tunai', 'tf.kind_bayar_kartu', 'tf.kind_investasi', 'tf.to_investasi', 'tf.to_word',
    'tf.fee_short', 'tf.detail', 'tf.d_date', 'tf.d_type', 'tf.d_from', 'tf.d_to', 'tf.d_amount', 'tf.d_received', 'tf.d_rate',
    'tf.d_fee', 'tf.no_fee', 'tf.d_total_out', 'tf.d_note', 'tf.d_invest_note', 'tf.d_edit_note',
    'saved.title', 'saved.note'];
  for (const k of keys) assert.equal(src.split("'" + k + "':").length - 1, 2, k + ' harus ada di ID + EN');
  // Semua kunci t('tf.*') yang dipakai modul ada di kamus.
  const used = new Set();
  for (const f of ['web/ui-dashboard.js', 'web/ui-feat-analytics.js', 'web/ui-riwayat-mutasi.js']) {
    for (const m of read(f).matchAll(/t\('((?:tf|histori)\.[a-z_]+)'\)/g)) used.add(m[1]);
  }
  for (const k of used) assert.ok(src.includes("'" + k + "':"), k);
});
