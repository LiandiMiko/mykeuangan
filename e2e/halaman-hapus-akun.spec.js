const { test, expect } = require('@playwright/test');

test('Halaman hapus akun hasil build siap tanpa sesi dan tanpa mengirim permintaan hapus', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const requests = [];
  await page.route('https://**/*', route => {
    requests.push(route.request().method());
    return route.abort();
  });
  await page.goto('/delete-account.html');
  await expect(page.locator('#delStatus')).not.toContainText('Konfigurasi Supabase belum dimuat');
  await expect(page.locator('#googleLoginBtn')).toBeVisible();
  await expect(page.locator('#delSubmitBtn')).toBeEnabled();
  await expect(page.locator('#delConfirm')).toHaveValue('');
  expect(requests).toEqual([]);
});
