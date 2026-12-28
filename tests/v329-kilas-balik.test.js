// Gelombang 3 v3.29 — Kilas Balik tahunan. Mengunci:
//  1. agregasi murni computeKilasBalik (tahun kalender, IDR saja,
//     utang/penyesuaian/transfer dibuang, valas dihitung terpisah)
//     + paritas total dengan FinanceAnalysisCore.monthlyCashflowSeries;
//  2. tahun bawaan (Desember = tahun ini, selain itu tahun lalu),
//     pemilih tahun, kondisi kosong < 10 transaksi;
//  3. model gambar: sakelar sembunyikan nominal = nol rupiah, dan
//     keterangan transaksi TIDAK pernah masuk gambar;
//  4. sheet dalam aplikasi: nama kategori ter-escape, mode sembunyi
//     nominal (hideNominal) dihormati, hanya membaca data;
//  5. wiring: pintu masuk Laporan + kartu musiman Dashboard (gerbang
//     murah di lazy-modules.js), modul lazy, i18n ID/EN, tombol back.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const core = require('../web/finance-analysis-core.js');
const KB = require('../web/ui-kilas-balik.js');

const read = (p) => fs.readFileSync(p, 'utf8');

const WALLETS = [
  { id: 'w1', name: 'BCA', kind: 'bank', currency: 'IDR', openingBalance: 0 },
  { id: 'wu', name: 'Wise', kind: 'bank', currency: 'USD', openingBalance: 0 }
];
const TXS = [
  { tanggal: '2026-01-05', tipe: 'Pemasukan', kategori: 'Gaji', nominal: 10000000, walletId: 'w1' },
  { tanggal: '2026-02-05', tipe: 'Pemasukan', kategori: 'Gaji', nominal: 10000000, walletId: 'w1' },
  { tanggal: '2026-01-10', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 500000, walletId: 'w1' },
  { tanggal: '2026-01-10', tipe: 'Pengeluaran', kategori: 'Transport', nominal: 200000, walletId: 'w1' },
  { tanggal: '2026-03-03', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 700000, walletId: 'w1' },
  { tanggal: '2026-03-15', tipe: 'Pengeluaran', kategori: 'Elektronik', nominal: 3000000, walletId: 'w1', keterangan: 'Laptop rahasia kantor' },
  { tanggal: '2026-03-20', tipe: 'Pengeluaran', kategori: 'makanan', nominal: 300000, walletId: 'w1' },
  { tanggal: '2026-04-01', tipe: 'Pengeluaran', kategori: 'Hiburan', nominal: 400000, walletId: 'w1' },
  { tanggal: '2026-04-02', tipe: 'Pengeluaran', kategori: 'Transport', nominal: 100000, walletId: 'w1' },
  { tanggal: '2026-06-01', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 100000, walletId: 'w1', currency: 'IDR' },
  // bukan arus: utang, penyesuaian saldo, transfer lama
  { tanggal: '2026-05-01', tipe: 'Pengeluaran', kategori: 'UtangApp - Kredivo', nominal: 1000000, walletId: 'w1' },
  { tanggal: '2026-05-02', tipe: 'Pemasukan', kategori: 'Penyesuaian Saldo', nominal: 5000000, walletId: 'w1' },
  { tanggal: '2026-05-03', tipe: 'Pengeluaran', kategori: 'Transfer ke Tabungan', nominal: 2000000, walletId: 'w1' },
  { tanggal: '2026-06-02', tipe: 'Pemasukan', kategori: 'Lainnya', nominal: 1000000, walletId: 'w1', transferId: 'tf-1' },
  // valas: dilewati dari total rupiah, tetap hari belanja
  { tanggal: '2026-05-04', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 50, walletId: 'wu', currency: 'USD' },
  // tahun lain
  { tanggal: '2025-12-31', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 999999, walletId: 'w1' },
  { tanggal: '2027-01-01', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 123456, walletId: 'w1' }
];
const SNAPSHOTS = [
  { tanggal: '2025-12-30', total: 50 },
  { tanggal: '2026-12-01', total: 100000000 },
  { tanggal: '2026-12-28', total: 110000000 }
];
const GOALS = [
  { id: 'g1', name: 'Dana Darurat', targetAmount: 10000000, currentAmount: 10000000 },
  { id: 'g2', name: 'Laptop', targetAmount: 5000000, currentAmount: 6000000 },
  { id: 'g3', name: 'Rumah', targetAmount: 500000000, currentAmount: 1000000 },
  { id: 'g4', name: 'Liburan', targetAmount: 2000000, currentAmount: 2000000 }
];
const GOAL_HISTORY = [
  { goal_id: 'g1', new_current_amount: '5000000', new_target_amount: '10000000', created_at: '2026-03-01T10:00:00+00:00' },
  { goal_id: 'g1', new_current_amount: '10000000', new_target_amount: '10000000', created_at: '2026-08-01T10:00:00+00:00' },
  { goal_id: 'g4', new_current_amount: '2000000', new_target_amount: null, created_at: '2025-11-11T00:00:00Z' }
];

