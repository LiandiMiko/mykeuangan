// Integritas kartu "Yang Baru" terbaru (audit ulang 29 Des 2026: kartu
// v3.39.0 terbit dengan <dl> tak tertutup, blok EN bersarang di blok ID,
// isi salinan kartu v3.34.0 dan kalimat Indonesia di blok EN, sehingga
// mode EN kosong dan notes version.json salah).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('src/updates.html', 'utf8').replace(/\r\n/g, '\n');
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));

function latestCard() {
  const start = html.indexOf('<!-- LATEST RELEASE (OPEN CARD) -->');
  const open = html.indexOf('<article data-release-card', start);
  const close = html.indexOf('</article>', open);
  assert.ok(start > 0 && open > 0 && close > open, 'kartu terbaru ada sesudah penanda LATEST RELEASE');
  return { card: html.slice(open, close), rest: html.slice(close) };
}

test('kartu terbaru: versi package.json dan struktur dl ID lalu EN yang tertutup', () => {
  const { card } = latestCard();
  assert.ok(card.includes(`>v${pkg.version}<`), `kartu terbaru berlabel v${pkg.version}`);
  const opens = (card.match(/<dl\b/g) || []).length;
  const closes = (card.match(/<\/dl>/g) || []).length;
  assert.equal(opens, 2, 'tepat dua <dl>: ID lalu EN');
  assert.equal(closes, 2, 'setiap <dl> ditutup');
  const idStart = card.indexOf('<dl');
  const idEnd = card.indexOf('</dl>');
  const enStart = card.indexOf('<dl', idStart + 1);
  assert.ok(enStart > idEnd, 'blok EN dimulai sesudah blok ID ditutup (tidak bersarang)');
  assert.match(card.slice(enStart, enStart + 80), /lang="en"/);
  const idBlock = card.slice(idStart, idEnd);
  const enBlock = card.slice(enStart, card.indexOf('</dl>', enStart));
  const count = (s, tag) => (s.match(new RegExp('<' + tag + '\\b', 'g')) || []).length;
  assert.equal(count(idBlock, 'dt'), count(enBlock, 'dt'), 'jumlah fitur ID = EN');
  assert.equal(count(idBlock, 'dd'), count(enBlock, 'dd'), 'jumlah penjelasan ID = EN');
  assert.equal(count(idBlock, 'dt'), count(idBlock, 'dd'), 'setiap fitur punya satu penjelasan');
});

test('kartu terbaru: blok EN berbahasa Inggris dan isinya bukan salinan kartu lama', () => {
  const { card, rest } = latestCard();
  const enStart = card.indexOf('<dl', card.indexOf('</dl>'));
  const enText = card.slice(enStart).replace(/<[^>]+>/g, ' ');
  for (const word of [' dan ', ' yang ', ' untuk ', ' di ', ' kini ', ' tanpa ']) {
    assert.ok(!enText.includes(word), `blok EN memuat kata Indonesia "${word.trim()}"`);
  }
  const dds = [...card.matchAll(/<dd[^>]*>([\s\S]*?)<\/dd>/g)].map((m) => m[1].trim()).filter((t) => t.length > 30);
  for (const dd of dds) {
    assert.ok(!rest.includes(dd), `penjelasan disalin dari kartu lama: "${dd.slice(0, 60)}…"`);
  }
});
