# Audit 098 · Gelombang 7 · v3.43.0

**Rekonsiliasi 31 Desember 2026.** Step 85 terpasang (ledger 20261231083622). Bot v47 aktif dari a187d12 sesudah verifikasi Pages. Log produksi memuat izin dan hasil pemeriksaan. Status kandidat di catatan awal bersifat historis.


Basis main `d5a4f5c` (v3.42.0, PR #123). Branch integrasi `feat/gelombang-7`: tiga branch Gelombang 7 (`a7ca3b8`, `78bd6d3`, `85777c6`) ditambah commit integrasi C2 sisa, K4, versi 3.43.0 dan dokumen. Nomor 096 dipakai PR #120 dan 097 dipakai Gelombang 6.

Ditulis 31 Desember 2026 sekitar 05.50 UTC (12.50 WIB, Asia/Jakarta). Sesi integrasi ini tidak menyentuh produksi: tidak ada migrasi, deploy Edge, cron, push atau transaksi yang tercatat otomatis.

Pages dan APK v3.43.0 terbit dari PR #124. Step 86 dan 87 serta account-cleanup v16 terpasang terpisah pada 31 Desember. Kartu awal hanya memuat perubahan web (P5). Setelah bot v47 dan watchdog terverifikasi, kartu web dan CHANGELOG dilengkapi dari delapan menjadi 13 poin per bahasa di atas a0aed20. Tidak ada perubahan versi atau APK. Review independen Codex mengoreksi lingkup tagihan rupiah dan nama arsip utang pribadi serta piutang. Keduanya sudah diperiksa ulang.

## Implementasi

| ID | Perubahan | Commit dan berkas |
|---|---|---|
| Advisor DB | Step 86 terpasang. Lima indeks FK dan policy workspace_invites_select_owner dengan (select auth.uid()) terverifikasi. Tinjauan awal mencakup 28 fungsi SECURITY DEFINER untuk authenticated. | `a7ca3b8`, `docs/SETUP.md` |
| Q-26 | Migrasi `20261231090100_dormancy_reminder_catchup.sql`: pengingat 14/21/28 menyusul bila cron terlewat, satu per run, penangguhan tidak lebih cepat. `classifyUser` mengikuti SQL. Step 87 terpasang. | `a7ca3b8`, `supabase/functions/account-cleanup/logic.ts` |
| K2, K7 (Edge) | `account-cleanup` memilih bahasa peringatan Telegram dari `settings.lang`; kode mati dibuang. Aktif sesudah deploy. | `a7ca3b8` |
| T1 | Sudah tertutup di `5126ef8` (v3.39.1, `claimPreview` dengan nonce). Ditambah regresi ketuk ganda, pratinjau lama, callback statis, dan balasan kedaluwarsa ID/EN. | `78bd6d3`, `tests/g7-telegram-konfirmasi-atomik.test.js` |
| S1 | Mode privat tidak bisa dimatikan dari chat; panel menunjuk ke Pengaturan aplikasi (keputusan pemilik: hanya lewat aplikasi). | `78bd6d3` |
| S2 | Token bot diredaksi dari error dan log `telegram-bot` lewat `telegramFetch`. | `78bd6d3`, `tests/g7-telegram-token-redaksi.test.js` |
| Q-20..Q-22, Q-24 (bot) | Tagihan kredit/PayLater masuk utang di bot (paritas web); pengingat utang terarsip dilewati; nama terarsip ditolak; tes `balances()` grup arsip. | `78bd6d3`, `tests/g7-telegram-audit-bot.test.js` |
| K1 | Token kontras `#mkMini` per tema: teks tombol ≥4,5:1, batang dan fokus ≥3:1 di kelima tema terang dan gelap. | `85777c6` |
| K2/K5 | Dialog penangguhan, sesi berakhir, permintaan buka akun admin dan periksa struk bot lewat kamus I18N; bahasa disimpan ke `settings.lang`. | `85777c6` |
| K6 | Tombol dialog penangguhan dan keputusan admin memakai `data-action`; ratchet `.onclick =` per berkas. | `85777c6` |
| K8/I2 | Salinan revisi terenkripsi pemilik sesi dihapus saat logout. | `85777c6` |
| C1 | Id setting `__proto__`, `constructor`, `prototype` ditolak; setting lama berisi kunci itu tidak mengunci penyimpanan. | `85777c6` |
| C2 | `minimumPayment` menghitung per unit minor mata uang dompet (`85777c6`). **Sisa ditutup di integrasi:** `normalizeCreditWalletMeta` masih `Math.round(minPayAmount)`, jadi $12,50 tersimpan 13 dan $0,40 menjadi 0. Kini disimpan sampai dua desimal; dialog membulatkan per mata uang dompet lewat `roundToCurrency` (`core.currencyDecimals`), input valas menerima koma desimal. | `85777c6`, `90c7f4e`: `web/finance-pro.js`, `web/ui-kredit.js` |
| C6 | Notifikasi jatuh tempo native generik saat nominal disembunyikan. | `85777c6` |
| Q-21/23/24/27/28/29 (web) | Tanggal tempo entitas arsip dihapus dan disaring; `isArchivedDebtCategory` satu sumber; Dashboard menampilkan — tanpa core; kenaikan terbesar hanya bila periode lalu punya pengeluaran; kalimat evaluasi berplaceholder; id notifikasi lokal satu sumber dan logout membatalkan pengingat evaluasi. | `85777c6` |
| Telegram (web) | Sakelar mode privat bot di Pengaturan (setting `telegramPrivatePanel`, mematikan perlu konfirmasi). Bot produksi sudah membaca setting ini. | `85777c6` |
| K4 | `index.html` hasil build tanpa komentar HTML (di luar `script/style/textarea/pre`) dan tanpa komentar CSS di `<style>`. Isi `<script>` tidak disentuh; komentar kondisional dan legal dipertahankan. CSP tidak memakai hash inline (`script-src 'self'`), jadi tidak ada hash yang perlu dihitung ulang; `buildId` dihitung dari HTML sesudah stripping. | `a6efdae`: `scripts/strip-html-comments.mjs`, `build.mjs`, `tests/g7-k4-komentar-build.test.js` |
| Versi | 3.43.0 di paket, meta, lencana sidebar, README, `docs/SETUP.md`, baris "Versi saat ini" dan enam tes versi. Kartu v3.43.0 ID/EN delapan item, kartu v3.42.0 dilipat, "Menampilkan 116 rilis". Tidak ada riwayat di `src/admin.html` (hanya tautan ke halaman Pembaruan). | `aa1a91a` |
| Q-25 | Baseline tes dinaikkan ke hitungan 31 Desember untuk berkas yang berubah, plus `v340-kurs-otomatis`, `v340-paylater-kredit`, `v340-riwayat-mutasi`, `audit-pasca-update-besar`, `v331-telegram-menu`, `v340-pola-tagihan`, `g7-k4-komentar-build`. Regresi SQL `debt-archive` dan `fx-rates-daily` dikunci keberadaannya (pola `assert` di SQL itu 0, jadi hanya keberadaan berkas yang terkunci). Tidak ada angka yang turun. | `tests/guardrail-baseline.json` |
| Q-31 | Serah terima diperbarui: main v3.42.0, Gelombang 7, Langkah produksi D, tindak lanjut. | `docs/SERAH-TERIMA.md` |

## Review keamanan

Reviewer: Claude kage dan akatsuki (subagen terpisah dari penulis)

**Review Gelombang 7 selesai.** akatsuki (keamanan): aman untuk PR, tanpa temuan medium ke atas. kage (kualitas): skor 90/100 pada putaran pertama dengan satu temuan medium (F1), semua temuan F1–F6 ditutup di commit perbaikan sesudahnya.

### Severity

| Temuan | Severity | Status |
|---|---|---|
| Review kage F1: teks Pengaturan dan kartu rilis menjanjikan nominal disembunyikan di chat, padahal ringkasan dan pengingat terjadwal tetap memuat nominal | medium | Diperbaiki: teks ID/EN Pengaturan, kartu v3.43.0 dan CHANGELOG menyebut bahwa hanya balasan chat yang disembunyikan. |
| Review kage F2: 'hanya bisa dimatikan dari sini' tidak benar sampai bot di-deploy (Langkah D(c)) | low | Diperbaiki: kalimat dihapus. |
| Review kage F3: urutan Step 86/87 menyebut Step 85 yang masih kandidat | low | Diperbaiki: Step 86/87 tidak bergantung pada Step 85. |
| Review kage F4: CHANGELOG tidak memuat dua butir kartu | info | Diperbaiki. |
| Review kage F5: asersi `hari pengingat palsu` melemah ke `notEqual` | info | Diperbaiki: `equal(..., 'remind')`. |
| Review akatsuki #1: `account-cleanup` mencatat objek error fetch Telegram mentah (URL berisi token bot) | low | Diperbaiki di integrasi: hanya nama error yang dicatat; `tests/g7-account-cleanup-token-log.test.js` gagal di kode lama, lulus sesudahnya. Edge lain (admin-password, admin-user-ops, delete-account, telegram-setup) tetap tindak lanjut S2. |
| Review akatsuki #2: cek nama terarsip bot memakai `ilike` + `limit(20)` | info | Tindak lanjut; perbandingan persis sesudahnya mencegah blokir salah, query terbatas `user_id`. |
| Review akatsuki #3: kunci notifikasi jatuh tempo tidak dibersihkan saat logout bila `error-messages.js` belum termuat | info | Tindak lanjut. |
| Review akatsuki #4: teks notifikasi admin `account_suspended` manual ikut dipecah di `' / '` | info | Tindak lanjut, kosmetik; isi tetap di-escape. |
| C2 sisa: `minPayAmount` valas dibulatkan ke bilangan bulat sebelum `minimumPayment` | low (angka minimal bayar salah tampil, tidak menulis transaksi) | Diperbaiki `90c7f4e`, tes merah lalu hijau |
| K4: komentar pengembang ikut terunduh di first-load | info (performa) | Diperbaiki `a6efdae` |

### Temuan audit v3.30.0–v3.42.0

| ID | Status |
|---|---|
| S1 | Diperbaiki di bot `78bd6d3`; aktif sesudah deploy `telegram-bot` (Langkah D(c), sesudah web v3.43.0 terbit). Sakelar web terbit bersama v3.43.0. |
| S2 | Diperbaiki untuk `telegram-bot` (`78bd6d3`), aktif sesudah deploy. Edge lain (`account-cleanup`, `admin-password`, `admin-user-ops`, `delete-account`, `telegram-setup`) masih tindak lanjut. |
| S3 | Info, sesuai desain: `archive_debt_v1` boleh mengarsipkan utang yang saldonya belum nol; saldo ditampilkan sebelum konfirmasi dan hanya data milik sendiri. Tidak diubah. |
| S4 | Terbuka, tindak lanjut: validasi silang kurs harian. |
| S5 | Terbuka, tindak lanjut: komentar kepala migrasi dormancy. Tidak diubah karena gerbang drift membandingkan isi berkas migrasi terpasang. |
| C1 | Diperbaiki `85777c6`. |
| C2 | Diperbaiki `85777c6` dan `90c7f4e`. |
| C3 | Terbuka, tindak lanjut: sanitizer. |
| C4 | Info, sesuai desain: ekspor PDP memuat transaksi anggota workspace lain (`created_by` diganti) dan tautan foto struk bertanda tangan berlaku 7 hari. Tidak diubah. |
| C5 | Aman: tautan `#histori/<uuid>` membuka dialog dengan tombol Hapus, tetapi hapus tetap meminta konfirmasi kedua dengan Undo dan fokus di Batal. Allowlist `mkView` Mini App benar. |
| C6 | Diperbaiki `85777c6`. |
| Q-20 | Diperbaiki di bot `78bd6d3`, aktif sesudah deploy. |
| Q-21 | Diperbaiki: web `85777c6` (aktif v3.43.0), bot `78bd6d3` (aktif sesudah deploy). |
| Q-22 | Diperbaiki di bot `78bd6d3`, aktif sesudah deploy. |
| Q-23 | Diperbaiki `85777c6`. |
| Q-24 | Tes ditambah (`78bd6d3`, `85777c6`). |
| Q-25 | Diperbaiki: baseline dinaikkan di integrasi ini. |
| Q-26 | SQL dan logic.ts terpasang pada Langkah D(a)/(b). |
| Q-27 | Diperbaiki `85777c6`. |
| Q-28 | Diperbaiki `85777c6`. |
| Q-29 | Diperbaiki `85777c6`. |
| Q-30 | Komentar fx-rates menunjuk tes v340 (`78bd6d3`). |
| Q-31 | Diperbaiki: `docs/SERAH-TERIMA.md` diperbarui. |
| Q-32 | Salah dugaan. `ff9a6cd` (29 Des 12.50 WIB) dan `d4178d3` (29 Des 16.38 WIB) adalah leluhur `36223eb` (merge PR #110 guardrail, 29 Des 22.44 WIB), jadi keduanya masuk sebelum guardrail berlaku. Dicek dengan `git merge-base --is-ancestor`. |
| Q-33 | Ditutup di catatan ini: main `d4afdee` belum punya angka suite tercatat sesudah merge v3.42.0; angka integrasi Gelombang 7 ada di bagian Verifikasi. |
| Q-34 | Terbuka, tindak lanjut: kartu rilis v3.40.1. |
| T1 | Tertutup di `5126ef8`; regresi `78bd6d3`. |

## Verifikasi

Semua angka di bawah dari salinan LF baru di Linux (Docker). Suite penuh dijalankan pada isi commit dokumen ini sebelum angka diisi (`17c7936`, lalu di-amend menjadi commit ini; pengisian angka tidak mengubah tes). SQL dan deno dijalankan pada pohon kerja sebelumnya, yang berbeda dari `17c7936` hanya di baris "Versi saat ini" `src/updates.html` dan isi catatan ini.

| Pemeriksaan | Status | Bukti |
|---|---|---|
| Suite penuh UTC | UTC 1.990/1.990 lulus | Docker `node:22-slim` (Node v22.24.0), salinan LF baru isi commit dokumen ini (`17c7936` sebelum amend) tanpa `.git`, `npm ci`, `fetch-vendors`, `npm run build:css && npm run build`, `TZ=UTC node --test --test-concurrency=1 tests/*.test.js`. Skipped 0. |
| Suite penuh Asia/Jakarta | Asia/Jakarta 1.990/1.990 lulus | Sama, `TZ=Asia/Jakarta`. Skipped 0. |
| C2 tes gagal di kode lama | Gagal sesuai harapan | `C2 sisa` di `c24b62d`: `actual 13, expected 12.5`. Sesudah `90c7f4e`: `g7-ui-bahasa-performa`, `v340-paylater-kredit`, `v340-review-keamanan` 64/64. |
| K4 build | Lulus | `node:22-slim`: `g7-k4-komentar-build`, `wave7b-csp-tightening`, `wave3-frontend-cdn-build`, `wave5-build-reproducibility`, `wave7d-performa`, `ub-style-precache` 40/40. Komentar HTML di luar elemen yang dikecualikan: 122 sebelum, 0 sesudah. |
| First-load | −33.241 B gzip | `node:22-slim`, `npm ci`, `fetch-vendors`, `build:css`, `build`; `index.html` plus 62 aset `<script src>`/`<link rel=stylesheet\|preload>`, gzip level 9, satu kali ukur per build. `index.html` 413.349 B / 86.036 B gzip menjadi 337.233 B / 52.795 B gzip. Total 1.896.870 B / 561.627 B gzip menjadi 1.820.754 B / 528.386 B gzip. Sebelum = `90c7f4e`, sesudah = `a6efdae`. |
| Regresi SQL `fresh-feature` | Lulus | Docker `postgres:17` sekali pakai, `PG_CONTAINER=g7-pg-fresh-feature UPGRADE_MODE=fresh-feature bash tests/sql/ci-run-release-migrations.sh`: 124 berkas, exit 0. Kedua kandidat Gelombang 7 dan regresinya ikut terpasang. |
| Regresi SQL `upgrade-v32052` | Lulus | Sama, `UPGRADE_MODE=upgrade-v32052`: 126 berkas, exit 0. |
| `deno lint` dan `deno check --frozen` | Lulus | Docker `denoland/deno:2.9.10` (versi `edge-functions.yml`): lint 23 berkas exit 0, check 8 entrypoint exit 0. |
| Tampilan | Belum diverifikasi | Kartu dan dialog tidak dicek di browser 390/1280 px oleh sesi integrasi ini. |
| Perangkat | Belum diverifikasi | QA Android fisik dan WebView Telegram belum dilakukan. |
| Playwright | 38/38 | [Main a187d12](https://github.com/LiandiMiko/mykeuangan/actions/runs/52914514018) |
| Suite main a187d12 | UTC 1.991/1.991 dan Asia/Jakarta 1.991/1.991 | [CI & Pages](https://github.com/LiandiMiko/mykeuangan/actions/runs/52914514188), build terbit `03836485a073` |
| Rilis | Lulus | [APK](https://github.com/LiandiMiko/mykeuangan/actions/runs/52914513985), [Edge](https://github.com/LiandiMiko/mykeuangan/actions/runs/52914513986), [PostgreSQL PR #124](https://github.com/LiandiMiko/mykeuangan/actions/runs/52913861289) |
| Produksi | D(a) dan D(b) selesai | Ledger 20261231082549 dan 20261231082620, lima indeks, policy owner dan syarat pengingat terverifikasi. Ketiga berkas account-cleanup v16 identik dengan a187d12. Cron cleanup dijeda. |

**Rekonsiliasi #125.** CI 52931883353 gagal pada asumsi lama bahwa D1 adalah definisi terakhir advance_dormancy. Sesudah Q-26 dipindah ke migrasi, tes mengunci urutan tiga definisi terakhir. Pemeriksaan isi D1 dan perubahan Q-26 tetap berjalan terpisah.

**Catatan integrasi.** Run penuh pertama (Linux, pohon kerja sebelum commit dokumen) UTC 1.988/1.990 dan Asia/Jakarta 1.988/1.990. Dua yang gagal sama di kedua zona: `tests/wave5-version-consistency.test.js` karena baris "Versi saat ini" di `src/updates.html` masih v3.42.0. Diperbaiki di commit versi, lalu suite penuh diulang (angka di tabel).

## Pemulihan

- **Web (C2, K4, kartu, Gelombang 7 web):** revert commit terkait lewat PR versi patch berikutnya, CI hijau, lalu cek `app-version` di Pages dan aset APK. K4 dapat dimatikan sendiri dengan mengembalikan baris `const html = buildHtmlBundle(config, pkg.version);` di `build.mjs`. Nilai `minPayAmount` bersen yang sudah tersimpan tetap terbaca kode lama (dibulatkan saat simpan berikutnya).
- **Produksi (Langkah D):** urutannya migrasi lalu `account-cleanup`, dan `telegram-bot` paling akhir sesudah Pages v3.43.0. Bila migrasi kandidat bermasalah, pasang ulang badan `advance_dormancy` dari `20261230140000_dormancy_rebase_schedule.sql` lewat migrasi baru; indeks FK dapat di-drop tanpa efek fungsional. Bila `telegram-bot` baru bermasalah, deploy ulang versi sebelumnya (v46 dari `8a9a3d0`). Cron `mk-account-cleanup` dan `DORMANCY_ENABLED` tetap mati di semua langkah.
