// Kartu rilis dwibahasa (27 Des 2026, permintaan Liandi): label
// "English summary" dihapus karena aplikasi sudah punya pilihan bahasa
// ID/EN. Blok <dl lang="en"> hanya tampil saat <html lang="en"> dan
// menggantikan blok Indonesia; kartu tanpa blok EN tetap Indonesia.
// version.json notes diambil dari blok Indonesia saja.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const updatesHtml = fs.readFileSync('src/updates.html', 'utf8');
const stylesHtml = fs.readFileSync('src/styles.html', 'utf8');
const buildMjs = fs.readFileSync('build.mjs', 'utf8');

function cards(html) {
  const re = /<(article|details)\b([^>]*\bdata-release-card\b[^>]*)>/g;
  const starts = [];
  let m;
  while ((m = re.exec(html))) starts.push({ index: m.index, open: m[0] });
  return starts.map((st, i) => ({
    open: st.open,
    body: html.slice(st.index, i + 1 < starts.length ? starts[i + 1].index : html.length)
  }));
}

test('kartu rilis: tidak ada lagi label "English summary"', () => {
  assert.doesNotMatch(updatesHtml, /English summary/);
});

test('kartu rilis: data-has-en ada tepat pada kartu yang punya blok lang="en"', () => {
  const all = cards(updatesHtml);
  assert.ok(all.length >= 100, `jumlah kartu ${all.length}`);
  let withEn = 0;
  for (const card of all) {
    const hasEnBlock = /<dl\b[^>]*\blang="en"/.test(card.body);
    const marked = /\bdata-has-en\b/.test(card.open);
    assert.equal(marked, hasEnBlock, card.open.slice(0, 120));
    if (hasEnBlock) withEn++;
  }
  assert.ok(withEn >= 12, `kartu berblok EN ${withEn}`);
});

test('CSS: blok EN tersembunyi di ID, menggantikan blok ID di EN, tanpa :has', () => {
  assert.match(stylesHtml, /\[data-release-card\] dl\[lang="en"\] \{ display: none; \}/);
  assert.match(stylesHtml, /html\[lang="en"\] \[data-release-card\] dl\[lang="en"\] \{ display: block; \}/);
  assert.match(stylesHtml, /html\[lang="en"\] \[data-release-card\]\[data-has-en\] dl:not\(\[lang="en"\]\) \{ display: none; \}/);
});

test('build: notes version.json mengabaikan blok lang="en"', () => {
  assert.match(buildMjs, /\.replace\(\/<dl\\b\[\^>\]\*\\blang="en"\[\^>\]\*>\[\\s\\S\]\*\?<\\\/dl>\/gi, ''\)/);
});
