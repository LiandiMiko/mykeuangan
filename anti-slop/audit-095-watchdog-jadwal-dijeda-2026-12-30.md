# Audit 095 · Watchdog melewati jadwal cron yang sengaja dijeda · v3.40.0 tanpa kenaikan versi

Baseline `0e7ae0370ab96a02068b011668bb0733f2641b05` (`main` sesudah PR #118, v3.40.0). Branch kerja: `fix/watchdog-jadwal-dijeda`.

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
| README Step 84 (belum terpasang), serah terima (Langkah produksi C), dan bukti per byte `telegram-bot` v45 serta `account-cleanup` v15 di log produksi. | `README.md`, `docs/SERAH-TERIMA.md`, `docs/log-produksi.json` |

Pola kandidat dipakai supaya gerbang drift tetap hijau dan aturan AGENTS "CI hijau pada commit yang dipasang" terpenuhi (sama dengan `dormancy_grace` dan `dormancy_rebase_schedule`).

## Review keamanan

Reviewer: menyusul (subagen akatsuki terpisah yang tidak menulis perubahan ini)

| Temuan | Severity | Lokasi | Status |
|---|---|---|---|
| Alarm basi palsu harian untuk job yang sengaja dijeda (`account-cleanup`). | low (kelelahan alarm, tanpa kerusakan data) | `supabase/migrations/20261230130000_fx_rates_daily.sql:92-167` | Diperbaiki di kandidat. Belum terpasang. |

Pertimbangan penulis (bukan pengganti review independen):

- Fungsi SECURITY DEFINER baru tidak menerima argumen dan hanya mengembalikan nama jadwal yang dijeda. Kolom `command` (berisi rujukan secret Vault) tidak dibaca. Tidak ada grant ke `anon` atau `authenticated`, dan skema `cron` tetap tertutup untuk peran API.
- Arah gagalnya aman: error membaca `cron.job` membuat daftar dijeda kosong, sehingga watchdog kembali ke perilaku lama (beralarm), bukan diam.
- Menjeda jadwal kini juga membungkam alarm job itu. Menjeda jadwal butuh hak pemilik database (`cron.alter_job`/`unschedule`), jadi tidak ada jalur baru bagi klien untuk membungkam alarm.

## Verifikasi

| Pemeriksaan | Status | Bukti |
|---|---|---|
| Tes statis baru | Lulus 3/3 | `node --test tests/v340-watchdog-jadwal-dijeda.test.js` |
| Runner SQL CI lokal, `fresh-feature` | Lulus | Docker `postgres:17`, 115 berkas, exit 0, termasuk regresi baru dan regresi watchdog/kurs yang diulang |
| Runner SQL CI lokal, `upgrade-v32052` | Lulus | Docker `postgres:17`, 117 berkas, exit 0 |
| Regresi baru di watchdog lama | Gagal, sesuai harapan | `20261230130000` dipasang ulang di DB yang sama: `job dijeda harus dilewati, jadwal hilang tetap dikabarkan: account-cleanup=stale,fx_rates=stale,snapshot=stale`. Kandidat dipasang lagi: lulus. |
| Suite penuh UTC | menyusul | |
| Suite penuh Asia/Jakarta | menyusul | |
| Bukti per byte Edge Function | Lulus | `telegram-bot` v45: 15/15 berkas sama dengan `850824c`. `account-cleanup` v15: 3/3 sama dengan `98fffff`. Skrip membandingkan respons mentah `get_edge_function` dengan `git show`. |
| Produksi | Tidak berubah | Hanya kueri read-only: penilaian watchdog tanpa klaim, hak `service_role` atas skema `cron`, isi `mk-fx-rates`. |

## Pemulihan

- **Sebelum merge:** tutup PR. Tidak ada yang terpasang.
- **Sesudah kandidat terpasang:** migrasi baru (izin pemilik) yang membuat ulang `cron_watchdog_claim_alerts` dari `20261230130000_fx_rates_daily.sql` lalu `drop function public.cron_jobs_paused()`. Tidak ada data yang berubah; dampaknya hanya alarm basi harian `account-cleanup` kembali.
