\set ON_ERROR_STOP on
-- Gelombang 2 v3.28: pencatat error klien. Disposable full-chain
-- fixture; semua baris di-rollback.
begin;

do $$
begin
  if has_function_privilege('anon', 'public.log_client_error(text, text, text, text, integer, integer, text, text, text)', 'execute') then
    raise exception 'anon tidak boleh memanggil log_client_error';
  end if;
  if not has_function_privilege('authenticated', 'public.log_client_error(text, text, text, text, integer, integer, text, text, text)', 'execute') then
    raise exception 'authenticated wajib bisa memanggil log_client_error';
  end if;
  if has_function_privilege('authenticated', 'public.client_error_scrub(text, integer, boolean)', 'execute')
     or has_function_privilege('anon', 'public.client_error_scrub(text, integer, boolean)', 'execute')
     or has_function_privilege('authenticated', 'public.client_error_stack_frames(text)', 'execute')
     or has_function_privilege('anon', 'public.client_error_stack_frames(text)', 'execute') then
    raise exception 'helper scrub/stack tidak boleh dipanggil klien';
  end if;
  if not exists (select 1 from pg_proc
                 where oid = 'public.client_error_stack_frames(text)'::regprocedure
                   and proconfig @> array['search_path=""']) then
    raise exception 'client_error_stack_frames wajib search_path kosong';
  end if;
  if has_table_privilege('authenticated', 'public.client_errors', 'insert')
     or has_table_privilege('authenticated', 'public.client_errors', 'update')
     or has_table_privilege('authenticated', 'public.client_errors', 'delete')
     or has_table_privilege('anon', 'public.client_errors', 'select')
     or has_table_privilege('anon', 'public.client_errors', 'insert') then
    raise exception 'client_errors hanya boleh ditulis lewat RPC';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.client_errors'::regclass) then
    raise exception 'RLS client_errors mati';
  end if;
  if (select prosecdef from pg_proc where oid = 'public.log_client_error(text, text, text, text, integer, integer, text, text, text)'::regprocedure) is not true then
    raise exception 'log_client_error harus SECURITY DEFINER (klien tanpa grant INSERT)';
  end if;
  if not exists (select 1 from pg_proc
                 where oid = 'public.log_client_error(text, text, text, text, integer, integer, text, text, text)'::regprocedure
                   and proconfig @> array['search_path=""']) then
    raise exception 'log_client_error wajib search_path kosong';
  end if;
end $$;

-- Penyaring: email, JWT, string acak panjang, nominal, query/fragmen URL.
do $$
declare
  v text;
begin
  v := public.client_error_scrub(
    'Gagal simpan budi@contoh.id nominal 25.000 token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig '
    || 'di https://app.example/auth-callback#access_token=rahasia&x=1 kunci '
    || repeat('a1B2', 10), 300, true);
  if v ~ 'budi@' or v ~ '25\.000' or v ~ 'eyJ' or v ~ 'access_token' or v ~ 'rahasia' or v ~ 'a1B2a1B2' then
    raise exception 'scrub bocor: %', v;
  end if;
  if v !~ '\[email\]' or v !~ '\[n\]' or v !~ '\[token\]' or v !~ 'https://app.example/auth-callback' then
    raise exception 'scrub tidak memberi penanda yang diharapkan: %', v;
  end if;
  v := public.client_error_scrub('at f (https://x.example/app/ui-shell.js?v=3:1234:56)', 2000, false);
  if v <> 'at f (https://x.example/app/ui-shell.js)' then
    raise exception 'stack: query string URL harus dibuang: %', v;
  end if;
  if char_length(public.client_error_scrub(repeat('x ', 400), 300, true)) > 300 then
    raise exception 'scrub tidak memotong ke batas';
  end if;
end $$;

-- Review F4: stack hanya baris frame. Baris "Nama: pesan" V8 (salinan
-- pesan mentah) dan teks bebas dibuang; frame V8 + Firefox/Safari tetap.
do $$
declare
  v text;
begin
  v := public.client_error_stack_frames(
    E'TypeError: gagal budi@contoh.id 25000\r\n'
    || E'    at simpan (https://a.example/app/x.js?t=1:1:2)\n'
    || E'catatan bebas budi@contoh.id\n'
    || E'tambah@https://a.example/app/y.js:3:4\n'
    || E'    at async Promise.all (index 0)');
  if v is distinct from E'    at simpan (https://a.example/app/x.js?t=1:1:2)\n'
                        || E'tambah@https://a.example/app/y.js:3:4\n'
                        || E'    at async Promise.all (index 0)' then
    raise exception 'filter frame salah: %', v;
  end if;
  if public.client_error_stack_frames(E'Error: hanya pesan\nbaris lain') is not null then
    raise exception 'stack tanpa frame harus null';
  end if;
  if public.client_error_stack_frames(null) is not null then
    raise exception 'stack null harus tetap null';
  end if;
end $$;

insert into auth.users(id, email) values
  ('83000000-0000-0000-0000-000000000001', 'err-a@example.test'),
  ('83000000-0000-0000-0000-000000000002', 'err-b@example.test'),
  ('83000000-0000-0000-0000-000000000003', 'err-admin@example.test');
