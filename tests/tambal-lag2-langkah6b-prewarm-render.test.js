// Tambal lag putaran 2 langkah 6b — prewarm RENDER panel kotor
// prioritas (Dashboard + Budgeting) saat idle sesudah catat.
// Mengunci: panel tersembunyi digambar idle versi terkini lalu
// bersih (buka tab tidak menggambar ulang), jadwal basi dibuang,
// tidak saat PIN terkunci / scroll aktif, coalesce catat beruntun,
// motion ditekan selama gambar tersembunyi, dan versi yang
// berubah di tengah gambar menandai view kotor lagi (anti basi).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadApp() {
  const idleCallbacks = [];
  const timers = [];
  const panelCalls = [];
  const storage = new Map();
  const state = { scrolling: false, motionDepth: 0, motionMaxDepth: 0, panelHook: null };
  const sandbox = {
    console,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v))
    },
    sessionStorage: {
      getItem: (k) => (storage.has('s:' + k) ? storage.get('s:' + k) : null),
      setItem: (k, v) => storage.set('s:' + k, String(v))
    },
    location: { hash: '' },
    history: { pushState() {} },
    scrollTo() {},
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout() {},
    addEventListener() {},
    escapeHtmlJS: (s) => String(s),
    renderHtml() {},
    t: (k) => k,
    updateDashboardTitle() {},
    localToday: () => '2026-12-10',
    requestIdleCallback: (fn) => { idleCallbacks.push(fn); return idleCallbacks.length; },
    cancelIdleCallback() {},
    mkMotion: {
      armUserMotion() {},
      enterView() {},
      fillBars() {},
      withoutMotion(fn) {
        state.motionDepth += 1;
        state.motionMaxDepth = Math.max(state.motionMaxDepth, state.motionDepth);
        try { return fn(); } finally { state.motionDepth -= 1; }
      }
    },
    __mkMotionPure: { viewDirection: () => 1 },
    document: {
      addEventListener() {},
      querySelectorAll: () => [],
      getElementById: (id) => (id.startsWith('view-')
        ? { classList: { add() {}, remove() {} }, querySelector: () => null }
        : null),
      documentElement: {
        classList: {
          contains: (c) => c === 'mk-scrolling' && state.scrolling,
          add() {}, remove() {}, toggle() {}
        }
      }
    }
  };
  const panels = [
    'renderDashboard', 'renderWallets', 'renderKalender', 'renderZakatHaulBanner',
    'renderLaporan', 'renderAssets', 'renderAssetsTotalInvestasi', 'renderPortfolioChart',
    'renderRecurring', 'renderBudgeting', 'renderFinancialGoals', 'renderZakatPanel',
    'renderDebtLists', 'updateAiKeyStatusUI',
    'renderSettingsPrimaryWallet', 'renderReminderSettings', 'renderActivationSettings'
  ];
  panels.forEach((name) => {
    sandbox[name] = () => {
      panelCalls.push(name);
      if (state.panelHook) state.panelHook(name);
    };
  });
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

  sandbox.DB.currentPeriod = '2026-12';
  sandbox.DB.payrollDay = 1;
  sandbox.DB.wallets = [{ id: 'w1', name: 'BCA', kind: 'bank', currency: 'IDR', openingBalance: 1000000 }];
  sandbox.DB.budgets = [{ id: 'b1', kategori: 'Makan', bulan: '2026-12', jumlah: 500000 }];
  sandbox.DB.transactions = [
    { id: 't1', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 100000, tanggal: '2026-12-05', walletId: 'w1' }
  ];
  sandbox.isDataReady = true;

  // Jalankan idle + timer tunda sampai habis (antrean prewarm
  // menjadwalkan idle berikutnya untuk panel prioritas kedua).
  const flushIdle = () => {
    let guard = 0;
    while ((idleCallbacks.length || timers.length) && guard < 50) {
      guard += 1;
      while (idleCallbacks.length) idleCallbacks.shift()();
      while (timers.length) timers.shift().fn();
    }
    assert.ok(guard < 50, 'antrean idle berhenti, tidak berputar selamanya');
  };
  const count = (name) => panelCalls.filter((n) => n === name).length;
  return { sandbox, idleCallbacks, timers, panelCalls, storage, state, flushIdle, count };
}

