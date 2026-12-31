-- Kandidat untuk regresi sintetis sebelum izin migrasi. Tidak diterapkan oleh deploy.
-- Sesudah dipasang lewat apply_migration (nama watchdog_skip_paused_cron), berkas ini
-- pindah ke supabase/migrations/20261230180000_watchdog_skip_paused_cron.sql tanpa
-- perubahan isi, dengan ledger di manifest (pola dormancy_rebase_schedule).
--
-- Audit 096 (30 Des 2026). Watchdog cron (20261227130100, dibuat ulang
-- di 20261230130000) menandai job 'stale' bila tidak ada run sukses
-- dalam ambangnya. Job yang sengaja dijeda pemilik (pg_cron
-- cron.job.active = false, saat ini mk-account-cleanup) ikut ditandai
-- stale setiap hari, jadi admin menerima alarm palsu harian.
--
-- Isi:
--   1. public.cron_jobs_paused(): nama jadwal pg_cron yang ada tetapi
--      active = false. SECURITY DEFINER karena service_role (pemanggil
--      watchdog) tidak punya USAGE pada skema cron. Hanya mengembalikan
--      jobname, tidak pernah kolom command. Skema cron tidak ada
--      (PostgreSQL sintetis CI) atau tabel tidak terbaca = hasil kosong:
--      gagal ke arah tetap mengirim alarm.
--   2. cron_watchdog_claim_alerts() dibuat ulang: setiap job yang diawasi
--      punya nama jadwal pg_cron, dan job yang jadwalnya ada tetapi
--      dijeda dilewati. Jadwal yang hilang tetap memicu 'stale' (kasus
--      kurs 30 Des). Selain kolom nama jadwal dan penyaring itu, badan
--      fungsi sama persis dengan 20261230130000. Begitu jadwal diaktifkan
--      lagi, alarm job itu kembali otomatis.
-- Idempotent: CREATE OR REPLACE.
begin;

create or replace function public.cron_jobs_paused()
returns setof text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if pg_catalog.to_regclass('cron.job') is null then
    return;
  end if;
  -- Nama yang juga dipakai jadwal aktif (pemilik lain atau duplikat)
  -- tidak dianggap dijeda, supaya jadwal tiruan yang dijeda tidak bisa
  -- membungkam alarm jadwal asli (review audit 096 F1).
  return query
    select distinct j.jobname::text
    from cron.job j
    where j.active is false and j.jobname is not null
      and not exists (
        select 1 from cron.job k
        where k.jobname = j.jobname and k.active is true
      );
exception when others then
  -- Tidak bisa membaca jadwal: anggap tidak ada yang dijeda supaya
  -- watchdog tetap mengirim alarm, bukan diam.
  return;
end;
$$;

revoke all on function public.cron_jobs_paused() from public, anon, authenticated;
grant execute on function public.cron_jobs_paused() to service_role;

-- CATATAN PL/pgSQL: kolom RETURNS TABLE menjadi variabel OUT, jadi
-- semua rujukan kolom tabel berkualifikasi alias.
create or replace function public.cron_watchdog_claim_alerts(p_now timestamptz default now())
returns table (
  job          text,
  period_key   text,
  reason       text,
  threshold    interval,
  last_ok_at   timestamptz,
  last_status  text,
  last_error   text
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_day text := pg_catalog.to_char(p_now at time zone 'Asia/Jakarta', 'YYYY-MM-DD');
begin
  return query
  with expected (job, threshold, cron_job) as (
    values
      ('recurring'::text, interval '26 hours', 'mk-recurring'::text),
      ('account-cleanup', interval '26 hours', 'mk-account-cleanup'),
      ('webauthn-purge', interval '26 hours', 'mk-webauthn-purge'),
      ('snapshot', interval '26 hours', 'mk-snapshot'),
      ('cron-log-retention', interval '26 hours', 'mk-cron-log-retention'),
      ('fx_rates', interval '26 hours', 'mk-fx-rates'),
      ('reminders', interval '3 hours', 'mk-reminders')
  ),
  paused as (
    select p.jobname from public.cron_jobs_paused() as p(jobname)
  ),
  state as (
    select e.job, e.threshold,
           ok.last_ok_at,
           lr.status as last_status,
           lr.error as last_error,
           lr.started_at as last_started_at
    from expected e
    left join lateral (
      select max(coalesce(c.finished_at, c.started_at)) as last_ok_at
      from public.cron_job_runs c
      where c.job = e.job and c.status = 'ok'
    ) ok on true
    left join lateral (
      select c.status, c.error, c.started_at
      from public.cron_job_runs c
      where c.job = e.job
      order by c.started_at desc
      limit 1
    ) lr on true
    where not exists (select 1 from paused pz where pz.jobname = e.cron_job)
  ),
  judged as (
    select s.*,
           case
             when s.last_ok_at is null or s.last_ok_at < p_now - s.threshold then 'stale'
             when s.last_status = 'error' and s.last_started_at > s.last_ok_at then 'failed'
           end as reason
    from state s
  ),
  claimed as (
    insert into public.cron_alert_deliveries as d (job, period_key, reason)
    select j.job, v_day || ':' || j.reason, j.reason
    from judged j
    where j.reason is not null
    on conflict on constraint cron_alert_deliveries_pkey do nothing
    returning d.job, d.period_key, d.reason
  )
  select c.job, c.period_key, c.reason, j.threshold, j.last_ok_at, j.last_status,
         pg_catalog.left(j.last_error, 300)
  from claimed c
  join judged j on j.job = c.job
  order by c.job;
end;
$$;

revoke all on function public.cron_watchdog_claim_alerts(timestamptz)
  from public, anon, authenticated;
grant execute on function public.cron_watchdog_claim_alerts(timestamptz)
  to service_role;

commit;
