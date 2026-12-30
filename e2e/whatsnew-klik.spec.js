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

// Sejak audit tampilan 27 Des 2026 hanya rilis terbaru yang terbuka;
// kartu lama terlipat. Buka kartu pemilik tombol seperti pengguna
// mengetuk ringkasannya, baru klik "Lihat".
async function showOlderReleases(page) {
  const older = page.locator('#updatesShowOlderBtn');
  if (await older.isVisible()) await older.click();
}

async function clickReleaseTarget(page, key) {
  await showOlderReleases(page);
  const button = page.locator(`.mk-release-go[data-args='["${key}"]']`).first();
  const summary = button.locator('xpath=ancestor::details[1]/summary');
  if (await summary.count()) await summary.click();
  await button.click();
}

test('What\'s New: klik Lihat zakat → Budgeting + sorotan zakat', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await enterDemoUpdates(page);
  await clickReleaseTarget(page, 'zakat');
  await expect(page.locator('#view-budgeting')).toBeVisible();
  await expect(page.locator('#view-updates')).toBeHidden();
  await expect(page.locator('#zakatSection.mk-release-highlight')).toBeVisible();
  // Sorotan hilang sendiri.
  await expect(page.locator('#zakatSection.mk-release-highlight')).toHaveCount(0, { timeout: 5000 });
  expect(pageErrors).toEqual([]);
});

test('What\'s New: klik Lihat template → Dashboard', async ({ page }) => {
  await enterDemoUpdates(page);
  await clickReleaseTarget(page, 'template');
  await expect(page.locator('#view-dashboard')).toBeVisible();
  await expect(page.locator('#view-updates')).toBeHidden();
});

test('What\'s New: workspace terkunci demo → gerbang jujur, tidak blank', async ({ page }) => {
  await enterDemoUpdates(page);
  await clickReleaseTarget(page, 'workspace');
  // Dialog gerbang demo muncul; halaman pembaruan tetap utuh di belakang.
  await expect(page.locator('.swal2-popup')).toBeVisible();
  await expect(page.locator('#view-updates')).toBeVisible();
});

async function clickDemoBacksoundPoint(page) {
  // Kartu v3.21.1 ada di luar 12 rilis terbaru dan di details
  // tertutup: tampilkan rilis lama, lalu buka semua.
  await showOlderReleases(page);
  await page.evaluate(() => {
    document.querySelectorAll('#updatesList details').forEach((d) => { d.open = true; });
  });
  await page.locator('dt', { hasText: 'Pengaturan backsound bisa dicoba di mode demo' })
    .locator('.mk-release-go').click();
}

test('S1: demo tema Pixel, Lihat backsound → sorot banner demo, tanpa gerbang daftar', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.addInitScript(() => localStorage.setItem('theme', 'theme-pixel'));
  await enterDemoUpdates(page);
  await expect(page.locator('#demoPixelBgmMuteBtn')).toBeVisible();
  await clickDemoBacksoundPoint(page);
  await expect(page.locator('#demoPixelBgmMuteBtn.mk-release-highlight')).toBeVisible();
  await expect(page.locator('#view-updates')).toBeVisible();
  await expect(page.locator('.swal2-popup')).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

test('R4: demo tema non-Pixel, Lihat backsound → petunjuk jujur, tetap di Pembaruan', async ({ page }) => {
  await enterDemoUpdates(page);
  await clickDemoBacksoundPoint(page);
  await expect(page.locator('#mkReleaseNotice')).toBeVisible();
  await expect(page.locator('#mkReleaseNotice')).toContainText('tema Pixel');
  await expect(page.locator('#view-updates')).toBeVisible();
  await expect(page.locator('.swal2-popup')).toHaveCount(0);
});

test('Lihat evaluasi membuka simulasi di Ringkasan Budgeting', async ({ page }) => {
  await enterDemoUpdates(page);
  await clickReleaseTarget(page, 'evaluasi-bulanan');
  await expect(page.locator('#budgetPanel-ringkasan #cashReview[open]')).toBeVisible();
  await expect(page.locator('#cashReview select')).toBeVisible();
});
