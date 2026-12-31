# Audit 099 · Gelombang 8a · v3.44.0

Basis main `78b8af9` (v3.43.0). Branch integrasi `feat/gelombang-8a`: empat branch Gelombang 8 di-merge (`71ed173` UX cepat, `afe1fb7` keamanan perangkat, `77a1b8d` keamanan server, `f085a45` operasional; merge terakhir `6141b61`), ditambah perbaikan integrasi, teks PIN, versi 3.44.0 dan dokumen.

Ditulis 31 Desember 2026 sekitar 11.30 UTC (18.30 WIB, Asia/Jakarta). Sesi integrasi ini tidak menyentuh produksi: tidak ada migrasi, deploy Edge, cron, push atau transaksi yang tercatat otomatis. Empat migrasi kandidat dan enam fungsi Edge menunggu Langkah produksi E di `docs/SERAH-TERIMA.md`.

Sumber temuan: audit peluang Gelombang 8 tanggal 31 Desember (keamanan, operasional, UX). Pemilik memilih paket A (UX cepat), B (keamanan dan privasi) dan C (operasional); paket D (fitur besar) tidak masuk.

## Implementasi

| ID | Perubahan | Commit dan berkas |
|---|---|---|
| A1 | Form Catat dan Catat Kilat: chip "Sisa Rp X dari Rp Y" dari `summarizePeriod`, ikut Sembunyikan nominal; toast pada 80% dan di atas 100% sesudah simpan (ambang sama dengan bot). | `71ed173`, `web/ui-form.js`, `web/ui-pro-quick.js` |
| A2 | Histori kosong menawarkan "Cari di semua periode" ke Laporan dengan kata kunci, dompet, dan rentang transaksi tertua sampai terbaru. | `71ed173`, `web/ui-feat-analytics.js` |
| A3 | Chip kurs basi di daftar dompet Dashboard (tanggal kurs tersimpan dan selisih %), tombol Pakai lewat `useFxSuggestion`; modul kurs hanya dimuat bila ada dompet valas. | `71ed173`, `web/ui-wallets.js`, `web/ui-kurs-usulan.js` |
| A4 | Palet Ctrl+K lewat kamus ID/EN, entri baru (Zakat, Arisan, PayLater/Kredit, SPT, Amplop, Kilas Balik, Transfer, Cadangan, Pola tagihan) dengan sinonim. | `71ed173`, `web/ui-pro-palette.js` |
| A5 | Onboarding: langkah gajian selesai saat dialog disimpan; kartu "Langkah berikutnya" dengan status dari data. | `71ed173`, `web/ui-feat-onboarding.js`, `src/dashboard.html` |
| A6 | Kalkulator lunas utang memakai data nyata: arsip disaring, tagihan kredit/PayLater ikut, bunga dan cicilan minimal per utang disimpan per akun, bulan lunas berlabel estimasi. | `71ed173`, `web/ui-pro-insights.js` |
| B1 | PIN baru wajib 6 digit; PIN lama 4–5 digit tetap membuka lalu diminta ganti (bisa ditunda). Android: PIN dicampur HMAC-SHA256 dari kunci Keystore yang tidak bisa diekspor sebelum PBKDF2 (hash, KEK DEK, KEK sesi), migrasi transparan saat unlock. | `1edba6b`, `web/ui-feat-account.js`, `web/native-bridge.js`, `scripts/patch-android-project.mjs` |
| B2 | `data_extraction_rules.xml` menolak cloud-backup dan device-transfer; `fullBackupContent="false"`. | `1edba6b`, `scripts/patch-android-project.mjs` |
| B3 | "Keluar dari semua perangkat" (signOut scope global, wajib online, konfirmasi) dan daftar periksa HP hilang; logout biasa eksplisit scope local. | `1edba6b`, `e869c66` |
| B4 | Kandidat `candidate-g8-receipt-integrity`: kuota struk dari `storage.objects`, trigger AFTER DELETE mengantre path ke `receipt_purge_queue`, guard insert SECURITY DEFINER. `_shared/receipt-storage.ts`: hapus akun mendaftar berkas per prefix uid termasuk yatim. `account-cleanup` memproses antrean. | `4770235`, `d8500bf` |
| B5 | Kandidat `candidate-g8-admin-log-email-mask`: email tersamar dan SHA-256 di baris baru log admin, sebelum hash chain. | `4770235` |
| B6 | Kandidat `candidate-g8-telegram-unpaired` dan bot: chat belum terpasang dibalas paling banyak sekali per jam. | `4770235`, `d8500bf` |
| B7 | `_shared/telegram-fetch.ts` menggantikan lima salinan fetch Telegram. | `d8500bf` |
| B8 | CSP `connect-src` host Supabase persis (https dan wss) dari `web/config.js` lewat `build.mjs`; URL non-https menggagalkan build. | `77a1b8d`, `build.mjs` |
| B9 | `delete-account.html` tanpa skrip inline (`web/delete-account.js`), CSP setara aplikasi, sesi `sessionStorage` terpisah. Bug produksi ikut diperbaiki: halaman membaca `SUPABASE_ANON_KEY` padahal config produksi hanya punya `SUPABASE_PUBLISHABLE_KEY`, dan `app/config.js` tidak dimuat, sehingga halaman menampilkan "Konfigurasi Supabase belum dimuat" dengan tombol mati. | `77a1b8d` |
| B10 | `web/anti-frame.js` dimuat sinkron di head aplikasi dan halaman hapus akun, ikut precache. | `77a1b8d` |
| C1 | `edge-deploy.yml` (workflow_dispatch, Environment `production`, CLI terpin, `--no-verify-jwt` dicocokkan dengan `config.toml`); backup R2 opsional; Dependabot; npm audit non-blocking; suite UTC/WIB sebagai matrix paralel; regresi database juga saat push ke main. | `f085a45` |
| C2 | Kandidat `candidate-g8-edge-errors` (tabel, alarm per jam, retensi tabel percobaan) dan `_shared/edge-error-log.ts` (belum dipakai). | `f085a45` |
| C3 | Bot: `/undo` mati dihapus, `/batch` klaim atomik, job `fx_rates` dicek silang ECB/Frankfurter (beda lebih dari 2% = run error tanpa tulis). | `f085a45` |
| C4 | Tes Windows: `migration-drift-gate` memakai `pathToFileURL`, `e2e/serve.mjs` memakai `fileURLToPath`. | `f085a45` |
| I1 | Integrasi: harness vm `g8-operasional` hanya meng-inline `supabase-key-from-env`, padahal sesudah merge `core.ts`, `ai.ts` dan `navigation.ts` mengimpor `telegram-fetch.ts`. Pola impor `_shared` diumumkan seperti `v340-kurs-otomatis`. Asersi tidak diubah. | `7023e10`, `tests/g8-operasional.test.js` |
| I2 | Sisa teks "4–6 digit": `pin.must_be_4_6`, `pin.app_label`, `pin.digits_placeholder` (ID/EN) dan dialog biometrik di `web/ui-feat-native-ux.js` menjadi 6 digit. `privacy.html` ID/EN menyebut ikatan Keystore di Android dan PIN saja di browser. | `789e2fc` |
| Versi | 3.44.0 di paket, meta, lencana, README, `docs/SETUP.md`, "Versi saat ini" dan enam tes versi. Kartu v3.44.0 ID/EN 14 poin, kartu v3.43.0 dilipat, "Menampilkan 117 rilis". | `cdc5747` |
| Dokumen | Step 88–91 "Belum terpasang" di `docs/SETUP.md`; Langkah produksi E di `docs/SERAH-TERIMA.md`. | `132616f` |

