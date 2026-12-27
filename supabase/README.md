# Bot Telegram (Edge Function) — tahap 3a + 3b-1

Prasyarat: Supabase CLI terpasang (`npm i -g supabase` atau `npx supabase`), sudah `supabase login`.

1. Di folder repo:   `supabase init`  (sekali; folder supabase/ sudah ada, pilih tidak menimpa file)
                     `supabase link --project-ref <PROJECT_REF>`
2. Untuk project baru, jalankan `db/schema.sql` lalu `db/002_wallets.sql` di SQL Editor.
   `supabase db push` hanya menjalankan file di `supabase/migrations/`; skema awal tersebut belum ada di direktori migrasi.
   Jalankan migrasi yang belum diterapkan sesuai urutan nama timestamp, termasuk `20261115040200_application_hardening.sql`.
   Untuk project yang sudah memiliki tabel dompet, jangan jalankan ulang `db/002_wallets.sql`.
3. Secrets (bukan di kode!):
   supabase secrets set TELEGRAM_BOT_TOKEN=<token dari @BotFather>
   supabase secrets set TELEGRAM_WEBHOOK_SECRET=<string acak panjang, huruf/angka/_/- saja>
   supabase secrets set GEMINI_API_KEY=<key Gemini>
   supabase secrets set ALLOWED_ORIGIN=https://<username>.github.io,http://localhost:4173
   (mendukung banyak origin dipisah koma tanpa trailing slash; opsional: APP_TIMEZONE=Asia/Jakarta, GEMINI_MODEL_PARSER=gemini-4-hydrogen, GEMINI_MODEL_INSIGHT=gemini-4-hydrogen)
4. Deploy:           `supabase functions deploy telegram-bot --no-verify-jwt`
   Reset password admin: `supabase functions deploy admin-password` (jangan gunakan `--no-verify-jwt`)
5. Daftarkan webhook (ganti nilai; ini juga otomatis mematikan polling lama):
   curl "https://api.telegram.org/bot<TOKEN>/setWebhook" \
     -d "url=https://<PROJECT_REF>.supabase.co/functions/v1/telegram-bot" \
     -d "secret_token=<WEBHOOK_SECRET yang sama>"
6. Matikan trigger polling di Apps Script (jalankan stopPolling()) supaya tidak bentrok.
7. Kirim pesan apa saja ke bot → bot membalas "Chat ini belum terdaftar" + chat_id Anda.
   Daftarkan di SQL Editor:
   insert into public.telegram_chats (chat_id, name, user_id)
   values (<CHAT_ID>, 'Nama Anda', (select id from auth.users where email = 'email@anda'));
8. Kirim "halo" → status keuangan muncul. Coba "kopi 25rb".

Log/debug: Supabase Dashboard → Edge Functions → telegram-bot → Logs.

### Cutover kandidat v3.20.53

Uji migrasi pada database sintetis/staging sesuai urutan Step 50–53 di README utama sebelum mengganti versi web atau Android. Pastikan backup personal pada versi baru lolos uji restore versi 2, transaksi rutin/cashflow tidak diputar ulang, split atomik, dan anggota yang dihapus tidak mengubah jumlah buku kas bersama. Publikasikan Edge Function Telegram setelah migrasi kalender tersedia; cek jadwal lama nonbulanan yang tidak mempunyai tanggal acuan untuk dilengkapi secara eksplisit. Jangan gunakan fallback yang kembali mem-post per bulan dan jangan membuat backfill otomatis. Pengujian ini bukan persetujuan untuk membaca atau mengubah histori produksi.

---
# Penunjukan admin pertama (manual, wajib setelah migrasi Gelombang 1)

Sejak migrasi `20261128000000_wave1_admin_hardening.sql`, pendaftar baru
**tidak pernah** otomatis menjadi admin: `handle_new_user()` selalu memberi
role `'user'`, dan perubahan role/status hanya bisa dilakukan lewat edge
function `admin-user-ops` (service_role). Migrasi ini **tidak membuat admin
baru** — tanpa langkah manual di bawah, sistem tidak punya admin sama sekali
dan panel admin tidak bisa dipakai siapa pun. Lakukan berurutan:

1. Apply migrasi di SQL Editor sesuai urutan timestamp (termasuk
   `20261128000000_wave1_admin_hardening.sql`). Pastikan tidak ada error.
2. Deploy ulang edge function yang berubah:
   `supabase functions deploy admin-user-ops` (jangan gunakan
   `--no-verify-jwt` — endpoint ini memverifikasi JWT pemanggil sendiri).
3. Sebagai pemilik, tunjuk admin pertama lewat SQL Editor (ganti emailnya):
   `update public.profiles set role = 'admin' where email = 'email@pemilik';`
   Hanya akun pemilik yang ditunjuk di langkah ini — jangan menunjuk akun
   lain sebelum admin pertama aktif.
4. Verifikasi hanya admin yang dimaksud yang ada:
   `select email, role, status from public.profiles where role = 'admin';`
   Hasilnya harus tepat satu baris (akun pemilik, status `active`). Bila ada
   admin lain yang tidak dikenal, segera ubah ke `'user'` dan selidiki
   sebelum lanjut.
5. Deploy klien baru (push ke GitHub) supaya `api_setUserRole` /
   `api_setUserStatus` memakai edge function, bukan update langsung.

Catatan: sebelum langkah 3 selesai, tidak ada yang bisa menjadi admin lewat
pendaftaran — ini disengaja. Admin tambahan setelahnya ditunjuk lewat panel
admin (oleh admin aktif), bukan lewat SQL. Edge function menolak demosi /
penonaktifan admin aktif terakhir, begitu pula trigger DB
`prevent_admin_lockout`, jadi selalu sisakan minimal satu admin aktif.

### Penjaga teknis (guard) yang sudah ada — jangan dilepas

Penunjukan admin terkontrol ini TIDAK bergantung pada manusia saja; empat
lapis berikut saling mengunci (Sprint 1, item 1 — diverifikasi 30 Nov 2026,
lihat `scripts/probe-sprint1-isolasi-dua-akun.mjs` untuk bukti isolasi):

1. **Trigger pendaftaran** — `handle_new_user()` (migrasi
   `20261128000000_wave1_admin_hardening.sql`) selalu menulis
   `role = 'user'`; tidak ada cabang "pendaftar pertama jadi admin" di
   mana pun sesudah migrasi itu. Pendaftar baru tidak pernah bisa
   menjadi admin sendiri, bahkan bila sistem belum punya admin.
2. **Klien tidak bisa mengubah role** — `REVOKE UPDATE ON public.profiles
   FROM authenticated` (Gelombang 1); policy mati `admins_update_profiles`
   dihapus migrasi C3 `20261215140000` (sudah terpasang ke produksi) sekalian mencabut grant `INSERT`
   profiles (tabel + per-kolom) dari `public, anon, authenticated`, jadi
   profil hanya lahir dari trigger/service_role dan RLS default-deny
   menahan UPDATE/INSERT klien di dua lapis (privilege + policy).
   Perubahan role/status hanya lewat service_role.
3. **Edge function `admin-user-ops`** (satu-satunya jalur promosi sesudah
   admin pertama aktif) menolak bila pemanggil bukan admin aktif (403),
   menolak admin mendemosi/menonaktifkan akunnya sendiri, menolak
   demosi/nonaktivasi/hapus admin aktif TERAKHIR, hanya menerima role
   `'user'`/`'admin'`, dan mencatat setiap perubahan role ke audit log
   (`admin_log_action`, aksi `role_admin`/`role_user`) + memberi tahu
   pemilik akun lewat Telegram.
4. **Trigger DB `prevent_admin_lockout`** (BEFORE UPDATE/DELETE pada
   `profiles`, memakai advisory lock) — jaring pengaman terakhir bila
   edge function dilewati: demosi/nonaktivasi/hapus admin aktif terakhir
   ditolak di database, untuk SEMUA actor termasuk service_role.

### Menambah admin sesudah admin pertama aktif (cara yang benar)

1. Admin aktif membuka panel admin → daftar pengguna → ubah role target
   menjadi `admin` (memanggil `admin-user-ops`, aksi `set_user_role`).
2. Verifikasi di panel admin / SQL Editor:
   `select email, role, status from public.profiles where role = 'admin';`