test('6b: panel kotor Dashboard+Budgeting digambar idle, buka tab tidak menggambar ulang', () => {
  const { sandbox, panelCalls, state, flushIdle, count } = loadApp();
  sandbox.switchView('histori'); // parkir di tab non-prioritas
  panelCalls.length = 0;
  sandbox.renderAll(); // jalur catat: aktif digambar, sisanya kotor
  assert.equal(count('renderDashboard'), 0, 'tidak sinkron menempel catat');
  assert.equal(count('renderBudgeting'), 0);
  assert.equal(sandbox.mkLazyRender.isDirty('dashboard'), true);
  assert.equal(sandbox.mkLazyRender.isDirty('budgeting'), true);

  flushIdle();
  assert.equal(count('renderDashboard'), 1, 'dashboard digambar saat idle');
  assert.equal(count('renderBudgeting'), 1, 'budgeting digambar saat idle');
  assert.equal(sandbox.mkLazyRender.isDirty('dashboard'), false);
  assert.equal(sandbox.mkLazyRender.isDirty('budgeting'), false);
  assert.equal(state.motionMaxDepth, 1, 'gambar tersembunyi di dalam withoutMotion');
  assert.equal(state.motionDepth, 0, 'penekan motion dilepas sesudahnya');
  // Panel non-prioritas tetap malas (tidak ikut digambar idle).
  assert.equal(count('renderAssets'), 0);
  assert.equal(sandbox.mkLazyRender.isDirty('aset'), true);

  panelCalls.length = 0;
  sandbox.switchView('budgeting');
  sandbox.switchView('dashboard');
  assert.equal(count('renderBudgeting'), 0, 'buka budgeting bersih: tanpa gambar ulang');
  assert.equal(count('renderDashboard'), 0, 'buka dashboard bersih: tanpa gambar ulang');
});

test('6b: jadwal basi dibuang, catat beruntun coalesce ke versi terakhir', async () => {
  const { sandbox, idleCallbacks, flushIdle, count } = loadApp();
  sandbox.switchView('dashboard');
  sandbox.renderAll();
  await sandbox.refreshFromServer({
    transaction: { id: 't2', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 50000, tanggal: '2026-12-09', walletId: 'w1' }
  });
  await sandbox.refreshFromServer({
    transaction: { id: 't3', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 25000, tanggal: '2026-12-10', walletId: 'w1' }
  });
  assert.ok(idleCallbacks.length >= 2, 'tiap versi menjadwalkan, yang lama basi');
  flushIdle();
  assert.equal(count('renderBudgeting'), 1, 'budgeting digambar sekali untuk versi terakhir');
  assert.equal(sandbox.mkAgg.summary('2026-12').actualTotal, 175000, 'data terbaru, bukan basi');
  assert.equal(sandbox.mkLazyRender.isDirty('budgeting'), false);
});

test('6b: PIN terkunci tidak menjadwalkan dan tidak menggambar', () => {
  const { sandbox, idleCallbacks, storage, flushIdle, count } = loadApp();
  sandbox.switchView('dashboard');
  storage.set('mk_app_pin_hash', 'hash'); // sesi belum unlock
  sandbox.renderAll();
  assert.equal(idleCallbacks.length, 0, 'terkunci: tidak ada jadwal idle');
  flushIdle();
  assert.equal(count('renderBudgeting'), 0);
  assert.equal(sandbox.mkLazyRender.isDirty('budgeting'), true, 'tetap kotor sampai unlock');

  // Re-lock sesudah jadwal dibuat: callback idle membuang jadwal.
  storage.delete('mk_app_pin_hash');
  sandbox.renderAll();
  assert.equal(idleCallbacks.length, 1);
  storage.set('mk_app_pin_hash', 'hash');
  flushIdle();
  assert.equal(count('renderBudgeting'), 0, 're-lock: gambar idle dibatalkan');
  assert.equal(sandbox.mkLazyRender.isDirty('budgeting'), true);

  // Unlock + renderAll (jalur sesudah PIN benar): prewarm jalan lagi.
  storage.set('s:mk_pin_unlocked', '1');
  sandbox.renderAll();
  flushIdle();
  assert.equal(count('renderBudgeting'), 1);
  assert.equal(sandbox.mkLazyRender.isDirty('budgeting'), false);
});

