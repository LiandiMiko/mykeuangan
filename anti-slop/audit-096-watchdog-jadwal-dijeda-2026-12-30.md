# Audit 096 · Watchdog melewati jadwal cron yang sengaja dijeda · v3.41.0 tanpa kenaikan versi

**Rekonsiliasi 31 Desember 2026.** Step 85 terpasang (ledger 20261231083622). Bot v47 aktif dari a187d12 sesudah verifikasi Pages. Log produksi memuat izin dan hasil pemeriksaan. Status kandidat di catatan awal bersifat historis.


Baseline awal `0e7ae0370ab96a02068b011668bb0733f2641b05` (`main` sesudah PR #118, v3.40.0). Branch kerja `fix/watchdog-jadwal-dijeda` kemudian digabung dengan `main` `953aa21` (v3.41.0, Gelombang 5 dan v3.40.1 dari PR #116, #119, #121). Nomor 095 sudah dipakai catatan arsip utang, jadi catatan ini memakai 096; README memakai Step 85.

Watchdog cron (v3.28, `cron_watchdog_claim_alerts`) menilai setiap job dari `cron_job_runs`. Cron `mk-account-cleanup` sengaja dijeda pemilik, jadi `account-cleanup` tidak pernah punya run sukses dan dinilai basi setiap hari. Admin menerima alarm palsu tiap 00.30 WIB (tercatat dua kali di `cron_alert_deliveries`, terakhir 29 Desember 17.30 UTC). Alarm yang selalu palsu melatih admin mengabaikan alarm yang benar.

Temuan ini muncul saat penilaian ulang read-only watchdog sesudah aktivasi kurs 30 Desember: logika watchdog dijalankan tanpa klaim, `fx_rates` sehat, `account-cleanup` basi karena dijeda.

Yang **tidak** dilakukan di branch ini: memasang migrasi, men-deploy Edge Function, mengubah cron, menyalakan `DORMANCY_ENABLED`.

## Implementasi

| Perubahan | Berkas |
|---|---|
| Kandidat migrasi. `public.cron_jobs_paused()`: nama jadwal pg_cron yang ada tetapi `active = false`. SECURITY DEFINER karena `service_role` (pemanggil watchdog lewat RPC) tidak punya USAGE pada skema `cron` (dicek di produksi: `has_schema_privilege('service_role','cron','usage') = false`). Hanya membaca `jobname`, tidak pernah `command`. `search_path` kosong. EXECUTE hanya `service_role`. Skema `cron` tidak ada atau tidak terbaca = hasil kosong, jadi watchdog tetap beralarm. | `tests/sql/candidate-watchdog-skip-paused.sql` |
| Kandidat migrasi. `cron_watchdog_claim_alerts()` dibuat ulang: daftar job membawa nama jadwal pg_cron (`mk-*`), dan CTE `state` melewati job yang jadwalnya dijeda. Jadwal yang hilang tetap dinilai, jadi kasus seperti kurs sebelum dijadwalkan tetap memicu alarm. Selain dua hal itu badannya sama persis dengan `20261230130000_fx_rates_daily.sql`. Tetap SECURITY INVOKER. | `tests/sql/candidate-watchdog-skip-paused.sql` |
| Regresi SQL: hak akses, hasil kosong tanpa skema `cron`, stub `cron.job` (di-rollback) dengan job dijeda, jadwal hilang, baris `jobname` null dan kolom `command` berisi teks rahasia, lalu job diaktifkan lagi dan job dijeda yang gagal. | `tests/sql/watchdog-skip-paused-regression.sql` |
| Runner SQL CI memasang kandidat sesudah semua migrasi, lalu mengulang regresi watchdog lama, regresi kurs, dan regresi baru. Regresi kurs menerima baris daftar job yang membawa nama jadwal. | `tests/sql/ci-run-release-migrations.sh`, `tests/sql/fx-rates-daily-regression.sql` |
| Tes statis: kandidat ada di tepat satu tempat, helper sempit dan hanya membaca, setiap nama jadwal benar-benar ada di `supabase/schedule.sql`, dan badan watchdog sama dengan versi terpasang bila dua perubahan dikembalikan. Baseline mengunci berkas tes baru. | `tests/v340-watchdog-jadwal-dijeda.test.js`, `tests/guardrail-baseline.json` |
| README Step 85 (belum terpasang), serah terima (Langkah produksi C), dan bukti per byte `telegram-bot` v45 serta `account-cleanup` v15 di log produksi. | `README.md`, `docs/SERAH-TERIMA.md`, `docs/log-produksi.json` |

Pola kandidat dipakai supaya gerbang drift tetap hijau dan aturan AGENTS "CI hijau pada commit yang dipasang" terpenuhi (sama dengan `dormancy_grace` dan `dormancy_rebase_schedule`).

## Review keamanan

Reviewer: Claude akatsuki (subagen terpisah yang tidak menulis perubahan ini), review delta `0e7ae03..cb19ccc`

| Temuan | Severity | Lokasi | Status |
|---|---|---|---|
| Alarm basi palsu harian untuk job yang sengaja dijeda (`account-cleanup`). | low (kelelahan alarm, tanpa kerusakan data) | `supabase/migrations/20261230130000_fx_rates_daily.sql:92-167` | Diperbaiki di kandidat. Belum terpasang. |
| F1 (review): penyaring hanya melihat `jobname`. Peran yang punya USAGE skema `cron` dan `alter_job` bisa membuat jadwal tiruan bernama `mk-snapshot` lalu menjedanya, sehingga alarm `snapshot` senyap. | info (bersyarat; prasyaratnya tidak ada di produksi) | `tests/sql/candidate-watchdog-skip-paused.sql:40-42` (sebelum perbaikan) | Diperbaiki: nama yang juga punya jadwal aktif tidak dianggap dijeda, hasil `distinct`. Regresi menambah jadwal tiruan dan duplikat. |
| F2 (review): tes hanya memeriksa keberadaan nama `mk-*`, sehingga mutan yang menukar `recurring` dan `snapshot` lolos. | low | `tests/v340-watchdog-jadwal-dijeda.test.js:65-66,72` (sebelum perbaikan) | Diperbaiki: pasangan job, ambang dan jadwal dikunci per baris. |
| F3 (review): alasan "butuh hak pemilik database" kurang tepat; penghalang sebenarnya adalah USAGE skema `cron`. | info (dokumen) | catatan ini | Diperbaiki di pertimbangan di bawah. |

Review delta menyimpulkan aman di-merge. Reviewer menguji kandidat terhadap pg_cron 1.6 asli: `service_role` membaca `cron.job` langsung ditolak (`permission denied for schema cron`), lewat fungsi mendapat `mk-account-cleanup`, dan watchdog tidak mengklaim alarm. Pemetaan nama job dicek terhadap penulis `cron_job_runs` (`jobs.ts`, `account-cleanup/index.ts`, fungsi purge SQL). Asumsi reviewer dicek read-only di produksi 31 Desember: `postgres` BYPASSRLS, `anon`/`authenticated`/`service_role` tanpa USAGE skema `cron`, `service_role` tanpa EXECUTE `cron.alter_job`, semua jadwal milik `postgres`, tanpa nama ganda.

Pertimbangan penulis:

- Fungsi SECURITY DEFINER baru tidak menerima argumen dan hanya mengembalikan nama jadwal yang dijeda. Kolom `command` (berisi rujukan secret Vault) tidak dibaca. Tidak ada grant ke `anon` atau `authenticated`, dan skema `cron` tetap tertutup untuk peran API.
- Arah gagalnya aman: error membaca `cron.job` membuat daftar dijeda kosong, sehingga watchdog kembali ke perilaku lama (beralarm), bukan diam.
- Menjeda jadwal kini juga membungkam alarm job itu. Peran API (`anon`, `authenticated`, `service_role`) tidak punya USAGE skema `cron`, dan menjeda butuh `cron.alter_job`/`cron.schedule_in_database` yang tidak terbuka untuk PUBLIC. Jangan memberi USAGE skema `cron` ke peran API: `cron.schedule`/`cron.unschedule` terbuka untuk PUBLIC di pg_cron 1.6, jadi USAGE adalah satu-satunya penghalang.

## Verifikasi

| Pemeriksaan | Status | Bukti |
|---|---|---|
| Tes statis baru | Lulus 3/3 (24 assert) | `node --test tests/v340-watchdog-jadwal-dijeda.test.js` |
| Runner SQL CI lokal, `fresh-feature` | Lulus | Docker `postgres:17` di `cb19ccc` dan `52aad19`, 115 berkas, exit 0, termasuk regresi baru dan regresi watchdog/kurs yang diulang |
| Runner SQL CI lokal, `upgrade-v32052` | Lulus | Docker `postgres:17` di `cb19ccc` dan `52aad19`, 117 berkas, exit 0 |
| Regresi baru di helper tanpa F1 | Gagal, sesuai harapan | Kandidat `cb19ccc` dipasang: `cron_jobs_paused harus hanya mk-account-cleanup (sekali, tanpa mk-snapshot tiruan), dapat mk-account-cleanup,mk-account-cleanup,mk-snapshot`. Kandidat `52aad19`: lulus. |
| Mutan tukar pasangan `recurring`/`snapshot` | Tertangkap | Tes statis gagal 1/3 (`recurring dipetakan ke mk-recurring`), lulus lagi sesudah mutan dikembalikan. |
| Regresi baru di watchdog lama | Gagal, sesuai harapan | `20261230130000` dipasang ulang di DB yang sama: `job dijeda harus dilewati, jadwal hilang tetap dikabarkan: account-cleanup=stale,fx_rates=stale,snapshot=stale`. Kandidat dipasang lagi: lulus. |
| Suite penuh UTC sesudah merge v3.41.0 | UTC 1.913/1.913 lulus | `899ca43` (branch digabung dengan `main` `953aa21`), checkout LF baru, gerbang drift exit 0 (84 migrasi). |
| Suite penuh Asia/Jakarta sesudah merge v3.41.0 | Asia/Jakarta 1.913/1.913 lulus | Sama dengan baris di atas. |
| Runner SQL CI lokal sesudah merge v3.41.0 | Lulus | `git archive 899ca43`, Docker `postgres:17`: `fresh-feature` 117 berkas dan `upgrade-v32052` 119 berkas, exit 0, termasuk `debt_archive` dan regresi watchdog baru. |
| Suite penuh UTC sebelum merge | UTC 1.907/1.907 lulus | `52aad19` (sesudah perbaikan review), checkout LF baru, gerbang drift exit 0. Sebelum perbaikan review (`cb19ccc`) juga 1.907/1.907. |
| Suite penuh Asia/Jakarta sebelum merge | Asia/Jakarta 1.907/1.907 lulus | Sama dengan baris UTC sebelum merge. |
| Bukti per byte Edge Function | Lulus | `telegram-bot` v45: 15/15 berkas sama dengan `850824c`. `account-cleanup` v15: 3/3 sama dengan `98fffff`. Skrip membandingkan respons mentah `get_edge_function` dengan `git show`. Sesudahnya sesi lain men-deploy `telegram-bot` v46 dari `8a9a3d0` (Gelombang 5, tercatat di log produksi); v46 tidak dibandingkan di catatan ini. |
| Produksi | Tidak berubah | Hanya kueri read-only: penilaian watchdog tanpa klaim, hak `service_role` atas skema `cron`, isi `mk-fx-rates`. |

## Pemulihan

- **Sebelum merge:** tutup PR. Tidak ada yang terpasang.
- **Sesudah kandidat terpasang:** migrasi baru (izin pemilik) yang membuat ulang `cron_watchdog_claim_alerts` dari `20261230130000_fx_rates_daily.sql` lalu `drop function public.cron_jobs_paused()`. Tidak ada data yang berubah; dampaknya hanya alarm basi harian `account-cleanup` kembali.
