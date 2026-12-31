# Setup dan Operasional MyKeuGuech

Rincian teknis yang dipindah dari `README.md`: struktur proyek, setup Supabase, seluruh langkah migrasi SQL, Auth, Edge Functions, GitHub Pages/Actions, Admin, Telegram, PWA, Android, dan keamanan. Riwayat rilis ada di [`CHANGELOG.md`](CHANGELOG.md).

## 📋 Daftar Isi

- [Fitur (rincian)](#-fitur-rincian)
- [Struktur Proyek](#-struktur-proyek)
- [Setup Lengkap untuk Deployment Publik](#-setup-lengkap-untuk-deployment-publik)
  - [1. Supabase — Database & Auth](#1-supabase--database--auth)
  - [2. Jalankan Migrasi SQL](#2-jalankan-migrasi-sql)
  - [3. Konfigurasi Supabase Auth](#3-konfigurasi-supabase-auth)
  - [4. Deploy Edge Functions](#4-deploy-edge-functions)
  - [5. GitHub Pages & Actions](#5-github-pages--actions)
- [Admin Panel](#-admin-panel)
- [Menghubungkan Telegram (Self-Service OTP)](#-menghubungkan-telegram-self-service-otp)
- [PWA — Install sebagai Aplikasi](#-pwa--install-sebagai-aplikasi)
- [Aplikasi Android (.apk / .aab — Capacitor 9)](#-aplikasi-android-apk--aab--capacitor-9)
- [Keamanan & Catatan Penting](#-keamanan--catatan-penting)
- [Roadmap](#-roadmap)

---

## ✨ Fitur (rincian)

| Kategori | Fitur |
|---|---|
| **Keuangan** | Transaksi + Scan Struk AI, header mobile satu baris, kalender interaktif, pencarian/filter dompet/paginasi laporan, impor CSV & e-statement bank, ekspor CSV/Excel/PDF, kelola kategori & dompet, transaksi rutin, jatuh tempo utang/piutang |
| **Target** | Target tabungan dengan kalkulator rekomendasi setoran bulanan otomatis, alokasi langsung dari dompet, nominal terkumpul, tenggat opsional |
| **Aset** | Portofolio Crypto, Emas (gram), Valas USD, Saham/Reksa Dana dengan auto refresh harga, beli/top-up dari dompet, dan cairkan/jual ke dompet |
| **Multi-User** | Registrasi mandiri (min. 8 karakter), Google Sign-In OAuth, login/register dark mode, lupa password via email, hapus akun mandiri |
| **Admin Panel** | Statistik global platform, cari & filter user, suspend/aktifkan akun, atur password, putus Telegram, hapus akun user & log audit |
| **PWA & Android** | Web PWA offline + antrean mutasi penuh + backup AES-GCM; Capacitor 9 (API 36), Camera OCR, Haptics, Local Notifications, Pull-to-Refresh, Biometrik & popup update |
| **Telegram** | Notifikasi, query saldo, dan baca foto struk + voice note AI via Gemini 4 Hydrogen (Interactions API); pairing via OTP mandiri + tombol salin perintah |
| **AI** | Analisis arus keuangan mendalam, Scan Struk Vision, & Tanya Jawab / Simulasi Keuangan on-demand dengan Google Gemini 4 Hydrogen |
| **Keamanan** | XSS sanitization, RLS Supabase, constant-time secret verification, purge cache saat logout |

---

## 📁 Struktur Proyek

```
mykeuangan/
├── src/                    # Source frontend (HTML templates)
│   ├── Index.html          # App shell: layout, nav, modals
│   ├── admin.html          # Admin panel UI (di-include ke Index)
│   ├── updates.html        # Halaman Riwayat Pembaruan publik (di-include ke Index)
│   ├── dashboard.html      # View: ringkasan utama (Arus Kas, Dompet, Utang/Piutang, Kalender)
│   ├── aset.html           # View: Tabungan & Investasi (aset, grafik 30 hari & riwayat transfer)
│   ├── histori.html        # View: histori transaksi pemasukan & pengeluaran per siklus
│   ├── ai.html             # View: analisis arus keuangan AI Gemini (on-demand)
│   ├── form.html           # View: tambah transaksi
│   ├── laporan.html        # View: laporan keuangan
│   ├── budgeting.html      # View: anggaran kategori, burn rate forecast, target & transaksi rutin
│   ├── features-v35.html   # Stub referensi fitur pro (modular di web/ui-pro-*.js)
│   ├── styles.html         # Tema CSS, CDN ter-pin & fallback Tailwind config
│   ├── utang.html          # View: utang/piutang
│   └── i18n.html           # Terjemahan (ID/EN)
│
├── web/                    # Static web assets & modular JS
│   ├── config.js           # ⚠️ Supabase URL + Anon Key (lihat catatan keamanan)
│   ├── manifest.webmanifest # PWA manifest
│   ├── privacy.html         # Halaman Kebijakan Privasi publik
│   ├── terms.html           # Halaman Syarat & Ketentuan publik
│   ├── delete-account.html  # Halaman hapus akun mandiri publik
│   ├── tailwind-input.css   # Entry CSS untuk kompilasi statis Tailwind CSS
│   ├── sw.js                # Service Worker (Network-First + SKIP_WAITING & precache vendor)
│   ├── native-bridge.js     # Bridge Capacitor Android (Back, Share Sheet, SystemBars, OAuth)
│   ├── finance-analysis*.js # Analisis siklus, burn rate forecast, AI prompt, portofolio & backup
│   ├── finance-pro.js       # Quick-Add parser, #tag, auto-kategori, rekap tahunan & simulator
│   ├── transaction-import.js# Parser dan validasi impor CSV
│   ├── supabase-*.js        # Core, Auth UI (i18n), Records, Planning, Portfolio, Admin & callServer
│   ├── ui-*.js              # 15 modul UI inti hasil modularisasi script.html
│   ├── ui-feat-*.js         # 13 modul fitur PWA/offline/native-ux/onboarding/backup hasil modularisasi
│   ├── ui-pro-*.js          # 5 modul pro hasil modularisasi features-v35 (quick, palette, reports, insights, hooks)
│   └── icons/               # PWA icons (192px, 512px, maskable)
│
├── db/
│   ├── schema.sql          # Skema database awal (jalankan pertama kali)
│   └── 002_wallets.sql     # Tabel dompet dan transfer
│
├── supabase/
│   ├── functions/
│   │   ├── account-cleanup/ # Cron hapus akun dormant (service_role, pg_cron)
│   │   │   └── index.ts
│   │   ├── admin-password/ # Admin-only password reset (JWT + bukti re-auth segar)
│   │   │   └── index.ts
│   │   ├── admin-reauth/ # Penerbit bukti re-auth segar operasi admin (JWT required)
│   │   │   └── index.ts
│   │   ├── admin-user-ops/ # Admin-only hapus akun user & putus Telegram (JWT + audit log)
│   │   │   └── index.ts
│   │   ├── delete-account/ # Self-service permanent account deletion (JWT + confirmation)
│   │   │   └── index.ts
│   │   ├── telegram-bot/   # Edge Function Deno (core, wallets, ai, planning, commands, jobs, index)
│   │   │   └── index.ts
│   │   ├── telegram-setup/ # Setup bot Telegram personal pengguna (JWT required)
│   │   │   └── index.ts
│   │   ├── webauthn/      # Pendaftaran & verifikasi passkey (JWT required)
│   │   │   └── index.ts
│   │   ├── deno.json      # Config deno lint/check + lock (v3.28; daftar fungsi: docs/EDGE-FUNCTIONS.md)
│   │   └── deno.lock
│   └── migrations/  # URUTAN WAJIB: jalankan sesuai timestamp nama file (lihat "Langkah Migrasi" di bawah)
│       ├── 20261012000000_bot.sql                             # telegram_pending (status sementara bot)
│       ├── 20261013000000_bot_lock.sql                       # kind 'lock' anti-spam bot
│       ├── 20261114000000_multiuser_onboarding.sql           # profiles, trigger, RLS
│       ├── 20261114000001_telegram_pairings.sql              # telegram_pairings table
│       ├── 20261115000000_admin_panel_hardening.sql          # Admin RLS, pairing, onboarding fixes
│       ├── 20261115040200_application_hardening.sql          # Active account and transactional safeguards
│       ├── 20261116000000_financial_goals_and_transaction_search.sql
│       ├── 20261117000000_wallets_asset_purchases.sql
│       ├── 20261118000000_comprehensive_upgrade.sql
│       ├── 20261120000000_hardening_assets_profile_wallets.sql
│       ├── 20261124000000_oauth_onboarding_display_name.sql  # Google OAuth display_name fallback
│       ├── 20261125000000_normalize_categories_and_search.sql # Normalisasi kategori & filter dompet utama
│       ├── 20261125120000_admin_audit_and_telegram_unlink.sql # Audit log admin & RPC putus Telegram
│       ├── 20261128000000_wave1_admin_hardening.sql          # Wave 1: pendaftar baru SELALU 'user' (first-user-wins dicabut)
│       ├── 20261128010000_wave2_cron_job_runs.sql            # Wave 2: tabel log cron_job_runs
│       ├── 20261128020000_wave2_offline_idempotency.sql      # Wave 2: idempotency key antrean offline
│       ├── 20261128030000_wave2_personal_telegram_bots.sql   # Wave 2: bot Telegram personal (BYOB)
│       ├── 20261128040000_wave3_database.sql                 # Wave 3: tabel history, OTP HMAC, RPC aset/goal
│       ├── 20261128050000_wave3_transfer_rpc.sql             # Wave 3: RPC transfer_between_wallets
│       ├── 20261128060000_wave3_restore_rpc.sql              # Wave 3: RPC restore_backup
│       ├── 20261128070000_wave3_webauthn.sql                 # Wave 3: tabel webauthn (passkey)
│       ├── 20261128080000_wave4_low_hardening.sql            # Wave 4: CHECK nominal & hardening rendah
│       ├── 20261128090000_wave4_cycle_for_date_revoke_fix.sql # Wave 4: cabut EXECUTE cycle_for_date dari public, anon
│       ├── 20261128100000_admin_last_activity_cleanup.sql     # last_activity_at + auto-hapus akun dormant
│       ├── 20261128110000_admin_notifications.sql            # Notifikasi in-app admin (pengganti email Resend)
│       ├── 20261128120000_admin_revoke_user_sessions.sql     # Gelombang 7a: RPC cabut sesi (reset password admin)
│       ├── 20261128130000_optimistic_locking.sql             # Gelombang 7c: kolom version + RPC checked
│       ├── 20261128140000_hotfix_ambiguous_id.sql            # Hotfix P0: transfer/anggaran/PIN (42702)
│       ├── 20261129010000_hotfix_prevent_admin_lockout.sql   # Hotfix Bug #1: trigger lockout + heartbeat
│       ├── 20261129020000_hotfix_asset_on_conflict.sql       # Hotfix Bug #2: ON CONFLICT aset
│       ├── 20261129030000_hotfix_history_triggers_delete.sql # Hotfix Bug #4: guard trigger history saat hapus akun
│       ├── 20261130010000_cron_health_admin.sql              # Fondasi: RPC get_cron_job_health (panel admin)
│       ├── 20261130120000_sprint1_db_hardening.sql           # Sprint 1 Tim A: cabut INSERT history, serialisasi hash-chain, validasi actor audit
│       ├── 20261130180000_sprint1_wallet_balance_checks.sql  # Sprint 1: cek saldo + lock FOR UPDATE di RPC aset/goal
│       ├── 20261130200000_sprint1_security_definer_reapply.sql # Sprint 1 integrasi: 4 RPC penulis history kembali SECURITY DEFINER
│       ├── 20261201020000_sprint1_rpc_notfound_hardening.sql # Sprint 1 tindak lanjut run 8: 2 RPC kategori raise bila target bukan milik caller
│       ├── 20261201030000_pin_default_wallet_search_path.sql # Default wallet trigger search path
│       ├── 20261201040000_wallet_ownership_and_privileges.sql # Wallet referential integrity and grants
│       ├── 20261201070000_financial_rpc_active_account.sql # Active account guard and trigger grants
│       ├── 20261201100000_financial_insert_locking.sql # Wallet locks and transfer insert validation
│       ├── 20261201110000_atomic_recurring.sql # Atomic monthly recurring occurrence
│       ├── 20261201120000_financial_rpc_idempotency.sql # Financial request registry
│       ├── 20261201130000_financial_balance_precision.sql # Central wallet balance and asset precision
│       ├── 20261201140000_restore_integrity.sql # Atomic restore replay and recurring markers
│       ├── 20261202001000_theme_catalog.sql # Admin-managed theme availability
│       ├── 20261202013613_wallet_delete_preserve_transfer_fees.sql
│       ├── 20261202015528_wallet_delete_choose_compatible_replacement.sql
│       ├── 20261203090000_sprint2_pnl_split_recurring_rollover.sql
│       ├── 20261203120000_sprint3_credit_wallets_and_workspaces.sql
│       ├── 20261205160100_restore_feature_metadata.sql
│       ├── 20261205160200_recurring_frequency_posting.sql
│       ├── 20261205160300_atomic_split_transactions.sql
│       ├── 20261205160400_workspace_ledger_lifecycle.sql
│       ├── 20261207221500_wallet_rename_legacy_negative_opening.sql
│       ├── 20261207235000_financial_aggregates.sql
│       ├── 20261208010000_receipt_attachments.sql
│       ├── 20261208020000_recurring_flexible.sql
│       ├── 20261208030000_multi_currency_wallets.sql
│       ├── 20261208040000_admin_reauth.sql
│       ├── 20261208050000_recurring_idr_wallet_guard.sql
│       ├── 20261208060000_grant_hardening.sql
│       ├── 20261210010000_user_notifications_activity.sql
│       ├── 20261210020000_reminder_deliveries.sql
│       ├── 20261210030000_activation_counts.sql
│       ├── 20261210040000_initial_data_rpc.sql
│       ├── 20261211120000_migration_drift_probe.sql
│       ├── 20261215090000_rate_limit_refresh_prices.sql
│       ├── 20261215090100_gemini_quota_persistent.sql
│       ├── 20261215090200_drift_probe_readonly_role.sql
│       ├── 20261215140000_profiles_insert_grant_hardening.sql
│       ├── 20261223120000_password_changed_at.sql
│       ├── 20261227090000_rls_active_user_initplan.sql
│       ├── 20261227090100_delete_account_password_attempts.sql
│       ├── 20261227090200_transaction_write_rpc_v2.sql
│       ├── 20261227130000_client_errors.sql
│       ├── 20261227130100_cron_watchdog_alerts.sql
│       ├── 20261227130200_cron_log_retention.sql
│       ├── 20261228160000_dormancy.sql
│       ├── 20261229110000_telegram_pending_kinds.sql
│       ├── 20261230090000_dormancy_grace.sql
│       ├── 20261230130000_fx_rates_daily.sql
│       ├── 20261230130100_setting_write_token.sql
│       ├── 20261230140000_dormancy_rebase_schedule.sql
│       ├── 20261230163805_debt_archive.sql
│       ├── 20261230180000_watchdog_skip_paused_cron.sql
│       ├── 20261231090000_g7_db_advisor.sql
│       └── 20261231090100_dormancy_reminder_catchup.sql
│
├── docs/
│   ├── ANDROID_PLAYSTORE_GUIDE.md # Panduan build Android Capacitor 9 (API 36) & Play Console
│   ├── AUTH-CONFIG.md             # Checklist konfigurasi Supabase Auth yang diharapkan (v3.28)
│   ├── BACKUP-DB.md               # Backup DB terenkripsi + latihan restore, langkah isi secret (v3.28)
│   ├── CHANGELOG.md               # Riwayat rilis lengkap (dipindah dari README)
│   ├── SETUP.md                   # Berkas ini: struktur, setup, langkah migrasi, operasional
│   ├── EDGE-FUNCTIONS.md          # Daftar Edge Function + verify_jwt + gerbang deno (v3.28)
│   ├── RENCANA-PINDAH-REGION-SINGAPURA.md # Rencana (belum diputuskan) pindah Sydney -> Singapura
│   └── PLAYSTORE_LISTING_KIT.md   # Kit teks Store Listing ID/EN, Data Safety & deklarasi Play Console
│
├── tests/
│   ├── calendar-render.test.js    # Verifikasi grid & inisialisasi kalender
│   ├── finance-analysis.test.js   # Siklus, insight budget, dan progres target
│   ├── finance-pro.test.js        # Quick-Add, #tag, auto-kategori, rekap tahunan & kalkulator lokal
│   ├── i18n-build.test.js         # Paritas ID/EN, logout keys, SW SKIP_WAITING & build config
│   ├── pro-web-ui.test.js         # Bottom nav, Bento dashboard, toolbar, Android bridge & CI
│   ├── transaction-import.test.js # Parsing dan validasi impor CSV
│   └── updates-view.test.js       # Halaman pembaruan publik & pelacakan rilis baru
│
├── scripts/
│   ├── check-syntax.mjs           # Verifikasi syntax seluruh web/*.js & scripts/*.mjs
│   ├── fetch-vendors.mjs          # Unduh aset vendor ter-pin ke web/vendor/ untuk mode offline
│   ├── generate_icons.mjs         # Generator ikon PNG PWA dari Node.js
│   ├── generate-playstore-assets.mjs # Generator ikon Play Store 512x512 & feature graphic 1024x500
│   ├── prepare-native-assets.mjs  # Generator ikon adaptif 1024px & splash screen 2732px Android
│   ├── patch-android-project.mjs  # Patch SDK API 36, deep link OAuth & release keystore gradle
│   └── build-android.mjs          # Build lokal 1-perintah APK/AAB (cap:apk, cap:apk:release, cap:aab)
│
├── capacitor.config.json          # Konfigurasi Capacitor 9 (com.mykeuguech.app, SystemBars, Splash)
├── package.json                   # Skrip npm standar & Play Store Android build (`cap:sync`, `cap:apk`, `vendors:fetch`)
├── tailwind.config.js      # Konfigurasi build Tailwind CSS statis
├── build.mjs               # Build script: src/* + web/*.js → dist/index.html
└── .github/
    └── workflows/
        ├── android-build.yml # Cloud build APK & AAB Android Capacitor 9 (API 36)
        ├── db-backup.yml     # Backup DB harian terenkripsi + latihan restore (v3.28)
        ├── edge-functions.yml # deno lint + check --frozen + probe drift Edge Functions (v3.28)
        └── deploy.yml        # GitHub Actions: secret scan, test, build & deploy ke Pages
```

---

## 🛠 Setup Lengkap untuk Deployment Publik

### 1. Supabase — Database & Auth

1. Buat project baru di [supabase.com](https://supabase.com)
2. Salin **Project URL** dan **Anon Key** dari *Settings → API*
3. Edit (atau buat) `web/config.js` menggunakan format objek global `window.APP_CONFIG`:

```js
window.APP_CONFIG = {
  SUPABASE_URL: 'https://xxxxxxxxxxxx.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGc...'
};
```

### 2. Jalankan Migrasi SQL

Di **Supabase → SQL Editor**, jalankan file berikut **secara berurutan**:

#### Step 1 — Skema dasar
```sql
-- Jalankan isi file: db/schema.sql
```

#### Step 2 — Dompet dan Transfer
```sql
-- Jalankan isi file: db/002_wallets.sql
```

Jalankan setelah skema dasar dan sebelum onboarding, karena trigger pendaftaran membuat dompet bawaan.

#### Step 2a — Status sementara bot Telegram
```sql
-- Jalankan isi file: supabase/migrations/20261012000000_bot.sql
```

Membuat tabel `telegram_pending` (transaksi menunggu konfirmasi / undo, kedaluwarsa 5 menit). Hanya diakses Edge Function (service_role); RLS aktif tanpa policy.

#### Step 2b — Bot lock anti-spam
```sql
-- Jalankan isi file: supabase/migrations/20261013000000_bot_lock.sql
```

Menambah `kind = 'lock'` pada `telegram_pending` (anti-spam /insight, 30 detik).

#### Step 3 — Multi-User Onboarding
```sql
-- Jalankan isi file: supabase/migrations/20261114000000_multiuser_onboarding.sql
```

Migrasi ini akan membuat:
- Tabel `profiles` (data user: username, role, status suspended)
- Fungsi `is_admin()` untuk RBAC
- Trigger `handle_new_user()` — otomatis seed wallet, kategori default, settings saat user baru daftar
- RLS policies untuk semua tabel

> **PENTING (berubah sejak Gelombang 1, `20261128000000_wave1_admin_hardening.sql`): pendaftar baru TIDAK PERNAH otomatis menjadi admin.** `handle_new_user()` selalu memberi role `'user'`; logika "pendaftar pertama jadi admin" (first-user-wins) sudah dicabut. Admin pertama WAJIB ditunjuk manual oleh pemilik lewat SQL Editor — lihat `supabase/README.md`, bagian "Penunjukan admin pertama". Tanpa langkah itu, sistem tidak punya admin sama sekali.

#### Step 4 — Telegram Pairings
```sql
-- Jalankan isi file: supabase/migrations/20261114000001_telegram_pairings.sql
```

Membuat tabel `telegram_pairings` untuk OTP pairing (expire 10 menit).

#### Step 5 — Admin Panel Hardening
```sql
-- Jalankan isi file: supabase/migrations/20261115000000_admin_panel_hardening.sql
```

Migrasi ini membatasi perubahan profil hanya untuk admin, mengisi `user_id` pairing secara otomatis, dan memperketat RLS admin panel.
Jika migrasi onboarding sebelumnya sudah dijalankan, tinjau role di `profiles`: backfill lama dapat memberi role admin ke semua akun yang sudah ada. Migrasi hardening tidak menurunkan role otomatis agar admin yang memang ditunjuk tidak kehilangan akses. Sejak Gelombang 1, penunjukan admin baru HANYA lewat panel admin (edge function `admin-user-ops`) atau SQL manual pemilik untuk admin pertama — bukan lewat pendaftaran.

#### Step 6 — Perlindungan akses, pairing, dan transaksi
```sql
-- Jalankan isi file: supabase/migrations/20261115040200_application_hardening.sql
```

Migrasi ini menolak akses data untuk akun suspended, membatasi percobaan pairing Telegram, dan menambahkan operasi finansial atomik. Constraint nominal transaksi berlaku untuk perubahan baru. Bersihkan data lama yang tidak valid sebelum memvalidasi constraint penuh.

#### Step 7 — Target keuangan dan pencarian laporan
```sql
-- Jalankan isi file: supabase/migrations/20261116000000_financial_goals_and_transaction_search.sql
```

Migrasi ini membuat tabel target keuangan dengan RLS akun aktif dan fungsi pencarian transaksi berhalaman yang dibatasi rentang tanggal. Jalankan satu kali setelah migrasi sebelumnya; fitur target dan laporan baru memerlukannya.

#### Step 8 — Dompet e-wallet dan pembelian aset
```sql
-- Jalankan isi file: supabase/migrations/20261117000000_wallets_asset_purchases.sql
```

Migrasi ini mengizinkan jenis dompet e-wallet dan menambahkan fungsi atomik untuk menyimpan pembelian aset bersama transaksi pengeluaran kategori Investasi. Jalankan satu kali setelah migrasi sebelumnya. Pembelian dari dompet mengurangi saldo dompet dan menambah nilai aset.

#### Step 9 — Comprehensive Upgrade (Security, Stats, Category/Wallet RPC, Cairkan Aset, Target & Filter Dompet)
```sql
-- Jalankan isi file: supabase/migrations/20261118000000_comprehensive_upgrade.sql
```

Migrasi ini menambahkan:
- Trigger `prevent_admin_lockout` untuk mencegah admin men-suspend/mendemosi diri sendiri maupun admin aktif terakhir
- RPC `get_admin_platform_stats()` untuk statistik global admin panel
- RPC `rename_category_with_transactions()`, `delete_category()`, `delete_wallet()`, `liquidate_asset()`, `contribute_to_goal()`
- Pembaruan `search_user_transactions()` dengan filter opsional `p_wallet_id`

#### Step 10 — Hardening Aset Multi-Tipe, Profil Display Name & Hapus Dompet
```sql
-- Jalankan isi file: supabase/migrations/20261120000000_hardening_assets_profile_wallets.sql
```

Migrasi ini menambahkan/memperbarui:
- RPC `public.update_own_display_name(text)` agar seluruh pengguna (non-admin sekalipun) dapat mengubah nama tampilan profil dengan aman
- Pembaruan atomik `create_asset_with_expense()`, `top_up_asset()`, dan `liquidate_asset()` untuk mendukung `Crypto`, `Emas`, `USD`, `Saham`, `Cash`, dan `Other` beserta `unit_label`, `price_per_unit`, dan `buy_price` dalam satu transaksi database
- Hardening `delete_wallet()` untuk mempertahankan saldo awal serta riwayat transaksi/transfer non-internal saat dompet dihapus

#### Step 11 — OAuth Display Name Fallback
```sql
-- Jalankan isi file: supabase/migrations/20261124000000_oauth_onboarding_display_name.sql
```

Memperbarui trigger `handle_new_user()` agar menyertakan fallback `full_name` / `name` dari Google OAuth metadata saat membuat profil baru.

#### Step 12 — Normalisasi Kategori, Search Filter & Rename RPC
```sql
-- Jalankan isi file: supabase/migrations/20261125000000_normalize_categories_and_search.sql
```

Migrasi idempoten ini:
- Memperbarui `search_user_transactions()` agar filter `p_category` bersifat *case-insensitive* (tanpa spasi berlebih) dan filter `p_wallet_id` ikut menyertakan transaksi lama ber-`wallet_id IS NULL` saat memfilter dompet utama
- Memperbarui `rename_category_with_transactions()` agar mencocokkan varian huruf besar-kecil secara menyeluruh di transaksi, budget, dan jadwal rutin

#### Step 13 — Admin Audit Logs & Unlink Telegram RPC (Wave v3.20)
```sql
-- Jalankan isi file: supabase/migrations/20261125120000_admin_audit_and_telegram_unlink.sql
```

Migrasi idempoten ini menambahkan tabel `public.admin_audit_logs` beserta kebijakan RLS admin dan RPC `admin_log_action()` serta `admin_unlink_user_telegram()`.
- Membersihkan spasi dan menyelaraskan kapitalisasi kategori historis agar sesuai tabel `categories` milik pengguna

#### Step 14 — Wave 1: Admin Hardening (first-user-wins DICABUT)
```sql
-- Jalankan isi file: supabase/migrations/20261128000000_wave1_admin_hardening.sql
```

Migrasi ini MENCABUT logika first-user-wins: `handle_new_user()` yang baru selalu memberi role `'user'` pada pendaftar baru, dan `UPDATE` langsung pada `profiles` dicabut dari `authenticated` (perubahan role/status hanya lewat service_role / edge function `admin-user-ops`). Migrasi ini TIDAK membuat admin baru — penunjukan admin pertama manual oleh pemilik WAJIB dilakukan sesudahnya (lihat `supabase/README.md`, bagian "Penunjukan admin pertama").

#### Step 15 — Wave 2: Log Cron (`cron_job_runs`)
```sql
-- Jalankan isi file: supabase/migrations/20261128010000_wave2_cron_job_runs.sql
```

Membuat tabel `cron_job_runs` (satu baris per pemanggilan job: status `running`/`ok`/`error`, jumlah created/notified/skipped, pesan error). Hanya service_role; RLS aktif tanpa policy.

#### Step 16 — Wave 2: Idempotency Antrean Offline
```sql
-- Jalankan isi file: supabase/migrations/20261128020000_wave2_offline_idempotency.sql
```

Setiap insert antrean offline membawa `idempotency_key` (unique per pengguna) supaya retry saat jaringan putus tidak membuat baris duplikat.

#### Step 17 — Wave 2: Bot Telegram Personal (Bring Your Own Bot)
```sql
-- Jalankan isi file: supabase/migrations/20261128030000_wave2_personal_telegram_bots.sql
```

Tiap pengguna memakai botnya sendiri (token terenkripsi AES-GCM di `telegram_bots`); OTP pairing disimpan sebagai hash HMAC, bukan plaintext. Tulis langsung `telegram_chats` / `telegram_pairings` dari klien dicabut — pairing hanya lewat RPC, chat hanya lewat webhook.

#### Step 18 — Wave 3: Database (History, OTP, RPC Aset/Goal)
```sql
-- Jalankan isi file: supabase/migrations/20261128040000_wave3_database.sql
```

Membuat tabel `asset_value_history` + `financial_goal_history` (beserta trigger pencatat), OTP Telegram HMAC-SHA256 + pepper Vault + rate-limit, dan RPC `create_asset_with_expense` / `top_up_asset` / `liquidate_asset` / `contribute_to_goal`. INSERT langsung ke `admin_audit_logs` dicabut (hanya lewat `admin_log_action()`).

#### Step 19 — Wave 3: RPC Transfer Antar Dompet
```sql
-- Jalankan isi file: supabase/migrations/20261128050000_wave3_transfer_rpc.sql
```

RPC `transfer_between_wallets()` — atomik, kunci kedua dompet `FOR UPDATE` urutan deterministik, cek kepemilikan + cek saldo setelah lock, idempotency key.

#### Step 20 — Wave 3: RPC Restore Backup
```sql
-- Jalankan isi file: supabase/migrations/20261128060000_wave3_restore_rpc.sql
```

RPC `restore_backup(p_payload jsonb)` — memulihkan dompet/kategori/transaksi/transfer/budget/goal/recurring/aset dari satu payload JSON dalam satu transaksi (gagal di satu item = rollback semua), dengan dedup + cek saldo per transfer.

#### Step 21 — Wave 3: WebAuthn (Passkey)
```sql
-- Jalankan isi file: supabase/migrations/20261128070000_wave3_webauthn.sql
```

Membuat tabel `webauthn_challenges` (deny-all eksplisit) + `webauthn_credentials` (SELECT/DELETE milik sendiri) untuk passkey/biometrik.

#### Step 22 — Wave 4: Hardening Rendah
```sql
-- Jalankan isi file: supabase/migrations/20261128080000_wave4_low_hardening.sql
```

CHECK nominal (transaksi/transfer/aset/history, dibuat `NOT VALID` supaya baris lama tidak diblokir) + pencabutan EXECUTE `cycle_for_date()` dari PUBLIC.

#### Step 23 — Wave 4: Perbaikan Revoke `cycle_for_date`
```sql
-- Jalankan isi file: supabase/migrations/20261128090000_wave4_cycle_for_date_revoke_fix.sql
```

Mencabut EXECUTE `cycle_for_date()` dari `public` DAN `anon` (revoke dari PUBLIC saja tidak menghapus grant eksplisit `anon` — pelajaran Wave 4), lalu memberi grant ke `authenticated` saja.

#### Step 24 — Aktivitas Terakhir Admin + Auto-Hapus Akun Dormant
```sql
-- Jalankan isi file: supabase/migrations/20261128100000_admin_last_activity_cleanup.sql
```

Kolom `profiles.last_activity_at` (disentuh klien via RPC `touch_own_activity()`) + `deletion_warning_sent_at`, dan fungsi pendukung auto-hapus akun dormant (peringatan hari ke-6, hapus hari ke-7).

#### Step 25 — Notifikasi In-App Admin
```sql
-- Jalankan isi file: supabase/migrations/20261128110000_admin_notifications.sql
```

Tabel `admin_notifications` + RPC `get_admin_notifications()` / `mark_admin_notification_read()` — peringatan H-1 dan konfirmasi hapus akun dormant sebagai notifikasi in-app khusus admin (pengganti email Resend yang dibatalkan Liandi 28 Nov 2026).

#### Step 26 — Gelombang 7a: RPC Cabut Sesi Pengguna
```sql
-- Jalankan isi file: supabase/migrations/20261128120000_admin_revoke_user_sessions.sql
```

RPC `admin_revoke_user_sessions(p_target_user_id)` (SECURITY DEFINER, `search_path` dipin ke `''`, EXECUTE hanya service_role) — menghapus SEMUA baris sesi target di `auth.sessions` supaya reset password oleh admin juga mencabut sesi target. Dipanggil edge function `admin-password` setelah password berhasil diubah.

#### Step 27 — Gelombang 7c: Optimistic Locking
```sql
-- Jalankan isi file: supabase/migrations/20261128130000_optimistic_locking.sql
```

Kolom `version` + trigger `bump_version` pada 6 tabel yang bisa diedit (`transactions`, `financial_goals`, `budgets`, `recurring`, `wallets`, `assets`), serta RPC `save_budget_checked()` dan `delete_wallet_checked()` (kunci baris `FOR UPDATE`, konflik versi dikembalikan ramah, bukan error mentah).

#### Step 28 — Hotfix P0: Transfer, Anggaran, dan PIN (42702)
```sql
-- Jalankan isi file: supabase/migrations/20261128140000_hotfix_ambiguous_id.sql
```

Memperbaiki `column reference "id" is ambiguous` (Postgres 42702) di `transfer_between_wallets` dan fungsi `RETURNS TABLE` lain — semua referensi kolom dikualifikasi (`w.id`, dst.). Migrasi BARU (migrasi lama yang sudah diterapkan tidak diedit) dan WAJIB diterapkan di produksi SEBELUM merge.

#### Step 29 — Hotfix Bug #1: Trigger `prevent_admin_lockout`
```sql
-- Jalankan isi file: supabase/migrations/20261129010000_hotfix_prevent_admin_lockout.sql
```

Kondisi pertama trigger diperbaiki (`old.role = 'admin'` ditambahkan) supaya `touch_own_activity` user biasa tidak lagi ditolak, plus heartbeat `touchOwnActivity()` di klien (tiap 60 detik saat tab terlihat, throttle 1x/jam).

#### Step 30 — Hotfix Bug #2: `ON CONFLICT` Aset
```sql
-- Jalankan isi file: supabase/migrations/20261129020000_hotfix_asset_on_conflict.sql
```

`ON CONFLICT (user_id, tipe, name)` di `create_asset_with_expense` / `liquidate_asset` diganti `ON CONFLICT ON CONSTRAINT` (nama constraint di-pin dari `pg_constraint`) karena daftar kolom bertabrakan dengan parameter OUT `tipe` (42702 yang sama).

#### Step 31 — Hotfix Bug #4: Guard Trigger History saat Hapus Akun
```sql
-- Jalankan isi file: supabase/migrations/20261129030000_hotfix_history_triggers_delete.sql
```

Trigger riwayat `record_asset_value_change()` / `record_financial_goal_change()` melewatkan insert bila `TG_OP='DELETE'` dan baris `auth.users` sudah tidak ada — supaya hapus akun (dan hapus aset/goal) tidak gagal total karena FK violation pada baris history.

#### Step 32 — Fondasi: Panel Kesehatan Cron Admin
```sql
-- Jalankan isi file: supabase/migrations/20261130010000_cron_health_admin.sql
```

RPC `get_cron_job_health()` (SECURITY DEFINER, gate `is_admin()`) — 1 baris per job terjadwal (recurring, account-cleanup, webauthn-purge, daily, snapshot, weekly) untuk panel "Kesehatan Cron" admin; job yang belum pernah jalan tetap muncul sebagai "Belum pernah jalan".

#### Step 33 — Sprint 1: Cek Saldo Dompet di RPC Aset/Goal
```sql
-- Jalankan isi file: supabase/migrations/20261130180000_sprint1_wallet_balance_checks.sql
```

Helper baru `wallet_balance_locked()` (kunci dompet `FOR UPDATE` + cek kepemilikan, saldo turunan dengan rumus identik `transfer_between_wallets`) dipakai `create_asset_with_expense`, `top_up_asset`, `contribute_to_goal` (tolak bila saldo kurang, sebelum mutasi), `liquidate_asset` (lock naik ke `FOR UPDATE`, uang masuk tanpa cek saldo), dan `restore_backup` (kunci semua dompet di peta sebelum insert). Transfer tidak diubah. Migrasi ini SUDAH diterapkan ke produksi saat pengujian (probe live PASS) sebelum PR-nya merge — bila menjalankan ulang dari repo bersih, jalankan file ini setelah Step 32.

#### Step 34 — Sprint 1 Tim A: DB Hardening (cabut INSERT history, serialisasi hash-chain, validasi actor audit)
```sql
-- Jalankan isi file: supabase/migrations/20261130120000_sprint1_db_hardening.sql
```

Empat RPC penulis riwayat (`create_asset_with_expense`, `top_up_asset`, `liquidate_asset`, `contribute_to_goal`) diubah menjadi SECURITY DEFINER (lewat `ALTER FUNCTION`, tanpa menyalin badan — badan live hasil hotfix tidak diregresi), lalu policy INSERT langsung ke `asset_value_history` / `financial_goal_history` dicabut + `REVOKE INSERT ... FROM authenticated` (policy SELECT dipertahankan, pengguna tetap bisa membaca riwayat sendiri). Hash-chain audit log diserialisasi: advisory lock `pg_advisory_xact_lock(20261128, 7)` di `chain_admin_audit_log_entry()` + kolom monotonik `admin_audit_logs.seq` (pengganti urutan `created_at, id` yang tidak deterministik bila `created_at` seri). `admin_log_action()` cabang service_role kini memvalidasi actor adalah admin aktif di `profiles` (email diambil dari `profiles`); `admin_revoke_user_sessions()` mendapat parameter actor `p_actor_user_id` + validasi yang sama (pemanggil `admin-password` diperbarui). Grant PUBLIC dipersempit (`handle_new_user()`, `admin_unlink_user_telegram()`), dan 7 tabel tanpa policy mendapat policy deny-all eksplisit (`USING (false)`).

#### Step 35 — Sprint 1 Integrasi: 4 RPC Kembali SECURITY DEFINER
```sql
-- Jalankan isi file: supabase/migrations/20261130200000_sprint1_security_definer_reapply.sql
```

Migrasi susulan integrasi Tim A + Tim B: karena migrasi Tim B (`20261130180000`, timestamp lebih besar) mendefinisikan ulang keempat RPC penulis history sebagai `security invoker`, deploy segar dari repo akan mengakhiri keempatnya sebagai invoker — padahal policy INSERT history sudah dicabut di Step 34, sehingga RPC pembelian/top-up/pencairan/goal gagal menulis history. Migrasi ini menerapkan ulang 4 baris `ALTER FUNCTION ... SECURITY DEFINER` yang sama dengan Step 34 (idempotent; di produksi tidak mengubah apa pun karena keempat RPC sudah definer) + guard yang gagal keras bila salah satunya bukan definer.

#### Step 36 — Sprint 1 Tindak Lanjut Run 8: 2 RPC Kategori Raise bila Target Bukan Milik Caller
```sql
-- Jalankan isi file: supabase/migrations/20261201020000_sprint1_rpc_notfound_hardening.sql
```

Tindak lanjut matriks isolasi run 8 (1 Des 2026): akun B memanggil `delete_category` dan `rename_category_with_transactions` dengan kategori milik akun A dan mendapat HTTP 204 — data A tidak berubah (bukan kebocoran), tapi sinyal API menyesatkan karena kedua fungsi `security invoker` dengan semua DML `user_id = auth.uid()` (0 baris terpengaruh → void → 204). Migrasi ini menambahkan pemeriksaan keberadaan di awal kedua fungsi (pola `delete_wallet`: `perform 1 ... for update; if not found then raise exception`) — `delete_category` raise `'Kategori tidak ditemukan.'`, `rename_category_with_transactions` raise `'Kategori lama tidak ditemukan.'` — sebelum DML apa pun. Keduanya tetap `SECURITY INVOKER`, grant tidak berubah, perilaku untuk kategori milik sendiri tidak berubah. Guard DO-block gagal keras bila raise tidak ada di badan live atau fungsi berubah jadi definer. Sudah diterapkan ke produksi sebelum merge (verifikasi live via `pg_get_functiondef`).

> **Status production MyKeu (1 Des 2026):** Step 37–44 sudah tercatat dengan isi SQL identik di Supabase. Timestamp remote berbeda dari nama file lokal; lihat [pemetaan audit-063](../anti-slop/audit-063-release-reconciliation-2026-12-01.md). Jangan jalankan ulang migration ini pada project tersebut. Step 1–36 sebelumnya diterapkan manual; jangan menjalankan `supabase db push` tanpa rekonsiliasi baseline yang terverifikasi.

#### Step 37 — Default Wallet Trigger Hardening
```sql
-- Jalankan isi file: supabase/migrations/20261201030000_pin_default_wallet_search_path.sql
```

Migrasi mengunci search path fungsi tanpa mengubah perilaku atau data. Terapkan sesudah review dan verifikasi.

#### Step 38 — Wallet Ownership and Least Privilege
```sql
-- Jalankan isi file: supabase/migrations/20261201040000_wallet_ownership_and_privileges.sql
```

Memerlukan PostgreSQL 15+. Validasi referensi wallet bersama pemiliknya, pertahankan referensi NULL dan perilaku penghapusan dompet, serta kurangi privilege non-DML. Jalankan hanya setelah regresi database berhasil, backup tersedia, dan perubahan production disetujui. Jangan menonaktifkan constraint bila migrasi gagal; investigasi terlebih dahulu. Workflow `database-regression.yml` memakai database disposable, bukan database production.

#### Step 39 — Active Account Financial RPC Guard
```sql
-- Jalankan isi file: supabase/migrations/20261201070000_financial_rpc_active_account.sql
```

Empat RPC finansial SECURITY DEFINER menolak profil nonaktif sebelum mutasi. Hak EXECUTE trigger-only dicabut dari role klien, tanpa mengubah trigger yang sudah terpasang. Rumus saldo, signature dan data tidak diubah.

#### Step 40 — Financial Insert Locking
```sql
-- Jalankan isi file: supabase/migrations/20261201100000_financial_insert_locking.sql
```

INSERT transaksi mengunci dompet yang dipakai setelah default wallet terisi. INSERT transfer mengunci kedua dompet berurutan dan memvalidasi saldo akhir, biaya dan sumber. Pencatatan pengeluaran historis tetap diperbolehkan; UPDATE/DELETE dan perubahan default wallet perlu audit lanjutan. Tes CI menggunakan dua koneksi paralel pada database disposable (READ COMMITTED).

#### Step 41 — Atomic Recurring
```sql
-- Jalankan isi file: supabase/migrations/20261201110000_atomic_recurring.sql
```

Terapkan migration sebelum deploy web dan ulang deploy Edge Function telegram-bot. RPC mengunci rule, membuat transaksi berkunci per rule/bulan dan memperbarui last_run dalam satu transaksi. last_run merepresentasikan bulan kejadian; tanggal transaksi tetap tanggal pencatatan. Cron mengejar jadwal lewat dalam bulan berjalan. Client lama masih dapat menulis langsung sampai diperbarui; tidak ada backfill transaksi historis.

#### Step 42 — Financial RPC Idempotency
```sql
-- Jalankan isi file: supabase/migrations/20261201120000_financial_rpc_idempotency.sql
```

Jalankan migration sebelum web release. Gateway execute_financial_request memakai registry privat per user/request UUID, menolak payload berbeda dengan key sama, dan menyimpan hasil dalam transaksi mutasi yang sama. RPC lama tetap kompatibel tetapi tidak terlindungi bila dipanggil tanpa key. Registry ikut terhapus ketika akun dihapus; jangan purge key sembarangan karena retry lama dapat mengulang mutasi. Restore dan lifecycle registry perlu pengujian lanjutan.

#### Step 43 — Financial Balance & Precision
```sql
-- Jalankan isi file: supabase/migrations/20261201130000_financial_balance_precision.sql
```

Helper saldo SQL dipakai RPC transfer, wallet_balance_locked dan trigger INSERT transfer. Top-up memakai 2 desimal nominal dan 12 desimal quantity. Pencairan menolak quantity melebihi aset dan penutupan yang meninggalkan nilai/quantity tak konsisten. Tidak ada rewrite histori. Pencairan penuh dengan laba/rugi terhadap nilai tercatat membutuhkan model realized P/L tersendiri; jangan memaksa nilai atau quantity agar lolos. Deploy ulang telegram-bot setelah migration dan CI lulus.

#### Step 44 — Restore Integrity
```sql
-- Jalankan isi file: supabase/migrations/20261201140000_restore_integrity.sql
```

Restore merge atomik memakai ID stabil sebelum fallback fingerprint dan cek saldo, memakai helper saldo bersama, serta mempertahankan last_run recurring. Klien tidak lagi fallback ke mutasi sekuensial. Backup dengan saldo awal negatif yang tidak didukung dibatalkan, bukan diubah menjadi nol. JSON backup aplikasi bukan backup penuh database: registry idempotency, histori audit, Auth, dan snapshot belum tercakup; restore lintas akun dan transfer historis tanpa referensi lengkap masih memiliki batasan. Tidak ada rewrite histori atau perubahan semantik utang.

> Untuk project yang sudah berjalan, jangan jalankan ulang `db/002_wallets.sql`. Pastikan tabel dasarnya sudah tersedia, lalu jalankan migrasi baru setelah migrasi hardening.
> **Rotasi Rahasia Cron**: Bila sebelumnya menggunakan nilai contoh di `supabase/schedule.sql`, wajib rotasi `CRON_SECRET` di Supabase Edge Function Secrets dan perbarui job `pg_cron` memakai placeholder `<PROJECT_REF>` serta secret acak minimal 32 karakter.

#### Step 45 — Katalog tema

```sql
-- Jalankan isi file: supabase/migrations/20261202001000_theme_catalog.sql
```

Jalankan sebelum mengaktifkan kontrol tema admin. Pengguna masuk dapat membaca pilihan. Hanya admin aktif yang dapat mengubah visibilitas Blue dan Pixel.

#### Step 46 — Biaya transfer saat menghapus dompet

```sql
-- Jalankan isi file: supabase/migrations/20261202013613_wallet_delete_preserve_transfer_fees.sql
```

Saldo awal kedua dompet dijumlahkan. Biaya transfer di antara keduanya dicatat sebagai pengeluaran pada tanggal asli, dengan referensi transfer sumber. Transfer yang melibatkan dompet lain dipindahkan ke dompet pengganti.

#### Step 47 — Dompet pengganti dengan saldo awal yang valid
```sql
-- Jalankan isi file: supabase/migrations/20261202015528_wallet_delete_choose_compatible_replacement.sql
```

Penghapusan memilih dompet pertama yang menghasilkan saldo awal gabungan nonnegatif. Saat dompet bawaan dihapus, transaksi lama yang masih memakai referensi kosong mengikuti dompet pengganti.

#### Step 48 — Sprint 2 Schema Additions (Realized P/L, Split Category, Recurring Frequency, Budget Rollover)
```sql
-- Jalankan isi file: supabase/migrations/20261203090000_sprint2_pnl_split_recurring_rollover.sql
```

Menambahkan kolom opsional non-destruktif untuk pencatatan P/L terealisasi di `asset_value_history`, pengelompokan `split_group_id` di `transactions`, frekuensi & penanda langganan di `recurring`, serta `rollover_enabled` / `rollover_cap` di `budgets`.

#### Step 49 — Sprint 3 Schema Additions (Credit Card / PayLater Wallets & Shared Workspaces RLS)
```sql
-- Jalankan isi file: supabase/migrations/20261203120000_sprint3_credit_wallets_and_workspaces.sql
```

Memperluas constraint `wallets.kind` untuk `credit_card` dan `paylater` (dengan `credit_limit`, `billing_day`, `due_day`) serta menambahkan tabel & RPC `workspaces`, `workspace_members`, `workspace_invites`, dan `workspace_transactions` ber-RLS zero-recursion (`is_workspace_member`).

#### Step 50 — Kontrak restore metadata

```sql
-- Jalankan isi file: supabase/migrations/20261205160100_restore_feature_metadata.sql
```

Jalankan sebelum web/Android yang memerlukan restore v2. Backup personal tidak berisi data workspace; uji round trip di database sementara.

#### Step 51 — Kalender posting rutin

```sql
-- Jalankan isi file: supabase/migrations/20261205160200_recurring_frequency_posting.sql
```

Jalankan sebelum deploy Edge Function Telegram yang baru. Validasi posting pada akun sintetis; jangan membuat transaksi susulan untuk periode lama tanpa review.

#### Step 52 — Split kategori atomik

```sql
-- Jalankan isi file: supabase/migrations/20261205160300_atomic_split_transactions.sql
```

Jalankan sebelum web/Android baru. Satu permintaan menyimpan satu grup secara utuh dan dapat diulang dengan identitas yang sama.

#### Step 53 — Agregat dan retensi kas bersama

```sql
-- Jalankan isi file: supabase/migrations/20261205160400_workspace_ledger_lifecycle.sql
```

Jalankan sebelum web/Android baru. Validasi anggota, total ledger, dan penghapusan akun sintetis tanpa kehilangan riwayat bersama.

#### Step 54 — Ganti nama dompet legacy bersaldo awal negatif

```sql
-- Jalankan isi file: supabase/migrations/20261207221500_wallet_rename_legacy_negative_opening.sql
```

Check constraint saldo awal diganti trigger penjaga: saldo awal yang baru dibuat negatif tetap ditolak, tetapi ganti nama/jenis dompet lama yang saldo awalnya sudah negatif tidak lagi ditolak. Jalankan sebelum web/Android baru; validasi rename dompet legacy pada akun sintetis.

#### Step 55 — Agregat keuangan server (fondasi muat bertahap)

```sql
-- Jalankan isi file: supabase/migrations/20261207235000_financial_aggregates.sql
```

RPC read-only `get_financial_aggregates()` (saldo per dompet, total kas, total + per-entitas utang/piutang) plus indeks `(user_id, tanggal)`. Klien memakainya sebagai pembanding bayangan; angka tampil tetap dari hitungan klien sampai paritas terbukti. Aman dijalankan sebelum/sesudah web baru — tanpa migrasi ini aplikasi jalan seperti sebelumnya.

#### Step 56 — Lampiran foto struk (bucket privat)

```sql
-- Jalankan isi file: supabase/migrations/20261208010000_receipt_attachments.sql
```

Bucket privat `receipt-attachments` (hanya JPEG hasil kompres klien, maks 1,5 MiB/berkas) + tabel `transaction_attachments` ber-RLS own-rows. Path wajib `<user_id>/<transaction_id>/<attachment_id>.jpg`; trigger menegakkan kepemilikan transaksi, maks 3 foto/transaksi, dan kuota 1.000 berkas/300 MiB per pengguna; policy storage menolak berkas tanpa baris metadata. Wajib dijalankan sebelum fitur foto dipakai — tanpa migrasi ini aplikasi jalan seperti sebelumnya dan unggahan foto ditolak dengan pesan ramah. Setelah migrasi, deploy ulang Edge Function `delete-account` + `account-cleanup` (pembersihan berkas saat akun dihapus).

#### Step 57 — Recurring fleksibel (interval, berakhir, lewati)

```sql
-- Jalankan isi file: supabase/migrations/20261208020000_recurring_flexible.sql
```

Kolom `interval_count` (1–12), `ends_on`, dan `skipped_dates` pada `recurring` + kalender kemunculan server yang sama dengan klien (interval N minggu/bulan, berhenti sesudah tanggal berakhir, kemunculan yang dilewati tidak diposting). Jadwal lama tidak berubah arti. Tanpa migrasi ini aplikasi jalan seperti sebelumnya dan pengaturan interval/berakhir/lewati ditolak dengan pesan ramah.

#### Step 58 — Multi-mata-uang per dompet

```sql
-- Jalankan isi file: supabase/migrations/20261208030000_multi_currency_wallets.sql
```

Kolom `currency` pada `wallets`/`transactions` (default `IDR`, dompet lama tidak bergeser) + `to_nominal`/`from_currency`/`to_currency`/`exchange_rate` pada `transfers`. Mata uang dompet dikunci sejak dibuat (trigger), transaksi mewarisi mata uang dompetnya di server, transfer beda mata uang wajib nominal masuk, agregat server memisahkan total per mata uang (`wallets_total` = IDR saja). Konversi tampilan hanya memakai kurs manual pengguna (settings `currencyRatesManual`). Tanpa migrasi ini aplikasi jalan seperti sebelumnya; membuat dompet valas/transfer beda mata uang ditolak dengan pesan ramah.

#### Step 59 — Re-auth segar operasi admin destruktif

```sql
-- Jalankan isi file: supabase/migrations/20261208040000_admin_reauth.sql
```

Hapus user, ubah role/status, putus Telegram, dan reset password user lain kini wajib bukti segar sekali pakai (TTL 5 menit, terikat aksi+target+detail) dari password admin sendiri / passkey / OAuth segar akun Google-only — sesi login lama saja ditolak server (`401 reauth_required`). Tabel `admin_reauth_proofs` (hash token saja) + `admin_reauth_attempts` (rate-limit ≥5 gagal/15 menit) deny-all untuk klien; challenge WebAuthn purpose `admin_reauth` terikat aksi admin; audit `reauth_failed`/`reauth_lockout`; EXECUTE `admin_unlink_user_telegram` + `admin_log_action` dicabut dari `authenticated`. URUTAN DEPLOY WAJIB: migrasi ini dulu, lalu deploy Edge Function `admin-reauth` (baru) + `admin-user-ops` + `admin-password` + `webauthn`, baru web/APK baru — web lama terhadap fungsi baru akan ditolak untuk operasi destruktif (aman, bukan bypass), dan fungsi lama terhadap web baru mengabaikan token bukti.

#### Step 60 — Penjaga dompet Rupiah untuk posting recurring

```sql
-- Jalankan isi file: supabase/migrations/20261208050000_recurring_idr_wallet_guard.sql
```

`post_recurring_occurrence_v2` kini hanya memposting ke dompet Rupiah: dompet bawaan adalah dompet IDR pertama, `p_wallet_id` valas ditolak dengan status `foreign_wallet_rejected`, dan akun tanpa dompet IDR mendapat status `no_idr_wallet` (jadwal tidak maju, tidak jatuh diam-diam ke dompet valas). Jalankan sesudah Step 57–59; klien v3.21.2 aman sebelum migrasi ini, perlindungan server penuh aktif sesudahnya.

#### Step 61 — Hardening grant (cabut akses anon bawaan)

```sql
-- Jalankan isi file: supabase/migrations/20261208060000_grant_hardening.sql
```

Mencabut seluruh grant `anon` pada tabel/sequence `public` lama, mencabut EXECUTE `public`/`anon` pada lima fungsi workspace SECURITY DEFINER, merapikan `transaction_attachments` menjadi hanya `select, insert, delete` untuk `authenticated`, dan mengubah default privileges agar objek baru tidak otomatis terbuka untuk `anon`/`authenticated`. Konsekuensi untuk migrasi berikutnya: setiap tabel/fungsi baru WAJIB memberi grant eksplisit seminimal mungkin + RLS — lupa grant akan gagal lantang (aman), bukan terbuka diam-diam. Jalankan sesudah Step 60.

#### Step 62 — Notifikasi pengguna + aktivitas bot/recurring (audit Kritis 1)

```sql
-- Jalankan isi file: supabase/migrations/20261210010000_user_notifications_activity.sql
```

Membuat `public.user_notifications` (RLS own-rows, klien hanya `select, update`; insert hanya service_role) untuk peringatan penghapusan akun nonaktif yang sampai ke pengguna sendiri, me-reset `deletion_warning_sent_at` saat pengguna aktif lagi, dan memasang trigger sentuh-aktivitas di `transactions`/`transfers` supaya aktivitas bot Telegram dan recurring terhitung. Sesudah migrasi, deploy ulang Edge Function `account-cleanup`. Jalankan sesudah Step 61.

#### Step 63 — Penanda anti-dobel pengingat opt-in Telegram (langkah 6 Catat Cepat)

```sql
-- Jalankan isi file: supabase/migrations/20261210020000_reminder_deliveries.sql
```

Membuat `public.reminder_deliveries` (PK `user_id, kind, period_key`; RLS aktif tanpa policy klien, hanya `service_role`) sebagai penanda terkirim pengingat opt-in bot Telegram — edge function mengklaim baris sebelum mengirim, jadi job yang tumpang tindih tidak mengirim dobel. Pengaturan opt-in-nya sendiri di `settings` per pengguna (tanpa migrasi). Sesudah migrasi: deploy ulang Edge Function `telegram-bot`, lalu jalankan ulang `supabase/schedule.sql` (job `mk-reminders` tiap jam menggantikan `mk-daily-reminder`/`mk-weekly-report` lama yang mengirim tanpa opt-in). Tanpa migrasi ini pengingat fail-closed (tidak dikirim). Jalankan sesudah Step 62.

#### Step 64 — Hitungan aktivasi anonim (langkah 8 Catat Cepat)

```sql
-- Jalankan isi file: supabase/migrations/20261210030000_activation_counts.sql
```

Membuat `public.activation_counts` (PK `day, step`; hanya tanggal WIB + nama langkah funnel + hitungan — tanpa user_id/email/IP/device/isi keuangan; RLS aktif tanpa policy klien + revoke eksplisit). Klien hanya bisa memanggil RPC `count_activation_step` sebagai `anon` dengan anon key publik (allowlist 8 langkah, plafon 10.000/langkah/hari, retensi ~400 hari); membaca agregat hanya admin lewat `get_activation_funnel` (`is_admin()`). Tanpa migrasi ini hitungan gagal diam-diam di klien dan panel funnel admin menampilkan pesan gagal — fitur lain tidak terpengaruh. Jalankan sesudah Step 63.

#### Step 65 — Muat awal satu RPC + indeks + bungkus auth.uid() policy (tambal lag putaran 2)

```sql
-- Jalankan isi file: supabase/migrations/20261210040000_initial_data_rpc.sql
```

Membuat RPC `get_initial_data()` (SECURITY INVOKER, EXECUTE hanya `authenticated`) yang mengembalikan persis baris/kolom/urutan 14 query muat awal klien sebagai satu jsonb — satu round-trip ke Supabase menggantikan 14 query paralel. Sekalian indeks `recurring(user_id)` + `assets(user_id)` dan membungkus `auth.uid()` menjadi `(select auth.uid())` di 26 policy RLS (23 `public` + 3 `storage.objects`) supaya dievaluasi sekali per query; makna policy tidak berubah. Klien aman SEBELUM migrasi ini (RPC belum ada = fallback otomatis ke 14 query lama), jadi urutan deploy bebas: web/APK baru boleh live dulu, migrasi menyusul sesudah merge. Jalankan sesudah Step 64.

#### Step 66 — Probe drift migrasi (tambal drift)

```sql
-- Jalankan isi file: supabase/migrations/20261211120000_migration_drift_probe.sql
```

Membuat RPC `migration_drift_snapshot()` (SECURITY DEFINER, EXECUTE hanya `service_role` — dicabut dari `public, anon, authenticated`) yang mengembalikan buku besar `supabase_migrations.schema_migrations` + nama fungsi `public` untuk pemeriksaan manual admin (probe mingguan GitHub Actions sejak Step 69 memakai role baca-saja, bukan service_role). Tanpa data pengguna. Setiap migrasi baru sesudah ini wajib dicatat di `supabase/migrations-manifest.json`; gerbang CI `scripts/check-migration-drift.mjs` gagal bila manifest tertinggal. Lihat `docs/MIGRATION-DRIFT.md`. Jalankan sesudah Step 65.

#### Step 67 — Rate limit refresh harga per pengguna (S1 rotasi kunci)

```sql
-- Jalankan isi file: supabase/migrations/20261215090000_rate_limit_refresh_prices.sql
```

Membuat `public.refresh_prices_rate_limits` + RPC atomik `claim_refresh_prices_slot(p_user_id)` (EXECUTE hanya `service_role`): refresh harga manual dibatasi 1x per 5 menit per pengguna, ditegakkan server sebelum fetch harga. Jalur cron tidak dibatasi. Tanpa migrasi ini Edge Function baru menolak refresh manual dengan 503 (fail-closed) — pasang migrasi SEBELUM deploy fungsi baru. Lihat `docs/ROTASI-KUNCI.md`. Jalankan sesudah Step 66.

#### Step 68 — Kuota Gemini bot persisten (S2 rotasi kunci)

```sql
-- Jalankan isi file: supabase/migrations/20261215090100_gemini_quota_persistent.sql
```

Membuat `public.gemini_quota_usage` + RPC atomik `consume_gemini_quota(p_user_id, p_kind, p_limit)` (EXECUTE hanya `service_role`): kuota AI bot Telegram (OCR 10/jam, parse 30/jam, insight 3/jam) kini tercatat di Postgres, bukan memori instance. Database gagal = AI ditolak sementara (fail-closed). Pasang SEBELUM deploy `telegram-bot` baru. Jalankan sesudah Step 67.

#### Step 69 — Role probe drift baca-saja (S5 rotasi kunci)

```sql
-- Jalankan isi file: supabase/migrations/20261215090200_drift_probe_readonly_role.sql
```

Membuat role Postgres `drift_probe_ro` TANPA password (password dibuat pemilik sendiri di luar repo) yang hanya punya `SELECT` pada `supabase_migrations.schema_migrations`. Probe drift mingguan GitHub Actions terhubung sebagai role ini lewat secret `DRIFT_PROBE_DATABASE_URL` — bukan lagi `service_role`. Langkah password + secret persisnya di `docs/ROTASI-KUNCI.md`. Jalankan sesudah Step 68.

#### Step 70 — Cabut grant INSERT `profiles` + hapus policy mati (C3)

```sql
-- Jalankan isi file: supabase/migrations/20261215140000_profiles_insert_grant_hardening.sql
```

Mencabut grant `INSERT` (level tabel + per-kolom) pada `public.profiles` dari `public, anon, authenticated` — profil hanya lahir dari trigger `handle_new_user()` atau `service_role`, klien login tidak pernah insert profil secara sah — dan menghapus policy mati `admins_update_profiles` (tidak pernah terpicu sejak `UPDATE` authenticated dicabut Gelombang 1; tanpa policy, RLS default-deny tetap menolak bila privilege kembali tanpa sengaja). `SELECT` profil sendiri dan jalur admin `service_role` tidak berubah. Regresi sintetis: `tests/sql/profiles-insert-grant-regression.sql`. **Sudah terpasang ke produksi** (D2 Gelombang U: catatan diperbarui — migrasi C3 `20261215140000` terpasang + tercatat buku besar; entri manifest berstatus applied). Jalankan sesudah Step 69.

#### Step 71 — Catat waktu ganti password (`profiles.password_changed_at`)

```sql
-- Jalankan isi file: supabase/migrations/20261223120000_password_changed_at.sql
```

Menambah kolom `profiles.password_changed_at` yang diisi trigger `AFTER UPDATE OF encrypted_password ON auth.users` (SECURITY DEFINER, bukan klien). `admin-reauth`, `delete-account`, dan pendaftaran passkey admin di `webauthn` menolak bukti password selama 24 jam sesudah password berganti, karena pemegang sesi curian bisa memilih password baru lewat `PUT /auth/v1/user` lalu memakainya sebagai "bukti segar" (audit 23 Des 2026). **Sudah terpasang ke produksi** dan tercatat di buku besar dengan versi `20261224034921` (entri manifest berstatus applied, `ledgerVersion` mengikuti buku besar); ketiga fungsi sudah di-deploy sesudahnya. Fungsi gagal tertutup bila kolom belum ada. Jalankan sesudah Step 70.

#### Step 72 — Policy RLS `is_active_user()` sebagai initplan (v3.27)

```sql
-- Jalankan isi file: supabase/migrations/20261227090000_rls_active_user_initplan.sql
```

Membuat ulang 19 policy yang memakai `public.is_active_user()` (11 "own rows", `users_read_own_chats`, 3 policy `transaction_attachments`, `workspace_members_delete_owner_or_self`, 3 policy `storage.objects` lampiran struk) dengan bentuk `(select public.is_active_user())`, supaya fungsi dievaluasi sekali per query, bukan per baris. Perintah, role, dan ekspresi lain tidak berubah. Regresi sintetis: `tests/sql/rls-active-user-initplan-regression.sql`. **Sudah terpasang ke produksi** (buku besar `20261227115219`, entri manifest applied). Jalankan sesudah Step 71.

#### Step 73 — Batas percobaan password hapus akun (v3.27)

```sql
-- Jalankan isi file: supabase/migrations/20261227090100_delete_account_password_attempts.sql
```

Membuat `public.delete_account_password_failures` (RLS deny-all, hanya `service_role`) + RPC `delete_account_begin_password_attempt` / `delete_account_clear_password_attempts` (EXECUTE hanya `service_role`). Edge Function `delete-account` mengunci verifikasi password setelah 5 gagal dalam 15 menit (429), sama dengan `admin-reauth`. Pasang SEBELUM deploy `delete-account` baru: fungsi gagal tertutup (500) bila RPC belum ada. Regresi sintetis: `tests/sql/delete-account-password-attempts-regression.sql`. **Sudah terpasang ke produksi** (buku besar `20261227115755`); `delete-account` baru di-deploy sesudahnya. Jalankan sesudah Step 72.

#### Step 74 — RPC tulis transaksi satu round-trip (v3.27)

```sql
-- Jalankan isi file: supabase/migrations/20261227090200_transaction_write_rpc_v2.sql
```

Menambah `add_transaction_v2`, `update_transaction_v2`, dan `sync_current_period_for_date` (SECURITY INVOKER, EXECUTE `authenticated`): insert/update + cek versi + `currentPeriod` dihitung server dalam satu transaksi. Klien web memakai RPC ini bila ada dan jatuh ke jalur PostgREST lama bila belum terpasang (PGRST202/404), jadi urutan deploy web vs migrasi bebas. Regresi sintetis: `tests/sql/transaction-write-rpc-v2-regression.sql`. **Sudah terpasang ke produksi** (buku besar `20261227115955`). Jalankan sesudah Step 73.

#### Step 75 — Pencatat error klien (v3.28)

```sql
-- Jalankan isi file: supabase/migrations/20261227130000_client_errors.sql
```

Membuat `public.client_errors` (RLS: SELECT hanya admin aktif lewat policy `is_admin()`, tanpa grant INSERT/UPDATE/DELETE untuk klien) + RPC `log_client_error` (SECURITY DEFINER, `search_path` kosong, EXECUTE hanya `authenticated`; anon dan akun nonaktif ditolak dengan `false`). Batas: 10 baris/menit dan 200 baris/24 jam per pengguna, payload mentah > 16 KB ditolak, pesan 300 / stack 2.000 / sumber 200 karakter. Email, token mirip JWT, string acak panjang, nominal (deret angka >= 4 digit di pesan), serta query string dan fragmen URL dibuang server-side oleh `client_error_scrub`; stack hanya menyimpan baris frame (`client_error_stack_frames`). Lock per pengguna memakai `pg_try_advisory_xact_lock` (kalah lock = `false`, tidak antre) dan dicek bersama batas laju sebelum regex penyaring. Klien `web/client-error-reporter.js` diam saja bila RPC belum ada, jadi urutan deploy web vs migrasi bebas. Regresi sintetis: `tests/sql/client-errors-regression.sql` + `tests/sql/client-errors-trylock.sh`. **Sudah terpasang ke produksi** (buku besar `20261227164650`).

#### Step 76 — Alarm Telegram bila cron mati (v3.28)

```sql
-- Jalankan isi file: supabase/migrations/20261227130100_cron_watchdog_alerts.sql
```

Membuat `public.cron_alert_deliveries` (anti-dobel, RLS deny-all, hanya `service_role`) + `cron_watchdog_claim_alerts()` (SECURITY INVOKER, EXECUTE hanya `service_role`). Job `cron_watchdog` di Edge Function `telegram-bot` (tiap jam, jadwal `mk-cron-watchdog` di `supabase/schedule.sql`) mengirim alarm ke chat Telegram admin aktif yang sudah pairing bila job tidak punya run `ok` dalam ambang (reminders 3 jam, job harian 26 jam) atau run terbarunya `error`. Paling banyak satu pesan per job per alasan per hari WIB; klaim dilepas bila tidak ada pesan yang terkirim. Urutan: migrasi ini, lalu deploy `telegram-bot` (`verify_jwt = false`), lalu jadwalkan `mk-cron-watchdog`. Regresi sintetis: `tests/sql/cron-watchdog-regression.sql`. **Sudah terpasang ke produksi** (buku besar `20261227164718`); `telegram-bot` v40 (`verify_jwt = false`) di-deploy sesudahnya dan jadwal `mk-cron-watchdog` aktif (run pertama `ok`, 0 alarm).

#### Step 77 — Retensi log pg_cron (v3.28)

```sql
-- Jalankan isi file: supabase/migrations/20261227130200_cron_log_retention.sql
```

Membuat `public.purge_cron_logs(p_keep_days)` (SECURITY INVOKER, EXECUTE dicabut dari klien): hapus `cron.job_run_details` lebih tua dari N hari (dilewati bila pg_cron tidak ada), `cron_job_runs` lebih tua dari max(N, 30) hari, `cron_alert_deliveries` dan `client_errors` lebih tua dari 30 hari. Run tercatat di `cron_job_runs` sebagai `cron-log-retention` sehingga watchdog Step 76 ikut memantaunya. Jadwal harian `mk-cron-log-retention` (04.00 WIB) ada di `supabase/schedule.sql`. Diuji juga di image `supabase/postgres` 17 dengan pg_cron sebagai role `postgres` non-superuser. Regresi sintetis: `tests/sql/cron-watchdog-regression.sql`. **Sudah terpasang ke produksi** (buku besar `20261227164740`); jadwal `mk-cron-log-retention` aktif dan run pertama manual `ok`.

#### Step 78 — Penangguhan otomatis dan peninjauan admin (v3.30.0)

~~~sql
-- Jalankan isi file: supabase/migrations/20261228160000_dormancy.sql
~~~

Migrasi [20261228160000_dormancy.sql](../supabase/migrations/20261228160000_dormancy.sql) menggantikan aturan tujuh hari. Aktivitas memakai kalender WIB. Login sebelum penangguhan, perubahan transaksi dan transfer, termasuk Telegram dan transaksi rutin, mengulang hitungan. Admin dan akun yang ditangguhkan manual dikecualikan.

| Hari | Peristiwa |
|---|---|
| 7, 14 | Pengingat di aplikasi dan melalui Telegram bila terhubung |
| 20 | Penangguhan otomatis setelah pengingat terdahulu, pencabutan sesi dan pemberitahuan admin |
| 21, 28 | Pengingat cara meminta aktivasi |
| 29 | Peringatan terakhir yang wajib tercatat |
| 30 | Penghapusan paling awal bila seluruh syarat terpenuhi |

Saat ditangguhkan, masuk untuk meminta persetujuan admin. Persetujuan mengulang hitungan. Penolakan mengakhiri penundaan dan membuka kesempatan meminta lagi setelah 24 jam selama akun masih tersedia dan batas belum lewat. Selama keputusan tertunda, batasnya tujuh hari setelah jadwal awal. Untuk akun lama yang baru mendapat pengingat, jadwal paling awal adalah dua hari kalender setelah penangguhan dan setelah peringatan akhir pada hari sebelumnya.

**Operasional.** Jeda hanya `mk-account-cleanup` saat pemasangan. Terapkan migrasi, cocokkan ledger dengan manifest, lalu pasang `admin-user-ops` dan `account-cleanup`. Tanpa `DORMANCY_ENABLED=true`, worker hanya menyimulasikan kelayakan dan mencatat run. Header `x-dry-run: true` tetap memaksa simulasi. Pastikan klien baru tersedia sebelum mengaktifkan tindakan nyata. Lihat [Audit 085](../anti-slop/audit-085-dormancy-review-2026-12-28.md).

#### Step 79 — Sesi Telegram

~~~sql
-- Jalankan isi file: supabase/migrations/20261229110000_telegram_pending_kinds.sql
~~~

Memperluas aturan jenis sesi untuk batch, konfirmasi dan input bertahap tanpa menghapus sesi lama. Sudah diterapkan pada proyek produksi dengan ledger `20261229032722`. Pasang sebelum deploy bot pada instalasi baru.

#### Step 80 — Masa tenggang akun tidak aktif

~~~sql
-- Jalankan isi file: supabase/migrations/20261230090000_dormancy_grace.sql
~~~

Sudah terpasang di produksi dengan ledger `20261230041041`. Fungsi `advance_dormancy` mensyaratkan minimal enam hari kalender WIB sejak pengingat sebelum penangguhan. Cron `mk-account-cleanup` tetap dijeda. Aktivasi memerlukan keputusan terpisah setelah simulasi.

#### Step 81 — Kurs valas harian sebagai usulan (v3.40)

```sql
-- Jalankan isi file: supabase/migrations/20261230130000_fx_rates_daily.sql
```

Membuat tabel global `public.fx_rates_daily` (PK `currency` + `rate_date`; kode ISO tiga huruf selain IDR, `rate_idr` > 0 dan < 1.000.000, `source` 1–40 karakter). RLS aktif: SELECT hanya `authenticated` (policy `using (true)`, pola `theme_catalog`), anon tanpa grant, tanpa grant/policy tulis untuk klien; hanya `service_role` yang menulis. Retensi 90 hari dijalankan job `fx_rates` sendiri: sesudah upsert berhasil, job menghapus baris dengan `rate_date` lebih tua dari 90 hari lewat `delete().lt('rate_date', cutoff)` memakai service role. Fungsi `purge_fx_rates_daily(p_keep_days)` (SECURITY INVOKER, EXECUTE hanya `service_role`) ikut dibuat migrasi ini tetapi tidak dipanggil siapa pun. Rencana drop-nya menunggu izin pemilik (lihat audit 094 dan `docs/SERAH-TERIMA.md`). `cron_watchdog_claim_alerts()` dibuat ulang dengan job `fx_rates` (ambang 26 jam). Job `fx_rates` di Edge Function `telegram-bot` (`fx-rates.ts` + `jobs.ts`, `verify_jwt = false`) mengambil kurs currency-api bertanggal untuk USD, SGD, MYR, EUR, JPY, SAR, AUD, CNY, GBP; satu nilai hilang, di luar rentang wajar, atau berubah lebih dari 10% dari kurs tersimpan terakhir (maks 30 hari ke belakang) membuat run error tanpa menulis apa pun; alasannya tercatat di `cron_job_runs`. Jadwal harian `mk-fx-rates` (07.00 WIB) ada di `supabase/schedule.sql`. Klien hanya membaca tabel ini untuk panel usulan di Pengaturan; kurs tersimpan pengguna baru berubah saat pengguna menekan "Pakai". Urutan: migrasi ini, lalu deploy `telegram-bot`, lalu jadwalkan `mk-fx-rates` dan jalankan sekali manual (sebelum run pertama watchdog menandai `fx_rates` belum pernah sukses). Regresi sintetis: `tests/sql/fx-rates-daily-regression.sql` + `tests/sql/cron-watchdog-regression.sql`. **Sudah terpasang di produksi.** Ledger `20261230110910`. Jalankan sesudah Step 80.

#### Step 82 — Versi pengaturan arisan dan kredit

~~~sql
-- Jalankan isi file: supabase/migrations/20261230130100_setting_write_token.sql
~~~

Kolom `write_token` dan trigger menandai perubahan pengaturan kredit serta arisan. Klien menolak penulisan jika versi yang dibaca telah berubah. Sudah terpasang di produksi dengan ledger `20261230110928`.

#### Step 83 — Jadwal akun lama dormancy dimulai dari hari ke-20

~~~sql
-- Jalankan isi file: supabase/migrations/20261230140000_dormancy_rebase_schedule.sql
~~~

Membuat ulang `advance_dormancy` dari Step 80 tanpa mengubah signature, `SECURITY DEFINER`, `search_path`, hak akses, maupun cek enam hari kalender sejak pengingat. Yang berubah hanya UPDATE saat penangguhan: `dormant_since` dimajukan paling jauh ke hari ke-20 (`greatest(base, hari ini - 20)`) dan `reminder_day` dipotong ke 20. Tanpa perubahan ini, akun yang sudah lama tidak aktif saat `DORMANCY_ENABLED` dinyalakan menerima peringatan akhir satu hari sesudah penangguhan dan bisa dihapus hari berikutnya. Dengan perubahan ini akun itu mengikuti pengingat hari ke-21 dan 28, peringatan hari ke-29, dan penghapusan paling cepat hari ke-30, sesuai Kebijakan Privasi dan Syarat. Akun yang ditangguhkan tepat di hari ke-20 tidak berubah jadwalnya. Regresi sintetis: `tests/sql/dormancy-rebase-schedule-regression.sql` (siklus penuh akun hari ke-100 dan akun normal). Sebelum terpasang, isinya diuji sebagai kandidat di `tests/sql/` supaya gerbang drift CI tetap hijau (pola `dormancy_grace`); berkasnya dipindah tanpa perubahan isi. **Sudah terpasang di produksi** dengan ledger `20261230160615`, diikuti deploy `account-cleanup` v15. Cron `mk-account-cleanup` tetap dijeda dan `DORMANCY_ENABLED` tetap mati sampai pemilik memutuskan aktivasi secara terpisah. Jalankan sesudah Step 82.

#### Step 84 — Arsip utang per kartu

~~~sql
-- Jalankan isi file: supabase/migrations/20261230163805_debt_archive.sql
~~~

Sudah terpasang di produksi dengan ledger `20261230163805`. Fungsi `archive_debt_v1` memeriksa pemilik dan versi transaksi. Fungsi `get_financial_aggregates` mengecualikan arsip dari saldo utang dan piutang. Bot v46 memakai aturan yang sama. Arsip tidak mencatat pembayaran. Klien lama bisa tetap menampilkan utang yang sudah diarsipkan. Gunakan versi terbaru sebelum memeriksa total.

#### Step 85 — Watchdog melewati jadwal cron yang sengaja dijeda

~~~sql
-- Jalankan isi file: supabase/migrations/20261230180000_watchdog_skip_paused_cron.sql
~~~

**Sudah terpasang** 31 Desember 2026 (ledger `20261231083622`). Watchdog melewati jadwal yang sengaja dijeda. Jadwal hilang atau nama yang juga dipakai jadwal aktif tetap diawasi. Fungsi `cron_jobs_paused()` hanya mengembalikan nama jadwal dan hanya dapat dijalankan oleh pemilik fungsi serta service_role. Regresi sintetis di `tests/sql/watchdog-skip-paused-regression.sql`. Jangan menjadwalkan ulang cron cleanup.

#### Step 86 — Indeks FK dan policy undangan workspace (advisor database)

~~~sql
-- Jalankan isi file: supabase/migrations/20261231090000_g7_db_advisor.sql
~~~

**Sudah terpasang ke produksi** 31 Desember 2026 (ledger `20261231082549`). Menambah indeks untuk lima foreign key tanpa indeks (`admin_audit_logs.actor_user_id`, `telegram_chats.user_id`, `telegram_pairings.user_id`, `unsuspend_requests.decided_by`, `workspace_invites.created_by`) dan membuat ulang policy `workspace_invites_select_owner` dengan `(select auth.uid())`, ekspresi yang sama dengan `20261210040000_initial_data_rpc.sql`. Sebelum migrasi, produksi memakai `created_by = auth.uid()` tanpa `select`. `count_activation_step` tetap boleh dipanggil `anon`; alasannya dicatat sebagai COMMENT. Tidak ada badan fungsi yang berubah. Regresi sintetis: `tests/sql/g7-db-advisor-regression.sql`.

#### Step 87 — Pengingat dormancy menyusul bila cron terlewat

~~~sql
-- Jalankan isi file: supabase/migrations/20261231090100_dormancy_reminder_catchup.sql
~~~

**Sudah terpasang ke produksi** 31 Desember 2026 (ledger `20261231082620`), bersama `account-cleanup` v16. Membuat ulang `advance_dormancy` dari Step 83 tanpa mengubah signature, `SECURITY DEFINER`, `search_path` maupun hak akses. Pengingat hari 14, 21 dan 28 menyusul bila hari tepatnya terlewat, paling banyak satu pengingat per panggilan dan tanpa pengingat ganda; penangguhan menunggu pengingat hari 14, jadi tidak pernah lebih cepat dari aturan lama. Regresi sintetis: `tests/sql/dormancy-reminder-catchup-regression.sql`, dan regresi dormancy lama diulang sesudah migrasi. Cron `mk-account-cleanup` tetap dijeda dan `DORMANCY_ENABLED` tidak diubah.

#### Step 88 — Kuota struk dari storage dan antrean berkas yatim

~~~sql
-- Kandidat: tests/sql/candidate-g8-receipt-integrity.sql
-- Sesudah terpasang: supabase/migrations/20270101090000_g8_receipt_integrity.sql
~~~

**Belum terpasang.** Kuota foto struk (1.000 berkas / 300 MiB) dihitung dari `storage.objects` di prefix `<uid>/` ditambah baris lampiran yang berkasnya belum terunggah, sehingga menghapus baris lampiran lalu mengunggah ulang tidak lagi melewati kuota. Trigger AFTER DELETE di `transaction_attachments` (DELETE langsung, cascade transaksi, cascade akun) mencatat path berkas ke tabel `receipt_purge_queue`; insert ulang dengan id sama mencabut path dari antrean. Guard insert lampiran menjadi SECURITY DEFINER dan menolak lampiran atas nama akun lain lebih dulu. Antrean diproses Edge `account-cleanup` (service_role, `storage.remove()`), jadi berkas dari antrean baru terhapus saat `account-cleanup` berjalan; selama cron `mk-account-cleanup` dijeda, antrean hanya terkumpul. Regresi sintetis: `tests/sql/g8-receipt-integrity-regression.sql`, diikuti `rls-active-user-initplan-regression.sql`. Urutan: izin pemilik, pasang isi kandidat lewat `apply_migration` dengan nama `g8_receipt_integrity`, pindahkan berkas tanpa perubahan isi dengan status `applied` dan ledger di manifest. Jalankan sesudah Step 87.

#### Step 89 — Email tersamar di log admin

~~~sql
-- Kandidat: tests/sql/candidate-g8-admin-log-email-mask.sql
-- Sesudah terpasang: supabase/migrations/20270101090100_g8_admin_log_email_mask.sql
~~~

**Belum terpasang.** Baris baru `admin_audit_logs` dan `admin_notifications` menyimpan email tersamar `a***@domain` di kolom lama serta SHA-256 dari `lower(trim(email))` di kolom `*_email_sha256`, lewat trigger BEFORE INSERT `trg_admin_audit_logs_0_mask_email` yang jalan sebelum trigger hash chain. Hash tanpa pepper, jadi bersifat pseudonim. Baris lama tidak diubah dan `verify_admin_audit_log_chain()` tetap cocok. Penulis log (`admin_log_action()`, `advance_dormancy()`, Edge Function) tidak perlu diubah. Regresi sintetis: `tests/sql/g8-admin-log-email-mask-regression.sql`, diikuti `dormancy-reminder-catchup-regression.sql`. Urutan: izin pemilik, `apply_migration` dengan nama `g8_admin_log_email_mask`, pindahkan berkas dengan status `applied` dan ledger. Jalankan sesudah Step 88.

#### Step 90 — Penanda Telegram untuk chat belum terpasang

~~~sql
-- Kandidat: tests/sql/candidate-g8-telegram-unpaired.sql
-- Sesudah terpasang: supabase/migrations/20270101090200_g8_telegram_unpaired.sql
~~~

**Belum terpasang.** Menambah kind `unpaired` di `telegram_pending` (payload kosong, kedaluwarsa satu jam). Kunci primer `(chat_id, kind)` membuat penanda atomik sehingga bot membalas chat yang belum terpasang paling banyak sekali per chat per jam. Kunci, grant, RLS dan payload kind lain tidak berubah. Regresi sintetis: `tests/sql/telegram-pending-kinds-regression.sql` dan `tests/sql/g8-telegram-unpaired-regression.sql`. Urutan: izin pemilik, `apply_migration` dengan nama `g8_telegram_unpaired`, pindahkan berkas dengan status `applied` dan ledger, baru deploy `telegram-bot` dari commit yang sama. Jalankan sesudah Step 89.

#### Step 91 — Tabel edge_errors, alarm per jam dan retensi tabel percobaan

~~~sql
-- Kandidat: tests/sql/candidate-g8-edge-errors.sql
-- Sesudah terpasang: supabase/migrations/20270101090300_g8_edge_errors.sql
~~~

**Belum terpasang.** Tabel `edge_errors` (RLS tanpa policy, tanpa user_id, chat_id atau email) dengan trigger yang menyaring token, JWT, kunci, email, UUID dan deret angka panjang serta membatasi 500 baris per fungsi per jam. Fungsi `edge_errors_claim_alerts` mengklaim alarm sekali per fungsi per jam WIB (pola `cron_watchdog_claim_alerts`). `purge_cron_logs` dibuat ulang dengan retensi `edge_errors` dan `edge_error_alerts` 30 hari, tabel percobaan (`admin_reauth_attempts`, `telegram_pairing_attempts`, `telegram_otp_creation_attempts`) 90 hari, dan `admin_notifications` yang sudah dibaca 180 hari. Helper `supabase/functions/_shared/edge-error-log.ts` belum dipakai fungsi mana pun; pemasangan `logEdgeError` dan pengirim alarm di job `cron_watchdog` adalah tindak lanjut sesudah step ini. Regresi sintetis: `tests/sql/g8-edge-errors-regression.sql`, diikuti `cron-watchdog-regression.sql`. Urutan: izin pemilik, `apply_migration` dengan nama `g8_edge_errors`, pindahkan berkas dengan status `applied` dan ledger. Jalankan sesudah Step 90.

### Impor transaksi CSV

Unduh template dari **Laporan & Ekspor**. Header yang digunakan adalah `tanggal,tipe,kategori,nominal,keterangan,dompet`; kolom `dompet` dan `keterangan` boleh dikosongkan. Tanggal memakai `YYYY-MM-DD`, tipe `Pemasukan` atau `Pengeluaran`, dan nominal berupa angka tanpa pemisah ribuan. Impor menerima maksimal 500 baris transaksi per file, menampilkan pratinjau, menolak baris yang tidak valid, dan melewati transaksi duplikat yang cocok.

### 3. Konfigurasi Supabase Auth

Di **Supabase → Authentication → URL Configuration & Settings**:

| Setting | Nilai |
|---|---|
| **Allow new users to sign up** | ✅ **ON** (wajib untuk registrasi mandiri) |
| **Email Confirmations** | Sesuai preferensi (ON = verifikasi email, OFF = langsung bisa login) |
| **Site URL** | `https://liandimiko.github.io/mykeuangan/` (atau domain kustom) |
| **Redirect URLs** | `https://liandimiko.github.io/mykeuangan/` (Web PWA) dan `com.mykeuguech.app://auth-callback` (Android APK/AAB) |

> ⚠️ **Berbeda dari setup lama**: versi sebelumnya menyarankan `Allow sign up = OFF`. Untuk multi-user, harus **ON**.
> 💡 **Produksi & Google Play Store**: Aktifkan provider **Google OAuth** (*Authentication → Providers → Google*) dengan Callback/Redirect URL menyertakan `com.mykeuguech.app://auth-callback`, dan pasang **Custom SMTP** gratis (seperti Brevo/Resend) di *Authentication → SMTP Settings* untuk menghilangkan batas 2 email/jam dan pembatasan penerima pada built-in SMTP Free Tier Supabase.

### 4. Deploy Edge Functions

Prasyarat: install [Supabase CLI](https://supabase.com/docs/guides/cli)

```bash
# Login ke Supabase CLI
supabase login

# Link ke project kamu
supabase link --project-ref <PROJECT_REF>

# Set secrets yang dibutuhkan (`https://localhost` wajib untuk origin WebView Android Capacitor)
supabase secrets set TELEGRAM_BOT_TOKEN=<token_dari_@BotFather>
supabase secrets set CRON_SECRET=<random_string_panjang_min_32_char>
supabase secrets set GEMINI_API_KEY=<api_key_gemini>
supabase secrets set ALLOWED_ORIGIN=https://<username>.github.io,https://localhost,http://localhost:4173

# Deploy edge function (--no-verify-jwt agar webhook Telegram bisa diakses server bot)
supabase functions deploy telegram-bot --no-verify-jwt

# Reset password, operasi admin (hapus user / putus Telegram) & hapus akun mandiri tetap memakai verifikasi JWT bawaan
supabase functions deploy admin-password
supabase functions deploy admin-user-ops
supabase functions deploy admin-reauth
supabase functions deploy webauthn
supabase functions deploy delete-account
```

Lalu daftarkan webhook bot ke Telegram:
```
https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<PROJECT_REF>.supabase.co/functions/v1/telegram-bot
```

### 5. GitHub Pages & Actions

1. Push kode ke branch `main`.
2. GitHub → *Settings → Pages → Source*: pilih **GitHub Actions**.
3. Workflow `.github/workflows/deploy.yml` otomatis menjalankan `npm run check`, kompilasi static Tailwind CSS, unduh vendor self-hosted, build `dist/`, dan deploy ke GitHub Pages.
4. *(Opsional jika `web/config.js` belum ada di repo atau memakai Fork)* Isi **GitHub Repository Secrets** `SUPABASE_URL` & `SUPABASE_ANON_KEY` (*Settings → Secrets and variables → Actions → Secrets*) agar `.github/workflows/deploy.yml` dan `.github/workflows/android-build.yml` dapat menyusun `web/config.js` saat CI berjalan.

---

## 🔧 Admin Panel

Menu **Panel Admin** otomatis muncul di sidebar untuk akun dengan `role = 'admin'` dan `status = 'active'`. Deploy Edge Function `admin-password` (dengan verifikasi JWT aktif) sebelum memakai fitur reset password pengguna.

**Fitur Admin Panel:**
- 📊 **Metrics**: Total pengguna, pengguna aktif, user suspended, dan total akun Telegram terhubung (`get_admin_platform_stats()`)
- 👥 **Tabel & Pencarian Pengguna**: Daftar desktop & kartu mobile lengkap dengan cari nama/email serta filter status (`Aktif`/`Suspended`) dan role (`Admin`/`User`)
- 🚫 **Suspend / Aktifkan Akun**: Memblokir/membuka akses data langsung di level RLS (`is_active_user()`) dengan proteksi self-lockout
- 🔑 **Toggle Role (`user` ↔ `admin`)**: Mengelola hak akses admin disertai proteksi agar tidak menurunkan diri sendiri
- 🔐 **Atur Password Pengguna Lain**: Menetapkan password baru melalui `admin-password`, plus tombol ganti password akun sendiri
- 🗑️ **Penghapusan Akun**: Penghapusan akun mandiri dilakukan user via **Pengaturan Akun & PIN** (memanggil Edge Function `delete-account`), sedangkan penghapusan akun user lain oleh pengelola dilakukan dari **Supabase Dashboard → Authentication → Users**

Catat riwayat rilis di `src/updates.html` dan `docs/CHANGELOG.md` setiap pembaruan; aplikasi tidak menulis ke GitHub saat runtime.

**Cara menjadi admin pertama:**
- Pendaftar baru tidak pernah otomatis menjadi admin. Admin pertama ditunjuk manual sekali lewat prosedur di [`supabase/README.md`](../supabase/README.md#penunjukan-admin-pertama-manual-wajib-setelah-migrasi-gelombang-1).
- Admin berikutnya ditunjuk lewat Panel Admin, bukan lewat SQL.

---

## 📱 Menghubungkan Telegram (Self-Service OTP)

User bisa menghubungkan akun ke Telegram Bot secara mandiri:

1. Di aplikasi web/Android → klik **"Hubungkan Telegram"** di sidebar
2. Sistem generate **OTP 8 digit** (berlaku 10 menit). Kode baru menggantikan kode pairing sebelumnya.
3. Buka Telegram, chat ke bot, kirim perintah:
   ```
   /link 12345678
   ```
   atau jika baru pertama kali pakai bot:
   ```
   /start PAIR_12345678
   ```
4. Bot akan konfirmasi: *"✅ Akun kamu berhasil dihubungkan!"*

Setelah terhubung, kamu bisa mencatat transaksi teks bebas/foto struk/voice note AI, cek `/saldo` & `/budget`, mencari histori via `/cari`, kelola `/recurring`, serta menerima pengingat & laporan otomatis dari cron job.

---

## 📲 PWA — Install sebagai Aplikasi

MyKeuGuech mendukung **Progressive Web App (Offline-First)**:

- **Di Android (Chrome)**: Buka situs → tekan **Install Aplikasi (PWA)** di sidebar atau banner browser
- **Di iOS (Safari)**: Share → **Add to Home Screen**
- **Di Desktop (Chrome/Edge)**: Ikon install di address bar

Fitur PWA:
- ✅ **Offline-First Read Cache**: Snapshot IndexedDB (`mykeuangan_offline_db` v2) menampilkan data terakhir saat dibuka tanpa internet
- ✅ **Offline Write Queue**: Transaksi baru/edit tetap tersimpan di antrean IndexedDB dan otomatis disinkronkan saat koneksi kembali (hingga 3× retry)
- ✅ **Self-Hosted Vendor Assets**: Supabase JS, Chart.js, SweetAlert2, Flatpickr, jsPDF, ikon Phosphor, dan font Inter diprecache ke `dist/vendor/` oleh Service Worker (`web/sw.js` Network-First HTML + SHA-256 cache busting)
- ✅ **Ikon Maskable & Tema Adaptif**: Konsisten di mode terang maupun gelap (`#0f172a`) dengan App Shortcuts (`?action=pengeluaran|pemasukan|scan|budgeting`)

---

## 🤖 Aplikasi Android (.apk / .aab — Capacitor 9)

MyKeuGuech tersedia sebagai aplikasi Android native berbasis **Capacitor 9** (`com.mykeuguech.app`) menargetkan **Android 16 (API 36)** / `minSdk 26`:

- **Cloud Build via GitHub Actions:** Build pada push ke `main` atau tag `v*` menyimpan paket CI sebagai artefak. Publikasi APK bertanda tangan dijalankan terpisah setelah verifikasi upgrade dan Google OAuth pada perangkat fisik. Pemeriksa pembaruan di aplikasi mendeteksi APK yang diterbitkan ke GitHub Releases — APK bertanda tangan diutamakan, APK debug diterima sebagai cadangan (jalur debug, 6 Des 2026). Mulai v3.25.0 APK release memakai rotasi kunci APK Signature Scheme v3: Android 9+ memakai kunci release dengan lineage yang disetujui kunci debug lama, Android 8.0–8.1 tetap kunci debug lama, jadi instalasi lama bisa update tanpa uninstall (lihat [docs/ANDROID_PLAYSTORE_GUIDE.md](../docs/ANDROID_PLAYSTORE_GUIDE.md) §3A.1). Keystore debug persisten CI wajib tetap hidup untuk setiap rilis.
- **Build Lokal 1-Perintah (Windows):** Setelah JDK 21 & Android SDK 36 siap, jalankan:
  ```powershell
  npm install
  npm run cap:keystore      # opsional: buat release keystore & panduan GitHub Secrets
  npm run cap:apk           # hasil: release\MyKeuGuech-v3.44.0-debug.apk
  npm run cap:apk:release   # hasil: release\MyKeuGuech-v3.44.0-release.apk (butuh keystore)
  npm run cap:aab           # hasil: release\MyKeuGuech-v3.44.0-release.aab
  ```
- **Kapabilitas Native dan Pembaruan:** Tombol *Back* Android bertahap, ekspor via **Android Share Sheet**, Google Sign-In Chrome Custom Tab dengan pemulihan *cold start* (`com.mykeuguech.app://auth-callback`), *SystemBars* dan *SplashScreen*. Web memakai `dist/version.json`; aplikasi Android kandidat 3.21.0 memeriksa aset APK yang benar-benar terbit di GitHub Releases, bukan sekadar versi web (signed diutamakan, debug sebagai cadangan). Instalasi lama tetap membawa pemeriksa update lamanya. Jangan memaksa uninstall: pergantian sertifikat hanya lewat rotasi kunci v3 di CI, dan gerbang publikasi menolak sertifikat selain pin `EXPECTED_RELEASE_CERT_SHA256` di `scripts/check-android-release.mjs`.
- **Panduan Lengkap & Rilis Play Store:** Lihat [docs/ANDROID_PLAYSTORE_GUIDE.md](../docs/ANDROID_PLAYSTORE_GUIDE.md) dan kit deklarasi [docs/PLAYSTORE_LISTING_KIT.md](../docs/PLAYSTORE_LISTING_KIT.md).

---

## 🔐 Keamanan & Catatan Penting

### web/config.js
File ini berisi Supabase URL dan **Anon Key**. Anon key **aman** untuk dipublikasikan karena:
- Dilindungi oleh **Row Level Security (RLS)** di semua tabel
- Hanya bisa baca/tulis data milik user yang sedang login

Namun jika kamu ingin repo **fully private**, pertimbangkan:
- Jadikan repo private di GitHub, atau
- Gunakan environment variable via GitHub Actions secrets (inject ke `config.js` saat build)

### CRON_SECRET
Nilai default `'27'` di versi lama **sangat lemah**. Ganti dengan string acak min 32 karakter:
```bash
supabase secrets set CRON_SECRET=$(openssl rand -base64 32)
```

### RLS (Row Level Security)
Semua tabel diproteksi RLS. User hanya bisa akses data miliknya. Admin aktif mendapat akses melalui fungsi `is_admin()` di tabel `profiles`. Akun suspended ditolak oleh kebijakan akses database.

### XSS Prevention
Data teks di-escape untuk konteks HTML. Event handler tidak boleh dibentuk dengan menginterpolasi data pengguna ke dalam kode inline.

### 🤖 Analisis Arus Keuangan AI (On-Demand Gemini)
- Di menu **Analisis AI** (`src/ai.html`) terdapat panel **Analisis Arus Keuangan AI (Gemini)**.
- Pengguna memasukkan **Gemini API Key** sendiri melalui tombol **Atur API Key Gemini** (key disimpan lokal di browser `localStorage` dan dikirim melalui header `x-goog-api-key`).
- **On-Demand**: AI **hanya** mengirim ringkasan payload arus kas ke Gemini 4 Hydrogen saat pengguna menekan tombol **Analisis Arus Keuangan** — tidak pernah berjalan otomatis di latar belakang.

---

## 🗺 Roadmap

Fase v1–v3.20 (Multi-User SaaS, Offline-First PWA, Native Android Capacitor 8, Admin Panel v2, & Enkripsi Backup AES-GCM) telah selesai. Fokus rilis berikutnya:

- [x] Web PWA Offline-First + IndexedDB Snapshot & Antrean Sinkronisasi Mutasi Penuh
- [x] Multi-aset (Crypto, Emas, USD, Saham), Bank e-Statement CSV Import & Ekspor PDF/Excel/AES-GCM JSON
- [x] Android App Capacitor 8 (API 36), Native Plugins (Camera/Haptics/LocalNotifications) & Cloud Build APK/AAB (`android-build.yml`)
- [x] Ekspansi Panel Admin (hapus akun user, putus tautan Telegram & audit log)
- [ ] Google Play Console Closed Testing (12 tester × 14 hari) & rilis Production — lihat [docs/PLAYSTORE_LISTING_KIT.md](../docs/PLAYSTORE_LISTING_KIT.md)
