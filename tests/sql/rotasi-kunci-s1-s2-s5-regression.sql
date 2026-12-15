-- Regresi S1/S2/S5 (rotasi kunci 15 Des 2026) untuk database
-- fixture CI sekali pakai. Dijalankan sesudah semua migrasi
-- repo oleh tests/sql/ci-run-release-migrations.sh.
-- Membuktikan: klaim refresh_prices atomik 1x/5 menit, kuota
-- Gemini atomik per jendela, dan role drift_probe_ro hanya
-- SELECT buku besar migrasi (tanpa password, tanpa data).
\set ON_ERROR_STOP on

do $$
declare
  v_user uuid := '00000000-0000-4000-8000-0000000000aa';
  v_allowed boolean;
  v_retry int;
  i int;
begin
  insert into auth.users (id) values (v_user)
    on conflict (id) do nothing;

  -- S1: klaim pertama lolos, klaim kedua dalam 5 menit ditolak
  -- dengan sisa tunggu masuk akal, sesudah jendela lewat lolos.
  select c.allowed, c.retry_after_seconds into v_allowed, v_retry
    from public.claim_refresh_prices_slot(v_user) c;
  if not v_allowed or v_retry <> 0 then
    raise exception 'S1 klaim pertama harus lolos, dapat %/%', v_allowed, v_retry;
  end if;
  select c.allowed, c.retry_after_seconds into v_allowed, v_retry
    from public.claim_refresh_prices_slot(v_user) c;
  if v_allowed or v_retry < 1 or v_retry > 300 then
    raise exception 'S1 klaim kedua harus ditolak 1..300 dtk, dapat %/%', v_allowed, v_retry;
  end if;
  update public.refresh_prices_rate_limits r
     set last_claimed_at = now() - interval '5 minutes 1 second'
   where r.user_id = v_user;
  select c.allowed into v_allowed
    from public.claim_refresh_prices_slot(v_user) c;
  if not v_allowed then
    raise exception 'S1 klaim sesudah 5 menit harus lolos';
  end if;

  -- S2: batas 3 -> tiga lolos, keempat ditolak; jendela lewat
  -- hitungan mulai lagi; jenis lain tidak ikut terkunci.
  for i in 1..3 loop
    if not public.consume_gemini_quota(v_user, 'insight', 3) then
      raise exception 'S2 konsumsi insight ke-% harus lolos', i;
    end if;
  end loop;
  if public.consume_gemini_quota(v_user, 'insight', 3) then
    raise exception 'S2 konsumsi insight ke-4 harus ditolak';
  end if;
  if not public.consume_gemini_quota(v_user, 'ocr', 10) then
    raise exception 'S2 jenis ocr tidak boleh ikut terkunci insight';
  end if;
  update public.gemini_quota_usage q
     set window_start = now() - interval '1 hour 1 second'
   where q.user_id = v_user and q.kind = 'insight';
  if not public.consume_gemini_quota(v_user, 'insight', 3) then
    raise exception 'S2 sesudah jendela 1 jam harus lolos lagi';
  end if;

  -- S2: input tidak valid ditolak keras.
  begin
    perform public.consume_gemini_quota(v_user, 'ngawur', 3);
    raise exception 'S2 kind ngawur harus error';
  exception when others then
    if sqlerrm like 'S2 kind ngawur%' then raise; end if;
  end;

  -- ACL RPC: hanya service_role.
  if has_function_privilege('anon',
       'public.claim_refresh_prices_slot(uuid)', 'execute')
     or has_function_privilege('authenticated',
       'public.claim_refresh_prices_slot(uuid)', 'execute')
     or has_function_privilege('anon',
       'public.consume_gemini_quota(uuid,text,int)', 'execute')
     or has_function_privilege('authenticated',
       'public.consume_gemini_quota(uuid,text,int)', 'execute') then
    raise exception 'RPC S1/S2 tidak boleh dieksekusi anon/authenticated';
  end if;
  if not has_function_privilege('service_role',
       'public.claim_refresh_prices_slot(uuid)', 'execute')
     or not has_function_privilege('service_role',
       'public.consume_gemini_quota(uuid,text,int)', 'execute') then
    raise exception 'RPC S1/S2 harus bisa dieksekusi service_role';
  end if;

  -- S5: role ada, tanpa password, bukan bypass RLS, hanya
  -- SELECT buku besar; tidak bisa menulisnya, tidak bisa
  -- membaca tabel data pengguna.
  if not exists (select 1 from pg_roles
                  where rolname = 'drift_probe_ro'
                    and not rolsuper and not rolbypassrls
                    and not rolcreatedb and not rolcreaterole
                    and not rolreplication and rolconnlimit = 2) then
    raise exception 'S5 role drift_probe_ro atributnya salah';
  end if;
  if exists (select 1 from pg_authid
              where rolname = 'drift_probe_ro'
                and rolpassword is not null) then
    raise exception 'S5 role tidak boleh punya password dari migrasi';
  end if;
  if not has_table_privilege('drift_probe_ro',
       'supabase_migrations.schema_migrations', 'select') then
    raise exception 'S5 role harus bisa SELECT buku besar';
  end if;
  if has_table_privilege('drift_probe_ro',
       'supabase_migrations.schema_migrations', 'insert')
     or has_table_privilege('drift_probe_ro',
       'supabase_migrations.schema_migrations', 'update')
     or has_table_privilege('drift_probe_ro',
       'supabase_migrations.schema_migrations', 'delete') then
    raise exception 'S5 role tidak boleh menulis buku besar';
  end if;
  if to_regclass('public.profiles') is not null
     and has_table_privilege('drift_probe_ro',
       'public.profiles', 'select') then
    raise exception 'S5 role tidak boleh membaca data pengguna';
  end if;
end $$;
