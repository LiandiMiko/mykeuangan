// Gerbang performa pindah tab + scroll (tambal drift 11 Des 2026,
// pelajaran v3.22.0: audit fungsi hijau tapi pindah tab lemot
// 915->2.069 ms di Histori dan baru ketahuan dari keluhan).
//
// Acuan v3.22.2 bersih: pindah tab 51-124 ms, scroll >50 FPS
// (CPU diperlambat 4x, seed berat, mesin ukur rilis itu). Di VM
// bersama 1,5 CPU angka yang sama terukur 0,2-1,5 detik dengan
// variansi besar, jadi ambang CI diberi margin runner bersama
// supaya tidak flaky: median pindah tab bersih < 1.000 ms
// (regresi v3.22.0: Histori 2.069 ms), render pertama panel
// kotor < 6.000 ms, scroll median >= 20 FPS tanpa throttle (raster headless). Median 5 putaran; retry CI
// Playwright (2x) menelan flake sesaat, regresi nyata tetap
// merah. Angka tiap run dicetak ke log CI untuk pengetatan
// ambang berikutnya berbasis data runner sungguhan.
//
// Mode Demo lokal, tanpa akun produksi/secret. Seed 5.000
// transaksi disuntikkan ke DB sesi demo (bentuk baris meniru
// transaksi demo yang sudah ada, tanggal relatif hari ini).
const { test, expect } = require('@playwright/test');
// v3.28: ambang di bawah adalah ambang ACUAN; ambang efektif diskalakan
// terhadap baseline beban sintetis di runner + throttle yang sama
// (e2e/perf-baseline.js), bukan angka absolut yang flaky di VM lambat.
const { measureBaseline, relativeBudget } = require('./perf-baseline');

const TAB_BUDGET_MS = 300;
// Render pertama sesudah data berubah (panel kotor, seed 5.000):
// acuan regresi v3.22.0 Histori 2.069 ms; ambang longgar anti-flaky.
const FIRST_RENDER_BUDGET_MS = 2000;
const SCROLL_MIN_FPS = 40;
const TABS = ['histori', 'budgeting', 'dashboard'];