test('6b: scroll aktif menunda gambar idle sampai scroll berhenti', () => {
  const { sandbox, state, flushIdle, count } = loadApp();
  sandbox.switchView('dashboard');
  sandbox.renderAll();
  state.scrolling = true;
  // Satu putaran idle saat scroll: tidak menggambar, menjadwal tunda.
  flushIdle(); // tunda berputar sampai batas retry lalu menyerah
  assert.equal(count('renderBudgeting'), 0, 'tidak menggambar di tengah scroll');
  assert.equal(sandbox.mkLazyRender.isDirty('budgeting'), true);

  state.scrolling = false;
  sandbox.renderAll(); // catat berikutnya menjadwalkan lagi
  flushIdle();
  assert.equal(count('renderBudgeting'), 1, 'sesudah scroll berhenti gambar idle jalan');
});

test('6b: versi berubah di tengah gambar = view kotor lagi, tidak tampil basi', () => {
  const { sandbox, state, flushIdle, count } = loadApp();
  sandbox.switchView('dashboard');
  sandbox.renderAll();
  let bumped = false;
  state.panelHook = (name) => {
    if (name === 'renderBudgeting' && !bumped) {
      bumped = true;
      sandbox.DB.transactions.push(
        { id: 'tX', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 99000, tanggal: '2026-12-10', walletId: 'w1' });
      sandbox.renderAll(); // data berubah reentrant di tengah gambar
    }
  };
  flushIdle();
  // Gambar pertama basi ditandai kotor, lalu jadwal versi baru
  // menggambar ulang: hasil akhir bersih dengan data terbaru.
  assert.ok(count('renderBudgeting') >= 2, 'digambar ulang sesudah versi berubah');
  assert.equal(sandbox.mkLazyRender.isDirty('budgeting'), false);
  assert.equal(sandbox.mkAgg.summary('2026-12').actualTotal, 199000);
});

test('6b: withoutMotion menekan stagger/fill/count, arm pengguna utuh', () => {
  const sandbox = {
    console,
    document: { documentElement: { classList: { add() {}, remove() {}, toggle() {} } }, addEventListener() {} },
    addEventListener() {},
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: () => 0,
    setTimeout: () => 0,
    clearTimeout() {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/ui-motion.js', 'utf8'), sandbox);
  const motion = sandbox.mkMotion;
  const bar = {
    getAttribute: () => '0.5',
    animate: () => ({ id: '', cancel() {} }),
    getAnimations: () => []
  };
  const container = { querySelectorAll: () => [bar] };
  const el = { innerText: '', animate: bar.animate, getAnimations: () => [] };

  motion.armUserMotion();
  assert.equal(motion.fillBars(container), true, 'armed: fill jalan (aksi pengguna)');
  assert.equal(motion.staggerIn(container), true);
  motion.withoutMotion(() => {
    assert.equal(motion.fillBars(container), false, 'prewarm: fill diam');
    assert.equal(motion.staggerIn(container), false, 'prewarm: stagger diam');
    assert.equal(motion.countMoney(el, 0, 1000, String), false, 'prewarm: count diam');
    assert.equal(motion.userMotionArmed(), true, 'jendela arm tidak diubah penekan');
  });
  assert.equal(motion.fillBars(container), true, 'sesudah prewarm fill buka tab tetap jalan');
});
