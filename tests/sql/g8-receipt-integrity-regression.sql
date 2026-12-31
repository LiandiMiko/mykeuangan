\set ON_ERROR_STOP on
-- Gelombang 8 paket B: struk yatim + kuota dari storage. Disposable
-- full-chain fixture; semua baris (termasuk skema storage tiruan) di-rollback.
begin;

insert into auth.users(id, email) values
  ('88000000-0000-0000-0000-000000000001', 'struk-a@example.test'),
  ('88000000-0000-0000-0000-000000000002', 'struk-b@example.test');
insert into public.profiles(id, email, status) values
  ('88000000-0000-0000-0000-000000000001', 'struk-a@example.test', 'active'),
  ('88000000-0000-0000-0000-000000000002', 'struk-b@example.test', 'active')
on conflict (id) do update set status = 'active';
insert into public.transactions(id, user_id, tanggal, tipe, kategori, nominal) values
  ('88000000-0000-0000-0000-0000000000a1', '88000000-0000-0000-0000-000000000001', current_date, 'Pengeluaran', 'Struk', 10),
  ('88000000-0000-0000-0000-0000000000a2', '88000000-0000-0000-0000-000000000001', current_date, 'Pengeluaran', 'Struk', 20),
  ('88000000-0000-0000-0000-0000000000b1', '88000000-0000-0000-0000-000000000002', current_date, 'Pengeluaran', 'Struk', 30);

do $$
begin
  if has_table_privilege('authenticated', 'public.receipt_purge_queue', 'select')
     or has_table_privilege('authenticated', 'public.receipt_purge_queue', 'insert')
     or has_table_privilege('authenticated', 'public.receipt_purge_queue', 'delete')
     or has_table_privilege('anon', 'public.receipt_purge_queue', 'select') then
    raise exception 'antrean purge tidak boleh tersentuh klien';
  end if;
  if not has_table_privilege('service_role', 'public.receipt_purge_queue', 'delete') then
    raise exception 'service_role wajib bisa mengosongkan antrean';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.receipt_purge_queue'::regclass) then
    raise exception 'RLS antrean purge mati';
  end if;
  if has_function_privilege('authenticated', 'public.receipt_usage(uuid)', 'execute')
     or has_function_privilege('anon', 'public.receipt_usage(uuid)', 'execute') then
    raise exception 'receipt_usage tidak boleh dipanggil klien';
  end if;
  if not (select prosecdef from pg_proc where oid = 'public.guard_transaction_attachment()'::regprocedure) then
    raise exception 'guard lampiran harus security definer untuk membaca storage';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'transaction_attachments_queue_purge'
                   and tgrelid = 'public.transaction_attachments'::regclass and not tgisinternal) then
    raise exception 'trigger antrean purge tidak terpasang';
  end if;
end $$;

-- Pengguna A: DELETE baris langsung dan hapus transaksi (cascade) sama-sama
-- menjadwalkan berkasnya; lampiran pengguna lain ditolak guard.
set local role authenticated;
select set_config('request.jwt.claim.sub', '88000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
do $$
declare
  a uuid := '88000000-0000-0000-0000-000000000001';
  b uuid := '88000000-0000-0000-0000-000000000002';
  t1 uuid := '88000000-0000-0000-0000-0000000000a1';
  t2 uuid := '88000000-0000-0000-0000-0000000000a2';
  tb uuid := '88000000-0000-0000-0000-0000000000b1';
  x1 uuid := '88000000-0000-0000-0000-00000000c001';
  x2 uuid := '88000000-0000-0000-0000-00000000c002';
  xb uuid := '88000000-0000-0000-0000-00000000c0b1';
begin
  insert into public.transaction_attachments(id, user_id, transaction_id, storage_path, size_bytes)
  values (x1, a, t1, a || '/' || t1 || '/' || x1 || '.jpg', 1000),
         (x2, a, t2, a || '/' || t2 || '/' || x2 || '.jpg', 2000);

  begin
    insert into public.transaction_attachments(id, user_id, transaction_id, storage_path, size_bytes)
    values (xb, b, tb, b || '/' || tb || '/' || xb || '.jpg', 1000);
    raise exception 'lampiran atas nama pengguna lain diterima';
  exception when insufficient_privilege then
    if sqlerrm <> 'Lampiran hanya boleh untuk akun sendiri.' then raise; end if;
  end;

  delete from public.transaction_attachments where id = x1;
  delete from public.transactions where id = t2;
end $$;
reset role;

do $$
declare
  a uuid := '88000000-0000-0000-0000-000000000001';
begin
  if (select count(*) from public.receipt_purge_queue where user_id = a) <> 2 then
    raise exception 'DELETE langsung + cascade transaksi harus mengantre 2 berkas, dapat %',
      (select count(*) from public.receipt_purge_queue where user_id = a);
  end if;
  if not exists (select 1 from public.receipt_purge_queue
                 where storage_path = a || '/88000000-0000-0000-0000-0000000000a1/88000000-0000-0000-0000-00000000c001.jpg') then
    raise exception 'path DELETE langsung tidak diantre';
  end if;
end $$;

-- Retry klien dengan id yang sama mencabut path dari antrean.
set local role authenticated;
do $$
declare
  a uuid := '88000000-0000-0000-0000-000000000001';
  t1 uuid := '88000000-0000-0000-0000-0000000000a1';
  x1 uuid := '88000000-0000-0000-0000-00000000c001';
begin
  insert into public.transaction_attachments(id, user_id, transaction_id, storage_path, size_bytes)
  values (x1, a, t1, a || '/' || t1 || '/' || x1 || '.jpg', 1000);
end $$;
reset role;
do $$
begin
  if exists (select 1 from public.receipt_purge_queue
             where storage_path like '%/88000000-0000-0000-0000-00000000c001.jpg') then
    raise exception 'lampiran yang hidup lagi masih ada di antrean purge';
  end if;
  if (select count(*) from public.receipt_purge_queue) <> 1 then
    raise exception 'antrean harus tinggal 1 path (cascade transaksi)';
  end if;
end $$;

-- Hapus akun (cascade auth.users) juga mengantre berkas.
delete from auth.users where id = '88000000-0000-0000-0000-000000000001';
do $$
begin
  if not exists (select 1 from public.receipt_purge_queue
                 where storage_path like '%/88000000-0000-0000-0000-00000000c001.jpg') then
    raise exception 'cascade hapus akun tidak mengantre berkas';
  end if;
end $$;

-- Kuota dari storage: berkas yatim di prefix uid ikut terhitung.
-- Skema storage tiruan (subset kolom storage.objects Supabase).
create schema if not exists storage;
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text,
  name text,
  metadata jsonb
);
insert into auth.users(id, email) values ('88000000-0000-0000-0000-000000000003', 'struk-c@example.test');
insert into public.profiles(id, email, status) values ('88000000-0000-0000-0000-000000000003', 'struk-c@example.test', 'active')
on conflict (id) do update set status = 'active';
insert into public.transactions(id, user_id, tanggal, tipe, kategori, nominal) values
  ('88000000-0000-0000-0000-0000000000c1', '88000000-0000-0000-0000-000000000003', current_date, 'Pengeluaran', 'Struk', 10);
