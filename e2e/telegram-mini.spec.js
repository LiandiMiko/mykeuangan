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

// G7 K1: kontras Mini App di kelima tema, terang dan gelap, dari gaya
// yang benar-benar dihitung browser (teks tombol 4,5:1, grafis 3:1).
test('Kontras Mini App semua tema (K1)', async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('/?mkView=dashboard',{waitUntil:'networkidle'});
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#appLoader')).toBeHidden();
  const rows = await page.evaluate(()=>{
    const rgb = (c)=>{ const m=String(c).match(/[\d.]+/g)||[]; return m.slice(0,3).map(Number); };
    const lum = ([r,g,b])=>[r,g,b].map(v=>{v/=255;return v<=0.03928?v/12.92:((v+0.055)/1.055)**2.4;}).reduce((s,v,i)=>s+v*[0.2126,0.7152,0.0722][i],0);
    const ratio = (a,b)=>{const x=lum(rgb(a)),y=lum(rgb(b));return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);};
    const root=document.documentElement;
    const out=[];
    for (const theme of ['', 'theme-pink', 'theme-blue', 'theme-pixel', 'theme-ramp']) {
      for (const dark of [false,true]) {
        for (const name of Array.from(root.classList)) if (name.startsWith('theme-')) root.classList.remove(name);
        if (theme) root.classList.add(theme);
        root.classList.toggle('dark',dark);
        const panel=document.getElementById('mkMini');
        const bg=getComputedStyle(panel).backgroundColor;
        const btn=panel.querySelector('.mini-actions button');
        const income=panel.querySelector('.mini-income');
        const expense=panel.querySelector('.mini-expense');
        out.push({ theme: (theme||'forest')+(dark?' gelap':' terang'),
          text: ratio(getComputedStyle(btn).color,getComputedStyle(btn).backgroundColor),
          income: ratio(getComputedStyle(income).backgroundColor,bg),
          expense: ratio(getComputedStyle(expense).backgroundColor,bg) });
      }
    }
    return out;
  });
  expect(rows).toHaveLength(10);
  for (const r of rows) {
    expect(r.text, r.theme+' teks tombol').toBeGreaterThanOrEqual(4.5);
    expect(r.income, r.theme+' batang masuk').toBeGreaterThanOrEqual(3);
    expect(r.expense, r.theme+' batang keluar').toBeGreaterThanOrEqual(3);
  }
});
