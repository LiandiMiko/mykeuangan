-- Gelombang 1 v3.27: batas percobaan password di delete-account.
--
-- Latar: Edge Function delete-account memverifikasi password lewat
-- signInWithPassword tanpa pencatatan percobaan. Pemegang sesi curian
-- bisa menebak password berkali-kali (rate limit GoTrue per IP saja).
-- Kebijakan disamakan dengan admin-reauth (20261208040000): 5 gagal
-- dalam 15 menit per pengguna -> verifikasi password dikunci sampai
-- jendela lewat (tidak pernah permanen; percobaan selama terkunci
-- tidak dicatat, jadi tidak memperpanjang jendela).
--
-- Desain atomik (aman untuk request paralel):
--   delete_account_begin_password_attempt(p_user_id)
--     * advisory lock transaksi per pengguna,
--     * buang catatan pengguna itu yang sudah di luar jendela,
--     * >= 5 catatan di jendela -> allowed=false + sisa detik tunggu,
--     * selain itu catat SATU kegagalan lebih dulu (pesimis) lalu
--       allowed=true. Password benar menghapus catatan lewat
--       delete_account_clear_password_attempts; password salah
--       membiarkannya. Dua request paralel tidak bisa sama-sama
--       melihat "4 gagal" lalu menebak 2 kali.
--   delete_account_clear_password_attempts(p_user_id)
--     * hapus semua catatan pengguna (dipanggil sesudah password benar).
--
-- Hanya service_role (Edge Function) yang boleh: tabel RLS deny-all,
-- revoke dari public/anon/authenticated, EXECUTE RPC hanya
-- service_role. user_id datang dari JWT yang sudah diverifikasi
-- handler. Baris ikut terhapus saat akun dihapus (FK cascade).
-- Idempotent (IF NOT EXISTS / CREATE OR REPLACE / DROP IF EXISTS).
begin;

create table if not exists public.delete_account_password_failures (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists delete_account_password_failures_user_time_idx
  on public.delete_account_password_failures (user_id, created_at desc);

alter table public.delete_account_password_failures enable row level security;

drop policy if exists delete_account_password_failures_none
  on public.delete_account_password_failures;
create policy delete_account_password_failures_none
  on public.delete_account_password_failures for all
  using (false) with check (false);

revoke all on table public.delete_account_password_failures
  from public, anon, authenticated;
grant select on table public.delete_account_password_failures to service_role;

-- CATATAN PL/pgSQL: RETURNS TABLE membuat allowed/retry_after_seconds
-- menjadi variabel OUT — rujukan kolom wajib berkualifikasi alias (f.).
create or replace function public.delete_account_begin_password_attempt(p_user_id uuid)
returns table (
  allowed             boolean,
  retry_after_seconds int
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_window constant interval := interval '15 minutes';
  v_max    constant int := 5;
  v_count  int;
  v_fifth  timestamptz;
begin
  if p_user_id is null then
    raise exception 'p_user_id wajib diisi';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('delete_account_password:' || p_user_id::text, 0));

  delete from public.delete_account_password_failures f
   where f.user_id = p_user_id
     and f.created_at < now() - v_window;

  -- Kegagalan ke-5 terbaru: saat ia keluar jendela, jumlah turun ke 4
  -- dan percobaan berikutnya boleh lagi.
  select count(*)::int,
         (array_agg(f.created_at order by f.created_at desc))[v_max]
    into v_count, v_fifth
    from public.delete_account_password_failures f
   where f.user_id = p_user_id;

  if v_count >= v_max then
    return query select
      false,
      least(900, greatest(1,
        ceil(extract(epoch from (v_fifth + v_window - now())))::int));
    return;
  end if;

  insert into public.delete_account_password_failures (user_id)
  values (p_user_id);

  return query select true, 0;
end;
$$;

create or replace function public.delete_account_clear_password_attempts(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user_id is null then
    raise exception 'p_user_id wajib diisi';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('delete_account_password:' || p_user_id::text, 0));
  delete from public.delete_account_password_failures f
   where f.user_id = p_user_id;
end;
$$;

revoke all on function public.delete_account_begin_password_attempt(uuid)
  from public, anon, authenticated;
grant execute on function public.delete_account_begin_password_attempt(uuid)
  to service_role;
revoke all on function public.delete_account_clear_password_attempts(uuid)
  from public, anon, authenticated;
grant execute on function public.delete_account_clear_password_attempts(uuid)
  to service_role;

commit;
