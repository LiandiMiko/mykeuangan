-- Gelombang 2 v3.28: alarm Telegram bila job cron mati.
--
-- Latar: cron_job_runs (20261128010000) dan panel get_cron_job_health
-- (20261130010000, daftar job diperbarui 20261210020000) hanya
-- terlihat bila admin membuka panel. Job yang berhenti diam-diam
-- (mis. jadwal pg_cron hilang, Edge Function gagal deploy) baru
-- ketahuan berhari-hari kemudian.
--
-- Mekanisme:
--   * pg_cron memanggil telegram-bot job 'cron_watchdog' tiap jam
--     (x-cron-secret dari Vault, pola schedule.sql yang sama).
--   * Edge Function memanggil cron_watchdog_claim_alerts(): fungsi
--     ini menilai tiap job terjadwal dari cron_job_runs lalu MENGKLAIM
--     baris anti-dobel di cron_alert_deliveries (PK job+period_key,
--     INSERT ... ON CONFLICT DO NOTHING). Hanya klaim baru yang
--     dikembalikan, jadi satu masalah per job dikirim paling banyak
--     sekali per hari WIB per jenis alasan, berapa pun run watchdog.
--   * Edge Function mengirim ke chat Telegram admin aktif yang
--     sudah pairing (jalur send() yang ada, bot personal bila ada).
--     Bila tidak satu pun pesan terkirim, klaim dilepas (DELETE)
--     supaya run berikutnya mencoba lagi.
--
-- Alasan:
--   stale  = tidak ada run status 'ok' dalam ambang job itu
--            (termasuk belum pernah sukses sama sekali);
--   failed = run terbaru berstatus 'error' dan lebih baru dari run
--            sukses terakhir (masih dalam ambang).
--
-- Ambang (jadwal di supabase/schedule.sql):
--   reminders tiap jam -> 3 jam; job harian -> 26 jam.
--
-- Akses: tabel RLS aktif tanpa policy klien + REVOKE; fungsi
-- SECURITY INVOKER dengan EXECUTE hanya service_role (service_role
-- sudah punya grant tabel dan melewati RLS). Fungsi tidak memanggil
-- jaringan; pengiriman ada di Edge Function.
-- Idempotent: IF NOT EXISTS / CREATE OR REPLACE.
begin;

create table if not exists public.cron_alert_deliveries (
  job        text not null,
  period_key text not null,
  reason     text not null,
  created_at timestamptz not null default now(),
  primary key (job, period_key),
  constraint cron_alert_deliveries_reason_check
    check (reason in ('stale', 'failed'))
);

create index if not exists cron_alert_deliveries_created_at_idx
  on public.cron_alert_deliveries (created_at);

alter table public.cron_alert_deliveries enable row level security;

revoke all on table public.cron_alert_deliveries from public, anon, authenticated;
grant select, insert, delete on table public.cron_alert_deliveries to service_role;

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
  with expected (job, threshold) as (
    values
      ('recurring'::text, interval '26 hours'),
      ('account-cleanup', interval '26 hours'),
      ('webauthn-purge', interval '26 hours'),
      ('snapshot', interval '26 hours'),
      ('cron-log-retention', interval '26 hours'),
      ('reminders', interval '3 hours')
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
