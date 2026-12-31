-- Kandidat untuk regresi sintetis sebelum izin migrasi. Tidak diterapkan oleh deploy.
-- Sesudah dipasang lewat apply_migration (nama g7_db_advisor), berkas ini
-- pindah ke supabase/migrations/20261231090000_g7_db_advisor.sql tanpa
-- perubahan isi, dengan ledger di manifest (pola dormancy_rebase_schedule).
--
-- Gelombang 7, saran advisor database produksi (dibaca 31 Des 2026).
--
-- 1. Lima foreign key tanpa indeks. Hapus akun (ON DELETE CASCADE /
--    SET NULL dari auth.users dan profiles) memindai seluruh tabel anak
--    tanpa indeks ini. Indeks biasa, bukan CONCURRENTLY, karena
--    apply_migration berjalan di dalam transaksi; kelima tabel kecil.
-- 2. workspace_invites_select_owner dibuat ulang dengan ekspresi yang
--    sama seperti 20261210040000_initial_data_rpc.sql: auth.uid()
--    dibungkus (select ...) supaya dievaluasi sekali per kueri, bukan
--    per baris. Repo sudah memakai bentuk ini, tetapi advisor produksi
--    masih melaporkan pemanggilan per baris, jadi policy ditetapkan
--    ulang. Semantik identik.
-- 3. count_activation_step tetap boleh dipanggil anon. Klien
--    (web/ui-activation.js) sengaja mengirim langkah funnel dengan kunci
--    publik tanpa sesi, termasuk app_open dan demo_start sebelum login.
--    Pengaman yang sudah ada sejak 20261210030000: allowlist delapan
--    langkah (selain itu raise), hari ditentukan server, dan plafon
--    10000 per langkah per hari. Batas laju per orang tidak dipasang
--    karena butuh penanda identitas yang dilarang desain anonim tabel
--    ini. Hak authenticated dan public tetap dicabut. Alasan dicatat
--    sebagai COMMENT supaya terlihat di katalog.
--
-- Tinjauan authenticated_security_definer (28 fungsi): semua fungsi
-- admin memeriksa is_admin() di awal badan, fungsi lain dibatasi
-- auth.uid(). Tidak ada badan fungsi yang diubah di sini.
-- Idempotent: IF NOT EXISTS, DROP POLICY IF EXISTS lalu CREATE POLICY.
begin;

create index if not exists idx_admin_audit_logs_actor_user_id
  on public.admin_audit_logs (actor_user_id);
create index if not exists idx_telegram_chats_user_id
  on public.telegram_chats (user_id);
create index if not exists idx_telegram_pairings_user_id
  on public.telegram_pairings (user_id);
create index if not exists idx_unsuspend_requests_decided_by
  on public.unsuspend_requests (decided_by);
create index if not exists idx_workspace_invites_created_by
  on public.workspace_invites (created_by);

drop policy if exists workspace_invites_select_owner on public.workspace_invites;
create policy workspace_invites_select_owner on public.workspace_invites
  for select to authenticated
  using (public.is_workspace_member(workspace_id, 'owner')
         and created_by = (select auth.uid()));

revoke all on function public.count_activation_step(text) from public, authenticated;
grant execute on function public.count_activation_step(text) to anon;
comment on function public.count_activation_step(text) is
  'Sengaja bisa dipanggil anon: funnel aktivasi anonim dikirim dengan kunci publik, termasuk sebelum login. Pengaman: allowlist langkah, hari dari server, plafon 10000 per langkah per hari. Tanpa batas laju per orang karena tabel tidak boleh menyimpan identitas.';

commit;
