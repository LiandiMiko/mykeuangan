// Gelombang 2 v3.28 — perjalanan browser Mode Demo lokal:
// laci aksi bersama (HP sheet + desktop inline), Histori satu scroll
// di HP, modul berat malas saat boot, pemilih ikon kategori.
const { test, expect } = require('@playwright/test');

async function enterDemo(page) {
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#view-dashboard')).toBeVisible();
  await expect(page.locator('#appLoader')).toBeHidden();
}

test.describe('HP 390x844 sentuh', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('laci aksi bersama: satu elemen, dialog modal, Esc mengembalikan fokus', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    await enterDemo(page);
    await page.locator('#mobileBottomNav [data-mobile-nav="histori"]').tap();
    await expect(page.locator('#view-histori')).toBeVisible();
    expect(await page.locator('.mk-tx-row [data-action*="deleteTransaction"]').count()).toBe(0);
    const more = page.locator('#listViewOut .mk-tx-more').first();
    await more.tap();
    const sheet = page.locator('#mkTxActions');
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveAttribute('role', 'dialog');
    await expect(sheet).toHaveAttribute('aria-modal', 'true');
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(await page.locator('#mkTxActions').count()).toBe(1);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(more).toBeFocused();
    await more.tap();
    await page.locator('#mkTxActions .mk-txa-btn').nth(1).tap();
    await expect(page.locator('#view-form-transaction')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('Histori tanpa scroll bersarang: daftar tidak punya scroll sendiri', async ({ page }) => {
    await enterDemo(page);
    await page.evaluate(() => switchView('histori'));
    const overflow = await page.evaluate(() => ['listViewIn', 'listViewOut'].map((id) => getComputedStyle(document.getElementById(id)).overflowY));
    expect(overflow).toEqual(['visible', 'visible']);
  });

  test('boot tidak memuat restore backup / onboarding / pemilih ikon', async ({ page }) => {
    const loaded = [];
    page.on('request', (r) => { const m = /\/app\/([^/?]+)$/.exec(r.url()); if (m) loaded.push(m[1]); });
    await enterDemo(page);
    await page.waitForTimeout(2500);
    for (const f of ['finance-analysis-restore.js', 'ui-feat-backup.js', 'ui-feat-onboarding.js', 'ui-category-icons.js']) {
      expect(loaded, f).not.toContain(f);
    }
  });
});

test('desktop: bilah aksi inline pindah ke baris yang di-hover', async ({ page }) => {
  await enterDemo(page);
  await page.evaluate(() => switchView('histori'));
  const rows = page.locator('#listViewOut .mk-tx-row');
  await rows.nth(0).hover();
  await expect(page.locator('#mkTxActions')).toHaveAttribute('data-mode', 'inline');
  expect(await rows.nth(0).locator('#mkTxActions').count()).toBe(1);
  await rows.nth(1).hover();
  expect(await rows.nth(1).locator('#mkTxActions').count()).toBe(1);
  await page.mouse.move(2, 2);
  await expect(page.locator('#mkTxActions')).toBeHidden();
});

test('ikon kategori: pilih ikon di Kelola Kategori tampil di baris', async ({ page }) => {
  await enterDemo(page);
  await page.evaluate(() => { openManageCategoriesModal('pengeluaran'); });
  await page.locator('.swal2-popup [data-action="pickCategoryIconUI"]').first().click();
  await page.locator('.mk-caticon-opt[data-icon="coffee"]').click();
  await page.locator('.swal2-confirm').click();
  await expect.poll(() => page.evaluate(() => txCategoryVisual('Makanan', 'Pengeluaran').icon)).toBe('coffee');
});
