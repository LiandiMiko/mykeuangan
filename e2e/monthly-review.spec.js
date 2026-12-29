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
