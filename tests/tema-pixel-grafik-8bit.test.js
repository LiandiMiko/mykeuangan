/* tests/tema-pixel-grafik-8bit.test.js — Tema Pixel: SEMUA grafik jadi 8-bit (v3.20.32).
   Perintah Liandi 30 Nov ~13:57 WIB ("grafiknya ubah ke 8bit harus
   totalitas", "semua lah harus sesuai"). Satu helper terpusat
   pixelizeChartConfig() di web/ui-feat-charts.js — kelima grafik
   Chart.js (donat kategori, bar arus kas, line net worth, sparkline
   tren dashboard, line portfolio di ui-assets.js) + bar alokasi DOM
   (ui-feat-analytics.js) memakainya. Hanya bila .theme-pixel aktif;
   tema lain TIDAK BERUBAH (tes isolasi).
   Aturan 8-bit: tension 0 + stepped, tanpa gradien, isi solid palet
   Game Boy, titik kotak, bar borderRadius 0 + border tinta, grid
   putus-putus, tooltip kotak keras cornerRadius 0, font pixel
   self-hosted (VT323 tick/legenda/isi tooltip, Press Start 2P judul
   tooltip). Kontras teks grafik terburuk 6,02:1 (tooltip #9bbc0f di
   atas #0f380f) — tetap ≥ 4,5:1 WCAG AA di kedua mode Pixel.
   Semua fixture di dalam repo (baca source + vm); tes lolos di
   TZ=Asia/Jakarta dan TZ=UTC (tidak ada logika tanggal host). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const chartsJs = fs.readFileSync('web/ui-feat-charts.js', 'utf8');
const assetsJs = fs.readFileSync('web/ui-assets.js', 'utf8');
const analyticsJs = fs.readFileSync('web/ui-feat-analytics.js', 'utf8');
const aiJs = fs.readFileSync('web/ui-feat-ai.js', 'utf8');
const stylesHtml = fs.readFileSync('src/styles.html', 'utf8');
const indexHtml = fs.readFileSync('src/Index.html', 'utf8');
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));

/* WCAG: luminans relatif + rasio kontras (rumus yang sama dengan
   tests/tema-pixel.test.js). */
