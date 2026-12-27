// Gelombang 2 v3.28 item 1 — prewarm view tersembunyi dipecah per
// PANEL dengan jeda ke main thread di antara panel (scheduler.yield /
// requestIdleCallback / setTimeout 0). Mengunci: satu panel per
// giliran, view yang dibuka di tengah prewarm hanya menggambar
// sisanya, modul lazy yang tiba hanya menggambar panel yang tadi
// dilewati, dan panel tambahan baru tidak menggambar ulang view.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadApp(opts = {}) {
  const queue = []; // giliran idle/yield/timer, dijalankan manual
  const panelCalls = [];
  const storage = new Map();
  const sandbox = {
    console,
    localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)) },
    sessionStorage: { getItem: () => null, setItem() {} },
    location: { hash: '' },
    history: { pushState() {} },
    scrollTo() {},
    setTimeout: (fn) => { queue.push({ kind: 'timer', fn }); return queue.length; },
    clearTimeout() {},
    addEventListener() {},
    escapeHtmlJS: (s) => String(s),
    renderHtml() {},
    t: (k) => k,
    localToday: () => '2026-12-10',
    requestIdleCallback: (fn) => { queue.push({ kind: 'idle', fn }); return queue.length; },
    mkMotion: { armUserMotion() {}, enterView() {}, fillBars() {}, withoutMotion: (fn) => fn() },
    __mkMotionPure: { viewDirection: () => 1 },
    document: {
      addEventListener() {},
      querySelectorAll: () => [],
      getElementById: (id) => (id.startsWith('view-') ? { classList: { add() {}, remove() {} }, querySelector: () => null } : null),
      documentElement: { classList: { contains: () => false, add() {}, remove() {}, toggle() {} } }
    }
  };
  if (opts.scheduler) {
    sandbox.scheduler = { yield: () => { sandbox.__yields = (sandbox.__yields || 0) + 1; return { then: (fn) => queue.push({ kind: 'yield', fn }) }; } };
  }
  const panels = ['renderDashboard', 'renderWallets', 'renderKalender', 'renderZakatHaulBanner',
    'renderRecurring', 'renderBudgeting', 'renderFinancialGoals', 'renderLaporan'];
  if (opts.withZakatPanel !== false) panels.push('renderZakatPanel');
  panels.forEach((name) => { sandbox[name] = () => panelCalls.push(name); });
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const file of ['finance-analysis-core.js', 'finance-analysis-portfolio.js', 'finance-analysis-backup.js']) {
    vm.runInContext(fs.readFileSync('web/' + file, 'utf8'), sandbox);
  }
  sandbox.FinanceAnalysis = Object.assign({}, sandbox.FinanceAnalysisCore, sandbox.FinanceAnalysisPortfolio, sandbox.FinanceAnalysisBackup);
  vm.runInContext(fs.readFileSync('web/ui-state.js', 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync('web/ui-shell.js', 'utf8'), sandbox);
  sandbox.DB.currentPeriod = '2026-12';
  sandbox.DB.payrollDay = 1;
  sandbox.DB.wallets = [{ id: 'w1', name: 'BCA', kind: 'bank', currency: 'IDR', openingBalance: 1000000 }];
  sandbox.DB.budgets = [];
  sandbox.DB.transactions = [{ id: 't1', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 1000, tanggal: '2026-12-05', walletId: 'w1' }];
  sandbox.isDataReady = true;
  // Jalankan SATU giliran; kembalikan panel yang digambar giliran itu.
  const step = () => {
    const item = queue.shift();
    if (!item) return null;
    const before = panelCalls.length;
    item.fn({ timeRemaining: () => 50, didTimeout: false });
    return panelCalls.slice(before);
  };
  const drain = () => { let guard = 0; while (queue.length && guard < 100) { guard += 1; step(); } };
  return { sandbox, queue, panelCalls, step, drain };
}

