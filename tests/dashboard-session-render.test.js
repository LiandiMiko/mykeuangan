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
    updateDashboardTitle() {}, updateEyeIcon() {}, updateAiKeyStatusUI() {}, bindReportControls() {}
  };
  window.window = window;
  runInNewContext(readFileSync('web/ui-shell.js', 'utf8'), window);
  window.switchView = id => seen.push(id);
  window.renderAll = () => seen.push(DB.transactions[0], DB.currentPeriod);
  await window.retryInitialAppLoad();
  assert.equal(window.isDataReady, true);
  assert.deepEqual(seen, ['dashboard', transaction, '2026-12']);
});
