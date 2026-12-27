# Audit 083 — Gelombang 2 roadmap audit: performa, DevOps, observability (v3.28.0)

Baseline: `0837801` (main, v3.27.0 + rilis APK otomatis). Sumber: rencana 5 gelombang Konoha yang disetujui pemilik (Gate 1). @jonin mengerjakan frontend (branch `worktree-agent-a10cf26af64a52432`, 9 commit) dan @anbu backend/DevOps (`feat/v3.28-gelombang2-backend`, `27d03d4` + perbaikan review `c8d43dd`). @akatsuki meninjau keamanannya, lalu parent mengintegrasikan keduanya di `release/v3.28.0`.

## Implementasi frontend

| ID | Perubahan |
|---|---|
| PREWARM | `web/ui-shell.js`: view tersembunyi digambar satu panel per giliran, diselingi `yieldToMain` (scheduler.yield → requestIdleCallback → setTimeout 0). Panel yang sudah hangat dicatat di `warmPanels`, panel yang modulnya belum siap di `skippedPanels`; masing-masing hanya digambar ulang sesuai kebutuhan. |
| LACI-AKSI | Satu `#mkTxActions` untuk semua baris Dashboard + Histori. Di HP berupa sheet `role=dialog`/`aria-modal` dengan fokus terkurung; bisa ditutup lewat Esc, ketukan di latar, atau seret turun, lalu fokus kembali ke ⋯. Di desktop berupa bilah hover, dan ⋯ muncul saat elemen mendapat fokus keyboard. Kontrak aksi lama tetap. |
| MUAT-MALAS | Logika restore (±830 baris) dipisah ke `finance-analysis-restore.js` yang dimuat malas. `ui-zakat.js` dan `ui-feat-onboarding.js` dipindah ke LAZY_MODULES di balik proxy `web/lazy-modules.js`, yang mengecek kondisi murah dulu sebelum memuat. JS saat boot turun dari 1.047.292 ke 1.001.530 byte. |
| HISTORI-HP | Histori hanya punya scroll sendiri di ≥1024 px. Header tanggal sticky di bawah header aplikasi; tingginya diukur ResizeObserver dan disimpan di `--mk-app-header-h`. |
| KONTRAS | `text-[10px]` dinaikkan ke 11–12 px, slate-400/500 tanpa varian gelap diberi pasangan gelap, dan nada rose/brand di permukaan berwarna diganti. Audit otomatis (5 tema × terang/gelap × HP/desktop × 8 view) turun dari 546 kegagalan AA menjadi 0. Teks hiasan Press Start 2P di tema Pixel sengaja tidak diubah. |
| IKON-KATEGORI | Pemilih 48 ikon Phosphor atau satu emoji (`web/ui-category-icons.js`, dimuat malas). Data disimpan di settings key-value `categoryIcons` tanpa migrasi. Ikut dimuat di jalur awal, offline, demo, dan backup/restore, serta ikut pindah saat kategori diganti nama. |
| KODE-MATI | `renderDashboard` tidak lagi ikut menggambar Histori tersembunyi (2×50 baris per render). Duplikat grup tanggal, `buildRow`, `isCountableFlow`, `txMoreButtonHtml`, dan CSS `.mk-tx-actions` lama dihapus. |

## Implementasi backend dan DevOps

| ID | Perubahan |
|---|---|
| BACKUP | `db-backup.yml` jalan harian 04.30 WIB atau manual, memakai Environment `backup`. `pg_dump` mengambil skema public + auth, tanpa data tabel sesi/token auth, lewat `postgres:17@sha256:00bac32e…` yang dipin digest. Hasilnya dienkripsi age 1.4.0 (pin SHA-256) ke kunci publik pemilik dan kunci efemeral job. Latihan restore di Postgres sekali pakai mencocokkan hitungan baris 10 tabel. Upload artifact bersifat opt-in (`vars.BACKUP_UPLOAD_ARTIFACT`). Bila secret kosong, job tetap hijau dengan notice. |
| CLIENT-ERRORS | Tabel `client_errors` hanya bisa dibaca admin. RPC `log_client_error` (SECURITY DEFINER, `search_path=''`, khusus authenticated) dibatasi 10/menit dan 200/hari, payload maksimal 16 KB, memakai `pg_try_advisory_xact_lock`, dan menyaring PII di server. Stack hanya menyimpan baris frame. Data di-reporter `web/client-error-reporter.js` disaring di klien, dengan dedupe 10 menit dan maksimal 20 laporan per sesi. |
| CRON-WATCHDOG | `cron_watchdog_claim_alerts()` dan job `cron_watchdog` di `telegram-bot` mengirim maksimal satu alert per job per alasan per hari WIB ke chat admin. |
| RETENSI | `purge_cron_logs(14)` membersihkan `cron.job_run_details` (14 hari), `cron_job_runs` (min. 30 hari), alert, dan `client_errors` (30 hari). Dijadwalkan `mk-cron-log-retention` pukul 04.00 WIB. |
| WEBHOOK | `telegram-bot` memeriksa secret sebelum membaca body. `readJsonLimited` membatasi body 64 KB (balas 413), termasuk body chunked tanpa Content-Length. |
| DENO | `supabase/functions/deno.json` + `deno.lock`. Workflow `edge-functions.yml` menjalankan `deno lint` lalu `deno check --frozen` dengan ratchet (45 error tipe lama di baseline). Probe `check-edge-functions.mjs` dijalankan di job `verify`. |
| CI | Gitleaks disatukan menjadi satu job. `verify` memakai `if: always()` dan langsung gagal bila gitleaks tidak `success`. Grup concurrency deploy/e2e/edge-functions memakai nomor PR. Perf-gate relatif terhadap baseline runner. |
| DOKUMEN | `docs/BACKUP-DB.md`, `docs/AUTH-CONFIG.md`, `docs/EDGE-FUNCTIONS.md`, `docs/RENCANA-PINDAH-REGION-SINGAPURA.md` (rencana saja). |

