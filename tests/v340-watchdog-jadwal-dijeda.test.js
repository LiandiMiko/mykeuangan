// Audit 095: watchdog cron melewati job yang jadwal pg_cron-nya sengaja
// dijeda (mk-account-cleanup), tanpa membungkam jadwal yang hilang.
// Kandidat di tests/sql sampai pemilik mengizinkan pemasangan, lalu
// pindah ke supabase/migrations dengan stempel yang sama.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const MIGRATION = 'supabase/migrations/20261230180000_watchdog_skip_paused_cron.sql';
const CANDIDATE = 'tests/sql/candidate-watchdog-skip-paused.sql';
const read = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const terpasang = fs.existsSync(MIGRATION);
const sql = read(terpasang ? MIGRATION : CANDIDATE);
const lama = read('supabase/migrations/20261230130000_fx_rates_daily.sql');
const schedule = read('supabase/schedule.sql');
const runner = read('tests/sql/ci-run-release-migrations.sh');

const fnBlock = (s, name) => {
  const start = s.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} tidak ditemukan`);
  return s.slice(start, s.indexOf('$$;', start) + 3);
};
const flat = (s) => s.replace(/\s+/g, ' ').trim();

const JOBS = [
  ['recurring', '26 hours', 'mk-recurring'],
  ['account-cleanup', '26 hours', 'mk-account-cleanup'],
  ['webauthn-purge', '26 hours', 'mk-webauthn-purge'],
  ['snapshot', '26 hours', 'mk-snapshot'],
  ['cron-log-retention', '26 hours', 'mk-cron-log-retention'],
  ['fx_rates', '26 hours', 'mk-fx-rates'],
  ['reminders', '3 hours', 'mk-reminders'],
];

test('audit 095: kandidat ada di tepat satu tempat dan dijalankan runner SQL CI', () => {
  assert.notEqual(terpasang, fs.existsSync(CANDIDATE), 'watchdog_skip_paused_cron ada di kandidat atau migrasi, tidak keduanya');
  const path = terpasang ? MIGRATION : CANDIDATE;
  assert.ok(runner.includes(`apply ${path}\n`), 'runner SQL CI memasang perubahan watchdog');
  const after = runner.slice(runner.indexOf(`apply ${path}\n`));
  for (const f of ['tests/sql/cron-watchdog-regression.sql', 'tests/sql/fx-rates-daily-regression.sql', 'tests/sql/watchdog-skip-paused-regression.sql']) {
    assert.ok(after.includes(`apply ${f}\n`), `${f} dijalankan sesudah perubahan watchdog`);
  }
});

test('audit 095: cron_jobs_paused sempit, definer, dan gagal ke arah tetap beralarm', () => {
  const helper = fnBlock(sql, 'cron_jobs_paused');
  const head = helper.slice(0, helper.indexOf('as $$'));
  assert.match(head, /returns setof text/);
  assert.match(head, /security definer/);
  assert.match(head, /set search_path = ''/);
  assert.match(helper, /if pg_catalog\.to_regclass\('cron\.job'\) is null then\s+return;\s+end if;/);
  assert.match(helper, /select distinct j\.jobname::text\s+from cron\.job j\s+where j\.active is false and j\.jobname is not null\s+and not exists \(\s+select 1 from cron\.job k\s+where k\.jobname = j\.jobname and k\.active is true\s+\);/,
    'nama yang juga punya jadwal aktif tidak dianggap dijeda (review F1)');
  assert.match(helper, /exception when others then[\s\S]*?return;\s*end;/);
  assert.doesNotMatch(helper, /\bcommand\b/, 'kolom command (berisi rujukan secret Vault) tidak pernah dibaca');
  assert.doesNotMatch(helper, /\b(insert|update|delete|cron\.schedule|cron\.unschedule|alter_job)\b/i, 'helper hanya membaca');
  assert.match(sql, /revoke all on function public\.cron_jobs_paused\(\) from public, anon, authenticated;/);
  assert.match(sql, /grant execute on function public\.cron_jobs_paused\(\) to service_role;/);
  assert.doesNotMatch(sql, /grant execute on function public\.cron_jobs_paused\(\) to [^;]*(anon|authenticated)/);
  assert.doesNotMatch(sql, /grant usage on schema cron/i, 'tidak membuka skema cron untuk peran API');
});

test('audit 095: watchdog sama dengan 20261230130000 kecuali nama jadwal dan penyaring jeda', () => {
  const baru = fnBlock(sql, 'cron_watchdog_claim_alerts');
  const asli = fnBlock(lama, 'cron_watchdog_claim_alerts');
  for (const [job, threshold, cron] of JOBS) {
    // Review F2: pasangan dikunci per baris, bukan hanya keberadaan nama.
    assert.match(baru, new RegExp(String.raw`\('${job}'(::text)?, interval '${threshold}', '${cron}'(::text)?\)`), `${job} dipetakan ke ${cron}`);
    assert.ok(schedule.includes(`cron.schedule('${cron}'`), `${cron} benar-benar ada di supabase/schedule.sql`);
    assert.ok(asli.includes(`'${job}'`) && asli.includes(`interval '${threshold}'`), `${job} sudah diawasi sebelumnya`);
  }
  const balik = baru
    .replace('with expected (job, threshold, cron_job) as (', 'with expected (job, threshold) as (')
    .replace(/, 'mk-[a-z-]+'(::text)?\)/g, ')')
    .replace(/\n  paused as \(\n    select p\.jobname from public\.cron_jobs_paused\(\) as p\(jobname\)\n  \),/, '')
    .replace(/\n    where not exists \(select 1 from paused pz where pz\.jobname = e\.cron_job\)/, '');
  assert.equal(flat(balik), flat(asli), 'selain dua perubahan itu badan watchdog tidak berubah');
  assert.match(baru, /\n    where not exists \(select 1 from paused pz where pz\.jobname = e\.cron_job\)\n  \),\n  judged as/,
    'penyaring jeda ada di CTE state, sebelum penilaian');
  assert.match(baru.slice(0, baru.indexOf('as $$')), /security invoker/);
  assert.match(sql, /revoke all on function public\.cron_watchdog_claim_alerts\(timestamptz\)\s+from public, anon, authenticated;/);
  assert.match(sql, /grant execute on function public\.cron_watchdog_claim_alerts\(timestamptz\)\s+to service_role;/);
});
