/* Tema Mission/Indigo/Violet/Emerald DIBUANG (keputusan Liandi, Gelombang U):
   CSS mati + font Mission tidak boleh hidup lagi; 5 tema saja. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
test('tema mati tidak ada di CSS/pemilih/build', () => {
  const css = fs.readFileSync('src/styles.html', 'utf8');
  assert.doesNotMatch(css, /\.theme-(mission|indigo|violet|emerald)\s*\{/);
  assert.equal(fs.existsSync('web/mission'), false);
  const idx = fs.readFileSync('src/Index.html', 'utf8');
  assert.equal((idx.match(/<button type="button" data-theme-btn=/g) || []).length, 5);
  assert.doesNotMatch(fs.readFileSync('build.mjs', 'utf8'), /vendor\/mission|verifyMission/);
  // preferensi lama dikoersi ke Forest oleh whitelist setTheme
  assert.match(fs.readFileSync('web/ui-shell.js', 'utf8'), /DEFAULT_THEMES = \['', 'theme-pink', 'theme-blue', 'theme-pixel', 'theme-ramp'\]/);
});
