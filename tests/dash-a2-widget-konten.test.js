const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const FinanceAnalysis = require('../web/finance-analysis.js');

// FASE A2 — widget/konten dashboard baru (saran audit 6, 7, 8, 9, 11).
// Gaya tes mengikuti repo: asersi statis atas sumber untuk kontrak
// markup/wiring, plus eksekusi nyata lewat vm (pola
// tests/admin-notifications-ui.test.js) untuk logika render, kondisi
// tampil/sembunyi, dan kalkulasi kalimat tren. Semua fixture ada di
// dalam repo; tanggal memakai komponen kalender LOKAL supaya lolos
// di TZ=Asia/Jakarta DAN TZ=UTC.

const dashboardHtml = fs.readFileSync('src/dashboard.html', 'utf8');
const assetsHtml = fs.readFileSync('src/aset.html', 'utf8');
const uiDashboardJs = fs.readFileSync('web/ui-dashboard.js', 'utf8');
const uiChartsJs = fs.readFileSync('web/ui-feat-charts.js', 'utf8');
const uiBudgetJs = fs.readFileSync('web/ui-budget.js', 'utf8');
const uiOnboardingJs = fs.readFileSync('web/ui-feat-onboarding.js', 'utf8');
const supabaseAuthJs = fs.readFileSync('web/supabase-auth.js', 'utf8');

/* ============================================================
   Fake DOM + harness vm
   ============================================================ */

function createStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    _map: map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

function fakeEl(tag) {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  return {
    tagName: tag || 'DIV',
    innerHTML: '',
    innerText: '',
    textContent: '',
    title: '',
    style: {},
    dataset: {},
    _classes: classes,
    _attrs: attrs,
    _listeners: listeners,
    classList: {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c); else classes.add(c);
        } else if (force) classes.add(c); else classes.delete(c);
      },
      contains: (c) => classes.has(c)
    },
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
    dispatch: (type, event) => { (listeners[type] || []).forEach((fn) => fn(event)); },
    querySelectorAll: () => [],
    getContext: () => ({}),
    scrollIntoView: function () { this._scrolledIntoView = true; }
  };
}

const ELEMENT_IDS = [
  'dashRecentList', 'listViewIn', 'listViewOut', 'budgetStrip',
  'dashTrendChart', 'dashTrendLoading', 'dashTrendError', 'dashTrendNoData',
  'dashTrendSentence', 'dashTrendRetry',
  'startHereCard', 'startHereProgress', 'startBadgeTx', 'startBadgeWallets',
  'startBadgePayroll', 'wallet-panel',
  'dash-total-aset', 'dash-saldo-aktif', 'dash-cash-in', 'dash-cash-out',
  'dash-hutang', 'dash-piutang', 'dash-total-investasi',
  'kalenderMonthLabel', 'kalenderTotalIn', 'kalenderTotalOut', 'kalenderTotalNet',
  'financialGoals'
];

function makeDB(overrides) {
  return Object.assign({
    transactions: [],
    budgets: [],
    wallets: [{ id: 'w1', name: 'BCA', kind: 'bank', openingBalance: 0 }],
    assets: [],
    goals: [],
    categories: { pemasukan: ['Gaji'], pengeluaran: ['Makan', 'Transport'] },
    currentPeriod: '2026-11',
    // Sprint 1 UX (v3.20.34): default produksi DB.payrollDay = 28
    // (web/ui-state.js) — mock harus sama, kalau tidak langkah gajian
    // kartu "Mulai di sini" terhitung selesai dari data.
    payrollDay: 28,
    primaryBankWalletId: '',
    snapshots: [],
    transfers: [],
    recurring: [],
    debtDueDates: {},
    entities: { UtangApp: [], UtangPerson: [], Piutang: [] }
  }, overrides || {});
}

