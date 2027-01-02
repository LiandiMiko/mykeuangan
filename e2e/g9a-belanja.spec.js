const {test, expect} = require('@playwright/test');
for (const width of [360,390,1280]) test('Daftar belanja, menu, dan tinjau tanpa mencatat '+width, async ({page})=>{
  await page.setViewportSize({width,height:844});
  page.on('dialog',dialog=>dialog.accept());
  page.on('pageerror',e=>console.log(e.message));
  await page.goto('/',{waitUntil:'networkidle'});
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#appLoader')).toBeHidden();
  const before=await page.evaluate(async en=>{
    window.Swal?.close();
    if(en) await window.setLang('en');
    window.switchView('updates');
    return JSON.stringify([DB.transactions,DB.budgets]);
  },width===390);
  await page.locator('[data-action="openReleaseTarget"][data-args*="belanja-mingguan"]:visible').click();
  const category=page.locator('#budgetList [data-budget-expand]').first();
  const act=name=>page.locator('[data-action="'+name+'"]').first();
  const field=name=>page.locator('[data-shop="'+name+'"]').first();
  await category.click();
  await act('openShoppingPlan').click();
  await field('people').fill('2');
  await page.locator('[data-shopping] summary').click();
  await field('day0').fill('Nasi goreng');
  await field('item').fill('Beras <uji>');
  await field('qty').fill('2');
  await field('price').fill('-1');
  await expect(act('shoppingSave')).toBeDisabled();
  await field('price').fill('15.000');
  await field('done').check();
  await act('shoppingAdd').click();
  await page.locator('[data-shop="item"]').last().fill('Telur');
  await page.locator('[data-shop="price"]').last().fill('7000');
  await expect(page.locator('[data-shop-total]')).toContainText(/37[.,]000/);
  await act('shoppingSave').click();
  await expect(page.locator('[data-shop-status]')).toContainText(/tersimpan|List saved/);
  await category.click();
  await category.click();
  await act('openShoppingPlan').click();
  await expect(field('day0')).toHaveValue('Nasi goreng');
  await expect(field('item')).toHaveValue('Beras <uji>');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  if (width===360) {
    await page.evaluate(()=>window.toggleHideNominal());
    await expect(page.locator('[data-shopping]')).toHaveCount(0);
  } else if (width===390) {
    await act('shoppingClear').click();
    await expect(page.locator('[data-shopping]')).toHaveCount(0);
    expect(await page.evaluate(()=>Object.keys(DB.shoppingPlans))).toHaveLength(0);
  } else {
    await act('shoppingReview').click();
    await expect(page.locator('#tr_nominal')).toHaveValue(/30[.,]000/);
    await expect(page.locator('#tr_keterangan')).toHaveValue('Beras <uji>');
    await expect(page.locator('#tr_action')).toHaveValue('Tambah');
  }
  expect(await page.evaluate(()=>JSON.stringify([DB.transactions,DB.budgets]))).toEqual(before);
});
