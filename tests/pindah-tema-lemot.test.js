/* Pindah tema lemot (laporan Liandi 16 Des 2026, v3.24.0).
   Ukur HP390 throttle 4x seed 5.000: setTheme sinkron median
   298-478 ms. Akar: (1) setTheme ui-shell menggambar ulang kelima
   grafik + alokasi tanpa peduli view aktif (renderBudgetCharts
   ±228 ms/ganti walau panel budgeting tersembunyi), (2) wrapper
   setTheme ui-feat-hooks menggambar budget+networth sekali lagi.
   Kontrak baru: hanya grafik view aktif digambar sekarang, view
   grafik lain ditandai kotor (digambar switchView saat dibuka,
   sebelum paint — regresi tooltip Pixel 6 Des tetap tertutup);
   tanpa registry malas perilaku lama (gambar semua). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const uiShellJs = fs.readFileSync('web/ui-shell.js', 'utf8');
const uiFeatHooksJs = fs.readFileSync('web/ui-feat-hooks.js', 'utf8');

function makeSandbox() {
  const classSet = new Set();
  const store = new Map();
  const sandbox = {
    document: {
      documentElement: {
        classList: {
          add: (...c) => c.forEach((x) => classSet.add(x)),
          remove: (...c) => c.forEach((x) => classSet.delete(x)),
          toggle: (c, force) => (force ? classSet.add(c) : classSet.delete(c)),
          contains: (c) => classSet.has(c)
        }
      },
      querySelectorAll: () => [],
      getElementById: () => null,
      addEventListener: () => {}
    },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v))
    },
    isDataReady: true,
    console,
    // P1: kerja grafik dijadwalkan rAF — antrean manual supaya tes
    // bisa flush deterministik (klik beruntun di-coalesce).
    __rafQueue: [],
    requestAnimationFrame: (cb) => { sandbox.__rafQueue.push(cb); return sandbox.__rafQueue.length; }
  };
  sandbox.__flushRaf = () => { sandbox.__rafQueue.splice(0).forEach((cb) => cb()); };
  sandbox.window = sandbox;
  vm.runInNewContext(uiShellJs, sandbox);
  const calls = { portfolio: 0, budget: 0, networth: 0, sparkline: 0, allocation: 0 };
  sandbox.renderPortfolioChart = () => { calls.portfolio++; };
  sandbox.renderBudgetCharts = () => { calls.budget++; };
  sandbox.renderNetWorthChart = () => { calls.networth++; };
  sandbox.renderDashTrendSparkline = () => { calls.sparkline++; };
  sandbox.renderAssetAllocation = () => { calls.allocation++; };
  return { sandbox, calls };
}

test('pindah-tema: dashboard aktif — hanya sparkline sekarang, budgeting+aset kotor', () => {
  const { sandbox, calls } = makeSandbox();
  for (const theme of ['', 'theme-pink', 'theme-blue', 'theme-pixel', 'theme-ramp']) {
    sandbox.setTheme(theme);
    sandbox.__flushRaf();
  }
  assert.deepEqual(calls, { portfolio: 0, budget: 0, networth: 0, sparkline: 5, allocation: 0 },
    'panel tersembunyi tidak boleh digambar ulang saat ganti tema');
  assert.equal(sandbox.mkLazyRender.isDirty('budgeting'), true);
  assert.equal(sandbox.mkLazyRender.isDirty('aset'), true);
  assert.equal(sandbox.mkLazyRender.isDirty('dashboard'), true,
    'dashboard kotor bawaan awal tidak dibersihkan setTheme (render sparkline bukan render panel)');
});

test('pindah-tema: tanpa registry malas — perilaku lama gambar semua (muat parsial)', () => {
  const { sandbox, calls } = makeSandbox();
  sandbox.mkLazyRender = undefined;
  sandbox.setTheme('theme-pixel');
  sandbox.__flushRaf();
  assert.deepEqual(calls, { portfolio: 1, budget: 1, networth: 1, sparkline: 1, allocation: 1 });
});

test('pindah-tema: wrapper dobel ui-feat-hooks tidak kembali', () => {
  assert.doesNotMatch(uiFeatHooksJs, /_origSetTheme/,
    'ui-feat-hooks tidak boleh membungkus setTheme lagi (render grafik dobel)');
  assert.doesNotMatch(uiFeatHooksJs, /root\.setTheme\s*=/);
});

test('pindah-tema: wiring ui-shell — peta grafik per view + markDirty, bukan renderAll', () => {
  const src = uiShellJs.slice(uiShellJs.indexOf('function setTheme(t) {'), uiShellJs.indexOf('function toggleDarkMode()'));
  assert.match(src, /chartViews/);
  assert.match(src, /mkLazyRender\.markDirty\(view\)/);
  assert.match(src, /activeViewId\(\)/);
  assert.doesNotMatch(src.replace(/\/\*[\s\S]*?\*\//g, ''), /renderAll\(\)/);
});
