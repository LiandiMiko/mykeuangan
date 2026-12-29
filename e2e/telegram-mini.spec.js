const {test,expect} = require('@playwright/test');
test('Telegram compact dashboard uses demo data, masks bars and opens transaction form',async({page})=>{
  await page.setViewportSize({width:360,height:800});
  await page.goto('/?mkView=dashboard',{waitUntil:'networkidle'});
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#appLoader')).toBeHidden();
  const mini=page.locator('#mkMini');
  await expect(mini).toBeVisible();
  await expect(mini.locator('.mini-plot button')).toHaveCount(7);
  const first=mini.locator('.mini-plot button').first();
  await first.click();
  await expect(first).toHaveAttribute('aria-pressed','true');
  const toggle=mini.locator('.mini-top button');
  if(!(await mini.locator('.mini-total').innerText()).includes('••')) await toggle.click();
  await expect(mini.locator('.mini-total')).toContainText('••');
  await expect(mini.locator('.mini-expense').first()).toHaveCSS('height','0px');
  expect(await mini.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  await mini.locator('.mini-actions button').nth(1).click();
  await expect(page.locator('#view-form-transaction')).toBeVisible();
});

for (const width of [390,1280]) test('Kontras tombol Mini App Ramp pada '+width, async ({page})=>{
  await page.setViewportSize({width,height:844});
  await page.goto('/?mkView=dashboard',{waitUntil:'networkidle'});
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#appLoader')).toBeHidden();
  const buttons = page.locator('#mkMini .mini-actions button');
  for (const dark of [false,true]) {
    await page.evaluate(mode=>{
      const root=document.documentElement;
      for (const name of Array.from(root.classList)) if (name.startsWith('theme-')) root.classList.remove(name);
      root.classList.add('theme-ramp');
      root.classList.toggle('dark',mode);
    },dark);
    for (const i of [0,1]) {
      const btn=buttons.nth(i);
      await expect(btn).toHaveCSS('color','rgb(12, 10, 8)');
      await expect(btn).toHaveCSS('background-color','rgb(228, 242, 34)');
      const box=await btn.boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
  }
});