3. Periksa audit log (`admin_audit_logs`, aksi `role_admin`) — di sana
   tercatat SIAPA yang mempromosikan SIAPA dan kapan.

> **JANGAN menunjuk admin tambahan lewat SQL langsung.** UPDATE manual
> melewati penjaga-penjaga edge function di atas: tidak ada audit log,
> tidak ada notifikasi Telegram ke pemilik akun, dan tidak ada yang
> memeriksa apakah penunjukan itu memang diminta. SQL hanya untuk
> admin PERTAMA (langkah 3 di atas), saat belum ada admin yang bisa
> memakai panel. Bila terpaksa memakai SQL sesudahnya, catat alasannya
> dan verifikasi dengan query langkah 4 di atas SEGERA.

### Yang TIDAK ditambahkan (keputusan tercatat, Sprint 1)

Tidak ada guard teknis tambahan yang dibangun di Sprint 1 ini, dengan
alasan: (a) setiap pemeriksaan tambahan di `admin-user-ops` menduplikasi
penjaga yang sudah fail-closed di atas; (b) guard yang membatasi SIAPA
yang boleh dipromosikan (mis. mengunci ke satu email pemilik di kode)
akan mengunci satu-satunya admin bila email pemilik berubah dan tidak
bisa membedakan promosi yang sah dari yang salah — promosi oleh admin
aktif memang dibolehkan oleh desain; (c) trigger DB yang mencatat
perubahan role ke audit log akan menduplikasi entri edge function dan
bersinggungan dengan perbaikan hash-chain audit log (Sprint 1 item 7,
tim lain) — ditunda sebagai tindak lanjut P2, bukan dibangun diam-diam
di PR ini.

---

# Tahap 3c — otomatisasi (reminder, laporan mingguan, recurring, snapshot, harga crypto)

Update dari 3b-1: tempel ulang index.ts + Deploy (Verify JWT tetap MATI), lalu:

1. Secrets baru (Edge Functions → Secrets):
   CRON_SECRET        = string acak panjang (huruf/angka, >= 32 karakter)
   COINGECKO_API_KEY  = key demo CoinGecko BARU (key lama pernah tertulis di kode → rotate)
   (opsional) APP_TIMEZONE=Asia/Jakarta
   Nilai CRON_SECRET yang SAMA wajib juga disimpan di Vault dengan nama
   'cron_secret' (lihat "Rotasi CRON_SECRET" di bawah) — schedule.sql
   membaca secret dari Vault saat job dipicu, bukan dari teks definisi job.
2. Dashboard → Database → Extensions: aktifkan pg_cron, pg_net, dan Vault.
3. Buka schedule.sql, ganti PROJECT_REF saja (tidak ada lagi secret di
   file ini), jalankan di SQL Editor. File ini menghapus dulu jadwal
   lama (mk-daily-reminder, mk-weekly-report, mk-recurring, mk-snapshot)
   lalu membuat ulang keempatnya dengan secret dari Vault.
4. Matikan trigger lama di Apps Script (ikon jam → Triggers → hapus SEMUA:
   dailyReminder, weeklyReport, runRecurring, savePortfolioSnapshot, dan polling bila masih ada).
   Kalau tidak, pesan akan terkirim dobel.
5. Tes manual (SQL Editor), mis. reminder harian sekarang juga — secret
   dibaca dari Vault, jangan pernah menempel nilai aslinya di query:
   select net.http_post(
     url := 'https://PROJECT_REF.supabase.co/functions/v1/telegram-bot',
     headers := jsonb_build_object('Content-Type','application/json','x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
     body := jsonb_build_object('job','daily'));
6. Website: deploy ulang frontend (push ke GitHub). Tombol refresh harga di dashboard sekarang aktif.

---
# Rotasi CRON_SECRET (Gelombang 2.3, T9)

Sejak Gelombang 2.3, `CRON_SECRET` tidak lagi tertulis di definisi job
`pg_cron` — job membaca secret dari Supabase Vault saat dipicu. Tapi
secret lama yang pernah tertulis di `cron.job` (dan di riwayat git)
harus dianggap sudah bocor: rotasi adalah solusinya, bukan sekadar
menghapusnya dari file. Lakukan urutan ini setiap kali secret diduga
bocor, dan berkala sebagai kebiasaan baik. Nilai secret yang baru
HANYA diketik di SQL Editor / Dashboard — jangan pernah menuliskannya
di file repo, chat, atau tiket.

a) Buat secret baru (>= 32 karakter acak) di terminal lokal:
   `openssl rand -hex 32`
   (menghasilkan 64 karakter hex — simpan sementara di tempat aman
   sampai langkah (b) dan (c) selesai, lalu hapus dari riwayat shell
   bila perlu.)
