-- ============================================================
-- C3 (tambal 15 Des 2026): cabut grant INSERT profiles dari
-- authenticated + hapus policy mati admins_update_profiles.
--
-- Latar: profil hanya lahir dari trigger handle_new_user()
-- (SECURITY DEFINER, role 'user' selalu) atau service_role
-- (Edge Function admin). Klien login tidak pernah INSERT ke
-- profiles secara sah — grep web/ hanya SELECT profil sendiri.
-- Grant INSERT warisan default privileges Supabase tetap ada
-- di authenticated (termasuk kemungkinan grant per-kolom),
-- dan saat ini hanya tertahan RLS (tidak ada policy INSERT).
-- Grant tanpa kebutuhan adalah permukaan yang menunggu policy
-- longgar di masa depan; cabut di level privilege.
--
-- Policy admins_update_profiles mati sejak Gelombang 1
-- mencabut UPDATE dari authenticated: policy UPDATE untuk role
-- tanpa privilege UPDATE tidak pernah bisa terpicu. Menghapusnya
-- membuat keadaan jujur dan lebih aman: bila privilege UPDATE
-- suatu saat diberikan kembali tanpa sengaja, RLS default-deny
-- (tidak ada policy) tetap menolak, bukan policy lama yang
-- diam-diam hidup lagi. Perubahan role/status tetap hanya
-- lewat service_role (admin-user-ops), tidak berubah.
--
-- Yang TIDAK disentuh: SELECT authenticated (baca profil
-- sendiri / daftar pengguna admin lewat RLS users_read_own_profile),
-- trigger handle_new_user, service_role.
--
-- Idempoten. BELUM terpasang ke produksi saat PR dibuka —
-- pasang + catat buku besar sesudah merge atas instruksi
-- Liandi (entri manifest di PR ini pra-registrasi supaya
-- gerbang drift CI bisa hijau; lihat catatan di PR).
-- ============================================================
begin;

do $$
declare
  col record;
begin
  if to_regclass('public.profiles') is null then
    raise exception 'profiles_insert_grant_hardening: tabel public.profiles tidak ada — berhenti, jangan lanjut diam-diam';
  end if;

  -- 1) Grant INSERT level tabel dari semua role klien.
  revoke insert on table public.profiles from public, anon, authenticated;

  -- 2) Grant INSERT per-kolom (REVOKE level tabel tidak mencabut
  --    grant kolom yang berdiri sendiri di Postgres).
  for col in
    select a.attname as column_name
    from pg_attribute a
    where a.attrelid = 'public.profiles'::regclass
      and a.attnum > 0
      and not a.attisdropped
  loop
    execute format(
      'revoke insert (%I) on table public.profiles from public, anon, authenticated',
      col.column_name);
  end loop;
end;
$$;

-- 3) Policy mati: UPDATE authenticated sudah dicabut Gelombang 1.
drop policy if exists "admins_update_profiles" on public.profiles;

-- 4) Tegaskan jalur sah yang dipertahankan: baca profil lewat RLS.
grant select on table public.profiles to authenticated;

commit;
