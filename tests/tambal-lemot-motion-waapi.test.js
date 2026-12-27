// Tambal lemot v3.22.1 langkah 1 — animasi masuk/stagger/fillBars
// GSAP -> WAAPI (diagnosis 10 Des 2026: gsap.fromTo 12 elemen 511 ms
// sinkron @CPU throttle 4x vs WAAPI 11 ms). Mengunci: el.animate
// terpanggil dengan durasi/stagger/arah lama tanpa scale, reduced-
// motion mematikan semua, countMoney rAF sampai nilai akhir persis,
// exitItem done() tetap jalan, dan tidak ada GSAP/overwrite:'auto'
// di jalur mana pun ui-motion.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fakeEl(extra) {
  const el = Object.assign({
    nodeType: 1, style: {}, innerText: '', calls: [],
    classList: { contains: () => false, add() {}, remove() {} },
    animate(keyframes, options) {
      const anim = { keyframes, options, id: '', cancelled: false,
        cancel() { this.cancelled = true; if (this.oncancel) this.oncancel(); } };
      el.calls.push(anim);
      return anim;
    },
    getAnimations() { return el.calls.slice(); },
    getAttribute() { return '0.5'; }
  }, extra || {});
  return el;
}

function loadMotion(extra) {
  const sandbox = Object.assign({ console }, extra || {});
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/ui-motion.js', 'utf8'), sandbox);
  return sandbox;
}

function fakeSection(kids) {
  const props = {};
  return { children: kids || [], props, style: { setProperty(k, v) { props[k] = v; } } };
}

