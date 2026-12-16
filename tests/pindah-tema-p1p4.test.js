/* P1-P4 audit Claude v3.24.0 + arah Liandi 16 Des 2026 (PR #91):
   P1 recolor update tanpa animasi tanpa hancur/buat-ulang, kerja
   tema di rAF (coalesce), brand getComputedStyle sekali per tema
   (cache), transisi 380ms tanpa button + mati di native, font
   Pixel dipanaskan idle (aset lokal dibundel), :has mahal ->
   class. P2 blur header tanggal Histori mati di native saja.
   P3 adm.cron_subtitle hitung dinamis {n} (tabel kini 5 job).
   P4 strip budget: label EN = ID (terpakai s.d. sekarang) dan
   status mengikuti proyeksi akhir siklus yang sama dengan kartu
   Budgeting. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const styles = fs.readFileSync('src/styles.html', 'utf8');
const i18n = fs.readFileSync('src/i18n.html', 'utf8');
const uiShell = fs.readFileSync('web/ui-shell.js', 'utf8');
const uiCharts = fs.readFileSync('web/ui-feat-charts.js', 'utf8');

function classListStub(initial = []) {
  const set = new Set(initial);
  return {
    add: (...c) => c.forEach((x) => set.add(x)),
    remove: (...c) => c.forEach((x) => set.delete(x)),
    toggle: (c, force) => (force ? set.add(c) : set.delete(c)),
    contains: (c) => set.has(c)
  };
}

test('P1 recolor: instance sama, update() biasa + animation=false sesaat, Pixel->Ramp->Forest tanpa sisa warna', () => {
  const cls = classListStub(['theme-pixel']);
  const sandbox = {
    document: {
      documentElement: { classList: cls },
      getElementById: () => null
    },
    console,
    mkBrandColor: () => '#176B4D'
  };
  sandbox.window = sandbox;
  vm.runInNewContext(uiCharts, sandbox);

  const cfg = {
    type: 'doughnut',
    data: {
      labels: ['Makan', 'Transport'],
      datasets: [{ data: [60, 40], backgroundColor: ['#176B4D', '#10b981'], borderWidth: 2, borderColor: '#ffffff' }]
    },
    options: {
      plugins: {
        legend: { labels: { color: '#475569', boxWidth: 10, font: { family: 'Inter', size: 11 } } },
        tooltip: { callbacks: { label: () => 'x' } }
      }
    }
  };
  const base = sandbox.snapshotChartBase(cfg);
  sandbox.applyThemeToChartConfig(cfg, 'doughnut'); // Pixel
  assert.equal(cfg.data.datasets[0].backgroundColor[0], '#0f380f');
  assert.match(cfg.options.plugins.tooltip.titleFont.family, /Press Start 2P/);

  const updates = [];
  const instance = {
    data: cfg.data,
    options: cfg.options,
    update: (mode) => updates.push(mode),
    destroy: () => { throw new Error('recolor tidak boleh menghancurkan chart'); }
  };
  sandbox.registerThemeChartInstance('doughnut', instance, base, false);
  sandbox.registerThemeChartInstance('bar', null, null, true);

  cls.remove('theme-pixel'); cls.add('theme-ramp');
  assert.equal(sandbox.recolorThemeCharts('budgeting'), true);
  assert.equal(cfg.data.datasets[0].backgroundColor[0], '#e4f222', 'donat Ramp lime');
  assert.match(cfg.options.plugins.tooltip.titleFont.family, /Inter/);

  cls.remove('theme-ramp'); // Forest generik
  assert.equal(sandbox.recolorThemeCharts('budgeting'), true);
  assert.equal(cfg.data.datasets[0].backgroundColor[0], '#176B4D', 'brand Forest pulih');
  assert.ok(!cfg.data.datasets[0].backgroundColor.includes('#0f380f'), 'tidak ada sisa Pixel');
  assert.ok(!cfg.data.datasets[0].backgroundColor.includes('#e4f222'), 'tidak ada sisa Ramp');
  assert.match(cfg.options.plugins.tooltip.titleFont.family, /Inter/);
  assert.equal(cfg.options.plugins.legend.labels.usePointStyle, undefined, 'jejak legenda Pixel dibersihkan');
  assert.deepEqual(updates, [undefined, undefined],
    "update() biasa (bukan 'none' — canvas batang basi) dengan animation=false sesaat");

  // View yang grafiknya belum pernah dibuat -> render penuh.
  assert.equal(sandbox.recolorThemeCharts('dashboard'), false);
  assert.equal(sandbox.recolorThemeCharts('aset'), false);
});

function loadShell(extra = {}) {
  const cls = classListStub();
  const store = new Map();
  const sandbox = {
    document: {
      documentElement: { classList: cls },
      querySelectorAll: () => [],
      getElementById: () => null,
      addEventListener: () => {},
      fonts: { load: () => Promise.resolve([]) }
    },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v))
    },
    isDataReady: true,
    console,
    __rafQueue: [],
    requestAnimationFrame: (cb) => { sandbox.__rafQueue.push(cb); },
    ...extra
  };
  sandbox.window = sandbox;
  sandbox.__flushRaf = () => { sandbox.__rafQueue.splice(0).forEach((cb) => cb()); };
  sandbox.__cls = cls;
  vm.runInNewContext(uiShell, sandbox);
  return sandbox;
}

test('P1 brand cache: getComputedStyle sekali per tema, bukan per grafik', () => {
  let reads = 0;
  const sandbox = loadShell({
    getComputedStyle: () => {
      reads += 1;
      return { getPropertyValue: (name) => (name === '--color-brand' ? ' #176B4D ' : ' #F5F7F5 ') };
    }
  });
  assert.equal(sandbox.mkBrandColor('#000'), '#176B4D');
  assert.equal(sandbox.mkBrandColor('#000'), '#176B4D');
  assert.equal(sandbox.mkThemeToken('--mk-surface-canvas'), '#F5F7F5');
  assert.equal(sandbox.mkThemeToken('--mk-surface-canvas'), '#F5F7F5');
  assert.equal(reads, 2, 'satu baca per token per tema');
  sandbox.__cls.add('theme-pink');
  assert.equal(sandbox.mkBrandColor('#000'), '#176B4D');
  assert.equal(reads, 3, 'ganti tema membaca ulang sekali');
});

test('P1 rAF coalesce: klik tema beruntun hanya kerja terakhir yang jalan', () => {
  const sandbox = loadShell();
  const recolored = [];
  sandbox.recolorThemeCharts = (view) => { recolored.push(view); return true; };
  sandbox.renderDashTrendSparkline = () => { throw new Error('recolor sukses tidak boleh render penuh'); };
  sandbox.setTheme('theme-pink');
  sandbox.setTheme('theme-blue');
  sandbox.setTheme('theme-ramp');
  assert.deepEqual(recolored, [], 'kerja grafik menunggu rAF, klik tidak terblokir');
  sandbox.__flushRaf();
  assert.deepEqual(recolored, ['dashboard'], 'hanya tema terakhir yang dikerjakan sekali');
});

test('P1 warmup aset tema idle: font Pixel/VT323/Plus Jakarta dimuat sebelum klik', () => {
  const loaded = [];
  let idleCb = null;
  const sandbox = loadShell({
    requestIdleCallback: (cb) => { idleCb = cb; }
  });
  sandbox.document.fonts = { load: (f) => { loaded.push(f); return Promise.resolve([]); } };
  sandbox.scheduleThemeAssetWarmup();
  sandbox.scheduleThemeAssetWarmup();
  assert.deepEqual(loaded, [], 'tidak memblokir boot: menunggu idle');
  idleCb();
  assert.equal(loaded.length, 3);
  assert.match(loaded.join(' '), /Press Start 2P/);
  assert.match(loaded.join(' '), /VT323/);
  assert.match(loaded.join(' '), /Plus Jakarta Sans/);
});

test('S1 warmup backsound gagal: janji dikosongkan, tidak mengunci se-sesi', async () => {
  let idleCb = null;
  const sandbox = loadShell({
    requestIdleCallback: (cb) => { idleCb = cb; },
    fetch: () => Promise.resolve({ ok: false })
  });
  sandbox.scheduleThemeAssetWarmup();
  idleCb();
  assert.ok(sandbox.__mkPixelBgmDataPromise, 'janji pemanasan terpasang saat fetch jalan');
  await sandbox.__mkPixelBgmDataPromise;
  assert.equal(sandbox.__mkPixelBgmDataPromise, null,
    'gagal pemanasan mengosongkan janji supaya klik Pixel fetch biasa (fallback loadBuffer)');
});

test('P1/P2 CSS: transisi tanpa button, native mati, blur histori native mati, :has tinggal Swal', () => {
  // Restrukturisasi tema 16 Des 2026: mk-theme-anim dihapus total,
  // diganti ganti tema atomik .mk-theme-switching (transisi mati
  // selama jendela ganti tema, di web maupun native).
  assert.doesNotMatch(styles, /\.mk-theme-anim[ ,{]/);
  assert.match(styles, /html\.mk-theme-switching \*/);
  assert.match(styles, /\.mk-native-app \.mk-histori-day\{[^}]*backdrop-filter:none/);
  assert.match(styles, /html\.dark\.mk-native-app \.mk-histori-day\{background-color:#0f172a\}/);
  // Web tetap blur: class Tailwind backdrop-blur-sm di markup histori tidak dihapus.
  const dash = fs.readFileSync('web/ui-dashboard.js', 'utf8');
  assert.match(dash, /mk-histori-day[^"]*backdrop-blur-sm/);
  const hasLines = styles.split('\n').filter((l) => l.includes(':has('));
  assert.ok(hasLines.length > 0 && hasLines.every((l) => l.includes('.swal2')),
    ':has mahal (wallet/auth/details/body) sudah jadi class, tersisa :has kecil di dalam popup Swal: ' + hasLines.join(' | '));
  assert.match(styles, /\.mk-wallet-row-nonprimary/);
  assert.match(styles, /\.theme-pixel \.mk-auth-card/);
  assert.match(styles, /body\.mk-auth-open/);
  assert.match(styles, /\.mk-panel-open-details/);
  // Animasi GPU saja: bar tour scaleX, bukan transition width.
  assert.doesNotMatch(styles, /transition: width/);
  assert.match(styles, /\.mk-tour-bar-fill \{[^}]*transform: scaleX\(var\(--mk-tour-fill/);
  const analytics = fs.readFileSync('web/ui-feat-analytics.js', 'utf8');
  assert.doesNotMatch(analytics, /transition-\[width\]/);
});

test('P3 cron subtitle dinamis {n}, bukan 6 terkunci', () => {
  assert.match(i18n, /'adm\.cron_subtitle': 'Status \{n\} job terjadwal/);
  assert.match(i18n, /'adm\.cron_subtitle': 'Status of \{n\} scheduled jobs/);
  assert.doesNotMatch(i18n, /cron_subtitle': 'Status (of )?6/);
  const adminHtml = fs.readFileSync('src/admin.html', 'utf8');
  assert.match(adminHtml, /id="adm-cron-subtitle"[^>]*data-i18n-n="5"/);
  const uiAdmin = fs.readFileSync('web/ui-admin.js', 'utf8');
  assert.match(uiAdmin, /subtitle\.dataset\.i18nN = String\(safeRows\.length\)/);
  // Tabel server terakhir: 5 job (migrasi reminder_deliveries).
  const migration = fs.readFileSync('supabase/migrations/20261210020000_reminder_deliveries.sql', 'utf8');
  const jobs = migration.match(/\(\d, '[a-z-]+',/g) || [];
  assert.equal(jobs.length, 5);
});

test('P4 label budget EN sama definisi ID + kunci proyeksi dua bahasa', () => {
  assert.match(i18n, /'dash\.budget_safe': 'Budget terpakai s\.d\. sekarang'/);
  assert.match(i18n, /'dash\.budget_safe': 'Budget used so far'/);
  assert.doesNotMatch(i18n, /Budget is safe/);
  assert.match(i18n, /'dash\.budget_projected': 'proyeksi akhir siklus'/);
  assert.match(i18n, /'dash\.budget_projected': 'projected by cycle end'/);
  // Aria strip memuat status + proyeksi yang sama dengan baris
  // status terlihat, bukan hanya persen terpakai.
  const dash = fs.readFileSync('web/ui-dashboard.js', 'utf8');
  assert.match(dash, /const ariaText = mainText \+ ' · ' \+ statusLine;/);
  assert.match(dash, /aria-label="\$\{escapeHtmlJS\(ariaText\)\} — /);
});

test('P4 strip: terpakai 40% tapi proyeksi 120% -> status over (definisi kartu Budgeting)', () => {
  const uiBudget = fs.readFileSync('web/ui-budget.js', 'utf8');
  const sandbox = {
    console,
    DB: { budgets: [], transactions: [], payrollDay: 1 },
    localToday: () => '2026-12-16',
    t: (k) => ({ 'budget.aman': 'Aman', 'budget.warning': 'Mendekati', 'budget.over': 'Over' })[k] || k,
    FinanceAnalysis: {
      summarizePeriod: () => ({
        rows: [{ plan: 1000000, actual: 400000, percent: 40 }],
        actualTotal: 400000,
        budgetTotal: 1000000
      }),
      computeCycleForecast: () => ({
        isCurrentCycle: true, projectedExpense: 1200000, status: 'over'
      })
    }
  };
  sandbox.window = sandbox;
  vm.runInNewContext(uiBudget, sandbox);
  const info = sandbox.computeBudgetStripInfo('2026-12');
  assert.equal(info.pct, 40, 'persen utama tetap terpakai s.d. sekarang');
  assert.equal(info.projectedPct, 120);
  assert.equal(info.usedStatus, 'safe');
  assert.equal(info.status, 'over', 'status mengikuti proyeksi, tidak bilang aman');
  assert.equal(info.statusText, 'Over');
  assert.match(info.progressClass, /rose/);

  // Siklus selesai: tidak ada proyeksi, status dari terpakai saja.
  sandbox.FinanceAnalysis.computeCycleForecast = () => ({
    isCurrentCycle: false, projectedExpense: 400000, status: 'completed'
  });
  const done = sandbox.computeBudgetStripInfo('2026-11');
  assert.equal(done.projectedPct, null);
  assert.equal(done.status, 'safe');
});