test('v3.28 prewarm: paling banyak SATU panel per giliran main thread', () => {
  const { sandbox, queue, panelCalls, step } = loadApp();
  sandbox.switchView('histori');
  panelCalls.length = 0;
  sandbox.renderAll();
  let turns = 0;
  while (queue.length && turns < 100) {
    turns += 1;
    const drawn = step();
    assert.ok(drawn.length <= 1, 'giliran menggambar ' + drawn.join(',') + ' sekaligus');
  }
  const dashPanels = ['renderDashboard', 'renderWallets', 'renderKalender', 'renderZakatHaulBanner'];
  const budgetPanels = ['renderRecurring', 'renderBudgeting', 'renderFinancialGoals', 'renderZakatPanel'];
  for (const p of [...dashPanels, ...budgetPanels]) assert.equal(panelCalls.filter((n) => n === p).length, 1, p);
  assert.ok(turns >= dashPanels.length + budgetPanels.length, 'tiap panel punya giliran sendiri');
  assert.equal(sandbox.mkLazyRender.isDirty('dashboard'), false);
  assert.equal(sandbox.mkLazyRender.isDirty('budgeting'), false);
  assert.equal(panelCalls.includes('renderLaporan'), false, 'view non-prioritas tetap malas');
});

test('v3.28 prewarm: scheduler.yield dipakai bila ada (cadangan requestIdleCallback)', () => {
  const { sandbox, drain, panelCalls } = loadApp({ scheduler: true });
  sandbox.switchView('histori');
  sandbox.renderAll();
  drain();
  assert.ok(sandbox.__yields >= 8, 'jeda antar panel lewat scheduler.yield');
  assert.ok(panelCalls.includes('renderFinancialGoals'));
  const shell = fs.readFileSync('web/ui-shell.js', 'utf8');
  assert.match(shell, /function yieldToMain\(fn\)/);
  assert.match(shell, /sched\.yield\(\)\.then\(fn, fn\)/);
  assert.match(shell, /root\.requestIdleCallback\(fn, \{ timeout: 1000 \}\)/);
  assert.match(shell, /setTimeout\(fn, 0\)/);
});

test('v3.28 prewarm: buka view di tengah prewarm hanya menggambar panel sisanya', () => {
  const { sandbox, panelCalls, step } = loadApp();
  sandbox.switchView('histori');
  sandbox.renderAll();
  panelCalls.length = 0;
  // Jalankan sampai dua panel dashboard tergambar.
  let guard = 0;
  while (panelCalls.length < 2 && guard < 20) { guard += 1; step(); }
  assert.deepEqual(panelCalls, ['renderDashboard', 'renderWallets']);
  panelCalls.length = 0;
  sandbox.switchView('dashboard');
  assert.deepEqual(panelCalls, ['renderKalender', 'renderZakatHaulBanner'], 'panel yang sudah hangat tidak digambar ulang');
  assert.equal(sandbox.mkLazyRender.isDirty('dashboard'), false);
});

test('v3.28 prewarm: data berubah = panel hangat dibuang, view digambar penuh', () => {
  const { sandbox, panelCalls, step } = loadApp();
  sandbox.switchView('histori');
  sandbox.renderAll();
  let guard = 0;
  while (!panelCalls.includes('renderWallets') && guard < 20) { guard += 1; step(); }
  sandbox.renderAll(); // catat baru: semua view kotor lagi
  panelCalls.length = 0;
  sandbox.switchView('dashboard');
  assert.deepEqual(panelCalls.slice(0, 4), ['renderDashboard', 'renderWallets', 'renderKalender', 'renderZakatHaulBanner']);
});

test('v3.28 lazy: modul tiba hanya menggambar panel yang dilewati', async () => {
  const { sandbox, panelCalls } = loadApp({ withZakatPanel: false });
  let resolveLazy;
  sandbox.mkLazy = {
    viewModules: { budgeting: ['ui-zakat.js'] },
    isLoaded: () => false,
    ensureView: (id) => (id === 'budgeting' ? new Promise((r) => { resolveLazy = r; }) : Promise.resolve())
  };
  sandbox.switchView('budgeting');
  assert.ok(panelCalls.includes('renderBudgeting'));
  assert.equal(sandbox.mkLazyRender.isDirty('budgeting'), true, 'panel zakat belum tergambar');
  panelCalls.length = 0;
  sandbox.renderZakatPanel = () => panelCalls.push('renderZakatPanel');
  resolveLazy();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(panelCalls, ['renderZakatPanel'], 'bukan gambar ulang seluruh Budgeting');
  assert.equal(sandbox.mkLazyRender.isDirty('budgeting'), false);
});

test('v3.28 lazy: panel tambahan baru di view bersih tidak menggambar ulang view', () => {
  const { sandbox, panelCalls } = loadApp();
  sandbox.switchView('dashboard');
  sandbox.renderAll();
  panelCalls.length = 0;
  sandbox.mkLazyRender.register('dashboard', 'renderQuickTemplates', () => panelCalls.push('renderQuickTemplates'));
  assert.deepEqual(panelCalls, ['renderQuickTemplates']);
});
