-- ============================================================
-- PROBE LIVE — Hotfix Bug #4: hapus akun user yang punya aset/goal
-- (migrasi supabase/migrations/20261129030000_hotfix_history_triggers_delete.sql)
--
-- Dijalankan TERPUSAT oleh koordinator/integrator SETELAH migrasi
-- diterapkan ke produksi. TIDAK membuat akun demo — pakai akun demo
-- yang sudah ada (dibuat + diisi aset/goal oleh tim tes lewat
-- Admin API / UI), lalu dihapus di akhir probe.
--
-- Cara pakai (psql, koneksi postgres langsung ke Supabase):
--   psql "$DATABASE_URL" -v demo_user='57ecd59f-b44a-4546-aaa2-190837855abf' \
--     -f scripts/probe-hotfix-bug4-delete.sql
--   (ganti demo_user dengan UUID akun demo yang dipakai; default
--   TIDAK di-set — skrip menolak jalan tanpa -v demo_user.)
--
-- Isi:
--   §0  Verifikasi ulang hitungan live tim tes: SEMUA FK ke
--        auth.users harus CASCADE atau SET NULL (0 pemblokir
--        NO ACTION/RESTRICT). Angka 31 FK / 2 SET NULL dicek
--        ulang di sini, bukan dipercaya dari laporan.
--   §1  Guard Bug #4 ada di definisi fungsi LIVE (bukan hanya di
--        berkas migrasi).
--   §2  BUKTI ROLLBACK (aman, bisa diulang): DELETE FROM
--        auth.users atas user demo + aset + goal di dalam transaksi
--        yang di-ROLLBACK. Bila bug masih ada, DELETE ini gagal
--        (FK violation) dan psql berhenti (ON_ERROR_STOP). Bila
--        berhasil, hitungan pasca-DELETE harus 0 di semua tabel
--        milik user — lalu ROLLBACK mengembalikan semuanya, akun
--        demo tetap hidup untuk langkah §3.
--   §3  Hapus SUNGGUHAN via edge function delete-account (BUKAN
--        dari skrip ini — pemanggil aslinya adalah deleteUser
--        lewat Admin API; jalankan dari koordinator, mis. curl ke
--        delete-account dengan akun demo yang login). Setelah itu
--        jalankan lagi §2b di bawah (query hitung pasca-hapus)
--        untuk memastikan 0 baris tersisa.
--
-- Fail-closed: §2 menolak jalan bila email user BUKAN demo/test —
-- skrip ini TIDAK BOLEH dipakai untuk menghapus akun asli.
-- ============================================================

\pset pager off
\set ON_ERROR_STOP on

-- Demo user HARUS diberikan eksplisit; tanpa itu, berhenti.
\if :{?demo_user}
\else
  \echo 'PAKAI: psql -v demo_user=<uuid-akun-demo> -f scripts/probe-hotfix-bug4-delete.sql'
  \quit
\endif

-- ============================================================
-- §0 Katalog FK live ke auth.users
-- ============================================================
\echo '=== §0 FK ke auth.users (harus 0 baris NO ACTION/RESTRICT) ==='
select conname,
       conrelid::regclass as tabel,
       case confdeltype
         when 'a' then 'NO ACTION'
         when 'r' then 'RESTRICT'
         when 'c' then 'CASCADE'
         when 'n' then 'SET NULL'
         when 'd' then 'SET DEFAULT'
       end as aksi_hapus
from pg_constraint
where confrelid = 'auth.users'::regclass
  and contype = 'f'
order by tabel, conname;

\echo '=== §0b FK pemblokir (harus 0) ==='
select count(*) as fk_pemblokir_no_action_restrict
from pg_constraint
where confrelid = 'auth.users'::regclass
  and contype = 'f'
  and confdeltype in ('a', 'r');

-- ============================================================
-- §1 Guard Bug #4 di definisi fungsi LIVE
-- ============================================================
\echo '=== §1 guard di record_asset_value_change() (harus t) ==='
select strpos(
  pg_get_functiondef('public.record_asset_value_change()'::regprocedure),
  'not exists (select 1 from auth.users where id = old.user_id)'
) > 0 as guard_aset_aktif;

\echo '=== §1 guard di record_financial_goal_change() (harus t) ==='
select strpos(
  pg_get_functiondef('public.record_financial_goal_change()'::regprocedure),
  'not exists (select 1 from auth.users where id = old.user_id)'
) > 0 as guard_goal_aktif;

