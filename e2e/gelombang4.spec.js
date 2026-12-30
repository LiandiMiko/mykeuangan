const {test, expect} = require('@playwright/test');

test('Gelombang 4: buka Utang dari kartu rilis dan buat arisan demo tanpa transaksi', async ({page}) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/', {waitUntil:'networkidle'});
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#appLoader')).toBeHidden();
  await page.locator('#nav-updates').click();
  await page.locator('article[data-release-card] .mk-release-go:visible').nth(1).click();
  await expect(page.locator('#creditDebtSection')).toBeVisible();
  await expect(page.locator('#arisanSection')).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  const before = await page.evaluate(() => DB.transactions.length);
  await page.locator('#arisanSection [data-action="openArisanEditor"]').first().click();
  await page.locator('#ar-name').fill('Arisan Keluarga');
  await page.locator('#ar-contrib').fill('100000');
  await page.locator('#ar-day').fill('15');
  await page.locator('#ar-start').fill('2027-01');
  await page.locator('#ar-members').fill('Rani\nDita\nGalih');
  await page.locator('.swal2-confirm').click();
  await expect(page.locator('#arisanList')).toContainText('Arisan Keluarga');
  expect(await page.evaluate(() => DB.transactions.length)).toBe(before);
  expect(await page.locator('#arisanSection').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  expect(errors).toEqual([]);
});