b) Simpan nilai yang SAMA di Vault (SQL Editor). Pertama kali:
   `select vault.create_secret('<NILAI_CRON_SECRET_BARU>', 'cron_secret');`
   Rotasi berikutnya (secret 'cron_secret' sudah ada — membuat lagi
   dengan nama yang sama akan gagal duplikat, jadi update yang ada
   berdasarkan id-nya):
   `select vault.update_secret((select id from vault.secrets where name = 'cron_secret'), '<NILAI_CRON_SECRET_BARU>');`
   Tanda `vault.update_secret(secret_id, new_secret, ...)` mengikuti
   dokumentasi resmi Vault (supabase.com/docs/guides/database/vault).
c) Set nilai yang SAMA sebagai secret edge function `CRON_SECRET`
   (nilai inilah yang dibandingkan `handleJob` di
   `supabase/functions/telegram-bot/jobs.ts`):
   Dashboard → Edge Functions → telegram-bot → Secrets, atau lewat CLI:
   `supabase secrets set CRON_SECRET=<NILAI_CRON_SECRET_BARU>`
   lalu deploy ulang fungsinya supaya secret baru dipakai:
   `supabase functions deploy telegram-bot --no-verify-jwt`
   (Verify JWT tetap MATI untuk fungsi ini — autentikasi cron memakai
   header `x-cron-secret`, bukan JWT.)
d) Jadwalkan ulang keempat job dari schedule.sql yang sudah diperbarui
   (file ini menghapus jadwal lama dulu, jadi cukup jalankan ulang
   seluruh file di SQL Editor). Bila ingin menghapus manual:
   `select cron.unschedule('mk-daily-reminder');`
   `select cron.unschedule('mk-weekly-report');`
   `select cron.unschedule('mk-recurring');`
   `select cron.unschedule('mk-snapshot');`
e) Verifikasi setelah run berikutnya (setiap pemanggilan job yang lolos
   autentikasi tercatat di `cron_job_runs` — lihat migrasi
   `20261128010000_wave2_cron_job_runs.sql`):
   `select * from cron_job_runs order by started_at desc limit 5;`
   Harus muncul baris baru dengan status 'ok' dan invoked_by 'cron'.
   Bila status 'error' atau tidak ada baris baru, cek
   `cron.job_run_details` dan log Edge Functions — kemungkinan Vault
   dan secret edge function berisi nilai yang berbeda (langkah (b)
   dan (c) harus sama persis).

Catatan: Vault menutup kebocoran lewat definisi `cron.job`, tetapi
selama request menunggu di antrean `net.http_request_queue`, header
yang sudah didekripsi masih bisa dibaca role database yang punya
akses ke antrean itu (lihat catatan di schedule.sql). Jadi batasi
akses SQL langsung hanya untuk operator tepercaya, dan rotasi lagi
bila akses itu pernah jatuh ke tangan yang salah.

---
# Penerapan schedule webauthn-purge (v3.20.31, cron-health admin)

Job `mk-webauthn-purge` (03:00 WIB) dulunya memanggil
`purge_expired_webauthn_challenges()` langsung tanpa menulis log —
panel admin (seksi "Kesehatan Cron", RPC `get_cron_job_health`)
tidak bisa menampilkan statusnya. Sejak migrasi
`20261130010000_cron_health_admin.sql`, badan job memanggil wrapper
`run_webauthn_purge_logged()` yang mencatat run ke `cron_job_runs`
(running/ok/error). Nama + jadwal job TIDAK berubah.

Penerapan (schedule.sql diterapkan manual via SQL Editor, bukan
migrasi — sama seperti perubahan jadwal sebelumnya):