insert into public.profiles(id, email, status) values
  ('83000000-0000-0000-0000-000000000001', 'err-a@example.test', 'active'),
  ('83000000-0000-0000-0000-000000000002', 'err-b@example.test', 'suspended'),
  ('83000000-0000-0000-0000-000000000003', 'err-admin@example.test', 'active')
on conflict (id) do update set status = excluded.status;
update public.profiles set role = 'admin' where id = '83000000-0000-0000-0000-000000000003';

-- Tanpa sesi (anon / auth.uid() null): ditolak diam-diam.
do $$
begin
  if public.log_client_error('error', 'tanpa sesi') then
    raise exception 'tanpa auth.uid() harus ditolak';
  end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '83000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
do $$
declare
  i int;
  accepted int := 0;
begin
  if public.log_client_error('bukan-jenis', 'x') then
    raise exception 'jenis tidak dikenal harus ditolak';
  end if;
  if public.log_client_error('error', repeat('x', 17000)) then
    raise exception 'payload > 16 KB harus ditolak utuh';
  end if;
  if public.log_client_error('error', '   ') then
    raise exception 'pesan kosong harus ditolak';
  end if;
  for i in 1..12 loop
    if public.log_client_error('error', 'TypeError ' || i,
         E'TypeError: rahasia budi@contoh.id\n    at f (https://x/app/a.js:1:2)',
         'https://x/app/a.js?token=abc', 1, 2, '3.28.0', 'android', 'abc123') then
      accepted := accepted + 1;
    end if;
  end loop;
  if accepted <> 10 then
    raise exception 'batas 10 per menit tidak berlaku, diterima %', accepted;
  end if;
  -- Bukan admin: tidak bisa membaca barisnya sendiri.
  if exists (select 1 from public.client_errors) then
    raise exception 'non-admin tidak boleh membaca client_errors';
  end if;
  begin
    insert into public.client_errors(user_id, kind, message)
    values ('83000000-0000-0000-0000-000000000001', 'error', 'langsung');
    raise exception 'insert langsung seharusnya ditolak';
  exception when insufficient_privilege then
    null;
  end;
end $$;
reset role;

do $$
begin
  if (select count(*) from public.client_errors
      where user_id = '83000000-0000-0000-0000-000000000001') <> 10 then
    raise exception 'jumlah baris tidak 10';
  end if;
  if exists (select 1 from public.client_errors where source ~ 'token' or source ~ '\?') then
    raise exception 'query string sumber tidak dibuang';
  end if;
  if exists (select 1 from public.client_errors
             where user_id = '83000000-0000-0000-0000-000000000001'
               and stack is distinct from 'at f (https://x/app/a.js:1:2)') then
    raise exception 'stack tersimpan harus hanya baris frame (tanpa "TypeError: ..." / email)';
  end if;
  if exists (select 1 from public.client_errors where platform <> 'android' or app_version <> '3.28.0') then
    raise exception 'platform/app_version tervalidasi hilang';
  end if;
end $$;

-- Jendela menit lewat: kuota menit terbuka lagi, kuota harian tetap.
update public.client_errors set created_at = now() - interval '2 minutes'
where user_id = '83000000-0000-0000-0000-000000000001';

set local role authenticated;
select set_config('request.jwt.claim.sub', '83000000-0000-0000-0000-000000000001', true);
do $$
begin
  if not public.log_client_error('unhandledrejection', 'lagi', null, null, null, null, 'v<script>', 'desktop', 'BUKAN_HEX!') then
    raise exception 'jendela menit lewat seharusnya membuka kuota';
  end if;
end $$;
reset role;

do $$
begin
  if not exists (select 1 from public.client_errors
                 where message = 'lagi' and app_version is null and platform is null and fingerprint is null) then
    raise exception 'nilai tidak valid harus disimpan sebagai null, bukan ditolak/diteruskan';
  end if;
end $$;

-- Kuota harian 200.
update public.client_errors set created_at = now() - interval '2 hours'
where user_id = '83000000-0000-0000-0000-000000000001';
insert into public.client_errors(user_id, created_at, kind, message)
select '83000000-0000-0000-0000-000000000001', now() - interval '3 hours', 'error', 'isi ' || g
from generate_series(1, 189) g;

set local role authenticated;
select set_config('request.jwt.claim.sub', '83000000-0000-0000-0000-000000000001', true);
do $$
begin
  if public.log_client_error('error', 'lewat kuota harian') then
    raise exception 'kuota 200 per 24 jam tidak berlaku';
  end if;
end $$;

-- Akun nonaktif ditolak.
select set_config('request.jwt.claim.sub', '83000000-0000-0000-0000-000000000002', true);
do $$
begin
  if public.log_client_error('error', 'akun nonaktif') then
    raise exception 'akun nonaktif harus ditolak';
  end if;
end $$;

-- Admin aktif membaca semua baris.
select set_config('request.jwt.claim.sub', '83000000-0000-0000-0000-000000000003', true);
do $$
begin
  if (select count(*) from public.client_errors) < 200 then
    raise exception 'admin harus bisa membaca client_errors';
  end if;
end $$;
reset role;

rollback;
