# Serah terima antar-agen

Dokumen ini adalah titik awal setiap sesi agen (lihat [`AGENTS.md`](../AGENTS.md)). Isinya menggambarkan kondisi saat terakhir diperbarui. Bila berbeda dengan `origin/main` atau produksi, yang benar adalah `origin/main` dan produksi. Perbarui dokumen ini di akhir setiap sesi.

**Terakhir diperbarui:** 29 Desember 2026, oleh Claude (Opus 5.5), sesudah perbaikan temuan audit ulang D1/T1/I1/I2 (audit 091).
**Versi `main`:** v3.39.0 (`674bb27`, PR #108). APK v3.39.0 sudah terbit di Releases. `origin/main` terbaru: `36223eb` (PR #110, guardrail agen).

## Kondisi produksi

Dibaca read-only pada 29 Desember 2026.

**Migrasi terakhir di buku besar:**

| Ledger | Migrasi |
|---|---|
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

**Edge Function:**

| Fungsi | Versi | `verify_jwt` |
|---|---|---|
| `telegram-bot` | v43 | false |
| `account-cleanup` | v13 | false |
| `admin-user-ops` | v19 | — |
| `delete-account` | v18 | — |
| `webauthn` | v11 | — |
| `admin-password` | v15 | — |
| `admin-reauth` | v5 | — |
| `telegram-setup` | v13 | — |

**Pencocokan sumber Edge Function dengan `origin/main` `36223eb` (29 Desember 2026):**
- Kedelapan fungsi di tabel atas identik byte per byte dengan `main`: 29 berkas, SHA-256 mentah semuanya cocok. `verify_jwt` semuanya sesuai `supabase/config.toml`, dan tidak ada secret di sumber.
- Deploy 29 Des 13:53:57–13:54:48 UTC (6 fungsi, termasuk `telegram-bot` v43) adalah isi PR #108, di-deploy sekitar 4 menit sesudah merge.
- `account-cleanup` v13 di-deploy 28 Des 10:02:27 UTC dari branch `feature/dormancy-review-30d`, 13 menit sebelum PR #104 di-merge. Isinya tetap identik dengan `main`. Sejak itu berlaku aturan deploy Edge hanya dari commit di `main` (lihat `docs/BUDAYA-AUDIT.md` bagian Produksi).

**Error `rate_limited` di `refresh_prices`:** ini muncul karena pembatas laju aplikasi saat pengguna menekan "segarkan harga" berulang. Ini bukan kegagalan sumber harga.

## Pekerjaan yang sedang berjalan

### Gelombang 4 (akan dirilis sebagai v3.40.0)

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

**Status:** integrasi sementara ada di branch `release/v3.31.0`, yang bercabang dari main v3.30.0. Branch ini harus di-merge ulang dengan main v3.39.0 dan dinomori ulang ke v3.40.0. Migrasi kurs juga harus diberi stempel waktu sesudah `20261229110000`.

**Branch di GitHub untuk dilanjutkan:**

| Branch | Commit | Isi |
|---|---|---|
| `wip/gelombang4-v3.40` | `8934954` | Integrasi bagian A (sebelum perbaikan review), B, dan C (sudah termasuk perbaikan review), plus main v3.30.0 |
| `wip/gelombang4-bagian-a` | `2ed62e8` | Kredit/PayLater/arisan dengan perbaikan review F1–F5 dan F7. Suite 1738/1738 di dua TZ. Belum masuk integrasi. |

Bagian B (riwayat/pola tagihan, `33f9c6c`) dan C (kurs/ekspor, `fbede02`) sudah selesai dan tergabung. Hasil suite C: 1819/1819 di dua TZ.

**Sisa pekerjaan:**
1. **Gabungkan `wip/gelombang4-bagian-a` (`2ed62e8`) ke `wip/gelombang4-v3.40`, lalu selaraskan API arisan.** Perbaikan F4 mengubah bentuk `api_saveArisanGroups`:
   - grup baru dikirim sebagai `{groupId, group}` tanpa `baseHash`;
   - centang lunas dikirim sebagai `{index, addPaid, removePaid, recipientId}` per putaran;
   - edit dan hapus membawa `baseHash`.

   Restore (`finance-analysis-restore.js`) dan antrean offline (`ui-feat-offline.js`) dari bagian C masih memakai `{patches}` lama. Keduanya harus disesuaikan, ditambah tesnya. Tes A `tests/v330-review-keamanan.test.js` juga perlu diganti nama mengikuti versi rilis.
2. Sesudah langkah 1 selesai, Merge ulang dengan main v3.39.0, nomori ulang ke v3.40.0, dan beri migrasi kurs stempel baru sesudah `20261229110000`. `tests/guardrail-agen.test.js` akan gagal bila langkah ini lupa.
3. Jalankan `deno lint` + `deno check` dan regresi SQL (`tests/sql/ci-run-release-migrations.sh`) untuk `fx-rates.ts` dan migrasi kurs. Keduanya belum diulang setelah perubahan terakhir karena Docker lokal mati.

**Langkah produksi yang menunggu izin pemilik** (sesudah review lulus):
1. Pasang migrasi `fx_rates_daily`.
2. Deploy `telegram-bot` dengan `fx-rates.ts`, `verify_jwt` false.
3. Pasang jadwal `mk-fx-rates` pukul 07.00 WIB.
4. Jalankan job sekali secara manual.

Rinciannya ada di catatan audit gelombang 4 saat dirilis.

## Menunggu pemilik

- **Backup DB harian:** isi `SUPABASE_DB_URL` dan `BACKUP_ENCRYPTION_PUBLIC_KEY` di Environment `backup` (lihat `docs/BACKUP-DB.md`). Sampai diisi, workflow hanya menulis notice dan tidak membuat backup.
- **Pengaktifan penghapusan akun tidak aktif:** `mk-account-cleanup` dan `DORMANCY_ENABLED`. Ini menunggu persetujuan khusus sesudah uji perangkat (lihat audit 085), sesudah migrasi D1 `20261229200000_dormancy_backlog_schedule` dan `account-cleanup` baru terpasang, dan sesudah preview jumlah backlog dibaca (audit 091).
- **Firebase untuk push FCM, dan keputusan pindah region ke Singapura:** keduanya belum dikerjakan.

## Audit ulang v3.30.0–v3.39.0 (29 Desember 2026)

Ini audit independen atas `732534e..674bb27`, yaitu rilis yang ditulis ChatGPT/Codex. Audit dilakukan hanya dengan membaca. Tidak ada temuan critical atau high.

| Temuan | Severity | Status |
|---|---|---|
| D1: bila `DORMANCY_ENABLED=true`, akun yang sudah lama tidak aktif menerima pengingat, lalu suspend H+1, peringatan H+2, dan hapus H+3. Ini bertentangan dengan jadwal 7/14/20/30 di `web/privacy.html` dan `web/terms.html`. Penyebabnya: cabang suspend `20261228160000_dormancy.sql:248` dan `account-cleanup/logic.ts:104` tidak mensyaratkan jarak dari pengingat terakhir. | medium | **Diperbaiki di branch, menunggu pemasangan produksi.** Migrasi `20261229200000_dormancy_backlog_schedule` (suspend butuh `d - prior >= 6`, lalu akun ditaruh di hari ke-20) + `classifyUser` + regresi d=100 + kalimat transisi di Privasi/Syarat. Tetap jangan aktifkan `DORMANCY_ENABLED` atau `mk-account-cleanup` sebelum langkah produksi di bawah selesai dan preview jumlah backlog dibaca. |
| T1: alur konfirmasi Telegram lama (`index.ts:49-57`, `ai.ts:284/327`) tidak atomik dan `callback_data` statis. Akibatnya ketuk ganda bisa mencatat dua kali, dan Simpan pada pratinjau lama bisa menyimpan draf terbaru. Masalah ini sudah ada sebelum v3.30. | low | **Diperbaiki di branch, menunggu deploy `telegram-bot`.** Modul baru `confirm.ts`: nonce 12 hex di semua tombol, Simpan atomik + kunci `tgconfirm:<nonce>`, tombol lama ditolak. |
| I1: `logic.ts:115` membaca `user.pending`, padahal field itu tidak pernah diisi. Keputusan tetap diambil di SQL. | info | **Diperbaiki di branch, menunggu deploy `account-cleanup`.** `pending` diisi dari `unsuspend_requests` sekali per run; kode mati `nextDayDate` dihapus. |
| I2: revisi lokal terenkripsi di IndexedDB tidak dihapus saat logout atau hapus akun. Isinya ciphertext AES-GCM dengan PBKDF2 600k. | info | **Diperbaiki di branch, ikut rilis web berikutnya.** Logout dan hapus akun membuang salinan akun itu; database dihapus utuh bila tidak ada salinan akun lain. |

**Perbaikan D1/T1/I1/I2 (audit 091):** branch `worktree-agent-a5878439dc4704999`, commit kode `4a2f02b` + `bd62086` di atas `origin/main` `36223eb`. Tanpa kenaikan versi dan tanpa rilis APK. Suite penuh lokal 1758/1758 di `TZ=UTC` dan `TZ=Asia/Jakarta` (tanpa `migration-drift-gate`), regresi SQL dua mode lulus di PostgreSQL 17 lokal. `deno lint`/`deno check` belum dijalankan lokal (Deno tidak terpasang), jadi CI yang menjadi bukti. Rinciannya di [`anti-slop/audit-091-perbaikan-audit-chatgpt-2026-12-29.md`](../anti-slop/audit-091-perbaikan-audit-chatgpt-2026-12-29.md).

Gerbang `migration-drift-gate` dan langkah `check-migration-drift.mjs` di `deploy.yml` **sengaja merah** selama migrasi berstatus `pending` (lihat komentar manifest). Ini satu-satunya kegagalan yang diharapkan sebelum pemasangan.

**Langkah produksi yang menunggu izin pemilik** (satu izin per tindakan, dicatat di `docs/log-produksi.json`):
1. Pasang migrasi `20261229200000_dormancy_backlog_schedule` lewat MCP `apply_migration` dengan nama `dormancy_backlog_schedule`. Lalu catat `ledgerVersion` ke manifest (`status: "applied"`), ubah Step 80 README menjadi "Sudah terpasang", tambahkan entri log produksi, dan tunggu CI hijau penuh (termasuk drift gate).
2. Merge PR ke `main` (tanpa kenaikan versi).
3. Deploy `account-cleanup` dari commit `main` itu: `index.ts`, `logic.ts`, `../_shared/supabase-key-from-env.ts`, `verify_jwt = false`. Probe: POST tanpa `x-cron-secret` → 403, OPTIONS → 200 (`ok`), GET → 405.
4. Jalankan `account-cleanup` sekali dengan `x-dry-run: true` untuk membaca `counts` (preview jumlah backlog remind/suspend/warn/delete), lalu cek `cron_job_runs`. `DORMANCY_ENABLED` tetap tidak disetel dan `mk-account-cleanup` tetap dijeda.
5. Deploy `telegram-bot` dari commit `main` yang sama: `ai.ts`, `chart.ts`, `commands.ts`, `confirm.ts`, `core.ts`, `index.ts`, `jobs.ts`, `menu.ts`, `navigation.ts`, `planning.ts`, `reminders-bot.ts`, `reminders.ts`, `wallets.ts`, `wizard.ts`, `../_shared/supabase-key-from-env.ts`, `verify_jwt = false`. Probe: POST tanpa secret → 403, OPTIONS → 204, GET → 405. Lalu uji di Telegram: ketik transaksi, ketuk Simpan dua kali, pastikan hanya satu transaksi.
6. Catat slug, versi, dan SHA `main` kedua fungsi di `docs/log-produksi.json`.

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
| P4 | APK v3.39.0 (widget Java, biometrik, notifikasi) terbit otomatis tanpa QA perangkat | **Butuh keputusan pemilik:** perlukah gerbang QA perangkat sebelum publish otomatis untuk perubahan native? |
| R1/R2 | Kartu "Yang Baru" v3.39.0 rusak: mode EN kosong, isi disalin dari v3.34.0, notes `version.json` salah | Diperbaiki PR #109 (ChatGPT, audit 090). Dicek dengan `tests/guardrail-kartu-rilis.test.js` dan digabung ke PR guardrail |
| P5 | Fitur bot v3.34.0 diumumkan sebelum deploy. Deploy `telegram-bot` v43 (29 Des 13:54 UTC) tidak tercatat | Dicatat di log produksi; aturan kartu hanya untuk fitur yang sudah aktif |
| T1/T2 | `tests/account-cleanup.test.js` menyusut dari 22 ke 12 tes; saklar `DORMANCY_ENABLED` tidak diuji | Saklar dikunci `tests/guardrail-dormancy.test.js`. Kasus yang hilang dikembalikan di branch audit 091 (tanpa tanggal, isi pesan peringatan, larangan `console.log`, akun ditahan tanpa peringatan akhir, backlog d=100); baseline naik ke 23 tes |
| T6 | `BOT_FILES` di audit service_role bot didaftar manual, modul baru bisa lolos | Diperbaiki di branch audit 091: auto-discover semua `telegram-bot/*.ts` |
| K1 | Tombol `#mkMini` putih di atas warna brand. Di tema Ramp kontrasnya 1,23:1, gagal AA | Belum diperbaiki |
| K2 | Pesan penangguhan dan penghapusan hanya berbahasa Indonesia, termasuk yang dikirim ke Telegram | Belum diperbaiki |
| K3 | Pengingat tagihan Telegram berhenti di hari ke-6 tanpa aktivitas (`reminders.ts:52-54`), padahal kebijakan sekarang 30 hari | **Butuh keputusan pemilik** |
| K4–K6 | First-load +6 KB; lima helper ID/EN di luar `i18n.html`; `onclick =` di luar `data-action` | Belum diperbaiki (low) |
| K7–K8 | Kode mati di `account-cleanup`; IndexedDB revisi tidak dibersihkan | Diperbaiki di branch audit 091 (bersama I1 dan I2) |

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
  - tinjau fungsi `SECURITY DEFINER` yang bisa dijalankan `anon`/`authenticated`;
  - tinjau lima FK tanpa indeks;
  - tinjau policy initplan `workspace_invites`.
- **Panjang ke depan:**
  - long task prewarm Dashboard/Budgeting/Rutin sekitar 0,4–0,5 detik di HP lambat;
  - penampil admin `client_errors` sebaiknya memakai `textContent`.
