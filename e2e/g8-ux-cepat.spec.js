// Gelombang 8 paket A (UX cepat) di Mode Demo lokal: chip sisa budget
// di form, palet Ctrl+K berbahasa kamus + sinonim, Histori kosong ->
// "Cari di semua periode" ke Laporan. Lebar 360 dan 390 px tanpa
// luapan horizontal; tidak ada transaksi yang tercatat sendiri.
const { test, expect } = require('@playwright/test');

const SHOTS = process.env.G8_SHOTS_DIR || '';

async function openDemo(page, width) {
  await page.setViewportSize({ width, height: 800 });
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#appLoader')).toBeHidden();
  await page.evaluate(() => { if (window.Swal) window.Swal.close(); });
}

async function noHorizontalOverflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
}

for (const width of [360, 390]) {
  test(`G8 UX cepat @${width}px: chip budget, palet, Histori -> Laporan`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openDemo(page, width);
    const txBefore = await page.evaluate(() => DB.transactions.length);

    // 1. Chip sisa budget di form pengeluaran (kategori Makanan berbudget di demo).
    await page.evaluate(() => openForm('Pengeluaran'));
    await page.evaluate(() => pickFormCategory('Makanan'));
    const chip = page.locator('#tr_budget_left');
    await expect(chip).toBeVisible();
    await expect(chip).toContainText(/Sisa Rp|Lewat Rp/);
    expect(await chip.evaluate((el) => el.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
    expect(await noHorizontalOverflow(page)).toBe(true);
    if (SHOTS) {
      await page.locator('#tr_kategori').evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: `${SHOTS}/g8-form-${width}.png` });
    }
    await page.evaluate(() => { window.hideNominal = true; pickFormCategory('Makanan'); });
    await expect(chip).not.toContainText(/\d/);
    await page.evaluate(() => { window.hideNominal = false; });

    // 4. Palet Ctrl+K: label kamus, sinonim "paylater" menemukan kredit.
    await page.evaluate(() => switchView('dashboard'));
    await page.keyboard.press('Control+k');
    const input = page.locator('#mkCmdInput');
    await expect(input).toBeVisible();
    await input.fill('paylater');
    await expect(page.locator('#mkCmdList')).toContainText('PayLater & Kartu Kredit');
    await input.fill('gemini');
    await expect(page.locator('#mkCmdList')).toContainText('Analisis AI');
    await expect(page.locator('#mkCmdList')).not.toContainText('Gemini');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/g8-palette-${width}.png` });
    await page.keyboard.press('Escape');

    // 2. Histori: kata kunci tanpa hasil di siklus ini -> tombol ke Laporan.
    await page.evaluate(() => switchView('histori'));
    await page.locator('#historiSearch').fill('zzz-tidak-ada');
    const btn = page.locator('#listViewOut [data-action="openHistoriQueryInLaporan"]');
    await expect(btn).toBeVisible();
    expect(await noHorizontalOverflow(page)).toBe(true);
    if (SHOTS) {
      await btn.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: `${SHOTS}/g8-histori-${width}.png` });
    }
    await btn.click();
    await expect(page.locator('#view-laporan')).toBeVisible();
    await expect(page.locator('#lapSearch')).toHaveValue('zzz-tidak-ada');
    const range = await page.evaluate(() => ({ start: document.getElementById('lapStart').value, end: document.getElementById('lapEnd').value, min: DB.transactions.map((t) => t.tanggal).sort()[0] }));
    expect(range.start).toBe(range.min.slice(0, 10));
    expect(range.end >= range.start).toBe(true);

    expect(await page.evaluate(() => DB.transactions.length)).toBe(txBefore);
    expect(errors).toEqual([]);
  });
}

test('G8 UX cepat @360px: chip kurs basi + kalkulator lunas utang', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openDemo(page, 360);
  const txBefore = await page.evaluate(() => DB.transactions.length);

  // 3. Dompet valas sintetis + usulan server lebih baru dari kurs tersimpan.
  await page.evaluate(async () => {
    DB.wallets.push({ id: 'g8-usd', name: 'Tabungan USD', kind: 'bank', currency: 'USD', openingBalance: 100 });
    DB.currencyRates = { USD: { rate: 15000, updatedAt: '2026-11-01', source: 'manual' } };
    window.__g8Calls = [];
    const real = window.callServer;
    window.callServer = async (op, ...args) => {
      window.__g8Calls.push(op);
      if (op === 'api_getFxRateSuggestions') {
        return { available: true, rows: [{ currency: 'USD', rate_idr: 16250, rate_date: '2026-12-30', source: 'server', fetched_at: '2026-12-30T01:00:00Z' }] };
      }
      return real(op, ...args);
    };
    mkLazyRender.markDirty('dashboard');
    mkLazyRender.renderView('dashboard');
  });
  const chip = page.locator('#walletFxStaleChip');
  await expect(chip).toBeVisible();
  await expect(chip).toContainText('USD tersimpan 1 Nov 2026');
  await expect(chip).toContainText('+8,3%');
  await expect(chip.locator('[data-action="useFxSuggestion"]')).toBeVisible();
  expect(await page.evaluate(() => window.__g8Calls)).toEqual(['api_getFxRateSuggestions']);
  expect(await page.evaluate(() => DB.currencyRates.USD.rate)).toBe(15000);
  await chip.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/g8-kurs-360.png` });
  expect(await noHorizontalOverflow(page)).toBe(true);

  // 6. Kalkulator: label kamus, "Lunas <bulan>", estimasi.
  await page.evaluate(async () => {
    await window.mkLazy.ensureAction('openFinancialCalculatorsModal');
    window.openFinancialCalculatorsModal();
  });
  const pop = page.locator('.swal2-popup');
  await expect(pop).toContainText('Lunas Utang');
  await expect(pop.locator('#debtCalcOut')).toContainText(/Lunas [A-Z][a-z]{2} \d{4}/);
  await expect(pop).toContainText('Estimasi');
  expect(await pop.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/g8-calc-360.png` });

  expect(await page.evaluate(() => DB.transactions.length)).toBe(txBefore);
  expect(errors).toEqual([]);
});
