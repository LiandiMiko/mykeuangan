\set ON_ERROR_STOP on
-- Gelombang 2 v3.28: watchdog cron (klaim alarm anti-dobel) dan
-- retensi log. Disposable full-chain fixture; semua baris di-rollback.
begin;

do $$
begin
  if has_function_privilege('authenticated', 'public.cron_watchdog_claim_alerts(timestamptz)', 'execute')
     or has_function_privilege('anon', 'public.cron_watchdog_claim_alerts(timestamptz)', 'execute') then
    raise exception 'watchdog tidak boleh dipanggil klien';
  end if;
  if not has_function_privilege('service_role', 'public.cron_watchdog_claim_alerts(timestamptz)', 'execute') then
    raise exception 'service_role wajib bisa memanggil watchdog';
  end if;
  if has_function_privilege('authenticated', 'public.purge_cron_logs(integer)', 'execute')
     or has_function_privilege('anon', 'public.purge_cron_logs(integer)', 'execute') then
    raise exception 'purge_cron_logs tidak boleh dipanggil klien';
  end if;
  if has_table_privilege('authenticated', 'public.cron_alert_deliveries', 'select')
     or has_table_privilege('anon', 'public.cron_alert_deliveries', 'select') then
    raise exception 'cron_alert_deliveries tidak boleh terbaca klien';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.cron_alert_deliveries'::regclass) then
    raise exception 'RLS cron_alert_deliveries mati';
  end if;
end $$;

delete from public.cron_job_runs;

-- Kondisi awal: recurring sehat, snapshot sukses 30 jam lalu (stale),
-- reminders sukses 1 jam lalu lalu run terbaru error (failed),
-- job lain belum pernah jalan (stale).
insert into public.cron_job_runs (job, started_at, finished_at, status, error) values
  ('recurring', now() - interval '5 hours', now() - interval '5 hours', 'ok', null),
  ('snapshot', now() - interval '30 hours', now() - interval '30 hours', 'ok', null),
  ('reminders', now() - interval '70 minutes', now() - interval '69 minutes', 'ok', null),
  ('reminders', now() - interval '10 minutes', now() - interval '9 minutes', 'error', repeat('e', 400)),
  ('account-cleanup', now() - interval '150 minutes', now() - interval '150 minutes', 'ok', null),
  ('webauthn-purge', now() - interval '3 hours', now() - interval '3 hours', 'ok', null),
  ('cron-log-retention', now() - interval '4 hours', now() - interval '4 hours', 'ok', null),
  -- v3.30 (migrasi 20261228100000): job kurs harian ikut diawasi.
  ('fx_rates', now() - interval '6 hours', now() - interval '6 hours', 'ok', null);

set local role service_role;
do $$
declare
  v text;
  r record;
begin
  select string_agg(job || '=' || reason, ',' order by job) into v
  from public.cron_watchdog_claim_alerts(now());
  if v is distinct from 'reminders=failed,snapshot=stale' then
    raise exception 'klaim pertama salah: %', v;
  end if;
  for r in select * from public.cron_watchdog_claim_alerts(now()) loop
    raise exception 'klaim kedua di hari yang sama harus kosong (anti-spam), dapat %', r.job;
  end loop;
end $$;
reset role;

-- Hari berikutnya (WIB): masalah yang sama boleh dikabarkan lagi sekali.
set local role service_role;
do $$
declare
  v text;
  n int;
begin
  select string_agg(job || '=' || reason, ',' order by job) into v
  from public.cron_watchdog_claim_alerts(now() + interval '1 day');
  -- +1 hari: semua job harian kini stale, reminders juga stale (>3 jam).
  if v is distinct from 'account-cleanup=stale,cron-log-retention=stale,fx_rates=stale,recurring=stale,reminders=stale,snapshot=stale,webauthn-purge=stale' then
    raise exception 'klaim hari berikutnya salah: %', v;
  end if;
  select count(*) into n from public.cron_alert_deliveries;
  if n <> 9 then
    raise exception 'harap 9 klaim tercatat, dapat %', n;
  end if;
end $$;

-- Panjang last_error dipotong 300 karakter.
delete from public.cron_alert_deliveries;
do $$
declare
  r record;
begin
  select * into r from public.cron_watchdog_claim_alerts(now()) where job = 'reminders';
  if char_length(r.last_error) <> 300 or r.threshold <> interval '3 hours' then
    raise exception 'ringkasan error/ambang salah: % %', char_length(r.last_error), r.threshold;
  end if;
end $$;
reset role;

-- Retensi: baris tua dihapus, yang baru tetap; run tercatat ok.
insert into public.cron_job_runs (job, started_at, finished_at, status)
values ('recurring', now() - interval '40 days', now() - interval '40 days', 'ok');
insert into public.cron_alert_deliveries (job, period_key, reason, created_at)
values ('recurring', '2000-01-01:stale', 'stale', now() - interval '31 days');

do $$
declare
  v jsonb;
begin
  v := public.purge_cron_logs(14);
  if (v->>'ok')::boolean is not true or (v->>'cron_job_runs')::int <> 1 or (v->>'cron_alert_deliveries')::int <> 1 then
    raise exception 'hasil retensi salah: %', v;
  end if;
  if exists (select 1 from public.cron_job_runs where started_at < now() - interval '30 days') then
    raise exception 'cron_job_runs tua tidak terhapus';
  end if;
  if not exists (select 1 from public.cron_job_runs where job = 'snapshot') then
    raise exception 'cron_job_runs baru ikut terhapus';
  end if;
  if not exists (select 1 from public.cron_job_runs where job = 'cron-log-retention' and status = 'ok'
                   and finished_at is not null and started_at > now() - interval '1 minute') then
    raise exception 'run retensi tidak tercatat ok';
  end if;
  -- Idempotent: run kedua tidak menghapus apa-apa lagi.
  v := public.purge_cron_logs(14);
  if (v->>'cron_job_runs')::int <> 0 or (v->>'cron_alert_deliveries')::int <> 0 then
    raise exception 'run kedua seharusnya tidak menghapus apa pun: %', v;
  end if;
  begin
    perform public.purge_cron_logs(0);
    raise exception 'p_keep_days 0 seharusnya ditolak';
  exception when raise_exception then
    if sqlerrm !~ '1\.\.365' then
      raise;
    end if;
  end;
end $$;

rollback;
