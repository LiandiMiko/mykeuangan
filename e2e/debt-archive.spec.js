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

test('Koreksi satu baris, Rp0, pulihkan dan hapus catatan lama', async ({page}) => {
  await page.setViewportSize({width:360,height:800});
  await page.goto('/', {waitUntil:'networkidle'});
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#appLoader')).toBeHidden();
  await page.route('https://**/*', route => route.abort());
  await page.evaluate(() => {
    window.__mkDemoMode=false;
    window.__mkAuthUserId='synthetic';
    window.hideNominal=false;
    window.testWrites=[];
    DB.entities={UtangApp:[],UtangPerson:[],Piutang:[]};
    DB.transactions=['UtangApp - Contoh','Utang'].map((kategori,i)=>({
      id:'probe-'+i,version:1,tanggal:'2026-12-10',tipe:'Pengeluaran',nominal:1000,kategori
    }));
    window.callServer=async (op,id,d,version)=>{
      if (op==='api_addTransaction') {
        window.testWrites.push(op);
        return {transaction:{...id,id:'restored',version:1}};
      }
      const tx=DB.transactions.find(x=>x.id===id);
      if (!tx || tx.version!==(op==='api_deleteTransaction'?d:version)) throw new Error('Versi berbeda');
      window.testWrites.push(op);
      if (op==='api_deleteTransaction') return {deletedTransactionId:id};
      if (op!=='api_updateTransaction') throw new Error(op);
      return {transaction:{...tx,kategori:d.kategori,nominal:d.nominal,version:version+1}};
    };
    window.switchView('utang');
  });
  const review=page.locator('#list-utang-app [data-debt-action="review"]');
  const ok=page.locator('.swal2-confirm');
  const input=page.locator('.swal2-input');
  const edit=async amount=>{
    await review.click();
    await page.locator('[data-row-edit]').click();
    await input.fill(amount);
    await ok.click();
  };
  await edit('2500');
  await expect(page.locator('.swal2-popup')).toContainText('Perubahan kas');
  await ok.click();
  await expect.poll(()=>page.evaluate(()=>DB.transactions[0].nominal)).toBe(2500);
  await edit('0');
  await expect(ok).toHaveText('Nolkan catatan');
  await ok.click();
  await expect(review).toHaveCount(0);
  await page.locator('#debtArchive summary').click();
  await page.locator('#debtArchive button').click();
  await ok.click();
  await expect(review).toBeVisible();
  expect(await page.evaluate(()=>DB.transactions[0].nominal)).toBe(2500);
  await page.locator('#debtLegacy summary').click();
  await page.locator('#debtLegacy').getByRole('button',{name:'Hapus'}).click();
  await expect(page.locator('.swal2-popup')).toContainText('Perubahan kas');
  await ok.click();
  await expect(page.locator('#debtLegacy')).toBeHidden();
  const undo=page.locator('#btnUndoDeleteTx');
  await expect(undo).toBeVisible();
  await expect(page.locator('#mkUndoToast')).not.toContainText('Rp');
  await page.evaluate(()=>{window.__mkAuthUserId='other';});
  await undo.click();
  expect(await page.evaluate(()=>window.testWrites)).toEqual(['api_updateTransaction','api_updateTransaction','api_updateTransaction','api_deleteTransaction']);
  await page.evaluate(()=>{
    window.__mkAuthUserId='synthetic';
    const undo=document.getElementById('btnUndoDeleteTx');
    undo.click();
    undo.click();
  });
  await expect.poll(()=>page.evaluate(()=>window.testWrites.filter(x=>x==='api_addTransaction').length)).toBe(1);
});
