const { test, expect } = require('@playwright/test');

for (const [width, lang] of [[320, 'id'], [390, 'en'], [1280, 'id']]) {
  test('Ringkasan dan navigasi ' + width + ' ' + lang, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.locator('#mkDemoBtn').click();
    await expect(page.locator('#appLoader')).toBeHidden();
    await page.route('https://**/*', route => route.abort());
    await page.evaluate(async language => {
      await window.setLang(language);
      window.hideNominal = false;
      window.renderDashboard();
      if (language === 'en') document.documentElement.classList.add('dark');
    }, lang);
    const eye = page.locator('#toggleHideBtn');
    if (width < 640) {
      await expect(page.locator('#heroHideNominalBtn')).toBeHidden();
      await eye.click();
      await expect.poll(() => page.evaluate(() => window.hideNominal)).toBe(true);
      await eye.click();
    }
    // Simulasikan kartu dengan setoran tanpa menulis transaksi.
    await page.evaluate(() => {
      document.querySelector('#dashSavedCell').classList.remove('hide');
      document.querySelector('#dash-saved-total').textContent = 'Rp 123.456.789.000';
      document.querySelector('#dash-saved-note').textContent = 'Setoran bulan ini';
    });
    await expect(page.locator('#dash-saved-note')).toBeVisible();
    expect(await page.locator('#dashSavedCell').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.evaluate(() => window.switchView('budgeting'));
    const tabs = page.locator('[data-budget-tab]');
    await expect(tabs).toHaveCount(4);
    for (const tab of await tabs.all()) await expect(tab).toBeInViewport({ ratio: 0.99 });
    const amounts = page.locator('.mk-budget-amounts:visible p:last-child');
    await expect(amounts.first()).toBeVisible();
    expect(await amounts.evaluateAll(els => els.every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true);
    await page.locator('#budgetTools summary').click();
    await expect(page.locator('#budgetAmplopBtn')).toBeVisible();
    await page.locator('#budgetTools summary').click();
    await page.evaluate(async () => {
      await window.mkLazy.ensureAction('openReleaseTarget');
      await window.openReleaseTarget('amplop-ramadan');
    });
    await expect(page.locator('#budgetAmplopBtn')).toBeVisible();
    // Gunakan identitas sintetis untuk halaman di luar mode demo.
    await page.evaluate(() => {
      window.__mkDemoMode = false;
      window.__mkAuthUserId = 'synthetic-ui';
    });
    for (const view of ['aset', 'laporan', 'utang', 'settings']) {
      await page.evaluate(v => window.switchView(v), view);
      const panel = page.locator('#view-' + view);
      await expect(panel).toBeVisible();
      expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1), view).toBe(true);
      if (view === 'aset' && lang === 'en') await expect(panel.locator('[data-action="refreshAssetPrices"]')).toHaveAttribute('title', /Refresh/);
    }
    const jumps = page.locator('.mk-settings-jumps button');
    await expect(jumps).toHaveCount(3);
    for (const jump of await jumps.all()) {
      await jump.click();
      await expect(page.locator('#' + await jump.getAttribute('aria-controls'))).toBeFocused();
    }
  });
}
