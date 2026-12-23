// Kontrak microinteraction + loading berlogo 23 Des 2026.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('overlay loading berlogo ada, non-blokir, detail label', () => {
  const index = read('src/Index.html');
  assert.match(index, /id="mkBrandLoading"/);
  assert.match(index, /mk-load-coin/);
  assert.match(index, /data-mk-loading-label/);
  assert.match(index, /data-mk-loading-detail/);
  const css = read('src/styles.html');
  assert.match(css, /\.mk-brand-loading \{[^}]*pointer-events: none/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{\s*\.mk-nav-indicator/);
});

test('ganti tema: watch ambang sesudah tema atomik, aksi instan tidak ditahan', () => {
  const shell = read('web/ui-shell.js');
  assert.match(shell, /watchThemeWork\('Mengganti tema…', 'Mewarnai ulang grafik tema '/);
  assert.doesNotMatch(shell, /showBrandLoading\('Mengganti tema…'/);
  const motion = read('web/ui-motion.js');
  assert.match(motion, /BRAND_LOADING_THRESHOLD_MS = 140/);
  assert.match(motion, /BRAND_LOADING_FAILSAFE_MS = 15000/);
});

test('ganti akun: login/logout/auth-change menampilkan loading tahan', () => {
  const auth = read('web/supabase-auth.js');
  assert.match(auth, /showBrandLoading\('Masuk ke akunmu…', '[^']+', true\)/);
  assert.match(auth, /showBrandLoading\('Mengganti akun…', '[^']+', true\)/);
  assert.match(auth, /hideBrandLoading\(\)/);
});

test('indikator nav transform-only, tanpa animasi layout', () => {
  const motion = read('web/ui-motion.js');
  assert.match(motion, /translateX\(' \+ Math\.round\(x\) \+ 'px\)/);
  assert.doesNotMatch(motion, /indicator\.style\.(left|width)/);
  const css = read('src/styles.html');
  assert.match(css, /\.mk-nav-indicator \{[^}]*transition: transform/);
  assert.match(read('src/Index.html'), /class="mk-nav-indicator"/);
  assert.match(read('web/ui-pro-hooks.js'), /slideNavIndicator\(true\)/);
});

test('perilaku: hold punya failsafe, veil tidak menimpa hold, reduced-motion tanpa veil', () => {
  const vm = require('node:vm');
  const timers = [];
  const classes = new Set(['hide']);
  const el = {
    classList: {
      add: (c) => classes.add(c), remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c), toggle: () => {}
    },
    setAttribute: () => {}, querySelector: () => null
  };
  const sandbox = {
    console, localStorage: { getItem: () => 'id' },
    document: {
      hidden: false, documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      getElementById: () => el, addEventListener: () => {}
    },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (fn) => fn(),
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {}, addEventListener: () => {}
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-motion.js'), sandbox);
  assert.equal(sandbox.mkMotion.showBrandLoading('Mengganti akun…', '', true), true);
  assert.equal(timers.at(-1).ms, 15000, 'hold wajib failsafe 15 detik');
  assert.equal(sandbox.mkMotion.showBrandLoading('Mengganti tema…', '', false), false,
    'watch tema tidak boleh menimpa hold akun');
  timers.at(-1).fn();
  assert.equal(classes.has('mk-brand-loading-open'), false, 'failsafe menyembunyikan');
});
