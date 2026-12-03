const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const FinanceAnalysis = require('../web/finance-analysis.js');

const ROOT = path.resolve(__dirname, '..');

test('Welcome screen interaktif mempertahankan kontrak 4 langkah, preview per slide, dan tombol Mode Demo', () => {
  const authUiJs = fs.readFileSync(path.join(ROOT, 'web/supabase-auth-ui.js'), 'utf8');
  const authJs = fs.readFileSync(path.join(ROOT, 'web/supabase-auth.js'), 'utf8');
  const stylesHtml = fs.readFileSync(path.join(ROOT, 'src/styles.html'), 'utf8');

  const win = { escapeHtml: (s) => String(s == null ? '' : s) };
  vm.runInNewContext(authUiJs, { window: win });
  const { buildAuthTour, buildAuthModeFields, authTourLength, bindTourInteractiveDemos } = win.__mkAuthUi;
  assert.equal(authTourLength, 4);
  assert.equal(typeof bindTourInteractiveDemos, 'function');

  const authUiTheme = { passInputGroup: () => '<input type="password">' };
  for (const en of [false, true]) {
    const s0 = buildAuthTour(0, {}, en);
    const s1 = buildAuthTour(1, {}, en);
    const s2 = buildAuthTour(2, {}, en);
    const s3 = buildAuthTour(3, {}, en);
    assert.match(s0, /data-tour-widget="wallets"/);
    assert.match(s0, /data-tour-step="0"/);
    assert.match(s0, /id="mkDemoBtn"/);
    assert.match(s1, /data-tour-widget="quick"/);
    assert.match(s1, /data-tour-delta=/);
    assert.match(s2, /data-tour-widget="budget"/);
    assert.match(s2, /id="mkTourBudgetAdd"/);
    assert.match(s3, /id="mkDemoBtn"/);
    assert.match(s3, /id="mkGoogleBtn"/);
    assert.match(s3, /id="mkTourEmail"/);
    const loginHtml = buildAuthModeFields('login', authUiTheme, '', en);
    assert.match(loginHtml, /id="mkDemoBtn"/);
  }

  assert.match(authJs, /#mkAuthLangToggle/);
  assert.match(authJs, /startDemoMode/);
  assert.match(authJs, /ArrowRight/);
  assert.match(authJs, /touchstart/);
  assert.match(stylesHtml, /\.mk-tour-stage/);
  assert.match(stylesHtml, /\.mk-tour-step-pill/);
});

test('Mode Demo fitur inti berjalan 100% in-memory dan menolak fitur cloud non-inti', async () => {
  const apiJs = fs.readFileSync(path.join(ROOT, 'web/supabase-api.js'), 'utf8');
  const offlineJs = fs.readFileSync(path.join(ROOT, 'web/ui-feat-offline.js'), 'utf8');
  const shellJs = fs.readFileSync(path.join(ROOT, 'web/ui-shell.js'), 'utf8');

  let refreshed = 0;
  let resolveCount = 0;
  let localWriteCalls = 0;
  const storageStub = {
    getItem: () => null,
    setItem: () => { localWriteCalls += 1; },
    removeItem: () => { localWriteCalls += 1; }
  };
  const win = {
    __mkSb: { ready: Promise.resolve(), resolveReady: () => { resolveCount += 1; }, handlers: {} },
    localToday: () => '2026-12-03',
    localStorage: storageStub,
    isDataReady: true,
    refreshFromServer: async () => { refreshed += 1; },
    closeAuthEntryCalls: 0,
    __mkCloseAuthEntry: () => { win.closeAuthEntryCalls += 1; },
    __mkApplySessionIdentity: (u, r) => { win.sessionUser = u; win.sessionRole = r; }
  };
  win.window = win;
  win.globalThis = win;
  vm.runInNewContext(apiJs, { window: win, globalThis: win, localStorage: storageStub });

  await win.startDemoMode();
  assert.equal(win.__mkDemoMode, true);
  assert.equal(resolveCount, 1);
  assert.equal(win.closeAuthEntryCalls, 1);
  assert.ok(refreshed >= 1);

  const initial = await win.callServer('getInitialData');
  assert.ok(initial.wallets.length >= 3);
  assert.ok(initial.transactions.length >= 12);
  assert.ok(initial.budgets.length >= 3);

  const added = await win.callServer('api_addTransaction', {
    tanggal: '2026-12-03',
    tipe: 'Pengeluaran',
    kategori: 'Makanan',
    nominal: 50000,
    keterangan: 'Bakso Demo',
    walletId: initial.wallets[0].id
  });
  assert.equal(added.transactions.length, initial.transactions.length + 1);

  const budgetRes = await win.callServer('api_saveBudget', 'Hiburan', '2026-12', 400000, undefined, null, {
    rolloverEnabled: true,
    rolloverCap: 800000
  });
  assert.ok(budgetRes.budgets.some((b) => b.kategori === 'Hiburan' && b.rolloverEnabled === true));

  await assert.rejects(
    () => win.callServer('api_addAssetV2', { name: 'BTC' }),
    (err) => Boolean(err && err.userMessage)
  );
  assert.equal(localWriteCalls, 0, 'Demo Mode tidak boleh menulis ke localStorage');
  assert.match(offlineJs, /if \(root\.__mkDemoMode\) return root\._rawCallServer\(fn, \.\.\.args\);/);
  assert.match(shellJs, /DEMO_ALLOWED_VIEWS/);
  assert.match(shellJs, /id = 'mkDemoBanner'|banner\.id = 'mkDemoBanner'/);
});

test('Net Worth Evolution duplikat dihapus dari aset.html dan selector rentang 3B/6B/12B/All aktif di seluruh chart', () => {
  const asetHtml = fs.readFileSync(path.join(ROOT, 'src/aset.html'), 'utf8');
  const dashHtml = fs.readFileSync(path.join(ROOT, 'src/dashboard.html'), 'utf8');
  const budgetHtml = fs.readFileSync(path.join(ROOT, 'src/budgeting.html'), 'utf8');
  const chartsJs = fs.readFileSync(path.join(ROOT, 'web/ui-feat-charts.js'), 'utf8');
  const assetsJs = fs.readFileSync(path.join(ROOT, 'web/ui-assets.js'), 'utf8');

  assert.doesNotMatch(asetHtml, /id="netWorthChart"/);
  for (const key of ['dash', 'cashflow', 'portfolio']) {
    const html = key === 'dash' ? dashHtml : key === 'cashflow' ? budgetHtml : asetHtml;
    for (const rk of ['3m', '6m', '12m', 'all']) {
      assert.match(html, new RegExp(`data-chart-range-btn="${key}:${rk}"`));
    }
  }
  assert.match(chartsJs, /function setChartRange\(/);
  assert.match(assetsJs, /function filterSnapshotsByRange\(/);

  // resolveChartCycleCount handles 3m, 6m, 12m, and all dynamically
  const txs = [
    { tanggal: '2025-05-10', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 10000 },
    { tanggal: '2026-12-01', tipe: 'Pemasukan', kategori: 'Gaji', nominal: 1000000 }
  ];
  assert.equal(FinanceAnalysis.resolveChartCycleCount(txs, '2026-12', 1, '3m'), 3);
  assert.equal(FinanceAnalysis.resolveChartCycleCount(txs, '2026-12', 1, '6m'), 6);
  assert.equal(FinanceAnalysis.resolveChartCycleCount(txs, '2026-12', 1, '12m'), 12);
  assert.equal(FinanceAnalysis.resolveChartCycleCount(txs, '2026-12', 1, 'all'), 20);
});
