# Rencana pindah region Supabase: Sydney ke Singapura

Status: **RENCANA, belum diputuskan.** Dokumen ini tidak mengubah apa
pun. Keputusan, jadwal, dan setiap langkah produksi ada di tangan
pemilik.

Project sekarang: `usauytablxbiktnepwsi`, region Sydney
(`ap-southeast-2`). Target: region Singapura (`ap-southeast-1`).

## 1. Alasan

Hampir semua pengguna MyKeuGuech ada di Indonesia. Setiap aksi
aplikasi (login, simpan transaksi, sinkron awal, RPC) adalah satu atau
lebih round-trip HTTPS ke project Supabase.

| Rute | Jarak kasar | RTT tipikal dari Jakarta |
| --- | --- | --- |
| Jakarta ke Sydney | ~5.500 km | sekitar 90-130 ms |
| Jakarta ke Singapura | ~900 km | sekitar 15-30 ms |

Angka di atas adalah perkiraan umum jaringan publik, bukan pengukuran
project ini. Ukur dulu sebelum memutuskan (bagian 3, langkah 0).

Dampak yang diharapkan: setiap round-trip hemat sekitar 70-100 ms. Muat
awal (auth + `get_initial_data` + beberapa tabel) dan simpan transaksi
(RPC v2 satu round-trip sejak v3.27) terasa lebih cepat, terutama di
jaringan seluler. Webhook Telegram dan cron juga lebih dekat ke server
Telegram/Indonesia, tetapi itu bukan alasan utama.

Yang tidak membaik: waktu eksekusi SQL di server, ukuran bundle web,
dan render di HP. Pindah region tidak menggantikan optimasi v3.27.

## 2. Opsi

| Opsi | Ringkasan | Downtime | Risiko | Catatan |
| --- | --- | --- | --- | --- |
| A. Project baru di Singapura + pindah data manual | Buat project baru, terapkan migrasi repo, pindahkan data `public` + `auth` dengan `pg_dump`/`pg_restore`, salin Storage, deploy ulang Edge Functions, isi ulang secret/Vault/cron, ganti URL + kunci di web dan APK | 30-90 menit mode baca-saja | sedang; banyak langkah manual, tetapi project lama tetap utuh untuk rollback | **Disarankan**: dapat dikendalikan penuh dan bisa diuji di project staging dulu |
| B. Fitur migrasi region/restore-to-new-project dari Supabase (bila tersedia untuk paket project) | Supabase menyalin database ke project baru di region lain | tergantung fitur, biasanya menit | rendah untuk DB; Storage, Edge Functions, secret, cron tetap manual | Cek ketersediaan di dashboard (Settings → General / Database → Backups) sebelum memilih; bila ada, opsi B menggantikan bagian "Pindah data" opsi A |
| C. Tidak pindah, tambah cache/edge | Pertahankan Sydney, kurangi round-trip lewat cache klien | nol | rendah | Sebagian sudah dilakukan (v3.27); latensi dasar per round-trip tidak berubah |

Sisa dokumen mengasumsikan opsi A. Satu hal yang tidak bisa dihindari
di semua opsi pindah: **URL project dan kunci API berubah**, jadi web
dan APK wajib dirilis ulang.

## 3. Urutan langkah (opsi A)

### Langkah 0 — Ukur dan putuskan

1. Ukur RTT nyata dari beberapa HP pengguna (Wi-Fi dan seluler) ke
   project sekarang, mis. waktu `fetch` ke
   `https://usauytablxbiktnepwsi.supabase.co/auth/v1/health` di
   DevTools/remote debugging. Buat project uji gratis di Singapura dan
   ukur endpoint yang sama.
2. Putuskan hanya bila selisih median nyata (bukan perkiraan tabel di
   atas) layak untuk satu jendela downtime + rilis APK wajib.

### Langkah 1 — Persiapan (tanpa downtime)

1. Buat project baru di `ap-southeast-1`, paket sama dengan project
   lama. Catat `<REF_BARU>`.
2. Terapkan semua migrasi `supabase/migrations/*.sql` berurutan
   (urutan sama dengan `tests/sql/ci-run-release-migrations.sh`).
   Catat buku besar `supabase_migrations.schema_migrations` dengan
   versi yang sama; perbarui `ledgerVersion` di manifest bila beda.
3. Ekstensi: aktifkan `pg_cron`, `pg_net`, `supabase_vault`,
   `pgcrypto` (sudah di skema `extensions`) sama seperti project lama.
