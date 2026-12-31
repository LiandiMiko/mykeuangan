// Gelombang 7: saran advisor database produksi (31 Des 2026). Kandidat di
// tests/sql sampai pemilik mengizinkan pemasangan, lalu pindah ke
// supabase/migrations dengan stempel yang sama.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const MIGRATION = 'supabase/migrations/20261231090000_g7_db_advisor.sql';
const CANDIDATE = 'tests/sql/candidate-g7-db-advisor.sql';
const REGRESSION = 'tests/sql/g7-db-advisor-regression.sql';
const read = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const terpasang = fs.existsSync(MIGRATION);
const sql = read(terpasang ? MIGRATION : CANDIDATE);
const runner = read('tests/sql/ci-run-release-migrations.sh');

const INDEXES = [
  ['idx_admin_audit_logs_actor_user_id', 'admin_audit_logs', 'actor_user_id'],
  ['idx_telegram_chats_user_id', 'telegram_chats', 'user_id'],
  ['idx_telegram_pairings_user_id', 'telegram_pairings', 'user_id'],
  ['idx_unsuspend_requests_decided_by', 'unsuspend_requests', 'decided_by'],
  ['idx_workspace_invites_created_by', 'workspace_invites', 'created_by'],
];

test('g7 advisor: kandidat ada di tepat satu tempat dan dijalankan runner SQL CI', () => {
  assert.notEqual(terpasang, fs.existsSync(CANDIDATE), 'g7_db_advisor ada di kandidat atau migrasi, tidak keduanya');
  const path = terpasang ? MIGRATION : CANDIDATE;
  const line = `apply ${path}\n`;
  assert.equal(runner.split(line).length - 1, 1, 'satu pengulangan eksplisit migrasi advisor');
  const watchdog = 'apply supabase/migrations/20261230180000_watchdog_skip_paused_cron.sql\n';
  assert.equal(runner.split(watchdog).length - 1, 1, 'satu pengulangan eksplisit migrasi audit 096');
  assert.ok(runner.indexOf(line) > runner.indexOf(watchdog), 'dipasang sesudah audit 096');
  const after = runner.slice(runner.indexOf(line));
  for (const f of [REGRESSION, 'tests/sql/rls-active-user-initplan-regression.sql']) {
    assert.ok(after.includes(`apply ${f}\n`), `${f} dijalankan sesudah perubahan`);
  }
  assert.ok(fs.existsSync(REGRESSION));
});

test('g7 advisor: lima indeks FK idempoten, satu kolom, tanpa CONCURRENTLY', () => {
  for (const [name, table, col] of INDEXES) {
    assert.match(sql, new RegExp(String.raw`create index if not exists ${name}\n  on public\.${table} \(${col}\);`), name);
  }
  assert.equal((sql.match(/create index/g) || []).length, INDEXES.length, 'tidak ada indeks lain');
  const kode = sql.replace(/^--.*$/gm, '');
  assert.doesNotMatch(kode, /concurrently/i, 'apply_migration berjalan dalam transaksi');
  assert.match(sql, /^begin;$/m);
  assert.match(sql, /^commit;$/m);
});

test('g7 advisor: policy select owner memakai initplan dengan syarat yang sama', () => {
  assert.match(sql, /drop policy if exists workspace_invites_select_owner on public\.workspace_invites;\ncreate policy workspace_invites_select_owner on public\.workspace_invites\n  for select to authenticated\n  using \(public\.is_workspace_member\(workspace_id, 'owner'\)\n         and created_by = \(select auth\.uid\(\)\)\);/);
  const policy = sql.slice(sql.indexOf('create policy'), sql.indexOf(';', sql.indexOf('create policy')));
  assert.doesNotMatch(policy.replace(/\(select auth\.uid\(\)\)/g, ''), /auth\./, 'tidak ada auth.<fn>() telanjang');
  const asal = read('supabase/migrations/20261210040000_initial_data_rpc.sql');
  assert.match(asal, /alter policy workspace_invites_select_owner on public\.workspace_invites\n  using \(public\.is_workspace_member\(workspace_id, 'owner'\)\n         and created_by = \(select auth\.uid\(\)\)\);/,
    'ekspresi sama dengan definisi repo terakhir');
  assert.doesNotMatch(sql, /alter table|drop table|drop index|drop function/i);
});

test('g7 advisor: count_activation_step tetap anon, authenticated tidak, alasan tercatat', () => {
  assert.match(sql, /revoke all on function public\.count_activation_step\(text\) from public, authenticated;/);
  assert.match(sql, /grant execute on function public\.count_activation_step\(text\) to anon;/);
  assert.doesNotMatch(sql, /grant execute on function public\.count_activation_step\(text\) to [^;]*authenticated/);
  assert.match(sql, /comment on function public\.count_activation_step\(text\) is\n  'Sengaja bisa dipanggil anon/);
  assert.doesNotMatch(sql, /create or replace function/i, 'badan fungsi tidak diubah');
  const client = read('web/ui-activation.js');
  assert.match(client, /'\/rest\/v1\/rpc\/count_activation_step'/, 'klien memang memanggil RPC ini');
  assert.match(client, /credentials: 'omit'/, 'dikirim tanpa sesi');
  const asal = read('supabase/migrations/20261210030000_activation_counts.sql');
  assert.match(asal, /raise exception 'Unknown activation step';/, 'allowlist ada');
  assert.match(asal, /where ac\.count < 10000;/, 'plafon harian ada');
});

test('g7 advisor: regresi SQL memeriksa indeks, initplan, dan hak EXECUTE', () => {
  const reg = read(REGRESSION);
  for (const [name] of INDEXES) assert.ok(reg.includes(`'${name}'`), name);
  assert.match(reg, /SELECT auth\\\.uid\\\(\\\)/);
  assert.match(reg, /has_function_privilege\('anon', v_proc, 'execute'\)/);
  assert.match(reg, /not has_function_privilege\('authenticated', v_proc, 'execute'\)/);
  assert.match(reg, /set local role anon;/);
  assert.match(reg, /^rollback;$/m);
});