test('enterView: section searah navigasi + hanya judul (anak pertama) menyusul (lag pindah tab APK)', () => {
  const { mkMotion } = loadMotion();
  const kids = [fakeEl(), fakeEl(), fakeEl()];
  const section = fakeSection(kids);
  assert.equal(mkMotion.enterView(section, 1), true);
  assert.equal(section.props['--mk-enter-shift'], '24px', 'geser searah navigasi maju');
  assert.equal(kids[0].calls.length, 1, 'judul/kepala halaman menyusul');
  assert.equal(kids[0].calls[0].options.delay, 70);
  assert.match(kids[0].calls[0].keyframes[0].transform, /translateY\(10px\)/);
  kids.slice(1).forEach((el) => assert.equal(el.calls.length, 0, 'kartu lain tidak di-stagger (memaksa render kartu di bawah layar)'));
  const back = fakeSection();
  mkMotion.enterView(back, -1);
  assert.equal(back.props['--mk-enter-shift'], '-24px', 'mundur geser berlawanan');
  const same = fakeSection();
  mkMotion.enterView(same, 0);
  assert.equal(same.props['--mk-enter-shift'], '0px');
  const styles = fs.readFileSync('src/styles.html', 'utf8');
  assert.match(styles, /@keyframes mk-theme-enter \{[\s\S]*?transform: translateX\(var\(--mk-enter-shift, 0px\)\);/);
});

test('waapi: staggerIn + fillBars terdaftar, maks 12/24, delay berurutan', () => {
  const { mkMotion } = loadMotion();
  mkMotion.armUserMotion();
  const rows = Array.from({ length: 15 }, () => fakeEl());
  const container = { querySelectorAll: () => rows };
  assert.equal(mkMotion.staggerIn(container), true);
  assert.equal(rows.filter((r) => r.calls.length).length, 12, 'stagger maks 12 baris');
  assert.equal(rows[3].calls[0].options.delay, 60);
  assert.equal(rows[3].calls[0].options.duration, 240);
  assert.doesNotMatch(JSON.stringify(rows[0].calls[0].keyframes), /scale/, 'scale dibuang dari stagger');

  const bars = Array.from({ length: 30 }, () => fakeEl());
  const barBox = { querySelectorAll: () => bars };
  assert.equal(mkMotion.fillBars(barBox), true);
  assert.equal(bars.filter((b) => b.calls.length).length, 24, 'fillBars maks 24 bar');
  assert.match(bars[0].calls[0].keyframes[0].transform, /scaleX\(0\)/);
  assert.match(bars[0].calls[0].keyframes[1].transform, /scaleX\(0\.5\)/, 'fraksi dari data-fraction');
  assert.equal(bars[0].calls[0].options.duration, 400);
  assert.equal(bars[10].calls[0].options.delay, 200, 'delay mentok di bar ke-8');
});

test('waapi: animasi baru membatalkan mk-motion lama saja, bukan animasi CSS', () => {
  const { mkMotion } = loadMotion();
  const el = fakeEl();
  const cssAnim = { id: '', cancelled: false, cancel() { this.cancelled = true; } };
  el.calls.push(cssAnim);
  mkMotion.pop(el);
  mkMotion.pop(el);
  assert.equal(cssAnim.cancelled, false, 'animasi CSS tema/bar tidak disentuh');
  assert.equal(el.calls[1].cancelled, true, 'mk-motion lama dibatalkan (pengganti overwrite auto)');
  assert.equal(el.calls[2].cancelled, false);
});

test('waapi: reduced-motion mematikan masuk/stagger/fill/count, state akhir tetap terpasang', () => {
  const { mkMotion } = loadMotion({ matchMedia: () => ({ matches: true }) });
  mkMotion.armUserMotion(); // gerbang terbuka, reduced-motion tetap menang
  const kid = fakeEl();
  assert.equal(mkMotion.enterView({ children: [kid] }, 1), false);
  const row = fakeEl();
  assert.equal(mkMotion.staggerIn({ querySelectorAll: () => [row] }), false);
  const bar = fakeEl();
  assert.equal(mkMotion.fillBars({ querySelectorAll: () => [bar] }), false);
  assert.equal(mkMotion.countMoney(fakeEl(), 0, 100, String), false);
  assert.equal(kid.calls.length + row.calls.length + bar.calls.length, 0, 'nol el.animate saat reduced-motion');
  const fill = fakeEl();
  assert.equal(mkMotion.cycleRibbon(fill, 0.25), false);
  assert.equal(fill.style.transform, 'scaleX(0.25)', 'pita tetap di state akhir');
  const icon = fakeEl();
  assert.equal(mkMotion.fabSpin(icon, true), false);
  assert.equal(icon.style.transform, 'rotate(45deg)', 'FAB tetap jadi x tanpa animasi');
});

test('waapi: countMoney rAF bergerak dan berhenti di nilai akhir persis', () => {
  const queue = [];
  const { mkMotion } = loadMotion({ requestAnimationFrame: (cb) => queue.push(cb) });
  const el = fakeEl();
  assert.equal(mkMotion.countMoney(el, 0, 1000, (v) => 'Rp' + Math.round(v)), true);
  let now = 0;
  while (queue.length) { const cb = queue.shift(); cb(now); now += 100; }
  assert.equal(el.innerText, 'Rp1000', 'teks akhir persis nilai tujuan');
  // Putaran baru membatalkan putaran lama pada elemen yang sama.
  const el2 = fakeEl();
  mkMotion.countMoney(el2, 0, 500, String);
  mkMotion.countMoney(el2, 0, 900, (v) => 'X' + Math.round(v));
  now = 0;
  while (queue.length) { const cb = queue.shift(); cb(now); now += 100; }
  assert.equal(el2.innerText, 'X900');
});

test('waapi: exitItem done() jalan saat selesai, dibatalkan, dan tanpa WAAPI', () => {
  const { mkMotion } = loadMotion();
  let done = 0;
  const el = fakeEl();
  assert.equal(mkMotion.exitItem(el, () => done++), true);
  el.calls[0].onfinish();
  el.calls[0].onfinish();
  assert.equal(done, 1, 'done tepat sekali');
  const el2 = fakeEl();
  mkMotion.exitItem(el2, () => done++);
  el2.calls[0].cancel();
  assert.equal(done, 2, 'dibatalkan pun done jalan — state tidak digantung animasi');
  assert.equal(mkMotion.exitItem({ style: {} }, () => done++), false);
  assert.equal(done, 3, 'tanpa WAAPI done langsung');
});

test('waapi: tidak ada GSAP / overwrite auto tersisa di jalur motion', () => {
  const motion = fs.readFileSync('web/ui-motion.js', 'utf8');
  assert.doesNotMatch(motion, /root\.gsap|gsap\.(to|fromTo|from)\(/);
  assert.doesNotMatch(motion, /overwrite:\s*['"]auto['"]/);
  for (const f of ['web/ui-shell.js', 'web/ui-dashboard.js', 'web/ui-budget.js', 'web/ui-feat-account.js']) {
    assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /gsap\./i, `${f} tanpa panggilan GSAP`);
  }
});

test('gerbang: stagger/fill diam di render latar, jalan sesudah arm aksi pengguna', () => {
  const { mkMotion } = loadMotion();
  const row = fakeEl();
  const bar = fakeEl();
  // Render latar (sync/perubahan data/timer): belum ada arm.
  assert.equal(mkMotion.userMotionArmed(), false);
  assert.equal(mkMotion.staggerIn({ querySelectorAll: () => [row] }), false, 'stagger latar diam');
  assert.equal(mkMotion.fillBars({ querySelectorAll: () => [bar] }), false, 'fill latar diam');
  assert.equal(row.calls.length + bar.calls.length, 0, 'nol el.animate di render latar');
  // Aksi pengguna (switchView/FAB/ganti periode): arm membuka jendela.
  mkMotion.armUserMotion();
  assert.equal(mkMotion.userMotionArmed(), true);
  assert.equal(mkMotion.staggerIn({ querySelectorAll: () => [row] }), true);
  assert.equal(mkMotion.fillBars({ querySelectorAll: () => [bar] }), true);
  assert.equal(row.calls.length, 1);
  assert.equal(bar.calls.length, 1);
  // Jendela habis -> kembali diam (arm(0) = tutup sekarang).
  mkMotion.armUserMotion(0);
  assert.equal(mkMotion.userMotionArmed(), false);
  assert.equal(mkMotion.staggerIn({ querySelectorAll: () => [row] }), false);
  assert.equal(row.calls.length, 1, 'tidak ada animasi baru sesudah jendela tutup');
});

test('gerbang: enterView/countMoney/pop tidak digerbangi (tab + umpan balik tetap hidup)', () => {
  const queue = [];
  const { mkMotion } = loadMotion({ requestAnimationFrame: (cb) => queue.push(cb) });
  assert.equal(mkMotion.enterView(fakeSection([fakeEl()]), 1), true, 'pindah tab tetap beranimasi');
  assert.equal(mkMotion.pop(fakeEl()), true);
  assert.equal(mkMotion.countMoney(fakeEl(), 0, 10, String), true, 'count hanya saat nilai berubah, tetap jalan');
});

test('gerbang: titik arm hanya di aksi eksplisit, bukan renderAll/refresh latar', () => {
  const shell = fs.readFileSync('web/ui-shell.js', 'utf8');
  const switchIdx = shell.indexOf('function switchView(id)');
  const renderAllIdx = shell.indexOf('function renderAll()');
  const armIdx = shell.indexOf('armUserMotion()');
  assert.ok(armIdx > switchIdx && armIdx < renderAllIdx, 'arm di dalam switchView');
  assert.equal((shell.match(/armUserMotion\(\)/g) || []).length, 1, 'ui-shell arm tepat sekali (switchView)');
  assert.match(shell, /mkMotion\.fillBars\(target\)/, 'bar view tujuan terisi saat pindah tab');
  for (const [file, why] of [
    ['web/ui-feat-account.js', 'buka Catat Kilat'],
    ['web/ui-state.js', 'ganti periode'],
    ['web/ui-budget.js', 'expand budget'],
    ['web/ui-dashboard.js', 'tampil-semua histori']
  ]) {
    assert.match(fs.readFileSync(file, 'utf8'), /armUserMotion\(\)/, `${file} arm saat ${why}`);
  }
  // Jalur latar tidak boleh meng-arm: refresh/sync/timer.
  for (const file of ['web/ui-feat-offline.js', 'web/ui-feat-hooks.js', 'web/ui-pro-hooks.js', 'web/widget-snapshot.js']) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /armUserMotion/, `${file} (latar) tanpa arm`);
  }
});
