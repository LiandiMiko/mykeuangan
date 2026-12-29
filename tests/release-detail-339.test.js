const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('v3.39.0 memisahkan daftar ID dan EN serta menjelaskan batas cadangan', () => {
  const html = fs.readFileSync('src/updates.html','utf8');
  const card = html.split('data-release-id="2026-12-29-v3.39.0"')[1].split('data-release-id=')[0];
  const lists = [...card.matchAll(/<dl\b([^>]*)>([\s\S]*?)<\/dl>/g)];
  assert.equal(lists.length,2);
  assert.doesNotMatch(lists[0][1], /lang="en"/);
  assert.match(lists[1][1], /lang="en"/);
  for (const [, , body] of lists) {
    assert.doesNotMatch(body, /<dl\b|Mini App|Record in Telegram|Catat dari Telegram/);
    assert.equal((body.match(/<dt\b/g)||[]).length,9);
    assert.equal((body.match(/<dd>/g)||[]).length,9);
    assert.match(body,/Restore JSON/);
    assert.match(body,/4×2/);
    assert.match(body,/20%/);
  }
  assert.match(lists[0][2],/15 menit/);
  assert.match(lists[1][2],/15 minutes/);
  assert.doesNotMatch(lists[1][2],/Cadangan lokal|Aktifkan cadangan/);
});