1. Terapkan dulu migrasi `20261130010000_cron_health_admin.sql`
   ke proyek (rute migrasi yang dipakai PR sebelumnya), lalu
   pastikan kedua fungsi ada:
   `select proname from pg_proc where proname in
   ('run_webauthn_purge_logged', 'get_cron_job_health');`
   (harapkan 2 baris.)
2. Di SQL Editor, jalankan HANYA dua baris ini (jangan jalankan
   ulang seluruh schedule.sql bila 5 job lain sudah benar — file
   itu meng-unschedule lalu membuat ulang semuanya):
   `select cron.unschedule('mk-webauthn-purge') where exists
   (select 1 from cron.job where jobname = 'mk-webauthn-purge');`
   `select cron.schedule('mk-webauthn-purge', '0 20 * * *',
   $$ select public.run_webauthn_purge_logged(); $$);`
3. Verifikasi jadwal:
   `select jobname, schedule, active from cron.job
   where jobname = 'mk-webauthn-purge';`
   (harapkan `0 20 * * *`, active = true.)
4. Setelah 03:00 WIB hari berikutnya, verifikasi log pertama:
   `select job, started_at, finished_at, status, error
   from cron_job_runs where job = 'webauthn-purge'
   order by started_at desc limit 3;`
   (harapkan 1 baris `ok`. Tantangan yang terhapus biasanya 0 —
   normal, karena `webauthn_challenges` kosong saat baseline.)
   Sampai run ber-log pertama ini, panel admin menampilkan
   webauthn-purge sebagai "Belum pernah jalan" — itu perilaku
   yang benar, bukan kerusakan.
5. Panel admin sebagai admin: 6 baris tampil; 5 job lain
   menunjukkan run OK terakhir + jam WIB. Negatif: login sebagai
   demo non-admin → `sb.rpc('get_cron_job_health')` harus gagal
   `Forbidden`.

Gate 2 Des ~02:05 WIB: cek baris account-cleanup — harus ada
run OK baru (`select * from cron_job_runs where job =
'account-cleanup' order by started_at desc limit 1;`). Bila
warn: selidiki SEBELUM dampak ke pengguna (cleanup fail-closed:
run yang gagal = tidak ada penghapusan — arah aman).

---
# Gelombang 3.3 — Edge Functions (S14–S19)

## Helper kunci bersama `_shared/` (B3, 15 Des 2026)
Semua Edge Function mengimpor `supabasePublishableKey` /
`supabaseSecretKey` dari
`supabase/functions/_shared/supabase-key-from-env.ts` (satu sumber,
fail-closed; sebelumnya disalin identik di 8 file). Deploy tiap
fungsi **wajib** menyertakan file `_shared` itu:
`supabase functions deploy <slug>` (CLI) membundel `_shared`
otomatis. Deploy lewat Management API harus mengirim file dengan
path relatif `../_shared/supabase-key-from-env.ts` — mengirim nama
file saja membuat import tidak ketemu. Uji satu fungsi dulu +
probe unauth (401/403) sebelum deploy sisanya. Kunci kanonis
bernama `default`; lihat `docs/ROTASI-KUNCI.md` bagian B2.

## Jeda 24 jam bukti password sesudah ganti password (audit 23 Des 2026, v3.25.0)
Pemegang sesi curian bisa mengganti password langsung ke GoTrue (cek
password lama hanya ada di browser), lalu memakai password pilihannya
sebagai "bukti segar". Karena itu `admin-reauth`, `delete-account`, dan
enrollment passkey admin di `webauthn` menolak bukti berbasis password
selama 24 jam sesudah password berganti; admin tetap bisa memakai
passkey. Waktu ganti dibaca dari `profiles.password_changed_at`, yang
diisi trigger `AFTER UPDATE OF encrypted_password ON auth.users`
(migrasi `20261223120000_password_changed_at.sql`), bukan oleh klien.
Gagal membaca kolom itu = tolak.

Urutan pasang wajib: migrasi dulu, baru deploy ketiga fungsi. Migrasi di
produksi sudah terpasang (buku besar `20261224034921`, lihat
`supabase/migrations-manifest.json`) dan ketiga fungsi sudah di-deploy
sesudahnya dengan `verify_jwt` tetap aktif.

