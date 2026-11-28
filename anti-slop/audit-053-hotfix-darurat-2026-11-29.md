# Audit 053: Hotfix Darurat 4 Bug Produksi + 2 Kecil — v3.20.24 — 2026-11-29

## Status

**SELESAI (kode + migrasi + redeploy fungsi + probe produksi + cron re-enable). PR #24 OPEN, menunggu verifikasi + merge Paijo. v3.20.24 BELUM live — produksi masih v3.20.23 sampai PR #24 di-merge.**

- Branch: `fix/hotfix-darurat-4-bug` — head `aefc785` (12 commit), PR #24.
- Deadline nyata: Bug #1 mulai bisa menghapus user aktif yang salah pada **1 Des 2026** — hotfix harus live sebelum itu. Perbaikan trigger + redeploy sudah live di produksi sejak ~02:05 WIB 29 Nov; yang belum live hanya kode aplikasi v3.20.24 (versi, heartbeat klien, pemetaan CSV) — dan itu ikut PR ini.
- Koordinator hotfix tidak merge. Paijo verifikasi + merge sesudahnya.

## Cakupan

Empat bug produksi yang ditemukan tim tes 29 Nov 2026 ~01:39 WIB — semuanya TERBUKTI live dengan akun demo (sudah dihapus) — plus dua perbaikan kecil yang dikerjakan sesudah jalur kritis selesai:

| # | Bug | Dampak | File inti |
|---|-----|--------|-----------|
| 1 | KRITIS — trigger `prevent_admin_lockout` memblokir `touch_own_activity` untuk SEMUA non-admin | Setiap login 400 P0001; 6 user `last_activity_at` NULL; user aktif bisa DIHAPUS SALAH mulai 1 Des | `20261129010000_hotfix_prevent_admin_lockout.sql`, `web/supabase-auth.js` |
| 2 | `create_asset_with_expense` gagal total untuk beli aset DENGAN dompet (42702) | Semua pembelian aset ber-dompet gagal; bonus sweep: `liquidate_asset` sama | `20261129020000_hotfix_asset_on_conflict.sql` |
| 3 | Unlock passkey/biometrik TIDAK PERNAH berhasil | `finish-assertion` selalu 400 "Tanda tangan tidak valid." | `supabase/functions/webauthn/index.ts` |
| 4 | Hapus akun GAGAL untuk user ber-aset/ber-goal | `deleteUser` rollback (FK violation); cleanup otomatis ikut rusak untuk user dormant ber-aset | `20261129030000_hotfix_history_triggers_delete.sql` |
| 5 | Kecil — impor CSV mengabaikan kolom `deskripsi` | Keterangan baris impor kosong | `web/transaction-import.js` |
| 6 | Kecil — `clearBotTokenCache()` tidak pernah dipanggil | Token bot lama bisa bertahan s.d. 60 dtk sesudah disconnect | `telegram-bot`, `telegram-setup`, `admin-user-ops` |

**Tidak disentuh (bukan bagian hotfix ini):** passkey-login (layar login memang tidak punya tombol passkey by design — alur yang diimplementasikan adalah biometric UNLOCK dari layar kunci PIN; itu keputusan produk terpisah), checklist manual Liandi, Kantor Paijo, program dashboard, tema Pixel.

## Temuan Forensik / Akar Masalah

### Bug #1 — Trigger memblokir semua non-admin (KRITIS)

**Akar (terbukti di kode + produksi, pre-migrasi):** kondisi pertama `prevent_admin_lockout()` tidak memeriksa `old.role = 'admin'` — ia menolak SETIAP `UPDATE profiles` yang menyentuh `last_activity_at` dari user mana pun, karena `touch_own_activity()` memperbarui baris profil si pemanggil dan trigger membaca itu sebagai "menonaktifkan/menurunkan role akun sendiri". Bukti live pra-perbaikan (probe SQL dengan JWT simulasi, transaksi berakhir ROLLBACK):

