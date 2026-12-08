const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Tema Materia v3.22.0 — menu RPG biru terinspirasi materia-ui
// (bruceblay/materia-ui, kode MIT). Audit lisensi: font Reactor7
// CC BY-NC-SA + sprite/SFX/bgm rasa FFVII (merek Square Enix)
// TIDAK dipakai; CSS + SFX sintesis orisinal sendiri. Library
// React 19 tidak dipasang (MyKeuGuech vanilla JS).
// Guard: pemilih tepat 6 (Indigo/Mission tetap dilarang), window
// biru bersih berbingkai ganda tipis + kursor kecil + bar HP/MP
// glossy + Gil dekoratif, kontras AA, SFX
// Materia ikut kontrol bisu/volume/sakelar yang sama, widget
// Materia, versi 3.22.0 ter-pin.

const styles = fs.readFileSync('src/styles.html', 'utf8');
const shell = fs.readFileSync('web/ui-shell.js', 'utf8');
const bgm = fs.readFileSync('web/ui-pixel-bgm.js', 'utf8');

function lum(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

test('materia (0): versi 3.22.0 ter-pin (satu sumber package.json)', () => {
  assert.equal(JSON.parse(fs.readFileSync('package.json', 'utf8')).version, '3.22.0');
});

test('materia (1): pemilih tepat 6 tema, Materia ada, Indigo/Mission tidak hidup lagi', () => {
  for (const file of ['src/Index.html', 'src/settings.html']) {
    const html = fs.readFileSync(file, 'utf8');
    const btns = html.match(/<button[^>]*data-theme-btn="([^"]*)"/g) || [];
    assert.equal(btns.length, 6, `${file} tepat 6 swatch`);
    assert.match(html, /data-theme-btn="theme-materia"/);
    assert.doesNotMatch(html, /data-theme-btn="theme-(indigo|mission)"/);
  }
  assert.match(shell, /DEFAULT_THEMES = \['', 'theme-pink', 'theme-blue', 'theme-pixel', 'theme-ramp', 'theme-materia'\]/);
  assert.match(shell, /'theme-ramp', 'theme-materia'\)/, 'setTheme membersihkan class materia');
});

