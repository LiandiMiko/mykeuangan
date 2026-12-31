-- Kandidat untuk regresi sintetis sebelum izin migrasi. Tidak diterapkan oleh deploy.
-- Sesudah dipasang lewat apply_migration (nama g8_telegram_unpaired), berkas
-- ini pindah ke supabase/migrations/20270101090200_g8_telegram_unpaired.sql
-- tanpa perubahan isi, dengan ledger di manifest.
--
-- Gelombang 8 paket B: bot membalas chat yang belum terpasang paling
-- banyak sekali per chat per jam. Penanda disimpan di telegram_pending
-- kind 'unpaired' (payload kosong, expires_at = satu jam). Kunci primer
-- (chat_id, kind) yang sudah ada membuat penanda atomik: insert kedua
-- dalam jam yang sama gagal unique_violation dan bot diam.
-- Kunci, grant, RLS dan payload kind lain tidak berubah.
do $migration$
begin
  perform set_config('lock_timeout', '2s', true);
  alter table public.telegram_pending drop constraint telegram_pending_kind_check;
  alter table public.telegram_pending add constraint telegram_pending_kind_check
    check (kind in ('pending','undo','lock','batch','confirm','wizard','unpaired'));
end
$migration$;
