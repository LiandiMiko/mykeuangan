/* Restrukturisasi tema (16 Des 2026, laporan Liandi: v3.24.1 masih
   lemot di HP fisik). Diagnosis terukur HP390 throttle 4x seed
   5.000: sinkron setTheme 1-58 ms tetapi paint 212-1.059 ms,
   RecalcStyle 348-560 ms, 34-110 transisi warna berjalan serentak
   (mk-theme-anim 380 ms + transisi global tombol/tautan +
   transition-colors). Isolasi: tanpa transisi RecalcStyle Ramp
   689 -> 329 ms; view tersembunyi dikosongkan tidak menolong.
   Kontrak baru: ganti tema/gelap ATOMIK (.mk-theme-switching
   mematikan semua transisi selama dua frame), transisi interaksi
   global hanya transform/opacity, blur header/nav mati di HP,
   animasi pause saat halaman tersembunyi, tema sama tidak
   me-recalc/ mewarnai ulang grafik. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const shell = fs.readFileSync('web/ui-shell.js', 'utf8');
const styles = fs.readFileSync('src/styles.html', 'utf8');

test('restrukturisasi: ganti tema atomik, mk-theme-anim hilang', () => {
  assert.match(shell, /beginAtomicThemeSwitch/);
  assert.match(shell, /classList\.add\('mk-theme-switching'\)/);
  assert.doesNotMatch(shell, /classList\.add\('mk-theme-anim'\)/);
  assert.doesNotMatch(styles, /\.mk-theme-anim[ ,{]/);
  assert.match(styles, /html\.mk-theme-switching \*,[\s\S]*?transition: none !important/);
  // toggleDarkMode ikut atomik.
  assert.match(shell, /function toggleDarkModeWork\(\) \{\s*\n\s*\/\/[^\n]*\n\s*beginAtomicThemeSwitch\(\)/);
});

test('restrukturisasi: transisi global hanya transform/opacity', () => {
  assert.doesNotMatch(styles, /transition-property: color, background-color/);
  assert.doesNotMatch(styles, /transition-property: transform, background-color/);
  assert.match(styles, /transition-property: opacity, transform;/);
  assert.match(styles, /transition-property: transform, opacity;/);
});

test('restrukturisasi: blur HP mati, animasi pause saat tersembunyi, panel di-contain', () => {
  assert.match(styles, /@media \(max-width:1023px\)\{\s*\n\s*#appHeader,#mobileBottomNav\{\s*\n\s*backdrop-filter:none;/);
  assert.match(styles, /html\.mk-page-hidden \*,[\s\S]*?animation-play-state:paused !important;/);
  assert.match(styles, /\.view-section:not\(\.hide\) > \*\{\s*\n\s*contain:layout style;/);
  assert.match(styles, /\.mk-panel-open-details\{\s*\n\s*contain:none;/);
});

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
    __rafQueue: [],
    requestAnimationFrame: (cb) => { sandbox.__rafQueue.push(cb); return sandbox.__rafQueue.length; }
  };
  sandbox.__flushRaf = () => { sandbox.__rafQueue.splice(0).forEach((cb) => cb()); };
  sandbox.window = sandbox;
  vm.runInNewContext(shell, sandbox);
  return { sandbox, classSet };
}

test('restrukturisasi: tema sama tidak mewarnai ulang grafik, tema beda atomik', () => {
  const { sandbox, classSet } = makeSandbox();
  let sparkline = 0;
  sandbox.renderDashTrendSparkline = () => { sparkline++; };
  sandbox.setTheme('theme-pixel');
  assert.equal(classSet.has('mk-theme-switching'), true, 'jendela atomik terbuka saat ganti tema');
  sandbox.__flushRaf(); sandbox.__flushRaf(); sandbox.__flushRaf();
  assert.equal(classSet.has('mk-theme-switching'), false, 'jendela atomik tertutup sesudah dua frame');
  assert.equal(sparkline, 1);
  // Klik ulang tema aktif: nol kerja grafik, nol jendela atomik.
  sandbox.setTheme('theme-pixel');
  assert.equal(classSet.has('mk-theme-switching'), false);
  sandbox.__flushRaf(); sandbox.__flushRaf();
  assert.equal(sparkline, 1, 'tema sama tidak boleh mewarnai ulang grafik');
  // Pindah tema lain tetap bekerja.
  sandbox.setTheme('theme-ramp');
  sandbox.__flushRaf(); sandbox.__flushRaf(); sandbox.__flushRaf();
  assert.equal(sparkline, 2);
  assert.equal(classSet.has('theme-ramp'), true);
  assert.equal(classSet.has('theme-pixel'), false);
});