test('materia (2): window biru bersih ala materia-ui, bukan pixelated ramai', () => {
  // Rombak total 8 Des 22:19 WIB: Liandi menilai versi pixelated
  // "jelek" — yang dikunci sekarang kebersihan menu FFVII asli.
  assert.match(styles, /\.theme-materia \{[\s\S]*?--mt-window: linear-gradient\(180deg, #00009e 0%, #00006e 52%, #00003a 100%\)/);
  assert.match(styles, /html\.theme-materia \.mk-card-surface[\s\S]*?border: 2px solid #dfe6f2/, 'bingkai ganda tipis');
  assert.match(styles, /\.theme-materia \.nav-btn::before[\s\S]*?clip-path: polygon\(0 0, 100% 50%, 0 100%\)/, 'kursor segitiga kecil bersih');
  assert.match(styles, /\.theme-materia \[role="progressbar"\] > span[\s\S]*?linear-gradient\(180deg, #b8ffd0/, 'bar HP/MP glossy bersih');
  assert.match(styles, /\.theme-materia #dash-saldo-aktif::after \{\s*content: " Gil"/);
  assert.match(styles, /prefers-reduced-motion: reduce\) \{\s*\.theme-materia \.nav-btn::before/);
  // Font rapi untuk badan/judul/angka; pixel hanya label Gil kecil.
  assert.match(styles, /\.theme-materia #mainContent[\s\S]*?'Plus Jakarta Sans'/, 'badan/angka font rapi');
  assert.match(styles, /\.theme-materia h1[\s\S]*?'Plus Jakarta Sans'/, 'judul font rapi');
  const block = styles.slice(styles.indexOf('.theme-materia {')).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(block, /Press Start 2P/, 'tidak ada font pixel di judul/label');
  assert.doesNotMatch(block, /repeating-conic-gradient|repeating-linear-gradient/, 'tidak ada dither/scanline/bar bersegmen');
  assert.doesNotMatch(block, /border-radius: 0 !important/, 'tidak ada sudut siku paksa');
  assert.doesNotMatch(block, /text-shadow: [23]px/, 'tidak ada bayangan teks keras');
  assert.equal((block.match(/'VT323'/g) || []).length, 1, 'VT323 hanya label Gil');
  // Tanpa aset pihak ketiga: tidak ada url() eksternal di blok materia.
  assert.doesNotMatch(block, /url\(https?:/);
  assert.doesNotMatch(block, /Reactor7|hand\.png|orb-/i);
});

test('materia (3): kontras teks di atas window lolos WCAG AA', () => {
  // Ujung gradasi paling terang #00009e = kasus terburuk.
  for (const [role, fg] of [['teks', '#FFFFFF'], ['muted', '#C3CDEA'], ['brand-ink', '#8FE3F7'],
    ['sukses', '#63E68A'], ['peringatan', '#FFD94D'], ['bahaya', '#FFA3A3'], ['cyan judul', '#35D3F4']]) {
    assert.ok(contrast(fg, '#00009E') >= 4.5, `${role} ${fg} = ${contrast(fg, '#00009E').toFixed(2)}:1`);
  }
  assert.ok(contrast('#000040', '#35D3F4') >= 4.5, 'chip widget navy di cyan');
});

test('materia (4): SFX sintesis orisinal, lepas dari bisu/slider musik, tema lain diam', () => {
  const sandbox = { console, setTimeout: () => 0, document: { addEventListener: () => {}, getElementById: () => null, visibilityState: 'visible' }, localStorage: { getItem: () => null, setItem: () => {} } };
  sandbox.window = sandbox;
  vm.runInNewContext(bgm, sandbox);
  const pure = sandbox.__mkPixelBgmPure;
  assert.ok(pure.MATERIA_SFX_NOTES.click.notes.length >= 1);
  assert.equal(pure.sfxNotesForTheme('theme-materia'), pure.MATERIA_SFX_NOTES);
  assert.equal(pure.sfxNotesForTheme('theme-pixel'), pure.SFX_NOTES);
  const base = { muted: false, sfxEnabled: true, interacted: true, visible: true, locked: false, ready: true, volume: 30, reducedMotion: false };
  assert.equal(pure.shouldPlaySfx({ ...base, theme: 'theme-materia' }), true);
  assert.equal(pure.shouldPlaySfx({ ...base, theme: 'theme-ramp' }), false);
  assert.equal(pure.shouldPlaySfx({ ...base, theme: 'theme-materia', muted: true, volume: 0 }), true, 'Bisu/slider musik tidak membungkam blip Materia');
  assert.equal(pure.shouldHaptic({ ...base, theme: 'theme-materia' }), true);
  // Backsound Pixel tidak ikut menyala di Materia.
  assert.equal(pure.shouldPlay({ ...base, theme: 'theme-materia' }), false);
});

test('materia (5): widget Materia snapshot-push + drawable bevel', () => {
  const ws = fs.readFileSync('web/widget-snapshot.js', 'utf8');
  assert.match(ws, /WIDGET_THEMES = \['forest', 'pink', 'blue', 'pixel', 'ramp', 'materia'\]/);
  const java = fs.readFileSync('scripts/android-widget/java/MkWidgetProvider.java', 'utf8');
  assert.match(java, /case "materia":/);
  assert.match(java, /mk_widget_bg_materia/);
  assert.match(fs.readFileSync('scripts/android-widget/res-drawable/mk_widget_bg_materia.xml', 'utf8'), /#00009E/);
  assert.match(fs.readFileSync('scripts/patch-android-project.mjs', 'utf8'), /'ramp', 'materia'/);
});
