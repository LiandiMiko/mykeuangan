-- Kandidat untuk regresi sintetis sebelum izin migrasi. Tidak diterapkan oleh deploy.
-- Sesudah dipasang lewat apply_migration (nama g8_edge_errors), berkas ini pindah
-- ke supabase/migrations/<versi>_g8_edge_errors.sql tanpa perubahan isi, dengan
-- ledger di manifest (pola watchdog_skip_paused_cron).
--
-- Gelombang 8 paket C (operasional).
--
-- 1. public.edge_errors: satu baris per error Edge Function yang dicatat
--    helper supabase/functions/_shared/edge-error-log.ts (best-effort).
--    Kolom hanya nama fungsi, kode pendek, pesan yang sudah disaring, dan
--    waktu. Tidak ada user_id, chat_id, email, atau isi permintaan.
--    RLS aktif tanpa policy; anon/authenticated tidak punya hak apa pun.
--    Trigger BEFORE INSERT menyaring ulang pesan (token bot, JWT, kunci
--    sb_*, Bearer, email, UUID, deret angka panjang, query string URL)
--    dan membuang baris bila fungsi itu sudah mencatat 500 baris dalam
--    satu jam terakhir, supaya error berulang tidak membanjiri tabel.
-- 2. public.edge_errors_claim_alerts(p_now, p_threshold): pola
--    cron_watchdog_claim_alerts. Fungsi yang mencatat lebih dari
--    p_threshold error dalam 60 menit terakhir diklaim sekali per jam WIB
--    di public.edge_error_alerts (INSERT ... ON CONFLICT DO NOTHING); hanya
--    klaim baru yang dikembalikan. Pengirim pesan Telegram ke admin dipasang
--    integrator di job cron_watchdog (telegram-bot/jobs.ts) memakai
--    formatEdgeErrorAlert dari helper yang sama; bila kiriman gagal, klaim
--    dilepas (DELETE) seperti cron_alert_deliveries.
-- 3. purge_cron_logs(p_keep_days) dibuat ulang dengan retensi tambahan:
--      edge_errors, edge_error_alerts          > 30 hari
--      admin_reauth_attempts (created_at)      > 90 hari
--      telegram_pairing_attempts,
--      telegram_otp_creation_attempts
--        (window_started_at)                   > 90 hari
--      admin_notifications sudah dibaca
--        (read_at)                             > 180 hari
--    Dua tabel attempts memakai upsert per kunci (chat_id / user_id) dengan
--    jendela 10 menit: baris yang jendelanya mulai > 90 hari lalu sudah
--    pasti direset pada pemakaian berikutnya, jadi menghapusnya tidak
--    mengubah throttle. admin_notifications hanya di-INSERT (tidak ada
--    dedupe yang membaca baris lama), notifikasi belum dibaca tidak pernah
--    dihapus. Bagian lama (cron.job_run_details, cron_job_runs,
--    cron_alert_deliveries, client_errors) sama persis dengan 20261227130200.
--    Setiap tabel dijaga to_regclass. Jadwal tetap mk-cron-log-retention
--    (sudah diawasi watchdog); jadwal di supabase/schedule.sql tidak berubah.
-- Idempotent: CREATE ... IF NOT EXISTS, CREATE OR REPLACE.
begin;

