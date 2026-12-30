const { test, expect } = require('@playwright/test');

test('Evaluasi bulanan mengikuti bahasa dan privasi pada layar kecil', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#view-dashboard')).toBeVisible();
  await expect(page.locator('#appLoader')).toBeHidden();
  await page.evaluate(async () => {
    await window.setLang('en');
    window.hideNominal = false;
    window.switchView('budgeting');
    window.renderBudgeting();
  });
  await expect(page.locator('#view-dashboard #cashReview')).toHaveCount(0);
  await expect(page.locator('#budgetPanel-ringkasan #cashReview')).toBeVisible();
  const card = page.locator('#cashReview');
  await expect(card.locator('summary')).toContainText('Monthly review');
  await card.locator('summary').click();
  await expect(card.getByRole('status')).toContainText(/Net cash flow|No IDR/);
  const before = await page.evaluate(() => JSON.stringify(window.DB.transactions));
  const initial = await card.getByRole('status').textContent();
  await card.locator('select').selectOption('20');
  await expect(card.getByRole('status')).toContainText('save');
  await expect(card.getByRole('status')).not.toHaveText(initial);
  expect(await page.evaluate(() => JSON.stringify(window.DB.transactions))).toBe(before);
  expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.evaluate(() => { window.toggleHideNominal(); });
  await expect(card.getByRole('status')).toHaveText('Amounts hidden.');
  await expect(card.locator('select')).toBeHidden();
});

test('Revisi lokal terenkripsi, simulasi tanpa tulis dan isolasi pengguna', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#appLoader')).toBeHidden();
  const report = await page.evaluate(async () => {
    await window.mkLazy.ensureAction('manageLocalRevisions');
    const original = window.Swal.fire;
    const messages = [];
    const before = JSON.stringify(window.DB.transactions);
    const pass = 'demo-revision-only';
    const ok = { isConfirmed:true };
    const answers = [ok, { ...ok, value:pass }, {}, {isDenied:true}, { ...ok,value:'0' }, { ...ok,value:pass }, {}, {}];
    window.Swal.fire = async opts => { messages.push([opts.title,opts.showDenyButton]); return answers.shift() || {}; };
    try {
      window.__mkDemoMode = false;
      window.__mkAuthUserId = 'test-owner-a';
      await window.manageLocalRevisions();
      window.stopLocalRevision();
      await window.manageLocalRevisions();
      window.__mkAuthUserId = 'test-owner-b';
      await window.manageLocalRevisions();
      return { messages, unchanged: JSON.stringify(window.DB.transactions) === before };
    } finally { window.Swal.fire = original; }
  });
  expect(report.unchanged).toBe(true);
  expect(report.messages[2][0]).toMatch(/Salinan pertama|First copy/);
  expect(report.messages[3][1]).toBe(true);
  expect(report.messages[6][0]).toMatch(/Simulasi pemulihan|Recovery preview/);
  expect(report.messages[7][1]).toBe(false);
});

test('Profil tampilan pertama dan simulasi 10k–50k transaksi demo', async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width:390, height:844 });
  await page.goto('/', { waitUntil:'networkidle' });
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#appLoader')).toBeHidden();
  for (const count of [10000,50000]) {
    const result = await page.evaluate(async size => {
      const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const db = window.DB;
      const card = document.getElementById('cashReview');
      card.open = false;
      window.hideNominal = false;
      const base = db.transactions[0] || {};
      const before = performance.memory?.usedJSHeapSize;
      db.payrollDay = 1;
      db.currentPeriod = '2026-12';
      db.transactions = Array.from({length:size}, (_,i) => ({
        ...base, id:'probe-' + i, nominal:10000, currency:'IDR', kategori:'Makan',
        tipe:i % 7 ? 'Pengeluaran' : 'Pemasukan', tanggal:i % 2 ? '2026-12-12' : '2026-11-12'
      }));
      const start = performance.now();
      window.renderDashboard();
      await frame();
      const ready = performance.now();
      window.renderCashReview();
      card.open = true;
      await frame();
      const opened = performance.now();
      const select = card.querySelector('select');
      select.value = '20';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return { size, renderMs: Math.round(ready-start), reviewMs: Math.round(opened-ready),
        simulationMs: +(performance.now()-opened).toFixed(2),
        heapDelta: before ? performance.memory.usedJSHeapSize-before : null,
        visible: !select.closest('label').hidden };
    }, count);
    console.log('Profil evaluasi', JSON.stringify(result));
    expect(result.visible).toBe(true);
  }
});
