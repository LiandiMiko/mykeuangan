// Tambal lemot v3.22.1 langkah 3 — render malas per tab.
// Mengunci: renderAll hanya menggambar view aktif (+ panel extras
// terdaftar miliknya), view lain kotor dan digambar mutakhir saat
// dibuka via switchView, perubahan beruntun/ganti periode
// menginvalidasi semua, armUserMotion tetap sebelum render+enter.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadShell() {
  const calls = [];
  const order = [];
  const sandbox = {
    console,
    dataVal: 1,
    DB: { currentPeriod: '2026-12', payrollDay: 1, transactions: [], wallets: [], assets: [] },
    isDataReady: true,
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
    mkMotion: {
      armUserMotion: () => order.push('arm'),
      enterView: () => order.push('enter'),
      fillBars: () => order.push('fill')
    },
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
  panels.forEach((name) => {
    sandbox[name] = () => { calls.push(name + '@' + sandbox.dataVal); order.push(name); };
  });
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/ui-shell.js', 'utf8'), sandbox);
  return { sandbox, calls, order };
}

test('malas: renderAll tab dashboard tidak menggambar panel tab lain', () => {
  const { sandbox, calls } = loadShell();
  sandbox.switchView('dashboard');
  calls.length = 0;
  sandbox.dataVal = 2;
  sandbox.renderAll();
  assert.deepEqual(calls.sort(), [
    'renderDashboard@2', 'renderKalender@2', 'renderWallets@2', 'renderZakatHaulBanner@2'
  ]);
  for (const v of ['budgeting', 'laporan', 'aset', 'utang', 'histori', 'settings', 'ai']) {
    assert.equal(sandbox.mkLazyRender.isDirty(v), true, v + ' kotor sesudah renderAll');
  }
  assert.equal(sandbox.mkLazyRender.isDirty('dashboard'), false);
});

test('malas: pindah ke tab kotor menampilkan data baru, tab bersih tidak digambar ulang', () => {
  const { sandbox, calls } = loadShell();
  sandbox.switchView('dashboard');
  sandbox.dataVal = 2;
  sandbox.renderAll();
  calls.length = 0;
  sandbox.switchView('budgeting');
  assert.deepEqual(calls.sort(), [
    'renderBudgeting@2', 'renderFinancialGoals@2', 'renderRecurring@2', 'renderZakatPanel@2'
  ], 'budgeting digambar sekali dengan data mutakhir');
  calls.length = 0;
  sandbox.switchView('dashboard');
  sandbox.switchView('budgeting');
  assert.deepEqual(calls, [], 'tanpa perubahan data tidak ada render ulang');
});

test('malas: perubahan beruntun + ganti periode menginvalidasi semua, render sekali data terakhir', () => {
  const { sandbox, calls } = loadShell();
  sandbox.switchView('histori');
  for (const v of [2, 3, 4]) { sandbox.dataVal = v; sandbox.renderAll(); }
  calls.length = 0;
  sandbox.switchView('utang');
  assert.deepEqual(calls, ['renderDebtLists@4'], 'tiga perubahan, satu render data terakhir');
  // Ganti periode = renderAll (saveCurrentPeriod) saat utang aktif.
  sandbox.dataVal = 5;
  sandbox.renderAll();
  assert.equal(sandbox.mkLazyRender.isDirty('dashboard'), true);
  assert.equal(sandbox.mkLazyRender.isDirty('laporan'), true);
  calls.length = 0;
  sandbox.switchView('laporan');
  assert.deepEqual(calls, ['renderLaporan@5']);
});