function recap(extra) {
  return KB.computeKilasBalik(Object.assign({
    transactions: TXS, wallets: WALLETS, snapshots: SNAPSHOTS, goals: GOALS, goalHistory: GOAL_HISTORY,
    year: '2026', today: '2026-12-28', core
  }, extra || {}));
}

test('v3.29 kilas balik: tahun bawaan Desember = tahun ini, selain itu tahun lalu', () => {
  assert.equal(KB.defaultRecapYear('2026-12-01'), '2026');
  assert.equal(KB.defaultRecapYear('2026-12-31'), '2026');
  assert.equal(KB.defaultRecapYear('2027-01-15'), '2026');
  assert.equal(KB.defaultRecapYear('2026-11-30'), '2025');
  assert.equal(KB.defaultRecapYear('2026-06-15'), '2025');
  assert.equal(KB.defaultRecapYear(''), '');
  assert.equal(KB.defaultRecapYear('bukan-tanggal'), '');
  assert.equal(KB.computeKilasBalik({ transactions: [], today: '2027-03-02', core }).year, '2026', 'tanpa tahun eksplisit memakai tahun bawaan');
});

test('v3.29 kilas balik: agregasi tahun kalender IDR (utang, penyesuaian, transfer, valas, tahun lain dibuang)', () => {
  const r = recap();
  assert.equal(r.year, '2026');
  assert.equal(r.txCount, 10);
  assert.equal(r.enough, true);
  assert.equal(r.foreignCount, 1, 'satu transaksi USD dilewati dari total rupiah');
  assert.equal(r.income, 20000000);
  assert.equal(r.expense, 5300000);
  assert.equal(r.net, 14700000);
  assert.equal(r.savingsRatePct, 73.5);
  assert.deepEqual(r.topCategories, [
    { rank: 1, category: 'Elektronik', amount: 3000000, sharePct: 56.6 },
    { rank: 2, category: 'Makanan', amount: 1600000, sharePct: 30.2 },
    { rank: 3, category: 'Hiburan', amount: 400000, sharePct: 7.5 }
  ], 'Makanan/makanan digabung dengan kunci kategori core');
  assert.deepEqual(r.peakMonth, { month: 3, period: '2026-03', amount: 4000000, sharePct: 75.5 });
  assert.deepEqual(r.biggestExpense, { category: 'Elektronik', tanggal: '2026-03-15', amount: 3000000 });
  assert.equal(Object.prototype.hasOwnProperty.call(r.biggestExpense, 'keterangan'), false, 'keterangan bebas tidak dibawa');
});

test('v3.29 kilas balik: total rupiah paritas dengan FinanceAnalysisCore (payrollDay 1 = bulan kalender)', () => {
  const flows = TXS.filter((tx) => !KB.isTransferLikeTx(tx));
  const series = core.monthlyCashflowSeries(flows, '2026-12', 1, 12);
  const income = series.reduce((s, m) => s + m.incomeTotal, 0);
  const expense = series.reduce((s, m) => s + m.expenseTotal, 0);
  const r = recap();
  assert.equal(r.income, income);
  assert.equal(r.expense, expense);
  assert.equal(KB.isTransferLikeTx({ kategori: 'Transfer ke Tabungan' }), true);
  assert.equal(KB.isTransferLikeTx({ kategori: 'Lainnya', source: 'transfer' }), true);
  assert.equal(KB.isTransferLikeTx({ kategori: 'Transportasi' }), false, '"Transportasi" bukan transfer');
});

