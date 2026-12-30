-- Gelombang 4 v3.40: kurs valas harian otomatis sebagai USULAN.
--
-- Latar: konversi valas ke Rupiah memakai kurs manual pengguna
-- (settings 'currencyRatesManual', migrasi G5). Pengguna harus
-- mencari kurs sendiri tiap kali. Tabel global ini diisi sekali sehari
-- oleh job 'fx_rates' Edge Function telegram-bot (service role) dari
-- currency-api; klien hanya MEMBACA dan menampilkannya sebagai usulan
-- di Pengaturan. Kurs tersimpan pengguna baru berubah saat pengguna
-- menekan "Pakai" (api_saveCurrencyRates) — tidak ada penimpaan diam-
-- diam, tidak ada transaksi yang tercatat.
--
-- Isi:
--   1. public.fx_rates_daily (PK currency+rate_date): kode ISO 4217
--      tiga huruf (bukan IDR), rate_idr > 0 dan < 1.000.000 (batas
--      kasar; rentang per mata uang divalidasi job sebelum menulis),
--      source 1..40 karakter.
--   2. RLS aktif. SELECT hanya authenticated (policy using true, pola
--      theme_catalog); anon tanpa grant. Tidak ada grant/policy tulis
--      untuk klien: hanya service_role (job).
--   3. purge_fx_rates_daily(p_keep_days): retensi (default 90 hari
--      menurut tanggal WIB), dipanggil job sesudah upsert berhasil.
--      SECURITY INVOKER, EXECUTE hanya service_role.
--   4. cron_watchdog_claim_alerts() dibuat ulang dengan job 'fx_rates'
--      (ambang 26 jam) supaya alarm Telegram v3.28 ikut mengawasinya.
--      Badan fungsi sama persis dengan 20261227130100 kecuali satu
--      baris daftar job.
--
-- Urutan pasang: migrasi ini -> deploy telegram-bot (fx-rates.ts +
-- jobs.ts) -> jadwal mk-fx-rates (supabase/schedule.sql) -> jalankan
-- job sekali manual. Sebelum run pertama, watchdog akan menandai
-- fx_rates 'stale' (belum pernah sukses).
-- Idempotent: IF NOT EXISTS / CREATE OR REPLACE / DROP POLICY IF EXISTS.
begin;

create table if not exists public.fx_rates_daily (
  currency   text not null,
  rate_date  date not null,
  rate_idr   numeric not null,
  source     text not null,
  fetched_at timestamptz not null default now(),
  constraint fx_rates_daily_pkey primary key (currency, rate_date),
  constraint fx_rates_daily_currency_check
    check (currency ~ '^[A-Z]{3}$' and currency <> 'IDR'),
  constraint fx_rates_daily_rate_check
    check (rate_idr > 0 and rate_idr < 1000000),
  constraint fx_rates_daily_source_check
    check (char_length(source) between 1 and 40)
);

create index if not exists fx_rates_daily_rate_date_idx
  on public.fx_rates_daily (rate_date);

alter table public.fx_rates_daily enable row level security;

revoke all on table public.fx_rates_daily from public, anon, authenticated;
grant select on table public.fx_rates_daily to authenticated;
grant select, insert, update, delete on table public.fx_rates_daily to service_role;

-- Data pasar global, bukan data pengguna: pola baca theme_catalog
-- (using true). Sengaja tanpa is_active_user() supaya hitungan policy
-- initplan v3.27 (tests/sql/rls-active-user-initplan-regression.sql)
-- tetap berarti "policy data pengguna".
drop policy if exists fx_rates_daily_select_authenticated on public.fx_rates_daily;
create policy fx_rates_daily_select_authenticated on public.fx_rates_daily
  for select to authenticated
  using (true);

create or replace function public.purge_fx_rates_daily(p_keep_days integer default 90)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_deleted integer := 0;
begin
  if p_keep_days is null or p_keep_days < 7 or p_keep_days > 3650 then
    raise exception 'p_keep_days harus 7..3650, dapat %', p_keep_days;
  end if;
  delete from public.fx_rates_daily f
   where f.rate_date < (pg_catalog.now() at time zone 'Asia/Jakarta')::date - p_keep_days;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.purge_fx_rates_daily(integer) from public, anon, authenticated;
grant execute on function public.purge_fx_rates_daily(integer) to service_role;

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
      ('fx_rates', interval '26 hours'),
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
