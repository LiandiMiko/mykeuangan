\set ON_ERROR_STOP on
-- Gelombang 4 v3.40: kurs valas harian (usulan). authenticated hanya
-- membaca, anon tidak bisa membaca, penulisan hanya service_role,
-- CHECK menolak nilai aneh, retensi lewat purge_fx_rates_daily.
-- Disposable full-chain fixture; semua baris di-rollback.
begin;

do $$
begin
  if not (select relrowsecurity from pg_class where oid = 'public.fx_rates_daily'::regclass) then
    raise exception 'RLS fx_rates_daily mati';
  end if;
  if has_table_privilege('anon', 'public.fx_rates_daily', 'select')
     or has_table_privilege('anon', 'public.fx_rates_daily', 'insert') then
    raise exception 'anon tidak boleh punya grant fx_rates_daily';
  end if;
  if not has_table_privilege('authenticated', 'public.fx_rates_daily', 'select') then
    raise exception 'authenticated wajib bisa membaca fx_rates_daily';
  end if;
  if has_table_privilege('authenticated', 'public.fx_rates_daily', 'insert')
     or has_table_privilege('authenticated', 'public.fx_rates_daily', 'update')
     or has_table_privilege('authenticated', 'public.fx_rates_daily', 'delete')
     or has_table_privilege('authenticated', 'public.fx_rates_daily', 'truncate') then
    raise exception 'authenticated tidak boleh menulis fx_rates_daily';
  end if;
  if not has_table_privilege('service_role', 'public.fx_rates_daily', 'insert')
     or not has_table_privilege('service_role', 'public.fx_rates_daily', 'update')
     or not has_table_privilege('service_role', 'public.fx_rates_daily', 'delete') then
    raise exception 'service_role wajib bisa menulis fx_rates_daily';
  end if;
  if (select string_agg(policyname || ':' || cmd || ':' || array_to_string(roles, '+'), ',')
      from pg_policies where schemaname = 'public' and tablename = 'fx_rates_daily')
     is distinct from 'fx_rates_daily_select_authenticated:SELECT:authenticated' then
    raise exception 'policy fx_rates_daily harus satu SELECT untuk authenticated';
  end if;
  if has_function_privilege('authenticated', 'public.purge_fx_rates_daily(integer)', 'execute')
     or has_function_privilege('anon', 'public.purge_fx_rates_daily(integer)', 'execute') then
    raise exception 'purge_fx_rates_daily tidak boleh dipanggil klien';
  end if;
  if not has_function_privilege('service_role', 'public.purge_fx_rates_daily(integer)', 'execute') then
    raise exception 'service_role wajib bisa memanggil purge_fx_rates_daily';
  end if;
  if not exists (select 1 from pg_proc
                 where oid = 'public.purge_fx_rates_daily(integer)'::regprocedure
                   and proconfig @> array['search_path=""'] and not prosecdef) then
    raise exception 'purge_fx_rates_daily wajib SECURITY INVOKER + search_path kosong';
  end if;
end $$;

-- Penulis sah (service_role) mengisi data; CHECK menolak nilai aneh.
set local role service_role;
insert into public.fx_rates_daily (currency, rate_date, rate_idr, source, fetched_at) values
  ('USD', (now() at time zone 'Asia/Jakarta')::date, 18444.8967, 'currency-api', now()),
  ('JPY', (now() at time zone 'Asia/Jakarta')::date, 113.6086, 'currency-api', now()),
  ('USD', (now() at time zone 'Asia/Jakarta')::date - 120, 16000, 'currency-api', now() - interval '120 days');
do $$
declare
  v_bad text;