## Review keamanan

Reviewer: akatsuki (keamanan) dan kage (arsitektur/kebenaran), subagen terpisah dari penulis dan integrator, 31 Desember 2026 (UTC; Asia/Jakarta 1 Januari 2027)

Tabel di bawah memuat temuan audit peluang Gelombang 8 dan status perbaikannya di branch ini. Baris R1 sampai K6 adalah temuan review independen atas `origin/main..HEAD`.

### Severity

| Temuan | Severity | Status |
|---|---|---|
| Struk yatim: DELETE baris `transaction_attachments` lewat PostgREST meninggalkan berkas di bucket yang tidak terhitung kuota, jadi kuota 1.000 berkas / 300 MiB bisa dilewati; hapus transaksi dan hapus akun meninggalkan yatim yang sama | medium (pelanggaran batas kuota, berkas pengguna tertinggal sesudah hapus akun) | Diperbaiki B4. Aktif sesudah Langkah E(a) dan E(b). Antrean hanya diproses saat `account-cleanup` berjalan; berkas yatim lama perlu satu kali pemindaian (tindak lanjut E(f)). |
| PIN offline: salinan data aplikasi dari HP (root, cadangan, D2D) dapat ditebak offline; PIN 4 digit hanya 10.000 kemungkinan | medium | Diperbaiki B1 dan B2 untuk APK. Di browser kekuatannya tetap sebatas PIN 6 digit; diterima dan ditulis jujur di Pengaturan dan `privacy.html`. |
| D2D dan cadangan cloud Android membawa IndexedDB, antrean offline dan amplop sesi ke perangkat lain | low | Diperbaiki B2. Perlu cek `adb` di HP fisik (E(e)). |
| CSP `connect-src` mengizinkan `*.supabase.co`, jadi skrip yang tersisip dapat mengirim data ke proyek Supabase lain | low | Diperbaiki B8. |
| Halaman `delete-account.html` memakai skrip inline dan berbagi sesi dengan aplikasi yang terikat PIN | low | Diperbaiki B9, termasuk bug produksi kunci publishable. |
| Email utuh pelaku dan target di `admin_audit_logs` dan `admin_notifications` tanpa batas waktu | low (minimisasi data UU PDP) | Diperbaiki B5 untuk baris baru. Baris lama tetap (append-only); retensi menunggu keputusan pemilik. |
| Bot membalas setiap pesan dari chat yang belum terpasang | info (spam dan kuota) | Diperbaiki B6. Aktif sesudah migrasi `g8_telegram_unpaired` lalu deploy `telegram-bot`. |
| Halaman dapat dibuka di dalam iframe situs lain (clickjacking) | info | Diperbaiki B10. GitHub Pages tidak mendukung header `frame-ancestors` dan meta CSP mengabaikannya, jadi perlindungannya berupa skrip. |
| Integrasi I1: enam tes bot dan fx gagal sesudah merge karena harness tidak meng-inline `telegram-fetch.ts` | info (tes, bukan kode produksi) | Diperbaiki `7023e10`; enam tes merah di kedua zona sebelum perbaikan, hijau sesudahnya. |
| R1 (akatsuki): trigger antrean purge mengantre setiap baris lampiran yang dihapus, termasuk yang berkasnya tidak pernah diunggah; insert+hapus berulang lewat PostgREST membengkakkan `receipt_purge_queue` tanpa batas, purge 500/hari tertinggal dan berkas yatim pengguna lain tidak pernah terhapus | medium | Diperbaiki `9e99350`: hanya path yang ada di `storage.objects` yang diantre. Regresi `g8-receipt-purge-flood-regression.sql` merah (50 baris) lalu hijau; runner dua mode exit 0. |
| R2 (akatsuki): galat probe Keystore sesaat dibaca sebagai kunci hilang, PIN aktif dihapus dan pengguna dipaksa verifikasi password | low | Diperbaiki `1ace641`; `tests/g8-pin-keystore-probe.test.js` merah lalu hijau. |
| R3 (akatsuki): `purgeQueuedReceipts` tidak mengecek ulang prefix `user_id/` | low (pertahanan berlapis; CHECK constraint sudah mengunci) | Terbuka, tindak lanjut. |
| R4 (akatsuki): `mask_emails_in_text` melewatkan local part non-ASCII dan domain tanpa titik | low | Terbuka, tindak lanjut. |
| R5 (akatsuki): `npx supabase@3.8.0` tanpa hash integritas; keberadaan flag `--remote` belum dicek | info | Terbuka; workflow gagal tertutup bila flag salah. |
| K1 (kage): chip/toast sisa budget memakai budget dasar tanpa rollover, berbeda dari halaman Budgeting (contoh 90% vs 64%) | medium | Diperbaiki `20a94ee`; tes baru merah lalu hijau. |
| K2 (kage): galat Keystore sesaat saat membuka DEK menahan aplikasi di "Pemulihan PIN diperlukan" | low | Diperbaiki `acd8568`; tes baru merah lalu hijau. |
| K3 (kage): kartu "Yang Baru" menyebut pengaturan kalkulator utang tersimpan untuk akun, padahal di perangkat | low | Diperbaiki `109fc8d` ID/EN. |
| K4 (kage): Langkah E(b) tidak punya jalur deploy sebelum merge karena `edge-deploy.yml` hanya dari `main` | low (dokumen) | Diperbaiki `109fc8d`: E(b) lewat MCP `deploy_edge_function` atau CLI. |
| K5 (kage): fallback `^\d{4,6}# Audit 099 · Gelombang 8a · v3.44.0

Basis main `78b8af9` (v3.43.0). Branch integrasi `feat/gelombang-8a`: empat branch Gelombang 8 di-merge (`71ed173` UX cepat, `afe1fb7` keamanan perangkat, `77a1b8d` keamanan server, `f085a45` operasional; merge terakhir `6141b61`), ditambah perbaikan integrasi, teks PIN, versi 3.44.0 dan dokumen.

Ditulis 31 Desember 2026 sekitar 11.30 UTC (18.30 WIB, Asia/Jakarta). Sesi integrasi ini tidak menyentuh produksi: tidak ada migrasi, deploy Edge, cron, push atau transaksi yang tercatat otomatis. Empat migrasi kandidat dan enam fungsi Edge menunggu Langkah produksi E di `docs/SERAH-TERIMA.md`.

Sumber temuan: audit peluang Gelombang 8 tanggal 31 Desember (keamanan, operasional, UX). Pemilik memilih paket A (UX cepat), B (keamanan dan privasi) dan C (operasional); paket D (fitur besar) tidak masuk.

## Implementasi

| ID | Perubahan | Commit dan berkas |
|---|---|---|
| A1 | Form Catat dan Catat Kilat: chip "Sisa Rp X dari Rp Y" dari `summarizePeriod`, ikut Sembunyikan nominal; toast pada 80% dan di atas 100% sesudah simpan (ambang sama dengan bot). | `71ed173`, `web/ui-form.js`, `web/ui-pro-quick.js` |
| A2 | Histori kosong menawarkan "Cari di semua periode" ke Laporan dengan kata kunci, dompet, dan rentang transaksi tertua sampai terbaru. | `71ed173`, `web/ui-feat-analytics.js` |
| A3 | Chip kurs basi di daftar dompet Dashboard (tanggal kurs tersimpan dan selisih %), tombol Pakai lewat `useFxSuggestion`; modul kurs hanya dimuat bila ada dompet valas. | `71ed173`, `web/ui-wallets.js`, `web/ui-kurs-usulan.js` |
| A4 | Palet Ctrl+K lewat kamus ID/EN, entri baru (Zakat, Arisan, PayLater/Kredit, SPT, Amplop, Kilas Balik, Transfer, Cadangan, Pola tagihan) dengan sinonim. | `71ed173`, `web/ui-pro-palette.js` |
| A5 | Onboarding: langkah gajian selesai saat dialog disimpan; kartu "Langkah berikutnya" dengan status dari data. | `71ed173`, `web/ui-feat-onboarding.js`, `src/dashboard.html` |
| A6 | Kalkulator lunas utang memakai data nyata: arsip disaring, tagihan kredit/PayLater ikut, bunga dan cicilan minimal per utang disimpan per akun, bulan lunas berlabel estimasi. | `71ed173`, `web/ui-pro-insights.js` |
| B1 | PIN baru wajib 6 digit; PIN lama 4–5 digit tetap membuka lalu diminta ganti (bisa ditunda). Android: PIN dicampur HMAC-SHA256 dari kunci Keystore yang tidak bisa diekspor sebelum PBKDF2 (hash, KEK DEK, KEK sesi), migrasi transparan saat unlock. | `1edba6b`, `web/ui-feat-account.js`, `web/native-bridge.js`, `scripts/patch-android-project.mjs` |
| B2 | `data_extraction_rules.xml` menolak cloud-backup dan device-transfer; `fullBackupContent="false"`. | `1edba6b`, `scripts/patch-android-project.mjs` |
| B3 | "Keluar dari semua perangkat" (signOut scope global, wajib online, konfirmasi) dan daftar periksa HP hilang; logout biasa eksplisit scope local. | `1edba6b`, `e869c66` |
| B4 | Kandidat `candidate-g8-receipt-integrity`: kuota struk dari `storage.objects`, trigger AFTER DELETE mengantre path ke `receipt_purge_queue`, guard insert SECURITY DEFINER. `_shared/receipt-storage.ts`: hapus akun mendaftar berkas per prefix uid termasuk yatim. `account-cleanup` memproses antrean. | `4770235`, `d8500bf` |
| B5 | Kandidat `candidate-g8-admin-log-email-mask`: email tersamar dan SHA-256 di baris baru log admin, sebelum hash chain. | `4770235` |
| B6 | Kandidat `candidate-g8-telegram-unpaired` dan bot: chat belum terpasang dibalas paling banyak sekali per jam. | `4770235`, `d8500bf` |
| B7 | `_shared/telegram-fetch.ts` menggantikan lima salinan fetch Telegram. | `d8500bf` |
| B8 | CSP `connect-src` host Supabase persis (https dan wss) dari `web/config.js` lewat `build.mjs`; URL non-https menggagalkan build. | `77a1b8d`, `build.mjs` |
| B9 | `delete-account.html` tanpa skrip inline (`web/delete-account.js`), CSP setara aplikasi, sesi `sessionStorage` terpisah. Bug produksi ikut diperbaiki: halaman membaca `SUPABASE_ANON_KEY` padahal config produksi hanya punya `SUPABASE_PUBLISHABLE_KEY`, dan `app/config.js` tidak dimuat, sehingga halaman menampilkan "Konfigurasi Supabase belum dimuat" dengan tombol mati. | `77a1b8d` |
| B10 | `web/anti-frame.js` dimuat sinkron di head aplikasi dan halaman hapus akun, ikut precache. | `77a1b8d` |
| C1 | `edge-deploy.yml` (workflow_dispatch, Environment `production`, CLI terpin, `--no-verify-jwt` dicocokkan dengan `config.toml`); backup R2 opsional; Dependabot; npm audit non-blocking; suite UTC/WIB sebagai matrix paralel; regresi database juga saat push ke main. | `f085a45` |
| C2 | Kandidat `candidate-g8-edge-errors` (tabel, alarm per jam, retensi tabel percobaan) dan `_shared/edge-error-log.ts` (belum dipakai). | `f085a45` |
| C3 | Bot: `/undo` mati dihapus, `/batch` klaim atomik, job `fx_rates` dicek silang ECB/Frankfurter (beda lebih dari 2% = run error tanpa tulis). | `f085a45` |
| C4 | Tes Windows: `migration-drift-gate` memakai `pathToFileURL`, `e2e/serve.mjs` memakai `fileURLToPath`. | `f085a45` |
| I1 | Integrasi: harness vm `g8-operasional` hanya meng-inline `supabase-key-from-env`, padahal sesudah merge `core.ts`, `ai.ts` dan `navigation.ts` mengimpor `telegram-fetch.ts`. Pola impor `_shared` diumumkan seperti `v340-kurs-otomatis`. Asersi tidak diubah. | `7023e10`, `tests/g8-operasional.test.js` |
| I2 | Sisa teks "4–6 digit": `pin.must_be_4_6`, `pin.app_label`, `pin.digits_placeholder` (ID/EN) dan dialog biometrik di `web/ui-feat-native-ux.js` menjadi 6 digit. `privacy.html` ID/EN menyebut ikatan Keystore di Android dan PIN saja di browser. | `789e2fc` |
| Versi | 3.44.0 di paket, meta, lencana, README, `docs/SETUP.md`, "Versi saat ini" dan enam tes versi. Kartu v3.44.0 ID/EN 14 poin, kartu v3.43.0 dilipat, "Menampilkan 117 rilis". | `cdc5747` |
| Dokumen | Step 88–91 "Belum terpasang" di `docs/SETUP.md`; Langkah produksi E di `docs/SERAH-TERIMA.md`. | `132616f` |

## Review keamanan

Reviewer: akatsuki (keamanan) dan kage (arsitektur/kebenaran), subagen terpisah dari penulis dan integrator, 31 Desember 2026 (UTC; Asia/Jakarta 1 Januari 2027)

Tabel di bawah memuat temuan audit peluang Gelombang 8 dan status perbaikannya di branch ini. Baris R1 sampai K6 adalah temuan review independen atas `origin/main..HEAD`.

### Severity

| Temuan | Severity | Status |
|---|---|---|
| Struk yatim: DELETE baris `transaction_attachments` lewat PostgREST meninggalkan berkas di bucket yang tidak terhitung kuota, jadi kuota 1.000 berkas / 300 MiB bisa dilewati; hapus transaksi dan hapus akun meninggalkan yatim yang sama | medium (pelanggaran batas kuota, berkas pengguna tertinggal sesudah hapus akun) | Diperbaiki B4. Aktif sesudah Langkah E(a) dan E(b). Antrean hanya diproses saat `account-cleanup` berjalan; berkas yatim lama perlu satu kali pemindaian (tindak lanjut E(f)). |
| PIN offline: salinan data aplikasi dari HP (root, cadangan, D2D) dapat ditebak offline; PIN 4 digit hanya 10.000 kemungkinan | medium | Diperbaiki B1 dan B2 untuk APK. Di browser kekuatannya tetap sebatas PIN 6 digit; diterima dan ditulis jujur di Pengaturan dan `privacy.html`. |
| D2D dan cadangan cloud Android membawa IndexedDB, antrean offline dan amplop sesi ke perangkat lain | low | Diperbaiki B2. Perlu cek `adb` di HP fisik (E(e)). |
| CSP `connect-src` mengizinkan `*.supabase.co`, jadi skrip yang tersisip dapat mengirim data ke proyek Supabase lain | low | Diperbaiki B8. |
| Halaman `delete-account.html` memakai skrip inline dan berbagi sesi dengan aplikasi yang terikat PIN | low | Diperbaiki B9, termasuk bug produksi kunci publishable. |
| Email utuh pelaku dan target di `admin_audit_logs` dan `admin_notifications` tanpa batas waktu | low (minimisasi data UU PDP) | Diperbaiki B5 untuk baris baru. Baris lama tetap (append-only); retensi menunggu keputusan pemilik. |
| Bot membalas setiap pesan dari chat yang belum terpasang | info (spam dan kuota) | Diperbaiki B6. Aktif sesudah migrasi `g8_telegram_unpaired` lalu deploy `telegram-bot`. |
| Halaman dapat dibuka di dalam iframe situs lain (clickjacking) | info | Diperbaiki B10. GitHub Pages tidak mendukung header `frame-ancestors` dan meta CSP mengabaikannya, jadi perlindungannya berupa skrip. |
 di `checkPinPolicy` dan `ui-feat-native-ux.js` | low | Terbuka; fixture PIN lama di tes bergantung padanya. |
| K6 (kage): status PIN campuran (hash polos, DEK terikat Keystore) ditambah kunci hilang berakhir di layar pemulihan tanpa jalur password | low (sangat jarang) | Terbuka, perlu keputusan pemilik. |
| Perf-gate ganti tema Ramp | info | kage mengukur HEAD 136–147 ms vs main 138–185 ms (Docker, CPU 4x); tidak ada regresi yang bisa diatribusikan ke diff. Ramp selalu diukur sesudah Pixel; usulan: titik awal tetap dan 9 sampel. Konfirmasi di runner GitHub. |

Catatan: fallback regex `^\d{4,6}$` di `checkPinPolicy` (`web/ui-feat-account.js`) tetap ada. Fallback hanya dipakai bila `web/password-policy.js` belum termuat; kebijakan normal menolak PIN baru selain 6 digit. Pengetatan fallback mengubah tes lama `pin-encryption-gating` 7b dan tidak dikerjakan di integrasi ini.

## Verifikasi

Semua angka di bawah dari salinan LF baru isi commit (`git archive`, tanpa `.git`) di Linux (Docker).

| Pemeriksaan | Status | Bukti |
|---|---|---|
| Suite penuh UTC | UTC 2.086/2.086 lulus | Sesudah perbaikan review (kage, termasuk commit akatsuki): Docker `node:22-slim`, `npm ci`. Sebelum review: 2.081/2.081. |
| Suite penuh UTC (integrasi) | UTC 2.081/2.081 lulus | Docker `node:22-slim`, `npm ci`, `fetch-vendors`, `build:css`, `build`, `check:syntax`, `TZ=UTC node --test`. Skipped 0. |
| Suite penuh Asia/Jakarta | Asia/Jakarta 2.086/2.086 lulus | Sesudah perbaikan review, sama seperti baris UTC. |
| Suite penuh Asia/Jakarta (integrasi) | Asia/Jakarta 2.081/2.081 lulus | Sama, `TZ=Asia/Jakarta`. Skipped 0. |
| Regresi SQL `fresh-feature` | Lulus | Docker `postgres:17` sekali pakai, `UPGRADE_MODE=fresh-feature bash tests/sql/ci-run-release-migrations.sh`: 139 berkas, exit 0. Keempat kandidat G8 dan regresinya ikut. |
| Regresi SQL `upgrade-v32052` | Lulus | Sama, 141 berkas, exit 0. |
| `deno lint` dan `deno check --frozen` | Lulus | Docker `denoland/deno:2.9.10`: lint 26 berkas exit 0, check 8 entrypoint exit 0. |
| `node scripts/check-edge-functions.mjs` | Lulus | 8 fungsi konsisten di direktori, `config.toml` dan `docs/EDGE-FUNCTIONS.md`. |
| Playwright | 40 lulus, 1 flaky, 1 gagal dari 42 | Docker `mcr.microsoft.com/playwright:v1.65.2-noble` di Windows, `CI=1` (retry 2), build salinan isi `439effd`. Flaky: `monthly-review` revisi lokal (lulus di retry). Gagal: `perf-gate` pindah tema, hanya tema Ramp (median 444/453/475 ms, ambang 153–192 ms); empat tema lain 79–148 ms. Main `78b8af9` di mesin yang sama juga gagal di gerbang ini (Ramp median 341 ms, ambang 172 ms), jadi kegagalan bukan akibat merge. Selisih sekitar 100 ms terhadap main perlu dicek di runner GitHub sebelum merge. |
| Tampilan | Belum diverifikasi | Kartu dan dialog PIN tidak dicek di browser 390/1280 px oleh sesi integrasi ini. |
| Perangkat | Belum diverifikasi | QA Android fisik (PIN, Keystore, D2D, keluar semua perangkat) belum dilakukan. |
| Produksi | Belum dipasang | Langkah produksi E menunggu izin pemilik. |

**Catatan integrasi.** Run penuh pertama pada merge `6141b61` (sebelum perbaikan): UTC 2.075/2.081 dan Asia/Jakarta 2.075/2.081, enam tes `g8-operasional` yang sama gagal di kedua zona (`Cannot use import statement outside a module`, I1). Sesudah `7023e10`, `g8-operasional` 19/19. Sebelum catatan ini ditulis, dua guardrail (serah terima dan catatan audit v3.44.0) gagal sesuai harapan.

## Pemulihan

- **Web dan APK (paket A, B1–B3, B8–B10, kartu):** revert commit terkait lewat PR versi patch berikutnya, CI hijau, lalu cek `app-version` di Pages dan aset APK. Artefak PIN yang sudah bermigrasi ke Keystore (`pepper: ks-hmac-v1`, hash `ks1`) tidak terbaca kode lama; sebelum revert B1, sediakan jalur keluar (verifikasi password lalu PIN baru) atau biarkan B1 tetap terpasang.
- **Produksi (Langkah E):** urutannya migrasi, Edge, lalu merge. Bila migrasi kandidat bermasalah, pasang ulang definisi lama lewat migrasi baru: `purge_cron_logs` dan fungsi kuota dari migrasi terpasang sebelumnya; trigger antrean dan penyamaran dapat di-drop tanpa mengubah data lama; kind `unpaired` dapat dibiarkan. Bila Edge baru bermasalah, deploy ulang versi sebelumnya (`telegram-bot` v48 dari `a187d12`, `account-cleanup` v16 dari `a187d12`, empat Edge lain dari `1c2240c`). Cron `mk-account-cleanup` dan `DORMANCY_ENABLED` tetap mati di semua langkah.