function luminance(hex) {
  const c = hex.replace('#', '');
  const rgb = [0, 2, 4].map((i) => {
    const v = parseInt(c.substr(i, 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(fg, bg) {
  const [hi, lo] = luminance(fg) > luminance(bg)
    ? [luminance(fg), luminance(bg)] : [luminance(bg), luminance(fg)];
  return (hi + 0.05) / (lo + 0.05);
}
const approx = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.05,
  `kontras ${actual.toFixed(2)} diharapkan ~${expected}`);

/* Mock documentElement dengan classList berbasis Set — dipakai semua
   sandbox vm di file ini. */
function makeDoc({ pixel = false, dark = false } = {}) {
  const classSet = new Set();
  if (pixel) classSet.add('theme-pixel');
  if (dark) classSet.add('dark');
  return {
    documentElement: {
      classList: {
        add: (...c) => c.forEach((x) => classSet.add(x)),
        remove: (...c) => c.forEach((x) => classSet.delete(x)),
        toggle: (c, f) => (f ? classSet.add(c) : classSet.delete(c)),
        contains: (c) => classSet.has(c)
      }
    },
    getElementById: () => null,
    addEventListener: () => {},
    _classSet: classSet
  };
}

function loadChartsSandbox({ pixel = true, dark = false } = {}) {
  const sandbox = { document: makeDoc({ pixel, dark }), console };
  sandbox.window = sandbox;
  vm.runInNewContext(chartsJs, sandbox);
  return sandbox;
}

/* Nilai yang dibuat di dalam sandbox vm memakai prototipe realm vm —
   assert.deepEqual (strict) menolaknya walau isinya sama. Lewatkan
   nilai silang-realm lewat JSON supaya yang dibandingkan adalah isi. */
function plain(x) { return JSON.parse(JSON.stringify(x)); }

/* Config "normal" (tema lain) per jenis — bentuknya sama persis dengan
   yang dibangun render function di ui-feat-charts.js / ui-assets.js. */
function normalDonutCfg() {
  return {
    type: 'doughnut',
    data: { labels: ['Makan', 'Transport'], datasets: [{ data: [100, 50], backgroundColor: ['#4f46e5', '#10b981'], borderWidth: 2, borderColor: '#ffffff' }] },
    options: { responsive: true, cutout: '62%', plugins: { legend: { position: 'right', labels: { color: '#475569', boxWidth: 10, font: { family: 'Inter', size: 11 } } }, tooltip: { callbacks: {} } } }
  };
}
function normalBarCfg() {
  return {
    type: 'bar',
    data: { labels: ['Jun 26', 'Jul 26'], datasets: [
      { label: 'Pemasukan', data: [10, 20], backgroundColor: '#10b981', borderRadius: 6 },
      { label: 'Pengeluaran', data: [5, 8], backgroundColor: '#f43f5e', borderRadius: 6 },
      { label: 'Budget', data: [12, 12], backgroundColor: '#4f46e566', borderColor: '#4f46e5', borderWidth: 1.5, borderRadius: 6 }
    ] },
    options: { responsive: true, plugins: { legend: { position: 'bottom', labels: { color: '#475569', boxWidth: 10, font: { family: 'Inter', size: 11 } } }, tooltip: { callbacks: {} } },
      scales: { x: { grid: { display: false }, ticks: { color: '#475569', font: { family: 'Inter', size: 10 } } }, y: { grid: { color: 'rgba(148,163,184,0.2)' }, ticks: { color: '#475569', font: { family: 'Inter', size: 10 } } } } }
  };
}
function normalNetWorthCfg() {
  return {
    type: 'line',
    data: { labels: ['2026-01', '2026-02'], datasets: [{ label: 'Kekayaan Bersih (Net Worth)', data: [100, 120], borderColor: '#10b981', backgroundColor: 'rgba(16, 185, 129, 0.12)', borderWidth: 2.5, tension: 0.35, fill: true, pointRadius: 4, pointHoverRadius: 6, pointBackgroundColor: '#10b981', pointBorderColor: '#ffffff' }] },
    options: { responsive: true, plugins: { legend: { display: false }, tooltip: { backgroundColor: '#ffffff', titleColor: '#0f172a', bodyColor: '#334155', borderColor: '#e2e8f0', borderWidth: 1, padding: 10, boxPadding: 4, callbacks: {} } },
      scales: { x: { grid: { display: false }, ticks: { color: '#475569', font: { size: 11, weight: '600' } } }, y: { grid: { color: 'rgba(148,163,184,0.24)' }, ticks: { color: '#475569', font: { size: 10 } } } } }
  };
}
function normalPortfolioCfg() {
  return {
    type: 'line',
    data: { labels: ['1 Nov', '2 Nov'], datasets: [
      { label: 'Total', data: [100, 110], borderColor: '#7c3aed', backgroundColor: '#7c3aed20', borderWidth: 3, fill: true, tension: 0.3, pointRadius: 3, pointHoverRadius: 6 },
      { label: 'Crypto', data: [10, 12], borderColor: '#f59e0b', backgroundColor: 'transparent', borderWidth: 2, borderDash: [5, 5], tension: 0.3, pointRadius: 2 },
      { label: 'Cash', data: [90, 98], borderColor: '#10b981', backgroundColor: 'transparent', borderWidth: 2, borderDash: [5, 5], tension: 0.3, pointRadius: 2 }
    ] },
    options: { responsive: true, interaction: { mode: 'index', intersect: false },
      plugins: { legend: { position: 'bottom', labels: { color: '#475569', font: { family: 'Inter', size: 11, weight: '600' }, padding: 15, usePointStyle: true, pointStyle: 'circle' } },
        tooltip: { backgroundColor: '#0f172a', titleColor: '#fff', bodyColor: '#cbd5e1', padding: 12, cornerRadius: 8, callbacks: {} } },
      scales: { x: { grid: { color: 'rgba(148,163,184,0.2)', drawBorder: false }, ticks: { color: '#475569', font: { family: 'Inter', size: 10 }, maxRotation: 0 } },
        y: { grid: { color: 'rgba(148,163,184,0.2)', drawBorder: false }, ticks: { color: '#475569', font: { family: 'Inter', size: 10 } } } } }
  };
}
function normalSparkCfg() {
  return {
    type: 'line',
    data: { labels: ['Jun 26', 'Jul 26'], datasets: [
      { label: 'Pemasukan', data: [10, 20], borderColor: '#10b981', backgroundColor: 'rgba(16, 185, 129, 0.08)', borderWidth: 2, tension: 0.35, fill: false, pointRadius: 0, pointHoverRadius: 4 },
      { label: 'Pengeluaran', data: [5, 8], borderColor: '#f43f5e', backgroundColor: 'rgba(244, 63, 94, 0.08)', borderWidth: 2, tension: 0.35, fill: false, pointRadius: 0, pointHoverRadius: 4 }
    ] },
    options: { responsive: true, plugins: { legend: { display: false }, tooltip: { callbacks: {} } },
      scales: { x: { display: false, grid: { display: false } }, y: { display: false, grid: { display: false } } },
      interaction: { intersect: false, mode: 'index' } }
  };
}
const NORMAL_CFGS = {
  doughnut: normalDonutCfg,
  bar: normalBarCfg,
  'line-networth': normalNetWorthCfg,
  'line-portfolio': normalPortfolioCfg,
  'line-sparkline': normalSparkCfg
};

/* Semua string di config hasil pixelize — dipakai tes larangan
   (gradien / font non-pixel) dan tes "tanpa tension/rounded". */
function collectStrings(node, out = []) {
  if (typeof node === 'string') out.push(node);
  else if (Array.isArray(node)) node.forEach((v) => collectStrings(v, out));
  else if (node && typeof node === 'object') Object.values(node).forEach((v) => collectStrings(v, out));
  return out;
}
function collectNumbers(node, key, out = []) {
  if (Array.isArray(node)) node.forEach((v) => collectNumbers(v, key, out));
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === key && typeof v === 'number') out.push(v);
      collectNumbers(v, key, out);
    }
  }
  return out;
}

test('pixel-8bit (0): versi 3.20.57 ter-pin (satu sumber package.json)', () => {
  assert.equal(pkg.version, '3.20.57');
});

test('pixel-8bit (1): helper diekspor + isPixelTheme hanya true bila class theme-pixel ada', () => {
  const px = loadChartsSandbox({ pixel: true, dark: false });
  assert.equal(typeof px.isPixelTheme, 'function');
  assert.equal(typeof px.pixelChartColors, 'function');
  assert.equal(typeof px.pixelizeChartConfig, 'function');
  assert.equal(px.isPixelTheme(), true);
  const noPx = loadChartsSandbox({ pixel: false });
  assert.equal(noPx.isPixelTheme(), false);
  // Pindah tema = class dihapus → helper mati (pola yang sama dengan
  // setTheme() yang me-remove theme-pixel di ui-shell.js).
  px.document._classSet.delete('theme-pixel');
  assert.equal(px.isPixelTheme(), false);
  // Mode gelap terdeteksi terpisah dari tema Pixel.
  const pxDark = loadChartsSandbox({ pixel: true, dark: true });
  assert.equal(pxDark.pixelChartColors().isDark, true);
  assert.equal(px.pixelChartColors().isDark, false);
});

test('pixel-8bit (2): palet Game Boy ter-pin, terang + gelap', () => {
  const light = loadChartsSandbox({ pixel: true, dark: false }).pixelChartColors();
  assert.deepEqual(plain(light), {
    isDark: false, ink: '#0f380f', paper: '#f6f8ea',
    brand: '#306230', mid: '#8bac0f', deep: '#0f380f', darkest: '#0f380f',
    grid: 'rgba(15, 56, 15, 0.28)',
    tooltipBg: '#0f380f', tooltipText: '#9bbc0f',
    fillSoft: '#8bac0f33',
    palette: ['#0f380f', '#306230', '#8bac0f', '#9bbc0f']
  });
  const dark = loadChartsSandbox({ pixel: true, dark: true }).pixelChartColors();
  assert.deepEqual(plain(dark), {
    isDark: true, ink: '#9bbc0f', paper: '#121a10',
    brand: '#9bbc0f', mid: '#8bac0f', deep: '#4a7c0f', darkest: '#306230',
    grid: 'rgba(155, 188, 15, 0.28)',
    tooltipBg: '#0f380f', tooltipText: '#9bbc0f',
    fillSoft: '#9bbc0f2e',
    palette: ['#9bbc0f', '#8bac0f', '#4a7c0f', '#306230']
  });
  // Palet = 4 tingkat hijau Game Boy, tanpa merah/amber/indigo semantik.
  for (const c of [light, dark]) {
    assert.equal(c.palette.length, 4);
    for (const hex of c.palette) assert.match(hex, /^#[0-9a-f]{6}$/);
  }
  assert.doesNotMatch(JSON.stringify([light.palette, dark.palette]), /f43f5e|f59e0b|4f46e5|6366f1/i);
});

test('pixel-8bit (3): tema lain TIDAK BERUBAH — pixelize false + config utuh', () => {
  const sb = loadChartsSandbox({ pixel: false });
  for (const [kind, make] of Object.entries(NORMAL_CFGS)) {
    const cfg = make();
    const before = JSON.stringify(cfg);
    assert.equal(sb.pixelizeChartConfig(cfg, kind), false, `${kind}: harus false tanpa theme-pixel`);
    assert.equal(JSON.stringify(cfg), before, `${kind}: config tema lain harus utuh`);
  }
  // Config rusak / kind tak dikenal: false, tanpa throw.
  assert.equal(sb.pixelizeChartConfig(null, 'bar'), false);
  assert.equal(loadChartsSandbox({ pixel: true }).pixelizeChartConfig(normalBarCfg(), 'kind-tak-dikenal'), true,
    'kind tak dikenal tetap menerapkan aturan umum (legenda/tooltip/skala)');
});

test('pixel-8bit (4): donat — isi palet Game Boy, border kertas, tanpa rounded', () => {
  const sb = loadChartsSandbox({ pixel: true, dark: false });
  const cfg = normalDonutCfg();
  assert.equal(sb.pixelizeChartConfig(cfg, 'doughnut'), true);
  const ds = cfg.data.datasets[0];
  assert.deepEqual(ds.backgroundColor, ['#0f380f', '#306230']);
  assert.equal(ds.borderColor, '#f6f8ea');
  assert.equal(ds.borderWidth, 3);
  assert.equal(ds.borderRadius, 0);
  assert.equal(cfg.options.plugins.legend.labels.font.family, "'VT323', monospace");
  assert.equal(cfg.options.plugins.tooltip.cornerRadius, 0);
  // Gelap: border = kertas gelap, palet = varian gelap.
  const sbDark = loadChartsSandbox({ pixel: true, dark: true });
  const cfgDark = normalDonutCfg();
  sbDark.pixelizeChartConfig(cfgDark, 'doughnut');
  assert.deepEqual(cfgDark.data.datasets[0].backgroundColor, ['#9bbc0f', '#8bac0f']);
  assert.equal(cfgDark.data.datasets[0].borderColor, '#121a10');
});

test('pixel-8bit (5): bar arus kas — borderRadius 0, border tinta, warna Game Boy', () => {
  const sb = loadChartsSandbox({ pixel: true, dark: false });
  const cfg = normalBarCfg();
  sb.pixelizeChartConfig(cfg, 'bar');
  assert.deepEqual(cfg.data.datasets.map((d) => d.backgroundColor), ['#306230', '#0f380f', '#8bac0f']);
  for (const ds of cfg.data.datasets) {
    assert.equal(ds.borderRadius, 0, 'bar Pixel tidak boleh membulat');
    assert.equal(ds.borderWidth, 2);
    assert.equal(ds.borderColor, '#0f380f');
    assert.equal(ds.borderSkipped, false);
  }
  assert.equal(cfg.options.scales.y.grid.borderDash.join(','), '2,2');
  assert.equal(cfg.options.scales.y.ticks.font.family, "'VT323', monospace");
  const sbDark = loadChartsSandbox({ pixel: true, dark: true });
  const cfgDark = normalBarCfg();
  sbDark.pixelizeChartConfig(cfgDark, 'bar');
  assert.deepEqual(cfgDark.data.datasets.map((d) => d.backgroundColor), ['#9bbc0f', '#306230', '#8bac0f']);
  assert.equal(cfgDark.data.datasets[0].borderColor, '#9bbc0f');
});

test('pixel-8bit (6): net worth — stepped, isi solid (bukan gradien), titik kotak', () => {
  const sb = loadChartsSandbox({ pixel: true, dark: false });
  const cfg = normalNetWorthCfg();
  sb.pixelizeChartConfig(cfg, 'line-networth');
  const ds = cfg.data.datasets[0];
  assert.equal(ds.tension, 0);
  assert.equal(ds.stepped, true);
  assert.equal(ds.fill, true);
  assert.equal(ds.backgroundColor, '#8bac0f33', 'isi solid Game Boy (hex+alpha), bukan gradien');
  assert.equal(ds.borderColor, '#306230');
  assert.equal(ds.pointStyle, 'rect');
  assert.equal(ds.pointRadius, 4);
  assert.equal(ds.pointBackgroundColor, '#306230');
  assert.equal(ds.pointBorderColor, '#f6f8ea');
  assert.equal(ds.borderJoinStyle, 'miter');
  assert.equal(cfg.options.plugins.tooltip.cornerRadius, 0);
  assert.equal(cfg.options.plugins.tooltip.backgroundColor, '#0f380f');
  // Legenda display:false tetap false (bukan dipaksa tampil).
  assert.equal(cfg.options.plugins.legend.display, false);
});

test('pixel-8bit (7): portfolio — legenda kotak VT323, Total isi solid, Crypto/Cash putus-putus', () => {
  const sb = loadChartsSandbox({ pixel: true, dark: true });
  const cfg = normalPortfolioCfg();
  sb.pixelizeChartConfig(cfg, 'line-portfolio');
  const [total, crypto, cash] = cfg.data.datasets;
  for (const ds of cfg.data.datasets) {
    assert.equal(ds.tension, 0);
    assert.equal(ds.stepped, true);
    assert.equal(ds.pointStyle, 'rect');
  }
  assert.equal(total.borderColor, '#9bbc0f');
  assert.equal(total.backgroundColor, '#9bbc0f2e');
  assert.equal(total.fill, true);
  assert.equal(crypto.borderColor, '#8bac0f');
  assert.deepEqual(plain(crypto.borderDash), [4, 4]);
  assert.equal(crypto.backgroundColor, 'transparent');
  assert.equal(cash.borderColor, '#4a7c0f');
  assert.deepEqual(plain(cash.borderDash), [4, 4]);
  const labels = cfg.options.plugins.legend.labels;
  assert.equal(labels.pointStyle, 'rect', 'legenda lingkaran → kotak');
  assert.equal(labels.font.family, "'VT323', monospace");
  assert.equal(cfg.options.plugins.tooltip.cornerRadius, 0, 'cornerRadius 8 → 0');
});

test('pixel-8bit (8): sparkline — stepped, titik tetap 0, tooltip pixel, sumbu tetap sembunyi', () => {
  const sb = loadChartsSandbox({ pixel: true, dark: false });
  const cfg = normalSparkCfg();
  sb.pixelizeChartConfig(cfg, 'line-sparkline');
  const [inc, exp] = cfg.data.datasets;
  assert.equal(inc.tension, 0);
  assert.equal(exp.tension, 0);
  assert.equal(inc.stepped, true);
  assert.equal(exp.stepped, true);
  assert.equal(inc.pointRadius, 0, 'sparkline tetap tanpa titik (bukan 4)');
  assert.equal(inc.pointHoverRadius, 5);
  assert.equal(inc.borderColor, '#306230');
  assert.equal(exp.borderColor, '#0f380f');
  assert.deepEqual(plain(exp.borderDash), [4, 4]);
  assert.equal(cfg.options.plugins.legend.display, false);
  assert.equal(cfg.options.scales.x.display, false);
  assert.equal(cfg.options.scales.y.display, false);
  assert.equal(cfg.options.plugins.tooltip.backgroundColor, '#0f380f');
  assert.equal(cfg.options.plugins.tooltip.cornerRadius, 0);
});

test('pixel-8bit (9): larangan global di SEMUA grafik Pixel — tanpa gradien/bezier/rounded/font Inter', () => {
  for (const dark of [false, true]) {
    const sb = loadChartsSandbox({ pixel: true, dark });
    for (const [kind, make] of Object.entries(NORMAL_CFGS)) {
      const cfg = make();
      sb.pixelizeChartConfig(cfg, kind);
      const strings = collectStrings(cfg);
      assert.ok(!strings.some((s) => /gradient/i.test(s)), `${kind} gelap=${dark}: ada gradien`);
      assert.ok(!strings.some((s) => /Inter/.test(s)), `${kind} gelap=${dark}: font Inter tersisa`);
      assert.ok(strings.some((s) => s.includes('VT323')), `${kind}: font VT323 harus dipakai`);
      assert.ok(strings.some((s) => s.includes('Press Start 2P')), `${kind}: font Press Start 2P harus dipakai (judul tooltip)`);
      assert.deepEqual(collectNumbers(cfg, 'tension').filter((v) => v > 0), [], `${kind}: tension > 0`);
      assert.deepEqual(collectNumbers(cfg, 'borderRadius').filter((v) => v > 0), [], `${kind}: borderRadius > 0`);
      assert.deepEqual(collectNumbers(cfg, 'cornerRadius').filter((v) => v > 0), [], `${kind}: cornerRadius > 0`);
    }
  }
});

test('pixel-8bit (10): kontras teks grafik ≥ 4,5:1 di kedua mode — terburuk 6,02:1', () => {
  // Angka-angka ini juga tercantum di laporan; tes mengunci nilainya
  // (toleransi 0,05) supaya laporan dan kode tidak hanyut.
  approx(contrast('#0f380f', '#f6f8ea'), 12.26); // tick/legenda terang
  approx(contrast('#9bbc0f', '#121a10'), 8.12); // tick/legenda gelap
  approx(contrast('#9bbc0f', '#0f380f'), 6.02); // tooltip (terburuk)
  approx(contrast('#f6f8ea', '#0f380f'), 12.26); // kertas di atas tinta
  for (const [fg, bg, label] of [
    ['#0f380f', '#f6f8ea', 'tick terang'],
    ['#9bbc0f', '#121a10', 'tick gelap'],
    ['#9bbc0f', '#0f380f', 'tooltip (terburuk)'],
    ['#f6f8ea', '#0f380f', 'kertas di atas tinta'],
    ['#0f380f', '#e7edcf', 'ink di atas kanvas terang'],
    ['#9bbc0f', '#0b100a', 'ink gelap di atas kanvas gelap']
  ]) {
    assert.ok(contrast(fg, bg) >= 4.5, `${label}: ${contrast(fg, bg).toFixed(2)}:1 < 4,5:1`);
  }
  // Tooltip yang dipakai helper: latar + teksnya persis pasangan di atas.
  const sb = loadChartsSandbox({ pixel: true, dark: false });
  const cfg = normalBarCfg();
  sb.pixelizeChartConfig(cfg, 'bar');
  const tip = cfg.options.plugins.tooltip;
  assert.equal(tip.backgroundColor, '#0f380f');
  assert.equal(tip.titleColor, '#9bbc0f');
  assert.equal(tip.bodyColor, '#9bbc0f');
  assert.ok(contrast(tip.bodyColor, tip.backgroundColor) >= 4.5, 'tooltip hasil pixelize harus ≥ 4,5:1');
});

test('pixel-8bit (11): wiring — kelima situs new Chart lewat dispatch, tanpa library/font baru', () => {
  // ui-feat-charts.js: 4 situs new Chart + 4 pemanggilan dispatch
  // (definisi fungsi tidak dihitung — polanya applyThemeToChartConfig(cfg, '...')).
  // Sejak revisi PR #66 (grafik per tema), pixelizeChartConfig hanya
  // dipanggil dari dalam dispatch — bukan langsung dari render.
  assert.equal((chartsJs.match(/applyThemeToChartConfig\(\w+Cfg, '/g) || []).length, 4, 'ui-feat-charts.js harus memanggil dispatch 4x (donat/bar/networth/sparkline)');
  assert.equal((chartsJs.match(/new Chart\(/g) || []).length, 4);
  for (const kind of ['doughnut', 'bar', 'line-networth', 'line-sparkline']) {
    assert.match(chartsJs, new RegExp(`applyThemeToChartConfig\\(\\w+Cfg, '${kind}'\\)`), `pemanggilan ${kind} tidak ditemukan`);
  }
  assert.match(chartsJs, /Object\.assign\(root, \{[^}]*pixelizeChartConfig[^}]*\}\)/);
  assert.match(chartsJs, /Object\.assign\(root, \{[^}]*applyThemeToChartConfig[^}]*\}\)/);
  assert.match(chartsJs, /if \(isPixelTheme\(\)\) return pixelizeChartConfig\(config, kind\);/);
  // ui-assets.js: portfolio lewat dispatch sebelum new Chart.
  assert.match(assetsJs, /applyThemeToChartConfig\(portfolioCfg, 'line-portfolio'\)/);
  assert.equal((assetsJs.match(/new Chart\(/g) || []).length, 1);
  assert.match(assetsJs, /typeof root\.applyThemeToChartConfig === 'function'/);
  // Tidak ada pemuat grafik baru: Chart.js tetap lazy-load via
  // ensureChart() — tidak ada <script> chart di Index, tidak ada
  // import/require chart di file yang diubah.
  assert.doesNotMatch(indexHtml, /chart\.umd|chart\.js/i);
  assert.doesNotMatch(chartsJs, /import\(|require\(.*chart/i);
  assert.doesNotMatch(assetsJs, /import\(|require\(.*chart/i);
  // Helper tidak hardcode string Indonesia baru (hanya warna + font).
  const helper = chartsJs.match(/TEMA PIXEL 8-BIT[\s\S]*?function renderCategoryDonutChart/)[0];
  assert.doesNotMatch(helper, /Pemasukan|Pengeluaran|Kekayaan|Tren/);
  assert.doesNotMatch(helper, /\bt\(['"]/);
});

/* Sandbox renderAssetAllocation — pola vm yang sama dengan
   tests/tema-pixel.test.js (makeThemeSandbox), ditambah stub
   FinanceAnalysis + renderHtml penangkap. */
function loadAnalyticsSandbox({ pixel = true, dark = false } = {}) {
  let captured = '';
  const panel = {};
  const doc = makeDoc({ pixel, dark });
  doc.getElementById = (id) => (id === 'assetAllocationPanel' ? panel : null);
  const sandbox = {
    document: doc,
    isDataReady: true,
    DB: { wallets: [], assets: [], transactions: [], transfers: [], currentPeriod: '2026-11', payrollDay: 1 },
    FinanceAnalysis: {
      computeAssetAllocation: () => ({
        total: 1000000,
        diversificationScore: 3,
        segments: [
          { key: 'cash', label: 'Kas & Likuid', amount: 500000, sharePct: 50, color: '#10b981' },
          { key: 'emas', label: 'Emas', amount: 200000, sharePct: 20, color: '#f59e0b' },
          { key: 'crypto', label: 'Crypto', amount: 200000, sharePct: 20, color: '#6366f1' },
          { key: 'usd', label: 'Valas USD', amount: 100000, sharePct: 10, color: '#0ea5e9' },
          { key: 'other', label: 'Saham & Lainnya', amount: 0, sharePct: 0, color: '#ec4899' }
        ]
      })
    },
    walletBalances: () => null,
    renderHtml: (_el, html) => { captured = html; },
    escapeHtmlJS: (s) => String(s),
    escapeAttrJS: (s) => String(s),
    formatRupiah: (n) => 'Rp' + Number(n).toLocaleString('id-ID'),
    t: (k) => k,
    mkActionAttrs: () => '',
    console
  };
  sandbox.window = sandbox;
  // Helper Pixel dari ui-feat-charts.js harus tersedia di root yang
  // sama — seperti di browser (semua modul berbagi window).
  vm.runInNewContext(chartsJs, sandbox);
  vm.runInNewContext(analyticsJs, sandbox);
  return { sandbox, getHtml: () => captured };
}

test('pixel-8bit (12): bar alokasi DOM — Game Boy bila Pixel, semantik bila tema lain', () => {
  const px = loadAnalyticsSandbox({ pixel: true, dark: false });
  px.sandbox.renderAssetAllocation();
  const htmlPx = px.getHtml();
  assert.match(htmlPx, /background-color:#0f380f;/, 'Kas harus #0f380f (bukan #10b981)');
  assert.match(htmlPx, /background-color:#306230;/, 'Emas harus #306230 (bukan #f59e0b)');
  assert.match(htmlPx, /background-color:#8bac0f;/, 'Crypto harus #8bac0f (bukan #6366f1)');
  assert.match(htmlPx, /background-color:#9bbc0f;/, 'Valas harus #9bbc0f (bukan #0ea5e9)');
  assert.doesNotMatch(htmlPx, /#10b981|#f59e0b|#6366f1|#0ea5e9|#ec4899/, 'tidak ada warna semantik tersisa di mode Pixel');
  // Bar dan legenda segmen yang sama warnanya sama: #0f380f muncul 3x —
  // Kas di bar + Kas di legenda + Saham di legenda (other → palette[0]).
  assert.equal((htmlPx.match(/background-color:#0f380f;/g) || []).length, 3, 'Kas di bar + Kas di legenda + Saham di legenda harus sama (#0f380f)');
  // Segmen 0 (Saham) tidak ada di bar tapi ada di legenda — tetap
  // Game Boy (other → palette[0]).
  assert.ok(htmlPx.includes('Saham &amp; Lainnya') || htmlPx.includes('Saham & Lainnya'), 'legenda Saham harus ada');

  const pxDark = loadAnalyticsSandbox({ pixel: true, dark: true });
  pxDark.sandbox.renderAssetAllocation();
  assert.match(pxDark.getHtml(), /background-color:#9bbc0f;/, 'Kas gelap harus #9bbc0f');

  const normal = loadAnalyticsSandbox({ pixel: false });
  normal.sandbox.renderAssetAllocation();
  const htmlNormal = normal.getHtml();
  assert.match(htmlNormal, /background-color:#10b981;/, 'tema lain: Kas tetap #10b981');
  assert.match(htmlNormal, /background-color:#f59e0b;/, 'tema lain: Emas tetap #f59e0b');
  assert.doesNotMatch(htmlNormal, /#0f380f/, 'tema lain: tidak ada warna Pixel');
});

test('pixel-8bit (13): CSS grafik hanya di bawah .theme-pixel + canvas pixelated + alokasi kotak', () => {
  assert.match(stylesHtml, /\.theme-pixel canvas \{\s*image-rendering: pixelated;\s*\}/);
  assert.match(stylesHtml, /\.theme-pixel #assetAllocationPanel \.rounded-full \{\s*border-radius: 0;\s*\}/);
  assert.match(stylesHtml, /\.theme-pixel #assetAllocationPanel \.tabular-nums \{[\s\S]*?font-family: 'VT323'/);
  // Tidak ada aturan grafik global (di luar .theme-pixel) yang
  // menyentuh canvas atau panel alokasi — periksa tiap selektor
  // rule (bukan substring mentah yang menembus batas rule).
  const selectors = [...stylesHtml.matchAll(/([^{}]+)\{/g)].map((m) => m[1]);
  for (const sel of selectors) {
    if (sel.includes('#assetAllocationPanel')) {
      assert.match(sel, /\.theme-pixel/, `aturan alokasi harus di bawah .theme-pixel: ${sel.trim()}`);
    }
    if (/\bcanvas\b/.test(sel)) {
      assert.match(sel, /\.theme-pixel/, `aturan canvas harus di bawah .theme-pixel: ${sel.trim()}`);
    }
  }
  // Komentar usang ("warna grafik ... tidak diubah") sudah diperbarui.
  assert.doesNotMatch(stylesHtml, /tidak diubah via CSS karena isi\s*canvas tidak terjangkau stylesheet/);
});

test('pixel-8bit (14): canvas OCR struk DIPERIKSA dan TIDAK diubah (bukan grafik)', () => {
  assert.doesNotMatch(aiJs, /pixelizeChartConfig|pixelChartColors|isPixelTheme/);
  assert.doesNotMatch(aiJs, /new Chart\(/);
  // Downscale OCR utuh: batas 1280 + JPEG 0,82.
  assert.match(aiJs, /const maxDim = 1280;/);
  assert.match(aiJs, /canvas\.toDataURL\('image\/jpeg', 0\.82\)/);
});

test('pixel-8bit (15): mobile 360px — label VT323 14px tidak terpotong', () => {
  // VT323 monospace ramping: lebar glif ≈ 0,5em → 7px di 14px.
  // Tick terpanjang ("12,5rb" = 6 karakter ≈ 42px); 6 tick ≈ 252px
  // < lebar chart 360 − padding 32 = 328px. Legenda terpanjang
  // ("Pengeluaran" = 11 karakter ≈ 77px) juga muat.
  const charW = 14 * 0.5;
  const chartW = 360 - 32;
  assert.ok(6 * ('12,5rb'.length * charW) < chartW, '6 tick "12,5rb" harus muat di 328px');
  assert.ok('Pengeluaran'.length * charW < chartW, 'legenda terpanjang harus muat');
  assert.ok('Des 25'.length * 8 < chartW, 'judul tooltip Press Start 2P 8px harus muat');
  // Ukuran font yang dipakai helper memang 14 (tick/legenda) dan 8/15 (tooltip).
  const sb = loadChartsSandbox({ pixel: true });
  const cfg = normalBarCfg();
  sb.pixelizeChartConfig(cfg, 'bar');
  assert.equal(cfg.options.scales.x.ticks.font.size, 14);
  assert.equal(cfg.options.plugins.legend.labels.font.size, 14);
  assert.equal(cfg.options.plugins.tooltip.titleFont.size, 8);
  assert.equal(cfg.options.plugins.tooltip.bodyFont.size, 15);
});

test('pixel-8bit (16): rasio/dana darurat BUKAN grafik — tidak diubah', () => {
  // renderFinancialRatios hanya kartu angka (tanpa canvas/bar) — file
  // analytics tidak boleh memanggil pixelize di fungsi itu.
  const ratiosFn = analyticsJs.match(/function renderFinancialRatios\(\) \{[\s\S]*?\n  \}/)[0];
  assert.doesNotMatch(ratiosFn, /pixelChartColors|pixelize/);
  assert.doesNotMatch(ratiosFn, /canvas|Chart/);
});

/* Tes integrasi (17): render NYATA (bukan config buatan tangan) dengan
   Chart stub penangkap — membuktikan wiring ujung-ke-ujung: render →
   pixelize → new Chart menerima config 8-bit bila Pixel aktif, dan
   config normal bila Pixel nonaktif.
   Tes integrasi (18): REGRESI 6 Des 2026 (Liandi: tooltip Pixel
   ketinggalan di tema Ramp) — ganti class tema tanpa render ulang
   TIDAK mengubah config yang sudah dibekukan; render ulang setelah
   ganti tema menghasilkan config Ramp bersih (lime hanya warna data)
   di terang + gelap, kembali ke Pixel me-pixelize lagi, instance
   lama di-destroy, dan tooltip segar Ramp lolos WCAG AA. */
function loadRenderSandbox({ pixel = true, dark = false } = {}) {
  const captured = [];
  const destroyed = [];
  class ChartStub {
    constructor(_ctx, cfg) { captured.push(cfg); this._cfg = cfg; }
    destroy() { destroyed.push(this._cfg); }
  }
  const doc = makeDoc({ pixel, dark });
  const mkEl = () => ({
    style: {}, dataset: {}, textContent: '',
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {}, addEventListener() {}, getContext: () => ({})
  });
  const els = {};
  for (const id of ['budgetCategoryChart', 'budgetCategoryChartEmpty', 'budgetCashflowChart', 'budgetCashflowChartEmpty',
    'netWorthChart', 'dashTrendChart', 'dashTrendLoading', 'dashTrendError', 'dashTrendNoData',
    'dashTrendSentence', 'dashTrendRetry', 'portfolioChart', 'portfolioChartPlaceholder']) {
    els[id] = mkEl();
  }
  const series6 = [1, 2, 3, 4, 5, 6].map((m) => ({
    period: `2026-0${m}`, incomeTotal: 1000 * m, expenseTotal: 500 * m
  }));
  const sandbox = {
    document: doc,
    console,
    Chart: ChartStub,
    isDataReady: true,
    DB: {
      budgets: [], transactions: [], currentPeriod: '2026-06', payrollDay: 1,
      snapshots: [
        { tanggal: '2026-11-29', total: 100, crypto: 10, cash: 90 },
        { tanggal: '2026-11-30', total: 110, crypto: 12, cash: 98 }
      ]
    },
    FinanceAnalysis: {
      summarizePeriod: () => ({ rows: [
        { category: 'Makan', actual: 100 }, { category: 'Transport', actual: 50 }
      ] }),
      monthlyCashflowSeries: () => series6,
      monthlyTrend: () => series6.map(() => ({ budgetTotal: 800 })),
      computeNetWorthSeries: () => series6.map((s, i) => ({ period: s.period, estimatedNetWorth: 100 + i * 10 }))
    },
    getMonthShort: (m) => ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun'][m],
    formatRupiah: (n) => 'Rp' + n,
    formatShortIDR: (n) => String(n),
    /* --color-brand mengikuti tema aktif — seperti CSS asli
       (:root Forest #176B4D, .theme-ramp #e4f222). Dipakai render
       grafik untuk warna garis/seri (lime = warna data di Ramp). */
    getComputedStyle: () => ({
      getPropertyValue: (name) => (name === '--color-brand' && doc._classSet.has('theme-ramp') ? '#e4f222' : '#306230')
    }),
    ensureChart: () => Promise.resolve(),
    t: (k) => k,
    matchMedia: () => ({ matches: false }),
    innerWidth: 1024
  };
  sandbox.window = sandbox;
  sandbox.window.matchMedia = sandbox.matchMedia;
  sandbox.window.innerWidth = 1024;
  sandbox.document.getElementById = (id) => els[id] || null;
  vm.runInNewContext(chartsJs, sandbox);
  vm.runInNewContext(assetsJs, sandbox);
  return { sandbox, captured, destroyed };
}

test('pixel-8bit (17): render nyata → Chart menerima config 8-bit (Pixel) / normal (tema lain)', async () => {
  const px = loadRenderSandbox({ pixel: true, dark: false });
  px.sandbox.renderBudgetCharts();
  px.sandbox.renderNetWorthChart();
  px.sandbox.renderDashTrendSparkline();
  px.sandbox.renderPortfolioChart();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(px.captured.length, 5, 'harus ada 5 grafik: donat, bar, net worth, sparkline, portfolio');
  const [donut, bar, netWorth, spark, portfolio] = px.captured;
  assert.equal(donut.type, 'doughnut');
  assert.deepEqual(plain(donut.data.datasets[0].backgroundColor), ['#0f380f', '#306230']);
  assert.equal(bar.type, 'bar');
  assert.ok(bar.data.datasets.every((d) => d.borderRadius === 0), 'semua bar Pixel borderRadius 0');
  assert.equal(netWorth.data.datasets[0].tension, 0);
  assert.equal(netWorth.data.datasets[0].stepped, true);
  assert.equal(spark.data.datasets[0].tension, 0);
  assert.equal(portfolio.data.datasets[0].tension, 0);
  for (const [i, cfg] of px.captured.entries()) {
    const strings = collectStrings(cfg);
    assert.ok(!strings.some((s) => /gradient/i.test(s)), `grafik ${i}: ada gradien`);
    assert.ok(!strings.some((s) => /Inter/.test(s)), `grafik ${i}: font Inter tersisa`);
    assert.equal(cfg.options.plugins.tooltip.cornerRadius, 0, `grafik ${i}: tooltip harus kotak`);
    assert.deepEqual(collectNumbers(cfg, 'tension').filter((v) => v > 0), [], `grafik ${i}: tension > 0`);
  }

  // Tema lain: render yang sama menghasilkan config normal.
  const normal = loadRenderSandbox({ pixel: false });
  normal.sandbox.renderBudgetCharts();
  normal.sandbox.renderNetWorthChart();
  normal.sandbox.renderDashTrendSparkline();
  normal.sandbox.renderPortfolioChart();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(normal.captured.length, 5);
  const [nDonut, nBar, nNetWorth, nSpark, nPortfolio] = normal.captured;
  assert.deepEqual(plain(nDonut.data.datasets[0].backgroundColor), ['#306230', '#10b981']);
  assert.ok(nBar.data.datasets.every((d) => d.borderRadius === 6), 'bar normal tetap membulat 6');
  assert.equal(nNetWorth.data.datasets[0].tension, 0.35);
  assert.equal(nSpark.data.datasets[0].tension, 0.35);
  assert.equal(nPortfolio.data.datasets[0].tension, 0.3);
  assert.equal(nPortfolio.options.plugins.tooltip.cornerRadius, 8);
  assert.ok(collectStrings(nPortfolio).some((s) => s.includes('Inter')), 'portfolio normal tetap Inter');
});

/* Tes integrasi (18): REGRESI 6 Des 2026 — ganti tema Pixel → Ramp
   tanpa render ulang = tooltip tetap Pixel (bug yang dilaporkan
   Liandi, screenshot 13:43 WIB); render ulang = bersih.
   Mekanisme bug: pixelizeChartConfig() membekukan gaya Pixel ke
   dalam config Chart.js saat grafik dibuat; setTheme() dulu hanya
   me-render ulang portfolio, jadi 4 grafik lain menyimpan config
   Pixel sampai ada yang me-render ulang. Tes ini membuktikan
   (a) config lama memang TIDAK berubah hanya karena class tema
   diganti, (b) render ulang setelah ganti tema menghasilkan config
   Ramp yang bersih (tanpa font/warna Pixel, tanpa stepped, lime
   hanya sebagai warna data, tooltip kartu Ramp eksplisit — revisi
   PR #66: bukan lagi default hitam Chart.js), (c) kembali ke Pixel
   me-pixelize lagi, (d) instance lama di-destroy (anti-bocor), dan
   (e) tooltip hasil render segar di Ramp lolos WCAG AA di terang +
   gelap. */
async function renderAllFiveCharts(sb) {
  sb.renderBudgetCharts();
  sb.renderNetWorthChart();
  sb.renderDashTrendSparkline();
  sb.renderPortfolioChart();
  // Portfolio memakai ensureChart() (async) — tunggu janjinya.
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
}
function switchThemeClass(sb, add, remove) {
  for (const c of remove || []) sb.document._classSet.delete(c);
  if (add) sb.document._classSet.add(add);
}

test('pixel-8bit (18): REGRESI — ganti tema tanpa render ulang = tooltip tetap Pixel; render ulang = bersih', async () => {
  const px = loadRenderSandbox({ pixel: true, dark: false });
  const sb = px.sandbox;
  await renderAllFiveCharts(sb);
  assert.equal(px.captured.length, 5, 'harus ada 5 grafik');
  const sparkPx = px.captured[3];
  // Gejala persis laporan Liandi: tooltip sparkline Pixel.
  assert.equal(sparkPx.options.plugins.tooltip.backgroundColor, '#0f380f', 'tooltip Pixel = #0f380f');
  assert.equal(sparkPx.options.plugins.tooltip.titleFont.family, "'Press Start 2P', monospace");
  assert.equal(sparkPx.data.datasets[0].stepped, true, 'garis Pixel stepped');

  // (a) REPRODUKSI BUG: ganti class tema saja, tanpa render ulang —
  // config yang sudah dibekukan TIDAK berubah (inilah yang terjadi
  // di aplikasi sebelum fix: setTheme hanya me-render portfolio).
  switchThemeClass(sb, 'theme-ramp', ['theme-pixel']);
  assert.equal(px.captured.length, 5, 'tanpa render ulang, tidak ada config baru');
  assert.equal(px.captured[3].options.plugins.tooltip.backgroundColor, '#0f380f',
    'config lama tetap Pixel walau class sudah theme-ramp — ganti class saja tidak cukup');
  assert.equal(px.captured[3].data.datasets[0].stepped, true);

  // (b) FIX: render ulang setelah ganti tema (yang kini dilakukan
  // setTheme) → kelima config baru bersih dari Pixel.
  await renderAllFiveCharts(sb);
  assert.equal(px.captured.length, 10, 'render ulang harus menambah 5 config baru');
  const fresh = px.captured.slice(5);
  for (const [i, cfg] of fresh.entries()) {
    const strings = collectStrings(cfg);
    assert.ok(!strings.some((s) => s.includes('#0f380f') || s.includes('#9bbc0f')),
      `grafik segar ${i}: warna Pixel tersisa`);
    assert.ok(!strings.some((s) => s.includes('VT323') || s.includes('Press Start 2P')),
      `grafik segar ${i}: font Pixel tersisa`);
    assert.deepEqual(collectNumbers(cfg, 'tension').filter((v) => v === 0), [],
      `grafik segar ${i}: tension 0 (stepped Pixel) tersisa`);
  }
  const [donut, bar, netWorth, spark, portfolio] = fresh;
  assert.equal(netWorth.data.datasets[0].stepped, false, 'net worth Ramp tidak stepped (dispatch menegaskan false)');
  assert.equal(netWorth.data.datasets[0].tension, 0.35);
  assert.equal(netWorth.data.datasets[0].borderColor, '#e4f222', 'lime Ramp hanya sebagai warna data (garis)');
  assert.equal(spark.data.datasets[0].tension, 0.35);
  assert.equal(spark.data.datasets[0].stepped, false);
  assert.equal(portfolio.data.datasets[0].tension, 0.35, 'portfolio Ramp: tension disamakan 0,35 oleh dispatch');
  assert.equal(portfolio.data.datasets[0].borderColor, '#e4f222', 'portfolio Ramp: Total lime');
  assert.equal(portfolio.options.plugins.tooltip.cornerRadius, 8, 'tooltip portfolio Ramp membulat 8 (bukan kotak 0)');
  assert.equal(donut.data.datasets[0].backgroundColor[0], '#e4f222', 'donat Ramp: irisan pertama lime (brandHex)');
  assert.ok(bar.data.datasets.every((d) => d.borderRadius === 6), 'bar Ramp kembali membulat 6');
  // Tooltip segar terang: SEMUA grafik kini memakai tooltip kartu Ramp
  // (putih + teks ink/muted + outline lime 3px) — bukan lagi default
  // hitam Chart.js (batas jujur PR #66 yang dihapus revisi ini).
  assert.equal(netWorth.options.plugins.tooltip.backgroundColor, '#ffffff');
  assert.equal(netWorth.options.plugins.tooltip.titleColor, '#0c0a08');
  assert.equal(netWorth.options.plugins.tooltip.bodyColor, '#6d6c6b');
  assert.equal(netWorth.options.plugins.tooltip.borderColor, '#e4f222');
  assert.equal(netWorth.options.plugins.tooltip.borderWidth, 3);
  assert.equal(spark.options.plugins.tooltip.backgroundColor, '#ffffff',
    'tooltip sparkline Ramp = kartu putih + outline lime, bukan default Chart.js');
  assert.equal(spark.options.plugins.tooltip.borderColor, '#e4f222');
  assert.equal(portfolio.options.plugins.tooltip.backgroundColor, '#ffffff');
  assert.equal(portfolio.options.plugins.tooltip.titleColor, '#0c0a08');
  // (d) Instance lama di-destroy saat render ulang (5 grafik).
  assert.equal(px.destroyed.length, 5, 'kelima instance lama harus di-destroy saat render ulang');
  assert.ok(px.destroyed.includes(px.captured[3]), 'instance sparkline Pixel lama harus di-destroy');

  // (c) Kembali ke Pixel → me-pixelize lagi.
  switchThemeClass(sb, 'theme-pixel', ['theme-ramp']);
  await renderAllFiveCharts(sb);
  assert.equal(px.captured.length, 15);
  const back = px.captured.slice(10);
  assert.equal(back[3].options.plugins.tooltip.backgroundColor, '#0f380f', 'kembali ke Pixel: tooltip Pixel lagi');
  assert.equal(back[3].data.datasets[0].stepped, true, 'kembali ke Pixel: stepped lagi');
  assert.equal(back[2].data.datasets[0].borderColor, '#306230', 'kembali ke Pixel: garis Game Boy lagi');

  // (e) Kontras tooltip hasil render segar di Ramp — terang + gelap
  // (semua grafik memakai tooltip kartu Ramp yang sama).
  for (const [fg, bg, label] of [
    ['#0c0a08', '#ffffff', 'tooltip Ramp terang: judul di atas putih'],
    ['#6d6c6b', '#ffffff', 'tooltip Ramp terang: isi di atas putih'],
    ['#f4f2f0', '#262421', 'tooltip Ramp gelap: judul di atas kartu gelap'],
    ['#a3a3a3', '#262421', 'tooltip Ramp gelap: isi di atas kartu gelap']
  ]) {
    assert.ok(contrast(fg, bg) >= 4.5, `${label}: ${contrast(fg, bg).toFixed(2)}:1 < 4,5:1`);
  }
  // Mode gelap Ramp: render segar, tooltip gelap eksplisit.
  const darkRamp = loadRenderSandbox({ pixel: false, dark: true });
  switchThemeClass(darkRamp.sandbox, 'theme-ramp', []);
  await renderAllFiveCharts(darkRamp.sandbox);
  assert.equal(darkRamp.captured.length, 5);
  const [dDonut, dBar, dNetWorth, dSpark, dPortfolio] = darkRamp.captured;
  for (const [i, cfg] of darkRamp.captured.entries()) {
    const strings = collectStrings(cfg);
    assert.ok(!strings.some((s) => s.includes('#0f380f') || s.includes('#9bbc0f') || s.includes('VT323') || s.includes('Press Start 2P')),
      `grafik gelap Ramp ${i}: jejak Pixel tersisa`);
  }
  assert.equal(dNetWorth.options.plugins.tooltip.backgroundColor, '#262421');
  assert.equal(dNetWorth.options.plugins.tooltip.titleColor, '#f4f2f0');
  assert.equal(dNetWorth.options.plugins.tooltip.bodyColor, '#a3a3a3');
  assert.equal(dNetWorth.options.plugins.tooltip.borderColor, '#e4f222');
  assert.equal(dNetWorth.data.datasets[0].borderColor, '#e4f222', 'net worth gelap Ramp: garis lime');
  assert.equal(dPortfolio.options.plugins.tooltip.backgroundColor, '#262421');
  assert.equal(dPortfolio.options.plugins.tooltip.titleColor, '#f4f2f0');
  for (const [fg, bg, label] of [
    ['#f4f2f0', '#262421', 'net worth gelap: judul'],
    ['#a3a3a3', '#262421', 'net worth gelap: isi'],
    ['#f4f2f0', '#262421', 'portfolio gelap: judul'],
    ['#a3a3a3', '#262421', 'portfolio gelap: isi']
  ]) {
    assert.ok(contrast(fg, bg) >= 4.5, `${label}: ${contrast(fg, bg).toFixed(2)}:1 < 4,5:1`);
  }
  assert.equal(dSpark.options.plugins.tooltip.backgroundColor, '#262421', 'tooltip sparkline gelap Ramp = kartu gelap + outline lime');
  assert.equal(dSpark.options.plugins.tooltip.borderColor, '#e4f222');
});