begin
  foreach v_bad in array array['usd', 'IDR', 'USDT', 'U1D'] loop
    begin
      insert into public.fx_rates_daily (currency, rate_date, rate_idr, source)
      values (v_bad, '2026-12-01', 1000, 'currency-api');
      raise exception 'currency % seharusnya ditolak', v_bad;
    exception when check_violation then null;
    end;
  end loop;
  begin
    insert into public.fx_rates_daily (currency, rate_date, rate_idr, source) values ('EUR', '2026-12-01', 0, 'currency-api');
    raise exception 'rate 0 seharusnya ditolak';
  exception when check_violation then null;
  end;
  begin
    insert into public.fx_rates_daily (currency, rate_date, rate_idr, source) values ('EUR', '2026-12-01', 1000000, 'currency-api');
    raise exception 'rate >= 1.000.000 seharusnya ditolak';
  exception when check_violation then null;
  end;
  begin
    insert into public.fx_rates_daily (currency, rate_date, rate_idr, source) values ('EUR', '2026-12-01', 19000, '');
    raise exception 'source kosong seharusnya ditolak';
  exception when check_violation then null;
  end;
  begin
    insert into public.fx_rates_daily (currency, rate_date, rate_idr, source)
    values ('USD', (now() at time zone 'Asia/Jakarta')::date, 18000, 'currency-api');
    raise exception 'PK currency+rate_date seharusnya menolak dobel';
  exception when unique_violation then null;
  end;
end $$;
reset role;

-- authenticated (akun aktif) membaca, tapi tidak bisa menulis.
insert into auth.users(id, email) values
  ('83000000-0000-0000-0000-000000000001', 'fx-rates-a@example.test');
insert into public.profiles(id, email, status) values
  ('83000000-0000-0000-0000-000000000001', 'fx-rates-a@example.test', 'active')
on conflict (id) do update set status = 'active';

set local role authenticated;
set local request.jwt.claims = '{"sub":"83000000-0000-0000-0000-000000000001","role":"authenticated"}';
do $$
declare
  n int;
begin
  select count(*) into n from public.fx_rates_daily;
  if n <> 3 then
    raise exception 'authenticated harus membaca 3 baris kurs, dapat %', n;
  end if;
  begin
    insert into public.fx_rates_daily (currency, rate_date, rate_idr, source) values ('SGD', '2026-12-01', 14000, 'klien');
    raise exception 'authenticated seharusnya tidak bisa INSERT';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.fx_rates_daily set rate_idr = 1 where currency = 'USD';
    raise exception 'authenticated seharusnya tidak bisa UPDATE';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.fx_rates_daily where currency = 'USD';
    raise exception 'authenticated seharusnya tidak bisa DELETE';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.purge_fx_rates_daily(90);
    raise exception 'authenticated seharusnya tidak bisa purge';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- anon tidak bisa membaca sama sekali.
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
do $$
declare
  n int;
begin
  begin
    select count(*) into n from public.fx_rates_daily;
    raise exception 'anon seharusnya tidak bisa membaca fx_rates_daily (dapat % baris)', n;
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- Retensi: hanya baris lebih tua dari batas yang dibuang, idempotent.
set local role service_role;
do $$
declare
  v int;
begin
  v := public.purge_fx_rates_daily(90);
  if v <> 1 then
    raise exception 'purge harus membuang 1 baris tua, dapat %', v;
  end if;
  if (select count(*) from public.fx_rates_daily) <> 2 then
    raise exception 'baris kurs baru ikut terhapus';
  end if;
  v := public.purge_fx_rates_daily(90);
  if v <> 0 then
    raise exception 'purge kedua seharusnya 0, dapat %', v;
  end if;
  begin
    perform public.purge_fx_rates_daily(0);
    raise exception 'p_keep_days 0 seharusnya ditolak';
  exception when raise_exception then
    if sqlerrm !~ '7\.\.3650' then
      raise;
    end if;
  end;
end $$;
reset role;

-- Watchdog v3.28 ikut mengawasi job fx_rates (ambang 26 jam). Sejak
-- audit 096 baris daftar job boleh membawa nama jadwal pg_cron-nya.
do $$
begin
  if pg_get_functiondef('public.cron_watchdog_claim_alerts(timestamptz)'::regprocedure)
     !~ $re$\('fx_rates', interval '26 hours'(, 'mk-fx-rates')?\)$re$ then
    raise exception 'watchdog belum mengawasi fx_rates';
  end if;
end $$;

rollback;
