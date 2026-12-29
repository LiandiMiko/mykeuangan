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
    window.renderDashboard();
  });
  const card = page.locator('#cashReview');
  await expect(card.locator('summary')).toContainText('Monthly review');
  await card.locator('summary').click();
  await expect(card.getByRole('status')).toContainText(/Net cash flow|No IDR/);
  await page.evaluate(() => { window.hideNominal = true; window.renderDashboard(); });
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
