const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

test('renderDashboard updates investment totals on both Dashboard and Aset', () => {
  const elements = new Map();
  for (const [template, id] of [
    ['src/dashboard.html', 'dash-total-investasi'],
    ['src/aset.html', 'assets-total-investasi']
  ]) {
    const html = readFileSync(template, 'utf8');
    assert.equal(html.match(new RegExp('id="' + id + '"', 'g'))?.length, 1);
    const otherId = id === 'dash-total-investasi' ? 'assets-total-investasi' : 'dash-total-investasi';
    assert.ok(!html.includes('id="' + otherId + '"'));
    elements.set(id, { innerText: 'Rp 0' });
  }

  const DB = { currentPeriod: '2026-12', transactions: [], assets: [{ value: 1250 }, { value: 750 }] };
  const context = {
    DB,
    document: {
      getElementById: id => elements.get(id) ?? null,
      querySelectorAll: () => []
    },
    FinanceAnalysis: { shiftPeriod: () => '2026-11' },
    formatRupiah: value => 'Rp ' + value,
    getPeriodLabel: () => 'Desember 2026',
    renderAssets: () => {},
    console
  };
  runInNewContext(readFileSync('web/ui-dashboard.js', 'utf8'), context);
  for (const [value, expected] of [[1250, 'Rp 2000'], [2250, 'Rp 3000'], [0, 'Rp 0']]) {
    DB.assets = value ? [{ value }, { value: 750 }] : [];
    context.renderDashboard();
    for (const element of elements.values()) {
      assert.equal(element.innerText, expected);
      assert.equal(element.title, expected);
    }
  }
});
