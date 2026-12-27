// Tambal lag putaran 2 langkah 2 — memo agregat per versi data +
// render panel aktif saja + widget snapshot push idle.
// Mengunci: cache hit/miss, invalidasi tambah/edit/hapus/rename
// kategori/ganti periode/dompet/budget (data basi = kegagalan),
// prewarm idle panel kotor, widget tidak menempel jalur catat
// dan hanya push bila isi berubah.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadApp() {
  const idleCallbacks = [];
  const panelCalls = [];
  const sandbox = {
    console,
    localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    location: { hash: '' },
    history: { pushState() {} },
    scrollTo() {},
    setTimeout: () => 0,
    addEventListener() {},
    escapeHtmlJS: (s) => String(s),
    renderHtml() {},
    t: (k) => k,
    updateDashboardTitle() {},
    localToday: () => '2026-12-10',
    requestIdleCallback: (fn) => { idleCallbacks.push(fn); return idleCallbacks.length; },
    cancelIdleCallback() {},
    mkMotion: { armUserMotion() {}, enterView() {}, fillBars() {} },
    __mkMotionPure: { viewDirection: () => 1 },
    document: {
      addEventListener() {},
      querySelectorAll: () => [],
      getElementById: (id) => (id.startsWith('view-')
        ? { classList: { add() {}, remove() {} }, querySelector: () => null }
        : null),
      documentElement: { classList: { contains: () => false, add() {}, remove() {}, toggle() {} } }
    }
  };
  const panels = [
    'renderDashboard', 'renderWallets', 'renderKalender', 'renderZakatHaulBanner',
    'renderLaporan', 'renderAssets', 'renderAssetsTotalInvestasi', 'renderPortfolioChart',
    'renderRecurring', 'renderBudgeting', 'renderFinancialGoals', 'renderZakatPanel',
    'renderDebtLists', 'updateAiKeyStatusUI',
    'renderSettingsPrimaryWallet', 'renderReminderSettings', 'renderActivationSettings'
  ];
  panels.forEach((name) => { sandbox[name] = () => panelCalls.push(name); });
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const file of ['finance-analysis-core.js', 'finance-analysis-portfolio.js', 'finance-analysis-backup.js']) {
    vm.runInContext(fs.readFileSync('web/' + file, 'utf8'), sandbox);
  }
  sandbox.FinanceAnalysis = Object.assign({},
    sandbox.FinanceAnalysisCore, sandbox.FinanceAnalysisPortfolio, sandbox.FinanceAnalysisBackup);
  vm.runInContext(fs.readFileSync('web/ui-state.js', 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync('web/ui-shell.js', 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync('web/ui-wallets.js', 'utf8'), sandbox);
  // ui-wallets menimpa stub renderWallets; kembalikan pencatat panel.
  sandbox.renderWallets = () => panelCalls.push('renderWallets');

  sandbox.DB.currentPeriod = '2026-12';
  sandbox.DB.payrollDay = 1;
  sandbox.DB.wallets = [{ id: 'w1', name: 'BCA', kind: 'bank', currency: 'IDR', openingBalance: 1000000 }];
  sandbox.DB.budgets = [{ id: 'b1', kategori: 'Makan', bulan: '2026-12', jumlah: 500000 }];
  sandbox.DB.transactions = [
    { id: 't1', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 100000, tanggal: '2026-12-05', walletId: 'w1' },
    { id: 't2', tipe: 'Pemasukan', kategori: 'Gaji', nominal: 3000000, tanggal: '2026-12-01', walletId: 'w1' }
  ];
  sandbox.DB.transfers = [];
  sandbox.DB.recurring = [];
  sandbox.isDataReady = true;
  return { sandbox, idleCallbacks, panelCalls };
}

test('memo: hit mengembalikan objek sama, miss hanya sekali per versi', () => {
  const { sandbox } = loadApp();
  const a = sandbox.mkAgg.summary('2026-12');
  const b = sandbox.mkAgg.summary('2026-12');
  assert.equal(a, b, 'objek cache yang sama');
  assert.equal(a.actualTotal, 100000);
  assert.equal(a.budgetTotal, 500000);
  const stats = sandbox.mkAgg.stats();
  assert.equal(stats.misses, 1);
  assert.equal(stats.hits, 1);
  // Periode lain = kunci lain, bukan basi dari periode ini.
  const prev = sandbox.mkAgg.summary('2026-11');
  assert.equal(prev.actualTotal, 0);
  assert.notEqual(prev, a);
});

test('memo: tambah/edit/hapus/rename transaksi sesudah catat tidak basi', async () => {
  const { sandbox, panelCalls } = loadApp();
  sandbox.switchView('dashboard');
  sandbox.renderAll();
  assert.equal(sandbox.mkAgg.summary('2026-12').actualTotal, 100000);
  assert.equal(sandbox.walletBalances().w1, 3900000);

  // Tambah (push in-place lewat refreshFromServer) + panel aktif saja.
  panelCalls.length = 0;
  await sandbox.refreshFromServer({
    transaction: { id: 't3', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 50000, tanggal: '2026-12-09', walletId: 'w1' }
  });
  assert.ok(panelCalls.includes('renderDashboard'), 'panel aktif digambar');
  assert.ok(!panelCalls.includes('renderBudgeting'), 'panel lain tetap kotor, tidak digambar');
  assert.equal(sandbox.mkLazyRender.isDirty('budgeting'), true);
  assert.equal(sandbox.mkAgg.summary('2026-12').actualTotal, 150000, 'tambah terbaca');
  assert.equal(sandbox.walletBalances().w1, 3850000);

  // Edit nominal transaksi yang sama (replace in-place, panjang sama).
  await sandbox.refreshFromServer({
    transaction: { id: 't3', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 80000, tanggal: '2026-12-09', walletId: 'w1' }
  });
  assert.equal(sandbox.mkAgg.summary('2026-12').actualTotal, 180000, 'edit terbaca, bukan cache lama');

  // Rename kategori in-place.
  await sandbox.refreshFromServer({ renamedTransactionCategory: { from: 'Makan', to: 'Kuliner', tipe: 'Pengeluaran' } });
  const renamed = sandbox.mkAgg.summary('2026-12');
  assert.equal(renamed.rows.find((r) => r.category === 'Kuliner').actual, 180000, 'rename terbaca');
  assert.equal(renamed.rows.find((r) => r.category === 'Makan').actual, 0);

  // Hapus.
  await sandbox.refreshFromServer({ deletedTransactionId: 't3' });
  assert.equal(sandbox.mkAgg.summary('2026-12').actualTotal, 100000, 'hapus terbaca');
  assert.equal(sandbox.walletBalances().w1, 3900000);
});

test('memo: ganti budget/dompet/periode menginvalidasi', async () => {
  const { sandbox } = loadApp();
  sandbox.renderAll();
  assert.equal(sandbox.mkAgg.summary('2026-12').budgetTotal, 500000);
  const wb1 = sandbox.walletBalances();
  assert.equal(sandbox.walletBalances(), wb1, 'walletBalances hit objek sama');

  await sandbox.refreshFromServer({
    budgets: [{ id: 'b1', kategori: 'Makan', bulan: '2026-12', jumlah: 900000 }],
    wallets: [{ id: 'w1', name: 'BCA', kind: 'bank', currency: 'IDR', openingBalance: 2000000 }]
  });
  assert.equal(sandbox.mkAgg.summary('2026-12').budgetTotal, 900000, 'budget baru terbaca');
  assert.equal(sandbox.walletBalances().w1, 4900000, 'saldo awal dompet baru terbaca');
  assert.notEqual(sandbox.walletBalances(), wb1);

  // Ganti periode: agregat periode baru benar, bukan sisa lama.
  sandbox.DB.currentPeriod = '2026-11';
  sandbox.renderAll();
  assert.equal(sandbox.mkAgg.summary().period, '2026-11');
  assert.equal(sandbox.mkAgg.summary().actualTotal, 0);
  assert.equal(sandbox.mkAgg.insights().period.actualTotal, 0);
  sandbox.DB.currentPeriod = '2026-12';
  sandbox.renderAll();
  assert.equal(sandbox.mkAgg.summary().actualTotal, 100000, 'balik periode tetap benar');
});

test('memo: prewarm idle mengisi agregat budgeting, jadwal basi dibuang', async () => {
  const { sandbox, idleCallbacks, panelCalls } = loadApp();
  sandbox.switchView('dashboard');
  sandbox.renderAll();
  assert.equal(idleCallbacks.length, 1, 'prewarm terjadwal idle, bukan sinkron');
  // Catat lagi sebelum idle: jadwal versi lama harus dibuang.
  await sandbox.refreshFromServer({
    transaction: { id: 't9', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 25000, tanggal: '2026-12-10', walletId: 'w1' }
  });
  assert.equal(idleCallbacks.length, 2, 'versi baru menjadwalkan prewarm baru');
  const missesBefore = sandbox.mkAgg.stats().misses;
  idleCallbacks[0](); // jadwal basi
  assert.equal(sandbox.mkAgg.stats().misses, missesBefore, 'jadwal basi tidak menghitung apa pun');
  idleCallbacks[1](); // prewarm versi terkini
  const afterPrewarm = sandbox.mkAgg.stats();
  assert.ok(afterPrewarm.misses > missesBefore, 'prewarm menghitung agregat panel kotor');
  // Buka Budgeting kotor: agregatnya hit, bukan pindai ulang.
  const hitsBefore = sandbox.mkAgg.stats().hits;
  const insights = sandbox.mkAgg.insights('2026-12');
  assert.equal(insights.period.actualTotal, 125000, 'prewarm memakai data terbaru');
  sandbox.mkAgg.rollovers('2026-12');
  sandbox.mkAgg.forecast('2026-12', '2026-12-10');
  sandbox.mkAgg.runway('2026-12-10');
  assert.ok(sandbox.mkAgg.stats().hits >= hitsBefore + 4, 'agregat budgeting/runway hit sesudah prewarm');
  // Langkah 6b: panel kotor prioritas digambar saat idle, jadi buka
  // tab tidak menggambar ulang — kontrak lama "digambar saat dibuka"
  // digantikan ini. Gelombang 2 v3.28: satu panel per giliran idle
  // (bukan semua panel di callback prewarm yang sama), jadi giliran
  // lanjutan dijalankan dulu sampai habis.
  for (let i = 2, guard = 0; i < idleCallbacks.length && guard < 50; i += 1, guard += 1) idleCallbacks[i]();
  assert.ok(panelCalls.includes('renderBudgeting'), 'panel kotor digambar saat idle');
  assert.equal(sandbox.mkLazyRender.isDirty('budgeting'), false);
  panelCalls.length = 0;
  sandbox.switchView('budgeting');
  assert.ok(!panelCalls.includes('renderBudgeting'), 'buka tab sesudah prewarm tidak menggambar ulang');
});

test('memo: wiring konsumen memakai mkAgg, bump sebelum panel digambar', () => {
  const shell = fs.readFileSync('web/ui-shell.js', 'utf8');
  const renderAll = shell.slice(shell.indexOf('function renderAll()'));
  assert.ok(renderAll.indexOf('mkAgg.bump()') < renderAll.indexOf('renderViewPanels(activeViewId())'),
    'bump versi sebelum render panel aktif');
  assert.match(shell, /scheduleAggPrewarm\(\)/);
  const expectations = {
    'web/ui-wallets.js': ["mkAgg.get('walletBalances'"],
    'web/ui-dashboard.js': ['mkAgg.flows(period)', "mkAgg.get('dashPeriod|'"],
    'web/ui-budget.js': ['mkAgg.forecast(period, todayStr)', 'mkAgg.insights(period)',
      'mkAgg.rollovers(period)', 'mkAgg.summary(period)', "mkAgg.get('budgetPeriod|'"],
    'web/ui-feat-recurring.js': ['mkAgg.runway(todayStr)'],
    'web/ui-feat-charts.js': ['mkAgg.summary(DB.currentPeriod)', 'mkAgg.cashflowSeries', 'mkAgg.budgetTrend'],
    'web/widget-snapshot.js': ['mkAgg.runway(root.localToday())', "mkAgg.get('todayExpense|'"]
  };
  for (const [file, needles] of Object.entries(expectations)) {
    const src = fs.readFileSync(file, 'utf8');
    for (const needle of needles) assert.ok(src.includes(needle), file + ' memakai ' + needle);
  }
});

// --- Widget idle ---

function loadWidget() {
  const timers = new Map();
  const idle = [];
  let timerSeq = 0;
  const pushes = [];
  const state = { saldo: 1000000, now: 1790000000000 };
  const sandbox = {
    console,
    Date: class extends Date { static now() { return state.now; } },
    isDataReady: true,
    DB: { currentPeriod: '2026-12', payrollDay: 1, wallets: [], transactions: [] },
    walletBalances: () => ({ w1: state.saldo }),
    localToday: () => '2026-12-10',
    FinanceAnalysis: {
      computeCashflowRunway: () => ({ status: 'aman', safeDailyBudget: 100000, daysLeftInCycle: 5, referenceWalletName: 'BCA' })
    },
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        WidgetSnapshot: { pushSnapshot: async (opts) => { pushes.push(JSON.parse(opts.snapshot)); } },
        App: { addListener() {} }
      }
    },
    document: { addEventListener() {}, getElementById: () => null, visibilityState: 'visible' },
    localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    setTimeout: (fn, ms) => { const id = ++timerSeq; timers.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => timers.delete(id),
    requestIdleCallback: (fn) => { idle.push(fn); return idle.length; },
    cancelIdleCallback() {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/widget-snapshot.js', 'utf8'), sandbox);
  const flushIdlePush = async () => {
    // Jalankan timer jeda tenang, lalu callback idle-nya.
    const pending = [...timers.values()];
    timers.clear();
    pending.forEach(({ fn }) => fn());
    const callbacks = idle.splice(0);
    callbacks.forEach((fn) => fn());
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { sandbox, timers, idle, pushes, state, flushIdlePush };
}

test('widget: renderAll hanya menjadwalkan idle, push sesudah tenang + idle', async () => {
  const { sandbox, timers, pushes, flushIdlePush } = loadWidget();
  let rendered = 0;
  sandbox.renderAll = () => { rendered += 1; };
  sandbox.__mkWidgetSnapshot.installWidgetSnapshotHooks();
  sandbox.renderAll();
  sandbox.renderAll();
  sandbox.renderAll();
  assert.equal(rendered, 3);
  assert.equal(pushes.length, 0, 'tidak ada push menempel jalur catat');
  assert.equal(timers.size, 1, 'catat beruntun coalesce jadi satu jadwal');
  const [timer] = [...timers.values()];
  assert.equal(timer.ms, sandbox.__mkWidgetSnapshot.PUSH_IDLE_DELAY_MS);
  assert.ok(timer.ms > sandbox.__mkWidgetSnapshot.PUSH_DEBOUNCE_MS, 'jeda lebih panjang dari debounce lama');
  await flushIdlePush();
  assert.equal(pushes.length, 1, 'satu push sesudah idle');
  assert.equal(pushes[0].saldo, 1000000);
});

test('widget: isi tidak berubah dilewati, berubah push, force selalu push', async () => {
  const { sandbox, pushes, state, flushIdlePush } = loadWidget();
  const ws = sandbox.__mkWidgetSnapshot;
  ws.scheduleWidgetSnapshotPush();
  await flushIdlePush();
  assert.equal(pushes.length, 1);

  // Jadwal lagi tanpa perubahan data (jam maju melewati debounce):
  // idle jalan, plugin tidak dibangunkan karena isi sama.
  state.now += 60000;
  ws.scheduleWidgetSnapshotPush();
  await flushIdlePush();
  assert.equal(pushes.length, 1, 'tanpa perubahan tidak push lagi');
  assert.equal(ws.getLastResult().reason, 'tidak berubah sejak push terakhir');

  // Data berubah: jadwal idle berikutnya push isi baru.
  state.saldo = 900000;
  state.now += 60000;
  ws.scheduleWidgetSnapshotPush();
  await flushIdlePush();
  assert.equal(pushes.length, 2, 'berubah = push sesudah idle');
  assert.equal(pushes[1].saldo, 900000);

  // Data berubah + force (background): push seketika, jadwal dibatalkan.
  state.saldo = 750000;
  ws.scheduleWidgetSnapshotPush();
  assert.equal(await sandbox.pushWidgetSnapshot({ force: true }), true);
  assert.equal(pushes.length, 3);
  assert.equal(pushes[2].saldo, 750000, 'widget akurat sesudah push paksa');
  await flushIdlePush();
  assert.equal(pushes.length, 3, 'jadwal idle yang dibatalkan force tidak push ulang');

  // Force masked (logout) tetap menimpa walau isi sama.
  assert.equal(await sandbox.pushWidgetSnapshot({ force: true, masked: true }), true);
  assert.equal(pushes.length, 4);
  assert.equal(pushes[3].masked, true);
  assert.equal(pushes[3].saldo, null);
});