test('malas: panel extras hooks terdaftar per view, global tidak ikut malas', () => {
  const { sandbox, calls } = loadShell();
  let histori = 0;
  sandbox.mkLazyRender.register('histori', 'filterHistoriView', () => { histori++; });
  sandbox.switchView('dashboard');
  sandbox.renderAll();
  assert.equal(histori, 0, 'extras histori tidak jalan saat dashboard aktif');
  sandbox.switchView('histori');
  assert.equal(histori, 1);
  // Registrasi saat view-nya aktif+siap langsung digambar.
  let quick = 0;
  sandbox.switchView('dashboard');
  sandbox.mkLazyRender.register('dashboard', 'renderQuickTemplates', () => { quick++; });
  assert.equal(quick, 1);
  assert.ok(calls.length > 0);
  // Sumber hooks: extras terdaftar, badge notifikasi tetap global.
  const feat = fs.readFileSync('web/ui-feat-hooks.js', 'utf8');
  for (const reg of ["register('histori', 'filterHistoriView'", "register('aset', 'renderFinancialRatios'",
    "register('aset', 'renderAssetAllocation'", "register('dashboard', 'checkAndRenderDueRecurringBanner'",
    "register('updates', 'filterUpdatesList'"]) {
    assert.ok(feat.includes(reg), 'feat-hooks ' + reg);
  }
  assert.match(feat, /refreshNotificationBell\(\);/, 'badge header tetap tiap renderAll');
  const pro = fs.readFileSync('web/ui-pro-hooks.js', 'utf8');
  for (const reg of ["register('dashboard', 'renderQuickTemplates'", "register('histori', 'renderTagBars'",
    "register('laporan', 'renderTagBars'", "register('ai', 'restoreAiAnalysisCache'"]) {
    assert.ok(pro.includes(reg), 'pro-hooks ' + reg);
  }
});

test('malas: armUserMotion sebelum render panel sebelum enterView/fillBars', () => {
  const { sandbox, order } = loadShell();
  sandbox.switchView('dashboard');
  sandbox.dataVal = 2;
  sandbox.renderAll();
  order.length = 0;
  sandbox.switchView('aset');
  assert.equal(order[0], 'arm');
  assert.ok(order.indexOf('renderAssets') > 0, 'panel digambar sesudah arm');
  assert.ok(order.indexOf('enter') > order.indexOf('renderPortfolioChart'), 'enter sesudah render');
  assert.equal(order[order.length - 1], 'fill');
});

test('malas: panel gagal tetap kotor dan dicoba lagi saat view dibuka', () => {
  const { sandbox } = loadShell();
  let attempts = 0;
  sandbox.renderDebtLists = () => { attempts++; if (attempts === 1) throw new Error('boom'); };
  sandbox.switchView('dashboard');
  sandbox.renderAll();
  sandbox.switchView('utang');
  assert.equal(attempts, 1);
  assert.equal(sandbox.mkLazyRender.isDirty('utang'), true, 'gagal tidak dianggap bersih');
  sandbox.switchView('dashboard');
  sandbox.switchView('utang');
  assert.equal(attempts, 2, 'dibuka lagi = coba lagi');
  assert.equal(sandbox.mkLazyRender.isDirty('utang'), false);
});

test('malas langkah 5: wrapper switch tidak menggambar ulang extras saat registry malas ada', () => {
  // Ukur ulang 10 Des: wrapper switchView ui-feat-hooks menggambar
  // ulang chart budgeting (±320 ms) + rasio/alokasi/networth aset
  // di SETIAP pindah tab walau panel bersih — duplikat warisan
  // sebelum render malas. Kunci pagarnya + duplikat portfolio
  // chart terjadwal di ui-shell.
  const hooks = fs.readFileSync('web/ui-feat-hooks.js', 'utf8');
  const wrapper = hooks.slice(hooks.indexOf('root._origSwitchView = root.switchView;'));
  assert.ok(wrapper.includes('if (!root.mkLazyRender) {'),
    'extras switch hanya jalur legacy tanpa registry malas');
  const shell = fs.readFileSync('web/ui-shell.js', 'utf8');
  assert.ok(!/setTimeout\(\(\) => \{\s*try \{ renderPortfolioChart/.test(shell),
    'portfolio chart tidak dijadwalkan ulang tiap switch aset');
});
