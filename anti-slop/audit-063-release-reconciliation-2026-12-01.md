# Audit 063 — Rekonsiliasi Rilis Security, Financial Integrity & Offline Recovery (v3.20.39)

- **Tanggal:** 1 Desember 2026 (WIB)
- **Versi:** v3.20.38 → kandidat v3.20.39 (versionCode 3020039)
- **Basis retrospektif:** `2424e3a0068b1bcb1d4481dfade838e2036599da` (PR #43, v3.20.38); main sebelum integrasi `e063bd672dd915e3898f86ecd4fd988a052e28c1` (PR #52).
- **Branch:** `audit/sprint-04b-offline-protection`, PR #53. PR #44–52 sudah merged; PR #53 terbuka saat audit disusun.
- **Status:** kandidat rilis; wajib CI pada HEAD final, baru merge. Publikasi live belum dibuktikan. Catatan ini retrospektif, bukan audit yang dikarang seolah ditulis sebelum masing-masing deploy.
- **Perintah:** pengguna, 1 Des 2026, "Gas Sprint 04C Release Reconciliation & Anti-slop Compliance. Ikuti seluruh standar repository MyKeuGuech sebelumnya. Audit PR #44–53, buat log anti-slop berdasarkan bukti aktual, selesaikan PR #53, rekonsiliasi migration, version bump, README, updates.html dan verifikasi production. Jangan lanjut ke sprint lain sebelum release ini rapi."
- **Dasar kerja:** anti-slop/audit-057, 061 dan 062; GitHub PR metadata, compare API, workflow runs/job logs, SQL history production read-only. AGENTS.md/CLAUDE.md tidak tersedia di root yang diperiksa (404); instruksi lokal lama tidak diasumsikan tersedia.

## Ringkasan

Sembilan PR telah diintegrasikan tanpa version bump terpisah. Akibatnya pengguna dan metadata masih melihat v3.20.38 meskipun source dan backend telah berubah. Rilis ini menggabungkan perubahan tersebut dengan PR #53 dan memulihkan konvensi catatan rilis. Tidak ada migration baru atau DML production pada Sprint 04C. Jangan mengulang deploy database hanya untuk menyamakan timestamp.

## Temuan forensik / akar masalah

1. **Release drift:** versi resmi package, meta, badge, dan kartu update tetap 3.20.38 setelah PR #44–52. Lockfile malah masih 3.20.8 pada metadata root; dependency tidak diubah dalam rekonsiliasi ini.
2. **Migration history:** delapan migration tambahan tercatat dengan timestamp remote berbeda. Nama dan statement lengkap cocok persis dengan delapan file lokal (lihat tabel). Step 1–36 mengikuti metode SQL Editor sebelumnya; history lama tidak direkonstruksi dengan data rekaan.
3. **PIN regression:** Application CI #227 pada `a04b3e9`: 935/936 lulus, tes `hotfix-p0-ambiguous-id.test.js` mengharapkan DEK baru walaupun PIN lama salah. Ekspektasi itu berbahaya terhadap ciphertext lama. Guard baru di applyAccountSettingsUpdate menolak sebelum perubahan profil, binding sesi atau key bila PIN lama belum diverifikasi. Tes menggantikan ekspektasi destruktif dengan bukti hash/wrap/session/DEK tetap identik, lockout tetap tercatat, dan tidak ada dialog sukses.
4. **Gap deployment:** CI PR bukan bukti publikasi Pages. Pemeriksaan GET halaman dan version.json melalui web gagal di lingkungan ini. Workflow deploy memverifikasi buildId dari artefak setelah publish; hasilnya belum ada. Telegram v31 ACTIVE, tujuh file production cocok dengan branch.
5. **Legacy queue:** kepemilikan historis tidak dibuktikan hanya dengan last-used UID. Simpan data legacy dan retired wrap; tidak klaim/sync otomatis. Arsip bukan bukti seluruh data lama dapat dipulihkan.

## Verdict per PR & bukti CI

| PR | Merge commit | Cakupan | Application / database CI pada head yang di-merge (atau kandidat sebelumnya) |
|---|---|---|---|
| #44 | a1d05c0 | Search path default wallet | [46574729474](https://github.com/LiandiMiko/mykeuangan/actions/runs/46574729474) PASS; DB workflow baru ditambah #45 |
| #45 | 79ad0b0 | Composite ownership FK, privilege, fixture runtime | [46575038971](https://github.com/LiandiMiko/mykeuangan/actions/runs/46575038971) / [46575039110](https://github.com/LiandiMiko/mykeuangan/actions/runs/46575039110) PASS |
| #46 | af9bd05 | Active-account financial RPC, trigger EXECUTE | [46594369371](https://github.com/LiandiMiko/mykeuangan/actions/runs/46594369371) / [46594369365](https://github.com/LiandiMiko/mykeuangan/actions/runs/46594369365) PASS |
| #47 | f19b9c5 | Locking dan validasi INSERT transfer | [46595420992](https://github.com/LiandiMiko/mykeuangan/actions/runs/46595420992) / [46595421046](https://github.com/LiandiMiko/mykeuangan/actions/runs/46595421046) PASS |
| #48 | 1c89c85 | Atomic recurring dan retry transaksi/transfer | [46599209768](https://github.com/LiandiMiko/mykeuangan/actions/runs/46599209768) / [46599209773](https://github.com/LiandiMiko/mykeuangan/actions/runs/46599209773) PASS |
| #49 | ea37724 | Registry idempotency empat RPC | [46600792335](https://github.com/LiandiMiko/mykeuangan/actions/runs/46600792335) / [46600792326](https://github.com/LiandiMiko/mykeuangan/actions/runs/46600792326) PASS |
| #50 | 0869a5b | Saldo bersama, presisi, pencairan | [46603272559](https://github.com/LiandiMiko/mykeuangan/actions/runs/46603272559) / [46603272651](https://github.com/LiandiMiko/mykeuangan/actions/runs/46603272651) PASS |
| #51 | 5c350b7 | Debt parity, restore atomik | [46605879894](https://github.com/LiandiMiko/mykeuangan/actions/runs/46605879894) / [46605879870](https://github.com/LiandiMiko/mykeuangan/actions/runs/46605879870) PASS |
| #52 | e063bd6 | Single-flight, auth, PWA/build | [46607836680](https://github.com/LiandiMiko/mykeuangan/actions/runs/46607836680) / [46607836629](https://github.com/LiandiMiko/mykeuangan/actions/runs/46607836629) PASS |
| #53 | belum merge saat dicatat | Queue owner, durability, PIN recovery, conflict isolation, release reconciliation | [46613212163](https://github.com/LiandiMiko/mykeuangan/actions/runs/46613212163) FAIL (935/936); [46616429312](https://github.com/LiandiMiko/mykeuangan/actions/runs/46616429312) / [46616429164](https://github.com/LiandiMiko/mykeuangan/actions/runs/46616429164) PASS pada b2138db, sebelum version bump |

CI status diverifikasi kembali via GitHub untuk tiap head PR. Tidak semua log mentah historis diperiksa ulang. PR #45 stacked di atas #44; tidak menghitung perubahan yang sama dua kali pada diff keseluruhan.

## Bukti live — pemetaan migration (read-only)

Perbandingan SQL dilakukan dengan `array_to_string(statements,E'\\n') = repo.sql` di `supabase_migrations.schema_migrations`, terhadap isi file dari GitHub. Delapan hasil exact_match=true, bukan sekadar nama sama. Remote record menyimpan satu statement string per migration.

| Step | Nama file di GitHub | Version remote | Git blob SHA | Exact |
|---|---|---|---|---|
| 37 | 20261201030000_pin_default_wallet_search_path.sql | 20261201054338 | 0f37681d7a26242edb795ccd3a2e14815cbffcca | true |
| 38 | 20261201040000_wallet_ownership_and_privileges.sql | 20261201054525 | 4d6e6ebf63f6af69974ca2317a49d1e3d26fca63 | true |
| 39 | 20261201070000_financial_rpc_active_account.sql | 20261201065842 | 566a4cb5c821e8b98814ace616f60d4c2497985e | true |
| 40 | 20261201100000_financial_insert_locking.sql | 20261201072353 | 4303f9e4feba6d9be5933152b7f676e5b61853bd | true |
| 41 | 20261201110000_atomic_recurring.sql | 20261201073418 | 23d8eb5efdd6ae8ef969c2ec18c91bff88b86060 | true |
| 42 | 20261201120000_financial_rpc_idempotency.sql | 20261201074919 | 8f8ffc8476e1259ce9cca165bfe28dfa0dc408f1 | true |
| 43 | 20261201130000_financial_balance_precision.sql | 20261201081046 | 3fd6bb77d0276758d68e542c72270596efd1fbbe | true |
| 44 | 20261201140000_restore_integrity.sql | 20261201082114 | fb09b015f096d8537d605a7b9055b327d4e7709f | true |

**Keputusan:** tidak rename file yang sudah dirujuk tes/README, tidak migration repair tanpa baseline terverifikasi, tidak db push. Mapping ini adalah rekonsiliasi dokumentasi + bukti statement, bukan klaim history CLI sepenuhnya sinkron atau bahwa semua function runtime identik. Telegram `telegram-bot` v31 ACTIVE; index/core/wallets/ai/planning/commands/jobs .ts cocok byte-per-byte dengan branch.

## Perubahan yang diterapkan

- PR #44–47: search path pinned, composite FK wallet + owner, privilege non-DML dicabut, guard akun aktif, lock INSERT, validasi saldo sumber. Tetap ada batas UPDATE/DELETE.
- PR #48–51: recurring per bulan atomik, UUID sebelum retry, gateway idempotency privat, helper saldo bersama, nominal dua desimal, quantity 12, restore ID stabil + marker recurring, tanpa fallback sequential. Registry tidak termasuk backup JSON; model realized P/L belum dibuat.
- PR #52–53: guard flush sebelum await, Web Locks bila tersedia, auth fail-closed, build hash dari modul/vendor, cache terisolasi, journal owner-scoped/IDB v4, tombstone/reconciliation, JWT subject guard, PIN archive, parked conflict scope. Risiko legacy client dan browser tanpa Web Locks tetap terbuka.
- Sprint 04C: commit f4821fc dan b2138db memperbaiki guard PIN dan tes regresi. Bump metadata package + lockfile (hanya versi root), Index.html, README, updates.html dan empat pin tes. Kartu 3.20.38 dipindah ke details; isi lama tidak ditulis ulang. 59 → 60 kartu (dihitung dari atribut). Nama APK contoh README diperbarui. CI eksplisit UTC + Asia/Jakarta. Tes release-reconciliation memeriksa keselarasan metadata, jumlah kartu, sejarah rilis dan mapping audit.
- File yang tidak disentuh: web/config.js, dokumen anti-slop terdahulu, tema/style, migration lama, Edge Function lain, histori pengguna. Tidak ada penghapusan antrean produksi otomatis.

## Catatan migrasi pengguna / rollback

- Pengguna versi lama tidak perlu uninstall untuk versionCode yang lebih tinggi, tetapi signature APK perlu dibuktikan pada artefak Android. Jangan hapus data browser, IDB, retired PIN wrap atau tombstone untuk memperbaiki sync.
- IDB v4 adalah upgrade lokal additive; downgrade ke versi lama belum aman/teruji (versi schema lebih tinggi). Jangan rollback dengan menghapus DB lokal. Pemulihan legacy belum memiliki UI lengkap.
- Database sudah memiliki migration 37–44; rollback backend bukan bagian rilis ini. Jangan membatalkan migration dengan DML atau menonaktifkan constraint. Bila publikasi gagal, pertahankan data dan investigasi artefak.
- No automated demo-account writes pada turn ini: tidak ada perubahan server baru; fixture CI sintetis tidak menggantikan probe dua akun nyata. Tidak ada hasil backup/restore penuh yang diklaim.

## Verifikasi

- PR #53 commit b2138dba1bf19d8261edaba8765a1dfbe720e44c: Application #228 936 tes, 936 pass, 0 fail; smoke 568 KB, v3.20.38/3020038; Database #39 PASS. Bukti ini **bukan** persetujuan untuk kandidat v3.20.39.
- Final release gate: CI syntax, full suite UTC + WIB, build, smoke, synthetic PostgreSQL dan verifikasi publish buildId setelah merge. Lihat [PR #53](https://github.com/LiandiMiko/mykeuangan/pull/53) untuk status head final. Tidak mengisi angka test hasil kandidat sebelum log tersedia.
- Konoha/AI detector: tidak dijalankan; tidak ada skor yang dikarang.
- QA Android fisik, E2E production dan live Pages: belum diverifikasi.

## Cakupan / Change Log per file

Snapshot compare API `2424e3a...92b3918`: 84 file, +4057/−602, 173 commit terlapor. Snapshot diambil sebelum dokumen ini ditambahkan, bukan statistik final merge.

| File | Diff | Status |
|---|---|---|
| `.github/workflows/database-regression.yml` | +49/−0 | added |
| `.github/workflows/deploy.yml` | +33/−2 | modified |
| `README.md` | +79/−7 | modified |
| `build.mjs` | +12/−1 | modified |
| `db/002_wallets.sql` | +1/−0 | modified |
| `package-lock.json` | +2/−2 | modified |
| `package.json` | +1/−1 | modified |
| `src/Index.html` | +2/−2 | modified |
| `src/updates.html` | +58/−9 | modified |
| `supabase/functions/telegram-bot/core.ts` | +2/−2 | modified |
| `supabase/functions/telegram-bot/jobs.ts` | +6/−15 | modified |
| `supabase/migrations/20261201030000_pin_default_wallet_search_path.sql` | +7/−0 | added |
| `supabase/migrations/20261201040000_wallet_ownership_and_privileges.sql` | +36/−0 | added |
| `supabase/migrations/20261201070000_financial_rpc_active_account.sql` | +521/−0 | added |
| `supabase/migrations/20261201100000_financial_insert_locking.sql` | +101/−0 | added |
| `supabase/migrations/20261201110000_atomic_recurring.sql` | +81/−0 | added |
| `supabase/migrations/20261201120000_financial_rpc_idempotency.sql` | +72/−0 | added |
| `supabase/migrations/20261201130000_financial_balance_precision.sql` | +503/−0 | added |
| `supabase/migrations/20261201140000_restore_integrity.sql` | +355/−0 | added |
| `tests/android-m3-ui.test.js` | +1/−1 | modified |
| `tests/audit-default-wallet-search-path.test.js` | +19/−0 | added |
| `tests/financial-precision.test.js` | +53/−0 | added |
| `tests/hotfix-bug2-asset-on-conflict.test.js` | +2/−2 | modified |
| `tests/hotfix-bug4-delete-history.test.js` | +3/−1 | modified |
| `tests/hotfix-p0-ambiguous-id.test.js` | +19/−32 | modified |
| `tests/i18n-build.test.js` | +0/−1 | modified |
| `tests/logout-offline-guard.test.js` | +9/−8 | modified |
| `tests/offline-ownership-durability.test.js` | +146/−0 | added |
| `tests/optimistic-locking.test.js` | +5/−3 | modified |
| `tests/pin-encryption-gating.test.js` | +26/−27 | modified |
| `tests/pro-web-ui.test.js` | +10/−7 | modified |
| `tests/release-reconciliation.test.js` | +27/−0 | added |
| `tests/restore-integrity.test.js` | +33/−0 | added |
| `tests/sprint1-db-hardening.test.js` | +2/−2 | modified |
| `tests/sprint1-isolasi-dokumen.test.js` | +19/−3 | modified |
| `tests/sprint1-wallet-balance-checks.test.js` | +12/−19 | modified |
| `tests/sql/atomic-recurring-concurrency.sh` | +46/−0 | added |
| `tests/sql/atomic-recurring-fixture.sql` | +19/−0 | added |
| `tests/sql/atomic-recurring-regression.sql` | +65/−0 | added |
| `tests/sql/financial-idempotency-concurrency.sh` | +45/−0 | added |
| `tests/sql/financial-idempotency-fixture.sql` | +7/−0 | added |
| `tests/sql/financial-idempotency-regression.sql` | +63/−0 | added |
| `tests/sql/financial-insert-concurrency.sh` | +56/−0 | added |
| `tests/sql/financial-insert-fixture.sql` | +14/−0 | added |
| `tests/sql/financial-insert-regression.sql` | +41/−0 | added |
| `tests/sql/financial-precision-fixture.sql` | +11/−0 | added |
| `tests/sql/financial-precision-regression.sql` | +67/−0 | added |
| `tests/sql/financial-rpc-fixture.sql` | +33/−0 | added |
| `tests/sql/financial-rpc-regression.sql` | +48/−0 | added |
| `tests/sql/restore-integrity-fixture.sql` | +22/−0 | added |
| `tests/sql/restore-integrity-regression.sql` | +53/−0 | added |
| `tests/sql/wallet-ownership-fixture.sql` | +34/−0 | added |
| `tests/sql/wallet-ownership-regression.sql` | +69/−0 | added |
| `tests/standalone-google-delete-account.test.js` | +2/−2 | modified |
| `tests/tema-pixel-grafik-8bit.test.js` | +2/−2 | modified |
| `tests/wave-v320-upgrades.test.js` | +1/−1 | modified |
| `tests/wave2-cron.test.js` | +1/−1 | modified |
| `tests/wave2-idempotency.test.js` | +92/−2 | modified |
| `tests/wave2-sessions.test.js` | +1/−0 | modified |
| `tests/wave3-auth-profile.test.js` | +74/−0 | modified |
| `tests/wave3-restore-transfer.test.js` | +4/−2 | modified |
| `tests/wave4-low-hardening.test.js` | +38/−0 | modified |
| `tests/wave5-build-reproducibility.test.js` | +15/−0 | modified |
| `tests/wave5-execution-tests.test.js` | +44/−4 | modified |
| `web/delete-account.html` | +45/−65 | modified |
| `web/finance-analysis-backup.js` | +13/−11 | modified |
| `web/finance-analysis-core.js` | +34/−32 | modified |
| `web/supabase-auth.js` | +128/−47 | modified |
| `web/supabase-core.js` | +31/−7 | modified |
| `web/supabase-planning.js` | +20/−3 | modified |
| `web/supabase-portfolio.js` | +18/−5 | modified |
| `web/sw.js` | +13/−7 | modified |
| `web/sync-conflict.js` | +23/−11 | modified |
| `web/ui-asset-ops.js` | +20/−16 | modified |
| `web/ui-dashboard.js` | +10/−2 | modified |
| `web/ui-debts.js` | +8/−10 | modified |
| `web/ui-feat-account.js` | +61/−10 | modified |
| `web/ui-feat-backup.js` | +8/−79 | modified |
| `web/ui-feat-cache.js` | +1/−1 | modified |
| `web/ui-feat-modals.js` | +2/−2 | modified |
| `web/ui-feat-offline.js` | +328/−96 | modified |
| `web/ui-feat-recurring.js` | +10/−22 | modified |
| `web/ui-feat-updates.js` | +6/−13 | modified |
| `web/ui-wallets.js` | +4/−2 | modified |
| `anti-slop/audit-063-release-reconciliation-2026-12-01.md` | dokumen ini | baru |

## Catatan verifikasi integrasi (susulan)

- Kandidat a3902a9: Application CI #239 ([46617369915](https://github.com/LiandiMiko/mykeuangan/actions/runs/46617369915)) UTC 937/938; gagal pada tes release-reconciliation baru yang menghitung hanya 5 kartu ber-ID, padahal 60 kartu tersedia (55 kartu historis tidak punya ID). Database #50 ([46617369894](https://github.com/LiandiMiko/mykeuangan/actions/runs/46617369894)) PASS, termasuk semua skenario concurrency dan restore. WIB dan build belum dijalankan pada run gagal itu.
- Tes diperbaiki menghitung elemen article/details dengan atribut data-release-card, bukan mengubah kartu historis. CI ulang wajib.
- Pemeriksaan production read-only: 343 transaksi, 17 dompet, 8 transfer, 1 aset, 1 recurring, 1 target, 40 asset_value_history; 0 tabel public tanpa RLS, 0 mismatch owner transaksi/transfer. Ini snapshot saat audit, bukan checksum before/after; perubahan riwayat aset sejak sprint sebelumnya tidak diatribusikan pada perubahan kode. Tidak ada write production dalam sprint ini.
- Build publication: konektor workflow hanya menampilkan run pull_request. Verifikasi langsung version.json dan halaman Pages belum berhasil. Jangan menyatakan publish berhasil sebelum bukti live tersedia.

## Yang masih terbuka / batas jujur

FIN-003/004 UPDATE/DELETE, FIN-008 legacy client, FIN-009 saldo awal negatif, FIN-010 pokok/bunga, FIN-012 disaster recovery; REL-001 manual legacy recovery, REL-003 retention tombstone dan browser nyata, REL-008 publikasi, REL-009 session recovery penuh. Audit keamanan leaked-password setting dan performance advisor belum selesai. Jangan menganggap seluruh roadmap selesai atau rilis production terverifikasi hanya karena merge.
