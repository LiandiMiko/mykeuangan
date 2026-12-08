-- Gelombang 2 update besar (8 Des 2026) — lampiran foto struk persisten.
--
-- Desain keamanan (audit persona AppSec, agency_agents):
-- - Bucket PRIVAT `receipt-attachments`, hanya image/jpeg (klien selalu
--   mengompres + encode ulang ke JPEG via canvas, jadi EXIF/GPS ikut
--   terbuang dan berkas aktif seperti SVG tidak pernah lolos), maks
--   1,5 MiB per berkas di level bucket.
-- - Path berkas WAJIB `<user_id>/<transaction_id>/<attachment_id>.jpg`.
--   Policy storage hanya mengizinkan folder milik sendiri, dan INSERT
--   berkas hanya bila baris metadata-nya sudah ada — jadi kuota di
--   trigger tabel tidak bisa dilewati dengan mengunggah berkas yatim
--   langsung ke storage API.
-- - Tabel metadata RLS "own rows" + is_active_user() seperti tabel
--   keuangan lain. FK transaction_id saja TIDAK cukup (pengguna bisa
--   menempelkan baris ke transaksi orang lain bila tahu id-nya), jadi
--   trigger memverifikasi transaksi benar milik pengguna yang sama,
--   menegakkan maks 3 foto/transaksi, dan kuota per pengguna
--   (1.000 berkas / 300 MiB) dengan advisory lock anti-balapan.
-- - Tidak ada policy UPDATE: ganti foto = unggah baru lalu hapus lama.
-- - Hapus transaksi -> baris metadata ikut cascade; berkas storage
--   dibersihkan klien (handler api_deleteTransaction) karena SQL tidak
--   boleh menghapus objek storage langsung.
begin;
set local lock_timeout = '5s';

-- Bucket + policy storage hanya bila skema storage Supabase ada.
-- Di produksi Supabase selalu ada; Postgres polos (CI migrasi) tidak
-- punya skema storage, dan di sana tabel metadata + RLS + trigger di
-- bawah tetap terpasang dan teruji. Tanpa guard ini migrasi gagal
-- total di CI (ERROR relation "storage.buckets" does not exist).
do $$
begin
  if to_regclass('storage.buckets') is not null then
    execute $receipt$
      insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      values ('receipt-attachments', 'receipt-attachments', false, 1572864, array['image/jpeg'])
      on conflict (id) do update
        set public = false,
            file_size_limit = 1572864,
            allowed_mime_types = array['image/jpeg']
    $receipt$;
  end if;
end;
$$;

create table if not exists public.transaction_attachments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  storage_path text not null unique,
  mime_type text not null default 'image/jpeg' check (mime_type = 'image/jpeg'),
  size_bytes integer not null check (size_bytes between 1 and 1572864),
  width integer check (width between 1 and 10000),
  height integer check (height between 1 and 10000),
  created_at timestamptz not null default now(),
  check (storage_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'),
  check (split_part(storage_path, '/', 1) = user_id::text),
  check (split_part(storage_path, '/', 2) = transaction_id::text),
  check (split_part(storage_path, '/', 3) = id::text || '.jpg')
);

create index if not exists transaction_attachments_user_tx_idx
  on public.transaction_attachments (user_id, transaction_id, created_at);
create index if not exists transaction_attachments_tx_idx
  on public.transaction_attachments (transaction_id);

alter table public.transaction_attachments enable row level security;
revoke all on table public.transaction_attachments from public, anon;
grant select, insert, delete on table public.transaction_attachments to authenticated;

drop policy if exists "own rows select" on public.transaction_attachments;
create policy "own rows select" on public.transaction_attachments
  for select to authenticated
  using (user_id = auth.uid() and public.is_active_user());
drop policy if exists "own rows insert" on public.transaction_attachments;
create policy "own rows insert" on public.transaction_attachments
  for insert to authenticated
  with check (user_id = auth.uid() and public.is_active_user());
drop policy if exists "own rows delete" on public.transaction_attachments;
create policy "own rows delete" on public.transaction_attachments
  for delete to authenticated
  using (user_id = auth.uid() and public.is_active_user());

create or replace function public.guard_transaction_attachment()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
  v_total_bytes bigint;
  v_tx_count integer;
begin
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

  select count(*), coalesce(sum(a.size_bytes), 0) into v_count, v_total_bytes
  from public.transaction_attachments a
  where a.user_id = new.user_id;
  if v_count >= 1000 or v_total_bytes + new.size_bytes > 314572800 then
    raise exception 'Kuota foto struk penuh. Hapus foto lama dulu.'
      using errcode = '23514';
  end if;

  return new;
end;
$$;
revoke all on function public.guard_transaction_attachment() from public, anon;

drop trigger if exists transaction_attachments_guard on public.transaction_attachments;
create trigger transaction_attachments_guard
  before insert on public.transaction_attachments
  for each row execute function public.guard_transaction_attachment();

-- Policy storage: folder pertama = uid pemilik, nama berkas persis pola
-- uuid/uuid/uuid.jpg (tanpa traversal, tanpa ekstensi lain).
-- INSERT berkas hanya untuk baris metadata yang sudah tercatat (kuota
-- trigger tabel jadi gerbang tunggal; tidak ada unggahan yatim bebas).
-- Dibungkus guard skema storage yang sama seperti bucket di atas.
do $$
begin
  if to_regclass('storage.objects') is not null then
    execute $receipt$
      drop policy if exists "receipt attachments select own" on storage.objects;
      create policy "receipt attachments select own" on storage.objects
        for select to authenticated
        using (
          bucket_id = 'receipt-attachments'
          and (storage.foldername(name))[1] = auth.uid()::text
          and name ~ ('^' || auth.uid()::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$')
          and public.is_active_user()
        );

      -- INSERT berkas hanya untuk baris metadata yang sudah tercatat (kuota
      -- trigger tabel jadi gerbang tunggal; tidak ada unggahan yatim bebas).
      drop policy if exists "receipt attachments insert own" on storage.objects;
      create policy "receipt attachments insert own" on storage.objects
        for insert to authenticated
        with check (
          bucket_id = 'receipt-attachments'
          and (storage.foldername(name))[1] = auth.uid()::text
          and name ~ ('^' || auth.uid()::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$')
          and public.is_active_user()
          and exists (
            select 1 from public.transaction_attachments a
            where a.storage_path = name and a.user_id = auth.uid()
          )
        );

      drop policy if exists "receipt attachments delete own" on storage.objects;
      create policy "receipt attachments delete own" on storage.objects
        for delete to authenticated
        using (
          bucket_id = 'receipt-attachments'
          and (storage.foldername(name))[1] = auth.uid()::text
          and public.is_active_user()
        );

    $receipt$;
  end if;
end;
$$;

commit;
