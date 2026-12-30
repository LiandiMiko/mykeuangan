\set ON_ERROR_STOP on
-- Audit 096: watchdog melewati job yang jadwal pg_cron-nya sengaja dijeda,
-- tetapi tetap mengabarkan job yang jadwalnya hilang atau aktif tapi basi.
-- Disposable full-chain fixture; semua baris (termasuk stub cron.job)
-- di-rollback.
begin;

do $$
begin
  if has_function_privilege('authenticated', 'public.cron_jobs_paused()', 'execute')
     or has_function_privilege('anon', 'public.cron_jobs_paused()', 'execute') then
    raise exception 'cron_jobs_paused tidak boleh dipanggil klien';
  end if;
  if not has_function_privilege('service_role', 'public.cron_jobs_paused()', 'execute') then
    raise exception 'service_role wajib bisa memanggil cron_jobs_paused';
  end if;
  if not (select p.prosecdef from pg_proc p where p.oid = 'public.cron_jobs_paused()'::regprocedure) then
    raise exception 'cron_jobs_paused wajib SECURITY DEFINER (service_role tanpa USAGE skema cron)';
  end if;
  if (select p.proconfig from pg_proc p where p.oid = 'public.cron_jobs_paused()'::regprocedure)
     is distinct from array['search_path=""'] then
    raise exception 'cron_jobs_paused wajib search_path kosong';
  end if;
  if (select p.prosecdef from pg_proc p where p.oid = 'public.cron_watchdog_claim_alerts(timestamptz)'::regprocedure) then
    raise exception 'watchdog tetap SECURITY INVOKER';
  end if;
  if has_function_privilege('authenticated', 'public.cron_watchdog_claim_alerts(timestamptz)', 'execute')
     or has_function_privilege('anon', 'public.cron_watchdog_claim_alerts(timestamptz)', 'execute') then
    raise exception 'watchdog tidak boleh dipanggil klien';
  end if;
end $$;

-- Tanpa skema cron (PostgreSQL sintetis CI): tidak ada yang dianggap
-- dijeda, jadi perilaku watchdog sama dengan sebelum perubahan.
do $$
begin
  if pg_catalog.to_regclass('cron.job') is null then
    if exists (select 1 from public.cron_jobs_paused()) then
      raise exception 'tanpa cron.job hasil cron_jobs_paused harus kosong';
    end if;
    create schema cron;
    create table cron.job (
      jobid bigserial primary key,
      jobname text,
      command text not null default 'select 1',
      username text not null default current_user,
      active boolean not null default true
    );
  end if;
end $$;

delete from cron.job;
insert into cron.job (jobname, active, command) values
  ('mk-recurring', true, 'select 1'),
  ('mk-snapshot', true, 'select 1'),
  ('mk-reminders', true, 'select 1'),
  ('mk-account-cleanup', false, 'rahasia-tidak-boleh-keluar'),
  ('mk-webauthn-purge', true, 'select 1'),
  ('mk-cron-log-retention', true, 'select 1'),
  -- Review F1: jadwal tiruan bernama sama yang dijeda tidak boleh
  -- membungkam jadwal asli yang aktif, dan nama ganda tidak terulang.
  ('mk-snapshot', false, 'select 1'),
  ('mk-account-cleanup', false, 'select 1'),
  -- mk-fx-rates sengaja tidak ada: jadwal hilang harus tetap memicu alarm.
  (null, false, 'select 1');

delete from public.cron_alert_deliveries;
delete from public.cron_job_runs;
-- account-cleanup basi (dijeda), snapshot basi (aktif), fx_rates belum
-- pernah jalan (jadwal hilang), sisanya sehat.
insert into public.cron_job_runs (job, started_at, finished_at, status, error) values
  ('recurring', now() - interval '5 hours', now() - interval '5 hours', 'ok', null),
  ('snapshot', now() - interval '30 hours', now() - interval '30 hours', 'ok', null),
  ('reminders', now() - interval '40 minutes', now() - interval '39 minutes', 'ok', null),
  ('account-cleanup', now() - interval '3 days', now() - interval '3 days', 'ok', null),
  ('webauthn-purge', now() - interval '3 hours', now() - interval '3 hours', 'ok', null),
  ('cron-log-retention', now() - interval '4 hours', now() - interval '4 hours', 'ok', null);

set local role service_role;
do $$
declare
  v text;
begin
  select string_agg(x, ',' order by x) into v from public.cron_jobs_paused() as t(x);
  if v is distinct from 'mk-account-cleanup' then
    raise exception 'cron_jobs_paused harus hanya mk-account-cleanup (sekali, tanpa mk-snapshot tiruan), dapat %', v;
  end if;
  select string_agg(job || '=' || reason, ',' order by job) into v
  from public.cron_watchdog_claim_alerts(now());
  if v is distinct from 'fx_rates=stale,snapshot=stale' then
    raise exception 'job dijeda harus dilewati, jadwal hilang tetap dikabarkan: %', v;
  end if;
  if exists (select 1 from public.cron_alert_deliveries d where d.job = 'account-cleanup') then
    raise exception 'job dijeda tidak boleh diklaim';
  end if;
end $$;
reset role;

-- Jadwal diaktifkan lagi: alarm job itu kembali tanpa perubahan kode.
update cron.job set active = true where jobname = 'mk-account-cleanup' and command = 'rahasia-tidak-boleh-keluar';
set local role service_role;
do $$
declare
  v text;
begin
  select string_agg(job || '=' || reason, ',' order by job) into v
  from public.cron_watchdog_claim_alerts(now());
  if v is distinct from 'account-cleanup=stale' then
    raise exception 'sesudah diaktifkan, account-cleanup harus dikabarkan lagi: %', v;
  end if;
end $$;
reset role;

-- Job dijeda tidak dinilai sama sekali, termasuk run terakhir yang error
-- (dengan now() + 1 hari reminders juga sudah basi).
update cron.job set active = false where jobname = 'mk-reminders';
insert into public.cron_job_runs (job, started_at, finished_at, status, error)
values ('reminders', now() - interval '5 minutes', now() - interval '4 minutes', 'error', 'boom');
set local role service_role;
do $$
declare
  n int;
begin
  select count(*) into n from public.cron_watchdog_claim_alerts(now() + interval '1 day') w
  where w.job = 'reminders';
  if n <> 0 then
    raise exception 'job dijeda yang gagal tidak boleh dikabarkan';
  end if;
end $$;
reset role;

rollback;
