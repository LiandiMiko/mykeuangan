-- Regresi C3 (15 Des 2026) untuk database fixture CI sekali
-- pakai. Dijalankan sesudah semua migrasi repo oleh
-- tests/sql/ci-run-release-migrations.sh.
-- Membuktikan: authenticated/anon/public tidak punya INSERT
-- profiles (tabel maupun per-kolom), policy mati
-- admins_update_profiles hilang, dan jalur sah tidak rusak —
-- signup via trigger handle_new_user (role 'user'), baca profil
-- sendiri sebagai authenticated, service_role tetap bisa
-- insert/update (jalur admin-user-ops).
\set ON_ERROR_STOP on

do $$
declare
  v_user uuid := '00000000-0000-4000-8000-0000000000c3';
  v_role text;
  v_count int;
begin
  -- Signup sah: insert auth.users memicu handle_new_user.
  insert into auth.users (id, email) values (v_user, 'c3-fixture@example.invalid')
    on conflict (id) do nothing;
  select p.role into v_role from public.profiles p where p.id = v_user;
  if v_role is distinct from 'user' then
    raise exception 'C3 signup trigger harus membuat profil role user, dapat %', v_role;
  end if;

  -- Privilege INSERT tertutup di semua role klien, tabel + kolom.
  if has_table_privilege('authenticated', 'public.profiles', 'insert')
     or has_table_privilege('anon', 'public.profiles', 'insert')
     or has_table_privilege('public', 'public.profiles', 'insert') then
    raise exception 'C3 INSERT profiles masih terbuka untuk role klien (level tabel)';
  end if;
  select count(*) into v_count
    from pg_attribute a
   where a.attrelid = 'public.profiles'::regclass
     and a.attnum > 0 and not a.attisdropped
     and (has_column_privilege('authenticated', 'public.profiles', a.attname, 'insert')
       or has_column_privilege('anon', 'public.profiles', a.attname, 'insert')
       or has_column_privilege('public', 'public.profiles', a.attname, 'insert'));
  if v_count <> 0 then
    raise exception 'C3 INSERT profiles per-kolom masih terbuka di % kolom', v_count;
  end if;

  -- Policy mati hilang; policy baca sendiri tetap ada.
  if exists (select 1 from pg_policies
              where schemaname = 'public' and tablename = 'profiles'
                and policyname = 'admins_update_profiles') then
    raise exception 'C3 policy admins_update_profiles harus sudah dihapus';
  end if;
  if not exists (select 1 from pg_policies
                  where schemaname = 'public' and tablename = 'profiles'
                    and policyname = 'users_read_own_profile') then
    raise exception 'C3 policy users_read_own_profile tidak boleh ikut hilang';
  end if;

  -- Jalur sah dipertahankan di level privilege.
  if not has_table_privilege('authenticated', 'public.profiles', 'select') then
    raise exception 'C3 authenticated harus tetap bisa SELECT profiles (RLS membatasi baris)';
  end if;
  if has_table_privilege('authenticated', 'public.profiles', 'update') then
    raise exception 'C3 UPDATE profiles authenticated harus tetap tertutup (Gelombang 1)';
  end if;
end;
$$;

-- Perilaku nyata sebagai authenticated: baca sendiri bisa,
-- insert profil (apalagi role admin) dan update role ditolak.
begin;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000c3', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
do $$
declare
  v_count int;
begin
  select count(*) into v_count from public.profiles p
   where p.id = '00000000-0000-4000-8000-0000000000c3';
  if v_count <> 1 then
    raise exception 'C3 authenticated harus bisa membaca profil sendiri, dapat % baris', v_count;
  end if;
  begin
    insert into public.profiles (id, email, role)
    values ('00000000-0000-4000-8000-0000000000c4', 'c3-attacker@example.invalid', 'admin');
    raise exception 'C3 INSERT profiles sebagai authenticated harus ditolak';
  exception when insufficient_privilege then
    null; -- ditolak di level privilege: yang diinginkan
  end;
  begin
    update public.profiles p set role = 'admin'
     where p.id = '00000000-0000-4000-8000-0000000000c3';
    raise exception 'C3 UPDATE role sebagai authenticated harus ditolak';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;
rollback;

-- Jalur admin sah: service_role tetap bisa update role/status
-- (admin-user-ops) — lalu kembalikan supaya fixture bersih.
begin;
set local role service_role;
update public.profiles p set status = 'suspended'
 where p.id = '00000000-0000-4000-8000-0000000000c3';
do $$
begin
  if not exists (select 1 from public.profiles p
                  where p.id = '00000000-0000-4000-8000-0000000000c3'
                    and p.status = 'suspended') then
    raise exception 'C3 service_role harus tetap bisa update profiles';
  end if;
end;
$$;
rollback;