-- ============================================================
-- §2 Bukti rollback (aman, diulang-ulang boleh)
-- ============================================================
\echo '=== §2a akun demo + isi sebelum DELETE (aset >= 1, goal >= 1) ==='
select id, email from auth.users where id = :'demo_user';
select 'assets' as tabel, count(*) from public.assets where user_id = :'demo_user'
union all select 'financial_goals', count(*) from public.financial_goals where user_id = :'demo_user'
union all select 'asset_value_history', count(*) from public.asset_value_history where user_id = :'demo_user'
union all select 'financial_goal_history', count(*) from public.financial_goal_history where user_id = :'demo_user';

-- Fail-closed: hanya akun demo/test yang boleh dihapus probe ini.
do $$
declare
  v_email text;
begin
  select email into v_email from auth.users where id = :'demo_user';
  if v_email is null then
    raise exception 'probe-bug4: user % tidak ditemukan', :'demo_user';
  end if;
  if v_email not like '%demo%' and v_email not like '%test%' and v_email not like '%paijo-test%' then
    raise exception 'probe-bug4: MENOLAK — % bukan akun demo/test', v_email;
  end if;
  raise notice 'probe-bug4: akun demo % (%). Lanjut.', :'demo_user', v_email;
end $$;

begin;
\echo '=== §2b DELETE FROM auth.users (bila bug masih ada, baris ini GAGAL + psql berhenti) ==='
delete from auth.users where id = :'demo_user';

\echo '=== §2c hitungan pasca-DELETE (semua harus 0; audit actor jadi NULL, baris audit tetap ada) ==='
select 'profiles' as tabel, count(*) from public.profiles where id = :'demo_user'
union all select 'wallets', count(*) from public.wallets where user_id = :'demo_user'
union all select 'transactions', count(*) from public.transactions where user_id = :'demo_user'
union all select 'assets', count(*) from public.assets where user_id = :'demo_user'
union all select 'asset_value_history', count(*) from public.asset_value_history where user_id = :'demo_user'
union all select 'financial_goals', count(*) from public.financial_goals where user_id = :'demo_user'
union all select 'financial_goal_history', count(*) from public.financial_goal_history where user_id = :'demo_user'
union all select 'budgets', count(*) from public.budgets where user_id = :'demo_user'
union all select 'categories', count(*) from public.categories where user_id = :'demo_user'
union all select 'telegram_pairings', count(*) from public.telegram_pairings where user_id = :'demo_user'
union all select 'telegram_bots', count(*) from public.telegram_bots where user_id = :'demo_user'
union all select 'webauthn_credentials', count(*) from public.webauthn_credentials where user_id = :'demo_user'
union all select 'webauthn_challenges', count(*) from public.webauthn_challenges where user_id = :'demo_user'
union all select 'auth.users', count(*) from auth.users where id = :'demo_user';

\echo '=== §2d audit: actor demo harus 0 (SET NULL); baris target demo boleh tetap ada (tanpa FK, bukti audit bertahan) ==='
select count(*) as audit_baris_actor_masih_demo_harus_0
from public.admin_audit_logs
where actor_user_id = :'demo_user';
select count(*) as audit_baris_target_demo_boleh_ada
from public.admin_audit_logs
where target_user_id = :'demo_user';

rollback;
\echo '=== §2e ROLLBACK selesai — akun demo + aset + goal kembali utuh (cek: hitungan di bawah harus sama dengan §2a) ==='
select 'assets' as tabel, count(*) from public.assets where user_id = :'demo_user'
union all select 'financial_goals', count(*) from public.financial_goals where user_id = :'demo_user'
union all select 'auth.users', count(*) from auth.users where id = :'demo_user';

-- ============================================================
-- §3 Hapus sungguhan — DILAKUKAN DI LUAR skrip ini
-- ============================================================
-- 1. Koordinator: pastikan akun demo masih punya >= 1 aset Emas
--    dan >= 1 financial goal (buat lewat UI/REST bila §2e
--    menunjukkan 0 — JANGAN pakai akun asli).
-- 2. Login sebagai akun demo, panggil edge function
--    delete-account (alurnya sama seperti hapus akun biasa).
--    HASIL YANG DIHARAPKAN: { success: true } — sebelum hotfix,
--    panggilan ini mengembalikan "Database error deleting user".
-- 3. Jalankan lagi query §2c di atas (ganti :'demo_user' dengan
--    UUID yang sama). HASIL YANG DIHARAPKAN: semua hitungan 0.
-- 4. Ulangi langkah 1–3 untuk jalur account-cleanup bila ada
--    akun demo dormant kedua: tandai dormant 7 hari + notifikasi
--    H-6 sudah ada, tunggu cron 02:00 WIB / panggil manual —
--    akun harus terhapus otomatis (sebelum hotfix: tidak pernah
--    terhapus karena deleteUser-nya gagal dengan cara yang sama).
-- ============================================================