4. Auth: salin konfigurasi dari `docs/AUTH-CONFIG.md` (Site URL,
   Redirect URLs, Google provider, SMTP, rate limit, password, JWT).
   Google Cloud Console: tambahkan
   `https://<REF_BARU>.supabase.co/auth/v1/callback` ke Authorized
   redirect URIs (jangan hapus yang lama dulu).
5. Storage: buat bucket lampiran struk dengan nama, privasi, dan batas
   ukuran yang sama; policy `storage.objects` ikut migrasi.
6. Edge Functions: deploy kedelapan fungsi ke project baru dengan
   `verify_jwt` sesuai `docs/EDGE-FUNCTIONS.md`.
7. Secret Edge Functions: isi ulang semua secret (`CRON_SECRET`,
   `TELEGRAM_*`, `GEMINI_API_KEY`, `ALLOWED_ORIGIN`, kunci Supabase
   format baru, dll.). Pertimbangkan nilai baru (rotasi gratis), lihat
   `docs/ROTASI-KUNCI.md`. Jangan salin lewat chat/issue.
8. Vault: `vault.create_secret(..., 'cron_secret')` dengan nilai yang
   sama dengan `CRON_SECRET` project baru.
9. Role probe drift `drift_probe_ro`: password baru, perbarui secret
   GitHub `DRIFT_PROBE_DATABASE_URL` saat cutover.
10. Siapkan build web + APK yang menunjuk project baru (`web/config.js`
    / secret `SUPABASE_URL` + `SUPABASE_PUBLISHABLE_KEY` versi baru),
    tetapi jangan rilis dulu.
11. Gladi bersih: jalankan langkah 2 terhadap project staging (salinan
    data dari backup terenkripsi `docs/BACKUP-DB.md`), login web + APK
    build uji, catat transaksi, bot Telegram uji, cron manual. Hapus
    staging sesudahnya.

### Langkah 2 — Cutover (jendela downtime)

1. Umumkan jendela (in-app/Telegram) minimal 2 hari sebelumnya; pilih
   jam sepi (mis. 01.00-03.00 WIB, jauh dari cron 01.00 recurring:
   geser atau jalankan manual sesudahnya).
2. Bekukan tulis di project lama: matikan jadwal pg_cron
   (`cron.unschedule` semua `mk-*`), set webhook Telegram ke mode
   pemeliharaan atau biarkan gagal sementara, dan aktifkan pesan
   pemeliharaan di web (deploy statis). Klien offline menyimpan antrean
   dan mengirim ulang nanti, tetapi ke URL lama: lihat risiko di
   bagian 5.
3. Backup final project lama: jalankan workflow backup manual dan
   simpan artifact, plus `pg_dump` lokal tambahan.
4. Pindah data:
   - `auth`: pulihkan **data saja** (`pg_restore --data-only --schema=auth`)
     ke project baru, karena skema `auth` dikelola Supabase. Ini
     membawa `auth.users` (hash password tetap berlaku), identitas
     Google, dan faktor. Sesi aktif (`auth.sessions`, refresh token)
     sebaiknya TIDAK dibawa: kunci JWT project baru berbeda, jadi
     pengguna login ulang sekali.
   - `public`: `pg_restore --data-only --schema=public
     --disable-triggers` (urutan FK aman, trigger `on_auth_user_created`
     tidak menggandakan `profiles`). Jalankan sebagai role `postgres`.
   - Sequence/identity: `setval` ke `max(id)` untuk tabel ber-identity.
   - Cocokkan hitungan tabel kunci dengan `scripts/db-backup-counts.sql`
     di kedua project. Harus sama persis (tulis sudah dibekukan).
5. Storage: salin objek bucket lampiran (Supabase CLI
   `supabase storage cp` rekursif atau skrip S3-compatible), lalu
   cocokkan jumlah objek dan total ukuran.
6. Aktifkan cron di project baru: jalankan `supabase/schedule.sql`
   yang sudah diganti `<PROJECT_REF>` = `<REF_BARU>`.
7. Telegram: set ulang webhook bot bersama dan semua bot personal ke
   URL baru (`telegram-setup` punya alur set webhook; bot personal
   bisa dipasang ulang massal lewat skrip admin dengan token yang
   didekripsi di Edge Function, bukan di laptop).
