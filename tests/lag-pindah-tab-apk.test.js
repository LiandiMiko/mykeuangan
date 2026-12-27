// Lag pindah tab cepat di APK (27 Des 2026, keluhan Liandi: Dashboard ->
// Histori -> Budgeting delay; web v3.24.4 lancar). Profil Chrome CPU 6x,
// HP 390x844, seed 5.000: switchView memaksa hitung gaya/tata letak view
// baru berkali-kali (getAnimations per elemen, focus, pushState,
// scrollTo sesudah unhide, getBoundingClientRect + innerWidth nav) dan
// stagger 12 kartu membangunkan kartu content-visibility: auto. Tes ini
// mengunci perbaikannya supaya tidak kembali diam-diam.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const shell = fs.readFileSync('web/ui-shell.js', 'utf8');
const motion = fs.readFileSync('web/ui-motion.js', 'utf8');
const styles = fs.readFileSync('src/styles.html', 'utf8');

function switchViewBody() {
  const start = shell.indexOf('function switchView(id)');
  return shell.slice(start, shell.indexOf('\n  }\n', start));
}

test('view tersembunyi: content-visibility hidden, bukan display none', () => {
  assert.match(styles, /\.view-section\.hide \{\s*display: block !important;\s*content-visibility: hidden;\s*height: 0;/);
  assert.match(styles, /\.view-section\.hide \{[^}]*pointer-events: none;/);
});

test('switchView: gulir ke atas sebelum view ditukar, URL + fokus sesudah frame pertama', () => {
  const body = switchViewBody();
  const scroll = body.indexOf("window.scrollTo({ top: 0, behavior: 'auto' })");
  const hide = body.indexOf("el.classList.add('hide')");
  assert.ok(scroll > -1 && hide > scroll, 'scrollTo sebelum tukar view');
  assert.equal((body.match(/window\.scrollTo\(/g) || []).length, 1, 'scrollTo sekali saja');
  const deferred = body.slice(body.indexOf('afterFirstPaint(() => {'));
  assert.match(deferred, /history\.pushState\(\{ mkView: id \}/);
  assert.match(deferred, /heading\.focus\(\{ preventScroll: true \}\)/);
  assert.match(deferred, /if \(activeViewId\(\) !== id\) return;/, 'ganti tab cepat tidak menumpuk entri URL');
  assert.match(shell, /function afterFirstPaint\(fn\) \{[\s\S]*?requestAnimationFrame\(\(\) => root\.setTimeout\(fn, 0\)\)/);
});

test('ui-motion: tidak memanggil getAnimations, posisi nav di-cache tanpa innerWidth', () => {
  const code = motion.replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(code, /getAnimations\(/);
  assert.match(code, /lastMotion\.set\(el, anim\)/);
  const nav = code.slice(code.indexOf('function slideNavIndicator'), code.indexOf('root.mkMotion = {'));
  assert.doesNotMatch(nav, /innerWidth/);
  assert.match(nav, /navOffsets\[key\] = x/);
  assert.match(nav, /addEventListener\('resize', function \(\) \{ navOffsets = \{\};/);
});

test('slideNavIndicator membaca posisi sekali per tab lalu memakai cache', () => {
  let rectReads = 0;
  const icon = (key, left) => ({
    getBoundingClientRect: () => { rectReads++; return { left, width: 56 }; },
    closest: () => ({ getAttribute: () => key })
  });
  const icons = { dashboard: icon('dashboard', 10), histori: icon('histori', 90) };
  let active = icons.dashboard;
  const indicator = { style: {}, classList: { add() {}, remove() {}, contains: () => false } };
  const nav = {
    getBoundingClientRect: () => { rectReads++; return { left: 0, width: 390 }; },
    querySelector: (sel) => (sel === '.mk-nav-indicator' ? indicator : active)
  };
  const sandbox = { console, document: { getElementById: () => nav }, addEventListener() {}, matchMedia: () => ({ matches: false }) };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(motion, sandbox);
  sandbox.mkMotion.slideNavIndicator(true);
  active = icons.histori;
  sandbox.mkMotion.slideNavIndicator(true);
  const firstReads = rectReads;
  active = icons.dashboard;
  sandbox.mkMotion.slideNavIndicator(true);
  active = icons.histori;
  sandbox.mkMotion.slideNavIndicator(true);
  assert.equal(rectReads, firstReads, 'pindah tab berikutnya tidak membaca tata letak lagi');
  assert.equal(indicator.style.transform, 'translateX(90px)');
});
