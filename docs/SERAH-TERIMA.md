# Serah terima antar-agen

Dokumen ini adalah titik awal setiap sesi agen (lihat [`AGENTS.md`](../AGENTS.md)). Isinya menggambarkan kondisi saat terakhir diperbarui. Bila berbeda dengan `origin/main` atau produksi, yang benar adalah `origin/main` dan produksi. Perbarui dokumen ini di akhir setiap sesi.

**Terakhir diperbarui:** 2 Januari 2027. Kandidat v3.47.0, Gelombang 9a di `feat/gelombang-9a` dari `d743bc8`. Belanja mingguan memakai settings per akun. Tanpa migrasi atau deploy Edge. Lihat audit 102. Sesudah CI dan persetujuan merge, verifikasi Pages dan APK. Berikutnya 9b (pelunasan), 9c (proyeksi) lalu 10 (UI/UX).

**Catatan 8c:** 2 Januari 2027. Gelombang 8c v3.46.0 terbit dari [PR #141](https://github.com/LiandiMiko/mykeuangan/pull/141), branch `feat/gelombang-8c`, commit `0787e9f` digabung ke `main` di `34354cd`. Catatan verifikasi ada di `docs/verifikasi-v3.46.0`. Simulasi belanja di rincian kategori berjalan lokal tanpa migrasi atau deploy Edge. Lihat audit 101.
**Versi `main`:** v3.46.0. [Pages](https://liandimiko.github.io/mykeuangan/) dan [APK](https://github.com/LiandiMiko/mykeuangan/releases/tag/v3.46.0) sama-sama menyajikan build `4736e2af93a6`. Versi HTML dan version.json cocok. Berkas publik ui-budget.js, ui-feat-updates.js dan updates.html identik dengan build lokal. Unduhan APK 9.663.881 byte lulus pemeriksaan arsip dan SHA-256 GitHub `5ed98ba1b636c85baab8dcac6f44a7d48271f7d5e0b3f6128df85d355f5ae4b0`.

**Catatan 8b:** 2 Januari 2027, v3.45.0 terbit dari PR #140, branch `feat/gelombang-8b` dari `58c286a`, audit 100.
**Rilis sebelumnya:** v3.45.0 (`37385c2`, PR #140). [Pages](https://liandimiko.github.io/mykeuangan/) menyajikan build `27fe07def0d0`. [APK v3.45.0](https://github.com/LiandiMiko/mykeuangan/releases/tag/v3.45.0) terverifikasi (9.663.881 byte, SHA-256 `64e2c4127b7a7e77b9250ee4f6cd898ee06bc2fcb2ece467054b650de92b45ff`).

Delapan Edge dari `ef995b8` terpasang 2 Januari 2027. Empat migrasi 8a dari `e815814` tetap terpasang. Rekonsiliasi `368180f` dan perbaikan ekspor `479a1a5` tercakup di merge. Cron cleanup tetap dijeda.

## Ringkas: yang menunggu

| Hal | Status | Langkah berikutnya |
|---|---|---|
| Gelombang 8c | Simulasi kategori v3.46.0, audit 101. Tes lokal UTC dan WIB 2100/2100 per zona. | Pages dan APK terverifikasi. QA HP fisik dan WebView Telegram belum dilakukan. Tidak ada langkah Supabase tertunda untuk 8c. |
| Gelombang 8b | v3.45.0 terbit. Delapan Edge aktif. | QA perangkat fisik dan WebView masih terbuka. |
| Gelombang 8a | **v3.44.0 terbit** dari PR #131. Langkah E(a) sampai E(c) selesai. | QA Android fisik dan WebView Telegram belum terkonfirmasi. Lihat E(d)–(f). |
| Gelombang 7 | **v3.43.0 terbit** dari PR #124 (`a187d12`): Pages menampilkan `app-version` 3.43.0 dan APK v3.43.0 terbit. Migrasi `g7_db_advisor` dan `dormancy_reminder_catchup` **terpasang 31 Desember** (ledger `20261231082549`, `20261231082620`), `account-cleanup` **v16** dari `a187d12`. Lihat audit 098 dan log produksi. | Bot v47 aktif. QA HP fisik dan WebView Telegram belum dilakukan. |
| Gelombang 6 | Merge di PR #122 (`729d52f`), v3.42.0. | QA HP fisik belum dilakukan. |
| PR #120 | Merge di `d4afdee`. Step 85 terpasang. | Pantau siklus watchdog berikutnya. |
| Gelombang 5 | Pages, APK, bot v46 dan migrasi debt_archive terverifikasi. | QA perangkat Android fisik belum dilakukan. |
| Migrasi D1-sisa `dormancy_rebase_schedule` | **Terpasang 30 Desember**, ledger `20261230160615`, lalu `account-cleanup` v15 dari `98fffff`. | Tidak ada. Dormancy tetap mati; aktivasi butuh keputusan pemilik tersendiri (lihat "Menunggu pemilik"). |
| Fitur kurs harian | **Aktif sejak 30 Desember** (`telegram-bot` v45, kini v50 dari Gelombang 8b; `mk-fx-rates`; run pertama `ok`) | Run terjadwal 31 Desember pukul 07.00 WIB berstatus ok di cron_job_runs. |
| Watchdog melewati jadwal dijeda (audit 096) | Terpasang, ledger `20261231083622`. | Cron cleanup tetap dijeda. |
| Drop `purge_fx_rates_daily` | Rencana, butuh izin pemilik | Lihat "Retensi kurs" di bawah. Jangan buat migrasinya sebelum izin. |
| Branch usang | `fix/audit-chatgpt-091` (`cdf29c6`), `wip/gelombang4-v3.40`, `wip/gelombang4-bagian-a` | Jangan di-merge. Arsipkan (tag lalu hapus branch) sesudah pemilik setuju. |

## Verifikasi v3.41.0 dan v3.40.1

- PR #119, `0ff61dd`. [Pages](https://github.com/LiandiMiko/mykeuangan/actions/runs/52796119084) memverifikasi build `9d645207145c`, UTC dan Asia/Jakarta masing-masing 1.917/1.917. [Browser 34/34](https://github.com/LiandiMiko/mykeuangan/actions/runs/52796119088), [Edge](https://github.com/LiandiMiko/mykeuangan/actions/runs/52796119140) dan [Android](https://github.com/LiandiMiko/mykeuangan/actions/runs/52796119087) lulus. [APK v3.41.0](https://github.com/LiandiMiko/mykeuangan/releases/tag/v3.41.0) bertanda tangan diterbitkan otomatis.
- PR #116, `094bdaa`. [Pages](https://github.com/LiandiMiko/mykeuangan/actions/runs/52793914086) memverifikasi build `fc201cae99e8`. [APK v3.40.1](https://github.com/LiandiMiko/mykeuangan/releases/tag/v3.40.1) terbit sebelum Gelombang 5.
- Pengguna dapat mengoreksi nominal atau menghapus satu transaksi di Riwayat dan arsip serta Catatan lama tanpa kartu. Angka 0 mengeluarkan catatan dari saldo aktif. Nominal asli dipertahankan untuk pemulihan. Koreksi satu baris tidak berlaku pada transaksi split, valas dan dompet kredit.

## Verifikasi v3.40.0

Pages menyajikan build `e40a79d1367f`. [APK v3.40.0](https://github.com/LiandiMiko/mykeuangan/releases/tag/v3.40.0) terbit, 9.655.483 byte. Sesudah merge, 1.893 tes lulus per zona dan 31 tes browser lulus langsung. QA perangkat Android fisik serta WebView Telegram belum diverifikasi.

## Verifikasi v3.39.1 · docs/edge-3391

Audit 091 memuat bukti CI. Dua uji tinggi tombol Ramp lulus setelah diulang. Uji HP fisik dan Telegram WebView belum dilakukan. Pemilik mempertahankan publikasi APK otomatis dengan status QA tertulis dan penghentian pengingat tagihan sejak hari ke-6.

Migrasi `dormancy_grace` terpasang pada 30 Desember. Ledger, isi fungsi, hak akses dan status cron sudah diperiksa. Edge `account-cleanup` v14 dan `telegram-bot` v44 aktif dari 0810c6c (v44 kemudian diganti v45 dari `850824c` saat aktivasi kurs). Semua 17 berkas cocok. Kedua fungsi menolak POST tanpa secret (403). Konfirmasi Telegram lama kedaluwarsa. Jangan aktifkan DORMANCY_ENABLED atau cron. Ukur backlog dalam simulasi sebelum mempertimbangkan aktivasi. Integrasi Gelombang 4 tetap terpisah.

## Audit 094 · sisa audit lintas vendor (30 Desember 2026)

Audit independen Claude (akatsuki dan kage) atas v3.39.1–v3.40.0 karya ChatGPT/Codex tidak menemukan temuan critical atau high. Sisa temuannya diperbaiki di satu branch tanpa kenaikan versi. Rinciannya di `anti-slop/audit-094-sisa-audit-chatgpt-2026-12-30.md`.

- **D1-sisa (medium, laten):** migrasi `20261230140000_dormancy_rebase_schedule.sql`, terpasang 30 Desember dengan ledger `20261230160615`. Saat akun lama di-suspend, `dormant_since` dimajukan ke hari ke-20 dan `reminder_day` dipotong ke 20. Jadwalnya jadi pengingat 21/28, peringatan 29, hapus paling cepat 30, sesuai Privasi dan Syarat. Kalimat transisi ditambahkan ke `web/privacy.html` dan `web/terms.html`.
- **I1-sisa (info):** `account-cleanup` membaca `unsuspend_requests` berstatus pending sekali per run sebelum klasifikasi, jadi token bot akun yang ditahan tidak didekripsi. `nextDayDate` dihapus.
- **G4-L1 (low):** detail transfer dan dialog sisa utang PayLater kini ditutup saat aplikasi terkunci.
- **G4-L2 (low):** restore pengaturan kredit bersifat tambah-saja di server, demo, antrean offline dan hidrasi. Dompet yang sudah diatur perangkat lain tidak ditimpa, dan jumlah yang dilewati dilaporkan.
- **Guardrail Q7–Q10:** catatan audit versi > 3.40.0 wajib memuat angka suite `UTC N/N` dan `Asia/Jakarta N/N` serta baris `Reviewer:`. Baseline tes dinaikkan. Audit `service_role` bot mencakup semua modul. Entri log produksi baru wajib punya `permintaan`.
- **Addendum audit 092:** isi yang hanya dibawa merge `2a258d6`, hasil review lintas vendor, dan catatan bahwa reviewer v3.40.0 adalah subagen sesi penulis.

**Temuan proses yang tersisa:** Q6 (first-load naik sekitar 21 KB gzip di v3.40.0) dan Q12–Q14. Watchdog diperbarui pada Step 85.

### Retensi kurs (Q4)

Job `fx_rates` menghapus kurs lebih tua dari 90 hari langsung lewat service role (`supabase/functions/telegram-bot/jobs.ts`, `delete().lt('rate_date', cutoff)`) sesudah upsert berhasil. Cara ini dipertahankan karena lebih sederhana dan sudah diuji di `tests/v340-kurs-otomatis.test.js`. Fungsi `public.purge_fx_rates_daily(integer)` dari migrasi `fx_rates_daily` terpasang di produksi tetapi tidak dipanggil siapa pun.

Rencana drop, **menunggu izin pemilik**:

1. Buat migrasi baru dengan stempel sesudah migrasi terpasang terakhir. Isinya `drop function if exists public.purge_fx_rates_daily(integer);`.
2. Hapus pemeriksaan grant fungsi itu dari `tests/sql/fx-rates-daily-regression.sql`, lalu ganti dengan pemeriksaan bahwa fungsinya sudah tidak ada.
3. Perbarui Step 81 di `docs/SETUP.md`.
4. Minta izin dengan permintaan: "Pasang migrasi `<stempel>_drop_purge_fx_rates_daily.sql` ke produksi `usauytablxbiktnepwsi` lewat apply_migration". Catat kutipan izin dan `permintaan` di `docs/log-produksi.json`.

### Langkah produksi

Setiap tindakan di bawah butuh izin terpisah. Syaratnya: CI hijau pada commit yang dipasang, dan `permintaan` serta kutipan izin dicatat di `docs/log-produksi.json`.

**A. Migrasi D1-sisa lalu deploy `account-cleanup`: selesai 30 Desember** (izin "gassss /konoha", dua entri di `docs/log-produksi.json`). Langkah di bawah dipertahankan sebagai catatan urutan.

0. Soal CI sudah diputuskan: migrasi disimpan sebagai kandidat `tests/sql/candidate-dormancy-rebase-schedule.sql` (pola `dormancy_grace`), jadi CI hijau pada commit yang dipasang. Pilihan menerima gerbang drift merah tidak dipakai karena melanggar aturan CI hijau di AGENTS.
1. Pasang isi `tests/sql/candidate-dormancy-rebase-schedule.sql` dari commit `main` yang CI-nya hijau, lewat MCP `apply_migration` dengan nama `dormancy_rebase_schedule`. Isinya hanya `create or replace function public.advance_dormancy` beserta revoke dan grant yang sama.
2. Verifikasi read-only:
   - baris ledger baru di `supabase_migrations.schema_migrations`;
   - `pg_get_functiondef('public.advance_dormancy(uuid,text,int,boolean)'::regprocedure)` memuat `greatest(base,((today-20)` dan `least(coalesce(reminder_day,0),20)`;
   - `SECURITY DEFINER`, `search_path=''`;
   - EXECUTE hanya untuk `service_role`, tidak untuk `anon` dan `authenticated`;
   - `mk-account-cleanup` tetap `active=false`.
3. Pindahkan berkas kandidat ke `supabase/migrations/20261230140000_dormancy_rebase_schedule.sql` (`git mv`), tambah entri manifest berstatus `applied` dengan `ledgerVersion` dari ledger, daftarkan di `tests/sprint1-isolasi-dokumen.test.js` dan pohon migrasi `docs/SETUP.md`, ubah runner SQL CI ke path baru, lalu ubah Step 83 di `docs/SETUP.md` menjadi "Sudah terpasang". Tes `tests/account-cleanup.test.js` otomatis membaca path baru.
4. Deploy `account-cleanup` dari commit yang sama, `verify_jwt=false`, tiga berkas: `index.ts`, `logic.ts`, `../_shared/supabase-key-from-env.ts`.
5. Probe: GET 405, OPTIONS 200, POST tanpa secret 403.
6. Jangan menyalakan `DORMANCY_ENABLED` dan jangan mengaktifkan cron `mk-account-cleanup`. Keduanya butuh keputusan pemilik yang terpisah.
7. Sebelum keputusan aktivasi dormancy kelak: pastikan tidak ada profil `suspend_reason='dormant_auto'` yang di-suspend oleh fungsi lama (sebelum kandidat terpasang). Akun seperti itu tidak di-rebase dan akan dihapus dua hari sesudah suspend. Dicek 30 Desember sekitar 15.30 UTC: 0 profil `dormant_auto` dan 0 profil suspended dari 2 profil. Cek ulang dengan kueri read-only tepat sebelum aktivasi.

**B. Aktivasi kurs harian: selesai 30 Desember** (izin "Gas, nyalakan", tiga entri di `docs/log-produksi.json`)

1. `telegram-bot` v45 dari `850824c`, 15 berkas, `verify_jwt=false`. Probe GET 405, OPTIONS 204, POST tanpa secret 403, secret salah 403.
2. Run manual 15.01 UTC: `cron_job_runs` `ok`, created 9, sembilan baris `fx_rates_daily` untuk 30 Desember.
3. Jadwal `mk-fx-rates` (jobid 38) aktif, `0 0 * * *` = 07.00 WIB.
4. Watchdog dinilai ulang read-only 30 Desember 16.31 UTC dengan logika `cron_watchdog_claim_alerts` tanpa klaim: `fx_rates` sehat (run ok 15.01 UTC; baru basi bila tidak ada run ok sampai 31 Desember 17.01 UTC). Isi `mk-fx-rates` dicek: URL `telegram-bot`, body `{"job":"fx_rates"}`, secret dari Vault. Sisa: pastikan run terjadwal 31 Desember 07.00 WIB tercatat `ok` di `cron_job_runs`.

**C. Watchdog selesai 31 Desember 2026**

Ledger `20261231083622`, Step 85. Hanya mk-account-cleanup terdeteksi dijeda. Jadwal tidak diubah.

Peringatan (review audit 096): `supabase/schedule.sql` men-unschedule lalu menjadwalkan ulang `mk-account-cleanup` tanpa `active := false`. Menjalankan ulang seluruh berkas itu mengaktifkan lagi jadwal cleanup (selama `DORMANCY_ENABLED` mati, run-nya hanya pratinjau), dan sesudah kandidat ini terpasang tidak ada alarm basi yang mengingatkan. Jalankan hanya blok jadwal yang dibutuhkan, lalu cek `select jobname, active from cron.job`.

**D. Gelombang 7 selesai 31 Desember 2026**

Syarat umum: commit `main` yang CI-nya hijau dan berisi v3.43.0. Setiap butir butuh izin terpisah dan entri `docs/log-produksi.json` berisi `permintaan` serta kutipan izin.

1. **(a) Dua migrasi kandidat. Selesai 31 Des 08.25–08.26 UTC**, ledger `20261231082549` dan `20261231082620`; berkas sudah dipindah ke `supabase/migrations/` dan manifest `applied`.
   - Verifikasi ulang menunjukkan lima indeks FK, policy owner dengan subquery auth.uid(), syarat d<14 dan prior<14 serta EXECUTE terbatas pada postgres dan service_role.
2. **(b) Selesai.** `account-cleanup` v16 dari `a187d12` aktif sejak 31 Des 08.28 UTC. Tiga berkas identik, verify_jwt=false. Probe Claude GET 405, OPTIONS 200, POST tanpa secret 403. Cron cleanup tetap dijeda. Jangan ulangi (a) atau (b).
3. **(c) Selesai.** Bot v47 dari `a187d12` dipasang 08.35 UTC; deploy ulang kode identik oleh sesi Claude pukul 08.45 UTC menjadi v48 (15/15 berkas sama dengan `a187d12`, tanpa perubahan perilaku). Kelima belas berkas terverifikasi. Mode privat hanya bisa dimatikan lewat Pengaturan aplikasi. GET 405 dan POST tanpa secret 403. OPTIONS 204.

**E. Gelombang 8a (v3.44.0), 1 Januari 2027**

1. **(a) Selesai.** Step 88–91 dari `e815814` dipasang sesuai urutan CI. Berkas dipindah tanpa perubahan isi. Ledger di bawah, manifest, runner dan `docs/SETUP.md` sudah diperbarui. Trigger antrean dan penyamaran aktif, rantai log valid, penanda unpaired diterima. RLS dua tabel error aktif tanpa policy atau akses klien. Tidak ada temuan advisor keamanan baru.
2. **(b) Selesai.** Enam Edge dari commit yang sama aktif, bot terakhir. 35/35 berkas cocok. OPTIONS 200/204 dan POST tanpa kredensial 401/403. Versi dan konfigurasi di bawah, izin dan hasil tiap probe di `docs/log-produksi.json`. Cron cleanup tetap dijeda. Tidak ada perubahan DORMANCY_ENABLED.
3. **(c) Selesai.** PR #131 di-merge setelah seluruh CI hijau. [Pages](https://github.com/LiandiMiko/mykeuangan/actions/runs/53115319812) menyajikan `app-version` 3.44.0. Salinan berkas publik `delete-account.html` diuji di Chromium 360 px tanpa sesi atau kiriman formulir. Tombol Google tampil, kontrol hapus siap dan meta CSP membatasi `connect-src` ke origin sendiri serta host proyek Supabase via HTTPS/WSS. [Android](https://github.com/LiandiMiko/mykeuangan/actions/runs/53115319773) menerbitkan APK. Unduhan lolos uji arsip, `assets/public/version.json` berisi 3.44.0 dan SHA-256 sesuai GitHub (`2d6774427fd0bff4fad636147e1c9ac2d171def1298f5755d2b4d44fcb9d1e58`).
4. **(d) Pemilik:** buat Environment `production` di GitHub dengan secret `SUPABASE_ACCESS_TOKEN` dan `SUPABASE_PROJECT_REF` untuk workflow `edge-deploy.yml`; opsional isi empat secret `BACKUP_S3_*` untuk arsip backup R2 (lihat `docs/BACKUP-DB.md`).
5. **(e) QA HP fisik:** buat PIN 6 digit, buka dengan PIN lama 4 digit lalu ganti, pastikan migrasi Keystore transparan; cek `adb` bahwa cadangan cloud dan D2D menolak data aplikasi; Keluar dari semua perangkat dengan dua perangkat.
6. **(f) Tindak lanjut sesudah migrasi `g8_edge_errors`:** integrasi log dan alarm selesai di langkah F; berkas struk yatim lama (sebelum trigger antrean) perlu satu kali pemindaian storage; antrean `receipt_purge_queue` hanya diproses saat `account-cleanup` berjalan, jadi selama cron dijeda antrean terkumpul; retensi `admin_audit_logs` (append-only) butuh keputusan pemilik.

**F. Gelombang 8b, rilis v3.45.0**

- [PR #140](https://github.com/LiandiMiko/mykeuangan/pull/140) mencakup pemantauan server, tema dan bahasa aktif, serta isolasi respons pengingat saat berganti akun. Setelah `61b5478`, implementasi tema dan label tombol kartu diperbaiki. Suite lokal UTC dan WIB masing-masing 2097/2097. CI Node `5370257` lulus. Tes browser diubah untuk mencakup identitas sintetis dan logout. CI akhir `60f0661` lulus.

- Delapan Edge aktif dari `ef995b8`. CI UTC dan WIB masing-masing 2097/2097, Playwright 44/44. Seluruh 47 berkas terpasang cocok. POST tanpa kredensial ditolak. Bukti per fungsi di `docs/log-produksi.json`. Cron cleanup tetap dijeda, watchdog aktif, DORMANCY_ENABLED tidak diubah. Tidak ada migrasi, pesan uji atau error buatan.
- Lima workflow rilis lulus. Pages dan APK terverifikasi pada build `27fe07def0d0`. QA Android fisik dan WebView Telegram belum dilakukan.
- Paket D disebut sebagai fitur besar di audit 099. Daftar fitur belum ditemukan. Fokus 8b pada stabilitas dan pemantauan. Status antrean kosong tidak membuktikan ketiadaan foto yatim lama. Pemindaian dan penghapusan berkas terpisah dari rilis ini.

## Kondisi produksi

Pemeriksaan 2 Januari 2027 mencakup delapan Edge, rantai audit, cron cleanup dan watchdog.

Ringkasan 30 Desember, dibaca langsung dari produksi sesudah aktivasi kurs (sekitar 15.05 UTC) dan pemasangan D1-sisa (16.06–16.09 UTC):

- Migrasi `dormancy_grace`, `fx_rates_daily` dan `setting_write_token` terpasang.
- `telegram-bot` v46 berjalan dari `8a9a3d0`. `account-cleanup` v15 dari `98fffff` (sebelumnya v14 dari `0810c6c`).
- Migrasi D1-sisa `dormancy_rebase_schedule` terpasang (ledger `20261230160615`), lalu `account-cleanup` v15 dari `98fffff`. Cron cleanup tetap dijeda.
- **Fitur kurs aktif.** Run manual pertama `ok` dengan sembilan kurs, jadwal `mk-fx-rates` aktif. Alarm `fx_rates` basi terakhir terkirim 30 Desember 11.30 UTC, sebelum run pertama.

**Migrasi terakhir di buku besar:**

| Ledger | Migrasi |
|---|---|
| `20270101083654` | `g8_edge_errors` |
| `20270101083625` | `g8_telegram_unpaired` |
| `20270101083614` | `g8_admin_log_email_mask` |
| `20270101083548` | `g8_receipt_integrity` |
| `20261231083622` | `watchdog_skip_paused_cron` |
| `20261231082620` | `dormancy_reminder_catchup` |
| `20261231082549` | `g7_db_advisor` |
| `20261230163805` | `debt_archive` |
| `20261230160615` | `dormancy_rebase_schedule` |
| `20261230110928` | `setting_write_token` |
| `20261230110910` | `fx_rates_daily` |
| `20261230041041` | `dormancy_grace` |
| `20261229032722` | `telegram_pending_kinds` |
| `20261228100212` | `dormancy` |
| `20261227164740` | `cron_log_retention` |

**Cron:**

| Job | Jadwal | Status |
|---|---|---|
| `mk-account-cleanup` | `0 19 * * *` | **Dijeda.** Penghapusan akun karena tidak aktif belum disetujui pemilik untuk diaktifkan. |
| `mk-cron-watchdog` | — | Aktif |
| `mk-cron-log-retention` | — | Aktif |
| `mk-recurring` | — | Aktif |
| `mk-reminders` | — | Aktif |
| `mk-snapshot` | — | Aktif |
| `mk-webauthn-purge` | — | Aktif |
| `mk-fx-rates` | `0 0 * * *` (07.00 WIB) | Aktif sejak 30 Desember (jobid 38). |

**Edge Function:**

| Fungsi | Versi | `verify_jwt` |
|---|---|---|
| `telegram-bot` | v50 | false |
| `account-cleanup` | v18 | false |
| `admin-user-ops` | v22 | true |
| `delete-account` | v21 | true |
| `webauthn` | v12 | true |
| `admin-password` | v18 | true |
| `admin-reauth` | v6 | true |
| `telegram-setup` | v16 | true |

**Error `rate_limited` di `refresh_prices`:** ini muncul karena pembatas laju aplikasi saat pengguna menekan "segarkan harga" berulang. Ini bukan kegagalan sumber harga.

## Pekerjaan yang sedang berjalan

### Gelombang 4 (v3.40.0 sudah terbit)

**Isi:**
- **Kartu kredit dan PayLater:**
  - belanja pakai PayLater dicatat sebagai pengeluaran dan tagihan, tanpa mengurangi kas;
  - utang PayLater ditampilkan di satu tempat;
  - minimal bayar dan simulasi cicilan.
- Pelacak arisan.
- Log mutasi dan investasi di Riwayat, plus baris "Ditabung & diinvestasikan".
- Deteksi pola tagihan → jadwal → pengingat H-3.
- Kurs valas harian sebagai usulan. Ini butuh migrasi `fx_rates_daily` dan job `fx_rates` di `telegram-bot`.
- Ekspor data lengkap (UU PDP).

**Status:** integrasi `8934954` dan `2ed62e8` di atas `c52cab4`. Restore arisan hanya menambah grup baru. Replay memeriksa versi dan menyimpan delta putaran. Implementasi klien telah terbit. Pengisian kurs otomatis aktif sejak 30 Desember.

**Produksi pada 30 Desember** — Kedua migrasi dari `c52cdd2` terpasang dan telah diverifikasi. `telegram-bot` v45 aktif (kini v50 dari Gelombang 8b), run manual `ok` dengan sembilan kurs, dan `mk-fx-rates` aktif (Langkah produksi B). Kurs tersimpan pengguna baru berubah saat pengguna menekan "Pakai". Jangan ubah cron cleanup.

## Menunggu pemilik

- **Backup DB harian:** isi `SUPABASE_DB_URL` dan `BACKUP_ENCRYPTION_PUBLIC_KEY` di Environment `backup` (lihat `docs/BACKUP-DB.md`). Sampai diisi, workflow hanya menulis notice dan tidak membuat backup.
- **Pengaktifan penghapusan akun tidak aktif:** `mk-account-cleanup` dan `DORMANCY_ENABLED`. Ini menunggu persetujuan khusus sesudah uji perangkat (lihat audit 085). Prasyarat teknis dari Langkah produksi A sudah terpenuhi 30 Desember; keputusan aktivasi tetap milik pemilik.
- **Drop `purge_fx_rates_daily` dan arsip branch usang:** masing-masing butuh izin tersendiri (lihat "Ringkas: yang menunggu"). Migrasi D1-sisa, deploy `account-cleanup` dan aktivasi kurs sudah selesai 30 Desember.
- **Firebase untuk push FCM, dan keputusan pindah region ke Singapura:** keduanya belum dikerjakan.

## Audit ulang v3.30.0–v3.39.0 (29 Desember 2026)

Status di bagian ini mencerminkan temuan awal 29 Desember. Lihat verifikasi v3.39.1 di atas untuk hasil tindak lanjut D1, I1 dan T1.

Ini audit independen atas `732534e..674bb27`, yaitu rilis yang ditulis ChatGPT/Codex. Audit dilakukan hanya dengan membaca. Tidak ada temuan critical atau high.

| Temuan | Severity | Status |
|---|---|---|
| D1: bila `DORMANCY_ENABLED=true`, akun yang sudah lama tidak aktif menerima pengingat, lalu suspend H+1, peringatan H+2, dan hapus H+3. Ini bertentangan dengan jadwal 7/14/20/30 di `web/privacy.html` dan `web/terms.html`. Penyebabnya: cabang suspend `20261228160000_dormancy.sql:248` dan `account-cleanup/logic.ts:104` tidak mensyaratkan jarak dari pengingat terakhir. | medium | Jarak 6 hari terpasang lewat `dormancy_grace`. Sisanya (jadwal sesudah suspend) ada di migrasi `20261230140000` audit 094, **belum terpasang**. Jangan aktifkan `DORMANCY_ENABLED` atau `mk-account-cleanup` sebelum migrasi itu terpasang, `account-cleanup` di-deploy ulang, dan backlog dipreview. |
| T1: alur konfirmasi Telegram lama (`index.ts:49-57`, `ai.ts:284/327`) tidak atomik dan `callback_data` statis. Akibatnya ketuk ganda bisa mencatat dua kali, dan Simpan pada pratinjau lama bisa menyimpan draf terbaru. Masalah ini sudah ada sebelum v3.30. | low | **Tertutup** di `5126ef8` (v3.39.1, `claimPreview` dengan nonce per pratinjau, konsumsi atomik). Regresi ketuk ganda, pratinjau lama dan callback statis ditambah di `78bd6d3` (`tests/g7-telegram-konfirmasi-atomik.test.js`, Gelombang 7). |
| I1: `logic.ts:115` membaca `user.pending`, padahal field itu tidak pernah diisi. Keputusan tetap diambil di SQL. | info | Revalidasi mengisi `pending` sejak v3.39.1. Pengisian sekali per run sebelum klasifikasi menyusul di audit 094 (perlu deploy `account-cleanup`). |
| I2: revisi lokal terenkripsi di IndexedDB tidak dihapus saat logout atau hapus akun. Isinya ciphertext AES-GCM dengan PBKDF2 600k. | info | Hapus akun membersihkan sejak v3.39.1. Logout membersihkan salinan pemilik sesi di Gelombang 7 (K8, terbit v3.43.0). |

**Klaim di catatan audit 085–089 yang tidak tepat:**
- "Tidak ada publikasi APK" (085) tidak tepat. Workflow Android menerbitkan APK otomatis setiap kali versi naik, dan v3.30.0, v3.34.0, serta v3.39.0 terbit, sementara uji perangkat fisik masih tertulis "diperlukan".
- "Transisi dimulai dengan pengingat" (085) berlebihan, karena jaraknya hanya 3 hari (lihat D1).
- "Klik ganda diuji" (088) hanya berlaku untuk wizard, tidak untuk `confirm_save` lama.
- Catatan 086–088 tidak punya bagian review keamanan independen. Sejak dokumen ini dibuat, bagian itu wajib ada (lihat `docs/BUDAYA-AUDIT.md` dan `tests/guardrail-agen.test.js`).

**Audit proses dan kualitas:** kode dan tes sehat. Suite 1728/1728 dan kelima merge hijau di CI. Tidak ada tes yang di-skip, dan gerbang `deno check` justru diperketat. Yang turun adalah disiplin rilis:

| ID | Temuan | Status |
|---|---|---|
| P1/P2 | Catatan 085–089 tanpa tabel review keamanan independen dan tanpa tabel suite penuh UTC/WIB | Dikunci untuk versi > 3.39.0 lewat `tests/guardrail-agen.test.js` |
| P3 | Migrasi dormancy terpasang sebelum suite penuh hijau; izin pemilik tidak berjejak | `docs/log-produksi.json` + guardrail; aturan "hijau dulu" di AGENTS.md |
| P4 | APK v3.39.0 (widget Java, biometrik, notifikasi) terbit otomatis tanpa QA perangkat | Publikasi otomatis dipertahankan. Catat status QA perangkat. |
| R1/R2 | Kartu "Yang Baru" v3.39.0 rusak: mode EN kosong, isi disalin dari v3.34.0, notes `version.json` salah | Diperbaiki PR #109 (ChatGPT, audit 090). Dicek dengan `tests/guardrail-kartu-rilis.test.js` dan digabung ke PR guardrail |
| P5 | Fitur bot v3.34.0 diumumkan sebelum deploy. Deploy `telegram-bot` v43 (29 Des 13:54 UTC) tidak tercatat | Dicatat di log produksi; aturan kartu hanya untuk fitur yang sudah aktif |
| T1/T2 | `tests/account-cleanup.test.js` menyusut dari 22 ke 12 tes; saklar `DORMANCY_ENABLED` tidak diuji | Saklar dikunci `tests/guardrail-dormancy.test.js`; kasus yang hilang dikembalikan bersama perbaikan D1 |
| K1 | Tombol `#mkMini` putih di atas warna brand. Di tema Ramp kontrasnya 1,23:1, gagal AA | Diperbaiki Gelombang 7 (token kontras per tema), terbit v3.43.0 |
| K2 | Pesan penangguhan dan penghapusan hanya berbahasa Indonesia, termasuk yang dikirim ke Telegram | Dialog web diperbaiki Gelombang 7 (v3.43.0). Peringatan Telegram memakai `settings.lang` sejak `account-cleanup` v16 (31 Desember) |
| K3 | Pengingat tagihan Telegram berhenti di hari ke-6 tanpa aktivitas (`reminders.ts:52-54`), padahal kebijakan sekarang 30 hari | Pemilik mempertahankan batas hari ke-6. |
| K4–K8 | First-load +6 KB; lima helper ID/EN di luar `i18n.html`; `onclick =` di luar `data-action`; kode mati di `account-cleanup`; IndexedDB revisi tidak dibersihkan | Gelombang 7: K4 komentar `index.html` dibuang (gzip first-load −33.241 B, lazy-load `ui-feat-receipt`/`ui-pixel-bgm` masih tindak lanjut), K5 diperbaiki, K6 dialog penangguhan dan keputusan admin pindah ke `data-action` dengan ratchet `.onclick =` per berkas, K7 menunggu deploy `account-cleanup`, K8 dibersihkan saat logout |

**Area yang diperiksa dan bersih:**
- Otorisasi RPC dormancy: service_role atau `auth.uid()`/`is_admin()`, dengan `search_path=''`.
- Bukti re-auth admin: sekali pakai dan terikat ke aksi dan target.
- Webhook Telegram: secret, batas 64 KB, hanya chat privat, dedup, isolasi `user_id`, wizard atomik.
- Mini App: allowlist `mkView`.
- WebAuthn tidak melemah.
- Kripto revisi lokal.
- Intent widget Android: eksplisit dengan `FLAG_IMMUTABLE`.
- CI: `deno check` justru lebih ketat.

## Risiko dan tindak lanjut yang diketahui

- **Belum diuji di perangkat Android fisik:**
  - share Kilas Balik dan tanggal Ramadan (v3.29);
  - widget 4×2, pengingat perangkat, dan biometrik (v3.39);
  - WebView Telegram / Mini App (v3.34).
- **Saran advisor Supabase** (audit 088/089):
  - aktifkan perlindungan password bocor;
  - 28 fungsi `SECURITY DEFINER` untuk `authenticated` ditinjau di Gelombang 7 (`a7ca3b8`): tidak ada yang bolong; `count_activation_step` tetap `anon` dengan alasan tercatat;
  - lima FK tanpa indeks dan policy initplan `workspace_invites`: Step 86 terpasang 31 Desember; advisor performa tidak lagi melaporkannya.
- **Tindak lanjut sesudah Gelombang 7 (audit 098):**
  - S2 untuk Edge lain: **selesai 31 Desember** (PR #129). `admin-password` v16, `admin-user-ops` v20, `delete-account` v19 dan `telegram-setup` v14 dari `1c2240c` memakai `telegramFetch`; `account-cleanup` sudah hanya mencatat pesan aman sejak v16;
  - `/undo` di bot belum atomik: **ditutup Gelombang 8a**, perintahnya dihapus (tidak pernah memulihkan transaksi); aktif di `telegram-bot` v49;
  - `e2e/serve.mjs` di Windows: **ditutup Gelombang 8a** (`fileURLToPath` dan cek traversal dengan pemisah path);
  - K4 sisa: `ui-feat-receipt` dan `ui-pixel-bgm` masih dimuat eager, kandidat lazy-load;
  - S4: validasi silang kurs harian: **ditutup Gelombang 8a** (ECB lewat Frankfurter, selisih lebih dari 2% tidak ditulis); aktif di `telegram-bot` v49;
  - S5: komentar kepala migrasi dormancy; **jangan diubah** karena gerbang drift membandingkan isi berkas migrasi terpasang. Koreksi lewat dokumen atau migrasi baru;
  - C3: sanitizer (rincian di laporan audit v3.30.0–v3.42.0);
  - Q-34: kartu rilis v3.40.1.
- **Panjang ke depan:**
  - long task prewarm Dashboard/Budgeting/Rutin sekitar 0,4–0,5 detik di HP lambat; Gelombang 7 memecah agregat prewarm per langkah dalam jatah waktu idle, belum diukur ulang di HP lambat;
  - penampil admin `client_errors` sebaiknya memakai `textContent`.

## Kurasi v3.40.1 dan Gelombang 5 v3.41.0

PR #116 sudah masuk main. Evaluasi bulanan ada di Budgeting → Ringkasan. Audit 093 memuat bukti pengujian.

PR #119, branch `feat/arsip-utang-v341`, mengintegrasikan main `094bdaa`. Bot v46 dan SQL dari `8a9a3d0` sudah terpasang dan terverifikasi, ledger `20261230163805`. Lihat audit 095 dan log produksi. Koreksi data hanya atas tindakan pengguna dari aplikasi. QA Android fisik masih terbuka. Gunakan klien terbaru agar total utang tidak memasukkan arsip.