test('v3.29 kilas balik: hari tanpa pengeluaran dihitung sejak catatan pertama sampai hari ini', () => {
  const r = recap();
  // 5 Jan s.d. 28 Des 2026 = 358 hari; 8 hari berbelanja (termasuk 1 hari valas).
  assert.deepEqual(r.noSpend, { days: 350, trackedDays: 358, since: '2026-01-05' });
  const past = recap({ year: '2025', today: '2026-12-28' });
  assert.deepEqual(past.noSpend, { days: 0, trackedDays: 1, since: '2025-12-31' }, 'tahun lampau berhenti di 31 Des');
});

test('v3.29 kilas balik: kekayaan dari snapshot awal/akhir tahun + target tercapai', () => {
  const r = recap();
  assert.deepEqual(r.netWorth, { from: '2026-12-01', to: '2026-12-28', start: 100000000, end: 110000000, change: 10000000, changePct: 10 });
  assert.deepEqual(r.goalsReached, [
    { name: 'Dana Darurat', reachedOn: '2026-08-01' },
    { name: 'Laptop', reachedOn: '' }
  ], 'g1 bertanggal 2026, g2 tanpa riwayat masuk tahun bawaan, g4 tercapai 2025');
  const r2025 = recap({ year: '2025' });
  assert.deepEqual(r2025.goalsReached, [{ name: 'Liburan', reachedOn: '2025-11-11' }]);
  assert.equal(r2025.netWorth, null, 'satu snapshot di 2025 tidak cukup');
});

test('v3.29 kilas balik: kondisi kosong < 10 transaksi dan daftar tahun berdata', () => {
  const few = KB.computeKilasBalik({ transactions: TXS.slice(0, 9), wallets: WALLETS, year: '2026', today: '2026-12-28', core });
  assert.equal(few.enough, false);
  assert.equal(few.txCount, 9);
  assert.equal(KB.MIN_TX, 10);
  assert.deepEqual(KB.recapYearsWithData(TXS, '2026-12-28', core), ['2026', '2025'], '2027 (tanggal depan) tidak membuka tahun baru');
  assert.deepEqual(KB.recapYearsWithData(TXS, '2027-02-01', core), ['2027', '2026', '2025']);
  assert.deepEqual(KB.recapYearsWithData([], '2027-02-01', core), ['2026'], 'tahun bawaan selalu ada');
});

test('v3.29 kilas balik: gambar dengan Sembunyikan nominal = nol rupiah, keterangan tidak pernah ikut', () => {
  const r = recap();
  const hidden = KB.buildShareModel(r, { hideAmounts: true });
  const hiddenJson = JSON.stringify(hidden);
  assert.doesNotMatch(hiddenJson, /Rp/, 'tidak ada rupiah saat nominal disembunyikan');
  for (const n of ['5.300.000', '5,3', '20.000.000', '14,7', '3.000.000', '10.000.000']) {
    assert.ok(!hiddenJson.includes(n), `angka nominal ${n} tidak boleh muncul`);
  }
  assert.deepEqual(hidden.flows, []);
  assert.deepEqual(hidden.categories.map((c) => [c.rank, c.label, c.value]), [[1, 'Elektronik', '57%'], [2, 'Makanan', '30%'], [3, 'Hiburan', '7,5%']]);
  assert.equal(hidden.hero.value, '74%', 'rasio menabung 73,5% dibulatkan');
  assert.ok(hidden.tiles.length <= 4);
  assert.equal(KB.buildShareModel(r, {}).flows.length, 0, 'bawaan = sembunyikan nominal');

  const shown = KB.buildShareModel(r, { hideAmounts: false });
  assert.match(JSON.stringify(shown), /Rp 5,3 jt/);
  assert.equal(shown.flows.length, 3);
  for (const model of [hidden, shown]) {
    assert.doesNotMatch(JSON.stringify(model), /rahasia/, 'keterangan transaksi tidak boleh masuk gambar');
  }
});

