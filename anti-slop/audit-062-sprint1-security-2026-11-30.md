# Audit 062 — Sprint 1 Security Lockdown (v3.20.34 → v3.20.35)

> **DRAF — 30 Nov 2026 ~22:05 WIB. Belum final.** Bagian item 2 (matriks isolasi dua akun) menunggu probe run 7 (diluncurkan 23:00 WIB, dicek 23:50 WIB — run 6 mati di tengah jalan, lihat § Item 2). QA visual sudah dikerjakan (retry 22:00 WIB — lihat § QA visual di bawah). Isi lain sudah terverifikasi dan tidak akan berubah kecuali ada temuan baru dari run 7. Dokumen ini difinalkan di integrasi akhir bersama bump v3.20.35.

- **Tanggal:** 30 November 2026 (WIB)
- **Versi:** v3.20.34 → v3.20.35 (bump di integrasi akhir; PR #35/#36/#37 tidak mengubah versi)
- **PR:** #35 (Tim C — dokumen + probe, MERGED 18:23 WIB, `cd2b6e6`), #36 (Tim B — item 6, MERGED 19:00 WIB, `cebf35d`), #37 (Tim A — item 3/4/5/7/8, MERGED 20:05 WIB, `9df97fd`)
- **Status:** Ketiga PR MERGED; origin/main kini `9df97fd`. Item 1–8 SELESAI kecuali item 2 (isolasi dua akun) yang menunggu matriks run 6.
- **Perintah:** Liandi, 30 Nov ~16:30 WIB, "Gas" — MyKeuGuech diperlakukan sebagai produk SaaS multi-tenant yang menyimpan data finansial sensitif (patokan: tenant isolation, financial integrity, defense in depth). Sprint 1 = 8 item P0/P1. Otorisasi git eksplisit 16:38 WIB, verbatim: "Ya, lanjutkan: buat worktree dari origin/main dan kerjakan git di repo mykeuangan untuk Sprint 1."
- **Dasar kerja:** laporan verifikasi baca-saja `~/workspace/sprint1-verify/VERIFIKASI-SPRINT1.md` (30 Nov ~16:31–17:00 WIB) + bukti mentah di `~/workspace/sprint1-verify/raw/`. Verifikasi itu menemukan auditor eksternal SALAH pada item 4 (Wave 3 justru MEMBUAT policy INSERT history) dan item 6 sebagian — semua temuan itu ditutup di Sprint 1 ini.
- **Koordinasi versi:** Sprint 1 UX (PR #34, v3.20.34, `22d18b7`) merge duluan; Sprint 1 Keamanan mengambil v3.20.35. PR #35 docs-only tanpa bump; PR #36 dan #37 juga tanpa bump (migrasi + edge function sudah live sebelum merge — lihat § Bukti live).

## Ringkasan

Sprint 1 Security Lockdown menutup **5 lubang nyata** di produksi (item 4, 5-sebagian, 6-sebagian, 7, 8) dan membuktikan **3 hal sudah aman** (item 1, item 2-RLS, item 6-transfer). Setelah Sprint 1: keempat RPC penulis history (`create_asset_with_expense`, `top_up_asset`, `liquidate_asset`, `contribute_to_goal`) adalah **SECURITY DEFINER** dengan badan Tim B (cek saldo + lock `FOR UPDATE`); INSERT langsung ke `asset_value_history` / `financial_goal_history` **ditolak (403)**; hash-chain audit log **terserialisasi** (advisory lock + kolom monotonik `seq`); `admin_log_action()` dan `admin_revoke_user_sessions()` **memvalidasi actor admin aktif**; grant PUBLIC dipersempit; 7 tabel tanpa policy mendapat **deny-all eksplisit**; edge function `admin-password` **v8** + `admin-user-ops` **v9** (audit gagal = 500 di keduanya). **Tidak ada perubahan perilaku bisnis** selain penutupan lubang; satu-satunya admin aktif (lisandi.miko24@gmail.com) tidak disentuh dan tidak berisiko terkunci. Migrasi repo 32 → **35 file** (Step 33 Tim B, Step 34 Tim A, Step 35 susulan integrasi). **Yang belum terbukti: isolasi dua akun (item 2)** — probe run 5 gagal di signup (rate-limit email), run 6 dijadwalkan 21:00 WIB dengan skrip yang sudah diperbaiki (alamat baru per percobaan).

## Verdict per item

| Item | Sebelum | Sesudah | Bukti |
|---|---|---|---|
| 1 — Admin bootstrap terkontrol | SUDAH-AMAN | SUDAH-AMAN (tidak disentuh) | `handle_new_user()` produksi hardcode `role='user'`; satu-satunya admin lisandi.miko24@gmail.com; 7 akun nyata |
| 2 — RLS + isolasi 2 akun | RLS 26/26 aktif; isolasi BELUM terbukti | RLS terbukti; **isolasi MENUNGGU matriks run 6** | RLS probe 11/11 tabel (Fondasi); deny-all 7 eksplisit (PR #37); matriks → § Item 2 (TBD) |
| 3 — Audit semua tabel + history | 7 tabel tanpa policy (deny-all implisit) | SELESAI — deny-all eksplisit + inventaris dokumen | PR #35 (README pohon migrasi 11→32, `supabase/README.md` bootstrap-guard) + PR #37 §7 (7 policy `USING (false)`) |
| 4 — Cabut INSERT langsung history | BERLUBANG (policy INSERT + GRANT dari Wave 3) | DIPERBAIKI | PR #37 §1–§2: ALTER 4 RPC → definer, drop policy INSERT + REVOKE INSERT; probe: INSERT langsung 403; live: policy INSERT = 0 |
| 5 — SECURITY DEFINER + EXECUTE | PARSIAL (`admin_revoke_user_sessions` tanpa cek; grant PUBLIC; `telegram_otp_pepper` tanpa guard) | DIPERBAIKI | PR #37 §5–§6: revoke baru `(uuid, uuid)` + validasi actor; PUBLIC dipersempit; guard test pepper; `purge_*`/`consume_*` tetap service_role-only (terdokumentasi, dampak rendah) |
| 6 — Transfer/pembelian paralel | Transfer AMAN; pembelian/top-up/goal/restore BERLUBANG | DIPERBAIKI | PR #36: `wallet_balance_locked()` + FOR UPDATE; probe paralel R1–R4/S1–S6 PASS; saldo tidak pernah negatif; live `pg_get_functiondef` terverifikasi |
| 7 — Serialisasi hash-chain | BERLUBANG (baca entri terakhir tanpa lock — rantai bisa bercabang) | DIPERBAIKI | PR #37 §3: `pg_advisory_xact_lock(20261128,7)` + kolom `seq`; konkurensi sebelum 2,0 dtk → sesudah 25,0 dtk (terblokir sampai rollback); rantai utuh (`verify` = NULL) |
| 8 — Validasi actor di audit | BERLUBANG (service_role percaya `p_actor_user_id` mentah) | DIPERBAIKI | PR #37 §4: cek `profiles role='admin' AND status='active'`, email dari profiles; kebijakan gagal audit disatukan = 500 di kedua edge function (pesan jujur: mutasi sudah ter-commit) |

## Item 2 — Isolasi dua akun (TBD — menunggu run 6)

> **Status saat draf ini ditulis: BELUM TERBUKTI.** Probe run 5 (18:21 WIB) gagal total di signup: `over_email_send_rate_limit` 16/16 percobaan 429 pada satu alamat — tidak ada satu pun tes isolasi yang jalan. Matriks run 5 (`matrix.md`/`matrix.json`) dilampirkan sebagai komentar PR #35.
>
> **Run 6 (21:00 WIB) MATI di tengah jalan — tanpa matriks.** Proses detached (nohup) mati diam-diam ~2 menit setelah peluncuran, dalam jeda tidur 5 menit setelah percobaan signup pertama akun B kena 429. Akun A sempat dibuat + dikonfirmasi (`bfnwjino@guerrillamailblock.com`, uid `06c64370-...`) lalu jadi yatim — dibersihkan parent via `delete from auth.users` (semua FK tabel user CASCADE; verifikasi: `total_profiles` kembali 7, 0 baris tersisa). Akun B tidak jadi dibuat. Penyebab kematian: proses detached ikut mati saat eksekusi cron peluncurnya berakhir (pelajaran: pekerjaan panjang harus sinkron di dalam eksekusi cron, bukan nohup — skill `persistent_background_work`).
>
> **Temuan limiter (Tim A, 19:50 WIB):** limiter bersifat **PER-ALAMAT** — alamat segar langsung HTTP 200 di menit yang sama sementara alamat lama terus 429. Skrip probe isolasi diperbaiki (alamat baru per percobaan signup — di-commit ke PR #37 + disalin ke worktree Tim C). **Run 7: luncurkan 23:00 WIB (SINKRON, foreground), cek 23:50 WIB (keduanya cron diam).** Isi bagian ini dengan verdict run 7 saat finalisasi: jumlah PASS/FAIL/KNOWN-HOLE (item 4 tercatat KNOWN-HOLE dan tidak menggagalkan run) + tautan matriks.
>
> Bila run 7 juga gagal, catat jujur di sini: item 2 TETAP BELUM TERBUKTI dan masuk laporan akhir sebagai item terbuka.

## Cakupan (diff vs `origin/main` `22d18b7` — PR #35 + #36 + #37)

| File / grup | Isi |
|---|---|
| `supabase/migrations/20261130120000_sprint1_db_hardening.sql` (BARU, PR #37) | §1 ALTER 4 RPC → definer (tanpa salin badan); §2 drop policy INSERT + REVOKE INSERT history; §3 kolom `seq` + advisory lock + tulis ulang chain/verify; §4 tulis ulang `admin_log_action`; §5 drop + tulis ulang `admin_revoke_user_sessions(uuid, uuid)`; §6 revoke PUBLIC `handle_new_user` + `admin_unlink_user_telegram`; §7 7 policy deny-all; §8 guard fail-closed. Deploy pertama GAGAL + rollback utuh (backfill `seq` ditolak trigger append-only); diperbaiki (disable trigger transaksional saat backfill), deploy kedua SUKSES. Sudah diterapkan ke produksi sebelum merge. |
| `supabase/migrations/20261130180000_sprint1_wallet_balance_checks.sql` (BARU, PR #36) | Helper `wallet_balance_locked()` (lock `FOR UPDATE` + cek kepemilikan); cek saldo sebelum mutasi di `create_asset_with_expense`/`top_up_asset`/`contribute_to_goal`; `liquidate_asset` lock naik ke FOR UPDATE; `restore_backup` kunci semua dompet (id menaik) sebelum insert. Transfer tidak diubah. Sudah diterapkan ke produksi sebelum merge. |
| `supabase/migrations/20261130200000_sprint1_security_definer_reapply.sql` (BARU, PR #37, integrasi parent) | 4 baris ALTER yang sama dengan §1 migrasi Tim A + guard fail-closed. Alasan: file Tim B (`180000`) mendefinisikan ulang RPC sebagai `security invoker` — deploy segar dari repo (120000 lalu 180000) akan mengakhiri RPC sebagai invoker sementara policy INSERT sudah dicabut. Idempotent; sudah diterapkan ke produksi (no-op, guard lolos). |
| `supabase/functions/admin-password/index.ts` (PR #37) | `revokeUserSessions` meneruskan `p_actor_user_id` → deploy **v8** |
| `supabase/functions/admin-user-ops/index.ts` (PR #37) | `logAdminAction` mengembalikan error; 3 call site 500 bila audit gagal → deploy **v9** |
| `README.md` | Pohon migrasi 32 → **35 file**; Step 33 (Tim B, cek saldo), Step 34 (Tim A, hardening), Step 35 (susulan definer) |
| `supabase/README.md` (PR #35) | Inventaris bootstrap-guard (dari Tim C) |
| `scripts/probe-sprint1-isolasi-dua-akun.mjs` (PR #35 + perbaikan PR #37) | Probe matriks isolasi 2 akun; perbaikan: alamat baru per percobaan signup (limiter per-alamat) |
| `scripts/probe-sprint1a-db-hardening.mjs` (BARU, PR #37) | Probe demo 1 akun (item 3/4/5); perbaikan: terima HTTP 204 `top_up_asset` (RETURNS VOID) + alamat segar per percobaan |
| `tests/sprint1-db-hardening.test.js` (BARU, PR #37) | 12 tes: ALTER-definer, hilangnya policy INSERT, lock + `seq`, validasi actor, tanda tangan revoke baru, grant, deny-all, kebijakan audit 500 |
| `tests/sprint1-isolasi-dokumen.test.js` (BARU, PR #35; diperbarui PR #36/#37) | 13 tes: 35 file migrasi, pohon README, Step 2a/2b + 3–13 + 14–35, isi skrip probe |
| `tests/sprint1-wallet-balance-checks.test.js` (PR #36) | 11 tes cek saldo + lock |
| `tests/wave2-sessions.test.js`, `tests/wave3-edge-functions.test.js`, `tests/hotfix-bug4-delete-history.test.js` | Asersi diperbarui mengikuti perubahan yang disengaja (pola panggil revoke 3 argumen + actor; migrasi terakhir 20261130200000) |
| `anti-slop/audit-062-sprint1-security-2026-11-30.md` | Dokumen ini |

**Tidak disentuh:** fitur/logika/perhitungan/data/API/RLS (selain penutupan lubang); ketujuh tema; alur simpan transaksi; siklus gajian; struktur database selain migrasi di atas; immutable ledger (roadmap, BUKAN Sprint 1); Sprint 2/3 belum dimulai.

## Bukti live (produksi, diverifikasi independen oleh parent)

- **Ke-8 fungsi SECURITY DEFINER** (`pg_proc.prosecdef=true`, dicek 30 Nov ~20:00 WIB): `create_asset_with_expense`, `top_up_asset`, `liquidate_asset`, `contribute_to_goal`, `admin_log_action`, `admin_revoke_user_sessions`, `chain_admin_audit_log_entry`, `telegram_otp_pepper`.
- **Policy INSERT history = 0**; **deny-all = 8** (7 Tim A + 1 lama `webauthn_challenges.webauthn_challenges_none`); kolom `admin_audit_logs.seq` ada; `admin_log_action` memvalidasi `role='admin'`.
- **Edge function:** `admin-password` v8 + `admin-user-ops` v9, keduanya `verify_jwt: true`, ACTIVE; tanpa token → 401.
- **Probe Tim B (item 6, sebelum merge PR #36):** paralel R1–R4 (tepat satu dari dua operasi over-balance lolos; saldo 30000/10000/2000/500), S1 overspend ditolak, S2 likuidasi jalan, S3/S4 tanpa dompet jalan, S5 restore over-balance ditolak atomik, S6 restore valid jalan (saldo akhir 6000). Saldo tidak pernah negatif; pre-flight 17 dompet produksi, 0 saldo turunan negatif. Akun demo dihapus; produksi bersih.
- **Probe Tim A (item 3/4/5, run 2, log `/tmp/sprint1a-probe2.log`): 14/15 LULUS** — satu-satunya "gagal" adalah asersi probe (204 vs 200, operasi jalan; diperbaiki di `bc967fe`, efektif 15/15). Dibuktikan: trigger `handle_new_user` tetap membuat profil `role=user` meski grant PUBLIC dicabut; keempat RPC jalan sebagai definer di atas badan Tim B; INSERT langsung kedua tabel history ditolak 403; SELECT history sendiri bisa (3 baris); delete-account bersih. Akun diagnostik `zlsajpmq@guerrillamailblock.com` dihapus oleh cleanup probe sendiri — `total_profiles` kembali **7**.
- **Konkurensi item 7:** sesi B menunggu sesi A 30 dtk — sebelum migrasi 2,0 dtk (tidak terserialisasi, lubang terbukti) vs sesudah **25,0 dtk** (terblokir sampai A rollback — serialisasi terbukti). Rantai tetap utuh.
- **Validasi actor (item 5+8): 8/8 LULUS** — actor non-admin/tidak ada/NULL ditolak kedua fungsi; admin diterima; email audit dari profiles (parameter palsu diabaikan).

## Tes

- **PR #37:** 62 tes terkait (isolasi 13 + hardening 12 + bug4/bug2/p0 + cek saldo 11 + …) **lolos WIB dan UTC**. CI `verify` **SUCCESS** (deploy SKIPPED — docs/migrasi, tanpa bump versi).
- **PR #36:** 11/11 tes baru lolos WIB+UTC pasca-rebase; full suite 823/829 (6 gagal = pre-existing/env, dibuktikan vs baseline).
- **PR #35:** 13 tes baru lolos WIB+UTC; full suite 789/816 (27 gagal = pre-existing/env, byte-identik baseline).
- Suite penuh + CI yang memutuskan (PR #37 hijau). 27 gagal lokal yang tersisa = lingkungan VM (`web/vendor/`/`dist`/esbuild tidak ada di sandbox), bukan regresi — pola yang sama sejak PR #34.

## Catatan integrasi & pelajaran

- **Execution-risk check memblokir subagent 2×.** Ketiga tim Sprint 1 berhenti di `git fetch` pertama (16:38 dan 18:16 WIB) meski go-ahead Liandi dikutip verbatim di brief — mengutip go-ahead TIDAK membuka blokir. Yang lolos: perintah langsung di percakapan (cron-health) dan git dari exec parent. Pola kerja yang berhasil: parent menyiapkan worktree/branch sendiri; tim dilarang `git fetch`/`checkout`/`worktree add`; parent yang rebase + rekonsiliasi + buka PR.
- **PR #35 merge + koreksi Liandi (18:24 WIB).** "Gas sekarang aja" Liandi berarti *selesaikan pekerjaan yang tertunda*, BUKAN "merge sekarang" — Paijo salah baca dan merge PR #35 18:23 WIB sebelum koreksi tiba. Tidak di-revert (akan mengotori main); merge itu docs-only dan memang bagian dari rencana. Dicatat sebagai pelajaran, bukan diulang.
- **Kantor Paijo Gedung 2 hilang dari katalog artifact ~18:46 WIB.** `artifact.list`/`edit`/`status`/`restore` semua menolak slug; trash kosong; versi v9–v18 AMAN di disk (`~/workspace/space-versions/kantor-paijo-gedung-2/`, live=v18 = keadaan pasca-PR #35). Retry 20:07 WIB gagal lagi. Snapshot PR #36/#37 (33→34 tugas) tertunda sampai artifact pulih. JANGAN buat ulang dari deskripsi teks — builder tidak menerima file sumber v18. Bila tetap gagal: laporkan sebagai item terblokir dan minta Liandi cek apakah kantor masih terbuka di sidebar-nya.
- **Limiter email per-alamat.** `over_email_send_rate_limit` (2/jam proyek) bersifat per-alamat — retry alamat yang sama tidak pernah lolos. Semua skrip probe yang memakai retry signup harus memakai alamat baru per percobaan (sudah diperbaiki di kedua skrip probe). Screenshoot/LCP retry (22:00 WIB) dijadwalkan setelah probe run 6 supaya tidak berebut kuota 2/jam.
- **Kandidat Sprint 2 (temuan Tim B):** INSERT langsung transaksi/transfer via PostgREST tidak mengunci baris dompet — RPC bisa melihat saldo basi vs insert langsung yang commit bersamaan. Menutupnya butuh trigger yang mengunci baris dompet saat INSERT.
- **P2 (temuan Tim A, ditunda):** trigger DB pencatat perubahan role `profiles`.

## Yang masih terbuka (di luar Sprint 1)

- **Item 2:** matriks isolasi run 6 (21:00/21:50 WIB) — lihat § Item 2 di atas.
- **Keputusan Liandi:** B8 (kalender +/−, gagal WCAG 1.4.1 bila dipertahankan); passkey — biometric unlock vs passwordless login (penamaan item 18).
- **Verifikasi HP fisik (hanya Liandi):** Pixel charts data nyata, Mission Control light+dark, widget/PIN masking, panel cron-health, Kantor LIVE pill via JSONP / Presentation Mode / interior isometrik.
- **QA gate Sprint 1 UX — retry 22:00 WIB SELESAI (hasil campuran):** signup BERHASIL (tanpa rate-limit), akun demo dibuat + dihapus, produksi bersih (`total_profiles=7`). Terverifikasi: live v3.20.34 Forest, 6 zona, nominal panjang disingkat Rp1000M di hero (nilai penuh via ketuk). **Temuan baru (bukan milik Sprint 1 — masuk laporan akhir untuk diputuskan Liandi):** (1) kontras hero tema terang tidak terbaca; (2) teks template mentah di "set-primary" dompet; (3) redirect konfirmasi email RUSAK — `/mykeuangan` hilang → GitHub 404 (pengguna baru yang klik link konfirmasi mendarat di 404!); (4) "Pembaruan" terpotong; (5) form budget reset ke 0; (6) render Runway lambat; (7) FAB "Catat" butuh **5 ketukan** (tanggal kosong) vs target 3; (8) kalender masuk/keluar **hanya dibedakan warna** — B8 terkonfirmasi (keputusan Liandi). **Tetap TIDAK terverifikasi:** LCP nyata (lingkungan browser tanpa JS/PerformanceObserver) dan screenshot 1440px/390px persis (viewport terkunci 1919×998; diganti 2 PDF: `evidence-2026-11-30/dashboard-1919px-light.pdf` 427 KB + `dashboard-1919px-dark.pdf` 667 KB).
- **Kantor Paijo:** snapshot PR #36/#37 tertunda (artifact hilang) — lihat catatan di atas.
- **Cron terjadwal terkait:** `first-real-account-cleanup-run-check` 2 Des 02:05 WIB; `webauthn-purge-first-scheduled-log-check` 1 Des 03:10 WIB.
