// Audit lag 23 Des 2026: kunci regresi render dobel pindah tab,
// renderAll mode gelap, veil tema lama, dan timer per-renderAll.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('switchView hanya gambar ulang bila modul lazy benar-benar pending', () => {
  const shell = read('web/ui-shell.js');
  assert.match(shell, /lazyModulesPending/);
  assert.match(shell, /if \(!lazyModulesPending && ok\)/);
});

test('toggleDarkMode tidak renderAll, hanya recolor grafik', () => {
  const shell = read('web/ui-shell.js');
  const body = shell.slice(shell.indexOf('function toggleDarkMode()'), shell.indexOf('function toggleSidebar()'));
  assert.doesNotMatch(body.replace(/\/\/[^\n]*/g, ''), /renderAll\(\)/);
  assert.match(body, /recolorThemeCharts/);
});

test('loading tema ambang 140ms (bukan veil tetap) dan masuk tab satu lapisan', () => {
  const motion = read('web/ui-motion.js');
  assert.match(motion, /BRAND_LOADING_THRESHOLD_MS = 140/);
  assert.doesNotMatch(motion, /hold \? 15000 : 180/);
  // Lag pindah tab APK 27 Des 2026: stagger 12 anak (240ms, i*18)
  // diganti geser satu lapisan section lewat --mk-enter-shift.
  assert.match(motion, /var ENTER_SHIFT_PX = 16;/);
  assert.doesNotMatch(motion, /duration: 240, delay: i \* 18/);
});

test('timer cek update + onboarding sekali per sesi', () => {
  const hooks = read('web/ui-feat-hooks.js');
  assert.match(hooks, /__mkUpdateCheckScheduled/);
  assert.match(hooks, /__mkOnboardingCheckScheduled/);
});

test('prewarm tidak menyela interaksi baru', () => {
  const shell = read('web/ui-shell.js');
  assert.match(shell, /__mkLastInteractionAt/);
  assert.match(shell, /justInteracted/);
});
