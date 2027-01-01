-- ============================================================
-- Jadwal otomatis (pengganti trigger Apps Script)
-- Prasyarat:
--   1) Dashboard → Database → Extensions: aktifkan pg_cron, pg_net,
--      dan Vault (supabase_vault)
--   2) Secret CRON_SECRET sudah diisi di Edge Functions (string acak
--      >= 32 karakter) DAN disimpan di Vault dengan nama 'cron_secret':
--        select vault.create_secret('<NILAI_CRON_SECRET_BARU>', 'cron_secret');
--      (ganti placeholder dengan nilai sebenarnya — nilai itu HANYA
--      diketik di SQL Editor, TIDAK PERNAH ditulis di file ini atau
--      di-commit ke repo. Bila secret 'cron_secret' sudah ada, pakai
--      vault.update_secret, bukan create_secret — lihat
--      supabase/README.md bagian "Rotasi CRON_SECRET".)
--   3) Ganti <PROJECT_REF> di bawah sebelum menjalankan di SQL Editor.
--
-- KEAMANAN (Gelombang 2.3, T9): nilai CRON_SECRET TIDAK LAGI tertulis
-- di definisi job. Setiap job membaca secret dari Supabase Vault pada
-- saat dipicu, memakai pola resmi Supabase ("Scheduling Edge Functions",
-- supabase.com/docs/guides/functions/schedule-functions):
--   (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
-- sehingga `cron.job` tidak lagi menyimpan secret dalam teks biasa.
--
-- BATASAN YANG MASIH ADA (jujur, sesuai dokumentasi Supabase yang
-- sama): pg_net menulis request — termasuk header yang sudah
-- didekripsi — ke antrean `net.http_request_queue` sampai request
-- terkirim, jadi role database yang bisa membaca antrean itu masih
-- bisa melihat secret selama request menunggu. Vault menutup
-- kebocoran lewat `cron.job` (yang bisa dibaca siapa pun yang punya
-- akses baca tabel itu dan tersimpan permanen), tetapi bukan
-- pengganti pembatasan akses database itu sendiri: hanya operator
-- tepercaya yang boleh punya akses SQL langsung ke project ini.
-- Karena itu CRON_SECRET tetap harus dirotasi bila ada yang
-- mencurigakan — prosedurnya ada di supabase/README.md.
--
-- Semua jam dalam UTC. WIB = UTC+7:
--   reminders tiap jam (menit 0 UTC = menit 0 WIB; job menyaring
--             jam pilihan pengguna + opt-in per jenis, langkah 6)
--   recurring 01:00 WIB = 18:00 UTC     snapshot 23:00 WIB = 16:00 UTC
--   cleanup   02:00 WIB = 19:00 UTC     webauthn-purge 03:00 WIB = 20:00 UTC
--   cron-watchdog tiap jam menit 30     cron-log-retention 04:00 WIB = 21:00 UTC
--   fx-rates  07:00 WIB = 00:00 UTC
-- Job lama daily (21:00 WIB) + weekly (Minggu 20:00 WIB) yang
-- mengirim ke semua chat tanpa opt-in DIGANTI job reminders:
-- unschedule di bawah menghapusnya. Selama jadwal lama belum
-- diganti di produksi, handler daily/weekly di edge function
-- sudah tergerbangi opt-in yang sama (alias runReminders),
-- jadi tidak ada kiriman tanpa opt-in dari jalur mana pun.
-- ============================================================

-- Hapus jadwal lama dulu (bila ada) supaya jadwal baru yang memakai
-- Vault menggantikannya dengan bersih. Perhatian: cron.unschedule
-- atas job yang belum ada ERROR (XX000) pada pg_cron ini — terbukti
-- 2026-11-28 saat mk-account-cleanup belum pernah dijadwalkan.
-- Karena itu setiap unschedule dijaga where exists (cron.job).
select cron.unschedule('mk-daily-reminder') where exists (select 1 from cron.job where jobname = 'mk-daily-reminder');
select cron.unschedule('mk-weekly-report') where exists (select 1 from cron.job where jobname = 'mk-weekly-report');
select cron.unschedule('mk-recurring') where exists (select 1 from cron.job where jobname = 'mk-recurring');
select cron.unschedule('mk-snapshot') where exists (select 1 from cron.job where jobname = 'mk-snapshot');
select cron.unschedule('mk-account-cleanup') where exists (select 1 from cron.job where jobname = 'mk-account-cleanup');
select cron.unschedule('mk-webauthn-purge') where exists (select 1 from cron.job where jobname = 'mk-webauthn-purge');
select cron.unschedule('mk-reminders') where exists (select 1 from cron.job where jobname = 'mk-reminders');

-- Pengingat opt-in (langkah 6, F2): tiap jam, job menyaring
-- sendiri siapa yang opt-in jenis apa dan jam kirim pilihannya
-- (07/12/17/19/21 WIB). Pengguna tanpa opt-in / tanpa bot /
-- tidak aktif >= 6 hari tidak dikirimi apa-apa. Anti-dobel
-- lewat tabel reminder_deliveries (migrasi 20261210020000) —
-- pasang migrasi itu DULU; tanpa tabelnya job fail-closed
-- (tidak mengirim), bukan spam.
select cron.schedule('mk-reminders', '0 * * * *', $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/telegram-bot',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := jsonb_build_object('job', 'reminders'),
    timeout_milliseconds := 60000
  );
$$);

