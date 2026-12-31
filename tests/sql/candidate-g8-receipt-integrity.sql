-- Kandidat untuk regresi sintetis sebelum izin migrasi. Tidak diterapkan oleh deploy.
-- Sesudah dipasang lewat apply_migration (nama g8_receipt_integrity), berkas
-- ini pindah ke supabase/migrations/20270101090000_g8_receipt_integrity.sql
-- tanpa perubahan isi, dengan ledger di manifest.
--
-- Gelombang 8 paket B: struk yatim dan kuota.
--
-- Masalah: kuota 1.000 berkas / 300 MiB dihitung dari baris
-- transaction_attachments. Pengguna boleh DELETE baris lampirannya
-- langsung lewat PostgREST tanpa menghapus berkas storage-nya, lalu
-- memasukkan baris baru. Berkas lama tetap di bucket tetapi tidak
-- terhitung, jadi kuota bisa dilewati tanpa batas. Hapus transaksi
-- (cascade) dan kegagalan hapus berkas di klien meninggalkan yatim yang
-- sama.
--
-- Perbaikan:
-- 1. Kuota dihitung dari storage.objects di prefix `<uid>/` (berkas yang
--    benar-benar menempati bucket, termasuk yatim yang belum dibersihkan)
--    ditambah baris yang berkasnya belum terunggah. Baris tanpa berkas
--    tetap dihitung supaya pengguna tidak bisa menimbun baris dulu lalu
--    mengunggah sekaligus.
-- 2. Setiap baris lampiran yang terhapus (DELETE langsung, cascade hapus
--    transaksi, atau cascade hapus akun) mencatat path berkasnya ke
--    antrean receipt_purge_queue lewat trigger AFTER DELETE, bila
--    berkasnya memang ada di storage.objects (baris yang belum pernah
--    diunggah tidak diantre, supaya antrean tidak bisa dibanjiri). SQL tidak
--    boleh menghapus objek storage langsung (API storage yang memegang
--    berkas fisik), jadi antrean diproses Edge account-cleanup dengan
--    service_role memakai storage.remove(). Grant DELETE klien tetap ada:
--    jalurnya sekarang selalu menjadwalkan berkas, dan klien tetap
--    menghapus berkasnya sendiri seperti dulu (antrean hanya jaring
--    pengaman, menghapus berkas yang sudah tidak ada tidak error).
-- 3. Lampiran yang dimasukkan ulang dengan id sama (retry klien sesudah
--    unggahan gagal) mencabut path-nya dari antrean, supaya berkas baru
--    tidak ikut terhapus. account-cleanup juga melewati path yang
--    barisnya hidup lagi.
--
-- Policy SELECT storage tidak diubah: storage.remove() memakai
-- DELETE ... RETURNING, yang ikut dievaluasi policy SELECT. Mensyaratkan
-- baris metadata di policy SELECT akan membuat klien gagal menghapus
-- berkasnya sendiri sesudah baris terhapus (hapus transaksi/lampiran),
-- dan yatim justru bertambah.
begin;
set local lock_timeout = '5s';

create table if not exists public.receipt_purge_queue (
  storage_path text primary key,
  user_id uuid not null,
  queued_at timestamptz not null default now(),
  attempts integer not null default 0,
  last_error text
);
comment on table public.receipt_purge_queue is
  'Gelombang 8: path berkas foto struk yang barisnya sudah terhapus. Diproses Edge account-cleanup (service_role) lewat storage.remove().';
create index if not exists receipt_purge_queue_queued_idx
  on public.receipt_purge_queue (queued_at);

alter table public.receipt_purge_queue enable row level security;
revoke all on table public.receipt_purge_queue from public, anon, authenticated;
grant select, insert, update, delete on table public.receipt_purge_queue to service_role;

