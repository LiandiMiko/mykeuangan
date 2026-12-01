const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('default wallet migration pins search path without rewriting trigger', () => {
  const sql = fs.readFileSync('supabase/migrations/20261201030000_pin_default_wallet_search_path.sql', 'utf8');
  const code = sql.replace(/--[^\n]*/g, '').trim();
  assert.match(code, /^begin;\s*alter function public\.set_default_wallet\(\) set search_path = '';\s*commit;$/i);
});

test('fresh bootstrap pins default wallet search path and preserves ownership predicate', () => {
  const sql = fs.readFileSync('db/002_wallets.sql', 'utf8');
  const fn = sql.match(/create or replace function public\.set_default_wallet\(\)[\s\S]*?\$\$;/i);
  assert.ok(fn);
  assert.match(fn[0], /set search_path = ''/i);
  assert.match(fn[0], /from public\.wallets w\s+where w\.user_id = new\.user_id/i);
  assert.match(fn[0], /order by w\.sort, w\.name\s+limit 1/i);
  assert.doesNotMatch(fn[0], /security definer/i);
});