## ALLOWED_ORIGIN fail-closed (semua fungsi)
Sejak Gelombang 3.3, CORS **tidak lagi fail-open**: nilai default `*`
dihapus dari `admin-password`, `admin-user-ops`, `telegram-setup`, dan
`telegram-bot` (jobs.ts). Atur secret ini eksplisit per environment:

`supabase secrets set ALLOWED_ORIGIN=https://<username>.github.io,http://localhost:4173`

- Daftar origin dipisah koma, tanpa trailing slash. `*` di dalam daftar
  **ditolak** (bukan wildcard).
- Origin request yang tidak ada di daftar TIDAK mendapat header
  `Access-Control-Allow-Origin` sama sekali — browser menolak respons.
- Bila secret belum diisi: request tanpa header `Origin` memakai default
  aman `https://liandimiko.github.io`; request dengan origin lain
  ditolak.
- `telegram-setup` sebelumnya membaca `ALLOWED_ORIGINS` (jamak) — sejak
  3.3 diseragamkan ke `ALLOWED_ORIGIN` (tunggal). Bila Anda masih
  menyimpan `ALLOWED_ORIGINS` di secrets, hapus dan isi `ALLOWED_ORIGIN`.
- Pengecualian eksplisit: WebView native (Capacitor) dari
  `https://localhost`, `capacitor://localhost`, `http://localhost`
  selalu diizinkan (lihat jobs.ts).

## CoinGecko + currency-api (telegram-bot/jobs.ts)
- Kunci `COINGECKO_API_KEY` dikirim sebagai **header**
  `x-cg-demo-api-key`, tidak pernah lagi di query string URL.
- currency-api di-pin ke versi stabil **2026.11.27** (diverifikasi dari
  registry npm; konstanta `CURRENCY_API_VERSION` di jobs.ts, dan versi
  yang sama ditulis di `wave3-currency-api-version.txt` di root repo
  supaya web memakai versi identik). Jangan kembalikan `@latest`.

## Audit admin lewat RPC + notifikasi Telegram
- `admin-password` dan `admin-user-ops` mencatat audit HANYA lewat RPC
  `admin_log_action(p_action, p_target_user_id, p_target_email,
  p_details)` — INSERT langsung ke `admin_audit_logs` dicabut migrasi
  Gelombang 3. RPC dipanggil lewat klien yang membawa JWT admin peminta
  (actor diturunkan dari `auth.uid()`).
- Reset password gagal audit → respons **500** yang menyatakan password
  sudah berubah tapi audit gagal (jangan diam-diam).
- Reset password admin (Gelombang 7a) juga mencabut SEMUA sesi target
  lewat RPC `admin_revoke_user_sessions(p_target_user_id)` (migrasi
  `20261128120000`, SECURITY DEFINER, hanya service_role; terapkan
  migrasi SEBELUM deploy `admin-password`, atau pencabutan gagal
  fail-soft). Kegagalan pencabutan TIDAK membatalkan reset, tetapi
  tercatat di `details` audit (`sessions_revoked` /
  `sessions_revoke_error`) dan di respons (`sessionsRevokeFailed`).
  Batasan jujur: access token yang sudah diterbitkan tetap valid
  sampai `exp` (±1 jam); hanya refresh token-nya yang mati — sama
  seperti `auth.admin.signOut` resmi, yang tetap butuh JWT target
  (tidak dimiliki server) dan karena itu tidak dipakai di sini.
- Reset password, hapus user, dan ubah role/status mengirim notifikasi
  Telegram ke pemilik akun (bot personal dulu, fallback token env).
  Bila tidak ada chat tertaut, hasilnya dicatat di `details` audit
  (`telegram_notified: false`, `telegram_reason: 'no_linked_chat'`).

## Purge pairing OTP kedaluwarsa
Setiap pemanggilan cron (`handleJob`, jalur cron saja) memanggil RPC
`purge_expired_telegram_pairings()` (migrasi Gelombang 3). Best-effort:
bila fungsi belum ada / RPC gagal, error hanya masuk log dan job tetap
jalan.