function loadDashA2(lang) {
  const localStorage = createStorage(lang ? { lang } : { lang: 'id' });
  const elements = {};
  for (const id of ELEMENT_IDS) elements[id] = fakeEl('DIV');
  elements.dashTrendChart = fakeEl('CANVAS');
  const calls = { openForm: [], switchView: [], settingPayrollDay: 0, ensureChart: 0 };
  const warned = [];
  const sandbox = {
    localStorage,
    document: {
      documentElement: { classList: { contains: () => false } },
      addEventListener: () => {},
      querySelectorAll: () => [],
      getElementById: (id) => elements[id] || null
    },
    navigator: { onLine: true },
    Swal: { fire: async () => ({ isConfirmed: false }), close: () => {} },
    FinanceAnalysis,
    isDataReady: true,
    console: { warn: (...a) => warned.push(a), error: () => {}, log: () => {} },
    setTimeout,
    clearTimeout,
    openForm: (...args) => calls.openForm.push(args),
    switchView: (...args) => calls.switchView.push(args),
    settingPayrollDay: () => { calls.settingPayrollDay += 1; },
    renderAssets: () => {},
    walletBalances: () => ({}),
    walletOptions: () => ''
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/error-messages.js', 'utf8'), sandbox, { filename: 'error-messages.js' });
  vm.runInContext(fs.readFileSync('web/ui-state.js', 'utf8'), sandbox, { filename: 'ui-state.js' });
  const i18nHtml = fs.readFileSync('src/i18n.html', 'utf8');
  const scriptMatch = i18nHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'expected <script> block in src/i18n.html');
  vm.runInContext(scriptMatch[1], sandbox, { filename: 'i18n.html' });
  // renderHtml asli butuh DOMParser (tidak ada di vm): ganti dengan
  // stub yang menulis innerHTML apa adanya — cukup untuk menguji
  // logika render, bukan sanitasi (pola tests/admin-notifications-ui).
  sandbox.renderHtml = (el, html) => { if (el) el.innerHTML = html == null ? '' : String(html); };
  vm.runInContext(uiDashboardJs, sandbox, { filename: 'ui-dashboard.js' });
  vm.runInContext(uiChartsJs, sandbox, { filename: 'ui-feat-charts.js' });
  vm.runInContext(uiBudgetJs, sandbox, { filename: 'ui-budget.js' });
  vm.runInContext(uiOnboardingJs, sandbox, { filename: 'ui-feat-onboarding.js' });
  // ui-state.js me-reset isDataReady=false saat dimuat: nyalakan lagi
  // di sini (di aplikasi nyata ini dilakukan finishReadyUiState).
  sandbox.isDataReady = true;
  sandbox.DB = makeDB();
  return { sandbox, elements, localStorage, calls, warned };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

function tx(id, tanggal, tipe, kategori, nominal, keterangan) {
  return { id, tanggal, tipe, kategori, nominal, keterangan: keterangan || kategori };
}

/* ============================================================
   SARAN 9 — urutan mobile (statis)
   ============================================================ */

test('A2/9 urutan mobile: DICABUT v3.20.29 — urutan global menggantikan order-1/order-2 Fase A (kunci lengkap: tests/dashboard-order.test.js)', () => {
  // v3.20.29 (PR #29): urutan khusus mobile Fase A dicabut. Dompet (#3)
  // kini di alur utama sebelum grid; kalender (#5) di dalam grid kiri;
  // Utang & Piutang di kolom kanan grid. Tidak boleh ada lagi class
  // order-* yang membuat visual berlawanan dengan DOM. (Regex memakai
  // \b agar "border-2" pada spinner tren tidak ikut tercocok.)
  assert.doesNotMatch(dashboardHtml, /class="[^"]*\border-[12]\b/, 'tidak boleh ada class order-* di dashboard');
  assert.doesNotMatch(dashboardHtml, /saran 9 opsi \(a\): order dibalik/, 'komentar order Fase A harus diperbarui');
  assert.match(dashboardHtml, /DICABUT: Dompet kini #3 di alur utama/, 'pencabutan urutan Fase A harus terdokumentasi di markup');
  const walletPos = dashboardHtml.indexOf('id="wallet-panel"');
  const gridPos = dashboardHtml.indexOf('xl:grid-cols-12');
  assert.ok(walletPos > -1 && gridPos > -1 && walletPos < gridPos, 'Dompet harus di alur utama SEBELUM grid kalender');
});

/* ============================================================
   SARAN 6 — widget "Transaksi Terakhir"
   ============================================================ */

test('A2 net worth: grafik 6 bulan ada di dashboard tepat setelah hero', () => {
  const heroPos = dashboardHtml.indexOf('id="dash-total-aset"');
  const chartPos = dashboardHtml.indexOf('id="netWorthChart"');
  const quickAddPos = dashboardHtml.indexOf('id="quickAddCard"');
  assert.ok(heroPos >= 0 && chartPos > heroPos && chartPos < quickAddPos,
    'grafik net worth harus tampil di dekat hero dashboard');
  assert.doesNotMatch(assetsHtml, /id="netWorthChart"/, 'grafik net worth tidak lagi berada di halaman Aset');
  assert.match(dashboardHtml, /data-i18n="dash\.months_6"/);
  assert.match(uiChartsJs, /computeNetWorthSeries\(DB, DB\.currentPeriod, 1, 6\)/,
    'grafik harus memakai 6 periode kalender, bukan siklus gajian');
  assert.match(uiDashboardJs, /renderNetWorthChart\(\)/, 'grafik harus dirender bersama dashboard');
});

test('A2/6 wadah widget ada di bawah kalender, di kolom yang sama', () => {
  assert.match(dashboardHtml, /id="dashRecentList"/);
  assert.match(dashboardHtml, /data-i18n="dash\.recent_title"/);
  assert.match(dashboardHtml, /data-action="switchView" data-args='\["histori"\]'/, 'tautan "Lihat Semua" membuka Histori');
  const calPos = dashboardHtml.indexOf('id="kalenderGrid"');
  const recentPos = dashboardHtml.indexOf('id="dashRecentList"');
  const walletPos = dashboardHtml.indexOf('id="wallet-panel"');
  const hutangPos = dashboardHtml.indexOf('id="dash-hutang"');
  assert.ok(calPos > -1 && recentPos > calPos && recentPos < hutangPos,
    'kartu Transaksi Terakhir harus berada setelah kalender dan sebelum Utang & Piutang');
  assert.ok(walletPos > -1 && walletPos < calPos,
    'v3.20.29: Dompet (#3) harus berada sebelum kalender (#5) — di alur utama, bukan di kolom kanan grid');
  assert.match(uiDashboardJs, /function renderRecentTransactions\(txs\)/);
  assert.match(uiDashboardJs, /buildDashTxItemHtml\(tx,/, 'render memakai ulang buildDashTxItemHtml, bukan render baru');
  assert.match(uiDashboardJs, /\.slice\(0, 5\)/, 'maksimal 5 transaksi terakhir');
});

test('A2/6 render: 5 terakhir, terbaru dulu, nominal bertanda +/−, tanpa load data baru', () => {
  const { sandbox, elements } = loadDashA2();
  sandbox.DB = makeDB({
    transactions: [
      tx('t1', '2026-11-01', 'Pengeluaran', 'Makan', 25000, 'kopi'),
      tx('t2', '2026-11-03', 'Pemasukan', 'Gaji', 8000000, 'gaji'),
      tx('t3', '2026-11-05', 'Pengeluaran', 'Transport', 15000, 'ojek'),
      tx('t4', '2026-11-07', 'Pengeluaran', 'Makan', 50000, 'makan siang'),
      tx('t5', '2026-11-09', 'Pemasukan', 'Gaji', 500000, 'bonus'),
      tx('t6', '2026-11-12', 'Pengeluaran', 'Transport', 20000, 'bensin'),
      tx('t7', '2026-11-15', 'Pengeluaran', 'Makan', 75000, 'makan malam')
    ]
  });
  sandbox.renderDashboard();
  const html = elements.dashRecentList.innerHTML;
  assert.equal((html.match(/ph ph-receipt/g) || []).length, 5, 'tepat 5 baris walau ada 7 transaksi');
  assert.ok(html.indexOf('makan malam') < html.indexOf('bensin'), 'terbaru (15 Nov) dulu');
  assert.ok(!html.includes('kopi'), 'transaksi ke-6/7 (terlama) tidak tampil');
  assert.match(html, /\+Rp\s500\.000/, 'pemasukan bertanda +');
  assert.match(html, /−Rp\s75\.000/, 'pengeluaran bertanda − (U+2212)');
  // Histori memakai render yang sama: ikut bertanda.
  assert.match(elements.listViewIn.innerHTML, /\+Rp\s8\.000\.000/);
});

test('A2/6 render: kategori null tidak menggagalkan dashboard', () => {
  const { sandbox, elements } = loadDashA2();
  const row = tx('empty-category', '2026-11-12', 'Pemasukan', null, 125000, 'bonus');
  sandbox.DB = makeDB({ transactions: [row] });
  assert.doesNotThrow(() => sandbox.renderDashboard());
  assert.match(elements.listViewIn.innerHTML, /bonus/);
});

test('A2/6 empty state memakai ulang placeholder + pesan campuran, dan Utang/Piutang dikecualikan', () => {
  const { sandbox, elements } = loadDashA2();
  sandbox.renderDashboard();
  assert.match(elements.dashRecentList.innerHTML, /Belum ada transaksi pada siklus ini\./);
  assert.match(elements.dashRecentList.innerHTML, /\+ Catat Pengeluaran/);

  sandbox.DB = makeDB({
    transactions: [
      tx('d1', '2026-11-10', 'Pemasukan', 'UtangPerson - Budi', 100000, 'bayar utang'),
      tx('d2', '2026-11-11', 'Pengeluaran', 'Piutang - Ani', 50000, 'pinjamkan'),
      tx('d3', '2026-11-12', 'Pengeluaran', 'Makan', 30000, 'nasi')
    ]
  });
  sandbox.renderDashboard();
  const html = elements.dashRecentList.innerHTML;
  assert.equal((html.match(/ph ph-receipt/g) || []).length, 1, 'hanya transaksi biasa yang tampil');
  assert.match(html, /nasi/);
  assert.doesNotMatch(html, /bayar utang|pinjamkan/);
});

/* ============================================================
   SARAN 7 — sparkline tren 6 siklus
   ============================================================ */

test('A2/7 kartu tren tidak memakai class arbitrary yang hilang dari Tailwind purge (jebakan audit saran 1)', () => {
  // web/vendor/tailwind.min.css adalah build purge statis: class
  // arbitrary seperti h-[90px] / max-w-[55%] / border-t-brand TIDAK
  // ada di sana (0 kemunculan) sehingga tidak berpengaruh — judul
  // sempat terpotong "Tr…" di screenshot 360px sebelum diperbaiki.
  // Invarian: class arbitrary hanya boleh dipakai bila ADA di CSS
  // purge; bila tidak ada, wajib inline style. (Bila Worker A1 kelak
  // meregenerasi tailwind.min.css dan class itu muncul, larangan ini
  // melonggar sendiri — yang tetap berlaku adalah struktur barisnya.)
  const css = fs.readFileSync('web/vendor/tailwind.min.css', 'utf8');
  if (!css.includes('90px')) {
    assert.doesNotMatch(dashboardHtml, /h-\[90px\]/, 'tinggi chart harus inline style, bukan class arbitrary');
  }
  if (!css.includes('55%')) {
    assert.doesNotMatch(dashboardHtml, /max-w-\[55%\]/, 'kalimat tren tidak boleh dijepit max-w arbitrary di samping judul');
  }
  if (!css.includes('border-t-brand')) {
    assert.doesNotMatch(dashboardHtml, /border-t-brand/, 'spinner tidak boleh memakai border-t-brand yang hilang');
  }
  assert.match(dashboardHtml, /id="dashTrendSentence" class="mt-1\.5 text-xs/, 'kalimat tren di baris sendiri di bawah judul');
  assert.match(dashboardHtml, /style="height:90px"/, 'tinggi chart 90px via inline style');
});

test('A2/7 kalimat tren: naik/turun/sama/persen dibulatkan, siklus pertama tanpa pembanding', () => {
  const { sandbox } = loadDashA2();
  const base = (out5, out6) => [
    { period: '2026-06', incomeTotal: 0, expenseTotal: 0 },
    { period: '2026-07', incomeTotal: 0, expenseTotal: 0 },
    { period: '2026-08', incomeTotal: 0, expenseTotal: 0 },
    { period: '2026-09', incomeTotal: 0, expenseTotal: 0 },
    { period: '2026-10', incomeTotal: 5000000, expenseTotal: out5 },
    { period: '2026-11', incomeTotal: 5000000, expenseTotal: out6 }
  ];
  assert.equal(sandbox.buildDashTrendSentence(base(1000000, 1120000)), 'Pengeluaran naik 12% vs siklus lalu');
  assert.equal(sandbox.buildDashTrendSentence(base(1000000, 850000)), 'Pengeluaran turun 15% vs siklus lalu');
  assert.equal(sandbox.buildDashTrendSentence(base(1000000, 1004000)), 'Pengeluaran sama seperti siklus lalu');
  assert.equal(sandbox.buildDashTrendSentence(base(0, 250000)), 'Pengeluaran mulai tercatat siklus ini');
  assert.equal(sandbox.buildDashTrendSentence(base(0, 0)), 'Belum ada data arus kas 6 siklus terakhir.');
});

test('A2/7 kalimat tren memakai kamus (EN) — bukan string hardcode', () => {
  const { sandbox } = loadDashA2('en');
  const series = [
    { period: '2026-06', incomeTotal: 0, expenseTotal: 0 },
    { period: '2026-07', incomeTotal: 0, expenseTotal: 0 },
    { period: '2026-08', incomeTotal: 0, expenseTotal: 0 },
    { period: '2026-09', incomeTotal: 0, expenseTotal: 0 },
    { period: '2026-10', incomeTotal: 5000000, expenseTotal: 1000000 },
    { period: '2026-11', incomeTotal: 5000000, expenseTotal: 1120000 }
  ];
  assert.equal(sandbox.buildDashTrendSentence(series), 'Spending up 12% vs last cycle');
});

test('A2/7 tanpa data: kartu menampilkan pesan kosong dan TIDAK memuat Chart.js', async () => {
  const { sandbox, elements, calls } = loadDashA2();
  sandbox.ensureChart = () => { calls.ensureChart += 1; return Promise.resolve(); };
  sandbox.renderDashTrendSparkline();
  await flush();
  assert.equal(calls.ensureChart, 0, 'lazy-load tidak boleh dipicu bila tidak ada data');
  assert.ok(!elements.dashTrendNoData.classList.contains('hide'), 'pesan "belum ada data" tampil');
  assert.ok(elements.dashTrendLoading.classList.contains('hide'), 'indikator loading tidak tampil');
  assert.equal(elements.dashTrendSentence.textContent, '');
});

test('A2/7 ada data + Chart belum termuat: tampil "Memuat grafik…", lalu grafik 2 garis tanpa sumbu', async () => {
  const { sandbox, elements, calls } = loadDashA2();
  sandbox.DB = makeDB({
    transactions: [
      tx('a1', '2026-10-05', 'Pemasukan', 'Gaji', 5000000),
      tx('a2', '2026-10-06', 'Pengeluaran', 'Makan', 1000000),
      tx('a3', '2026-11-05', 'Pemasukan', 'Gaji', 5000000),
      tx('a4', '2026-11-06', 'Pengeluaran', 'Makan', 1120000)
    ]
  });
  let resolveLoad;
  sandbox.ensureChart = () => {
    calls.ensureChart += 1;
    return new Promise((resolve) => { resolveLoad = resolve; });
  };
  sandbox.renderDashTrendSparkline();
  assert.ok(!elements.dashTrendLoading.classList.contains('hide'), 'indikator "Memuat grafik…" tampil selama lazy-load');
  assert.ok(elements.dashTrendError.classList.contains('hide'), 'pesan error belum tampil');

  function FakeChart(ctx, cfg) { this.config = cfg; FakeChart.last = cfg; }
  FakeChart.prototype.destroy = function () { FakeChart.destroyed = (FakeChart.destroyed || 0) + 1; };
  sandbox.Chart = FakeChart;
  resolveLoad();
  await flush();
  await flush();
  assert.equal(calls.ensureChart, 1, 'ensureChart dipanggil sekali');
  assert.ok(FakeChart.last, 'Chart dibuat setelah lazy-load selesai');
  assert.equal(FakeChart.last.data.datasets.length, 2, 'dua garis: pemasukan + pengeluaran');
  assert.equal(FakeChart.last.data.labels.length, 6, 'enam siklus');
  assert.equal(FakeChart.last.options.scales.x.display, false, 'tanpa sumbu X');
  assert.equal(FakeChart.last.options.scales.y.display, false, 'tanpa sumbu Y');
  assert.equal(FakeChart.last.options.plugins.legend.display, false, 'tanpa legenda berat');
  assert.ok(elements.dashTrendLoading.classList.contains('hide'), 'indikator loading hilang setelah grafik jadi');
  assert.match(elements.dashTrendSentence.textContent, /Pengeluaran naik 12% vs siklus lalu/);
  assert.match(elements.dashTrendChart._attrs['aria-label'], /Pengeluaran naik 12%/);
});

test('A2/7 lazy-load gagal: pesan ramah + tombol "Coba lagi" (bukan hanya console.warn), retry memuat ulang', async () => {
  const { sandbox, elements, calls, warned } = loadDashA2();
  sandbox.DB = makeDB({
    transactions: [
      tx('a1', '2026-11-05', 'Pemasukan', 'Gaji', 5000000),
      tx('a2', '2026-11-06', 'Pengeluaran', 'Makan', 1000000)
    ]
  });
  sandbox.ensureChart = () => { calls.ensureChart += 1; return Promise.reject(new Error('jaringan putus')); };
  sandbox.renderDashTrendSparkline();
  await flush();
  await flush();
  assert.equal(calls.ensureChart, 1);
  assert.ok(!elements.dashTrendError.classList.contains('hide'), 'pesan error ramah tampil');
  assert.ok(elements.dashTrendLoading.classList.contains('hide'), 'indikator loading hilang saat gagal');
  assert.match(dashboardHtml, /data-i18n="dash\.trend_error"/, 'teks pesan error hidup di markup lewat kamus');
  assert.ok(warned.length >= 1, 'kegagalan tetap tercatat di console.warn');
  // Retry: tombol memicu pemuatan ulang.
  sandbox.ensureChart = () => { calls.ensureChart += 1; return Promise.resolve(); };
  function FakeChart(ctx, cfg) { FakeChart.last = cfg; }
  FakeChart.prototype.destroy = function () {};
  elements.dashTrendRetry.dispatch('click', { target: {} });
  sandbox.Chart = FakeChart;
  await flush();
  await flush();
  assert.equal(calls.ensureChart, 2, 'tombol "Coba lagi" memanggil ensureChart lagi');
  assert.ok(FakeChart.last, 'grafik tergambar setelah retry berhasil');
  assert.ok(elements.dashTrendError.classList.contains('hide'), 'pesan error hilang setelah retry berhasil');
});

/* ============================================================
   SARAN 8 — strip ringkas budget
   ============================================================ */

test('A2/8 computeBudgetStripInfo: tanpa budget -> hasBudget false; ambang 80/100 dipakai ulang', () => {
  const { sandbox } = loadDashA2();
  sandbox.DB = makeDB();
  assert.equal(sandbox.computeBudgetStripInfo('2026-11').hasBudget, false,
    'tanpa budget bulan ini strip tidak tampil');

  sandbox.DB = makeDB({
    budgets: [
      { id: 'b1', bulan: '2026-11', kategori: 'Makan', jumlah: 1000000 },
      { id: 'b2', bulan: '2026-11', kategori: 'Transport', jumlah: 500000 }
    ],
    transactions: [
      tx('x1', '2026-11-05', 'Pengeluaran', 'Makan', 680000),
      tx('x2', '2026-11-06', 'Pengeluaran', 'Transport', 100000)
    ]
  });
  const info = sandbox.computeBudgetStripInfo('2026-11');
  assert.equal(info.hasBudget, true);
  assert.equal(info.pct.toFixed(0), '52');
  assert.equal(info.nearCount, 0);
  assert.equal(info.overCount, 0);
  assert.equal(info.status, 'safe');
  assert.equal(info.statusText, 'Aman', 'teks status memakai t(\'budget.aman\') yang sudah ada');
});

test('A2/8 strip tampil: aman 68%, mendekati (1 kategori), over (1 kategori); tanpa budget strip hilang', () => {
  const { sandbox, elements } = loadDashA2();
  const setCase = (makanOut) => {
    sandbox.DB = makeDB({
      budgets: [{ id: 'b1', bulan: '2026-11', kategori: 'Makan', jumlah: 1000000 }],
      transactions: makanOut ? [tx('x1', '2026-11-05', 'Pengeluaran', 'Makan', makanOut)] : []
    });
    sandbox.renderDashboard();
  };
  setCase(680000);
  assert.ok(!elements.budgetStrip.classList.contains('hide'), 'strip tampil bila ada budget');
  assert.match(elements.budgetStrip.innerHTML, /Budget aman · 68% terpakai/);
  assert.match(elements.budgetStrip.innerHTML, /width: 68\.0%/);
  assert.match(elements.budgetStrip.innerHTML, /bg-emerald-500/, 'warna status aman sama dengan Budgeting');
  assert.match(elements.budgetStrip.innerHTML, /data-action="switchView"/, 'ketuk strip membuka layar lain');
  assert.match(elements.budgetStrip.innerHTML, /budgeting/, 'ketuk strip membuka Budgeting');

  setCase(850000);
  assert.match(elements.budgetStrip.innerHTML, /Budget: 85% terpakai · 1 kategori mendekati batas/);
  assert.match(elements.budgetStrip.innerHTML, /bg-amber-500/);

  setCase(1200000);
  assert.match(elements.budgetStrip.innerHTML, /Budget: 120% terpakai · 1 kategori over budget/);
  assert.match(elements.budgetStrip.innerHTML, /bg-rose-500/);

  // Tanpa budget sama sekali bulan ini -> strip hilang (jangan tampil "0%").
  sandbox.DB = makeDB({ budgets: [], transactions: [] });
  sandbox.renderDashboard();
  assert.ok(elements.budgetStrip.classList.contains('hide'), 'strip hilang bila tidak ada budget (jangan tampil "0%")');
});

/* ============================================================
   SARAN 11 — kartu "Mulai di sini"
   ============================================================ */

test('A2/11 kriteria akun baru: hanya tanpa transaksi/budget/goal + maks. 1 dompet; pengguna lama tidak pernah melihat', () => {
  const fresh = loadDashA2();
  fresh.sandbox.renderStartHereCard();
  assert.ok(!fresh.elements.startHereCard.classList.contains('hide'), 'akun baru melihat kartu');
  assert.equal(fresh.elements.startHereProgress.textContent, '0 dari 3');

  const old = loadDashA2();
  old.sandbox.DB = makeDB({ transactions: [tx('t1', '2026-11-02', 'Pengeluaran', 'Makan', 10000)] });
  old.sandbox.renderStartHereCard();
  assert.ok(old.elements.startHereCard.classList.contains('hide'), 'pengguna lama (ada transaksi) tidak melihat kartu');

  const twoWallets = loadDashA2();
  twoWallets.sandbox.DB = makeDB({
    wallets: [
      { id: 'w1', name: 'BCA', kind: 'bank', openingBalance: 0 },
      { id: 'w2', name: 'GoPay', kind: 'ewallet', openingBalance: 0 }
    ]
  });
  twoWallets.sandbox.renderStartHereCard();
  assert.ok(twoWallets.elements.startHereCard.classList.contains('hide'), 'dompet tambahan = bukan akun baru lagi');
});

test('A2/11 kartu bertahan setelah transaksi pertama bila pernah tampil saat baru (flag seen)', () => {
  const { sandbox, elements } = loadDashA2();
  sandbox.renderStartHereCard();
  assert.ok(!elements.startHereCard.classList.contains('hide'), 'akun baru melihat kartu');
  // Catat transaksi pertama TANPA mengetuk langkah apa pun.
  sandbox.DB.transactions.push(tx('t1', '2026-11-02', 'Pengeluaran', 'Makan', 10000));
  sandbox.renderStartHereCard();
  assert.ok(!elements.startHereCard.classList.contains('hide'), 'kartu tetap memandu (1 dari 3) sampai 2 langkah selesai');
  assert.equal(elements.startHereProgress.textContent, '1 dari 3');
});

test('A2/11 langkah: ketuk dompet TIDAK menandai selesai (A5 Sprint 1 UX); dompet kedua dari data yang menandai + transaksi pertama = kartu hilang sendiri', () => {
  const { sandbox, elements, calls, localStorage } = loadDashA2();
  sandbox.renderStartHereCard();
  assert.ok(!elements.startHereCard.classList.contains('hide'));

  // Ketuk langkah "Cek dompetmu": membuka dashboard + scroll, TAPI
  // tidak menandai selesai (Sprint 1 UX v3.20.34 A5 — status langkah
  // diturunkan dari data, bukan dari ketukan).
  const stepBtn = { dataset: { startStep: 'wallets' }, closest: (sel) => (sel === '[data-start-step]' ? stepBtn : null) };
  elements.startHereCard.dispatch('click', { target: stepBtn });
  assert.deepEqual(calls.switchView, [['dashboard']], 'ketuk dompet membuka dashboard');
  assert.ok(elements['wallet-panel']._scrolledIntoView, 'panel dompet di-scroll ke tampilan');
  assert.equal(elements.startHereProgress.textContent, '0 dari 3', 'ketuk saja tidak menandai selesai');
  assert.doesNotMatch(elements.startBadgeWallets.innerHTML, /ph-check/, 'badge tetap angka, bukan centang');
  assert.equal(sandbox.computeStartCardSteps().doneCount, 0);

  // Pengguna menambah dompet kedua -> langkah 2 selesai DARI DATA.
  sandbox.DB.wallets.push({ id: 'w2', name: 'GoPay', kind: 'ewallet', openingBalance: 0 });
  sandbox.renderStartHereCard();
  assert.equal(elements.startHereProgress.textContent, '1 dari 3');
  assert.match(elements.startBadgeWallets.innerHTML, /ph-check/, 'langkah selesai bertanda centang');

  // Pengguna mencatat transaksi pertama -> langkah 1 selesai dari data.
  sandbox.DB.transactions.push(tx('t1', '2026-11-02', 'Pengeluaran', 'Makan', 10000));
  sandbox.renderStartHereCard();
  assert.ok(elements.startHereCard.classList.contains('hide'), 'kartu hilang sendiri setelah 2 langkah selesai');
  assert.equal(sandbox.computeStartCardSteps().doneCount, 2);
});

test('A2/11 langkah gajian + transaksi pertama membuka layar yang dimaksud; tombol Tutup menghilangkan permanen', () => {
  const { sandbox, elements, calls, localStorage } = loadDashA2();
  sandbox.renderStartHereCard();

  const payrollBtn = { dataset: { startStep: 'payroll' }, closest: (sel) => (sel === '[data-start-step]' ? payrollBtn : null) };
  elements.startHereCard.dispatch('click', { target: payrollBtn });
  assert.equal(calls.settingPayrollDay, 1, 'ketuk "Atur tanggal gajian" membuka settingPayrollDay');

  const txBtn = { dataset: { startStep: 'tx' }, closest: (sel) => (sel === '[data-start-step]' ? txBtn : null) };
  elements.startHereCard.dispatch('click', { target: txBtn });
  assert.deepEqual(calls.openForm, [['Pengeluaran']], 'ketuk "Catat transaksi" membuka form Pengeluaran');

  const closeBtn = { closest: (sel) => (sel === '[data-start-dismiss]' ? closeBtn : null) };
  elements.startHereCard.dispatch('click', { target: closeBtn });
  assert.equal(JSON.parse(localStorage.getItem('mk_start_card_v1')).dismissed, true);
  assert.ok(elements.startHereCard.classList.contains('hide'), 'kartu hilang setelah Tutup');
  sandbox.renderStartHereCard();
  assert.ok(elements.startHereCard.classList.contains('hide'), 'kartu tidak muncul lagi setelah ditutup manual');
});

test('A2/11 status kartu ikut terhapus saat logout (pola mk_onboarding_done_v1)', () => {
  assert.match(supabaseAuthJs, /'mk_start_card_v1'/, 'kunci kartu harus ada di daftar hapus saat logout');
  const idxOnb = supabaseAuthJs.indexOf("'mk_onboarding_done_v1'");
  const idxStart = supabaseAuthJs.indexOf("'mk_start_card_v1'");
  assert.ok(idxOnb > -1 && idxStart > -1 && Math.abs(idxStart - idxOnb) < 300,
    'kunci kartu bersebelahan dengan kunci onboarding di daftar yang sama');
});

/* ============================================================
   Kontrak umum Fase A2
   ============================================================ */

test('A2/kontrak: semua string baru lewat kamus — tidak ada string Indonesia hardcode di template widget baru', () => {
  // Komentar boleh menyebut nama fitur; yang diuji adalah string yang
  // dirender — jadi komentar dihapus dulu sebelum dicocokkan.
  const stripComments = (code) => code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '');
  for (const js of [uiDashboardJs, uiChartsJs, uiBudgetJs, uiOnboardingJs]) {
    assert.doesNotMatch(stripComments(js), /Transaksi Terakhir|Tren 6 Siklus|Memuat grafik|Grafik gagal dimuat|Pengeluaran naik|Pengeluaran turun|kategori mendekati batas|kategori over budget|Mulai di sini|Catat transaksi pertamamu|Cek dompetmu|Atur tanggal gajian/,
      'string tampilan widget baru harus lewat t(...) / kamus, bukan hardcode');
  }
  assert.match(dashboardHtml, /data-i18n="start\.title"/);
  assert.match(dashboardHtml, /data-i18n="dash\.trend_title"/);
  assert.match(dashboardHtml, /data-i18n="dash\.recent_title"/);
});

test('A2/kontrak: sparkline + strip budget + kartu mulai dipanggil dari renderDashboard', () => {
  assert.match(uiDashboardJs, /renderRecentTransactions\(txs\)/);
  assert.match(uiDashboardJs, /renderBudgetStrip\(\)/);
  assert.match(uiDashboardJs, /renderDashTrendSparkline\(\)/);
  assert.match(uiDashboardJs, /renderStartHereCard\(\)/);
  assert.match(uiChartsJs, /function renderDashTrendSparkline\(\)/);
  assert.match(uiChartsJs, /ensureChart\(\)/, 'sparkline memakai ensureChart() lazy-load yang sudah ada');
  assert.match(uiBudgetJs, /function computeBudgetStripInfo\(period\)/);
  assert.match(uiBudgetJs, /getBudgetStatusInfo\(pct\)/, 'strip memakai ulang getBudgetStatusInfo yang sudah ada');
  assert.match(uiOnboardingJs, /function renderStartHereCard\(\)/);
});
