/* tests/tema-grafik-per-tema.test.js — Grafik menyesuaikan TIAP tema (v3.20.54, revisi PR #66).
   Perintah Liandi 6 Des 2026 13:50 WIB ("Betul dan grafiknya sesuaikan
   dengan tiap-tiap tema") setelah PR #66 memperbaiki kebocoran tooltip
   Pixel: waktu itu grafik Ramp baru memakai tooltip default hitam
   Chart.js — bukan gaya Ramp. Kini SATU dispatch applyThemeToChartConfig()
   di web/ui-feat-charts.js menata kelima grafik (donat + bar, net worth,
   sparkline dashboard, portfolio di ui-assets.js) + bar alokasi DOM:
   - theme-pixel   -> pixelizeChartConfig() (perilaku v3.20.32 utuh).
   - theme-mission -> nilai missionChartPalette() (tidak berubah); tooltip/
     legenda/skala yang tadinya default hitam kini memakai palet itu.
   - theme-ramp    -> rampChartPalette() (token DESIGN.md, di-pin di sini).
   - tema lain (Forest default + indigo/pink/blue/violet/emerald)
     -> genericChartPalette(): --color-brand dari computed style +
     tooltip kartu (gaya yang sudah dipakai net worth).
   Kontras tooltip dihitung dengan rumus WCAG yang sama dengan
   tests/tema-pixel-grafik-8bit.test.js; semua pasangan teks tooltip
   harus ≥ 4,5:1 (AA) di terang + gelap. Semua fixture di dalam repo
   (baca source + vm); tes lolos di TZ=Asia/Jakarta dan TZ=UTC
   (tidak ada logika tanggal host). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const chartsJs = fs.readFileSync('web/ui-feat-charts.js', 'utf8');
const assetsJs = fs.readFileSync('web/ui-assets.js', 'utf8');
const analyticsJs = fs.readFileSync('web/ui-feat-analytics.js', 'utf8');
const dashboardHtml = fs.readFileSync('src/dashboard.html', 'utf8');
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));

/* WCAG: luminans relatif + rasio kontras (rumus yang sama dengan
   tests/tema-pixel-grafik-8bit.test.js). */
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

/* Mock documentElement dengan classList berbasis Set + stub
   getComputedStyle opsional (brand per tema). */
