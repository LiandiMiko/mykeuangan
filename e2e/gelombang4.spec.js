const {test, expect} = require('@playwright/test');

test('Gelombang 4: buka Utang dari kartu rilis dan buat arisan sintetis tanpa transaksi', async ({page}) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/', {waitUntil:'networkidle'});
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#appLoader')).toBeHidden();
  await page.locator('#nav-updates').click();
  const older = page.locator('#updatesShowOlderBtn');
  if (await older.isVisible()) await older.click();
  const release = page.locator('[data-release-id$="-v3.40.0"]');
  const summary = release.locator('summary');
  if (await summary.count()) await summary.click();
  const arisan = release.getByRole('button', { name: /Giliran dan setoran arisan/ });
  await arisan.click();
  await expect(page.locator('.swal2-popup')).toContainText('Tersedia Setelah Mendaftar');
  await expect(page.locator('#view-utang')).toBeHidden();
  // Jalur akun sintetis. Seluruh panggilan data ditangani di memori.
  await page.route('https://**/*', route => route.abort());
  await page.evaluate(() => {
    Swal.close();
    window.__mkDemoMode = false;
    window.__mkAuthUserId = 'synthetic';
    window.testWrites = [];
    window.callServer = async (op, patch) => {
      window.testWrites.push(op);
      if (op !== 'api_saveArisanGroups') throw new Error(op);
      const {patches, errors} = FinancePro.normalizeArisanPatch(patch);
      if (errors.length) throw new Error(errors.join(' '));
      return {arisanGroups:FinancePro.applyArisanPatches(DB.arisanGroups || {},patches)};
    };
  });
  await arisan.click();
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
  expect(await page.evaluate(() => window.testWrites)).toEqual(['api_saveArisanGroups']);
  expect(errors).toEqual([]);
});
