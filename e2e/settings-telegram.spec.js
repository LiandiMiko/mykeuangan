const { test, expect } = require('@playwright/test');

// Use the real built Settings view with local demo data and a stubbed bot.
// Demo itself skips status checks, so exercise the non-demo branch explicitly.
for (const width of [390, 1280]) test('Settings remains responsive without Telegram at ' + width, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#view-dashboard')).toBeVisible();
  await expect(page.locator('#appLoader')).toBeHidden();
  await page.evaluate(() => {
    window.__mkDemoMode = false;
    // Sama seperti supabase-auth setelah login, pakai pemilik sintetis.
    window.__mkAuthUserId = 'settings-test-owner';
    window.botChecks = 0;
    window.callServer = async name => {
      if (name !== 'api_getTelegramBotStatus') throw new Error('Unexpected call: ' + name);
      window.botChecks++;
      if (window.botChecks === 2) throw new Error('offline');
      return { connected: window.botChecks >= 3 };
    };
    window.switchView('settings');
  });
  const panel = page.locator('#reminderSettingsPanel');
  const refresh = panel.locator('[data-action="refreshReminderBotStatus"]');
  await expect(refresh).toBeEnabled();
  await expect(panel.locator('[role=switch]').first()).toBeDisabled();
  await page.locator('#view-settings [data-lang-btn="en"]').click();
  await expect(refresh).toHaveText('Check Telegram status again');
  await page.locator('#view-settings [data-theme-btn="theme-pink"]').click();
  await expect(page.locator('html')).toHaveClass(/theme-pink/);
  expect(await page.evaluate(() => window.botChecks)).toBe(1);
  await refresh.click();
  await expect(panel).toContainText('Could not check Telegram status');
  await expect(refresh).toBeEnabled();
  await refresh.click();
  await expect(panel.locator('[role=switch]').first()).toBeEnabled();
  expect(await page.evaluate(() => window.botChecks)).toBe(3);
  // Status dari stub tetap connected, tetapi sesi sudah tidak ada.
  await page.evaluate(() => {
    window.__mkAuthUserId = '';
    window.renderReminderSettings();
  });
  await expect(refresh).toBeEnabled();
  await expect(panel.locator('[role=switch]').first()).toBeDisabled();
  await expect(panel.locator('#telegramPrivatePanelRow')).toHaveCount(0);
  await expect(panel.locator('#reminderHourSelect')).toBeDisabled();
});
