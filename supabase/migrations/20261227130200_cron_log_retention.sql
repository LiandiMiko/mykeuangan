-- Gelombang 2 v3.28: retensi log pg_cron dan log observability.
--
-- Latar: cron.job_run_details tumbuh satu baris per run per job
-- (reminders saja 24 baris/hari) dan tidak pernah dibersihkan.
-- cron_job_runs, cron_alert_deliveries, dan client_errors juga tidak
-- punya pembersih.
--
-- purge_cron_logs(p_keep_days) menghapus:
--   * cron.job_run_details lebih tua dari p_keep_days (bila skema
--     pg_cron ada; Postgres tanpa pg_cron dilewati, bukan error);
--   * public.cron_job_runs lebih tua dari max(p_keep_days, 30) hari,
--     supaya watchdog (ambang 26 jam) dan panel admin tetap punya
--     riwayat;
--   * public.cron_alert_deliveries lebih tua dari 30 hari;
--   * public.client_errors lebih tua dari 30 hari.
-- Run dicatat ke cron_job_runs sebagai job 'cron-log-retention'
-- (best-effort, pola run_webauthn_purge_logged) supaya watchdog
-- tahu bila pembersih ini sendiri berhenti. Bila penghapusan gagal,
-- baris log berstatus 'error' dan fungsi TIDAK melempar ulang
-- (melempar akan membatalkan baris error itu juga); watchdog yang
-- mengabarkan kegagalannya.
--
-- Dipanggil pg_cron harian (supabase/schedule.sql) sebagai pemilik job
-- (postgres). SECURITY INVOKER; EXECUTE dicabut dari semua peran
-- klien. p_keep_days dibatasi 1..365. Idempotent (CREATE OR REPLACE);
-- menjalankan ulang hanya menghapus yang sudah lewat batas.
begin;

create or replace function public.purge_cron_logs(p_keep_days integer default 14)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_keep    integer;
  v_run_id  uuid;
  v_details bigint := 0;
  v_runs    bigint := 0;
  v_alerts  bigint := 0;
  v_errors  bigint := 0;
begin
  if p_keep_days is null or p_keep_days < 1 or p_keep_days > 365 then
    raise exception 'p_keep_days harus 1..365, dapat %', p_keep_days;
  end if;
  v_keep := p_keep_days;

  begin
    insert into public.cron_job_runs (job, invoked_by, status)
    values ('cron-log-retention', 'cron', 'running')
    returning id into v_run_id;
  exception when others then
    raise warning 'cron_job_runs insert gagal (cron-log-retention): %', sqlerrm;
    v_run_id := null;
  end;

  begin
    if pg_catalog.to_regclass('cron.job_run_details') is not null then
      execute 'delete from cron.job_run_details where end_time < pg_catalog.now() - pg_catalog.make_interval(days => $1)'
        using v_keep;
      get diagnostics v_details = row_count;
    end if;

    delete from public.cron_job_runs c
     where c.started_at < pg_catalog.now() - pg_catalog.make_interval(days => greatest(v_keep, 30))
       and (v_run_id is null or c.id <> v_run_id);
    get diagnostics v_runs = row_count;

    if pg_catalog.to_regclass('public.cron_alert_deliveries') is not null then
      execute 'delete from public.cron_alert_deliveries where created_at < pg_catalog.now() - interval ''30 days''';
      get diagnostics v_alerts = row_count;
    end if;

    if pg_catalog.to_regclass('public.client_errors') is not null then
      execute 'delete from public.client_errors where created_at < pg_catalog.now() - interval ''30 days''';
      get diagnostics v_errors = row_count;
    end if;
  exception when others then
    -- Penghapusan di blok ini sudah di-rollback (subtransaksi).
    -- Tidak di-raise ulang: raise akan ikut membatalkan baris
    -- 'error' di bawah, padahal baris itulah yang dibaca watchdog.
    begin
      update public.cron_job_runs
         set finished_at = pg_catalog.now(), status = 'error', error = pg_catalog.left(sqlerrm, 500)
       where id = v_run_id;
    exception when others then
      raise warning 'cron_job_runs update error gagal (cron-log-retention): %', sqlerrm;
    end;
    raise warning 'purge_cron_logs gagal: %', sqlerrm;
    return pg_catalog.jsonb_build_object('ok', false);
  end;

  begin
    update public.cron_job_runs
       set finished_at = pg_catalog.now(), status = 'ok'
     where id = v_run_id;
  exception when others then
    raise warning 'cron_job_runs update ok gagal (cron-log-retention): %', sqlerrm;
  end;

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'job_run_details', v_details,
    'cron_job_runs', v_runs,
    'cron_alert_deliveries', v_alerts,
    'client_errors', v_errors
  );
end;
$$;

revoke all on function public.purge_cron_logs(integer) from public, anon, authenticated;
grant execute on function public.purge_cron_logs(integer) to service_role;

commit;