test('v3.29 kilas balik: format ringkas rupiah dan persen', () => {
  assert.equal(KB.compactRupiah(12300000), 'Rp 12,3 jt');
  assert.equal(KB.compactRupiah(12300000, true), 'Rp 12.3M');
  assert.equal(KB.compactRupiah(1500000000), 'Rp 1,5 M');
  assert.equal(KB.compactRupiah(450000), 'Rp 450 rb');
  assert.equal(KB.compactRupiah(950), 'Rp 950');
  assert.equal(KB.compactRupiah(-2500000), '−Rp 2,5 jt');
  assert.equal(KB.formatPct(7.54), '7,5%');
  assert.equal(KB.formatPct(7.54, true), '7.5%');
  assert.equal(KB.formatPct(56.6), '57%');
  assert.equal(KB.formatPct(-12.4), '−12%');
});

/* ---------------- Sheet dalam aplikasi (DOM tiruan) ---------------- */

function fakeEl() {
  return {
    style: {}, textContent: '', disabled: false, clientWidth: 390, scrollLeft: 0,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, getAttribute: () => null, addEventListener() {}, removeEventListener() {},
    focus() {}, remove() {}, appendChild() {}, scrollTo() {},
    querySelector: () => fakeEl(), querySelectorAll: () => []
  };
}

