// Gelombang 7 review akatsuki #1: account-cleanup tidak boleh mencatat objek
// error mentah dari fetch ke api.telegram.org, karena pesan error jaringan
// Deno memuat URL lengkap berisi token bot.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const src = fs.readFileSync('supabase/functions/account-cleanup/index.ts', 'utf8');

test('account-cleanup: setiap catch sesudah fetch api.telegram.org hanya mencatat nama error', () => {
  const blocks = src.split('api.telegram.org/bot').slice(1);
  assert.ok(blocks.length >= 2, 'jalur fetch Telegram di account-cleanup tidak ditemukan');
  for (const after of blocks) {
    const m = after.match(/catch \((\w+)\) \{([\s\S]*?)\n  \}/);
    assert.ok(m, 'fetch Telegram tanpa catch');
    const [, name, body] = m;
    const logs = body.match(/console\.error\([^;]*\);/g) || [];
    assert.ok(logs.length > 0, 'catch tanpa log');
    for (const line of logs) {
      assert.ok(!new RegExp(',\\s*' + name + '\\s*\\)').test(line), 'objek error mentah dicatat: ' + line);
      assert.match(line, new RegExp('\\(' + name + ' as Error\\)\\?\\.name'));
    }
  }
});