create table if not exists public.edge_errors (
  id         bigint generated always as identity primary key,
  fn         text not null,
  code       text not null,
  message    text not null default '',
  created_at timestamptz not null default now(),
  constraint edge_errors_fn_check check (fn ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  constraint edge_errors_code_check check (code ~ '^[A-Za-z0-9_.:-]{1,64}$'),
  constraint edge_errors_message_check check (char_length(message) <= 300)
);

create index if not exists edge_errors_fn_created_at_idx on public.edge_errors (fn, created_at desc);
create index if not exists edge_errors_created_at_idx on public.edge_errors (created_at);

alter table public.edge_errors enable row level security;
revoke all on table public.edge_errors from public, anon, authenticated;
grant select, insert, delete on table public.edge_errors to service_role;

create table if not exists public.edge_error_alerts (
  fn          text not null,
  period_key  text not null,
  error_count integer not null check (error_count >= 0),
  created_at  timestamptz not null default now(),
  primary key (fn, period_key)
);

create index if not exists edge_error_alerts_created_at_idx on public.edge_error_alerts (created_at);

alter table public.edge_error_alerts enable row level security;
revoke all on table public.edge_error_alerts from public, anon, authenticated;
grant select, insert, delete on table public.edge_error_alerts to service_role;

-- Saringan kedua di database: helper sudah menyaring, tetapi pemanggil
-- yang lupa memakai helper tidak boleh bisa menyimpan rahasia.
create or replace function public.edge_errors_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_msg text := coalesce(new.message, '');
begin
  if (
    select pg_catalog.count(*) from public.edge_errors e
    where e.fn = new.fn and e.created_at > pg_catalog.now() - interval '1 hour'
  ) >= 500 then
    return null;
  end if;
  v_msg := pg_catalog.regexp_replace(v_msg, '(api\.telegram\.org/(file/)?bot)[^/[:space:]]+', '\1[redacted]', 'gi');
  v_msg := pg_catalog.regexp_replace(v_msg, '[0-9]{5,}:[A-Za-z0-9_-]{20,}', '[token]', 'g');
  v_msg := pg_catalog.regexp_replace(v_msg, 'eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*', '[jwt]', 'g');
  v_msg := pg_catalog.regexp_replace(v_msg, 'sb_(secret|publishable)_[A-Za-z0-9_-]+', '[key]', 'g');
  v_msg := pg_catalog.regexp_replace(v_msg, '(bearer)[[:space:]]+[^[:space:]]+', '\1 [redacted]', 'gi');
  v_msg := pg_catalog.regexp_replace(v_msg, '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[email]', 'g');
  v_msg := pg_catalog.regexp_replace(v_msg, '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', '[id]', 'g');
  v_msg := pg_catalog.regexp_replace(v_msg, '(https?://[^?[:space:]]*)\?[^[:space:]]*', '\1?[redacted]', 'gi');
  v_msg := pg_catalog.regexp_replace(v_msg, '-?[0-9]{8,}', '[num]', 'g');
  new.message := pg_catalog.left(v_msg, 300);
  return new;
end;
$$;

revoke all on function public.edge_errors_guard() from public, anon, authenticated;

drop trigger if exists edge_errors_guard on public.edge_errors;
create trigger edge_errors_guard
  before insert on public.edge_errors
  for each row execute function public.edge_errors_guard();

-- CATATAN PL/pgSQL: kolom RETURNS TABLE menjadi variabel OUT, jadi
-- semua rujukan kolom tabel berkualifikasi alias.
create or replace function public.edge_errors_claim_alerts(
  p_now timestamptz default now(),
  p_threshold integer default 20
)
returns table (
  fn          text,
  period_key  text,
  error_count integer,
  top_code    text
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_hour text := pg_catalog.to_char(p_now at time zone 'Asia/Jakarta', 'YYYY-MM-DD HH24');
begin
  if p_threshold is null or p_threshold < 1 or p_threshold > 10000 then
    raise exception 'p_threshold harus 1..10000, dapat %', p_threshold;
  end if;
  return query
  with recent as (
    select e.fn, e.code
    from public.edge_errors e
    where e.created_at > p_now - interval '1 hour' and e.created_at <= p_now
  ),
  counted as (
    select r.fn, pg_catalog.count(*)::integer as n,
           (select r2.code from recent r2 where r2.fn = r.fn
             group by r2.code order by pg_catalog.count(*) desc, r2.code limit 1) as top_code
    from recent r
    group by r.fn
    having pg_catalog.count(*) > p_threshold
  ),
  claimed as (
    insert into public.edge_error_alerts as a (fn, period_key, error_count)
    select c.fn, v_hour, c.n
    from counted c
    on conflict on constraint edge_error_alerts_pkey do nothing
    returning a.fn, a.period_key, a.error_count
  )
  select cl.fn, cl.period_key, cl.error_count, c.top_code
  from claimed cl
  join counted c on c.fn = cl.fn
  order by cl.fn;
end;
$$;

revoke all on function public.edge_errors_claim_alerts(timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.edge_errors_claim_alerts(timestamptz, integer)
  to service_role;

create or replace function public.purge_cron_logs(p_keep_days integer default 14)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_keep          integer;
  v_run_id        uuid;
  v_details       bigint := 0;
  v_runs          bigint := 0;
  v_alerts        bigint := 0;
  v_errors        bigint := 0;
  v_edge_errors   bigint := 0;
  v_edge_alerts   bigint := 0;
  v_reauth        bigint := 0;
  v_pairing       bigint := 0;
  v_otp           bigint := 0;
  v_notifications bigint := 0;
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

    if pg_catalog.to_regclass('public.edge_errors') is not null then
      execute 'delete from public.edge_errors where created_at < pg_catalog.now() - interval ''30 days''';
      get diagnostics v_edge_errors = row_count;
    end if;

    if pg_catalog.to_regclass('public.edge_error_alerts') is not null then
      execute 'delete from public.edge_error_alerts where created_at < pg_catalog.now() - interval ''30 days''';
      get diagnostics v_edge_alerts = row_count;
    end if;

    if pg_catalog.to_regclass('public.admin_reauth_attempts') is not null then
      execute 'delete from public.admin_reauth_attempts where created_at < pg_catalog.now() - interval ''90 days''';
      get diagnostics v_reauth = row_count;
    end if;

    if pg_catalog.to_regclass('public.telegram_pairing_attempts') is not null then
      execute 'delete from public.telegram_pairing_attempts where window_started_at < pg_catalog.now() - interval ''90 days''';
      get diagnostics v_pairing = row_count;
    end if;

    if pg_catalog.to_regclass('public.telegram_otp_creation_attempts') is not null then
      execute 'delete from public.telegram_otp_creation_attempts where window_started_at < pg_catalog.now() - interval ''90 days''';
      get diagnostics v_otp = row_count;
    end if;

    if pg_catalog.to_regclass('public.admin_notifications') is not null then
      execute 'delete from public.admin_notifications where read_at is not null and read_at < pg_catalog.now() - interval ''180 days''';
      get diagnostics v_notifications = row_count;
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
    'client_errors', v_errors,
    'edge_errors', v_edge_errors,
    'edge_error_alerts', v_edge_alerts,
    'admin_reauth_attempts', v_reauth,
    'telegram_pairing_attempts', v_pairing,
    'telegram_otp_creation_attempts', v_otp,
    'admin_notifications', v_notifications
  );
end;
$$;

revoke all on function public.purge_cron_logs(integer) from public, anon, authenticated;
grant execute on function public.purge_cron_logs(integer) to service_role;

commit;
