// Gelombang 2 v3.28 item 4 — Histori tanpa scroll bersarang di HP:
// <1024px daftar tidak punya container scroll sendiri (satu scroll
// halaman), desktop tetap daftar ber-scroll 540px. Header tanggal
// sticky menempel di bawah header aplikasi (tinggi diukur).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const histori = fs.readFileSync('src/histori.html', 'utf8');
const styles = fs.readFileSync('src/styles.html', 'utf8');
const shell = fs.readFileSync('web/ui-shell.js', 'utf8');

test('v3.28 histori: scroll daftar hanya di lg, HP satu scroll halaman', () => {
  // v3.30: kartu ketiga "Mutasi & Investasi" (#listViewTf) ikut aturan sama.
  for (const id of ['listViewIn', 'listViewOut', 'listViewTf']) {
    const m = new RegExp(`<div class="([^"]*)" id="${id}">`).exec(histori);
    assert.ok(m, id);
    const cls = m[1].split(/\s+/);
    assert.ok(cls.includes('lg:max-h-[540px]') && cls.includes('lg:overflow-y-auto'), id + ' scroll sendiri hanya desktop');
    assert.ok(!cls.includes('max-h-[540px]') && !cls.includes('overflow-y-auto'), id + ' tanpa scroll bersarang di HP');
  }
  assert.equal((histori.match(/mk-card-surface overflow-clip lg:overflow-hidden/g) || []).length, 3,
    'kartu tidak membuat scroll container (sticky menempel ke viewport)');
});

test('v3.28 histori: header tanggal sticky di bawah header aplikasi (<1024px)', () => {
  assert.match(styles, /@media \(max-width:1023\.98px\)\{\.mk-histori-day\{top:var\(--mk-app-header-h,3\.5rem\)\}\}/);
  assert.match(shell, /function trackAppHeaderHeight\(\)/);
  assert.match(shell, /setProperty\('--mk-app-header-h', h \+ 'px'\)/);
  assert.match(shell, /trackAppHeaderHeight\(\);/);
});
