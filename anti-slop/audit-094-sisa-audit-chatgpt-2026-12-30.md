# Audit 094 · Sisa audit lintas vendor v3.39.1–v3.40.0 · v3.40.0 tanpa kenaikan versi

Baseline `0c7a8859ceda672a2ff6c6429efcb3acbf727341` (branch `docs/verifikasi-3400`, PR #115). Baseline ini sama dengan `origin/main` `850824c` (v3.40.0) ditambah pembaruan serah terima. Branch kerja: `fix/audit-094-sisa`.

Audit independen Claude (akatsuki dan kage) atas v3.39.1–v3.40.0 karya ChatGPT/Codex tidak menemukan temuan critical atau high. Semua sisa temuannya diperbaiki di branch ini. Versi tetap v3.40.0, dan nomor 093 dipakai PR #116.

Yang **tidak** dilakukan sesi perbaikan ini: memasang migrasi, men-deploy Edge Function, mengubah cron, menyalakan `DORMANCY_ENABLED`, membaca produksi, dan push. Aktivasi kurs (`telegram-bot` v45, run manual, `mk-fx-rates`) dijalankan terpisah oleh sesi Claude utama atas izin pemilik dan dicatat di `docs/log-produksi.json`.

Merge ke `main` tanpa kenaikan versi tetap menerbitkan Pages dengan perubahan klien G4-L1 dan G4-L2, tetapi tidak menerbitkan APK. APK menyusul lewat PR #116. Migrasi D1-sisa disimpan sebagai kandidat `tests/sql/candidate-dormancy-rebase-schedule.sql`, tidak di `supabase/migrations/` dan tidak di manifest. Dengan begitu gerbang drift (`scripts/check-migration-drift.mjs`) tetap hijau dan aturan AGENTS "CI hijau pada commit yang dipasang" terpenuhi. Ini pola `dormancy_grace` (`5126ef8` lalu `802ab8a`). Merge tidak menunggu pemasangan.

## Implementasi

| ID | Perubahan | Berkas |
|---|---|---|
| D1-sisa | Kandidat migrasi `tests/sql/candidate-dormancy-rebase-schedule.sql`, dipasang nanti dengan stempel `20261230140000_dormancy_rebase_schedule.sql` (> `20261230130100`). Isinya salinan persis `advance_dormancy` dari `dormancy_grace`: signature, `security definer`, `search_path=''`, revoke, grant, dan cek kalender 6 hari dari #111. Yang berubah hanya UPDATE cabang suspend: `dormant_since=greatest(base,((today-20)::timestamp at time zone 'Asia/Jakarta'))` dan `reminder_day=least(coalesce(reminder_day,0),20)`. | `tests/sql/candidate-dormancy-rebase-schedule.sql` |
| D1-sisa | README Step 83 "Belum terpasang" dengan path kandidat. Kandidat dijalankan runner SQL CI sesudah `dormancy_grace`. Belum masuk manifest maupun inventaris migrasi; keduanya diisi saat pemasangan. Tes membaca kandidat atau migrasi, dan gagal bila keduanya ada. | `README.md`, `tests/sql/ci-run-release-migrations.sh`, `tests/account-cleanup.test.js` |
| D1-sisa | Regresi siklus penuh porting `cdf29c6`: `pg_temp.dormancy_shift`, akun d=100 sampai `eligible`, hitungan notifikasi 3/1/1, akun normal yang di-suspend tepat hari ke-20, ditambah akun yang di-suspend terlambat di hari ke-30. | `tests/sql/dormancy-rebase-schedule-regression.sql` |
| D1-sisa | Tes badan fungsi lama vs baru: kalau dua ekspresi itu dikembalikan, badan baru sama persis dengan badan lama. Tes siklus `classifyUser` atas profil hasil UPDATE baru memastikan `logic.ts` sinkron dengan SQL. `logic.ts` tidak butuh cabang baru, hanya komentar. | `tests/account-cleanup.test.js`, `supabase/functions/account-cleanup/logic.ts` |
| D1-sisa | Kalimat transisi ID dan EN (porting `cdf29c6`) di Privasi dan Syarat. Tanggal "Diperbarui: 28 Desember 2026" tidak diubah karena perilakunya baru berlaku saat dormancy diaktifkan. | `web/privacy.html`, `web/terms.html` |
| I1-sisa | `fetchPendingRequestUserIds()` membaca `unsuspend_requests` berstatus pending sekali per run, sebelum klasifikasi (porting `cdf29c6:index.ts:377-381`). Akun yang ditahan di-skip sebelum `captureBotToken`, jadi tokennya tidak didekripsi. Gagal membaca membuat run gagal (fail-closed). `nextDayDate` dan rujukan usang `revalidateDeletion` dihapus. | `supabase/functions/account-cleanup/index.ts`, `logic.ts` |
| G4-L1 | `' mk-sensitive-swal'` ditambahkan ke popup detail transfer dan ke dialog "sisa utang berubah/sudah lunas" saat memindah utang PayLater. Kelas ini hanya penanda tanpa gaya, jadi tampilan tidak berubah. | `web/ui-riwayat-mutasi.js`, `web/ui-kredit.js` |
| G4-L2 | Bentuk patch `{ patches, addOnly: true }` hanya diterima untuk kredit (`allowAddOnly`). Normalizer menandai tiap patch, dan `applySettingMapPatchesReport` melewati kunci yang sudah ada di peta terkini. `skippedCreditMetaPatches()` melaporkan yang dilewati. Hapus (`null`) ditolak di bentuk ini. | `web/finance-pro.js` |
| G4-L2 | `api_saveCreditWalletMeta` (server dan demo) mengembalikan `skippedWalletIds`, dan tidak menulis bila semua patch dilewati. Antrean offline (proyeksi, hidrasi, replay) memakai fungsi apply yang sama sehingga ikut tambah-saja. Restore mengirim `addOnly: true` dan menampilkan jumlah dompet yang dilewati. | `web/supabase-admin.js`, `web/supabase-api.js`, `web/ui-feat-backup.js` |
| Q4 | DELETE langsung di job `fx_rates` dipertahankan. Alasannya di bawah. README Step 81 diperbarui, rencana drop `purge_fx_rates_daily` ditulis di serah terima. Tidak ada migrasi drop. | `README.md`, `docs/SERAH-TERIMA.md` |
| Q7 | Untuk versi > 3.40.0, catatan audit wajib memuat angka suite `UTC … N/N` dan `Asia/Jakarta … N/N` serta baris `Reviewer:` yang menyebut agen atau vendor. Pemeriksanya diuji dengan contoh lulus dan gagal, dan catatan ini ikut diperiksa. | `tests/guardrail-agen.test.js`, `docs/BUDAYA-AUDIT.md` |
| Q8 | Baseline dinaikkan ke hitungan sekarang. `tests/account-cleanup.test.js` naik dari 13/72 ke 26/143. Berkas yang ditambahkan: `v340-review-keamanan`, `v340-arisan`, `konfirmasi-telegram`, `v340-sambungan-kredit-arisan`, `guardrail-agen`, dan regresi SQL baru. Tidak ada angka yang turun. | `tests/guardrail-baseline.json` |
| Q9 | `BOT_FILES` menemukan sendiri semua `supabase/functions/telegram-bot/*.ts` (porting `cdf29c6`). Dua kueri sistem di `reminders-bot.ts` masuk allowlist beserta alasannya: housekeeping `reminder_deliveries` 180 hari dan baca status kandidat `profiles` dengan `.in(id)`. | `tests/wave2-telegram-personal-bot.test.js` |
| Q10 | Entri `docs/log-produksi.json` yang lebih baru dari `2026-12-30T11:09:28Z` (entri terakhir saat ini), atau yang waktunya tidak terbaca, wajib punya `permintaan`. Isinya kata tindakan ditambah setiap target entri. | `tests/guardrail-agen.test.js`, `docs/log-produksi.json`, `docs/BUDAYA-AUDIT.md` |
| Tes porting | Empat properti dari `cdf29c6:tests/account-cleanup.test.js`, disesuaikan dengan API `logic.ts` di main: (1) tanpa `final_warning_at` di hari ≥30 tidak dihapus; (2) tanggal tak terhitung di-skip; (3) pesan peringatan menyebut waktu, cara mempertahankan akun, dan sifat permanen; (4) tanpa `console.log`. | `tests/account-cleanup.test.js` |
| Dokumen | Addendum audit 092 (Q1, Q3, Q11) dan pembaruan serah terima. | `anti-slop/audit-092-gelombang-4-2026-12-30.md`, `docs/SERAH-TERIMA.md` |

**Assertion yang diubah karena perilakunya sengaja berubah:** dua assertion di `tests/v340-sambungan-kredit-arisan.test.js` kini mengharapkan `{ patches: planned.patches, addOnly: true }`. Ini pengetatan, bukan pelonggaran. Destructuring ekspor yang sudah tidak ada (`WARNING_DAY`, `selectCandidates`, `warningNotification`, `nextDayDate`) dihapus dari `tests/account-cleanup.test.js`. Nilainya selalu `undefined` dan tidak dipakai assertion mana pun.

**Alasan Q4.** Job `fx_rates` menghapus baris dengan `rate_date` lebih tua dari 90 hari lewat `delete().lt('rate_date', cutoff)` memakai service role. Penghapusan hanya terjadi sesudah upsert berhasil, dan kegagalannya membuat run berstatus error sehingga watchdog mengabarkannya. Jalur ini sudah diuji di `tests/v340-kurs-otomatis.test.js` (filter `lt rate_date`, tanpa purge bila upsert gagal, purge gagal = run error). Memanggil `purge_fx_rates_daily` hanya memindah perintah yang sama ke RPC dan menambah satu jalur yang perlu diuji. Fungsi itu kini tidak dipakai. EXECUTE-nya hanya untuk `service_role`, jadi tidak ada jalur klien. Drop butuh migrasi baru dan izin pemilik. Rencananya ada di `docs/SERAH-TERIMA.md`.

## Review keamanan

Reviewer: Claude akatsuki (lintas vendor) untuk temuan awal; review delta `0c7a885..5b753bb` oleh subagen akatsuki terpisah yang tidak menulis perbaikannya

Temuan berasal dari audit independen Claude atas v3.39.1–v3.40.0. Perbaikan di branch ini ditulis sesi Anbu. Review delta membaca kode sendiri dan menyimpulkan aman di-merge: tidak ada temuan critical, high atau medium, satu temuan low (L1, di bawah) yang sudah diperbaiki di branch ini.

Hasil review delta per butir:

- D1-sisa: badan kandidat hanya berbeda di dua ekspresi UPDATE suspend dari `dormancy_grace`. Signature, `security definer`, `search_path`, revoke/grant dan cek 6 hari identik. Jadwal akun d=100, akun tepat hari ke-20 dan akun yang di-suspend terlambat dihitung ulang. Tidak ada jalur hapus sebelum hari ke-30 atau tanpa peringatan, dan `least(...,20)` tidak memicu pengingat ulang.
- I1: `fetchPendingRequestUserIds` fail-closed. Tetap satu `deleteUser` setelah revalidasi, `claim !== 'claimed'`, dan pernyataan preview `DORMANCY_ENABLED`.
- G4-L2: `addOnly` hanya diterima untuk kredit, menolak `null`, dan hanya mempersempit penulisan. CAS `write_token` membuat tulisan perangkat lain di tengah restore berakhir konflik, bukan menimpa.
- G4-L1: kelas terpasang di dua popup bernominal, dan `closeSensitiveSheets()` menutupnya saat kunci.
- Guardrail: baseline hanya naik, tidak ada `.skip`/`.only`, dua kueri sistem `reminders-bot.ts` di allowlist aman.
- Log produksi: tiga entri aktivasi kurs lengkap, tanpa nilai secret.

| Temuan | Severity | Lokasi | Status |
|---|---|---|---|
| D1-sisa: akun yang ≥23 hari tidak aktif saat saklar dinyalakan di-suspend R+6, diperingatkan R+7, dan dihapus R+8 sesudah pengingat pertama. Ini bertentangan dengan janji jadwal 21/28, 29, 30. | medium, laten (`DORMANCY_ENABLED` mati, `mk-account-cleanup` dijeda) | `supabase/migrations/20261230090000_dormancy_grace.sql:38-39`, `web/privacy.html:104`, `web/terms.html:67` | Diperbaiki di migrasi `20261230140000`. Terpasang 30 Desember, ledger `20261230160615`. |
| I1-sisa: `pending` baru diisi saat revalidasi, jadi token bot akun yang ditahan didekripsi dulu sebelum penghapusan dibatalkan. | info | `supabase/functions/account-cleanup/index.ts:361-365, 396` (sebelum perbaikan) | Diperbaiki. `account-cleanup` v15 ter-deploy 30 Desember. |
| G4-L1: detail transfer dan dialog sisa utang PayLater tidak ditutup `closeSensitiveSheets()` saat aplikasi terkunci. | low | `web/ui-riwayat-mutasi.js:96`, `web/ui-kredit.js:561` | Diperbaiki. |
| G4-L2: restore `creditWalletMeta` menimpa entri yang muncul di server sesudah rencana restore dibuat, misalnya `{minPayPct:10}` menjadi 5. | low | `web/ui-feat-backup.js:604-611`, `web/supabase-admin.js:586`, `web/finance-pro.js:2130-2137` | Diperbaiki. Server, demo dan antrean offline tambah-saja. |
| L1 (review delta): sesudah D1-sisa, `dormant_since` akun lama dimajukan, sehingga notifikasi admin `deletion_done` menulis "Terakhir aktif" dengan tanggal hari ke-20 jadwal, bukan aktivitas nyata. Baris ini disimpan sebagai bukti sesudah akun hilang. | low, laten (baru berlaku sesudah kandidat dipasang dan `account-cleanup` di-deploy) | `supabase/functions/account-cleanup/index.ts:411` | Diperbaiki: `lastChangeAt({ ...user, status: 'active' })`. `last_activity_at` dibekukan trigger selama suspend. Tes di `tests/account-cleanup.test.js`. Kolom `last_change_at`/`days_inactive` di `get_admin_user_activity` masih memakai dasar jadwal; ini tampilan admin dan butuh migrasi terpisah bila ingin diubah. |
| Q4: `purge_fx_rates_daily` dibuat tetapi tidak dipanggil. Job memakai DELETE langsung. | proses | `supabase/functions/telegram-bot/jobs.ts:458`, `supabase/migrations/20261230130000_fx_rates_daily.sql:68` | Diterima: DELETE langsung dipertahankan. Drop fungsi menunggu izin pemilik. |
| Q5: `fx_rates` masuk daftar watchdog padahal job belum di-deploy, sehingga alarm `stale` muncul setiap hari dan berisiko membuat admin kebal terhadap alarm. | low | `supabase/migrations/20261230130000_fx_rates_daily.sql:117,143` | Selesai 30 Desember: `telegram-bot` v45, run manual `ok`, `mk-fx-rates` aktif (izin "Gas, nyalakan"). |
| Q6: first-load v3.40.0 naik sekitar 21 KB gzip. | proses | `dist/index.html` dan aset awal | Belum dikerjakan. Branch ini menambah 265 B gzip (lihat Verifikasi). |
| Q7: guardrail hanya memeriksa nama zona, bukan angka suite, dan reviewer tidak wajib ditulis. | proses | `tests/guardrail-agen.test.js` | Diperketat untuk versi > 3.40.0. |
| Q8: baseline tertinggal dari hitungan nyata, dan berkas tes v3.40 belum dikunci. | proses | `tests/guardrail-baseline.json` | Dinaikkan. Empat berkas yang diminta ikut dikunci. |
| Q9: `BOT_FILES` didaftar manual, sehingga `reminders-bot.ts`, `reminders.ts`, `fx-rates.ts`, `menu.ts` dan `chart.ts` tidak ikut diaudit. | proses | `tests/wave2-telegram-personal-bot.test.js:290` | Auto-discover. Dua kueri sistem masuk allowlist. |
| Q10: log produksi tidak menyimpan permintaan yang diajukan sebelum izin. | proses | `docs/log-produksi.json` | Diwajibkan untuk entri baru. |

Severity Q4–Q10 tidak dirinci di brief. Semuanya ditulis "proses" karena tidak punya jalur kerusakan data.

Pemeriksaan penulis atas delta (bukan pengganti review independen):

- `addOnly` hanya mempersempit penulisan. Klien yang mengirim `addOnly` tidak bisa menulis di luar baris `settings` miliknya, karena RLS dan filter `user_id` tetap sama.
- Migrasi baru tidak mengubah grant. Tes membuktikan revoke dan grant sama persis dengan `dormancy_grace`.
- `fetchPendingRequestUserIds` hanya membaca kolom `user_id` lewat service role di dalam fungsi yang dilindungi `x-cron-secret`.

## Verifikasi

Semua tes dijalankan di checkout LF terpisah (`git -c core.autocrlf=false worktree add --detach`), dengan junction `node_modules` dan salinan `web/vendor`. Urutannya `npm run build:css`, `npm run build`, lalu `node --test --test-concurrency=1` atas semua `tests/*.test.js` kecuali `tests/migration-drift-gate.test.js`.

| Pemeriksaan | Status | Bukti |
|---|---|---|
| Suite penuh UTC | UTC 1.903/1.903 lulus | HEAD `fix/audit-094-sisa` (commit dokumen ini, kode di `cfa78af`). Run pertama di `cfa78af` saja: 1.902/1.903, satu-satunya yang gagal adalah tes Q7 yang membaca catatan ini sebelum catatan ini ada. |
| Suite penuh Asia/Jakarta | Asia/Jakarta 1.903/1.903 lulus | Sama dengan baris UTC, termasuk run pertama 1.902/1.903 di `cfa78af`. |
| Suite penuh sesudah kandidat dan L1 | UTC 1.904/1.904, Asia/Jakarta 1.904/1.904 lulus | `d74c8ae`, checkout LF baru, gerbang drift exit 0. Di `5b753bb`: UTC 1.903/1.903, Asia/Jakarta 1.902/1.903 karena `fetch-vendors --force` habis waktu 31 detik saat mengunduh; berkas `wave3-frontend-cdn-build.test.js` diulang 9/9 lulus. |
| Tes baru gagal di kode lama | 10 tes gagal | Tes baru ditimpakan ke checkout `0c7a885`, ditambah berkas migrasi baru supaya tes D1 bisa dimuat. Yang gagal: I1-sisa, G4-L1 (2), G4-L2 (4), kalimat transisi Privasi/Syarat, dan dua assertion `addOnly` di `v340-sambungan-kredit-arisan`. |
| Regresi SQL runner CI | Lulus | Docker `postgres:17` lokal, `tests/sql/ci-run-release-migrations.sh`: `fresh-feature` 111 berkas exit 0, `upgrade-v32052` 113 berkas exit 0. |
| Regresi D1-sisa di fungsi lama | Gagal, sesuai harapan | DB yang sama sesudah runner. `dormancy_grace` dipasang ulang, lalu regresi baru dijalankan: `ERROR: assertion failed` di baris 14 blok d=100. Sesudah suspend di hari ke-106, `dormant_since` tidak sama dengan hari ini - 20 dan `reminder_day` tidak 20. |
| Regresi D1-sisa di fungsi baru | Lulus | `20261230140000` dipasang ulang di DB yang sama, regresi baru exit 0. |
| `deno lint` dan `deno check --frozen` | Lulus | Docker `denoland/deno:2.9.10` (versi workflow `edge-functions.yml`): lint 23 berkas exit 0, check 8 entrypoint exit 0. `deno.lock` tidak berubah. |
| Gerbang drift migrasi | Lulus | Sesudah migrasi dipindah ke kandidat, `node scripts/check-migration-drift.mjs` exit 0. |
| First-load | Sebelum 1.878.608 B mentah / 556.715 B gzip, sesudah 1.879.334 B / 556.980 B (+726 B / +265 B gzip). Penyumbangnya `finance-pro.js`, `supabase-admin.js` dan `supabase-api.js` yang dimuat awal. | `index.html` dan aset yang dirujuk `<script src>`/`<link rel=stylesheet\|preload>`, gzip level 9, satu kali ukur per build |
| Tampilan | Tidak berubah | `mk-sensitive-swal` tidak punya gaya. Catatan restore baru memakai teks Swal yang sudah ada. |
| Run Actions | Lulus | PR #117. `5b753bb`: CI & Pages 52780948840, Playwright 52780948909, Edge 52780948833, PostgreSQL 52780948927. `d74c8ae`: CI & Pages 52783250504, Playwright 52783250313, Edge 52783250543, PostgreSQL 52783250295. Semua success; runner PostgreSQL menjalankan kandidat D1-sisa dan regresinya. |
| Produksi | Terpasang sesudah merge | Migrasi `dormancy_rebase_schedule` (ledger `20261230160615`) dan `account-cleanup` v15 dari `98fffff`, izin "gassss /konoha". Verifikasi read-only dan probe dicatat di `docs/log-produksi.json`. |

## Pemulihan

- **Sebelum merge:** tutup PR. Tidak ada yang terpasang.
- **Sesudah migrasi D1-sisa terpasang:** selama `DORMANCY_ENABLED` mati dan cron dijeda, belum ada akun yang di-suspend dengan UPDATE baru. Revert dilakukan dengan migrasi baru (izin pemilik) yang berisi `create or replace` badan `advance_dormancy` dari `20261230090000_dormancy_grace.sql`, lalu manifest dan README dicatat. Akun yang terlanjur di-suspend dengan `dormant_since` dimajukan hanya mendapat jadwal yang lebih panjang, jadi tidak ada data yang hilang.
- **`account-cleanup`:** deploy ulang berkas v14 dari `0810c6c` (`index.ts`, `logic.ts`, `../_shared/supabase-key-from-env.ts`, `verify_jwt=false`). Perubahan I1 tidak bergantung pada migrasi, jadi kedua urutan aman.
- **Klien (G4-L1, G4-L2, Privasi/Syarat):** revert commit lewat PR. Pages ikut kembali. APK hanya berubah lewat PR versi lebih tinggi. Catatan: item antrean offline `{ patches, addOnly: true }` yang dibuat klien baru akan ditolak normalizer lama ("tidak valid") bila klien di-revert sebelum antrean itu terkirim. Datanya tetap ada di antrean dan peta server tidak tertimpa.
- **Urutan produksi:** migrasi, catat ledger, deploy `account-cleanup`, probe. Dormancy tetap mati sampai pemilik memutuskan secara terpisah.
