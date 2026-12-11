// What's New bisa diklik ke fitur (perintah Liandi 11 Des 2026).
// Mode Demo lokal: klik tombol "Lihat" poin zakat → Budgeting
// terbuka + bagian zakat tersorot; poin template → Dashboard;
// poin workspace (terkunci demo) → gerbang demo jujur, bukan blank.
const { test, expect } = require('@playwright/test');

async function enterDemoUpdates(page) {
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#view-dashboard')).toBeVisible();
  await expect(page.locator('#appLoader')).toBeHidden();
  await page.locator('#nav-updates').click();
  await expect(page.locator('#view-updates')).toBeVisible();
  await expect(page.locator('.mk-release-go').first()).toBeVisible();
}

test('What\'s New: klik Lihat zakat → Budgeting + sorotan zakat', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await enterDemoUpdates(page);
  await page.locator('.mk-release-go[data-args=\'["zakat"]\']').first().click();
  await expect(page.locator('#view-budgeting')).toBeVisible();
  await expect(page.locator('#view-updates')).toBeHidden();
  await expect(page.locator('#zakatSection.mk-release-highlight')).toBeVisible();
  // Sorotan hilang sendiri.
  await expect(page.locator('#zakatSection.mk-release-highlight')).toHaveCount(0, { timeout: 5000 });
  expect(pageErrors).toEqual([]);
});

test('What\'s New: klik Lihat template → Dashboard', async ({ page }) => {
  await enterDemoUpdates(page);
  await page.locator('.mk-release-go[data-args=\'["template"]\']').first().click();
  await expect(page.locator('#view-dashboard')).toBeVisible();
  await expect(page.locator('#view-updates')).toBeHidden();
});

test('What\'s New: workspace terkunci demo → gerbang jujur, tidak blank', async ({ page }) => {
  await enterDemoUpdates(page);
  await page.locator('.mk-release-go[data-args=\'["workspace"]\']').first().click();
  // Dialog gerbang demo muncul; halaman pembaruan tetap utuh di belakang.
  await expect(page.locator('.swal2-popup')).toBeVisible();
  await expect(page.locator('#view-updates')).toBeVisible();
});