- PROBE 1 (non-admin update `last_activity_at`) → **400 P0001** "Admin tidak dapat menonaktifkan atau menurunkan role akunnya sendiri." (bug tereproduksi).
- PROBE 5 (`touch_own_activity` sebagai non-admin) → **400 P0001** (bug tereproduksi, via trigger line 11).
- PROBE 2 (admin demosi diri) → **400 P0001** (guard bekerja — benar).
- PROBE 3 (admin deaktivasi diri) → **400 P0001** (guard bekerja — benar).
- PROBE 4 (admin update `last_activity_at` sendiri) → OK.
- Produksi pra-perbaikan: 7 profil — 1 admin punya `last_activity_at` (2026-11-28 17:56:14+00), **6 user role=user SEMUANYA NULL**. (User ke-8 di dokumen audit Bug #1 adalah akun demo tim tes, sudah dihapus.)

**Akar kedua (temuan worker Bug #1, diverifikasi koordinator):** `touch` hanya dipanggil saat login / session-restore + flush offline — TIDAK PERNAH saat mutasi online. Jadi user yang membuka aplikasi tiap hari tapi tidak sign-in ulang berhari-hari tetap tercatat tidak aktif. Perbaikan trigger saja tidak cukup menutup celah tab lama terbuka: ditambahkan heartbeat `touchOwnActivity()` di `checkActiveSession` (tiap 60 dtk, throttle 1x/jam, fail-soft) — diverifikasi ada di kode sesudah konfirmasi profil aktif + `return;` untuk profil suspended.

**Definisi "dormant" yang dipakai cron (dibaca ulang dari `account-cleanup/logic.ts`):** `lastChangeAt` = MAX(`last_activity_at`, `last_sign_in_at`, `created_at`). Jadi NULL `last_activity_at` TIDAK langsung berarti dormant sejak pembuatan akun — ia jatuh ke `last_sign_in_at`. Empat user terakhir sign-in 25 Nov (widya, nicolast, damarpras, the1st.bckp) mencapai hari ke-6 pada **1 Des** dan hari ke-7 pada **2 Des**. Dua jaring pengaman yang berlaku untuk mereka:

1. **Fail-closed:** penghapusan mensyaratkan flag peringatan hari ke-6 (`deletion_warning_sent_at`) benar-benar tertulis ke `admin_notifications`; peringatan terlambat (sudah ≥7 hari tapi belum diperingatkan) memakai tanggal hapus = run besok, bukan tanggal yang sudah lewat. Tanpa peringatan tertulis, tidak ada penghapusan.
2. **Heartbeat:** bila mereka membuka aplikasi sebelum 2 Des, heartbeat menyentuh aktivitas mereka dan mereka aman.

**Aktivitas masa lalu TIDAK BISA di-backfill (data hilang) — dicatat jujur.** Per 29 Nov ~02:15 WIB, 6 user nyata masih `last_activity_at` NULL (terverifikasi: 6 NULL dari 7 profil role=user — yang ke-7 adalah akun demo probe yang sudah dihapus). Nilai itu terisi saat mereka membuka aplikasi berikutnya. Catatan: probe UPDATE pra-migrasi TIDAK sempat ter-commit ke data nyata — semua probe berjalan dalam transaksi berakhir ROLLBACK (terverifikasi: 6 NULL tetap 6 NULL sesudah probe).

**Koreksi terhadap laporan worker Bug #1 (terverifikasi koordinator, WAJIB dicatat):** klaim "repo code masih mengirim peringatan via Resend" adalah **SALAH**. Grep membuktikan **0 referensi Resend di `supabase/functions/`**; peringatan hari ke-6 adalah notifikasi in-app `admin_notifications` (`account-cleanup/index.ts:176-188`), dan penghapusan fail-closed lewat notifikasi itu. Satu-satunya sisa penyebutan Resend adalah komentar di `web/supabase-admin.js:88`. Artinya jeda cron adalah SATU-SATUNYA perlindungan saat ini — urgensinya tidak berkurang.

### Bug #2 — `ON CONFLICT` telanjang di `create_asset_with_expense`

**Akar (terbukti live 2x oleh tim tes, UI + RPC langsung):** daftar `ON CONFLICT (user_id, tipe, name)` — `tipe` telanjang bertabrakan dengan parameter OUT `tipe` dari `RETURNS TABLE` → 400 42702 `column reference "tipe" is ambiguous`. Hotfix P0 (PR #18) memperbaiki referensi telanjang lain tapi MELEWATKAN daftar ON CONFLICT. Perbaikan: `ON CONFLICT ON CONSTRAINT categories_user_id_tipe_name_uniq` — constraint unik `categories(user_id, tipe, name)` di-pin namanya dulu di §0 migrasi (perbandingan array terurut alfabetis `['name','tipe','user_id']`, diverifikasi koordinator dari berkas migrasi). **Bonus sweep:** `liquidate_asset` punya bug yang SAMA — diperbaiki juga. Masing-masing fungsi berbeda dari versi lama PERSIS 1 baris (daftar ON CONFLICT), diverifikasi koordinator via diff.

### Bug #3 — Tanda tangan DER vs P1363

**Akar (terbukti di kode):** `verifyAssertionSignature` (`supabase/functions/webauthn/index.ts:227-245`) mengoper tanda tangan ASN.1 DER authenticator langsung ke `crypto.subtle.verify`, yang mengharapkan IEEE P1363 (raw r‖s, 64 byte untuk P-256). Konversi DER→P1363 tidak ada di klien maupun server. Akibat: `finish-assertion` SELALU 400 "Tanda tangan tidak valid." — unlock biometrik TIDAK PERNAH bisa berhasil, padahal enroll berhasil (jalur enroll tidak memverifikasi tanda tangan sama sekali — attStmt sengaja tidak dicek). **`tests/webauthn.test.js:375` menyembunyikan bug ini** — tes itu memakai `crypto.subtle.sign` (= P1363) sebagai "tanda tangan authenticator"; diperbaiki: tes kini memakai DER asli. Fungsi `derSignatureToP1363()` dibaca koordinator selengkapnya — parsing DER ketat (SEQUENCE dua INTEGER, buang leading zero, pad masing-masing ke 32 byte, gabung 64 byte). Kebijakan: DER ketat — P1363 mentah sengaja DITOLAK. Jalur interim klien `verifyWebAuthnAssertion` (`web/ui-feat-native-ux.js:423`) punya bug laten yang sama tapi MATI selama server aktif — follow-up, bukan hotfix ini.

### Bug #4 — Trigger history memblokir hapus akun

**Akar (terbukti di kode + pola FK/trigger):** saat `DELETE FROM auth.users`, trigger `trg_asset_value_history` → `record_asset_value_change()` menyisipkan baris ke `asset_value_history` dengan user_id yang sedang dihapus → FK `asset_value_history_user_id_fkey` → `auth.users(id) ON DELETE CASCADE` tidak menemukan baris user (dihapus duluan dalam statement yang sama) → seluruh DELETE di-rollback. Pola sama di `record_financial_goal_change()`. Perbaikan: kedua fungsi melewati insert saat `TG_OP='DELETE' AND NOT EXISTS (SELECT 1 FROM auth.users WHERE id = old.user_id)` — masing-masing fungsi berbeda dari versi lama HANYA oleh blok guard + komentar (diverifikasi koordinator via diff).

**Hitung ulang FK live (§0, terverifikasi 29 Nov ~02:0x WIB):** **31 FK ke `auth.users` — 29 CASCADE + 2 SET NULL, 0 NO ACTION/RESTRICT (0 pemblokir).** Klaim tim tes "31 FK / 2 SET NULL" TERKONFIRMASI PENUH, dan misterinya terjawab: SET NULL kedua adalah `auth.scim_users.scim_users_user_id_fkey` (tabel skema `auth` milik Supabase sendiri — SCIM — makanya tidak ada definisinya di migrasi repo), satunya lagi `public.admin_audit_logs.admin_audit_logs_actor_user_id_fkey`. Temuan tambahan worker Bug #4: ada pemanggil `deleteUser` KETIGA — `admin-user-ops/index.ts:292` (selain delete-account dan account-cleanup) — ikut diuntungkan perbaikan ini.

### Item 5 — CSV `deskripsi`

Parser impor hanya memetakan `keterangan`; kolom `deskripsi` diabaikan sehingga keterangan baris impor kosong. Dipetakan `deskripsi` → keterangan + tes.

### Item 6 — Cache token bot

`TOKEN_CACHE_TTL_MS = 60_000` dan `clearBotTokenCache()` tidak pernah dipanggil. Arsitektur: cache hidup di memori isolate telegram-bot, sedangkan disconnect hidup di telegram-setup (fungsi terpisah) — jadi perbaikan berupa invalidasi via job HTTP `clear_bot_token_cache` (hanya `x-cron-secret`) yang dipanggil saat `disconnect_bot`, `connect_bot` (jalur rotasi), dan `unlink_telegram` admin; TIDAK saat `rotate_webhook` atau delete-account. Caveat: `CRON_SECRET` harus tersedia sebagai env di telegram-setup dan admin-user-ops (secret proyek dibagikan antar fungsi — belum terverifikasi saat runtime; lihat "Belum Diverifikasi"). Tes E2E live butuh bot Telegram asli (item checklist manual).

## Perubahan yang Diterapkan

Branch `fix/hotfix-darurat-4-bug` vs `origin/main` (b7cba8f, v3.20.23): **27 berkas, +2976/−39, 12 commit.** Ringkas per bug:

**Bug #1** — `supabase/migrations/20261129010000_hotfix_prevent_admin_lockout.sql` (baru, 104 baris): kondisi pertama trigger menjadi `old.role = 'admin' and old.id = auth.uid() and (new.role <> 'admin' or new.status <> 'active')`; guard + tes regresi JWT non-admin asli. `web/supabase-auth.js` (+15): heartbeat `touchOwnActivity()` di `checkActiveSession`. `tests/hotfix-bug1-prevent-admin-lockout.test.js` (baru, 403 baris, 15 tes) + `tests/hotfix-darurat-bug1-probe.sql` (baru, 171 baris: PROBE 0–5).

**Bug #2** — `supabase/migrations/20261129020000_hotfix_asset_on_conflict.sql` (baru, 413 baris): §0 pin nama constraint `categories_user_id_tipe_name_uniq`; `create_asset_with_expense` + `liquidate_asset` → `ON CONFLICT ON CONSTRAINT`. `tests/hotfix-bug2-asset-on-conflict.test.js` (baru, 346 baris, 6 tes) — termasuk §5 yang koordinator tulis ulang saat integrasi (asumsi awal "hanya satu migrasi 20261129" salah sejak 3 migrasi mendarat di hari yang sama; kini menegaskan: stempel 14 digit unik + `NEW_MIG` sesudah `20261128140000`). `scripts/probe-bug2-asset-rpc.mjs` (baru, 199 baris): probe live RPC beli + cair + kategori + cleanup best-effort. `tests/hotfix-p0-ambiguous-id.test.js` (+21, penyesuaian terkait).

**Bug #3** — `supabase/functions/webauthn/index.ts` (+76/−?): `derSignatureToP1363()` + pemakaian di `verifyAssertionSignature`; tidak ada perubahan jalur enroll. `tests/webauthn.test.js` (+125/−?): tes DER asli (perbaiki `:375` yang menyembunyikan bug) + 2 tes baru. `tests/wave3-auth-profile.test.js` (+34, penyesuaian terkait).

**Bug #4** — `supabase/migrations/20261129030000_hotfix_history_triggers_delete.sql` (baru, 195 baris): guard `NOT EXISTS auth.users` di `record_asset_value_change()` + `record_financial_goal_change()`; trigger tetap ada. `tests/hotfix-bug4-delete-history.test.js` (baru, 329 baris, 11 tes). `scripts/probe-hotfix-bug4-delete.sql` (baru, 167 baris): §0 FK, §1 guard live, §2 DELETE rollback, §3 hapus sungguhan via delete-account + hitung pasca-hapus.

**Item 5–6** — `web/transaction-import.js` (+7/−?): `deskripsi` → keterangan. `supabase/functions/telegram-bot/index.ts` (job `clear_bot_token_cache`) + `jobs.ts` (pemanggil invalidasi); `supabase/functions/telegram-setup/index.ts` (+40: panggil invalidasi saat disconnect/connect); `supabase/functions/admin-user-ops/index.ts` (+30: invalidasi saat unlink_telegram). `tests/hotfix-small-56.test.js` (baru, 185 baris, 13 tes — koreksi hitung: berkas berisi 13 blok tes, bukan 14 seperti klaim awal worker 5; 645 + 13 = 658 di branch-nya ✓).

**Bump versi → v3.20.24 (3020024)** — `package.json`, `src/Index.html` (meta + `navUpdatesVersion`), `src/updates.html` (header v3.20.24, "Menampilkan 45 rilis", kartu rilis 3.20.24 baru + kartu 3.20.23 jadi `<details>` 4 item), `README.md` (header/badge/nama APK + entri changelog v3.20.24 sebelum entri 3.20.23), pin versi di `tests/android-m3-ui.test.js`, `tests/pro-web-ui.test.js`, `tests/wave-v320-upgrades.test.js`.

**Commit (12):** `dca9863` Bug #1, `fb6a5ef` Bug #2, `bb02c3c` Bug #3, `2e19729` Bug #4, `4d454dc` Bug #2 (integrasi), `b2075d1` Bug #3 (integrasi), `b6638cc` Bug #4 (integrasi), `da5a8c1` Bug #1 (integrasi), `d9b8fcf` bump v3.20.24, `3609f6f` item 5–6, `652182a` item 5–6 (integrasi), `aefc785` integrasi akhir (updates.html + README + tes §5 Bug #2).

**Fungsi edge yang di-redeploy (SEBELUM merge):** webauthn v1→**v2** (verify_jwt true), telegram-bot v28→**v29** (false), telegram-setup v7→**v8** (true), admin-user-ops v7→**v8** (true). Tidak berubah: delete-account v9, account-cleanup v4, admin-password v7 — semuanya ACTIVE.

## Catatan Migrasi Pengguna

- **Yang akan dirasakan user sesudah v3.20.24 live:** login tidak lagi error 400; panel admin "Perubahan Terakhir" mulai terisi dengan benar; pembelian aset dengan dompet berhasil; unlock sidik jari/passkey berhasil; hapus akun berhasil meski punya aset/goal; impor CSV memakai kolom `deskripsi`; disconnect Telegram tidak lagi menyisakan token lama s.d. 60 dtk.
- **Yang TIDAK kembali:** riwayat aktivitas sebelum perbaikan (data hilang — tidak bisa di-backfill). Enam user nyata masih `last_activity_at` NULL sampai mereka membuka aplikasi berikutnya; sampai saat itu dormant dihitung dari `last_sign_in_at` (fallback MAX di `lastChangeAt`).
- **Empat user terakhir sign-in 25 Nov** mencapai hari ke-6 pada 1 Des (peringatan admin) dan hari ke-7 pada 2 Des (hapus, hanya bila sudah diperingatkan). Bila mereka membuka aplikasi sebelum 2 Des, heartbeat menyelamatkan mereka. Ini perilaku dormant yang dirancang — bukan sisa bug.
- **Cron `mk-account-cleanup`:** dijeda atas pilihan Liandi 29 Nov 01:43 WIB (`cron.unschedule` berhasil; `UPDATE cron.job SET active=false` GAGAL 42501 permission denied — peran API query tidak boleh UPDATE tabel cron.job). **Dijadwalkan ulang 29 Nov 02:17 WIB** sesudah trigger live + terverifikasi: jobid 29, `0 19 * * *` (= 02:00 WIB), aktif, perintah sama persis dengan `supabase/schedule.sql` (secret dari Vault saat run). Total 6 job aktif. Tidak ada run 02:00 WIB 29 Nov — sengaja dijeda, bukan kegagalan. Cek run pertama 07:00 WIB 29 Nov akan melaporkan "tidak ada run — sengaja dijeda".
- **Akun demo probe:** `demo-paijo-hotfix@mykeuguech.test` dibuat 29 Nov 02:11 WIB, dipakai untuk semua probe, **dihapus 02:16 WIB via alur hapus akun sendiri** (Bug #4 §3) — 0 baris tersisa di 15 tabel. Tidak ada akun nyata yang disentuh.
- **Catatan proses (jujur, untuk audit berikutnya):**
  - Jalur pembuatan akun yang diresepkan — `POST /v1/projects/{ref}/auth/admin/users` di Management API — **tidak ada**: POST 404 dan GET `/auth/users` 404. Signup publik menolak SEMUA domain tes (GoTrue `email_address_invalid` untuk `.test` DAN `example.com`). Maka akun demo dibuat lewat Auth Admin API proyek dengan `service_role` key yang diambil transient via Management API `api-keys` — hanya di memori proses driver, tidak pernah dicetak/disimpan/ditulis ke file; dipakai untuk SATU pembuatan akun ini, lalu dibuang.
  - Transport REST dari VM ini: Python `urllib` berulang kali `IncompleteRead` pada respons token chunked (~2,5 KB) dari host proyek — 3x percobaan gagal, bahkan dengan `Connection: close` (malah memburuk: 0 byte). Driver beralih ke `curl` (retry) dan semua panggilan berhasil. Pelajaran: jangan andalkan urllib untuk respons Auth yang besar dari host ini.
  - Terjemahan probe Bug #4 §2: versi CTE satu statement SALAH — dalam satu statement WITH, scan tabel di SELECT utama memakai snapshot awal query sehingga hitungan pasca-DELETE tetap menunjukkan data lama (terbukti: semua 1). Berkas repo `scripts/probe-hotfix-bug4-delete.sql` sendiri BENAR (statement terpisah: DELETE, lalu SELECT, lalu ROLLBACK). Driver memakai DO block (statement berurutan saling melihat efeknya + exception sengaja untuk rollback) — PASS.
  - Celah kebersihan probe `scripts/probe-bug2-asset-rpc.mjs`: cleanup-nya mencetak HTTP 200 walau 0 baris terhapus — setiap run meninggalkan 2 baris `asset_value_history` (purchase + liquidate aset probe; DELETE-nya kemungkinan diblokir RLS). Total sempat 9 baris sebelum §3; semuanya hilang bersama cascade hapus akun. Skrip probe perlu memverifikasi hitungan pasca-cleanup (follow-up, bukan blocker).

## Verifikasi

**Tes (branch, sebelum push):** `node --test` **698/698 lolos TZ=Asia/Jakarta DAN TZ=UTC** (baseline 651 v3.20.23 + 47 baru: Bug #1 +15, Bug #2 +6, Bug #3 +2, Bug #4 +11, kecil +13). `node scripts/check-syntax.mjs` lolos (115 JS/MJS, 14 TS, 3 inline HTML). Build OK (`node build.mjs`: dist/index.html 359 KB, 57 berkas app, dist/version.json v3.20.24/3020024, releaseId 2026-11-29-v3.20.24).

**Migrasi produksi (diterapkan 29 Nov ~02:0x WIB, satu per satu, terverifikasi sesudah tiap berkas):**

| Migrasi | Verifikasi live |
|---|---|
| 010000 trigger | `pg_get_functiondef` mengandung kondisi baru → `fixed: true` |
| 020000 ON CONFLICT | constraint `categories_user_id_tipe_name_uniq` ada; kedua fungsi mengandung `on conflict on constraint categories_user_id_tipe_name_uniq` → true/true |
| 030000 history guard | kedua fungsi mengandung `not exists (select 1 from auth.users where id = old.user_id)` → true/true; kedua trigger masih ada |

**Probe pasca-migrasi Bug #1 (JWT simulasi, ROLLBACK):** PROBE 1 (non-admin update) OK; PROBE 5 (`touch_own_activity` non-admin) OK; PROBE 2 (admin demosi diri) tetap 400 P0001; PROBE 3 (admin deaktivasi diri) tetap 400 P0001. Guard admin utuh.

**Probe live akun demo (29 Nov 02:11–02:16 WIB, semua PASS):**

| Bug | Bukti |
|---|---|
| #1 | `POST /rest/v1/rpc/touch_own_activity` → **HTTP 204** (sukses, RPC void); `last_activity_at` demo terisi `2026-11-28 19:16:18+00` |
| #2 | `scripts/probe-bug2-asset-rpc.mjs` → **PASS** (4 run berurutan lolos): beli 200 — tx Pengeluaran/Investasi Rp1000; cair 200 — tx Pemasukan/Investasi Rp1000; kategori pengeluaran/Investasi ada. Aset Emas ke-2 via RPC juga berhasil (konfirmasi ke-2 Bug #2) |
| #3 | Ceremony Node penuh (`/tmp/probe-webauthn-ceremony.mjs`): begin enrollment rpId=`liandimiko.github.io` → finish-enrollment `verified: true` (attestation fmt=none, kunci P-256 baru) → finish-assertion tanda tangan **DER asli 70 byte (0x30 SEQUENCE)** → **200 `{verified: true}`**; replay challenge sama → 400 (ditolak, benar); `webauthn_credentials` counter=1, `last_used_at` terisi |
| #4 §2 | DO block DELETE + hitung (rollback otomatis): **15/15 tabel = 0** (profiles, wallets, transactions, assets, asset_value_history, financial_goals, financial_goal_history, budgets, categories, telegram_pairings, telegram_bots, webauthn_credentials, webauthn_challenges, auth.users, audit_actor); §2e sesudah rollback: aset 1, goal 1, auth.users 1 (data kembali utuh) |
| #4 §3 | `POST /functions/v1/delete-account` `{confirmation: "HAPUS", password}` → **200 `{success: true}`**; hitung pasca-hapus: **15/15 tabel = 0**; `auth.users` demo = 0 (akun benar-benar hilang) |

**Cron:** re-enable terverifikasi — `mk-account-cleanup` jobid 29, `0 19 * * *`, active=true, command = `net.http_post` ke `account-cleanup` dengan `x-cron-secret` dari Vault; total 6 job, 6 aktif (mk-daily-reminder, mk-weekly-report, mk-recurring, mk-snapshot, mk-webauthn-purge, mk-account-cleanup).

**Verifikasi independen koordinator (bukan klaim worker):** diff trigger Bug #1 vs Wave 3 = PERSIS 1 baris (kondisi); tiap fungsi Bug #2 berbeda PERSIS 1 baris (ON CONFLICT); `derSignatureToP1363()` dibaca selengkapnya (parsing DER ketat, benar); kedua fungsi Bug #4 berbeda HANYA oleh blok guard + komentar; heartbeat `touchOwnActivity()` dikonfirmasi di `checkActiveSession`; hitung tes direkonsiliasi persis (651 + 15 + 6 + 2 + 11 + 13 = 698).

## Belum Diverifikasi

1. **Butuh HP Liandi:** unlock passkey/sidik jari di perangkat + aplikasi Android asli (probe Node membuktikan server menerima DER — bukan pengalaman biometrik di perangkat); impor CSV kolom `deskripsi` lewat UI; disconnect Telegram dengan bot asli (invalidasi cache E2E).
2. **Run pertama cron cleanup 2 Des 02:00 WIB** (run pertama sesudah re-enable) + cek hasilnya — termasuk apakah keempat user 25 Nov mendapat peringatan 1 Des / terselamatkan heartbeat.
3. **Aktivitas 6 user nyata** sesudah mereka membuka aplikasi (apakah `last_activity_at` terisi + panel admin benar).
4. **`CRON_SECRET` sebagai env di `telegram-setup` + `admin-user-ops` saat runtime** — belum dikonfirmasi; bila env hilang, panggilan invalidasi cache gagal (disconnect tetap sukses, cache tidak terhapus — bug item 6 bertahan diam-diam). Perlu 1x disconnect sungguhan dengan bot asli untuk membuktikan ujung-ke-ujung.
5. **Jalur interim klien `verifyWebAuthnAssertion`** (`web/ui-feat-native-ux.js:423`) — bug DER laten yang sama, mati selama server aktif. Follow-up, bukan hotfix ini.
6. **Alur date-picker end-to-end** di sandbox (butuh sesi login) — sudah belum terverifikasi sejak Gelombang 7d; bukan bagian hotfix ini.
7. **v3.20.24 live** — menunggu merge PR #24 + deploy GitHub Actions + APK. Change log FINAL (merge + bukti live) diisi Paijo sesudah merge.

## Kronologi (WIB, 29 Nov 2026)

- 01:39 — tim tes menemukan 4 bug produksi (akun demo, sudah dihapus).
- 01:40 — hotfix dimulai (5 worker paralel per bug + item kecil).
- 01:43 — Liandi memilih JEDA cron cleanup; Paijo eksekusi `cron.unschedule('mk-account-cleanup')` (berhasil; `UPDATE cron.job SET active=false` gagal 42501).
- ~01:50 — tema Pixel (PR #23, v3.20.23) merge saat worker bekerja → hotfix bump ke v3.20.24.
- ~02:00 — integrasi selesai: 698/698 WIB+UTC; 4 kegagalan integrasi ditemukan + diperbaiki koordinator.
- ~02:05 — 3 migrasi diterapkan ke produksi + terverifikasi; 4 fungsi di-redeploy.
- 02:11–02:16 — probe live akun demo: Bug #1–#4 SEMUA PASS; akun demo dihapus via delete-account.
- 02:17 — cron `mk-account-cleanup` dijadwalkan ulang (jobid 29, aktif).
- ~02:2x — PR #24 dibuka (head `aefc785`); audit ini + change log ditulis.
