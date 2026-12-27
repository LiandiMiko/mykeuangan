// Gelombang 1 v3.27: policy RLS memanggil (select public.is_active_user())
// sekali per query (initplan), bukan per baris. Guard statis migrasi
// 20261227090000; perilaku nyata dikunci
// tests/sql/rls-active-user-initplan-regression.sql (rantai migrasi penuh).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MIG_DIR = path.join(__dirname, '..', 'supabase', 'migrations');
const FILE = '20261227090000_rls_active_user_initplan.sql';
const sql = fs.readFileSync(path.join(MIG_DIR, FILE), 'utf8');
const body = sql.replace(/--.*$/gm, '');

// Semua policy aktif yang memakai is_active_user() menurut rantai
// migrasi (definisi asal: perintah + role).
const OWN_ROWS_TABLES = [
  'settings', 'categories', 'entities', 'transactions', 'assets', 'budgets',
  'portfolio_snapshots', 'recurring', 'wallets', 'transfers', 'financial_goals'
];
const SINGLE_POLICIES = [
  { name: '"users_read_own_chats"', table: 'public.telegram_chats', cmd: 'select' },
  { name: '"own rows select"', table: 'public.transaction_attachments', cmd: 'select' },
  { name: '"own rows insert"', table: 'public.transaction_attachments', cmd: 'insert' },
  { name: '"own rows delete"', table: 'public.transaction_attachments', cmd: 'delete' },
  { name: 'workspace_members_delete_owner_or_self', table: 'public.workspace_members', cmd: 'delete' },
  { name: '"receipt attachments select own"', table: 'storage.objects', cmd: 'select' },
  { name: '"receipt attachments insert own"', table: 'storage.objects', cmd: 'insert' },
  { name: '"receipt attachments delete own"', table: 'storage.objects', cmd: 'delete' }
];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\"]/g, '\\$&');

test('timestamp sesudah migrasi terakhir sebelumnya, satu transaksi', () => {
  const files = fs.readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql')).sort();
  const idx = files.indexOf(FILE);
  assert.ok(idx > 0);
  assert.ok(files[idx - 1] < FILE);
  assert.ok(files.includes('20261223120000_password_changed_at.sql') && FILE > '20261223120000_password_changed_at.sql');
  assert.match(body, /^begin;[\s\S]*commit;\s*$/m);
});

test('tidak ada is_active_user() telanjang: semua dibungkus (select ...)', () => {
  const bare = body.replaceAll('(select public.is_active_user())', '').match(/is_active_user\(\)/g);
  assert.equal(bare, null);
  const bareUid = body.replaceAll('(select auth.uid())', '').match(/auth\.uid\(\)/g);
  assert.equal(bareUid, null, 'auth.uid() tetap terbungkus seperti 20261210040000');
});

test('11 policy "own rows": FOR ALL TO authenticated, using + with check terbungkus, idempotent', () => {
  for (const t of OWN_ROWS_TABLES) assert.match(body, new RegExp(`'${t}'`), t);
  assert.match(body, /drop policy if exists "own rows" on public\.%I/);
  assert.match(body, /create policy "own rows" on public\.%I for all to authenticated\s+using \(user_id = \(select auth\.uid\(\)\) and \(select public\.is_active_user\(\)\)\)\s+with check \(user_id = \(select auth\.uid\(\)\) and \(select public\.is_active_user\(\)\)\)/);
  assert.doesNotMatch(body, /'telegram_chats'/, 'own rows telegram_chats sudah di-drop sejak 20261128030000');
});

test('8 policy lain: drop if exists + create dengan perintah + role asal', () => {
  for (const p of SINGLE_POLICIES) {
    const re = new RegExp(
      `drop policy if exists ${esc(p.name)} on ${esc(p.table)};\\s*create policy ${esc(p.name)} on ${esc(p.table)}\\s+for ${p.cmd} to authenticated`);
    assert.match(body, re, `${p.name} on ${p.table}`);
  }
  // storage.objects hanya bila skema storage ada (harness CI tidak punya).
  assert.match(body, /if to_regclass\('storage\.objects'\) is not null then/);
  // Ekspresi workspace sama persis selain bungkus.
  assert.match(body, /\(select public\.is_active_user\(\)\)\s+and \(\s+user_id = \(select auth\.uid\(\)\)\s+or public\.is_workspace_member\(workspace_id, 'owner'\)\s+\)\s+and role <> 'owner'/);
});

test('cakupan lengkap: 19 policy = semua yang dibungkus auth.uid() di 20261210040000 dan memakai is_active_user()', () => {
  const prev = fs.readFileSync(path.join(MIG_DIR, '20261210040000_initial_data_rpc.sql'), 'utf8').replace(/--.*$/gm, '');
  const alters = [...prev.matchAll(/alter policy ([^\n]+?) on ([a-z_.]+)\s*\n([\s\S]*?);/g)]
    .filter((m) => /is_active_user\(\)/.test(m[3]))
    .map((m) => `${m[1].trim()} on ${m[2]}`);
  const expected = [
    ...OWN_ROWS_TABLES.map((t) => `"own rows" on public.${t}`),
    ...SINGLE_POLICIES.map((p) => `${p.name} on ${p.table}`)
  ].sort();
  assert.deepEqual(alters.sort(), expected);
  assert.equal(expected.length, 19);
});

test('tidak ada migrasi lain sesudah 20261210040000 yang mendefinisikan ulang policy ini', () => {
  const later = fs.readdirSync(MIG_DIR)
    .filter((f) => f.endsWith('.sql') && f > '20261210040000_initial_data_rpc.sql' && f !== FILE);
  for (const f of later) {
    const s = fs.readFileSync(path.join(MIG_DIR, f), 'utf8').replace(/--.*$/gm, '');
    assert.doesNotMatch(s, /(create|alter|drop) policy [^\n]*(own rows|users_read_own_chats|workspace_members_delete_owner_or_self|receipt attachments)/i, f);
  }
});
