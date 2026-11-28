-- ============================================================
-- HOTFIX DARURAT Bug #1 — trigger prevent_admin_lockout menolak
-- touch_own_activity untuk SEMUA user non-admin.
-- Migrasi: supabase/migrations/20261129010000_hotfix_prevent_admin_lockout.sql
--
-- Akar (TERBUKTI live, 2026-11-29 ~01:05 WIB — lihat
-- ~/workspace/audit-touch-own-activity-trigger-bug.md):
-- kondisi pertama trigger di 20261128040000_wave3_database.sql
-- §4 berbunyi
--   if old.id = auth.uid() and (new.role <> 'admin' or
--      new.status <> 'active') then
-- tanpa memeriksa old.role = 'admin'. Untuk user biasa yang
-- hanya mengubah last_activity_at via RPC touch_own_activity():
-- old.id = auth.uid() TRUE, new.role = 'user' <> 'admin' TRUE
-- -> RAISE P0001 "Admin tidak dapat menonaktifkan atau
-- menurunkan role akunnya sendiri." Akibatnya last_activity_at
-- NULL untuk 7 dari 8 user produksi, dan cron mk-account-cleanup
-- (saat diaktifkan lagi) akan menganggap user aktif sebagai
-- dormant. Admin lolos karena new.role = 'admin' membuat
-- kondisi FALSE — persis sesuai bukti.
--
-- Perbaikan (SATU baris kondisi, tidak ada yang lain):
--   if old.role = 'admin' and old.id = auth.uid() and
--      (new.role <> 'admin' or new.status <> 'active') then
-- Blok kedua (penjaga admin-terakhir) dan cabang DELETE sudah
-- benar — keduanya SUDAH memeriksa old.role = 'admin' — dan
-- dipertahankan BYTE-PER-BYTE dari 20261128040000 §4 (dikunci
-- tes tests/hotfix-bug1-prevent-admin-lockout.test.js: badan
-- fungsi hotfix ini harus IDENTIK dengan badan Wave 3 kecuali
-- baris kondisi pertama itu).
--
-- Migrasi lama TIDAK diedit. Idempotent: CREATE OR REPLACE
-- FUNCTION + DROP TRIGGER IF EXISTS + CREATE TRIGGER +
-- REVOKE/GRANT aman diulang. Satu transaksi (begin/commit).
-- TIDAK menyentuh objek lain (touch_own_activity, WebAuthn,
-- get_admin_user_activity, edge function, UI). TIDAK memakai
-- hmac/digest, TIDAK memakai to_regproc berargumen.
--
-- Catatan re-enable cron (koordinator, pasca-merge):
-- cron mk-account-cleanup saat ini DIJEDA (unschedule 29 Nov
-- 01:43 WIB); jadwalkan ulang dari supabase/schedule.sql
-- ('0 19 * * *' = 02:00 WIB) HANYA sesudah migrasi ini live +
-- probe tests/hotfix-darurat-bug1-probe.sql PASS.
-- ============================================================

begin;

create or replace function public.prevent_admin_lockout()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  has_other_admin boolean;
begin
  if tg_op = 'UPDATE' then
    if old.role = 'admin' and old.id = auth.uid() and (new.role <> 'admin' or new.status <> 'active') then
      raise exception 'Admin tidak dapat menonaktifkan atau menurunkan role akunnya sendiri.';
    end if;

    if old.role = 'admin' and old.status = 'active'
       and (new.role <> 'admin' or new.status <> 'active') then
      perform pg_advisory_xact_lock(20261118, 1);
      select exists (
        select 1
        from public.profiles
        where id <> old.id and role = 'admin' and status = 'active'
      ) into has_other_admin;
      if not has_other_admin then
        raise exception 'Harus ada minimal satu administrator aktif di sistem.';
      end if;
    end if;
    return new;
  elsif tg_op = 'DELETE' then
    -- S11: TIDAK ADA lagi pembungkus `auth.uid() is not null` di sini.
    -- Cek admin terakhir berlaku untuk semua actor, termasuk
    -- service_role (auth.uid() null) dan pemilik DB / SQL Editor.
    if old.role = 'admin' and old.status = 'active' then
      perform pg_advisory_xact_lock(20261118, 1);
      select exists (
        select 1
        from public.profiles
        where id <> old.id and role = 'admin' and status = 'active'
      ) into has_other_admin;
      if not has_other_admin then
        raise exception 'Harus ada minimal satu administrator aktif di sistem.';
      end if;
    end if;
    return old;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_prevent_admin_lockout on public.profiles;
create trigger trg_prevent_admin_lockout
  before update or delete on public.profiles
  for each row execute function public.prevent_admin_lockout();

revoke all on function public.prevent_admin_lockout() from public, anon;
grant execute on function public.prevent_admin_lockout() to authenticated, service_role;

commit;
