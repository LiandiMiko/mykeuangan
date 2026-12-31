\set ON_ERROR_STOP on
-- Review akatsuki G8 (R1): antrean purge tidak boleh bisa dibanjiri.
-- Baris lampiran yang dihapus sebelum berkasnya terunggah tidak punya
-- objek storage, jadi tidak boleh masuk receipt_purge_queue. Tanpa itu,
-- satu akun bisa insert+delete baris tanpa unggah berulang kali (kuota
-- hanya menghitung baris hidup), antrean tumbuh tanpa batas, dan
-- account-cleanup (500 path tertua per run) tidak pernah sampai ke
-- berkas yatim pengguna lain. Skema storage tiruan di-rollback.
begin;

create schema if not exists storage;
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text,
  name text,
  metadata jsonb
);

insert into auth.users(id, email) values
  ('89000000-0000-0000-0000-000000000001', 'flood-a@example.test');
insert into public.profiles(id, email, status) values
  ('89000000-0000-0000-0000-000000000001', 'flood-a@example.test', 'active')
on conflict (id) do update set status = 'active';
insert into public.transactions(id, user_id, tanggal, tipe, kategori, nominal) values
  ('89000000-0000-0000-0000-0000000000a1', '89000000-0000-0000-0000-000000000001', current_date, 'Pengeluaran', 'Struk', 10);

set local role authenticated;
select set_config('request.jwt.claim.sub', '89000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
do $$
declare
  a uuid := '89000000-0000-0000-0000-000000000001';
  t1 uuid := '89000000-0000-0000-0000-0000000000a1';
  x uuid;
begin
  -- 50 siklus insert+delete tanpa unggah berkas.
  for i in 1..50 loop
    x := gen_random_uuid();
    insert into public.transaction_attachments(id, user_id, transaction_id, storage_path, size_bytes)
    values (x, a, t1, a || '/' || t1 || '/' || x || '.jpg', 1000);
    delete from public.transaction_attachments where id = x;
  end loop;
end $$;
reset role;

do $$
declare
  n bigint;
begin
  select count(*) into n from public.receipt_purge_queue
  where user_id = '89000000-0000-0000-0000-000000000001';
  if n <> 0 then
    raise exception 'baris tanpa berkas storage tidak boleh diantre (antrean bisa dibanjiri), dapat %', n;
  end if;
end $$;

-- Berkas yang benar-benar ada tetap diantre saat barisnya terhapus.
set local role authenticated;
do $$
declare
  a uuid := '89000000-0000-0000-0000-000000000001';
  t1 uuid := '89000000-0000-0000-0000-0000000000a1';
  x uuid := '89000000-0000-0000-0000-00000000f001';
begin
  insert into public.transaction_attachments(id, user_id, transaction_id, storage_path, size_bytes)
  values (x, a, t1, a || '/' || t1 || '/' || x || '.jpg', 1000);
end $$;
reset role;
insert into storage.objects(bucket_id, name, metadata) values
  ('receipt-attachments',
   '89000000-0000-0000-0000-000000000001/89000000-0000-0000-0000-0000000000a1/89000000-0000-0000-0000-00000000f001.jpg',
   '{"size": 1000}');
set local role authenticated;
delete from public.transaction_attachments where id = '89000000-0000-0000-0000-00000000f001';
reset role;

do $$
begin
  if not exists (select 1 from public.receipt_purge_queue
                 where storage_path = '89000000-0000-0000-0000-000000000001/89000000-0000-0000-0000-0000000000a1/89000000-0000-0000-0000-00000000f001.jpg') then
    raise exception 'berkas storage yang ada harus tetap diantre saat barisnya terhapus';
  end if;
end $$;

rollback;