8. Rilis web (GitHub Pages) yang menunjuk project baru. Rilis APK baru
   dan naikkan `minSupportedVersion` di `package.json` supaya APK lama
   diminta update.
9. Uji asap: login email, login Google web + APK, simpan transaksi,
   sinkron offline, bot Telegram, panel admin, hapus akun uji, cron
   watchdog manual.

### Langkah 3 — Sesudah cutover

1. Pantau 48 jam: `client_errors` (v3.28), panel Kesehatan Cron, log
   Edge Function, alarm Telegram watchdog.
2. Project lama: biarkan **pause, jangan hapus** minimal 30 hari
   sebagai jalur rollback dan arsip. Cabut kunci API lama sesudah
   APK lama tidak lagi didukung.
3. Hapus Redirect URI project lama di Google Cloud Console sesudah
   masa rollback.
4. Perbarui README, `docs/AUTH-CONFIG.md`, `docs/BACKUP-DB.md`
   (connection string pooler baru: `aws-0-ap-southeast-1`), dan
   secret GitHub `SUPABASE_DB_URL`.

## 4. Perkiraan downtime

| Bagian | Perkiraan |
| --- | --- |
| Pembekuan + backup final | 10 menit |
| pg_restore data (ukuran data saat ini kecil) | 5-15 menit |
| Storage salin + cek | 5-30 menit (tergantung jumlah foto struk) |
| Cron, webhook Telegram, rilis web | 15 menit |
| Uji asap | 15 menit |
| **Total** | **sekitar 50-90 menit** baca-saja/tidak tersedia |

APK: pengguna harus memasang versi baru. Sampai update, APK lama
menunjuk project lama yang sudah dibekukan, jadi rilis APK harus sudah
tersedia di Play Store/GitHub Releases sebelum cutover dimulai.

## 5. Risiko dan mitigasi

| Risiko | Mitigasi |
| --- | --- |
| Antrean offline APK lama terkirim ke project lama sesudah cutover | Bekukan tulis di project lama dengan RLS/role (bukan hanya pesan); APK baru tidak membawa antrean lama ke URL baru tanpa cek pemilik. Umumkan "sinkronkan dulu sebelum update". |
| Hash password tidak terbawa | `auth.users.encrypted_password` ikut dump data `auth`; uji login email di gladi bersih. |
| Google login gagal | Redirect URI project baru ditambahkan di langkah 1.4, diuji di gladi bersih. |
| Bot personal Telegram masih menunjuk URL lama | Set ulang webhook semua bot di langkah 2.7; verifikasi `getWebhookInfo` per bot. |
| Secret salah ketik di project baru | Fungsi gagal tertutup (cron 403, Telegram 403); watchdog Telegram v3.28 dan uji asap menangkapnya. |
| Kunci JWT berbeda memutus sesi | Disengaja; pengguna login ulang sekali. Umumkan. |
| Cron dobel (lama + baru) | Unschedule di project lama SEBELUM schedule di project baru. |

## 6. Rollback

Selama project lama hanya dibekukan (tidak dihapus):

1. Rilis ulang web yang menunjuk project lama (artifact Pages
   sebelumnya / revert commit config).
2. Cabut pembekuan tulis di project lama, schedule ulang cron lama.
3. Set ulang webhook Telegram ke URL lama.
4. APK baru yang sudah terpasang menunjuk project baru: biarkan project
   baru tetap hidup sampai APK rollback dirilis, atau rilis APK
   dengan URL lama + naikkan `minSupportedVersion`.
5. Data yang ditulis ke project baru selama jendela rollback harus
   disalin balik manual (bandingkan `updated_at`/`created_at` sesudah
   waktu cutover). Makin cepat keputusan rollback, makin sedikit data
   yang perlu disalin.

Batas waktu keputusan rollback yang disarankan: 2 jam sesudah cutover.

## 7. Checklist keputusan pemilik

- [ ] RTT nyata Jakarta ke Sydney vs Singapura sudah diukur dari HP
      pengguna (langkah 0).
- [ ] Opsi dipilih (A / B / C).
- [ ] Jadwal jendela downtime dan pengumuman disetujui.
- [ ] Backup terenkripsi terbaru (`docs/BACKUP-DB.md`) berhasil
      dipulihkan di latihan restore.
- [ ] Gladi bersih di project staging lolos.
- [ ] APK baru siap rilis sebelum cutover.
- [ ] Siapa yang memutuskan rollback dan batas waktunya disepakati.
