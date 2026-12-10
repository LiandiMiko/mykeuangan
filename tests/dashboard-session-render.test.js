const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

test('initial load after login renders the current transaction data through the installed hooks', async () => {
  const seen = [];
  const DB = { currentPeriod: '2026-11' };
  const transaction = { id: 'fixture', nominal: 25 };
  const window = {
    DB, console,
    document: { getElementById: () => null, addEventListener() {} },
    localStorage: { getItem: () => null },
    callServer: async () => ({ transactions: [transaction], currentPeriod: '2026-12' }),
    setTimeout, clearTimeout,
    updateDashboardTitle() {}, updateEyeIcon() {}, updateAiKeyStatusUI() {}, bindReportControls() {}
  };
  window.window = window;
  runInNewContext(readFileSync('web/ui-shell.js', 'utf8'), window);
  window.switchView = id => seen.push(id);
  window.renderAll = () => seen.push(DB.transactions[0], DB.currentPeriod);
  await window.retryInitialAppLoad();
  assert.equal(window.isDataReady, true);
  // Tambal lemot langkah 3 (render malas): renderAll dulu dengan
  // view awal terpreset (panel aktif digambar sekali), baru
  // switchView untuk nav/motion — data tetap yang terbaru.
  assert.deepEqual(seen, [transaction, '2026-12', 'dashboard']);
});

test('initial load that hangs shows the retry banner instead of an eternal skeleton', async () => {
  // Regresi blank setelah PIN: callServer menunggu core.ready; bila
  // pemulihan sesi gagal di tengah jalan, muat awal menggantung dan
  // pengguna hanya melihat skeleton. Timeout harus mengubahnya jadi
  // banner error + tombol Muat Ulang Data, loader disembunyikan.
  const banner = {
    classList: { add() {}, remove() {} },
    textContent: ''
  };
  const loaderClasses = [];
  const loader = { classList: { add: (c) => loaderClasses.push(c), remove() {} } };
  let bannerHtml = '';
  let timerFn = null;
  const window = {
    DB: { currentPeriod: '2026-12' },
    console,
    document: {
      getElementById: (id) => (id === 'appLoadErrorBanner' ? banner : id === 'appLoader' ? loader : null),
      addEventListener() {}
    },
    localStorage: { getItem: () => null },
    sessionStorage: { getItem: () => null },
    callServer: () => new Promise(() => {}), // menggantung selamanya
    updateDashboardTitle() {},
    escapeHtmlJS: (s) => String(s ?? ''),
    t: (k) => k,
    toUserErrorMessage: (e) => (e && e.message) || String(e),
    renderHtml: (el, html) => { if (el === banner) bannerHtml = html; },
    setTimeout: (fn) => { timerFn = fn; return 1; },
    clearTimeout: () => {}
  };
  window.window = window;
  runInNewContext(readFileSync('web/ui-shell.js', 'utf8'), window);
  const load = window.retryInitialAppLoad();
  assert.equal(typeof timerFn, 'function', 'muat awal harus memasang batas waktu');
  timerFn(); // picu timeout tanpa menunggu 45 detik
  await load;
  assert.equal(window.isDataReady, false);
  assert.match(bannerHtml, /retryInitialAppLoad/, 'banner harus menawarkan Muat Ulang Data');
  assert.match(bannerHtml, /terlalu lama/, 'pesan harus menjelaskan muat data terlalu lama');
  assert.ok(loaderClasses.includes('hide'), 'skeleton loader harus disembunyikan');
});
