const {test,expect} = require('@playwright/test');
for (const width of [360,390,1280]) test('Simulasi kategori tanpa transaksi di '+width, async ({page}) => {
  await page.setViewportSize({width,height:844});
  await page.goto('/',{waitUntil:'networkidle'});
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#appLoader')).toBeHidden();
  const snapshot = () => page.evaluate(()=> JSON.stringify([DB.transactions,DB.budgets]));
  await page.evaluate(async en=>{
    window.Swal?.close();
    if(en) await window.setLang('en');
    window.switchView('budgeting');
    window.openBudgetingSection('budgetListTitle');
  }, width===390);
  const before=await snapshot();
  await page.locator('#budgetList [data-budget-expand]').first().click();
  const input=page.locator('[data-action="previewBudgetSpend"]').first();
  await expect(input).toBeVisible();
  await input.fill('1000000000');
  await expect(page.locator('[data-preview-result]').first()).toContainText(width===390?'Over budget':'Melebihi anggaran');
  await input.fill('-2');
  await expect(input).toHaveAttribute('aria-invalid','true');
  await input.fill('25.000');
  await expect(input).toHaveAttribute('aria-invalid','false');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  if (width === 390) {
    await page.evaluate(()=>window.switchView('dashboard'));
    await expect(page.locator('#view-dashboard')).toBeVisible();
  }
  await page.evaluate(()=>window.toggleHideNominal());
  await expect(page.locator('[data-budget-preview]')).toHaveCount(0);
  await expect(input).toHaveCount(0);
  expect(await snapshot()).toEqual(before);
});