select cron.schedule('mk-recurring', '0 18 * * *', $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/telegram-bot',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := jsonb_build_object('job', 'recurring'),
    timeout_milliseconds := 30000
  );
$$);

select cron.schedule('mk-snapshot', '0 16 * * *', $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/telegram-bot',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := jsonb_build_object('job', 'snapshot'),
    timeout_milliseconds := 30000
  );
$$);

-- Hapus otomatis akun dormant (fitur admin "last change"): harian
-- 02:00 WIB = 19:00 UTC. Memanggil edge function account-cleanup
-- (verify_jwt=false, autentikasi lewat x-cron-secret dari Vault —
-- pola yang sama dengan 4 job di atas). Timeout 60 detik karena satu
-- run bisa membuat banyak notifikasi admin dan menghapus banyak akun.
select cron.schedule('mk-account-cleanup', '0 19 * * *', $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/account-cleanup',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := jsonb_build_object('job', 'account-cleanup'),
    timeout_milliseconds := 60000
  );
$$);

-- Bersihkan tantangan WebAuthn kedaluwarsa (Gelombang 7c Item 3, penutup
-- keputusan purge yang tertunda sejak PR #16): harian 03:00 WIB = 20:00 UTC.
-- PANGGILAN LANGSUNG SQL — bukan HTTP ke edge function. Alasannya:
-- `purge_expired_webauthn_challenges()` sudah SECURITY DEFINER dan EXECUTE-nya
-- hanya untuk service_role (+ postgres); job pg_cron berjalan sebagai role
-- yang menjadwalkan (postgres, sama seperti schedule.sql ini), jadi tidak
-- butuh CRON_SECRET, Vault, atau edge function baru. Tantangan kedaluwarsa
-- 5 menit dan purge menghapus yang kedaluwarsa > 1 jam — harian lebih dari
-- cukup. Bila job ini gagal, risikonya jinak: baris kedaluwarsa hanya
-- menumpuk, karena alur WebAuthn tetap memvalidasi kedaluwarsa di setiap
-- pemakaian; keamanan tidak bergantung pada purge ini. Alternatif yang
-- ditolak: menumpang ke account-cleanup (mencampur alur hapus akun yang
-- kritis dengan housekeeping + butuh redeploy edge), edge function baru
-- (permukaan deploy paling berat untuk satu DELETE), menumpang ke job
-- telegram-bot (kepemilikan salah; gagalnya job itu diam-diam melewatkan
-- purge). Dijaga where exists seperti semua unschedule lain (PR #12).
-- v3.20.31 (cron-health admin): badan job memanggil wrapper
-- `run_webauthn_purge_logged()` (migrasi 20261130010000) — purge yang
-- sama, dibungkus pencatatan ke cron_job_runs (running/ok/error) supaya
-- panel admin bisa menampilkan statusnya. Nama + jadwal TIDAK berubah.
-- Sampai perubahan ini diterapkan di SQL Editor, job lama tetap jalan
-- tanpa menulis log (webauthn-purge tampil "Belum pernah jalan" di panel).
select cron.schedule('mk-webauthn-purge', '0 20 * * *', $$
  select public.run_webauthn_purge_logged();
$$);

-- v3.28 alarm cron mati (migrasi 20261227130100): tiap jam menit 30
-- (setengah jam sesudah mk-reminders supaya run reminders terbaru
-- sudah selesai tercatat). Job membaca cron_job_runs, mengklaim
-- anti-dobel per job per hari WIB, lalu mengirim ke chat Telegram
-- admin aktif yang sudah pairing. Pasang migrasi + deploy
-- telegram-bot baru DULU; sebelum itu job ini mencatat error
-- 'unknown job' di cron_job_runs tanpa mengirim apa pun.
select cron.unschedule('mk-cron-watchdog') where exists (select 1 from cron.job where jobname = 'mk-cron-watchdog');
select cron.schedule('mk-cron-watchdog', '30 * * * *', $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/telegram-bot',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := jsonb_build_object('job', 'cron_watchdog'),
    timeout_milliseconds := 30000
  );
$$);

-- v3.28 retensi log (migrasi 20261227130200): harian 04:00 WIB =
-- 21:00 UTC, panggilan SQL langsung (pola mk-webauthn-purge, tanpa
-- Vault/Edge). Simpan 14 hari cron.job_run_details; cron_job_runs
-- minimal 30 hari; client_errors + cron_alert_deliveries 30 hari.
-- G8 (migrasi supabase/migrations/20270101090300_g8_edge_errors.sql): fungsi yang
-- sama ikut membersihkan edge_errors + edge_error_alerts (30 hari),
-- admin_reauth_attempts / telegram_pairing_attempts /
-- telegram_otp_creation_attempts (90 hari), dan admin_notifications
-- yang sudah dibaca (180 hari). Jadwal dan nama job tidak berubah;
-- cukup pasang migrasinya.
select cron.unschedule('mk-cron-log-retention') where exists (select 1 from cron.job where jobname = 'mk-cron-log-retention');
select cron.schedule('mk-cron-log-retention', '0 21 * * *', $$
  select public.purge_cron_logs(14);
$$);

-- v3.40 kurs valas harian (migrasi 20261230130000): 07:00 WIB =
-- 00:00 UTC. Job mengambil kurs currency-api bertanggal, menolak nilai
-- di luar rentang tanpa menulis apa pun, lalu upsert fx_rates_daily
-- (usulan di Pengaturan; kurs pengguna tidak disentuh). Retensi 90
-- hari dijalankan job itu sendiri. Pasang migrasi + deploy
-- telegram-bot baru DULU; sebelum itu job ini mencatat error
-- 'unknown job' di cron_job_runs.
select cron.unschedule('mk-fx-rates') where exists (select 1 from cron.job where jobname = 'mk-fx-rates');
select cron.schedule('mk-fx-rates', '0 0 * * *', $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/telegram-bot',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := jsonb_build_object('job', 'fx_rates'),
    timeout_milliseconds := 30000
  );
$$);

-- Cek jadwal:      select jobid, jobname, schedule from cron.job;
-- Cek hasil run:   select * from cron.job_run_details order by start_time desc limit 10;
-- Cek log job:     select * from cron_job_runs order by started_at desc limit 5;
-- Cek respons HTTP: select id, status_code, content from net._http_response order by created desc limit 10;
-- Hapus jadwal:    select cron.unschedule('mk-reminders');