test('gerbang performa: pindah tab + scroll FPS seed 5.000 transaksi', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#view-dashboard')).toBeVisible();
  await expect(page.locator('#appLoader')).toBeHidden();

  // Seed berat: 5.000 transaksi relatif 12 bulan terakhir.
  const seeded = await page.evaluate(() => {
    const base = (window.DB.transactions || [])[0] || {};
    const wallets = (window.DB.wallets || []).map((w) => w.id).filter(Boolean);
    const cats = ['Makanan', 'Transport', 'Belanja', 'Tagihan', 'Hiburan', 'Kesehatan'];
    const now = new Date();
    const rows = [];
    for (let i = 0; i < 5000; i += 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - (i % 12), (i % 28) + 1);
      const iso = d.toISOString().slice(0, 10);
      rows.push({
        ...base,
        id: 'perf-tx-' + i,
        tanggal: iso,
        tipe: i % 7 === 0 ? 'Pemasukan' : 'Pengeluaran',
        kategori: cats[i % cats.length],
        nominal: 10000 + (i % 500) * 1000,
        keterangan: 'Seed performa ' + i,
        walletId: wallets.length ? wallets[i % wallets.length] : base.walletId,
        version: 1
      });
    }
    window.DB.transactions = rows;
    if (window.mkLazyRender) window.mkLazyRender.markAllDirty();
    return window.DB.transactions.length;
  });
  expect(seeded).toBe(5000);

  // CPU diperlambat 4x menyerupai HP menengah (pola ukur v3.22.x).
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const baseline = await measureBaseline(page);
  const tabBudget = relativeBudget(TAB_BUDGET_MS, baseline.median);
  const firstBudget = relativeBudget(FIRST_RENDER_BUDGET_MS, baseline.median);
  console.log(
    `perf baseline runner: sampel=${baseline.samples.map((x) => Math.round(x)).join('/')}ms ` +
    `median=${Math.round(baseline.median)}ms skala=${tabBudget.scale.toFixed(2)}x`
  );

  async function switchAndMeasure(tab) {
    // Waktu sinkron switchView (render panel + motion arm):
    // kelas regresi v3.22.0 (animasi sinkron 511 ms) tertangkap
    // di sini; menunggu paint/rAF di headless menambah derau
    // penjadwalan runner tanpa menambah sinyal regresi.
    return page.evaluate((id) => {
      const t0 = performance.now();
      window.switchView(id);
      return performance.now() - t0;
    }, tab);
  }

  // Render pertama tiap tab sesudah seed (panel kotor + lazy
  // module): digerbang longgar, ini jalur yang meledak di v3.22.0.
  for (const tab of TABS) {
    const first = await switchAndMeasure(tab);
    console.log(`perf render-pertama ${tab}: ${Math.round(first)}ms ambang=${Math.round(firstBudget.budget)}ms (acuan ${FIRST_RENDER_BUDGET_MS}ms)`);
    expect(first, `render pertama ${tab} ${Math.round(first)}ms`).toBeLessThan(firstBudget.budget);
  }

  const samples = Object.fromEntries(TABS.map((t) => [t, []]));
  for (let round = 0; round < 5; round += 1) {
    for (const tab of TABS) {
      // Pindah tab bersih (panel sudah digambar, data tidak
      // berubah): jalur acuan v3.22.2 51-124 ms.
      samples[tab].push(await switchAndMeasure(tab));
    }
  }
  const medians = {};
  for (const tab of TABS) {
    const sorted = [...samples[tab]].sort((a, b) => a - b);
    medians[tab] = sorted[2];
    console.log(
      `perf tab ${tab}: sampel=${samples[tab].map((x) => Math.round(x)).join('/')}ms ` +
      `median=${Math.round(medians[tab])}ms ambang=${Math.round(tabBudget.budget)}ms (acuan ${TAB_BUDGET_MS}ms)`
    );
    expect(medians[tab], `pindah tab ${tab} median ${Math.round(medians[tab])}ms`).toBeLessThan(tabBudget.budget);
  }

  // Scroll FPS di Histori (daftar terpanjang). Throttle CPU
  // dilepas untuk scroll: di headless, raster perangkat lunak +
  // throttle 4x menghukum FPS jauh di bawah browser/HP nyata
  // (acuan >50 FPS); yang digerbang di sini kemacetan main
  // thread saat scroll, bukan kecepatan raster runner.
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await switchAndMeasure('histori');
  // Median 3 jendela 1,5 detik: satu jendela FPS headless
  // terlalu berisik (terukur 13-31 FPS run-ke-run di VM sama).
  const fpsSamples = [];
  for (let w = 0; w < 4; w += 1) { // jendela 1 = pemanasan raster
    await page.evaluate(() => window.scrollTo(0, 0));
    fpsSamples.push(await page.evaluate(async () => {
      const durationMs = 1500;
      let frames = 0;
      const t0 = performance.now();
      await new Promise((resolve) => {
        function frame(now) {
          frames += 1;
          window.scrollBy(0, 60);
          if (now - t0 < durationMs) requestAnimationFrame(frame);
          else resolve();
        }
        requestAnimationFrame(frame);
      });
      return frames / ((performance.now() - t0) / 1000);
    }));
  }
  const fps = [...fpsSamples.slice(1)].sort((a, b) => a - b)[1];
  console.log(`perf scroll histori: sampel=${fpsSamples.map((x) => x.toFixed(1)).join('/')} median=${fps.toFixed(1)} FPS ambang=${SCROLL_MIN_FPS} FPS`);
  expect(fps, `scroll FPS ${fps.toFixed(1)}`).toBeGreaterThanOrEqual(SCROLL_MIN_FPS);
});

