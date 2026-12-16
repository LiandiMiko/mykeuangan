// Tambal lag putaran 2 langkah 1 (v3.22.2) — paint/scroll native.
// Mengunci: (1) backdrop-blur header+bottom nav mati HANYA di native
// Capacitor (.mk-native-app), web tetap blur; warna latar tidak diubah
// aturan ini (sudah opak var(--mk-surface-card) per tema); (2) animasi
// infinite Pixel/shimmer pause saat scroll + halaman tersembunyi,
// lanjut sesudah debounce; (3) content-visibility panel panjang,
// view form dikecualikan (bilah Simpan sticky).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const stylesHtml = fs.readFileSync('src/styles.html', 'utf8');
const indexHtml = fs.readFileSync('src/Index.html', 'utf8');
const blockStart = stylesHtml.indexOf('Tambal lag putaran 2 langkah 1');
assert.ok(blockStart >= 0, 'blok tambal lag 2 langkah 1 tidak ditemukan');
const block = stylesHtml.slice(blockStart);

test('native-only: blur header+nav mati hanya di bawah .mk-native-app', () => {
  assert.match(block, /\.mk-native-app #appHeader,\s*\.mk-native-app #mobileBottomNav \{\s*backdrop-filter: none;\s*-webkit-backdrop-filter: none;\s*\}/);
  // Tidak ada aturan blur-mati tanpa gerbang native di blok ini:
  // setiap kemunculan #appHeader/#mobileBottomNav wajib berawalan
  // .mk-native-app (web tidak berubah).
  for (const m of block.matchAll(/(.{24})#(appHeader|mobileBottomNav)/g)) {
    assert.ok(m[1].includes('.mk-native-app'), `selektor tanpa gerbang native: …${m[1]}#${m[2]}`);
  }
  // Aturan ini tidak menyentuh warna: latar opak per tema yang sudah
  // ada (var(--mk-surface-card)) tetap satu-satunya penentu warna.
  // P2 16 Des: satu-satunya background di blok ini adalah latar
  // opak header tanggal Histori native (.mk-histori-day) pengganti
  // blur-nya; header/nav tetap tidak disentuh warnanya.
  const bgLines = block.split('\n').filter((l) => /background/.test(l) && !l.trim().startsWith('/*') && !l.trim().startsWith('*'));
  assert.ok(bgLines.every((l) => /mk-histori-day|background-color:#(ffffff|0f172a)/.test(l)),
    'background tak terduga di blok native: ' + bgLines.join(' | '));
  assert.match(stylesHtml, /:is\(#appHeader, #sidebar, #mobileBottomNav\) \{\s*background-color: var\(--mk-surface-card\);/);
  // Web tetap blur: class Tailwind-nya masih di markup header + nav.
  assert.equal((indexHtml.match(/backdrop-blur-md/g) || []).length >= 2, true);
});

test('content-visibility panel panjang, form dikecualikan', () => {
  assert.match(block, /\.view-section:not\(#view-form-transaction\) > \*,\s*#view-settings > div > \* \{\s*content-visibility: auto;\s*contain-intrinsic-size: auto 420px;\s*\}/);
});

test('dropdown details terbuka tidak ditimpa panel berikutnya', () => {
  // Regresi E2E backup 10 Des: stacking context content-visibility
  // mengurung dropdown z-30 menu Ekspor Laporan di bawah panel
  // sesudahnya. Panel berisi details[open] (class .mk-panel-open-details dari listener toggle ui-shell, P1) wajib lepas containment
  // + terangkat z-index-nya.
  assert.match(block, /\.view-section:not\(#view-form-transaction\) > \*\.mk-panel-open-details,\s*#view-settings > div > \*\.mk-panel-open-details \{\s*content-visibility: visible;\s*position: relative;\s*z-index: 40;\s*\}/);
});

test('pause animasi infinite saat scroll/hidden, tanpa menghidupkan animasi', () => {
  for (const sel of [
    'html.theme-pixel.mk-scrolling::after',
    'html.theme-pixel.mk-page-hidden::after',
    'html.mk-scrolling #dashTitle::after',
    'html.mk-scrolling .mk-empty-icon',
    'html.mk-scrolling .mk-cycle-fill::after',
    'html.mk-page-hidden .mk-cycle-fill::after'
  ]) {
    assert.ok(block.includes(sel), `selektor pause hilang: ${sel}`);
  }
  assert.match(block, /animation-play-state: paused !important;/);
  // Hanya play-state: tidak ada `animation:` baru yang bisa menembus
  // prefers-reduced-motion.
  assert.ok(!/(?<!-)animation:/.test(block), 'blok pause tidak boleh memasang animation baru');
});

function loadMotion() {
  const classes = new Set();
  const listeners = {};
  const docListeners = {};
  const timers = [];
  const sandbox = {
    console,
    document: {
      hidden: false,
      documentElement: {
        classList: {
          add: (c) => classes.add(c),
          remove: (c) => classes.delete(c),
          toggle: (c, force) => { if (force) classes.add(c); else classes.delete(c); },
          contains: (c) => classes.has(c)
        }
      },
      addEventListener: (type, fn) => { docListeners[type] = fn; }
    },
    addEventListener: (type, fn, opts) => { listeners[type] = { fn, opts }; },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].fn = null; },
    matchMedia: () => ({ matches: false })
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/ui-motion.js', 'utf8'), sandbox);
  return { sandbox, classes, listeners, docListeners, timers };
}

test('ui-motion: scroll passive+capture memasang mk-scrolling, debounce 150ms melepas', () => {
  const { classes, listeners, timers } = loadMotion();
  assert.ok(listeners.scroll, 'listener scroll tidak terpasang');
  assert.deepEqual(
    { passive: listeners.scroll.opts.passive, capture: listeners.scroll.opts.capture },
    { passive: true, capture: true });
  listeners.scroll.fn();
  assert.equal(classes.has('mk-scrolling'), true);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 150);
  // Scroll berlanjut: timer lama dibatalkan, class tetap.
  listeners.scroll.fn();
  assert.equal(timers[0].fn, null, 'timer lama harus dibatalkan');
  assert.equal(classes.has('mk-scrolling'), true);
  // Scroll berhenti: timer terakhir melepas class (animasi lanjut).
  timers[1].fn();
  assert.equal(classes.has('mk-scrolling'), false);
});

test('ui-motion: visibilitychange menyinkronkan mk-page-hidden', () => {
  const { sandbox, classes, docListeners } = loadMotion();
  assert.ok(docListeners.visibilitychange, 'listener visibilitychange tidak terpasang');
  sandbox.document.hidden = true;
  docListeners.visibilitychange();
  assert.equal(classes.has('mk-page-hidden'), true);
  sandbox.document.hidden = false;
  docListeners.visibilitychange();
  assert.equal(classes.has('mk-page-hidden'), false);
});
