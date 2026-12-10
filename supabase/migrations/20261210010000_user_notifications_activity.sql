-- ============================================================
-- Audit semua skill 10 Des 2026 — Kritis 1: hapus otomatis akun
-- dormant yang aman bagi pengguna.
--
-- Temuan: peringatan H-1 hanya masuk admin_notifications (hanya
-- dibaca admin), aktivitas bot Telegram/recurring tidak menyentuh
-- last_activity_at, dan flag deletion_warning_sent_at basi tidak
-- pernah direset sesudah pengguna aktif lagi.
--
-- Migrasi ini:
--   §1 Tabel public.user_notifications: notifikasi in-app MILIK
--      pengguna (peringatan penghapusan akun ditulis Edge Function
--      account-cleanup lewat service_role; pengguna hanya bisa
--      membaca + menandai dibaca barisnya sendiri — RLS own-rows,
--      tanpa policy insert untuk klien).
--   §2 touch_own_activity(): login/sinkronisasi juga MERESET flag
--      peringatan — pengguna yang masuk lagi sesudah diperingatkan
--      tidak boleh dihapus berdasarkan peringatan lama.
--   §3 Trigger aktivitas pada transactions + transfers: setiap
--      tulis transaksi/transfer (web, bot Telegram, recurring
--      server, impor) menyentuh profiles.last_activity_at dan
--      mereset flag peringatan. Ini jalur yang membuat aktivitas
--      bot + recurring terhitung, tanpa mengubah tiap pemanggil.
--      Di-throttle: profil hanya ditulis bila last_activity_at
--      kosong / lebih tua dari 1 jam / flag peringatan terisi.
--
-- Idempoten + defensif (to_regclass/to_regprocedure — BUKAN
-- to_regproc). Grant eksplisit seminimal mungkin mengikuti
-- 20261208060000_grant_hardening.sql (default privileges baru
-- tidak memberi grant otomatis). service_role tidak dicabut:
-- Edge Function mengandalkannya (bypass RLS).
-- ============================================================
begin;

-- §1 — Notifikasi in-app milik pengguna ------------------------------
create table if not exists public.user_notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  type       text not null,
  title      text not null,
  body       text not null,
  created_at timestamptz not null default now(),
  read_at    timestamptz
);

create index if not exists idx_user_notifications_user_unread
  on public.user_notifications (user_id, created_at desc)
  where read_at is null;

alter table public.user_notifications enable row level security;

revoke all on table public.user_notifications from public, anon, authenticated;
grant select, update on table public.user_notifications to authenticated;

drop policy if exists "user_notifications_select_own" on public.user_notifications;
create policy "user_notifications_select_own"
  on public.user_notifications
  for select
  to authenticated
  using (user_id = (select auth.uid()));

-- Pengguna hanya menandai notifikasinya sendiri sebagai dibaca.
-- Tidak ada policy insert/delete untuk klien: baris hanya dibuat
-- Edge Function (service_role) dan ikut terhapus cascade bersama akun.
drop policy if exists "user_notifications_update_own" on public.user_notifications;
create policy "user_notifications_update_own"
  on public.user_notifications
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- §2 — touch_own_activity ikut mereset flag peringatan --------------
create or replace function public.touch_own_activity()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  update public.profiles
     set last_activity_at = now(),
         deletion_warning_sent_at = null
   where id = auth.uid();
end;
$$;

revoke all on function public.touch_own_activity() from public, anon;
grant execute on function public.touch_own_activity() to authenticated;

-- §3 — Trigger aktivitas transaksi/transfer --------------------------
-- SECURITY DEFINER supaya update profiles jalan juga untuk tulis
-- service_role (bot Telegram, recurring) yang tidak punya auth.uid().
-- Kolom selalu dikualifikasi (profiles.*) — pelajaran OUT-param.
create or replace function public.touch_profile_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
begin
  if tg_op = 'DELETE' then
    v_user_id := old.user_id;
  else
    v_user_id := new.user_id;
  end if;
  if v_user_id is null then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;

  update public.profiles
     set last_activity_at = now(),
         deletion_warning_sent_at = null
   where profiles.id = v_user_id
     and (profiles.last_activity_at is null
          or profiles.last_activity_at < now() - interval '1 hour'
          or profiles.deletion_warning_sent_at is not null);

  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$$;

revoke all on function public.touch_profile_activity() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.transactions') is not null then
    drop trigger if exists trg_transactions_touch_activity on public.transactions;
    create trigger trg_transactions_touch_activity
      after insert or update or delete on public.transactions
      for each row execute function public.touch_profile_activity();
  end if;

  if to_regclass('public.transfers') is not null then
    drop trigger if exists trg_transfers_touch_activity on public.transfers;
    create trigger trg_transfers_touch_activity
      after insert or update or delete on public.transfers
      for each row execute function public.touch_profile_activity();
  end if;
end;
$$;

commit;