insert into storage.objects(bucket_id, name, metadata)
select 'receipt-attachments',
       '88000000-0000-0000-0000-000000000003/' || gen_random_uuid() || '/' || gen_random_uuid() || '.jpg',
       jsonb_build_object('size', 1000)
from generate_series(1, 999);
-- Bucket lain dan prefix pengguna lain tidak ikut terhitung.
insert into storage.objects(bucket_id, name, metadata) values
  ('bucket-lain', '88000000-0000-0000-0000-000000000003/x/y.jpg', '{"size": 5}'),
  ('receipt-attachments', '88000000-0000-0000-0000-000000000002/x/y.jpg', '{"size": 5}');

set local role service_role;
do $$
declare
  r record;
begin
  select * into r from public.receipt_usage('88000000-0000-0000-0000-000000000003');
  if r.file_count <> 999 or r.total_bytes <> 999000 then
    raise exception 'receipt_usage storage salah: %', row_to_json(r);
  end if;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', '88000000-0000-0000-0000-000000000003', true);
do $$
declare
  c uuid := '88000000-0000-0000-0000-000000000003';
  tc uuid := '88000000-0000-0000-0000-0000000000c1';
  y1 uuid := '88000000-0000-0000-0000-00000000d001';
  y2 uuid := '88000000-0000-0000-0000-00000000d002';
begin
  -- 999 berkas yatim + 1 baris baru = 1000: masih boleh.
  insert into public.transaction_attachments(id, user_id, transaction_id, storage_path, size_bytes)
  values (y1, c, tc, c || '/' || tc || '/' || y1 || '.jpg', 1000);
  -- Baris tanpa berkas ikut terhitung: insert berikutnya ditolak meski
  -- tabel hanya punya 1 baris (dulu lolos karena kuota dari baris).
  begin
    insert into public.transaction_attachments(id, user_id, transaction_id, storage_path, size_bytes)
    values (y2, c, tc, c || '/' || tc || '/' || y2 || '.jpg', 1000);
    raise exception 'kuota dari storage tidak menahan berkas yatim';
  exception when check_violation then
    if sqlerrm <> 'Kuota foto struk penuh. Hapus foto lama dulu.' then raise; end if;
  end;
end $$;
reset role;

-- Kuota byte: satu berkas besar di storage memenuhi 300 MiB.
delete from storage.objects where name like '88000000-0000-0000-0000-000000000003/%';
insert into storage.objects(bucket_id, name, metadata) values
  ('receipt-attachments', '88000000-0000-0000-0000-000000000003/a/b.jpg', '{"size": 314572000}');
set local role authenticated;
do $$
declare
  c uuid := '88000000-0000-0000-0000-000000000003';
  tc uuid := '88000000-0000-0000-0000-0000000000c1';
  y2 uuid := '88000000-0000-0000-0000-00000000d002';
begin
  begin
    insert into public.transaction_attachments(id, user_id, transaction_id, storage_path, size_bytes)
    values (y2, c, tc, c || '/' || tc || '/' || y2 || '.jpg', 1000);
    raise exception 'kuota byte dari storage tidak berlaku';
  exception when check_violation then
    if sqlerrm <> 'Kuota foto struk penuh. Hapus foto lama dulu.' then raise; end if;
  end;
end $$;
reset role;

rollback;