create or replace function public.queue_receipt_purge()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_exists boolean;
begin
  -- Hanya berkas yang benar-benar ada di bucket yang diantre. Baris yang
  -- dihapus sebelum unggah tidak punya berkas; tanpa saringan ini satu
  -- akun bisa insert+delete berulang (kuota hanya menahan baris hidup)
  -- dan membanjiri antrean sampai berkas yatim pengguna lain tidak
  -- pernah terproses. Tanpa skema storage (Postgres polos CI) semua
  -- path diantre seperti sebelumnya.
  if to_regclass('storage.objects') is not null then
    execute $q$
      select exists (
        select 1 from storage.objects o
        where o.bucket_id = 'receipt-attachments' and o.name = $1
      )
    $q$ into v_exists using old.storage_path;
    if not v_exists then
      return old;
    end if;
  end if;
  insert into public.receipt_purge_queue (storage_path, user_id)
  values (old.storage_path, old.user_id)
  on conflict (storage_path) do nothing;
  return old;
end;
$$;
revoke all on function public.queue_receipt_purge() from public, anon, authenticated;

drop trigger if exists transaction_attachments_queue_purge on public.transaction_attachments;
create trigger transaction_attachments_queue_purge
  after delete on public.transaction_attachments
  for each row execute function public.queue_receipt_purge();

-- Pemakaian bucket per pengguna: berkas di storage (ukuran dari metadata
-- storage) ditambah baris yang berkasnya belum ada. Tanpa skema storage
-- (Postgres polos CI) hanya baris yang dihitung.
create or replace function public.receipt_usage(p_user uuid)
returns table (file_count bigint, total_bytes bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if to_regclass('storage.objects') is null then
    return query
      select count(*)::bigint, coalesce(sum(a.size_bytes), 0)::bigint
      from public.transaction_attachments a
      where a.user_id = p_user;
    return;
  end if;
  return query execute $usage$
    select count(*)::bigint, coalesce(sum(u.bytes), 0)::bigint
    from (
      select coalesce((o.metadata->>'size')::bigint, 0) as bytes
      from storage.objects o
      where o.bucket_id = 'receipt-attachments'
        and o.name like $1::text || '/%'
      union all
      select a.size_bytes::bigint
      from public.transaction_attachments a
      where a.user_id = $1
        and not exists (
          select 1 from storage.objects o
          where o.bucket_id = 'receipt-attachments' and o.name = a.storage_path
        )
    ) u
  $usage$ using p_user;
end;
$$;
revoke all on function public.receipt_usage(uuid) from public, anon, authenticated;
grant execute on function public.receipt_usage(uuid) to service_role;

-- Guard insert sekarang SECURITY DEFINER supaya bisa membaca
-- storage.objects dan antrean. Klien hanya boleh menulis lampiran untuk
-- dirinya sendiri; pengecekan ini mendahului hitungan supaya status kuota
-- pengguna lain tidak bisa diintip lewat pesan error.
create or replace function public.guard_transaction_attachment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count bigint;
  v_total_bytes bigint;
  v_tx_count integer;
  v_caller uuid := auth.uid();
begin
  if v_caller is not null and new.user_id is distinct from v_caller then
    raise exception 'Lampiran hanya boleh untuk akun sendiri.'
      using errcode = '42501';
  end if;

  -- Serialkan insert lampiran per pengguna supaya batas jumlah/kuota
  -- tidak bisa dilewati dua insert bersamaan.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('receipt-attachments:' || new.user_id::text, 0));

  if not exists (
    select 1 from public.transactions t
    where t.id = new.transaction_id and t.user_id = new.user_id
  ) then
    raise exception 'Transaksi tidak ditemukan untuk lampiran ini.'
      using errcode = '42501';
  end if;

  select count(*) into v_tx_count
  from public.transaction_attachments a
  where a.transaction_id = new.transaction_id;
  if v_tx_count >= 3 then
    raise exception 'Maksimal 3 foto struk per transaksi.'
      using errcode = '23514';
  end if;

  select u.file_count, u.total_bytes into v_count, v_total_bytes
  from public.receipt_usage(new.user_id) u;
  if v_count >= 1000 or v_total_bytes + new.size_bytes > 314572800 then
    raise exception 'Kuota foto struk penuh. Hapus foto lama dulu.'
      using errcode = '23514';
  end if;

  delete from public.receipt_purge_queue q where q.storage_path = new.storage_path;
  return new;
end;
$$;
revoke all on function public.guard_transaction_attachment() from public, anon, authenticated;

commit;
