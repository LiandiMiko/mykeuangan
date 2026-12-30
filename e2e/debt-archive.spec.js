const { test, expect } = require('@playwright/test');

test('Arsip utang di HP memerlukan konfirmasi dan dapat dipulihkan', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/', {waitUntil:'networkidle'});
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#appLoader')).toBeHidden();
  await page.route('https://**/*', route => route.abort());
  await page.evaluate(() => {
    window.__mkDemoMode = false;
    window.__mkAuthUserId = 'synthetic';
    window.hideNominal = false;
    window.testWrites = [];
    DB.entities = {UtangApp:[], UtangPerson:[], Piutang:[]};
    DB.transactions = [1,2].map(id=>({id,version:1,tanggal:'2026-12-10',tipe:'Pemasukan',nominal:1000,kategori:'UtangApp - Contoh'}));
    window.callServer = async (op,owner,group,name,restore,expected) => {
      if (op !== 'api_archiveDebt' || owner !== 'synthetic' || group !== 'UtangApp' || name !== 'Contoh' ||
          Object.keys(expected).length !== 2) throw new Error(op);
      window.testWrites.push(restore);
      return {addedTransactions:DB.transactions.map(tx=>({...tx,version:tx.version+1,
        kategori:restore?'UtangApp - Contoh':'Utang#A: Contoh'}))};
    };
    window.switchView('utang');
  });
  const card = page.locator('#list-utang-app');
  await card.locator('[data-debt-action="delete"]').click();
  await expect(page.locator('.swal2-popup')).toContainText('Mungkin ganda');
  await page.locator('.swal2-cancel').click();
  expect(await page.evaluate(()=>window.testWrites)).toEqual([]);
  await card.locator('[data-debt-action="review"]').click();
  await page.locator('.swal2-confirm').click();
  await expect(card).not.toContainText('Contoh');
  await page.locator('#debtArchive summary').click();
  await page.locator('#debtArchive button').click();
  await page.locator('.swal2-confirm').click();
  await expect(card).toContainText('Contoh');
  expect(await page.evaluate(()=>window.testWrites)).toEqual([false,true]);
  expect(await page.evaluate(()=>DB.transactions.length)).toBe(2);
});
