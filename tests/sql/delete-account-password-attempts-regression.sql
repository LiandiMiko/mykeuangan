\set ON_ERROR_STOP on
-- Gelombang 1 v3.27: batas percobaan password delete-account
-- (5 gagal / 15 menit per pengguna). Disposable full-chain fixture;
-- semua baris di-rollback.
begin;

insert into auth.users(id, email) values
  ('82000000-0000-0000-0000-000000000001', 'hapus-akun-a@example.test'),
  ('82000000-0000-0000-0000-000000000002', 'hapus-akun-b@example.test');

do $$
begin
  if has_function_privilege('anon', 'public.delete_account_begin_password_attempt(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.delete_account_begin_password_attempt(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.delete_account_clear_password_attempts(uuid)', 'execute') then
    raise exception 'RPC percobaan password tidak boleh bisa dipanggil klien';
  end if;
  if not has_function_privilege('service_role', 'public.delete_account_begin_password_attempt(uuid)', 'execute')
     or not has_function_privilege('service_role', 'public.delete_account_clear_password_attempts(uuid)', 'execute') then
    raise exception 'service_role wajib bisa memanggil RPC percobaan password';
  end if;
  if has_table_privilege('authenticated', 'public.delete_account_password_failures', 'select')
     or has_table_privilege('anon', 'public.delete_account_password_failures', 'select') then
    raise exception 'tabel percobaan password tidak boleh terbaca klien';
  end if;
  if not (select relrowsecurity from pg_class
          where oid = 'public.delete_account_password_failures'::regclass) then
    raise exception 'RLS tabel percobaan password mati';
  end if;
end $$;

set local role service_role;
do $$
declare
  a uuid := '82000000-0000-0000-0000-000000000001';
  b uuid := '82000000-0000-0000-0000-000000000002';
  r record;
  i int;
begin
  for i in 1..5 loop
    select * into r from public.delete_account_begin_password_attempt(a);
    if not r.allowed then
      raise exception 'percobaan ke-% seharusnya diizinkan', i;
    end if;
  end loop;

  select * into r from public.delete_account_begin_password_attempt(a);
  if r.allowed or r.retry_after_seconds not between 1 and 900 then
    raise exception 'percobaan ke-6 harus dikunci dengan sisa detik 1..900: %', row_to_json(r);
  end if;
  if (select count(*) from public.delete_account_password_failures where user_id = a) <> 5 then
    raise exception 'percobaan saat terkunci tidak boleh dicatat';
  end if;

  -- Pengguna lain tidak ikut terkunci.
  select * into r from public.delete_account_begin_password_attempt(b);
  if not r.allowed then
    raise exception 'kunci bocor ke pengguna lain';
  end if;
end $$;
reset role;

-- Kegagalan lama di luar jendela tidak dihitung (geser waktu sebagai
-- pemilik tabel, bukan lewat RPC).
update public.delete_account_password_failures
   set created_at = now() - interval '16 minutes'
 where user_id = '82000000-0000-0000-0000-000000000001';

set local role service_role;
do $$
declare
  a uuid := '82000000-0000-0000-0000-000000000001';
  b uuid := '82000000-0000-0000-0000-000000000002';
  r record;
begin
  select * into r from public.delete_account_begin_password_attempt(a);
  if not r.allowed then
    raise exception 'jendela 15 menit lewat seharusnya membuka kunci';
  end if;
  if (select count(*) from public.delete_account_password_failures where user_id = a) <> 1 then
    raise exception 'catatan di luar jendela seharusnya dibuang';
  end if;

  -- Password benar menghapus catatan.
  perform public.delete_account_clear_password_attempts(a);
  if exists (select 1 from public.delete_account_password_failures where user_id = a) then
    raise exception 'clear tidak menghapus catatan';
  end if;
  if not exists (select 1 from public.delete_account_password_failures where user_id = b) then
    raise exception 'clear menghapus catatan pengguna lain';
  end if;
end $$;
reset role;
rollback;
