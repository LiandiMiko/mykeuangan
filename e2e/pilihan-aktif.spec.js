const { test, expect } = require('@playwright/test');

test('Tema aktif tidak mengubah kelas layar, pilihan bertumpuk diperbaiki', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#view-dashboard')).toBeVisible();
  await expect(page.locator('#appLoader')).toBeHidden();
  const result = await page.evaluate(async () => {
    window.setTheme('theme-pink');
    await window.__mkThemeChartWork;
    const html = document.documentElement;
    const observer = new MutationObserver(() => {});
    observer.observe(html, { attributes: true, attributeFilter: ['class'] });
    window.setTheme('theme-pink');
    const changes = observer.takeRecords().length;
    observer.disconnect();
    html.classList.add('theme-blue');
    window.setTheme('theme-pink');
    return [changes, html.classList.contains('theme-pink'), html.classList.contains('theme-blue')];
  });
  expect(result).toEqual([0, true, false]);
});
