-- ============================================================
-- Audit 23 Des 2026 (temuan high X-9cd792d412, F re-auth admin,
-- delete-account, enrollment passkey admin): catat waktu password
-- akun terakhir berubah, di sisi server.
--
-- Latar: bukti re-auth berbasis password (admin-reauth,
-- delete-account, webauthn enrollment admin) hanya memanggil
-- signInWithPassword dengan password SAAT INI. Pemegang sesi
-- curian bisa mengganti password lewat PUT /auth/v1/user langsung
-- ke GoTrue (cek password lama di web/supabase-admin.js hanya ada
-- di browser), lalu memakai password yang baru ia pilih sendiri
-- sebagai "bukti segar". Fungsi butuh tahu kapan password terakhir
-- diganti, dari sumber yang tidak bisa dilewati klien: trigger di
-- auth.users, bukan kode web.
--
-- Isi:
--   1) kolom public.profiles.password_changed_at (null = belum
--      pernah diganti sejak migrasi ini).
--   2) trigger AFTER UPDATE OF encrypted_password ON auth.users
--      yang mengisinya dengan now() setiap hash password berubah
--      (ganti password di pengaturan, recovery link, reset admin).
--      Pendaftaran awal (INSERT) tidak memicu: akun baru tidak
--      dianggap baru ganti password.
--
-- Klien tidak bisa menulis kolom ini: UPDATE profiles sudah
-- dicabut dari authenticated (Gelombang 1), hanya trigger
-- SECURITY DEFINER + service_role.
--
-- Idempoten. Pasang ke produksi SEBELUM deploy Edge Function yang
-- membacanya (fungsi fail-closed bila kolom tidak terbaca).
-- ============================================================
begin;

alter table public.profiles
  add column if not exists password_changed_at timestamptz;

create or replace function public.handle_auth_password_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.encrypted_password is distinct from old.encrypted_password then
    update public.profiles
       set password_changed_at = now()
     where id = new.id;
  end if;
  return new;
end;
$$;

revoke all on function public.handle_auth_password_changed() from public, anon, authenticated;

drop trigger if exists on_auth_user_password_changed on auth.users;
create trigger on_auth_user_password_changed
  after update of encrypted_password on auth.users
  for each row execute function public.handle_auth_password_changed();

commit;
