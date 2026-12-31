const { test, expect } = require('@playwright/test');

// Gelombang 8 paket B: Pengaturan > Akun & Keamanan punya "HP hilang?"
// dan "Keluar dari semua perangkat" (ID/EN), dengan konfirmasi.
test('Pengaturan: daftar periksa HP hilang dan konfirmasi keluar dari semua perangkat', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#view-dashboard')).toBeVisible();
  await expect(page.locator('#appLoader')).toBeHidden();
  // Demo mengunci Pengaturan; buka cabang non-demo seperti settings-telegram.spec.js.
  await page.evaluate(() => { window.__mkDemoMode = false; window.switchView('settings'); });

  const lost = page.locator('#settingsLostPhoneBtn');
  const logoutAll = page.locator('#settingsLogoutAllBtn');
  await expect(lost).toContainText('HP hilang?');
  await expect(logoutAll).toContainText('Keluar dari semua perangkat');

  await lost.click();
  const popup = page.locator('.swal2-popup');
  await expect(popup).toContainText('HP Hilang atau Dicuri');
  await expect(popup.locator('[data-action="swalClose|changeOwnPassword"]')).toBeVisible();
  await expect(popup.locator('[data-action="swalClose|openTelegramPairingModal"]')).toBeVisible();
  await expect(popup.locator('a[href="https://passwords.google.com/"]')).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(popup.locator('[data-action="swalClose|logoutAllDevices"]')).toBeVisible();
  await page.locator('.swal2-confirm').click();
  await expect(popup).toBeHidden();

  await logoutAll.click();
  await expect(popup).toContainText('Keluar dari Semua Perangkat?');
  await page.locator('.swal2-cancel').click();
  await expect(popup).toBeHidden();
  await expect(page.locator('#view-settings')).toBeVisible();

  await page.locator('#view-settings [data-lang-btn="en"]').click();
  await expect(logoutAll).toContainText('Sign out of all devices');
  await expect(lost).toContainText('Lost your phone?');
});
