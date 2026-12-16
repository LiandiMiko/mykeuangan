// Tambal penantang PR #90 — perilaku nyata di browser (Mode Demo lokal).
const { test, expect } = require('@playwright/test');
// SW precache akan menyajikan modul lazy dari cache dan menelan
// route.abort() pada tes S4 — blokir SW untuk file ini saja.
test.use({ serviceWorkers: 'block' });

async function enterDemo(page) {
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#view-dashboard')).toBeVisible();
  await expect(page.locator('#appLoader')).toBeHidden();
  await expect(page.locator('#dash-total-aset')).toContainText('Rp');
}

test('S1: Histori HP390 kategori+tanggal terbaca (kolom teks tidak 0px)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await enterDemo(page);
  await page.evaluate(() => {
    const today = new Date();
    const iso = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0')
      + '-' + String(today.getDate()).padStart(2, '0');
    window.DB.transactions.unshift({
      id: 'e2e-s1', tanggal: iso, tipe: 'Pengeluaran',
      kategori: 'Makanan & Minuman Keluarga', nominal: 123456789,
      keterangan: 'Belanja bulanan', walletId: window.DB.wallets[0].id, currency: 'IDR'
    });
    if (window.mkAgg && window.mkAgg.bump) window.mkAgg.bump();
    window.renderAll();
  });
  await page.evaluate(() => window.switchView('histori'));
  await expect(page.locator('#view-histori')).toBeVisible();
  const row = page.locator('#listViewOut .mk-tx-main', { hasText: 'Makanan & Minuman Keluarga' }).first();
  await expect(row).toContainText('Makanan & Minuman Keluarga');
  const widths = await row.evaluate((el) => ({
    main: el.getBoundingClientRect().width,
    cat: el.querySelector('p').getBoundingClientRect().width,
    date: el.querySelectorAll('p')[1].getBoundingClientRect().width
  }));
  expect(widths.main).toBeGreaterThan(150);
  expect(widths.cat).toBeGreaterThan(80);
  expect(widths.date).toBeGreaterThan(80);
});

test('S2: wrapper lazy utang terpasang — jatuh tempo tampil di kartu', async ({ page }) => {
  await enterDemo(page);
  await page.evaluate(() => {
    window.__mkDemoMode = false; // demo lokal saja: buka view terkunci untuk probe
    window.DB.entities = window.DB.entities || {};
    window.DB.entities.UtangApp = ['KredivoE2E'];
    window.DB.entities.UtangPerson = window.DB.entities.UtangPerson || [];
    window.DB.entities.Piutang = window.DB.entities.Piutang || [];
    window.DB.debtDueDates = { 'UtangApp::KredivoE2E': '2099-01-15' };
    window.DB.transactions.unshift({
      id: 'e2e-s2', tanggal: '2026-12-01', tipe: 'Pemasukan',
      kategori: 'UtangApp - KredivoE2E', nominal: 500000, keterangan: '',
      walletId: window.DB.wallets[0].id, currency: 'IDR'
    });
    if (window.mkAgg && window.mkAgg.bump) window.mkAgg.bump();
    window.switchView('utang');
  });
  await expect(page.locator('#view-utang')).toBeVisible();
  await expect(page.locator('#view-utang .mk-debt-due-row')).toContainText('2099-01-15');
  const wrapped = await page.evaluate(() => ({
    debt: typeof window._origRenderDebtLists,
    assets: typeof window._origRenderAssets
  }));
  expect(wrapped.debt).toBe('function');
});

test('S4: modul lazy gagal = pesan + retry, bukan panel kosong', async ({ page }) => {
  await enterDemo(page);
  await page.route('**/app/ui-debts.js', (route) => route.abort());
  await page.evaluate(() => {
    window.__mkDemoMode = false;
    window.switchView('utang');
  });
  const err = page.locator('#view-utang .mk-lazy-error');
  await expect(err).toBeVisible();
  await expect(err).toContainText(/gagal dimuat|failed to load/i);
  await page.unroute('**/app/ui-debts.js');
  await err.locator('button').click();
  await expect(page.locator('#view-utang .mk-lazy-error')).toHaveCount(0);
  await expect(page.locator('#debtSummary')).toContainText(/Total utang/i);
});

test('ringan: total hero Pixel tidak terpotong di HP390', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await enterDemo(page);
  await page.evaluate(() => window.setTheme('theme-pixel'));
  const m = await page.locator('#dash-total-aset').evaluate((el) => ({
    scrollW: el.scrollWidth, clientW: el.clientWidth, text: el.textContent
  }));
  expect(m.text).toContain('Rp');
  expect(m.scrollW).toBeLessThanOrEqual(m.clientW + 1);
});