## Review keamanan @akatsuki (commit `27d03d4`)

| Temuan | Severity | Status |
|---|---|---|
| F1: dump terenkripsi semua pengguna bisa diunduh dari repo publik, dan kunci privat disimpan di repo yang sama | medium | Diperbaiki: upload opt-in, kunci efemeral untuk latihan restore, Environment `backup`; `BACKUP_ENCRYPTION_PRIVATE_KEY` dihapus |
| F2: dump membawa refresh token dan sesi auth | medium | Diperbaiki: `--exclude-table-data` untuk 7 tabel auth; restore simulasi menghasilkan 0 baris `auth.sessions` |
| F3: kredensial DB diberikan ke image yang tagnya bisa berubah | low | Diperbaiki: pin digest di skrip dan service container |
| F4: baris "Nama: pesan" di stack V8 lolos dari penyaring angka | low | Diperbaiki: filter baris frame di klien dan server |
| F5: run yang dibatalkan bisa membuat `verify` di-skip (dihitung lolos) | low | Diperbaiki: `if: always()` + concurrency nomor PR (deploy, edge-functions, e2e) |
| H1–H5 | hardening | H1, H2, H4, H5 diterapkan. H3 (penampil admin wajib `textContent`) dan H6 (rencana pindah region) dicatat untuk pekerjaan berikutnya |

## Status verifikasi

| Pemeriksaan | Status |
|---|---|
| Regresi SQL di Postgres 17 (fresh-feature + upgrade-v32052), termasuk uji try-lock dua sesi | PASS (@anbu) |
| Latihan backup → enkripsi → restore end-to-end di Docker, kunci pemilik PQ dan X25519 | PASS (@anbu) |
| actionlint, shellcheck, gitleaks 8.30.1, `deno lint`, ratchet `deno check` 45/45 | PASS (@anbu) |
| E2E `v328-gelombang2.spec.js` 5/5; cek fungsional Chrome 390×844 sentuh dan 1280, terang + gelap | PASS (@jonin) |
| perf A/B CPU 6x, 5.000 transaksi: tidak ada regresi blocking; long task prewarm terbesar turun dari 1317 ke 779 ms | PASS (@jonin) |
| Suite Node penuh hasil integrasi, checkout LF, UTC + WIB | PASS (1635/1635) |
| CI PR #102: verify, E2E, Edge Functions (deno lint + ratchet), gitleaks, release migrations fresh + upgrade, wallet-ownership | PASS |
| Produksi: 3 migrasi terpasang (buku besar `20261227164650`, `20261227164718`, `20261227164740`) | PASS |
| Produksi: `telegram-bot` v40 `verify_jwt` false; POST tanpa secret 403, secret webhook salah 403, OPTIONS 204, GET 405 | PASS |
| Produksi: jadwal `mk-cron-watchdog` (tiap jam :30) dan `mk-cron-log-retention` (04.00 WIB) aktif; run pertama keduanya `ok`, watchdog 0 alarm | PASS |

## Catatan CI saat integrasi

- `edge-functions.yml`: shell bawaan Actions memakai `bash -e`, sehingga exit non-nol `deno check` menghentikan langkah sebelum ratchet sempat menilai. Exit code kini ditangkap (`|| rc=$?`).
- `tests/webauthn.test.js` 7c §1 gagal acak: tanda tangan DER P-256 sah kadang hanya 69 byte. Tes kini memeriksa struktur DER, bukan panjang 70–72 byte.

## Belum tercapai atau belum diverifikasi

- Target "tidak ada long task >50 ms" saat prewarm belum tercapai. Beberapa panel masih panjang di CPU 6x dengan 5.000 transaksi: `renderRecurring` 547 ms, `renderDashboard` 516 ms, `renderBudgeting` 447 ms. Ini masuk pekerjaan gelombang berikutnya.
- Backup belum pernah berjalan di produksi. Pemilik masih perlu membuat Environment `backup` (dibatasi ke `main`) dan mengisi `SUPABASE_DB_URL` + `BACKUP_ENCRYPTION_PUBLIC_KEY`.
- Hash age 1.4.0 dipin dari unduhan pertama (TOFU) dan belum diverifikasi dari sumber kedua.
- Laporan error belum punya sakelar opt-out sendiri; transparansinya disampaikan lewat kartu Yang Baru v3.28.0.
- Laci aksi dan header sticky belum dicoba di WebView Android fisik.