// Gerbang performa pindah tema (laporan Liandi 16 Des 2026):
// setTheme dulu menggambar ulang kelima grafik semua view +
// wrapper hooks menggambar budget/networth sekali lagi — sinkron
// median 298-478 ms HP390 throttle 4x seed 5.000. Tahap 1
// (grafik view aktif saja): 123-201 ms lokal, 53-74 ms CI.
// P1 audit Claude: kerja grafik di rAF + recolor
// update tanpa animasi tanpa agregasi ulang. Ukuran gerbang =
// klik sampai kerja tema SELESAI (__mkThemeChartWork), bukan
// hanya bagian sinkron — rAF tidak boleh jadi tempat sembunyi.
// Ambang ditajamkan 350 -> 150 ms median-5 (temuan penantang:
// 350 terlalu tumpul, regresi lama lolos di CI).
const THEME_BUDGET_MS = 150;
// Restrukturisasi tema 16 Des 2026: gerbang lama hanya mengukur
// sinkron+kerja grafik dan melewatkan akar lemot HP fisik — badai
// transisi warna (34-110 transisi serentak, paint 212-1.059 ms
// lokal throttle 4x). Sekarang paint (klik -> dua frame) dan
// jumlah transisi berjalan ikut digerbang: ganti tema atomik
// harus nol transisi, paint median < 300 ms.
const THEME_PAINT_BUDGET_MS = 300;
const THEMES = [['forest', ''], ['pink', 'theme-pink'], ['blue', 'theme-blue'], ['pixel', 'theme-pixel'], ['ramp', 'theme-ramp']];

