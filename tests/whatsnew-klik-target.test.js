// What's New bisa diklik ke fitur (perintah Liandi 11 Des 2026).
// Mengunci: registry target valid (view dikenal app + elemen tujuan
// benar-benar ada di src/*.html), setiap tombol "Lihat" di kartu
// rilis menunjuk kunci registry yang ada, kartu terbaru punya
// tombol, CSS tombol/sorotan + reduced-motion ada, i18n ID+EN.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const updatesHtml = fs.readFileSync('src/updates.html', 'utf8');
const updatesJs = fs.readFileSync('web/ui-feat-updates.js', 'utf8');
const stylesHtml = fs.readFileSync('src/styles.html', 'utf8');
const i18nHtml = fs.readFileSync('src/i18n.html', 'utf8');
const shellJs = fs.readFileSync('web/ui-shell.js', 'utf8');
const allSrcHtml = fs.readdirSync('src')
  .filter((f) => f.endsWith('.html'))
  .map((f) => fs.readFileSync(path.join('src', f), 'utf8'))
  .join('\n');

// Registry dibaca dari sumber JS (satu sumber kebenaran di app).
function parseRegistry() {
  const block = updatesJs.match(/const RELEASE_FEATURE_TARGETS = \{([\s\S]*?)\n  \};/);
  assert.ok(block, 'registry RELEASE_FEATURE_TARGETS ada');
  const targets = {};
  const re = /'([\w-]+)': \{ view: '([\w-]+)'(?:, anchor: '([\w-]+)')?(?:, fallbackAnchor: '([\w-]+)')?(?:, demoAnchor: '([\w-]+)')?(?:, openDetails: '([\w-]+)')?/g;
  let m;
  while ((m = re.exec(block[1]))) {
    targets[m[1]] = { view: m[2], anchor: m[3], fallbackAnchor: m[4], demoAnchor: m[5], openDetails: m[6] };
  }
  return targets;
}

const KNOWN_VIEWS = ['dashboard', 'form-transaction', 'histori', 'laporan',
  'aset', 'budgeting', 'utang', 'ai', 'settings', 'admin', 'updates'];

test('semua target registry: view dikenal + elemen tujuan ada', () => {
  const targets = parseRegistry();
  assert.ok(Object.keys(targets).length >= 10, 'registry terisi');
  for (const [key, t] of Object.entries(targets)) {
    assert.ok(KNOWN_VIEWS.includes(t.view), `${key}: view ${t.view} dikenal`);
    assert.ok(allSrcHtml.includes(`id="view-${t.view}"`), `${key}: #view-${t.view} ada`);
    for (const id of [t.anchor, t.fallbackAnchor, t.openDetails]) {
      if (id) assert.ok(allSrcHtml.includes(`id="${id}"`), `${key}: #${id} ada di src/*.html`);
    }
    // demoAnchor hidup di banner demo (web/ui-shell.js), bukan src.
    if (t.demoAnchor) assert.ok(shellJs.includes(`id="${t.demoAnchor}"`), `${key}: #${t.demoAnchor} ada di banner demo`);
  }
});

test('setiap tombol Lihat di kartu rilis menunjuk target valid', () => {
  const targets = parseRegistry();
  const buttons = [...updatesHtml.matchAll(
    /class="mk-release-go" data-action="openReleaseTarget" data-args='\["([\w-]+)"\]' aria-label="([^"]+)"/g)];
  assert.ok(buttons.length >= 15, `tombol Lihat terpasang (${buttons.length})`);
  for (const [, key, label] of buttons) {
    assert.ok(targets[key], `kunci ${key} ada di registry`);
    assert.ok(label.length > 5, `aria-label jelas untuk ${key}`);
  }
  // Contoh wajib perintah Liandi: zakat/langganan/template/split/workspace.
  const keys = new Set(buttons.map((b) => b[1]));
  for (const k of ['zakat', 'langganan', 'template', 'split', 'workspace']) {
    assert.ok(keys.has(k), `target ${k} terpasang di kartu`);
  }
});

test('kartu v3.22.3: poin fitur ini + tombol split/workspace, drift tanpa target karangan', () => {
  const card = updatesHtml.split('data-release-id="2026-12-11-v3.22.3"')[1]
    .split('data-release-id="2026-12-10-v3.22.2"')[0];
  assert.match(card, /Catatan pembaruan kini bisa diklik/);
  assert.match(card, /data-args='\["split"\]'/);
  assert.match(card, /data-args='\["workspace"\]'/);
  // Poin gerbang drift/performa tidak boleh punya tombol karangan:
  const driftDt = card.match(/<dt class="font-semibold">🛡️ Gerbang supaya[^<]*<\/dt>/);
  assert.ok(driftDt && !driftDt[0].includes('mk-release-go'));
});

test('klik: pagar PIN, gerbang demo, sorotan hilang sendiri, reduced-motion', () => {
  assert.match(updatesJs, /mk_app_pin_hash[\s\S]{0,200}mk_pin_unlocked/);
  assert.match(updatesJs, /__mkDemoMode && !DEMO_ALLOWED_RELEASE_VIEWS\.has/);
  assert.match(updatesJs, /mk-release-highlight/);
  assert.match(updatesJs, /setTimeout\(\(\) => anchor\.classList\.remove\('mk-release-highlight'\), 2600\)/);
  assert.match(updatesJs, /prefers-reduced-motion: reduce/);
  assert.match(stylesHtml, /\.mk-release-go \{[\s\S]*?min-height: 44px/);
  assert.match(stylesHtml, /\.mk-release-go:focus-visible/);
  assert.match(stylesHtml, /@media \(prefers-reduced-motion: reduce\) \{\s*\.mk-release-highlight/);
});

test('i18n tombol Lihat ID + EN', () => {
  assert.match(i18nHtml, /'updates\.see_feature': 'Lihat'/);
  assert.match(i18nHtml, /'updates\.see_feature': 'See it'/);
});

test('S1: demo + pixel-backsound menyorot banner demo, bukan gerbang daftar', () => {
  const targets = parseRegistry();
  assert.equal(targets['pixel-backsound'].demoAnchor, 'demoPixelBgmMuteBtn');
  assert.equal(targets['pixel-backsound'].fallbackAnchor, 'settingsThemeRow');
  // Jalur demoAnchor dicek SEBELUM gerbang demo view terkunci.
  const demoAnchorAt = updatesJs.indexOf('root.__mkDemoMode && target.demoAnchor');
  const demoGateAt = updatesJs.indexOf('root.__mkDemoMode && !DEMO_ALLOWED_RELEASE_VIEWS.has');
  assert.ok(demoAnchorAt > -1 && demoGateAt > demoAnchorAt, 'demoAnchor mendahului gerbang demo');
  assert.match(updatesJs, /highlightReleaseAnchor\(demoAnchor, { toTop: true }\)/);
  // Tema non-Pixel: petunjuk jujur, bukan sorot judul view.
  assert.match(updatesJs, /Backsound hanya ada di tema Pixel/);
  assert.match(updatesJs, /usedFallback && String\(key\) === 'pixel-backsound'/);
});

test('R2: aria-label kartu English berbahasa Inggris, kartu ID tetap Indonesia', () => {
  let inEn = false; let enCount = 0; let idCount = 0;
  for (const line of updatesHtml.split('\n')) {
    if (line.includes('<dl')) inEn = line.includes('lang="en"');
    for (const m of line.matchAll(/class="mk-release-go"[^>]*aria-label="([^"]+)"/g)) {
      if (inEn) { enCount++; assert.match(m[1], /^See it directly: /, `EN: ${m[1]}`); }
      else { idCount++; assert.match(m[1], /^Lihat langsung: /, `ID: ${m[1]}`); }
    }
    if (line.includes('</dl>')) inEn = false;
  }
  assert.ok(enCount >= 8 && idCount >= 10, `EN ${enCount} / ID ${idCount} tombol`);
});

test('R1+R3: umpan balik PIN jujur + affordance Ramp khusus', () => {
  assert.match(updatesJs, /Buka kunci PIN dulu, lalu ketuk lagi tombol Lihat ini/);
  assert.match(stylesHtml, /\.theme-ramp \.mk-release-go \{[\s\S]*?border: 2px solid var\(--color-brand-accent\)/);
  assert.match(stylesHtml, /\.theme-ramp \.mk-release-highlight/);
});