function loadSheet(DB, opts = {}) {
  const rendered = [];
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    Intl, Promise, Date, Math, JSON, Object, Array, Number, String, Set, Map,
    DB,
    hideNominal: Boolean(opts.hideNominal),
    localToday: () => '2026-12-28',
    t: (k) => k,
    escapeHtmlJS: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    formatRupiah: (a) => (sandbox.hideNominal ? 'Rp ••••••' : 'Rp ' + Math.round(a)),
    mkActionAttrs: (a) => 'data-action="' + a + '"',
    renderHtml: (el, html) => { rendered.push(html); },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (fn) => fn(),
    addEventListener() {}, removeEventListener() {},
    localStorage: { getItem: () => null, setItem() {} },
    document: {
      body: fakeEl(), head: fakeEl(), documentElement: fakeEl(),
      activeElement: null,
      addEventListener() {}, removeEventListener() {},
      createElement: () => fakeEl(),
      getElementById: () => null,
      contains: () => false
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/finance-analysis-core.js'), sandbox);
  vm.runInContext(read('web/ui-kilas-balik.js'), sandbox);
  return { sandbox, rendered };
}

test('v3.29 kilas balik: sheet meng-escape nama kategori dan menghormati mode sembunyi nominal', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const txs = TXS.map((tx) => (tx.kategori === 'Elektronik' ? Object.assign({}, tx, { kategori: evil }) : tx));
  const DB = { transactions: txs, wallets: WALLETS, snapshots: SNAPSHOTS, goals: GOALS, goalHistory: GOAL_HISTORY };
  const before = JSON.stringify(DB);

  const shown = loadSheet(DB);
  shown.sandbox.openKilasBalik('2026');
  const html = shown.rendered.join('\n');
  assert.ok(!html.includes('<img src=x'), 'nama kategori mentah tidak boleh masuk markup');
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /Rp 20000000/, 'nominal tampil saat mode sembunyi mati');
  assert.match(html, /mk-privacy-target/);
  assert.equal((html.match(/data-kb-slide="/g) || []).length, 7, 'intro, arus kas, kategori, momen, hari, kekayaan, bagikan');
  assert.match(html, /data-action="kbShareImage"/);
  assert.match(html, /id="mkKbHideAmounts" checked/, 'Sembunyikan nominal bawaan AKTIF');
  assert.doesNotMatch(html, /rahasia/, 'keterangan transaksi tidak tampil');

  const masked = loadSheet(DB, { hideNominal: true });
  masked.sandbox.openKilasBalik('2026');
  assert.doesNotMatch(masked.rendered.join('\n'), /Rp [−\d]/, 'mode sembunyi nominal: tidak ada rupiah di sheet');
  assert.equal(JSON.stringify(DB), before, 'sheet hanya membaca DB');
});

test('v3.29 kilas balik: tahun kosong menampilkan pesan ramah, bukan kartu angka nol', () => {
  const s = loadSheet({ transactions: TXS.slice(0, 3), wallets: WALLETS });
  s.sandbox.openKilasBalik('2026');
  const html = s.rendered.join('\n');
  assert.equal((html.match(/data-kb-slide="/g) || []).length, 1);
  assert.match(html, /kb\.empty_title/);
  assert.match(html, /kb\.empty_body/);
  assert.doesNotMatch(html, /kbShareImage/, 'tanpa tombol bagikan saat data kurang');
});

test('v3.29 kilas balik keamanan: sheet di bawah overlay kunci PIN dan ditutup saat aplikasi terkunci', () => {
  const src = read('web/ui-kilas-balik.js');
  const acct = read('web/ui-feat-account.js');
  const sheetZ = Number(/\.mk-kb-sheet \{[^}]*z-index: (\d+);/.exec(src)[1]);
  const overlayZ = Number(/ov\.id = 'mkPinLockOverlay';\s*ov\.className = '[^']*\bz-\[(\d+)\]/.exec(acct)[1]);
  assert.equal(overlayZ, 90);
  assert.ok(sheetZ < overlayZ, `sheet (${sheetZ}) harus di bawah overlay kunci PIN (${overlayZ})`);
  assert.match(read('src/styles.html'), /position: fixed; z-index: 71;/);
  assert.ok(sheetZ > 71, `sheet (${sheetZ}) tetap di atas sheet aksi 70/71`);

  const body = (name) => new RegExp(`function ${name}\\(\\) \\{([\\s\\S]*?)\\n  \\}`).exec(acct)[1];
  assert.match(body('closeSensitiveSheets'), /typeof root\.closeKilasBalik === 'function'\) root\.closeKilasBalik\(\)/);
  const lock = body('lockForIdle');
  assert.ok(lock.indexOf('closeSensitiveSheets()') !== -1, 'lockForIdle menutup sheet');
  assert.ok(lock.indexOf('closeSensitiveSheets()') < lock.indexOf('verifyAppPinIfEnabled()'), 'ditutup sebelum verifikasi PIN/biometrik');
  assert.match(body('showPinLockOverlay'), /closeSensitiveSheets\(\);/, 'jalur kunci biometrik juga menutup sheet');
});

test('v3.29 kilas balik: closeKilasBalik membuang DOM sheet dan melepas listener keyboard di document', () => {
  const { sandbox } = loadSheet({ transactions: TXS, wallets: WALLETS });
  const added = [];
  const removed = [];
  let sheetEl = null;
  let sheetRemoved = false;
  sandbox.document.addEventListener = (type, fn) => added.push([type, fn]);
  sandbox.document.removeEventListener = (type, fn) => removed.push([type, fn]);
  sandbox.document.body.appendChild = (el) => { sheetEl = el; el.remove = () => { sheetRemoved = true; }; };
  sandbox.openKilasBalik('2026');
  assert.ok(sheetEl, 'sheet ditempel ke body');
  assert.equal(added.length, 1);
  assert.equal(added[0][0], 'keydown');
  sandbox.closeKilasBalik();
  assert.equal(sheetRemoved, true, 'DOM sheet dibuang');
  assert.deepEqual(removed, [added[0]], 'listener keydown yang sama dilepas');
  sandbox.closeKilasBalik();
  assert.equal(removed.length, 1, 'penutupan kedua (mis. dari kunci PIN) aman tanpa efek');
});

/* ---------------- Kartu musiman (lazy-modules.js) ---------------- */

function loadLazy({ today = '2026-12-28', DB = {}, storage = {} } = {}) {
  const store = new Map(Object.entries(storage));
  const els = {};
  const el = (id) => (els[id] = els[id] || { id, textContent: '', cls: new Set(['hide']), classList: { add(c) { els[id].cls.add(c); }, remove(c) { els[id].cls.delete(c); } } });
  const appended = [];
  const sandbox = {
    console, Promise, DB, isDataReady: true,
    localToday: () => today,
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    document: { createElement: () => ({}), getElementById: el, head: { appendChild: (s) => appended.push(s.src) } }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/lazy-modules.js'), sandbox);
  return { sandbox, els, store, appended };
}

const tenTx = Array.from({ length: 10 }, (_, i) => ({ tanggal: `2026-0${(i % 9) + 1}-10` }));

test('v3.29 kartu musiman: 15 Des – 31 Jan, tahun bawaan sama dengan modul', () => {
  const g = loadLazy().sandbox.mkLazy.__gates;
  assert.equal(g.kilasBalikSeasonYear('2026-12-14'), '');
  assert.equal(g.kilasBalikSeasonYear('2026-12-15'), '2026');
  assert.equal(g.kilasBalikSeasonYear('2026-12-31'), '2026');
  assert.equal(g.kilasBalikSeasonYear('2027-01-01'), '2026');
  assert.equal(g.kilasBalikSeasonYear('2027-01-31'), '2026');
  assert.equal(g.kilasBalikSeasonYear('2027-02-01'), '');
  assert.equal(g.kilasBalikSeasonYear('2026-07-01'), '');
  for (const d of ['2026-12-15', '2026-12-31', '2027-01-01', '2027-01-31']) {
    assert.equal(g.kilasBalikSeasonYear(d), KB.defaultRecapYear(d), `paritas tahun ${d}`);
  }
});

test('v3.29 kartu musiman: tampil tanpa memuat modul, bisa ditutup per tahun', () => {
  const on = loadLazy({ DB: { transactions: tenTx } });
  on.sandbox.renderKilasBalikCard();
  assert.equal(on.els.kilasBalikCard.cls.has('hide'), false, 'kartu tampil di musimnya');
  assert.equal(on.els.kilasBalikCardYear.textContent, '2026');
  assert.deepEqual(on.appended, [], 'ui-kilas-balik.js tidak diunduh hanya untuk kartu');

  on.sandbox.dismissKilasBalikCard();
  assert.equal(on.els.kilasBalikCard.cls.has('hide'), true);
  assert.equal(on.store.get('mk_kilas_balik_card_v1'), JSON.stringify({ dismissedYear: '2026' }));
  on.sandbox.renderKilasBalikCard();
  assert.equal(on.els.kilasBalikCard.cls.has('hide'), true, 'tetap tertutup untuk tahun yang sama');

  const nextSeason = loadLazy({ today: '2027-12-20', DB: { transactions: tenTx.map((t) => ({ tanggal: t.tanggal.replace('2026', '2027') })) }, storage: { mk_kilas_balik_card_v1: '{"dismissedYear":"2026"}' } });
  nextSeason.sandbox.renderKilasBalikCard();
  assert.equal(nextSeason.els.kilasBalikCard.cls.has('hide'), false, 'musim berikutnya muncul lagi');

  const offSeason = loadLazy({ today: '2026-11-30', DB: { transactions: tenTx } });
  offSeason.sandbox.renderKilasBalikCard();
  assert.equal(offSeason.els.kilasBalikCard.cls.has('hide'), true);

  const thin = loadLazy({ DB: { transactions: tenTx.slice(0, 9) } });
  thin.sandbox.renderKilasBalikCard();
  assert.equal(thin.els.kilasBalikCard.cls.has('hide'), true, '< 10 transaksi: kartu tidak ditawarkan');

  const broken = loadLazy({ DB: { transactions: tenTx }, storage: { mk_kilas_balik_card_v1: 'rusak{' } });
  broken.sandbox.renderKilasBalikCard();
  assert.equal(broken.els.kilasBalikCard.cls.has('hide'), false, 'state rusak tidak mematikan kartu');
});

/* ---------------- Wiring ---------------- */

function parseArray(src, name) {
  const m = new RegExp(`(?:const|var) ${name} = \\[([\\s\\S]*?)\\];`).exec(src);
  assert.ok(m, name);
  return [...m[1].replace(/\/\/[^\n]*/g, '').matchAll(/'([^']+\.js)'/g)].map((x) => x[1]);
}

function loadI18n() {
  const html = read('src/i18n.html');
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  const sandbox = { localStorage: { getItem: () => 'id', setItem() {} }, document: { addEventListener() {}, querySelectorAll: () => [] }, window: {} };
  return vm.runInNewContext(`${m[1]}\n({ id: I18N.id, en: I18N.en });`, sandbox);
}

test('v3.29 kilas balik wiring: pintu masuk Laporan + Dashboard, modul lazy, back Android', () => {
  const laporan = read('src/laporan.html');
  const dashboard = read('src/dashboard.html');
  assert.match(laporan, /data-action="openKilasBalik"[^>]*data-i18n-title="kb\.open_title"/);
  assert.match(laporan, /data-i18n="lap\.kilas_balik"/);
  assert.match(dashboard, /<div id="kilasBalikCard" class="hide /, 'kartu tersembunyi sampai gerbang mengizinkan');
  assert.match(dashboard, /data-action="dismissKilasBalikCard"/);
  assert.match(dashboard, /data-action="openKilasBalik"/);
  const build = read('build.mjs');
  const lazySrc = read('web/lazy-modules.js');
  assert.ok(parseArray(build, 'LAZY_MODULES').includes('ui-kilas-balik.js'));
  assert.ok(parseArray(lazySrc, 'LAZY_MODULE_FILES').includes('ui-kilas-balik.js'));
  for (const group of ['WEB_MODULES', 'UI_CORE_MODULES', 'UI_FEATURES_MODULES', 'UI_PRO_MODULES']) {
    assert.ok(!parseArray(build, group).includes('ui-kilas-balik.js'), `tidak eager di ${group}`);
  }
  const { sandbox } = loadLazy();
  assert.deepEqual([...sandbox.mkLazy.modulesForAction('openKilasBalik')], ['ui-kilas-balik.js']);
  assert.match(lazySrc, /mkLazyRender\.register\('dashboard', 'renderKilasBalikCard', renderKilasBalikCard\)/);
  assert.match(read('web/native-bridge.js'), /getElementById\('mkKilasBalikSheet'\)[\s\S]{0,80}root\.closeKilasBalik\(\)/);
});

test('v3.29 kilas balik: hanya membaca, tanpa innerHTML/inline handler, reduced-motion dihormati', () => {
  const src = read('web/ui-kilas-balik.js');
  assert.doesNotMatch(src, /callServer|refreshFromServer|localStorage\.setItem|\.innerHTML\s*=|insertAdjacentHTML/);
  assert.doesNotMatch(src, /\son(click|change|input|keydown)=/);
  assert.match(src, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(src, /saveOrShareFile\(blob, name, 'image\/png'\)/);
  assert.match(src, /IMG_W = 1080/);
  assert.match(src, /IMG_H = 1350/);
  assert.match(src, /plus-jakarta|Plus Jakarta Sans/i);
  // Keyboard: Escape/panah ditangkap di document (fokus yang jatuh ke
  // <body> tetap tertangani) dan tombol tidak memakai disabled yang
  // membuang fokus.
  assert.match(src, /doc\.addEventListener\('keydown', onSheetKeydown\)/);
  assert.match(src, /doc\.removeEventListener\('keydown', onSheetKeydown\)/);
  assert.doesNotMatch(src, /\.disabled = /);
  assert.match(src, /prev\.setAttribute\('aria-disabled'/);
});

test('v3.29 kilas balik i18n: semua kunci kb.* yang dipakai ada di ID dan EN', () => {
  const dict = loadI18n();
  const used = new Set();
  const sources = [read('web/ui-kilas-balik.js'), read('src/dashboard.html'), read('src/laporan.html')];
  for (const src of sources) {
    for (const m of src.matchAll(/['"](kb\.[a-z_]+)['"]/g)) used.add(m[1]);
  }
  assert.ok(used.size >= 40, `kunci kb.* terkumpul ${used.size}`);
  for (const key of [...used, 'lap.kilas_balik']) {
    assert.ok(Object.prototype.hasOwnProperty.call(dict.id, key), `ID: ${key}`);
    assert.ok(Object.prototype.hasOwnProperty.call(dict.en, key), `EN: ${key}`);
  }
});