test('gerbang performa: pindah tema 5 tema seed 5.000 transaksi', async ({ page }) => {
  // v3.28: 180 dtk — runner lambat (skala baseline s.d. 3x) butuh waktu
  // dinding lebih panjang untuk 25 pindah tema + cek grafik.
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#view-dashboard')).toBeVisible();
  await expect(page.locator('#appLoader')).toBeHidden();

  const seeded = await page.evaluate(() => {
    const base = (window.DB.transactions || [])[0] || {};
    const wallets = (window.DB.wallets || []).map((w) => w.id).filter(Boolean);
    const cats = ['Makanan', 'Transport', 'Belanja', 'Tagihan', 'Hiburan', 'Kesehatan'];
    const now = new Date();
    const rows = [];
    for (let i = 0; i < 5000; i += 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - (i % 12), (i % 28) + 1);
      rows.push({
        ...base, id: 'perf-tx-' + i, tanggal: d.toISOString().slice(0, 10),
        tipe: i % 7 === 0 ? 'Pemasukan' : 'Pengeluaran', kategori: cats[i % cats.length],
        nominal: 10000 + (i % 500) * 1000, keterangan: 'Seed performa ' + i,
        walletId: wallets.length ? wallets[i % wallets.length] : base.walletId, version: 1
      });
    }
    window.DB.transactions = rows;
    if (window.mkLazyRender) window.mkLazyRender.markAllDirty();
    return rows.length;
  });
  expect(seeded).toBe(5000);

  // Bangun DOM panel seperti pemakaian nyata, berakhir di dashboard.
  for (const tab of ['histori', 'budgeting', 'dashboard']) {
    await page.evaluate((id) => window.switchView(id), tab);
    await page.waitForTimeout(400);
  }

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const baseline = await measureBaseline(page);
  const themeBudget = relativeBudget(THEME_BUDGET_MS, baseline.median);
  const paintBudget = relativeBudget(THEME_PAINT_BUDGET_MS, baseline.median);
  console.log(
    `perf baseline runner (tema): sampel=${baseline.samples.map((x) => Math.round(x)).join('/')}ms ` +
    `median=${Math.round(baseline.median)}ms skala=${themeBudget.scale.toFixed(2)}x`
  );

  const samples = Object.fromEntries(THEMES.map(([n]) => [n, []]));
  const paintSamples = Object.fromEntries(THEMES.map(([n]) => [n, []]));
  for (let round = 0; round < 5; round += 1) {
    for (const [name, cls] of THEMES) {
      const m = await page.evaluate(async (theme) => {
        const t0 = performance.now();
        window.setTheme(theme);
        // Paint diukur paralel supaya total (klik -> kerja grafik
        // selesai, definisi gerbang lama) tidak berubah makna.
        const paintPromise = new Promise((res) => requestAnimationFrame(
          () => requestAnimationFrame(() => res(performance.now() - t0))));
        if (window.__mkThemeChartWork) await window.__mkThemeChartWork;
        const total = performance.now() - t0;
        const paint = await paintPromise;
        const transitions = document.getAnimations()
          .filter((a) => a.playState === 'running' && a.constructor.name === 'CSSTransition').length;
        return { total, paint, transitions };
      }, cls);
      samples[name].push(m.total);
      paintSamples[name].push(m.paint);
      expect(m.transitions, `transisi berjalan sesudah pindah tema ${name}`).toBe(0);
      await page.waitForTimeout(80);
    }
  }
  for (const [name] of THEMES) {
    const median = [...samples[name]].sort((a, b) => a - b)[2];
    const paintMedian = [...paintSamples[name]].sort((a, b) => a - b)[2];
    console.log(`perf tema ${name}: sampel=${samples[name].map((x) => Math.round(x)).join('/')}ms median=${Math.round(median)}ms ambang=${Math.round(themeBudget.budget)}ms (acuan ${THEME_BUDGET_MS}ms) paint=${paintSamples[name].map((x) => Math.round(x)).join('/')}ms paintMedian=${Math.round(paintMedian)}ms ambangPaint=${Math.round(paintBudget.budget)}ms (acuan ${THEME_PAINT_BUDGET_MS}ms)`);
    expect(median, `pindah tema ${name} median ${Math.round(median)}ms`).toBeLessThan(themeBudget.budget);
    expect(paintMedian, `paint pindah tema ${name} median ${Math.round(paintMedian)}ms`).toBeLessThan(paintBudget.budget);
  }

  // Grafik view tersembunyi tidak basi: sesudah ganti tema dari
  // dashboard, membuka budgeting menggambar grafiknya (panel kotor).
  await page.evaluate(async () => { window.setTheme('theme-pixel'); await window.__mkThemeChartWork; });
  await page.evaluate(() => window.switchView('budgeting'));
  await expect(page.locator('#view-budgeting')).toBeVisible();
  await page.locator('#budgetCategoryChart').scrollIntoViewIfNeeded();
  await expect(page.locator('#budgetCategoryChart')).toBeVisible();
  await page.screenshot({ path: 'test-results/tema-pixel-budgeting-grafik.png' });

  // Asersi config/gaya Chart (bukan hanya canvas terlihat):
  // Pixel = tooltip Game Boy + font Press Start 2P + dataset
  // palet pixel; lalu ganti ke Ramp DI view budgeting yang sama
  // harus mewarnai ulang instance yang SAMA (id Chart tetap,
  // recolor tanpa animasi) dengan tooltip Ramp, dan ke Forest
  // tidak boleh menyisakan warna/font Pixel.
  const chartState = () => page.evaluate(() => {
    const chart = window.Chart && window.Chart.getChart('budgetCategoryChart');
    if (!chart) return null;
    const tip = chart.options.plugins.tooltip;
    return {
      id: chart.id,
      tooltipBg: tip.backgroundColor,
      tooltipFont: tip.titleFont && tip.titleFont.family,
      datasetColors: chart.data.datasets[0].backgroundColor,
      legendFont: chart.options.plugins.legend.labels.font.family
    };
  });
  const pixelState = await chartState();
  expect(pixelState, 'chart donat budgeting ada').not.toBeNull();
  expect(pixelState.tooltipBg).toBe('#0f380f');
  expect(pixelState.tooltipFont).toContain('Press Start 2P');
  expect(pixelState.datasetColors[0]).toBe('#0f380f');

  await page.evaluate(async () => { window.setTheme('theme-ramp'); await window.__mkThemeChartWork; });
  const rampState = await chartState();
  expect(rampState.id, 'recolor memakai instance Chart yang sama').toBe(pixelState.id);
  expect(rampState.tooltipFont).toContain('Inter');
  expect(rampState.datasetColors[0]).toBe('#e4f222');
  await page.locator('#budgetCategoryChart').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/tema-ramp-budgeting-grafik.png' });

  await page.evaluate(async () => { window.setTheme(''); await window.__mkThemeChartWork; });
  const forestState = await chartState();
  expect(forestState.id).toBe(pixelState.id);
  expect(forestState.tooltipFont).toContain('Inter');
  expect(forestState.datasetColors).not.toContain('#0f380f');
  expect(forestState.datasetColors).not.toContain('#e4f222');
});