function makeDoc({ theme = '', dark = false } = {}) {
  const classSet = new Set();
  if (theme) classSet.add(theme);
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

function loadChartsSandbox({ theme = '', dark = false, brand = null } = {}) {
  const sandbox = { document: makeDoc({ theme, dark }), console };
  sandbox.window = sandbox;
  if (brand !== null) {
    sandbox.getComputedStyle = () => ({ getPropertyValue: (name) => (name === '--color-brand' ? brand : '') });
  }
  vm.runInNewContext(chartsJs, sandbox);
  return sandbox;
}

/* Nilai yang dibuat di dalam sandbox vm memakai prototipe realm vm —
   assert.deepEqual (strict) menolaknya walau isinya sama. Lewatkan
   nilai silang-realm lewat JSON supaya yang dibandingkan adalah isi. */
function plain(x) { return JSON.parse(JSON.stringify(x)); }

/* Config "normal" per jenis — bentuknya sama persis dengan yang
   dibangun render function di ui-feat-charts.js / ui-assets.js
   (disalin dari tests/tema-pixel-grafik-8bit.test.js). */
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

function collectStrings(node, out = []) {
  if (typeof node === 'string') out.push(node);
  else if (Array.isArray(node)) node.forEach((v) => collectStrings(v, out));
  else if (node && typeof node === 'object') Object.values(node).forEach((v) => collectStrings(v, out));
  return out;
}
function tipOf(cfg) { return cfg.options.plugins.tooltip; }

test('grafik-per-tema (0): versi 3.20.56 ter-pin (satu sumber package.json)', () => {
  assert.equal(pkg.version, '3.20.56');
});

test('grafik-per-tema (1): dispatch + palet diekspor; deteksi tema hanya dari class html', () => {
  const sb = loadChartsSandbox({ theme: 'theme-ramp' });
  for (const fn of ['applyThemeToChartConfig', 'chartThemePalette', 'rampChartPalette', 'genericChartPalette', 'isMissionTheme', 'isRampTheme', 'isPixelTheme', 'pixelizeChartConfig', 'pixelChartColors']) {
    assert.equal(typeof sb[fn], 'function', `${fn} harus diekspor`);
  }
  assert.equal(sb.isRampTheme(), true);
  assert.equal(sb.isMissionTheme(), false);
  assert.equal(sb.isPixelTheme(), false);
  const sbMission = loadChartsSandbox({ theme: 'theme-mission' });
  assert.equal(sbMission.isMissionTheme(), true);
  assert.equal(sbMission.isRampTheme(), false);
  const sbForest = loadChartsSandbox({ theme: '' });
  assert.equal(sbForest.isRampTheme(), false);
  assert.equal(sbForest.isMissionTheme(), false);
  assert.equal(sbForest.isPixelTheme(), false);
  // Config rusak: false, tanpa throw.
  assert.equal(sb.applyThemeToChartConfig(null, 'bar'), false);
  assert.equal(sb.applyThemeToChartConfig(undefined, 'doughnut'), false);
});

test('grafik-per-tema (2): palet Ramp ter-pin, terang + gelap (token DESIGN.md)', () => {
  const light = loadChartsSandbox({ theme: 'theme-ramp', dark: false }).rampChartPalette();
  assert.deepEqual(plain(light), {
    name: 'ramp', isDark: false,
    brand: '#e4f222', income: '#e4f222', expense: '#1a1919', success: '#0d6b41',
    incomeFill: 'rgba(228, 242, 34, 0.18)', expenseFill: 'rgba(26, 25, 25, 0.08)',
    grid: '#d2cecb', text: '#0c0a08', tickText: '#555452', muted: '#6d6c6b',
    font: 'Inter', fontWeight: 400, paper: '#ffffff',
    tooltip: {
      backgroundColor: '#ffffff', titleColor: '#0c0a08', bodyColor: '#6d6c6b', footerColor: '#6d6c6b',
      borderColor: '#e4f222', borderWidth: 3, cornerRadius: 8, padding: 10, boxPadding: 4,
      titleFont: { family: 'Inter', size: 12, weight: 400 },
      bodyFont: { family: 'Inter', size: 12, weight: 400 },
      footerFont: { family: 'Inter', size: 12, weight: 400 }
    },
    barRadius: 6, lineTension: 0.35, pointStyle: 'circle',
    doughnutPalette: ['#e4f222', '#1a1919', '#555452', '#6d6c6b', '#a3a3a3', '#0c0a08'],
    allocation: { cash: '#e4f222', emas: '#1a1919', crypto: '#555452', usd: '#6d6c6b', other: '#a3a3a3' }
  });
  const dark = loadChartsSandbox({ theme: 'theme-ramp', dark: true }).rampChartPalette();
  assert.deepEqual(plain(dark), {
    name: 'ramp', isDark: true,
    brand: '#e4f222', income: '#e4f222', expense: '#f4f2f0', success: '#34B57F',
    incomeFill: 'rgba(228, 242, 34, 0.14)', expenseFill: 'rgba(244, 242, 240, 0.08)',
    grid: 'rgba(255, 255, 255, 0.14)', text: '#f4f2f0', tickText: '#c9c8c6', muted: '#a3a3a3',
    font: 'Inter', fontWeight: 400, paper: '#262421',
    tooltip: {
      backgroundColor: '#262421', titleColor: '#f4f2f0', bodyColor: '#a3a3a3', footerColor: '#a3a3a3',
      borderColor: '#e4f222', borderWidth: 3, cornerRadius: 8, padding: 10, boxPadding: 4,
      titleFont: { family: 'Inter', size: 12, weight: 400 },
      bodyFont: { family: 'Inter', size: 12, weight: 400 },
      footerFont: { family: 'Inter', size: 12, weight: 400 }
    },
    barRadius: 6, lineTension: 0.35, pointStyle: 'circle',
    doughnutPalette: ['#e4f222', '#f4f2f0', '#c9c8c6', '#a3a3a3', '#6d6c6b', '#555452'],
    allocation: { cash: '#e4f222', emas: '#f4f2f0', crypto: '#c9c8c6', usd: '#a3a3a3', other: '#555452' }
  });
  // Lime tidak pernah jadi warna teks tooltip; pengeluaran gelap
  // bukan charcoal (tidak terlihat di atas canvas gelap #1a1919).
  assert.notEqual(light.tooltip.titleColor, '#e4f222');
  assert.notEqual(light.tooltip.bodyColor, '#e4f222');
  assert.notEqual(dark.expense, '#1a1919');
  // Donat Ramp: monokrom + lime — tanpa amber/pink/violet/sky.
  assert.doesNotMatch(JSON.stringify([light.doughnutPalette, dark.doughnutPalette]), /f59e0b|ec4899|0ea5e9|8b5cf6/i);
});

test('grafik-per-tema (3): kontras tooltip Ramp AA di terang + gelap', () => {
  const light = loadChartsSandbox({ theme: 'theme-ramp', dark: false }).rampChartPalette();
  const dark = loadChartsSandbox({ theme: 'theme-ramp', dark: true }).rampChartPalette();
  approx(contrast(light.tooltip.titleColor, light.tooltip.backgroundColor), 19.76);
  approx(contrast(light.tooltip.bodyColor, light.tooltip.backgroundColor), 5.24);
  approx(contrast(dark.tooltip.titleColor, dark.tooltip.backgroundColor), 13.86);
  approx(contrast(dark.tooltip.bodyColor, dark.tooltip.backgroundColor), 6.14);
  for (const pal of [light, dark]) {
    assert.ok(contrast(pal.tooltip.titleColor, pal.tooltip.backgroundColor) >= 4.5, 'judul tooltip Ramp harus AA');
    assert.ok(contrast(pal.tooltip.bodyColor, pal.tooltip.backgroundColor) >= 4.5, 'isi tooltip Ramp harus AA');
  }
});

test('grafik-per-tema (4): palet Mission dari missionChartPalette (nilai tidak berubah)', () => {
  const light = loadChartsSandbox({ theme: 'theme-mission', dark: false }).chartThemePalette();
  const dark = loadChartsSandbox({ theme: 'theme-mission', dark: true }).chartThemePalette();
  assert.equal(plain(light).name, 'mission');
  assert.equal(plain(light).income, '#0F766E');
  assert.equal(plain(light).expense, '#B91C1C');
  assert.equal(plain(light).grid, 'rgba(11,27,46,0.10)');
  assert.equal(plain(light).text, '#4A5E75');
  assert.equal(plain(light).font, "'JetBrains Mono', ui-monospace, monospace");
  assert.equal(plain(dark).income, '#2DD4BF');
  assert.equal(plain(dark).expense, '#F87171');
  assert.equal(plain(dark).text, '#8CA3C0');
  // Tooltip Mission: teks + border dari palet Mission, bukan lime/pixel.
  assert.equal(plain(light).tooltip.titleColor, '#4A5E75');
  assert.equal(plain(light).tooltip.borderColor, '#0F766E');
  assert.equal(plain(dark).tooltip.titleColor, '#8CA3C0');
  assert.equal(plain(dark).tooltip.borderColor, '#2DD4BF');
  assert.doesNotMatch(JSON.stringify([light, dark]), /e4f222|VT323|Press Start 2P|0f380f|9bbc0f/i);
  // Kontras tooltip Mission AA.
  assert.ok(contrast(light.tooltip.titleColor, light.tooltip.backgroundColor) >= 4.5);
  assert.ok(contrast(dark.tooltip.titleColor, dark.tooltip.backgroundColor) >= 4.5);
});

test('grafik-per-tema (5): palet generik baca --color-brand; fallback tanpa getComputedStyle', () => {
  const sb = loadChartsSandbox({ theme: '', dark: false, brand: '#176B4D' });
  const pal = sb.chartThemePalette();
  assert.equal(plain(pal).name, 'generic');
  assert.equal(plain(pal).brand, '#176B4D', 'brand Forest harus dari computed --color-brand');
  assert.equal(plain(pal).tooltip.backgroundColor, '#ffffff');
  assert.equal(plain(pal).tooltip.titleColor, '#0f172a');
  assert.equal(plain(pal).tooltip.bodyColor, '#334155');
  assert.equal(plain(pal).allocation, null, 'generik: alokasi tetap s.color bawaan');
  assert.equal(plain(pal).doughnutPalette, null, 'generik: donat tetap palet build-time');
  const sbDark = loadChartsSandbox({ theme: 'theme-indigo', dark: true, brand: '#4f46e5' });
  assert.equal(plain(sbDark.chartThemePalette()).brand, '#4f46e5');
  assert.equal(plain(sbDark.chartThemePalette()).tooltip.backgroundColor, '#0f172a');
  // Tanpa getComputedStyle sama sekali: fallback, tanpa throw.
  const sbNoCss = loadChartsSandbox({ theme: '' });
  assert.equal(plain(sbNoCss.chartThemePalette()).brand, '#4f46e5');
  // Pixel: chartThemePalette null (jalur pixelize sendiri).
  assert.equal(loadChartsSandbox({ theme: 'theme-pixel' }).chartThemePalette(), null);
  // Kontras tooltip generik AA.
  const g = plain(pal);
  assert.ok(contrast(g.tooltip.titleColor, g.tooltip.backgroundColor) >= 4.5);
  assert.ok(contrast(g.tooltip.bodyColor, g.tooltip.backgroundColor) >= 4.5);
});

test('grafik-per-tema (6): dispatch per jenis × tema — tooltip, font, garis khas tiap tema', () => {
  const cases = [
    { theme: 'theme-pixel', dark: false, tipBg: '#0f380f', tipTitleFont: "'Press Start 2P', monospace", stepped: true, tension: 0, forbidden: ['#e4f222'] },
    { theme: 'theme-mission', dark: false, tipBg: '#ffffff', tipTitleFont: "'JetBrains Mono', ui-monospace, monospace", stepped: false, tension: null, forbidden: ['#e4f222', 'VT323', 'Press Start 2P', '#0f380f'] },
    { theme: 'theme-ramp', dark: false, tipBg: '#ffffff', tipTitleFont: 'Inter', stepped: false, tension: 0.35, forbidden: ['VT323', 'Press Start 2P', '#0f380f', '#9bbc0f', 'JetBrains Mono'] },
    { theme: '', dark: false, tipBg: '#ffffff', tipTitleFont: 'Inter', stepped: false, tension: null, forbidden: ['#e4f222', 'VT323', 'Press Start 2P', '#0f380f', 'JetBrains Mono'] }
  ];
  for (const c of cases) {
    const sb = loadChartsSandbox({ theme: c.theme, dark: c.dark });
    for (const [kind, make] of Object.entries(NORMAL_CFGS)) {
      const cfg = make();
      assert.equal(sb.applyThemeToChartConfig(cfg, kind), true, `${c.theme || 'generik'} ${kind}: dispatch harus true`);
      const tip = tipOf(cfg);
      assert.equal(tip.backgroundColor, c.tipBg, `${c.theme || 'generik'} ${kind}: tooltip bg`);
      assert.equal(tip.titleFont.family, c.tipTitleFont, `${c.theme || 'generik'} ${kind}: font judul tooltip`);
      const joined = JSON.stringify(cfg);
      for (const bad of c.forbidden) {
        assert.doesNotMatch(joined, new RegExp(bad.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
          `${c.theme || 'generik'} ${kind}: tidak boleh mengandung ${bad}`);
      }
      if (kind.startsWith('line-')) {
        for (const ds of cfg.data.datasets) {
          assert.equal(ds.stepped, c.stepped, `${c.theme || 'generik'} ${kind}: stepped`);
          if (c.tension !== null) assert.equal(ds.tension, c.tension, `${c.theme || 'generik'} ${kind}: tension`);
          else assert.ok(ds.tension > 0, `${c.theme || 'generik'} ${kind}: garis harus halus (tension > 0)`);
        }
      }
    }
  }
  // Detail Ramp terang per jenis.
  const sb = loadChartsSandbox({ theme: 'theme-ramp', dark: false });
  const donut = normalDonutCfg();
  sb.applyThemeToChartConfig(donut, 'doughnut');
  assert.deepEqual(donut.data.datasets[0].backgroundColor, ['#e4f222', '#1a1919']);
  assert.equal(donut.data.datasets[0].borderColor, '#ffffff');
  assert.equal(donut.data.datasets[0].borderRadius, 4);
  const bar = normalBarCfg();
  sb.applyThemeToChartConfig(bar, 'bar');
  assert.deepEqual(bar.data.datasets.map((d) => d.backgroundColor), ['#e4f222', '#1a1919', '#e4f22266']);
  assert.deepEqual(bar.data.datasets.map((d) => d.borderRadius), [6, 6, 6]);
  const spark = normalSparkCfg();
  sb.applyThemeToChartConfig(spark, 'line-sparkline');
  assert.deepEqual(spark.data.datasets.map((d) => d.borderColor), ['#e4f222', '#1a1919']);
  assert.equal(spark.data.datasets[0].pointStyle, 'circle');
  const nw = normalNetWorthCfg();
  sb.applyThemeToChartConfig(nw, 'line-networth');
  assert.equal(nw.data.datasets[0].borderColor, '#e4f222');
  assert.equal(nw.data.datasets[0].backgroundColor, 'rgba(228, 242, 34, 0.18)');
  assert.equal(nw.data.datasets[0].pointBorderColor, '#ffffff');
  const pf = normalPortfolioCfg();
  sb.applyThemeToChartConfig(pf, 'line-portfolio');
  assert.deepEqual(pf.data.datasets.map((d) => d.borderColor), ['#e4f222', '#1a1919', '#0d6b41']);
  // Ramp gelap: pengeluaran stone, tooltip kartu gelap + outline lime.
  const sbDark = loadChartsSandbox({ theme: 'theme-ramp', dark: true });
  const sparkDark = normalSparkCfg();
  sbDark.applyThemeToChartConfig(sparkDark, 'line-sparkline');
  assert.deepEqual(sparkDark.data.datasets.map((d) => d.borderColor), ['#e4f222', '#f4f2f0']);
  assert.equal(tipOf(sparkDark).backgroundColor, '#262421');
  assert.equal(tipOf(sparkDark).borderColor, '#e4f222');
  assert.equal(tipOf(sparkDark).borderWidth, 3);
  // Generik gelap: tooltip kartu slate gelap.
  const sbGenDark = loadChartsSandbox({ theme: '', dark: true, brand: '#176B4D' });
  const nwGenDark = normalNetWorthCfg();
  sbGenDark.applyThemeToChartConfig(nwGenDark, 'line-networth');
  assert.equal(tipOf(nwGenDark).backgroundColor, '#0f172a');
  assert.equal(tipOf(nwGenDark).titleColor, '#ffffff');
});

test('grafik-per-tema (7): ganti tema pada config yang sama — jejak tema lama hilang total', () => {
  const sb = loadChartsSandbox({ theme: 'theme-pixel', dark: false });
  const cfg = normalSparkCfg();
  assert.equal(sb.pixelizeChartConfig(cfg, 'line-sparkline'), true);
  assert.equal(tipOf(cfg).backgroundColor, '#0f380f');
  assert.equal(cfg.data.datasets[0].stepped, true);
  // Pindah tema: class Pixel dihapus, Ramp dipasang (pola setTheme).
  sb.document._classSet.delete('theme-pixel');
  sb.document._classSet.add('theme-ramp');
  assert.equal(sb.applyThemeToChartConfig(cfg, 'line-sparkline'), true);
  assert.equal(tipOf(cfg).backgroundColor, '#ffffff', 'tooltip harus jadi kartu Ramp, bukan #0f380f');
  assert.equal(tipOf(cfg).borderColor, '#e4f222');
  assert.equal(tipOf(cfg).titleFont.family, 'Inter');
  assert.equal(cfg.data.datasets[0].stepped, false);
  assert.equal(cfg.data.datasets[0].tension, 0.35);
  assert.equal(cfg.data.datasets[0].borderColor, '#e4f222');
  assert.equal(cfg.data.datasets[1].borderColor, '#1a1919');
  assert.equal(cfg.options.scales.y.grid.borderDash, undefined, 'skala sparkline display:false tidak disentuh');
  assert.doesNotMatch(JSON.stringify(cfg), /VT323|Press Start 2P|0f380f|9bbc0f/i);
  // Balik ke Pixel: pixelize lagi harus mengembalikan gaya Pixel.
  sb.document._classSet.delete('theme-ramp');
  sb.document._classSet.add('theme-pixel');
  assert.equal(sb.applyThemeToChartConfig(cfg, 'line-sparkline'), true);
  assert.equal(tipOf(cfg).backgroundColor, '#0f380f');
  assert.equal(cfg.data.datasets[0].stepped, true);
  // Bar yang sama: Pixel (radius 0, border tinta, grid putus-putus)
  // -> Ramp (radius 6, grid solid).
  const bar = normalBarCfg();
  sb.applyThemeToChartConfig(bar, 'bar');
  assert.equal(bar.data.datasets[0].borderRadius, 0);
  assert.equal(bar.options.scales.y.grid.borderDash.join(','), '2,2');
  sb.document._classSet.delete('theme-pixel');
  sb.document._classSet.add('theme-ramp');
  sb.applyThemeToChartConfig(bar, 'bar');
  assert.equal(bar.data.datasets[0].borderRadius, 6);
  assert.equal(bar.options.scales.y.grid.borderDash.join(','), '', 'grid Ramp harus solid, bukan putus-putus Pixel');
  assert.deepEqual(bar.data.datasets.map((d) => d.backgroundColor), ['#e4f222', '#1a1919', '#e4f22266']);
});

test('grafik-per-tema (8): palet alokasi DOM per tema (Ramp/Mission ter-pin, generik/Pixel null)', () => {
  const rampLight = loadChartsSandbox({ theme: 'theme-ramp', dark: false }).chartThemePalette();
  assert.deepEqual(plain(rampLight.allocation), { cash: '#e4f222', emas: '#1a1919', crypto: '#555452', usd: '#6d6c6b', other: '#a3a3a3' });
  const rampDark = loadChartsSandbox({ theme: 'theme-ramp', dark: true }).chartThemePalette();
  assert.deepEqual(plain(rampDark.allocation), { cash: '#e4f222', emas: '#f4f2f0', crypto: '#c9c8c6', usd: '#a3a3a3', other: '#555452' });
  const mission = loadChartsSandbox({ theme: 'theme-mission', dark: false }).chartThemePalette();
  assert.deepEqual(plain(mission.allocation), { cash: '#0F766E', emas: '#92400E', crypto: '#0E7490', usd: '#4A5E75', other: '#8CA3C0' });
  const generic = loadChartsSandbox({ theme: '', dark: false, brand: '#176B4D' }).chartThemePalette();
  assert.equal(plain(generic.allocation), null);
  assert.equal(loadChartsSandbox({ theme: 'theme-pixel' }).chartThemePalette(), null);
});

test('grafik-per-tema (9): kontras tooltip AA semua tema × mode (Pixel/Mission/Ramp/generik)', () => {
  const rows = [];
  const pxLight = loadChartsSandbox({ theme: 'theme-pixel', dark: false }).pixelChartColors();
  const pxDark = loadChartsSandbox({ theme: 'theme-pixel', dark: true }).pixelChartColors();
  rows.push(['Pixel terang', pxLight.tooltipText, pxLight.tooltipBg]);
  rows.push(['Pixel gelap', pxDark.tooltipText, pxDark.tooltipBg]);
  for (const theme of ['theme-mission', 'theme-ramp', '']) {
    for (const dark of [false, true]) {
      const pal = plain(loadChartsSandbox({ theme, dark, brand: '#176B4D' }).chartThemePalette());
      rows.push([`${theme || 'generik'} ${dark ? 'gelap' : 'terang'} judul`, pal.tooltip.titleColor, pal.tooltip.backgroundColor]);
      rows.push([`${theme || 'generik'} ${dark ? 'gelap' : 'terang'} isi`, pal.tooltip.bodyColor, pal.tooltip.backgroundColor]);
    }
  }
  for (const [label, fg, bg] of rows) {
    const r = contrast(fg, bg);
    assert.ok(r >= 4.5, `${label}: kontras tooltip ${r.toFixed(2)} harus ≥ 4,5:1 (AA)`);
  }
});

test('grafik-per-tema (10): wiring — kelima grafik + alokasi lewat dispatch; Pixel hanya dari dispatch', () => {
  // ui-feat-charts.js: keempat call site memakai applyThemeToChartConfig.
  for (const call of [
    "applyThemeToChartConfig(donutCfg, 'doughnut')",
    "applyThemeToChartConfig(cashflowCfg, 'bar')",
    "applyThemeToChartConfig(netWorthCfg, 'line-networth')",
    "applyThemeToChartConfig(sparkCfg, 'line-sparkline')"
  ]) {
    assert.ok(chartsJs.includes(call), `ui-feat-charts.js harus memanggil ${call}`);
  }
  assert.ok(!chartsJs.includes("pixelizeChartConfig(donutCfg"), 'donat tidak boleh lagi memanggil pixelize langsung');
  assert.ok(!chartsJs.includes("pixelizeChartConfig(cashflowCfg"), 'bar tidak boleh lagi memanggil pixelize langsung');
  assert.ok(!chartsJs.includes("pixelizeChartConfig(netWorthCfg"), 'net worth tidak boleh lagi memanggil pixelize langsung');
  assert.ok(!chartsJs.includes("pixelizeChartConfig(sparkCfg"), 'sparkline tidak boleh lagi memanggil pixelize langsung');
  // pixelizeChartConfig hanya dipanggil dari dalam applyThemeToChartConfig
  // (komentar diabaikan — dispatch menyebut pixelize di komentarnya).
  const chartsCode = chartsJs.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  const pxCalls = chartsCode.split('\n').filter((l) => l.includes('pixelizeChartConfig('));
  assert.ok(pxCalls.every((l) => l.includes('return pixelizeChartConfig(config, kind)') || l.includes('function pixelizeChartConfig')),
    `pixelize hanya boleh dipanggil dispatch/definisi, ketemu: ${pxCalls.join(' | ')}`);
  // Portfolio (ui-assets.js) lewat dispatch dengan fallback pixelize.
  assert.ok(assetsJs.includes("applyThemeToChartConfig(portfolioCfg, 'line-portfolio')"), 'portfolio harus lewat dispatch');
  // Bar alokasi DOM (ui-feat-analytics.js) memakai chartThemePalette.
  assert.ok(analyticsJs.includes('chartThemePalette()'), 'alokasi harus memakai chartThemePalette()');
  assert.ok(analyticsJs.includes('themeAllocPalette'), 'alokasi harus memakai palet tema');
  // Titik legenda sparkline: markup + wiring render.
  assert.ok(dashboardHtml.includes('id="dashTrendLegendIncomeDot"'), 'dashboard harus punya dot legenda pemasukan');
  assert.ok(dashboardHtml.includes('id="dashTrendLegendExpenseDot"'), 'dashboard harus punya dot legenda pengeluaran');
  assert.ok(chartsJs.includes('dashTrendLegendIncomeDot'), 'render sparkline harus mewarnai dot legenda');
  assert.ok(chartsJs.includes('trendDotColors'), 'warna dot harus dari palet tema');
});
