Warning: truncated output (original token count: 59777)
Total output lines: 1277

# 💰 MyKeuGuech — Personal Finance App (Web PWA & Android)

> **v3.42.0** — Multi-User SaaS · Offline-First PWA · Android App (Capacitor 9 / API 36 · Material 3 · Biometric/Haptics/Camera/Notif) · Telegram Bot & Gemini 4 AI · Security Hardened

**v3.42.0 · Ringkasan dan navigasi** — Baca nominal lengkap di Dashboard dan Budgeting, buka keempat tab anggaran tanpa menggeser layar, lalu gunakan pintasan untuk menuju bagian Pengaturan.

**v3.41.0 · Riwayat dan arsip utang** — Periksa kemungkinan catatan ganda sebelum mengarsipkan pinjol, utang personal atau piutang. Arsip bisa dipulihkan dan tidak mencatat pembayaran.

**v3.40.1 · Evaluasi di Budgeting** — Buka Budgeting → Ringkasan untuk mencoba penghematan dan melihat dampaknya pada target. Dashboard tidak lagi mengulang evaluasi.

**v3.40.0 · Kredit, arisan dan riwayat** — Lihat tagihan PayLater, simulasikan cicilan kartu, tandai setoran arisan, telusuri mutasi dan periksa usulan jadwal tagihan sebelum menyimpan. Ekspor data tersedia di Pengaturan.

**v3.39.1 · Tampilan dan privasi** — Tombol catat di tampilan ringkas memakai tinta gelap pada tema Ramp. Evaluasi dan cadangan lokal memakai kamus bahasa aplikasi. Setelah penghapusan akun berhasil, aplikasi mencoba membersihkan salinan terenkripsi akun itu di perangkat yang dipakai. Logout biasa tetap menyimpan cadangan.

**v3.39.0 · Evaluasi bulanan dan cadangan perangkat** — Di Ringkasan, buka Evaluasi bulanan untuk membandingkan pengeluaran dua periode gajian IDR. Skor tabungan mencapai 100 bila sisa arus kas minimal 20% dari pemasukan. Simulasi mengurangi pengeluaran kategori terbesar dan mengalokasikan seluruh sisa ke target rupiah pertama yang belum tercapai. Angka berubah selama periode berjalan. Perhitungan dilakukan di perangkat.

Laporan → Cadangan lokal menyimpan hingga lima salinan terenkripsi per akun di perangkat. Pilih Aktifkan dan buat kata sandi khusus. Salinan pertama dibuat segera, berikutnya tiap 15 menit selama tab terlihat. Mengunci atau meninggalkan tab menghentikan sesi. Unduh salinan ke tempat aman sebelum membersihkan penyimpanan. Gunakan Pulihkan JSON untuk meninjau dan mengonfirmasi penggabungan. Foto struk dan kas bersama tidak disalin.

Widget Android 4×2 membuka formulir pengeluaran atau pemasukan. Pengingat evaluasi sekali untuk besok pukul 19.00 waktu perangkat dapat dibatalkan dengan mengetuk ulang. Tidak ada nominal dalam notifikasi.

**v3.34.0 · Telegram dan Mini App** — Buka `/menu` → Catat untuk memilih dompet IDR, kategori dan nominal sebelum menyimpan. Lainnya → Privasi membatasi balasan interaktif sampai dimatikan. Pesan lama dan pengingat terjadwal tetap terlihat. Dari Asisten AI, grafik dan estimasi dihitung lokal tanpa panggilan AI. Buka aplikasi menampilkan dashboard tujuh hari dengan autentikasi biasa. [Audit 088](./anti-slop/audit-088-telegram-roadmap-2026-12-29.md).

**v3.31.0 · Telegram** — Buka `/menu` untuk mencatat, melihat ringkasan dan grafik tujuh hari, atau mencari transaksi lewat kalender. Nominal tersembunyi di beranda. Pesan transaksi, perintah lama dan grafik yang dikirim tetap terlihat di chat. Bahasa menu tersedia di Lainnya. Tautan struk membuka aplikasi dan tetap memerlukan sesi pemilik. [Audit 087](./anti-slop/audit-087-telegram-menu-2026-12-29.md).

**Hotfix v3.30.1** — Pengaturan tetap responsif saat bot Telegram belum terhubung atau pemeriksaan gagal. Gunakan **Cek ulang status Telegram** untuk memeriksa kembali setelah menghubungkan bot. [Audit 086](./anti-slop/audit-086-settings-telegram-2026-12-28.md).

Aplikasi manajemen keuangan pribadi multi-user berbasis **Web PWA (GitHub Pages)** dan **Aplikasi Android (`.apk` / `.aab` via Capacitor 9)** dari satu codebase yang sama — dibangun dengan **Vanilla JS modular + Static Tailwind CSS + Supabase (PostgreSQL RLS & Deno Edge Functions) + Gemini 4 Hydrogen**.

🌐 **Live Web App (PWA):** [liandimiko.github.io/mykeuangan](https://liandimiko.github.io/mykeuangan/) · **Tentang / Landing:** [liandimiko.github.io/mykeuangan/landing.html](https://liandimiko.github.io/mykeuangan/landing.html) (halaman penjelasan publik; root tetap aplikasi)

[![Live PWA](https://img.shields.io/badge/Live%20PWA-GitHub%20Pages-4f46e5?logo=githubpages&logoColor=white)](https://liandimiko.github.io/mykeuangan/)
[![Version](https://img.shields.io/badge/Version-v3.42.0-10b981)](./src/updates.html)
[![Android](https://img.shields.io/badge/Android-Capacitor%209%20%7C%20API%2036-3DDC84?logo=android&logoColor=white)](#-aplikasi-android-apk--aab--capacitor-9)
[![Supabase](https://img.shields.io/badge/Backend-Supabase%20RLS-3ECF8E?logo=supabase&logoColor=white)](https://supabase.com)
[![PWA](https://img.shields.io/badge/PWA-Offline--First-blueviolet?logo=googlechrome)](#-pwa--install-sebagai-aplikasi)

> **Item keamanan terbuka (15 Des 2026):** JWT `service_role` legacy yang pernah ter-commit publik pada 13 Okt 2026 (commit `1dcb5ef`) **belum mati**. Aplikasi sudah pindah ke kunci format baru, tetapi kunci legacy baru benar-benar mati sesudah pemilik menonaktifkannya dan me-revoke legacy JWT secret di dashboard Supabase (langkah 8/8B), terbaca **Revoked**. Runbook: [`docs/ROTASI-KUNCI.md`](./docs/ROTASI-KUNCI.md). Allowlist commit lama di `.gitleaks.toml` bukan bukti kunci sudah mati.

---

## 📋 Daftar Isi

- [Fitur](#-fitur)
- [Struktur Proyek](#-struktur-proyek)
- [Quick Start (Lokal)](#-quick-start-lokal)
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
- [Changelog — What's New in v2.0](#-changelog--whats-new-in-v20)
- [Roadmap](#-roadmap)
- [Tech Stack](#-tech-stack)

---

## ✨ Fitur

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
│       └── 20261230163805_debt_archive.sql
│
├── docs/
│   ├── ANDROID_PLAYSTORE_GUIDE.md # Panduan build Android Capacitor 9 (API 36) & Play Console
│   ├── AUTH-CONFIG.md             # Checklist konfigurasi Supabase Auth yang diharapkan (v3.28)
│   ├── BACKUP-DB.md               # Backup DB terenkripsi + latihan restore, langkah isi secret (v3.28)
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

## 🚀 Quick Start (Lokal)

Prasyarat: **Node.js 22+**.

```powershell
# Clone repo
git clone https://github.com/LiandiMiko/mykeuangan.git
cd mykeuangan

# Install dependensi (Capacitor 9 + asset generator)
npm install

# Siapkan konfigurasi web/config.js (isi SUPABASE_URL & SUPABASE_ANON_KEY)
# lalu cek syntax JS/MJS + jalankan seluruh unit test
npm run check

# Build produksi Web PWA (unduh vendor lokal + kompilasi Tailwind CSS + bundle dist/)
npm run build:prod

# Jalankan server lokal di http://localhost:4173
npm run dev

# (Opsional) Build Debug APK Android 1-perintah (membutuhkan JDK 21 + Android SDK 36)
npm run cap:apk
```

> **Catatan**: Folder hasil build `dist/`, `web/vendor/`, `assets/`, `playstore-assets/`, dan `release/` otomatis diabaikan Git. Anda juga bisa membangun `.apk`/`.aab` langsung di cloud via GitHub Actions (`.github/workflows/android-build.yml`) tanpa menginstall Android Studio.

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

> **Status production MyKeu (1 Des 2026):** Step 37–44 sudah tercatat dengan isi SQL identik di Supabase. Timestamp remote berbeda dari nama file lokal; lihat [pemetaan audit-063](./anti-slop/audit-063-release-reconciliation-2026-12-01.md). Jangan jalankan ulang migration ini pada project tersebut. Step 1–36 sebelumnya diterapkan manual; jangan menjalankan `supabase db push` tanpa rekonsiliasi baseline yang terverifikasi.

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

Migrasi [20261228160000_dormancy.sql](./supabase/migrations/20261228160000_dormancy.sql) menggantikan aturan tujuh hari. Aktivitas memakai kalender WIB. Login sebelum penangguhan, perubahan transaksi dan transfer, termasuk Telegram dan transaksi rutin, mengulang hitungan. Admin dan akun yang ditangguhkan manual dikecualikan.

| Hari | Peristiwa |
|---|---|
| 7, 14 | Pengingat di aplikasi dan melalui Telegram bila terhubung |
| 20 | Penangguhan otomatis setelah pengingat terdahulu, pencabutan sesi dan pemberitahuan admin |
| 21, 28 | Pengingat cara meminta aktivasi |
| 29 | Peringatan terakhir yang wajib tercatat |
| 30 | Penghapusan paling awal bila seluruh syarat terpenuhi |

Saat ditangguhkan, masuk untuk meminta persetujuan admin. Persetujuan mengulang hitungan. Penolakan mengakhiri penundaan dan membuka kesempatan meminta lagi setelah 24 jam selama akun masih tersedia dan batas belum lewat. Selama keputusan tertunda, batasnya tujuh hari setelah jadwal awal. Untuk akun lama yang baru mendapat pengingat, jadwal paling awal adalah dua hari kalender setelah penangguhan dan setelah peringatan akhir pada hari sebelumnya.

**Operasional.** Jeda hanya `mk-account-cleanup` saat pemasangan. Terapkan migrasi, cocokkan ledger dengan manifest, lalu pasang `admin-user-ops` dan `account-cleanup`. Tanpa `DORMANCY_ENABLED=true`, worker hanya menyimulasikan kelayakan dan mencatat run. Header `x-dry-run: true` tetap memaksa simulasi. Pastikan klien baru tersedia sebelum mengaktifkan tindakan nyata. Lihat [Audit 085](./anti-slop/audit-085-dormancy-review-2026-12-28.md).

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
-- Kandidat: tests/sql/candidate-watchdog-skip-paused.sql
-- Sesudah terpasang: supabase/migrations/20261230180000_watchdog_skip_paused_cron.sql
~~~

**Belum terpasang.** Menambah `public.cron_jobs_paused()` (SECURITY DEFINER, `search_path` kosong, hanya mengembalikan nama jadwal pg_cron yang `active = false`, EXECUTE hanya `service_role`) dan membuat ulang `cron_watchdog_claim_alerts()` dengan nama jadwal per job. Job yang jadwalnya ada tetapi dijeda, misalnya `mk-account-cleanup`, tidak lagi memicu alarm basi harian; begitu jadwalnya diaktifkan, alarmnya kembali. Jadwal yang hilang tetap memicu alarm. Bila skema `cron` tidak ada atau tidak terbaca, tidak ada job yang dianggap dijeda. Regresi sintetis: `tests/sql/watchdog-skip-paused-regression.sql` (stub `cron.job`, di-rollback) dan `tests/sql/cron-watchdog-regression.sql` yang diulang sesudah kandidat. Urutan: izin pemilik, pasang isi kandidat lewat `apply_migration` dengan nama `watchdog_skip_paused_cron`, lalu pindahkan berkas ke `supabase/migrations/20261230180000_watchdog_skip_paused_cron.sql` tanpa perubahan isi dengan status `applied` dan ledger di manifest. Tidak ada deploy Edge Function. Jalankan sesudah Step 84.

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

Catat riwayat rilis di `src/updates.html` dan `README.md` setiap pembaruan; aplikasi tidak menulis ke GitHub saat runtime.

**Cara menjadi admin pertama:**
- User **pertama** yang mendaftar otomatis mendapat role `admin` via trigger `handle_new_user()`
- Akun tambahan (termasuk akun Google OAuth) dapat dipromosikan via Panel Admin atau query `UPDATE public.profiles SET role = 'admin', status = 'active' WHERE email = '...';` di Supabase SQL Editor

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

- **Cloud Build via GitHub Actions:** Build pada push ke `main` atau tag `v*` menyimpan paket CI sebagai artefak. Publikasi APK bertanda tangan dijalankan terpisah setelah verifikasi upgrade dan Google OAuth pada perangkat fisik. Pemeriksa pembaruan di aplikasi mendeteksi APK yang diterbitkan ke GitHub Releases — APK bertanda tangan diutamakan, APK debug diterima sebagai cadangan (jalur debug, 6 Des 2026). Mulai v3.25.0 APK release memakai rotasi kunci APK Signature Scheme v3: Android 9+ memakai kunci release dengan lineage yang disetujui kunci debug lama, Android 8.0–8.1 tetap kunci debug lama, jadi instalasi lama bisa update tanpa uninstall (lihat [docs/ANDROID_PLAYSTORE_GUIDE.md](./docs/ANDROID_PLAYSTORE_GUIDE.md) §3A.1). Keystore debug persisten CI wajib tetap hidup untuk setiap rilis.
- **Build Lokal 1-Perintah (Windows):** Setelah JDK 21 & Android SDK 36 siap, jalankan:
  ```powershell
  npm install
  npm run cap:keystore      # opsional: buat release keystore & panduan GitHub Secrets
  npm run cap:apk           # hasil: release\MyKeuGuech-v3.42.0-debug.apk
  npm run cap:apk:release   # hasil: release\MyKeuGuech-v3.42.0-release.apk (butuh keystore)
  npm run cap:aab           # hasil: release\MyKeuGuech-v3.42.0-release.aab
  ```
- **Kapabilitas Native dan Pembaruan:** Tombol *Back* Android bertahap, ekspor via **Android Share Sheet**, Google Sign-In Chrome Custom Tab dengan pemulihan *cold start* (`com.mykeuguech.app://auth-callback`), *SystemBars* dan *SplashScreen*. Web memakai `dist/version.json`; aplikasi Android kandidat 3.21.0 memeriksa aset APK yang benar-benar terbit di GitHub Releases, bukan sekadar versi web (signed diutamakan, debug sebagai cadangan). Instalasi lama tetap membawa pemeriksa update lamanya. Jangan memaksa uninstall: pergantian sertifikat hanya lewat rotasi kunci v3 di CI, dan gerbang publikasi menolak sertifikat selain pin `EXPECTED_RELEASE_CERT_SHA256` di `scripts/check-android-release.mjs`.
- **Panduan Lengkap & Rilis Play Store:** Lihat [docs/ANDROID_PLAYSTORE_GUIDE.md](./docs/ANDROID_PLAYSTORE_GUIDE.md) dan kit deklarasi [docs/PLAYSTORE_LISTING_KIT.md](./docs/PLAYSTORE_LISTING_KIT.md).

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

## 📝 Changelog — What's New in v2.0

### 8 Desember 2026: Update Besar v3.21.0 (Gelombang 2–9 Roadmap)
- **Versi minor, bukan patch**: delapan gelombang fitur sekaligus di satu rilis (keputusan Liandi 8 Des: sisa gelombang digabung satu update besar), jadi 3.20.62 → **3.21.0** (versionCode 3021000, monoton di atas 3020062; update menimpa tanpa uninstall).
- **G2 Foto struk** (`af979a3`): lampiran permanen per transaksi (maks 3, kuota 1000 berkas/300MiB ditegakkan trigger DB), kompres+encode ulang JPEG di klien (EXIF/GPS terbuang), bucket privat `receipt-attachments` path `uid/tx/attachment.jpg`, RLS own-rows + policy storage hanya folder sendiri untuk baris metadata tercatat, signed URL 600 detik sebagai blob (CSP tetap ketat), thumbnail histori/dashboard, viewer, ganti/hapus, hapus transaksi+akun membersihkan berkas, antrean offline existing, backup JSON metadata saja. Migrasi `20261208010000` (Step 56).
- **G3 Duplikat transaksi** (`066470c`): satu ketuk dari histori/terakhir/laporan/kalender/transfer membuka form BARU terisi salinan bertanggal hari ini (belum tersimpan sampai Simpan ditekan). Pecah kategori utuh se-grup; split/reimburse hanya bila pasangan Piutang tepat satu (ambigu = transaksi biasa + peringatan, tidak menebak); transfer dua sisi + biaya; foto struk TIDAK ikut tersalin + banner pemberitahuan.
- **G4 Recurring fleksibel + rekomendasi pola** (`718cd08`): interval N minggu (1–4) / N bulan (1,2,3,6,12; contoh ganti oli 2 bulan sekali) dengan tanggal acuan fase, tanggal berakhir, lewati satu kemunculan (bisa dibatalkan); jadwal lama tidak berubah arti. Rekomendasi kandidat dihitung klien-side dari data pengguna itu sendiri (≥3 kemunculan, irama konsisten, nominal rapat di median; transfer/utang-piutang/split/reimburse/hasil posting dikecualikan), satu klik membuka form terisi untuk diedit, Abaikan tersimpan lokal per pengguna. Migrasi `20261208020000` (Step 57).
- **G5 Multi-mata-uang dompet** (`4f5a14a`): IDR/USD/SGD/EUR/GBP/AUD/JPY/MYR/CNY/USDT/USDC, mata uang dikunci sejak dompet dibuat, saldo valas terpisah dari total Rupiah (kekayaan bersih/budget/target/runway tetap IDR dan dilabeli), transaksi mewarisi mata uang dompet via trigger server, transfer beda mata uang mencatat nominal keluar+masuk+kurs tersirat, konversi hanya kurs manual pengguna berlabel sumber+tanggal, backup/restore/ekspor membawa mata uang, widget tetap saldo IDR. Migrasi `20261208030000` (Step 58).
- **G6 Re-auth admin destruktif** (`d35fedd`): hapus user/ubah role-status/putus Telegram/reset password user lain wajib bukti segar sekali pakai TTL 5 menit terikat actor+aksi+target+detail, diterbitkan Edge Function baru `admin-reauth` (password admin / OAuth segar Google-only) atau `webauthn` purpose `admin_reauth`, dikonsumsi atomik `admin-user-ops`/`admin-password`; sesi lama saja ditolak `401 reauth_required`, replay/kedaluwarsa/beda ikatan ditolak generik, rate-limit ≥5 gagal/15 menit, audit `reauth_failed`/`reauth_lockout`/`reauth_method`, bypass RPC klien dicabut. Migrasi `20261208040000` (Step 59).
- **G7 Kunci biometrik tanpa PIN** (`17f6ade`): sidik jari utama, verifikasi wajah bila sidik jari tidak didukung, PIN tidak lagi perlu dihafal — bahan kunci internal rahasia acak 256-bit terbungkus kunci Android Keystore terikat biometrik (`BiometricPrompt.CryptoObject`, invalidated saat enrollment berubah) / WebAuthn PRF di web, pemulihan password akun (bekerja offline sesudah pendaftaran); authenticator tanpa PRF = pendaftaran gagal jujur dan PIN lama dipertahankan. Audit + desain: `docs/audit-g7-kunci-biometrik.md`. Java native baru di `scripts/patch-android-project.mjs` — **belum terkompilasi lokal, CI APK yang membuktikan**.
- **G8 Efek suara pixel + getar** (`57ef950`): bunyi koin simpan, klik 8-bit aksi utama, bunyi hapus/gagal, getar halus konfirmasi penting; hanya tema Pixel, sakelar Pengaturan, diam saat terkunci/tersembunyi, `prefers-reduced-motion` mematikan getar.
- **G9 Widget Android + tema** (`105e6af`): widget 2x2/4x2 dirombak, pilihan tema mengikuti 5 tema resmi (Forest/Pink/Blue/Pixel/Ramp), saldo tersamar saat terkunci termasuk biolock G7 (regresi antar-gelombang yang ditemukan & diperbaiki di gelombang ini), snapshot-push tetap (tidak langsung ke Supabase).
- **Tes**: suite penuh **1161/1161 lolos di WIB dan UTC** (1074 + 87 tes baru delapan gelombang); `check:syntax` + build sukses (v3.21.0/3021000); Playwright demo dashboard/form/histori/budgeting-recurring/pengaturan tanpa page error. Audit akhir skill: agency_agents code-reviewer menyerang diff keseluruhan, frontend-design/ui-ux-pro-max cek konsistensi, webapp-testing smoke demo, konoha bounded.
- **Setelah merge (berurutan, belum dikerjakan)**: migrasi `20261208010000` → `20261208020000` → `20261208030000` → `20261208040000`; deploy Edge Functions `delete-account`+`account-cleanup` (G2), lalu `admin-reauth` (baru)+`admin-user-ops`+`admin-password`+`webauthn` (G6, migrasi dulu); probe akun demo wajib sesudah migrasi (RLS foto struk dua pengguna, re-auth admin); APK v3.21.0 baru wajib (Java biometrik G7 + widget G9). Detail: `docs/roadmap-2026-12-07.md`.

### 7 Desember 2026: Update v3.20.61 (Tema Lama Dihapus Lagi + Animasi Diperbanyak)
- **Regresi tema diperbaiki**: audit v3.20.60 keliru menghidupkan lagi Indigo + Mission Control yang memang sengaja dihapus Liandi. Pemilih tema kembali 5 (Forest/Pink/Blue/Pixel/Ramp), `DEFAULT_THEMES` dikembalikan, preferensi tersimpan kedua tema dikoersi ke Forest, guard test + koreksi `docs/audit-2026-12-07.md` supaya tidak terulang.
- **Tes**: suite penuh **1062/1062 lolos di WIB dan UTC** (1060 + 2 tes animasi baru); `check:syntax` + build sukses (v3.20.61/3020061). APK publik masih v3.20.60.
- **Animasi diperbanyak** atas permintaan Liandi ("animasinya kurang banyak"): transisi antar-view searah navigasi, ikon tab aktif pop, stagger daftar lebih kaya (12 item), count-up pemasukan/pengeluaran/saldo/investasi/hutang/piutang saat berubah, bar budget/target `scaleX` terisi, kilau pita siklus, umpan balik tekan, modal/toast springy, sorot item baru, animasi keluar item dihapus, shimmer skeleton, ikon empty melayang, transisi warna ganti tema. Transform/opacity saja, cepat, `prefers-reduced-motion` = tanpa gerak.

### 7 Desember 2026: Update v3.20.60 (Audit Menyeluruh + Rombak Tampilan & Animasi GSAP)
- **Audit menyeluruh** keamanan/fitur/tampilan dengan bukti file:baris — laporan lengkap `docs/audit-2026-12-07.md`. Tidak ada P0 keamanan. Diperbaiki sekalian: bot Telegram menolak chat grup (P1 — pairing di grup dulu memberi semua anggota grup akses sebagai pemilik akun), cache analisis AI tidak lagi menyimpan payload keuangan plaintext di localStorage (riwayat chat AI saat PIN aktif hanya di sessionStorage), `verify_jwt` ketujuh Edge Function terdeklarasi di `supabase/config.toml`.
- **Rombak tampilan + animasi (GSAP 3.13, vendor lokal ter-pin hash, bukan CDN)**: sistem motion `web/ui-motion.js` (transisi antar-view berurutan, stagger daftar, count-up kekayaan bersih hanya saat nilai berubah, FAB berputar, kartu Catat Kilat stagger), **pita siklus gajian** di hero ("Hari ke-X dari Y"), token motion bersama, target sentuh form/tren/hero 44px, delta hero 12px. `prefers-reduced-motion` = tanpa animasi; tanpa GSAP = state akhir langsung.
- **Tema Indigo + Mission Control hidup lagi** (CSS+font dulu terkirim tapi tidak bisa dipilih; preferensi lama dikoersi diam-diam ke Forest), **hash routing ringan** (tombol Back per view, deep-link `#histori` dll.), fokus heading saat ganti view, `content-visibility` daftar histori.
- **Tes**: suite penuh **1060/1060 lolos di WIB dan UTC** (1050 sebelumnya + 10 tes baru audit/rombak/Telegram-grup); `npm run check:syntax` lolos (166 JS/MJS, 14 TS, 3 inline HTML); `npm run build` sukses (`dist/version.json` v3.20.60 / versionCode 3020060, min v3.19.1); screenshot demo Playwright (Ramp/Forest/Mission, 390px) tanpa page error. Belum terverifikasi di HP asli: rasa motion, tombol Back Android, guard grup Telegram dengan bot asli. APK publik masih v3.20.59; publikasi APK langkah terpisah setelah merge.

### 7 Desember 2026: Update v3.20.59 (Perbaikan Blank Putih Setelah Memasukkan PIN)

- **Bug yang diperbaiki**: setelah update dan memasukkan PIN, aplikasi bisa berhenti di layar skeleton putih dan tidak pernah menampilkan dashboard (dilaporkan Liandi di dua HP, 7 Des 2026). Penyebabnya: saat aplikasi dibuka, dua bagian aplikasi (pemuatan data awal dan pemulihan sesi) sama-sama meminta verifikasi PIN pada saat yang bersamaan. Panggilan kedua bisa dianggap "sudah terbuka" padahal PIN belum dimasukkan, atau membuka prompt PIN kedua yang menggantikan prompt pertama — prompt yang tergantikan dihitung sebagai PIN salah dan satu pemanggil menggantung, sehingga data tidak pernah dimuat. Bug ini bukan dari perubahan v3.20.57/v3.20.58 (keduanya tidak menyentuh jalur PIN), melainkan race lama yang baru terpicu ketika PIN terpasang.
- **Perbaikan**: verifikasi PIN kini single-flight — semua pemanggil bersamaan berbagi satu prompt PIN dan satu hasil, tidak ada yang dianggap terbuka sebelum PIN benar. Selain itu muat data awal diberi batas waktu 45 detik: bila pemulihan sesi gagal di tengah jalan, aplikasi menampilkan banner error dengan tombol Muat Ulang Data (atau data cache offline) alih-alih skeleton selamanya. Prompt PIN sendiri tidak dibatasi waktu.
- **Tes**: suite penuh **1050/1050 lolos di WIB dan UTC** (1048 sebelumnya + 2 tes baru: single-flight PIN dan timeout muat awal); `npm run check:syntax` lolos; `npm run build` sukses (`dist/version.json` v3.20.59 / versionCode 3020059, min v3.19.1).
- **Catatan versi**: **APK publik masih v3.20.58 dengan bug ini** — publikasi APK tetap butuh langkah rilis manual ke GitHub Releases. Pengguna yang sedang blank: tutup paksa aplikasi lalu buka lagi dan masukkan PIN; bila masih blank, masuk lewat versi web untuk sementara.

### 7 Desember 2026: Update v3.20.58 (Perbaikan Edit Dompet: Ganti Nama Saja Tidak Lagi Gagal)

- **Bug yang diperbaiki**: mengedit dompet hanya untuk mengganti nama (atau jenis) bisa gagal dengan pesan "Saldo awal dompet tidak valid." — dilaporkan Liandi saat mengganti nama "BCA (m-banking)" menjadi "BCA" (saldo tampil Rp1.483.400). Penyebabnya: form edit selalu mengirim saldo awal hasil hitung ulang ke server walaupun field saldo tidak disentuh, dan dompet lama yang saldo awalnya negatif (keadaan legacy yang diakui sistem) selalu ditolak server, sehingga dompet seperti itu tidak bisa di-rename sama sekali. Pembulatan tampilan saldo juga bisa membuat saldo awal baru sedikit negatif pada dompet bersaldo awal kecil.
- **Perbaikan**: saldo awal kini hanya dikirim/disentuh bila user benar-benar mengubah field saldo dari nilai tampil awal; edit nama/jenis/detail kredit saja tidak mengubah saldo awal. Bila perubahan saldo membuat saldo awal negatif, form menolak dengan pesan jelas dan mengarahkan ke fitur Sesuaikan Saldo untuk mencatat selisih sebagai transaksi penyesuaian — tidak ada penyesuaian diam-diam, dan aturan saldo awal tidak boleh negatif di server tetap berlaku.
- **Tes**: suite penuh **1048/1048 lolos di WIB dan UTC** (1043 sebelumnya + 5 tes baru perbaikan edit dompet); `npm run check:syntax` lolos; `npm run build` sukses (`dist/version.json` v3.20.58 / versionCode 3020058, min v3.19.1).
- **Catatan versi**: **APK publik masih v3.20.57 dengan bug ini** — publikasi APK tetap butuh langkah rilis manual ke GitHub Releases.

### 7 Desember 2026: Update v3.20.57 (Reimburse Otomatis ke Piutang)

- **Fitur Reimburse di form Pengeluaran**: checkbox baru di bagian "Lanjutan" (di samping Split Bill) — isi siapa yang ditagih (orang/kantor, ada chip cepat "Kantor" + saran dari daftar Piutang) dan jumlah reimburse yang secara default sama dengan nominal penuh. Contoh: kopi Rp97.300 di-reimburse ke Mas Hezron, bensin/GoCar di-reimburse kantor.
- **Otomatis langsung ke Piutang orang tersebut**: reimburse penuh dicatat sebagai satu transaksi Pengeluaran kategori `Piutang - <nama>` (keterangan `Reimburse <Kategori>: <catatan>`), sehingga saldo Piutang penagih langsung naik dan dompet berkurang sekali; reimburse sebagian membagi transaksi seperti Split Bill (sisa pribadi di kategori pilihan + porsi `Piutang - <nama>`). Nama baru otomatis ditambahkan sebagai entity Piutang; pelunasan memakai alur bayar Piutang yang sudah ada. Murni frontend memakai mekanisme Piutang yang ada — tanpa migrasi database.
- **Tidak bisa digabung**: mencentang Reimburse mematikan Split Bill + Pecah Kategori (dan Split Bill mematikan Reimburse); hanya untuk transaksi pengeluaran baru, box disembunyikan saat edit/Pemasukan (pola splitBillBox).
- **Tes**: suite penuh **1043/1043 lolos di WIB dan UTC** (1034 sebelumnya + 9 tes baru Reimburse); `npm run check:syntax` lolos; `npm run build` sukses (`dist/version.json` v3.20.57 / versionCode 3020057, min v3.19.1).
- **Catatan versi**: **APK publik masih v3.20.56 tanpa fitur Reimburse ini** — publikasi APK tetap butuh langkah rilis manual ke GitHub Releases. Belum diverifikasi di HP fisik.

### 6 Desember 2026: Update v3.20.56 (Aplikasi Mendeteksi Pembaruan dari APK Debug)

- **Pemeriksa pembaruan kini mendeteksi APK debug (PR #68)**: `evaluatePublishedAndroidRelease()` di `web/ui-feat-updates.js` dulu hanya menerima aset bernama persis `MyKeuGuech-<tag>-release.apk` (signed) — padahal semua rilis publik hanya berisi `MyKeuGuech-<tag>-debug.apk` (jalur debug), sehingga aplikasi tidak pernah menampilkan banner/popup update dan "Cek Pembaruan" manual selalu menjawab tidak ada paket bertanda tangan. Kini pemeriksa memilih aset signed bila ada, dan menerima `MyKeuGuech-<tag>-debug.apk` sebagai cadangan; hanya dua nama aset yang tepat untuk tag tersebut yang pernah dipilih, dan semua pengaman tetap persis (tag `vX.Y.Z` valid, bukan draft/prerelease, state `uploaded`, size > 0, versi terpasang harus lebih lama). Status kini membawa `androidPackageName` agar preferensi signed-atas-debug bisa diuji.
- **Alur setelah terdeteksi tidak berubah**: banner/popup tampil, "Update Sekarang" hanya membuka halaman tag rilis di GitHub Releases — tidak ada unduhan/instalasi senyap. Pesan `updates.android_no_signed_release` diperbarui di ID + EN (dan fallback JS) karena signed bukan lagi syarat wajib; nama kunci dipertahankan agar paritas kamus tetap berlaku.
- **Tes**: suite penuh **1034/1034 lolos di WIB dan UTC** (1032 sebelumnya + 2 tes baru); `npm run check:syntax` lolos; `npm run build` sukses (`dist/version.json` v3.20.56 / versionCode 3020056, min v3.19.1).
- **Catatan versi**: bump ini hanya mengubah label versi web (dan kartu rilis). **APK publik masih v3.20.55 tanpa perbaikan updater ini** — publikasi APK tetap butuh langkah rilis manual ke GitHub Releases. Perbaikan ini baru aktif setelah v3.20.56 terpasang di HP: v3.20.55 masih membawa pemeriksa lama (signed-only), jadi ia tidak bisa mendeteksi v3.20.56 sendiri. Belum diverifikasi di HP fisik (deteksi headless lewat payload tiruan + tes unit saja).

### 6 Desember 2026: Update v3.20.55 (Grafik Menyesuaikan Tiap Tema)

- **Tooltip grafik tidak lagi ketinggalan gaya Pixel (PR #66)**: grafik dibuat saat tema Pixel aktif tetap memakai tooltip hijau Game Boy + font Press Start 2P setelah tema diganti, karena `setTheme()` di `web/ui-shell.js` dulu hanya me-render ulang grafik portofolio. Kini ganti tema me-render ulang kelima grafik (tren, kekayaan bersih, portofolio, donat, bar budget) + bar alokasi DOM, masing-masing menghancurkan instance Chart.js lama dulu — direproduksi headless sebelum diperbaiki (tooltip `#0f380f` + stepped bertahan setelah switch ke Ramp).
- **Grafik menyesuaikan tiap tema (PR #66)**: satu dispatch `applyThemeToChartConfig()` di `web/ui-feat-charts.js` merutekan kelima grafik + bar alokasi + titik legenda: Ramp (baru) garis pemasukan lime `#e4f222` / pengeluaran charcoal `#1a1919` (terang) atau stone `#f4f2f0` (gelap), tooltip putih/kartu `#262421` + outline lime 3px radius 8, Inter 400, tension 0,35; Pixel tetap 8-bit utuh (delegasi ke `pixelizeChartConfig()`); Mission memakai `missionChartPalette()` penuh di tooltip juga (dulu sebagian default hitam); Forest + indigo/pink/blue/violet/emerald mengikuti `--color-brand` (palet generik, bukan khusus per tema).
- **Kontras tooltip Ramp**: tooltip Ramp lolos WCAG AA di kedua mode — judul 19,76:1 / isi 5,24:1 (terang), 13,86:1 / 6,14:1 (gelap). Tooltip sengaja putih, bukan charcoal, karena charcoal `#1a1919` menyatu dengan canvas gelap Ramp yang juga `#1a1919`. Lime tidak pernah jadi teks (1,23:1 di putih) — hanya warna garis/data.
- **Tes**: suite penuh **1032/1032 lolos di WIB dan UTC** (1021 sebelumnya + 11 tes baru); `npm run check:syntax` lolos; `npm run build` sukses (`dist/version.json` v3.20.55 / versionCode 3020055, min v3.19.1).
- **Catatan versi**: bump ini hanya mengubah label versi web (dan kartu rilis). **APK publik masih v3.20.54 tanpa perbaikan grafik ini** — publikasi APK tetap butuh workflow Android manual (`publish_release` + `device_qa_confirmed`). Belum diverifikasi di HP fisik (pratinjau headless 360px saja).

### 6 Desember 2026: Update v3.20.54 (Tema Ramp — Putih + Lime)

- **Tema baru Ramp — putih + stone, aksen lime (PR #64)**: tema ke-5 di pemilih tema (`src/styles.html`, `web/ui-shell.js`): halaman putih, kartu stone `#f4f2f0` radius 12px tanpa bayangan, sidebar gelap charcoal dengan garis lime 3px di menu aktif, tombol utama lime `#e4f222` dengan teks hitam, tombol kedua charcoal. Lime tidak pernah dipakai sebagai warna teks. Font Inter (gratis) menggantikan Lausanne milik Ramp yang komersial; atribusi getdesign.md / awesome-design-md (VoltAgent) ada di komentar CSS. Ramp bukan pembuat tema ini.
- **Judul dua-nada di semua halaman (PR #64)**: 23 judul markup + 2 render-JS + 3 dinamis dipecah jadi klausa awal hitam pekat + lanjutan abu-abu muted lewat kunci i18n `*_lead` / `*_rest` eksplisit per bahasa (52 kunci baru, kamus 713 → 765 per bahasa, paritas terjaga) + helper `setTwoToneHeading()` — bukan pemotong kata otomatis. Judul satu kata tetap hitam penuh; judul utang sengaja tidak dua-nada karena warnanya menandai jenis utang.
- **Kontras + 2 bug yang diperbaiki saat pratinjau**: semua pasangan warna lolos WCAG AA (terburuk 4,64:1 terang / 5,51:1 gelap; muted terang 5,24:1 di atas putih, 4,69:1 di atas stone). Dua teks yang sempat nyaris tak terbaca sudah diperbaiki dengan tes regresi: tombol rentang grafik "6B" di mode gelap (1,11:1) dan lencana DEMO / skor AI / ubin ikon di atas lime (1,23:1).
- **Tes**: suite penuh **1018/1018 lolos di WIB dan UTC** (1015 awal + 3 tes Ramp baru); `npm run check:syntax` lolos; `npm run build` sukses (`dist/version.json` v3.20.54 / versionCode 3020054, min v3.19.1).
- **Catatan versi**: bump ini hanya mengubah label versi web (dan kartu rilis). **APK publik masih v3.20.53 tanpa tema Ramp** — publikasi APK tetap butuh workflow Android manual (`publish_release` + `device_qa_confirmed`). Mode gelap Ramp adalah inversi buatan, bukan sistem resmi Ramp. Belum diverifikasi di HP fisik (pratinjau headless 360px saja).

### 5 Desember 2026: Kandidat v3.20.53 (Stabilisasi Data Keuangan)

- Backup/restore mempertahankan konfigurasi baru, dengan penolakan jika backend belum mendukung formatnya.
- Posting rutin dan split kategori mempunyai aturan replay yang jelas. Kas bersama memakai agregat server, menyimpan riwayat saat akun dihapus, dan tidak menampilkan email anggota lain.
- Sebelum publikasi: terapkan migrasi Step 50–53 di staging, deploy Edge Telegram setelah migrasi, jalankan verifikasi pada data sintetis, dan cek continuity Android. Ini bukan catatan bahwa versi ini sudah diterapkan di produksi.

### 5 Desember 2026: Update v3.20.52 (Login Google Android)

Login Google di APK menggunakan kode PKCE dan dapat dilanjutkan setelah WebView dibuka kembali.

### 3 Desember 2026: Update v3.20.51 (Layar Awal Interaktif, Mode Demo Fitur Inti & Filter Rentang Grafik 3B/6B/12B/All)

- **Layar Awal Interaktif (`web/supabase-auth-ui.js`, `web/supabase-auth.js`, `src/styles.html`)**: Memperbarui panduan 4 langkah pertama install dengan segmented stepper klik-langsung, swipe layar/panah keyboard, tombol bahasa `ID | EN`, serta pratinjau interaktif Dompet (mask/unmask), Catat Kilat 1-Tap, dan Simulasi Budget langsung di kartu sambutan.
- **Mode Demo Fitur Inti (`web/supabase-api.js`, `web/ui-feat-offline.js`, `web/ui-shell.js`)**: Menambahkan sandbox in-memory (`window.startDemoMode()`) untuk mencoba Dashboard, Dompet/Transfer, Transaksi/Split, Laporan/Histori, dan Budgeting tanpa mendaftar, tanpa menulis antrean offline/snapshot, serta gerbang ramah untuk fitur cloud/AI/aset.
- **Deduplikasi Grafik Aset & Rentang Waktu `3B / 6B / 12B / All` (`src/aset.html`, `src/dashboard.html`, `src/budgeting.html`, `web/ui-feat-charts.js`, `web/ui-assets.js`, `web/finance-analysis-core.js`)**: Menghapus kartu `Net Worth Evolution` duplikat dari halaman Aset, memperluas batas series ke 60 siklus + fetch snapshot 5 tahun (`resolveChartCycleCount`, `filterSnapshotsByRange`), dan menambahkan kontrol rentang waktu di 3 grafik tren utama.
- [Audit 076](./anti-slop/audit-076-welcome-demo-and-chart-ranges-2026-12-03.md).

### 3 Desember 2026: Update v3.20.50 (Sprint 3 — Dompet Kartu Kredit/PayLater & Shared Workspace RLS Multi-Member)

- **Dompet Kartu Kredit & PayLater (`web/finance-analysis-core.js`, `web/supabase-core.js`, `web/supabase-portfolio.js`, `web/ui-wallets.js`, `web/ui-feat-modals.js`, `supabase/migrations/20261203120000_sprint3_credit_wallets_and_workspaces.sql`)**: Menambahkan jenis dompet `credit_card` dan `paylater` lengkap dengan limit kredit (`credit_limit`), tanggal cetak (`billing_day`), jatuh tempo (`due_day`), kalkulator utilisasi `computeCreditWalletSummary()`, kartu status di detail dompet, dan alur cepat **Bayar Tagihan Sekarang** lewat `openTransferModal('pay_credit')`.
- **Shared Workspace RLS Multi-Member (`src/settings.html`, `web/ui-feat-settings.js`, `web/supabase-planning.js`, `supabase/migrations/20261203120000_sprint3_credit_wallets_and_workspaces.sql`)**: Menambahkan buku kas kolaboratif (`workspaces`, `workspace_members`, `workspace_invites`, `workspace_transactions`) dengan kode undangan 1x pakai, kontrol peran `owner`/`editor`/`viewer` via RLS zero-recursion (`is_workspace_member()`), dan antarmuka manajemen di **Pengaturan → Workspace Bersama**.
- [Audit 075](./anti-slop/audit-075-sprint3-credit-wallets-and-workspaces-2026-12-03.md).

### 3 Desember 2026: Update v3.20.49 (Sprint 2 — Realized P/L Aset, Split Category + OCR, Jadwal Rutin Fleksibel & Budget Rollover)

- **Realized P/L & Timeline Aset/Target (`web/finance-analysis-portfolio.js`, `web/supabase-core.js`, `web/ui-assets.js`, `src/aset.html`, `supabase/migrations/20261203090000_sprint2_pnl_split_recurring_rollover.sql`)**: Menambahkan perhitungan `computePortfolioPnlAndTimeline()` untuk memisahkan untung/rugi belum terealisasi & terealisasi (likuidasi aset), menampilkan ringkasan modal vs nilai pasar, dan menyajikan riwayat perubahan aset & progres target dalam satu timeline terpadu.
- **Split Category + Itemized Receipt OCR (`src/form.html`, `web/ui-form.js`, `web/ui-feat-hooks.js`, `web/ui-feat-ai.js`, `web/finance-analysis-ai.js`, `web/supabase-records.js`)**: Mendukung pemecahan 1 transaksi pengeluaran ke beberapa kategori sekaligus (`split_group_id`) dan memperkaya prompt/parser struk Gemini agar mengekstrak `items[]` per kategori secara opsional untuk mengisi form split secara otomatis.
- **Jadwal Rutin Fleksibel + Radar Langganan (`web/finance-analysis-backup.js`, `web/ui-recurring.js`, `web/ui-feat-recurring.js`, `web/supabase-planning.js`, `src/budgeting.html`)**: Memperluas `getDueRecurringBills()` ke frekuensi `weekly`, `biweekly`, `monthly`, dan `yearly` berbasis `anchorDate` (batch catat mingguan/2-mingguan memakai idempotency key per occurrence), menambahkan `computeSubscriptionRadar()`, serta menampilkan kartu Radar Langganan Aktif (beban per bulan & tahun).
- **Budget Rollover & Sinking Funds (`web/finance-analysis-core.js`, `web/ui-budget.js`, `web/supabase-planning.js`)**: Menambahkan `computeBudgetRollovers()` (carry-over saldo budget sisa dari siklus sebelumnya + opsi `rolloverCap`), mempertahankannya di `api_copyBudget()`, serta menampilkannya lewat toggle di modal edit budget dan badge `+Rollover` pada kartu kategori.
- [Audit 074](./anti-slop/audit-074-sprint2-pnl-split-recurring-rollover-2026-12-03.md).

### 3 Desember 2026: Update v3.20.48 (Rekonsiliasi Saldo Dompet, Input Suara & Perbaikan Audit Fitur)

- **Rekonsiliasi Saldo Dompet & Input Suara (`web/ui-wallets.js`, `web/ui-feat-modals.js`, `web/ui-pro-quick.js`, `src/dashboard.html`, `src/form.html`, `src/i18n.html`)**: Menambahkan aksi **Sesuaikan Saldo** di modal detail dompet (`reconcileWalletBalance`) untuk mencatat selisih saldo aktual lewat transaksi berkategori `Penyesuaian Saldo` tanpa mengubah `openingBalance`/Net Worth historis; serta menambahkan tombol mikrofon **Input Suara** (`startVoiceQuickAdd`, `Web Speech API`) pada Catat Kilat dan Form Transaksi.
- **Deep-Link Widget & Keamanan Shortcut (`web/widget-snapshot.js`, `web/ui-feat-account.js`, `web/ui-feat-hooks.js`)**: Memastikan `consumeWidgetLaunchAction()` dan `handlePwaShortcutAction()` memeriksa `isDataReady` dan status kunci PIN **sebelum** mengonsumsi aksi peluncuran native/PWA, lalu memicu ulang aksi deep-link tepat sesudah PIN dibuka.
- **Validasi Bot, Budget, Recurring, Impor CSV & Ekspor (`supabase/functions/telegram-bot/*.ts`, `web/ui-budget.js`, `web/supabase-planning.js`, `web/ui-feat-recurring.js`, `web/ui-feat-updates.js`, `web/ui-reports.js`, `web/ui-assets.js`, `web/ui-feat-backup.js`)**: Menegakkan `validateNominal` pada `handleTarik` (nominal + fee) & `/budget set`, menghormati `primaryBankWalletId` pada `handleTarik` dan tagihan rutin, menyelaraskan validasi budget `> 0` & alert over `> 100%`, melakukan satu `refreshFromServer()` di akhir batch recurring, memicu `input.click()` impor CSV sinkron sebelum dialog dompet, menambah `truncate` baris aset, dan mengganti ekspor Excel ke format SpreadsheetML `.xml`.
- [Audit 073](./anti-slop/audit-073-feature-audit-and-quickwins-2026-12-03.md).

### 3 Desember 2026: Update v3.20.47 (Audit Konoha Gelombang 1–3 — Sesi PIN, Offline, Keamanan, UI/A11y & CI)

- **Pemulihan Sesi PIN, Hapus Akun Bersih & Keamanan Server (`web/supabase-auth.js`, `web/ui-feat-account.js`, `web/ui-delegated-actions.js`, `supabase/functions/webauthn/index.ts`, `supabase/functions/telegram-bot/*.ts`)**: Memperbaiki pembacaan `window.__mkFeat.pinSession` pada `bootAuth()` saat `<script defer>` berjalan sebelum modul fitur dimuat; menutup CORS fail-open dan validasi origin/`rpId` di `webauthn`; memblokir aksi global berbahaya di `ui-delegated-actions`; membersihkan arsip PIN, antrean lokal, dan store IndexedDB akun terhapus lewat `purgeDeletedAccount`; serta menambah kuota `consumeGeminiQuota(uid, 'parse')` (30/jam), isolasi tenant webhook bot personal, dan menghapus import tak terpakai di `jobs.ts`.
- **Ketahanan Offline, Dompet & State (`web/ui-feat-cache.js`, `web/ui-feat-offline.js`, `web/supabase-portfolio.js`, `web/ui-wallets.js`, `web/ui-state.js`, `web/ui-dashboard.js`, `web/ui-feat-updates.js`)**: Memfilter operasi di `mergeQueuedOfflineTx()` (menangani delete/update tanpa crash), melewati pre-check saldo saat replay transfer offline agar transfer > 50% saldo tidak menolak dirinya sendiri, mempertahankan `baseVersion`/`base` saat edit offline kedua, menyertakan `version,legacy_id` sesudah `api_deleteWallet`, mempertahankan saldo negatif saat mengedit dompet minus, menjaga sequence `saveCurrentPeriod()` terhadap respons out-of-order, menyimpan argumen `renderMoneyInsights()` saat `dismissInsight()`, dan menunggu `controllerchange` sebelum reload update SW.
- **UI Mobile, Aksesibilitas & Hardening CI/Android (`src/form.html`, `src/dashboard.html`, `src/Index.html`, `src/settings.html`, `src/i18n.html`, `.github/workflows/*.yml`, `scripts/android-widget/java/WidgetSnapshotPlugin.java`)**: Menaikkan bilah sticky simpan form transaksi agar tidak tertutup `#mobileBottomNav`, menambah aktivasi Enter/Space pada `role="button"`, memperbaiki role `#kalenderGrid` ke `region`, menyinkronkan `<html lang>`, menaikkan kontras tombol bahasa dark mode, memperketat `permissions:`/`env:`/`npm ci`/`--stacktrace --no-daemon`/concurrency di GitHub Actions, serta menjadikan `pendingAction` `volatile`.
- [Audit 072](./anti-slop/audit-072-konoha-wave1-p0-p1-fixes-2026-12-03.md).

### 2 Desember 2026: Update v3.20.46 (Rekonsiliasi Tema Auth, Relogin Bersih & Error Dompet Utama)

- **Tema Autentikasi & Chrome Browser (`web/supabase-auth-ui.js`, `web/supabase-auth.js`, `src/styles.html`, `web/ui-shell.js`)**: Mengambil tokenisasi tema layar login/daftar (`--mk-surface-card`, `--mk-text`, `--color-brand-ink`), latar gradien berbasis `--color-brand-light` & `--mk-surface-canvas`, CTA `--color-brand` → `--color-brand-hover`, tombol Daftar seragam, toggle kata sandi 44×44, cincin fokus input auth, serta sinkronisasi `meta[name="theme-color"]` sambil mempertahankan katalog 4 tema `origin/main` (Forest, Pink, Blue, Pixel).
- **Relogin Bersih, Pemisahan Error Dompet Utama & Boot Pixel (`web/supabase-auth.js`, `web/ui-wallets.js`, `src/i18n.html`, `web/ui-shell.js`)**: Memuat ulang aplikasi ketika login ulang terjadi sesudah sesi siap, memisahkan laporan error gagal clear penanda dompet utama (`wallet.primary_clear_failed`) pada `deleteWalletUI()` dan `editWallet()`, membuat `#mkPxBootOverlay` tembus klik (`pointer-events: none`) dengan pembersihan listener & timer, serta menormalkan 3 tes lintas-platform Windows (CRLF & backslash).
- [Audit 071](./anti-slop/audit-071-reconcile-auth-theme-session-wallet-2026-12-02.md).

### 2 Desember 2026: Update v3.20.45 (Dashboard dan Tema)

- Top bar HP satu baris. Tren enam siklus ada di Net Worth dan indikator sinkronisasi hanya tampil jika ada status yang perlu dilihat.
- Pilihan tema terdiri dari Forest, Pink, Blue, dan Pixel. Admin dapat mengatur visibilitas Blue dan Pixel setelah migrasi.
- Bintang di samping nama rekening menandai dompet utama. Startup menjalankan kembali seluruh alur render Dashboard.
- Penghapusan dompet mempertahankan saldo dan mencatat biaya transfer lama pada tanggal aslinya.
- [Audit 069](./anti-slop/audit-069-dashboard-platform-review-2026-12-02.md).

### 1 Desember 2026: Update v3.20.44 (Top Bar Mobile)

- Logo mengikuti tema dan duduk sejajar dengan aksi utama. Pemilih periode berada di kanan pada baris kedua.
- Status sinkronisasi tampil ringkas di kartu Kekayaan Bersih saat Dashboard dibuka di HP.
- [Audit 068](./anti-slop/audit-068-mobile-top-bar-2026-12-01.md).

### 1 Desember 2026: Update v3.20.43 (Header dan Navigasi Mobile)

- Kalender dan aksi utama sejajar di header HP. Status sinkronisasi tampil pada baris sendiri.
- Sidebar tersedia di desktop. Halaman tambahan di HP dapat dibuka dari Lainnya, termasuk Aset.
- [Audit 067](./anti-slop/audit-067-mobile-header-navigation-2026-12-01.md).

### 1 Desember 2026: Update v3.20.42 (Panduan Sebelum Daftar)

- Pengguna tanpa sesi melihat panduan dasar Dompet, Transaksi, dan Budgeting dengan contoh.
- Langkah terakhir menawarkan pendaftaran Google atau email. Pengguna lama bisa masuk dari setiap langkah.
- [Audit 066](./anti-slop/audit-066-pre-signup-tour-2026-12-01.md).

### 1 Desember 2026: Update v3.20.41 (Tema di Seluruh Aplikasi)

- Warna, bentuk panel, judul dan kontrol mengikuti tema aktif di navigasi dan seluruh halaman aplikasi. Tema Pixel memakai pola titik dan Mission Control memakai grid.
- Perpindahan halaman, pilihan navigasi dan respons tombol memakai karakter gerak masing-masing tema. Pengaturan kurangi gerakan menghilangkan animasi perpindahan.
- [Audit 065](./anti-slop/audit-065-app-wide-themes-2026-12-01.md).

### 1 Desember 2026: Update v3.20.40 (Total Investasi)

- **Dashboard & Aset**: Total investasi sekarang ikut diperbarui di kedua halaman dari perhitungan yang sama.
- **Audit**: [Audit 064](./anti-slop/audit-064-investment-total-display-2026-12-01.md).

### 1 Desember 2026: Update v3.20.39 (Keamanan, Integritas Keuangan & Pemulihan Offline)
- **Rilis konsolidasi PR #44–#53**: delapan migration database (Step 37–44) sudah tercatat di production; tidak diterapkan ulang. Pemetaan versi remote dan pembuktian SQL identik ada di [audit-063](./anti-slop/audit-063-release-reconciliation-2026-12-01.md).
- **Financial integrity**: ownership FK, active-account guard, locking INSERT, recurring atomik, idempotency RPC, saldo bersama, presisi quantity/nominal dan restore atomik. Semantik utang historis dipertahankan; UPDATE/DELETE concurrency, realized P/L, dan disaster recovery tetap terbuka.
- **Reliability**: single-flight sync, pemeriksaan profil, cache worker, identitas build, jurnal offline per akun, tombstone, preservasi PIN dan konflik. Antrean legacy tanpa pemilik tidak diklaim atau dikirim otomatis. Tidak ada rewrite histori production pada PR rilis ini.
- **Tes dan bukti**: lihat audit-063 dan CI pada commit release PR #53; status publikasi Pages harus dibuktikan terpisah. Pemulihan legacy manual, browser/Android fisik dan backup penuh belum terverifikasi.
- **Catatan versi**: v3.20.39 menggunakan versionCode 3020039 (lebih besar dari 3020038). Tidak ada perubahan dependency atau syarat versi minimum.
### 1 Desember 2026: Update v3.20.38 (Menu HP Tidak Lagi Dobel dengan "Lainnya")
- **Drawer HP tidak lagi menduplikasi sheet "Lainnya" (PR #43)**: entri Laporan, Utang & Piutang, Analisis AI, Pengaturan, dan Pembaruan di sidebar kini `hidden lg:flex` — di HP hanya tampil di sheet "Lainnya" (tab di kanan Budgeting); di desktop sidebar tetap lengkap. Grup "Lainnya" di drawer beserta pembatasnya ikut `hidden lg:block` di HP (isinya kosong untuk non-admin; Admin tetap tampil untuk admin). Drawer HP kini hanya berisi yang tidak ada di bottom nav + More: Dashboard, Catat, Histori, Aset, Budgeting, Target Keuangan, Tagihan Rutin (+ Panel Admin).
- **Titik merah Pembaruan pindah**: tombol Pembaruan di sidebar disembunyikan di HP, jadi penanda rilis baru ikut pindah — `refreshUpdatesBadge()` (`web/ui-feat-updates.js`) kini men-toggle `#navMoreDot` di ikon tab "Lainnya" bersama `#navUpdatesDot`; `openMoreSheet()` (`web/ui-shell.js`) menampilkan dot di baris Pembaruan bila ada rilis yang belum dibaca (dibaca dari class `hide` `#navUpdatesDot`, sumber kebenaran yang sama).
- **Tes**: `tests/sidebar-mobile-settings.test.js` bertambah 3 tes (total 8) — entri More hidden di mobile, entri drawer-only tetap tampil, dot pindah ke tab Lainnya + baris sheet. Suite penuh **895 tes** (892 + 3); CI hijau.
- **Catatan versi**: update ke v3.20.38 menimpa v3.20.37 tanpa uninstall (`versionCode 3020038` > `3020037` — monoton).
### 1 Desember 2026: Update v3.20.37 (Menu HP Tidak Lagi Dobel Pengaturan)
- **Sidebar mobile tidak lagi menduplikasi halaman Pengaturan (PR #42)**: blok-blok kontrol pengaturan di footer sidebar — Bahasa, Tema Warna, "Atur tanggal gajian", Install PWA, Hubungkan Telegram — kini `hidden lg:block`, jadi hanya tampil di desktop sebagai akses cepat; di HP drawer hanya berisi navigasi + Pembaruan. Tombol "Atur tanggal gajian" khusus mobile (`sm:hidden`) DIHAPUS dari sidebar — atur gajian lewat Pengaturan → Tanggal Gajian (tombol gear di header tetap ada mulai tablet/desktop). Pengecualian teknis: Install PWA dibungkus `<div class="hidden lg:block">` karena `#pwaInstallWrap` di dalamnya tetap dikendalikan JS (`classList hidden`, `web/ui-feat-hooks.js`) — pembungkus mengatur breakpoint, div dalam mengatur ketersediaan install.
- **Tes**: tes baru `tests/sidebar-mobile-settings.test.js` (5) — blok footer tersembunyi di mobile, tombol gajian mobile hilang (settingPayrollDay tinggal 1x di Index.html: tombol header), PWA terbungkus + JS tetap, Pengaturan tetap lengkap (Bahasa 2, Tema 8, Gajian, Telegram, PWA), drawer tetap berisi navigasi + Pembaruan + sheet Lainnya tetap berisi Pengaturan. Suite penuh **892 tes** (887 + 5); CI hijau.
- **Catatan versi**: update ke v3.20.37 menimpa v3.20.36 tanpa uninstall (`versionCode 3020037` > `3020036` — monoton).
### 1 Desember 2026: Update v3.20.36 (Perbaikan Tampilan + Kategori Lebih Jujur)
- **7 perbaikan tampilan hasil verifikasi visual v3.20.34 (PR #39)**: (1) judul besar tema terang kini punya latar solid di bawah gradien (`.brand-gradient`, `src/styles.html`) sehingga tetap terbaca; (2) teks template mentah di tombol "jadikan dompet utama" diganti interpolasi kunci i18n yang sudah ada (`web/ui-wallets.js`); (3) **tautan konfirmasi email diperbaiki** — `signUp` kini mengirim `emailRedirectTo` (helper baru `signupEmailRedirectTo()`, `web/supabase-auth.js`: origin+pathname bila di subpath, kosong di root/Capacitor); konfigurasi Supabase `site_url`/`uri_allow_list` dicek baca-saja dan sudah benar (tanpa perubahan config); **koreksi — verifikasi E2E 1 Des 09:24 WIB: GAGAL — tautan di email masih `redirect_to=https://liandimiko.github.io/` (tanpa `/mykeuangan/`); kode aplikasi + config terverifikasi benar, uji pembanding (redirect_to di body request) menghasilkan subpath yang benar; hipotesis: GoTrue mengabaikan `redirect_to` dari query string (cara supabase-js mengirimnya) — uji penentu dijadwalkan 1 Des 10:35 WIB, perbaikan + koreksi kartu rilis menyusul di PR lanjutan**; (4) label "Pembaruan" di sidebar tidak lagi terpotong — tombol jadi dua baris, id dipertahankan (`src/Index.html`); (5) form budget kini mengisi nominalnya sendiri saat kategori dipilih (`web/ui-budget.js`, hanya bila kosong); (6) halaman Runway lebih cepat — `getPeriodRange()` di-memoize (cache FIFO 16) di `web/finance-analysis-core.js`: strip 20 ribu transaksi 139,9→39,8 ms, output identik byte-per-byte; (7) tombol Catat Transaksi kini 3 ketukan — tanggal terisi otomatis (`web/ui-form.js`), edit transaksi tetap menimpa tanggalnya sendiri.
- **Kategori yang bukan milikmu kini dijawab jujur (`supabase/migrations/20261201020000_sprint1_rpc_notfound_hardening.sql` BARU; PR #40)**: `delete_category` dan `rename_category_with_transactions` kini memeriksa kepemilikan dulu (cek eksistensi + `FOR UPDATE`) dan melempar error bila target bukan milik pemanggil ("Kategori tidak ditemukan." / "Kategori lama tidak ditemukan.") — sebelumnya keduanya menjawab sukses (204) tanpa mengubah apa pun untuk target akun lain. Badan fungsi disalin verbatim + hanya cek ditambahkan; keduanya tetap `SECURITY INVOKER`, grant tidak berubah; rename lama=baru pada kategori sendiri tetap sukses tanpa perubahan. Audit RPC penulis lain: tidak ada silent-204 lain (`transfer_between_wallets`, `create_asset_with_expense`, `top_up_asset`, `liquidate_asset`, `contribute_to_goal`, `delete_wallet`, `rename_entity_with_transactions`, `restore_backup` sudah melempar bila target bukan milik pemanggil). Migrasi SUDAH diterapkan ke produksi SEBELUM merge dan terverifikasi live; perilaku live dibuktikan 1 Des 03:30 WIB (5/5 PASS: N1/N2 → 400 dengan pesan benar, P1/P2/P3 → 204, akun demo dibersihkan, produksi 7/7).
- **Tes**: tes baru `tests/qa-defects-tim-a.test.js` (13) + `tests/qa-defects-tim-b.test.js` (12) dan `tests/sprint1-rpc-notfound-hardening.test.js` (8) — 33 tes baru, semua lolos di WIB dan UTC. Suite penuh **887 tes** (854 + 25 + 8); CI hijau. Perbaikan ikutannya: tes `QA-4` kini membaca versi dari `package.json` (tidak pecah tiap bump) dan tes `loadCronHealth` yang rapuh terhadap waktu diperbaiki (baris relatif terhadap jam nyata — bom waktu yang sama sempat menggagalkan deploy v3.20.35 dan diperbaiki hotfix PR #41).
- **Catatan versi**: update ke v3.20.36 menimpa v3.20.35 tanpa uninstall (`versionCode 3020036` > `3020035` — monoton). Migrasi RPC (20261201020000) SUDAH live di produksi sebelum merge (total migrasi 36). **Belum diperbaiki (keputusan Liandi masih terbuka)**: tanda +/− kalender (B8 — hanya warna yang membedakan masuk/keluar, gagal WCAG 1.4.1 untuk pengguna buta warna bila dipertahankan). **Belum diverifikasi di HP fisik** (butuh Liandi): 7 perbaikan tampilan di HP + panel cron-health admin + widget saat PIN aktif + screenshot baseline + LCP nyata.
### 30 November 2026: Update v3.20.35 (Sprint 1 Keamanan — Data Keuangan Lebih Terkunci)
- **Saldo tidak bisa minus (`supabase/migrations/20261130180000_sprint1_wallet_balance_checks.sql` BARU, 1.086 baris; PR #36)**: helper baru `wallet_balance_locked()` (mengunci baris dompet `FOR UPDATE` + cek kepemilikan, rumus saldo identik dengan `transfer_between_wallets`); cek saldo SEBELUM mutasi di `create_asset_with_expense` / `top_up_asset` / `contribute_to_goal`; `liquidate_asset` ditingkatkan ke `FOR UPDATE`; `restore_backup` mengunci semua dompet (urut id naik) sebelum insert apa pun. Transfer tidak disentuh (sudah aman). Bukti live: balapan paralel R1–R4 (tepat satu dari dua operasi over-balance yang lolos), S1 overspend ditolak, S5 restore over-balance ditolak atomik, S6 restore valid lolos — saldo tidak pernah negatif (17 dompet produksi, 0 negatif sebelum/sesudah).
- **Riwayat keuangan terkunci + catatan admin anti-palsu (`supabase/migrations/20261130120000_sprint1_db_hardening.sql` BARU, 510 baris, + `20261130200000_sprint1_security_definer_reapply.sql` susulan; PR #37)**: 4 RPC penulis jadi `SECURITY DEFINER` (search_path ter-pin + cek `auth.uid()`), lalu policy INSERT di `asset_value_history`/`financial_goal_history` DICABUT + `REVOKE INSERT` (tulis langsung dari luar kini 403); `chain_admin_audit_log_entry()` pakai `pg_advisory_xact_lock` + kolom `seq` monoton (menggantikan ORDER BY `created_at,id`); `admin_log_action()` cabang service_role memvalidasi aktor admin AKTIF (`profiles.role='admin' AND status='active'`, email dari profiles); `admin_revoke_user_sessions(uuid)` lama DIHAPUS, baru `(uuid, uuid)` + validasi aktor; grant PUBLIC dipersempit (`handle_new_user`, `admin_unlink_user_telegram`); guard test `telegram_otp_pepper()` (service_role-only); 7 policy deny-all eksplisit `USING (false)`; guard DO-block fail-hard. Edge Functions: `admin-password` v8 + `admin-user-ops` v9 (kebijakan gagal-audit diseragamkan = 500 di keduanya). Bukti live: 8 fungsi `prosecdef=true`, INSERT policy history = 0, deny-all = 8, konkurensi item 7 — sesi B menunggu A 25,0 dtk (sebelum perbaikan 2,0 dtk — tidak terserialisasi), rantai audit utuh (`verify_admin_audit_log_chain()` = NULL), validasi aktor 8/8 PASS.
- **Dokumen + probe (`supabase/README.md`, `README.md` pohon migrasi 11→35, `scripts/probe-sprint1-isolasi-dua-akun.mjs` BARU; PR #35)**: inventaris guard bootstrap, skrip probe isolasi dua akun (13 tes `tests/sprint1-isolasi-dokumen.test.js`). Item 1 (first-user-wins) SUDAH-AMAN di produksi (`handle_new_user()` hardcode `role='user'`, satu-satunya admin `lisandi.miko24@gmail.com` tidak boleh terkunci). Item 2 (isolasi dua akun) — **TERBUKTI pada tingkat data, dengan catatan (probe run 8, 1 Des 00:35–01:53 WIB: 105 PASS / 19 FAIL / 0 KNOWN-HOLE dari 124 checks; tidak ada kebocoran data, tidak ada perubahan lintas-akun — data akun A utuh 11/11; ke-19 FAIL dijelaskan di audit-062: 15 artefak ekspektasi probe, 2 RPC kategori memberi sinyal sukses yang menyesatkan tanpa mengubah data (tindak lanjut v3.20.36), 1 framing, 1 quirk).**
- **Tes**: tes baru `tests/sprint1-wallet-balance-checks.test.js` (11), `tests/sprint1-db-hardening.test.js` (12), `tests/sprint1-isolasi-dokumen.test.js` (13) — 62 tes terkait Sprint 1, semua lolos di WIB dan UTC. Suite penuh **854 tes: 827 lolos, 27 gagal di lingkungan lokal** — semuanya tes build/vendor yang butuh `web/vendor/` + `dist/` (tidak ada di worktree segar; dibuktikan gagal identik di baseline bersih `9df97fd`), bukan regresi; CI yang memutuskan. `check-syntax` lolos; build OK.
- **Catatan versi**: update ke v3.20.35 menimpa v3.20.34 tanpa uninstall (`versionCode 3020035` > `3020034` — monoton). Migrasi Sprint 1 (120000, 180000, 200000) SUDAH diterapkan ke produksi SEBELUM merge PR masing-masing (untuk probe live) dan terverifikasi pasca-merge. Kandidat Sprint 2 yang ditemukan: INSERT transaksi langsung via PostgREST tidak mengunci baris dompet (butuh trigger pengunci). **Belum diverifikasi di HP fisik** (butuh Liandi): sama seperti v3.20.34 (hero + FAB + tema Forest, screenshot baseline, LCP nyata) + panel cron-health admin + widget saat PIN aktif.
### 30 November 2026: Update v3.20.34 (Dashboard Modern Fintech Premium — Forest Jadi Default Baru)
- **Forest jadi tema default baru (`src/styles.html` :root → forest, `.theme-indigo` BARU, `web/plus-jakarta/` BARU, `src/settings.html` + `web/ui-feat-settings.js` BARU)**: tema default baru warna hijau forest `#176B4D` (hover `#12563E`, kanvas `#F5F7F5`, teks `#17241E`) dengan judul memakai Plus Jakarta Sans self-hosted (woff2 27.444 byte + OFL, pola fetch-vendors, tanpa hotlink) dan Inter tetap untuk badan teks. Indigo lama pindah ke class eksplisit `.theme-indigo` — pengguna lama yang tersimpan `theme == ''` dimigrasi SEKALI ke `theme-indigo` (marker `mk_theme_migrated_v1`, diuji 3 kasus: lama → Indigo, Forest → tetap Forest, baru → Forest); 7 tema lama tetap tersedia. Token Fase 5 langkah 1 (`--mk-text/*`, `--mk-success/warning/danger`, `--mk-radius-*`, `--mk-touch: 44px`); muted/warning/danger blueprint digelapkan supaya lolos AA (`#5F7166` 5,20:1, `#9A6B1A` 4,67:1, `#BE3A40` 5,43:1 — blueprint asli `#718078`/`#C58A2C`/`#D84B50` gagal AA sebagai teks). Kontras putih vs brand/hover ≥ 4,5:1 di SEMUA 8 tema (terburuk Pink 4,60:1); `bg-emerald-600` → `bg-emerald-700`, `text-slate-400` → `text-slate-500` untuk teks nyata; dark mode forest dirancang sendiri (bukan invert).
- **Dashboard 6 zona (`src/dashboard.html`, `web/ui-dashboard.js`)**: Kekayaan Bersih di tengah + Investasi sebagai sel keempat strip hero (total `computeDashboardTotals()` sudah menghitungnya — kini ditampilkan), delta pemasukan/pengeluaran vs siklus gajian lalu (`shiftPeriod(period, -1)`, disembunyikan bila tanpa data lalu — tidak ada angka palsu), nominal panjang dipendekkan (`Rp999,9M`) + `title` nilai penuh + ketuk hero untuk expand (`toggleHeroNominal`, kontras tetap AA), Money Insights maks 3 (statistik data saja: belanja/pendapatan naik-turun ≥5% vs siklus lalu, kategori ≥40%, budget ≥80%, runway kas ≤14 hari — sumber + periode jelas, bisa ditutup per periode via `mk_insights_dismissed_v1`, tidak ada bila data belum cukup, tanpa klaim AI), Histori dibatasi 50 baris/kolom + tombol "Tampilkan semua" (juga di `filterHistoriView`), pill offline kini persisten "✓ Tersinkron" (dulu hilang), kalimat cakupan Histori tampil juga di HP, tombol edit/hapus 36px → 44px, sparkline + dot Pembaruan `role="img"`.
- **Navigasi Fase 2 + Pengaturan (`src/Index.html`, `src/settings.html`, `web/ui-shell.js`)**: sidebar 240px (`lg:w-60`, konten maks 1440px), dikelompokkan Utama/Kelola/Lainnya + entri Catat Transaksi / Target Keuangan / Tagihan Rutin / Pengaturan; bottom nav slot Budget + Lainnya (sheet: Laporan, Utang & Piutang, Analisis AI, Pembaruan, Pengaturan); Pengaturan view sungguhan (Akun & PIN, tanggal gajian, Dompet Utama + pemilih, bahasa, 8 tema, Telegram, PWA, panduan awal, hapus akun); Pembaruan pindah ke footer sidebar; label nav disamakan judul halaman ("Aset & Investasi", "Histori (Siklus Ini)", "Semua Transaksi & Laporan"); `B4`/`B5` terverifikasi tetap benar (PR #10).
- **Onboarding Fase 3 + Form Fase 4 (B3/B6 diperbaiki)**: B3 — flag `mk_onboarding_done_v1` HANYA ditulis setelah langkah 3 selesai (dulu ditulis di baris pertama — ditutup paksa = hilang selamanya); langkah 1 tanpa dompet kini menawarkan "Buat Dompet" atau lewati; langkah 3 tambah tombol "Buat Target Keuangan"; status kartu "Mulai di sini" diturunkan DARI DATA (dompet >1 atau Dompet Utama terpilih; tanggal gajian ≠ 28) — ketukan tidak lagi menandai selesai. B6 — `documentElement.lang` mengikuti bahasa aktif. Form: segmented Pemasukan/Pengeluaran di dalam form (tanpa keluar, isi dipertahankan), autofocus nominal, chip kategori maks 6 (terakhir dipakai dulu) + memori kategori per tipe (`mk_last_category_*`), dompet default = Dompet Utama (fallback pertama), disclosure "Lanjutan" (catatan/tag, Split Bill, kalkulator — chip +25rb tetap terlihat), Scan Struk jadi tautan teks kecil, validasi nominal saat blur, peringatan duplikat sebelum simpan (kategori + nominal + tipe + tanggal sama → "Tetap Simpan" atau batal).
- **Tes**: tes baru `tests/ux-dashboard-forest.test.js` (15 tes: snapshot token, kontras 8 tema, migrasi 3 kasus + idempotent, 8 swatch, layout, bottom nav, Pengaturan, B3/A5, B6, role img, emerald-700, strip solid, elemen Fase 1/4, Plus Jakarta self-host, 108 kunci i18n baru ID+EN). Penyesuaian tes lama: `tests/tema-pixel.test.js` + `tests/tema-mission.test.js` (8 tombol, urutan Forest-Indigo, snapshot :root Forest + `.theme-indigo`), `tests/wave6a-contrast-a11y.test.js` (U5 8 tombol), `tests/ub-style-precache.test.js` (100 entri), `tests/wave6c-ui-copy-consistency.test.js` (kamus 580→688), pin versi 3.20.34 (4 file tes). Total suite: **818 tes, semua lolos** di WIB dan UTC (803 baseline v3.20.33 + 15 baru); `check-syntax` lolos; build OK (`dist/version.json` v3.20.34/3020034; SW precache 35 vendor + 59 app (100 entri: 6 shell + 35 vendor + 59 app); `dist/index.html` 549 KB).
- **Catatan versi**: update ke v3.20.34 menimpa v3.20.33 tanpa uninstall (`versionCode 3020034` > `3020033` — monoton). **Belum diverifikasi di HP fisik** (butuh Liandi): hero + FAB + tema Forest di HP, screenshot baseline dashboard (desktop+mobile, terang+gelap, akun demo berisi + akun baru), pengukuran LCP nyata (target ≤2,5 dtk — tidak diukur di rilis ini, bukan angka karangan). Keputusan desain terbuka untuk Liandi: tanda +/− di sel kalender (B8 — saat ini hanya warna yang membedakan masuk/keluar, gagal WCAG 1.4.1 untuk pengguna buta warna bila dipertahankan). Tokenisasi penuh masih sebagian: ±110 literal hex lama di `styles.html` belum dimigrasi ke token (dicatat di audit-061).
### 30 November 2026: Update v3.20.33 (Tema Mission Control)
- **Tema baru Mission Control (`src/styles.html` +~1.470 baris blok `.theme-mission` + `.dark.theme-mission`, `web/mission/` BARU — 5 woff2 Orbitron 700/900 + JetBrains Mono 400/500/700, `mission.css`, `OFL.txt` + `OFL-JetBrainsMono.txt`, `src/Index.html` +1 tombol tema, `web/ui-shell.js` +1, `src/i18n.html` +13 kunci ID + EN)**: tema ketujuh — kokpit misi luar angkasa. Palet navy `#050B14`/`#0A1626` (gelap) dan `#E8EEF5`/`#FFFFFF` (terang), aksen cyan `#22D3EE`/`#0E7490`, judul Orbitron 700/900, angka JetBrains Mono. Hero telemetri (panel sudut bracket + LED SYS.ONLINE), cincin orbit budget (conic-gradient 1% = 3,6° dari `--mc-used` yang sudah dirender), fuel gauge runway 12 segmen (dari `--mc-fuel` + `data-mc-runway` dari `computeFinancialHealthRatios` yang sudah ada — tanpa rumus/ambang baru), kartu modul sudut bracket, countdown tagihan, timeline kalender, command bar + tombol kokpit. Kontras terburuk **4,59:1** (cyan-700 `#0E7490` di kanvas terang) — di atas WCAG AA 4,5:1; 91 pasangan spec diverifikasi ulang dari nilai hitung (0 selisih). Animasi (LED 2,4 dtk, radar 6 dtk) mati total di `prefers-reduced-motion: reduce`; tanpa boot screen/overlay; tanpa `backdrop-filter`/`filter` aktif. Font self-hosted ter-commit (hash sha256/sha384 dihitung dari bytes unduhan @fontsource 5.2.8, di-pin di `scripts/fetch-vendors.mjs` + tag jangkar SRI di `src/styles.html`), `@font-face` lazy tanpa preload, tanpa Google Fonts. Palet Chart.js (pemasukan/pengeluaran/grid/label sumbu JetBrains Mono) hanya bila tema Mission aktif — data/seri tidak berubah.
- **Tes**: tes baru `tests/tema-mission.test.js` (tombol tema + `setTheme` + persist, font wOF2 + hash ter-pin + SRI, kontras terburuk ≥ 4,5:1 dari nilai hitung, isolasi 5 tema lama + Pixel tidak berubah, tanpa overlay/boot screen, tanpa URL Google Fonts di dist, LOCK struktural + LOCK 360px). Penyesuaian tes lama: `tests/tema-pixel.test.js` (7 tombol tema), `tests/wave6c-ui-copy-consistency.test.js` (kamus 567→580), pin versi 3.20.33 (4 file tes). Total suite: **803 tes, semua lolos** di WIB dan UTC (794 baseline v3.20.32 + 9 baru); `check-syntax` lolos; build OK (`dist/version.json` v3.20.33/3020033; SW precache 32 vendor + 58 app (96 entri: 6 shell + 32 vendor + 58 app); `dist/index.html` 517 KB (530.501 byte, naik dari 466 KB karena blok CSS tema + font + kartu rilis)).
- **Catatan versi**: update ke v3.20.33 menimpa v3.20.32 tanpa uninstall (`versionCode 3020033` > `3020032` — monoton). **Belum diverifikasi di HP fisik** (butuh Liandi): tampilan tema Mission di HP (cincin orbit, fuel gauge, command bar, mode terang/gelap) dan tombol tema di layar kecil.
### 30 November 2026: Update v3.20.32 (Tema Pixel: Semua Grafik Jadi 8-bit)
- **Semua grafik jadi 8-bit bila tema Pixel aktif (`web/ui-feat-charts.js` +187/−9, `web/ui-assets.js` +6/−1, `web/ui-feat-analytics.js` +19/−2, `src/styles.html` +21/−4)**: satu helper terpusat `pixelizeChartConfig(config, kind)` di `web/ui-feat-charts.js` (diekspos di `window`: `isPixelTheme` / `pixelChartColors` / `pixelizeChartConfig`) — kelima grafik Chart.js memanggilnya tepat sebelum `new Chart`: donat kategori (`renderCategoryDonutChart`), bar arus kas (`renderCashflowBarChart`), line net worth (`renderNetWorthChart`), sparkline tren dashboard (`renderDashTrendSparkline`), dan line portfolio (`renderPortfolioChart` di `ui-assets.js`, dijaga `typeof` karena modul itu dimuat lebih dulu). Aturan 8-bit (hanya presentasi — data, skala, dan logika tidak berubah): garis stepped (`tension: 0`, `stepped: true`) tanpa bezier; isi solid palet Game Boy 4 tingkat (terang `#0f380f/#306230/#8bac0f/#9bbc0f`, gelap `#9bbc0f/#8bac0f/#4a7c0f/#306230`), tanpa gradien; titik kotak (`pointStyle: 'rect'`); bar `borderRadius: 0` + `borderWidth: 2` + border tinta; grid `borderDash: [2,2]`; tooltip kotak keras (`cornerRadius: 0`, border 2px, latar tinta solid `#0f380f`); font pixel self-hosted yang sudah ada (VT323 14px tick/legenda/isi tooltip, Press Start 2P 8px judul tooltip) — tanpa library grafik baru, tanpa font baru, Chart.js tetap lazy-load via `ensureChart()`. Press Start 2P sengaja tidak dipakai untuk tick/legenda: di ≤10px ia tidak terbaca dan label terpotong di 360px; VT323 adalah font pixel yang sama dengan kalender tema Pixel.
- **Bar alokasi DOM ikut Game Boy (`web/ui-feat-analytics.js`, `src/styles.html`)**: `renderAssetAllocation()` memetakan segmen ke palet Game Boy per kunci (`cash/emas/crypto/usd/other`) bila Pixel aktif — bar dan legenda selalu sama warnanya; bila tema lain, warna semantik asli (`#10b981/#f59e0b/#6366f1/#0ea5e9/#ec4899`) utuh. CSS di bawah `.theme-pixel`: titik legenda + bar kotak (`border-radius: 0`), angka %/nominal VT323 15px; canvas grafik sudah `image-rendering: pixelated` sejak v2 (aturan itu dipertahankan, komentar usangnya diperbarui).
- **Tidak diubah (diperiksa, dicatat)**: canvas `web/ui-feat-ai.js:101` adalah downscale OCR struk (batas 1280px, JPEG 0,82) — bukan grafik, tidak disentuh; `renderFinancialRatios()` hanya kartu angka (tanpa canvas/bar) — tidak diubah; 5 tema lain + Mission Control tidak disentuh.
- **Kontras (WCAG AA, dihitung dari hex sebenarnya, rumus yang sama dengan `tests/tema-pixel.test.js`)**: tick/legenda terang `#0f380f` di atas kartu `#f6f8ea` = **12,26:1**; gelap `#9bbc0f` di atas `#121a10` = **8,12:1**; tooltip `#9bbc0f` di atas `#0f380f` = **6,02:1 (terburuk, tetap ≥ 4,5:1)**. Isi `#8bac0f` yang hanya 2,44:1 di atas kartu terang tetap dipakai sebagai isi (bukan teks) — dibedakan lewat border tinta + legenda.
- **Tes**: 18 tes baru `tests/tema-pixel-grafik-8bit.test.js` (helper + palet ter-pin; pixelize per jenis grafik; larangan gradien/tension>0/rounded/font Inter; kontras terburuk 6,02:1; isolasi tema lain — config utuh bila Pixel nonaktif; wiring 5 situs `new Chart`; render nyata dengan Chart stub penangkap — Pixel menerima config 8-bit, tema lain config normal; render alokasi Pixel vs normal; CSS hanya di bawah `.theme-pixel`; OCR diperiksa-tidak-diubah; muat label 360px; rasio bukan grafik). Penyesuaian tes lama: pin versi 3.20.32 (`tests/pro-web-ui.test.js`, `tests/android-m3-ui.test.js`, `tests/wave-v320-upgrades.test.js`). Total suite: **794 tes** (776 baseline v3.20.31 + 18 baru), **semua lolos** di WIB dan UTC (baseline v3.20.31 bersih juga 776/776 di mesin ini setelah vendor + node_modules + `tailwind.min.css` tersedia; kegagalan 5.2x/7d di audit-058 adalah lingkungan sandbox saat itu, bukan kode). `check-syntax` lolos; build OK (`dist/version.json` v3.20.32/3020032; SW precache TETAP 24 vendor + 58 app seperti v3.20.31; `dist/index.html` 466 KB, naik dari 461 KB karena kartu rilis + CSS baru).
- **Catatan versi**: update ke v3.20.32 menimpa v3.20.31 tanpa uninstall (`versionCode 3020032` > `3020031` — monoton). **Belum diverifikasi di HP fisik** (butuh Liandi): tampilan grafik Pixel di HP dengan data asli (donat, bar, net worth, sparkline, portfolio, alokasi) di mode terang + gelap.

### 30 November 2026: Update v3.20.31 (Panel Kesehatan Cron)
- **Panel Kesehatan Cron di Admin (`supabase/migrations/20261130010000_cron_health_admin.sql` BARU 149 baris, `web/ui-admin.js` +200, `web/supabase-admin.js` +31, `src/admin.html` +14, `src/i18n.html` +44)**: panel Admin kini menampilkan status 6 job terjadwal (recurring, account-cleanup, webauthn-purge, daily, snapshot, weekly) lewat RPC baru `get_cron_job_health()` (SECURITY DEFINER, gate `public.is_admin()`, 1 baris per job via LEFT JOIN LATERAL — job yang belum pernah jalan tetap muncul "Belum pernah jalan"). Klasifikasi di klien (fungsi murni, bisa diuji): ok bila run terakhir ok dan umurnya ≤ ambang; warn bila run terakhir error, run ok lebih tua dari ambang (25 jam; weekly 8 hari), atau run `running` > 30 menit (diduga macet); never bila belum ada baris. Semua waktu tampil WIB via Intl Asia/Jakarta, umur dihitung dari epoch. Gagal memuat cron fail-soft (hanya seksi cron menampilkan pesan gagal; panel pengguna tetap jalan). Kunci i18n `adm.cron_*` 21 kunci ID + EN (kamus 546→567).
- **Purge WebAuthn kini tercatat (`supabase/schedule.sql` +7/−1)**: badan job `mk-webauthn-purge` (03:00 WIB) kini memanggil wrapper baru `run_webauthn_purge_logged()` — purge yang sama (`purge_expired_webauthn_challenges()`), dibungkus insert `cron_job_runs` (running → ok/error) + RAISE ulang bila purge gagal (pg_cron ikut menandai job gagal). Logging best-effort: bila pencatatan gagal, purge tetap jalan (hanya WARNING). Nama + jadwal job TIDAK berubah. Prosedur penerapan manual (SQL Editor) didokumentasikan di `supabase/README.md` (+51).
- **Tes**: 12 tes baru `tests/cron-health-admin.test.js` (kontrak SQL/RPC/schedule/handler/HTML/i18n; klasifikasi batas 25 jam/8 hari/macet 30 menit; format WIB `30 Nov 02.00` di kedua TZ; umur/durasi; render + XSS; badge; loadCronHealth fail-soft). Penyesuaian tes lama: `tests/account-cleanup.test.js` (schedule purge kini memanggil wrapper — tetap SQL langsung, tanpa HTTP/secret), `tests/hotfix-bug4-delete-history.test.js` (migrasi terakhir kini 20261130010000), pin versi 3.20.31 (4 file tes), kamus 546→567 (`tests/wave6c-ui-copy-consistency.test.js`). Total suite: **776 tes** (764 baseline v3.20.30 + 12 baru), **770 lolos** di WIB dan UTC; 6 gagal SEMUANYA tes 5.2x (reproducibilitas build) yang **pra-ada di lingkungan ini** — dibuktikan gagal sama persis (6/6, nama tes identik) di `origin/main` v3.20.30 bersih; penyebabnya esbuild tidak terpasang di sandbox (`npm install` diblokir EPERM chown); CI (`npm ci`) yang memutuskan. `check-syntax` lolos (123 JS/MJS, 14 TS, 3 inline HTML); build OK (`dist/version.json` v3.20.31/3020031; SW precache 24 vendor + 58 app, TETAP seperti v3.20.30; `dist/index.html` 461 KB; build tanpa minifikasi di VM ini karena esbuild tidak ada).
- **Terverifikasi produksi (sebelum merge)**: migrasi diterapkan ke proyek `mykeu` via `sb_mgmt.py db-query` (DDL ok); kedua fungsi ada dan SECURITY DEFINER; wrapper diuji langsung (`run_webauthn_purge_logged()` → 0 tantangan terhapus, baris log `webauthn-purge` status ok tercatat 30 Nov 08:12 WIB); gate RPC diuji dua arah lewat simulasi konteks JWT di SQL (non-admin → `ERROR P0001: Forbidden`; admin → 6 baris, semua ok); jadwal purge diterapkan (mk-webauthn-purge `0 20 * * *`, active, jobid 30; 6 job lain tidak berubah). **Probe akun demo HIJAU 30 Nov ~10:20 WIB**: signup sempat diblokir rate-limit email 429 ±2 jam (`example.com` juga ditolak GoTrue sebagai domain invalid); setelah limit terangkat, akun demo terbentuk lewat signup aplikasi, dikonfirmasi via SQL (tautan email tidak bisa diklik — alamat demo), signin demo berhasil, RPC sebagai non-admin → `400 P0001: Forbidden`, hapus akun lewat alur hapus akun aplikasi → `200 success`, dan tidak ada baris demo tersisa (`auth.users`/`profiles`/`wallets`/`transactions` semua 0).
- **Catatan versi**: update ke v3.20.31 menimpa v3.20.30 tanpa uninstall (`versionCode 3020031` > `3020030` — monoton). **Belum diverifikasi di HP fisik** (butuh Liandi): tampilan panel cron dengan data produksi asli di HP; log purge terjadwal pertama setelah 03:00 WIB; gate 2 Des ~02:05 WIB (baris account-cleanup harus ada run OK baru).

### 30 November 2026: Update v3.20.30 (Kunci PIN + Privasi Widget)
- **PIN kini mengunci sesi login — B1 (`web/ui-feat-account.js` +390/−5, `web/supabase-core.js` +158, `web/supabase-auth.js` +33, `web/ui-feat-offline.js` +34, `tests/pin-session-binding.test.js` BARU 12 tes)**: sebelumnya PIN aplikasi bisa dilewati dengan menghapus dua kunci localStorage (`mk_app_pin_hash` + `mk_pin_lock_state_v1`) — aplikasi langsung terbuka tanpa PIN dan tanpa password, padahal token sesi tersimpan plaintext. Dipilih pendekatan **(a) ikat sesi ke PIN** (ditolak (b) flag server saja, karena token plaintext tetap bisa disalin lewat DevTools/USB lalu dipakai memanggil Supabase langsung): token sesi kini dienkripsi kunci turunan PIN (AES-GCM 256-bit, PBKDF2 600.000, domain KEK `mk-session-key:` — pola sama dengan DEK kunci Gemini, domain berbeda) dan envelope `mk-pin-session-v1:` menggantikan nilai `sb-<ref>-auth-token` di localStorage; storage adapter sadar-PIN mengembalikan `null` dan membuang tulisan bila KEK tidak ada di memori; boot meminta PIN dulu lalu memulihkan sesi via `setSession`, gagal → layar login. Pengguna lama tetap memakai PIN lamanya — sesi diikat saat unlock pertama setelah update (tanpa reset paksa). Set/ubah PIN fail-closed: bila sesi gagal diikat, hash TIDAK ditulis. Lupa PIN / hash hilang / envelope rusak → pulih lewat password akun (data server tidak dienkripsi PIN, jadi tidak ada jalan buntu). Yang MASIH tidak dilindungi: sesi di memori selama tab hidup, penyerang yang tahu PIN/password, penghitung lock-state IndexedDB yang masih bisa dihapus (tapi aplikasi tidak bisa lagi dibuka tanpa PIN), token dicuri dari memori proses saat debugging aktif. Dua bug ditemukan tes saat pengerjaan dan diperbaiki: `unlockPinSession` tidak meng-await bind (Promise dibandingkan string — selalu true, bind jalan di latar belakang) dan sandbox tes lama tanpa `__mkSb` (kini dibedakan status `'no-session'` vs `'failed'`).
- **Widget tidak lagi memamerkan saldo — A1 (`web/widget-snapshot.js` +69, `scripts/android-widget/java/MkWidgetProvider.java` +16)**: widget Android kini menampilkan "••••" bila aplikasi terkunci PIN, bila nominal disembunyikan (ikon mata), atau bila saklar saldo widget mati — kunci selalu menang atas saklar. Saklar baru "Tampilkan saldo di widget" di Pengaturan Akun: default **MATI bila PIN aktif, NYALA bila tanpa PIN**; pilihan eksplisit pengguna tidak pernah ditimpa default. Snapshot lama berisi saldo langsung ditimpa shell "••••" saat PIN diset/diubah dan saat aplikasi terkunci. APK lama + snapshot baru menampilkan placeholder "Buka aplikasi untuk memuat saldo" (bukan saldo); "••••" butuh build native baru.
- **Tombol "＋ Catat" lebih mudah dibaca — A2 (`res-layout/mk_widget_4x2.xml`, `res-drawable/mk_widget_chip.xml`)**: hijau chip `#059669` → `#047857` (kontras putih 3,77:1 → **5,48:1**, lolos WCAG AA) dan padding 7dp → 12dp (≈48dp).
- **Tes**: 12 tes baru `tests/pin-session-binding.test.js` (passthrough tanpa PIN; bind envelope + adapter dekripsi; adapter tanpa KEK; REGRESI B1 hash-dihapus → tetap terkunci; reload tetap minta PIN; PIN salah + lockout; migrasi pengguna lama; set PIN fail-closed; hapus PIN → plaintext; restore boot via `setSession`; envelope rusak fail-closed; pagar statis) + 5 tes baru A1/A2 di `tests/widget-android.test.js` (matriks masking 7 kasus, push bertopeng, native Java, kontras + padding). Penyesuaian tes lama: T4 (komentar `auth-token` di blok logout), 6B-U13 (biometrik kini juga menuntut KEK sesi), kamus i18n 541→**546** (`pin.*` 44→47, "Item B" 89→92). Total suite: **764 tes** (747 baseline v3.20.29 + 17 baru), **758 lolos** di WIB (104,5 dtk) dan UTC (109,2 dtk); 6 gagal SEMUANYA tes 5.2x (reproducibilitas build) yang **pra-ada di lingkungan ini** — gagal `node_modules/esbuild harus ada` karena worktree ini tanpa `node_modules` dan `npm install` diblokir sandbox VM (EPERM chown); dibuktikan gagal sama di `origin/main` 4894d7b bersih; CI (`npm ci`) yang memutuskan. `check-syntax` lolos (122 JS/MJS, 14 TS, 3 inline HTML); build OK (`dist/version.json` v3.20.30/3020030, releaseId 2026-11-30-v3.20.30; SW precache **88 entri** — 6 shell + 24 vendor + 58 app, TETAP seperti v3.20.29; `dist/index.html` 455 KB; build tanpa minifikasi di VM ini karena esbuild tidak ada). Tanpa probe akun demo: tidak ada migrasi/Edge Function/RLS yang disentuh.
- **Catatan versi**: update ke v3.20.30 menimpa v3.20.29 tanpa uninstall (`versionCode 3020030` > `3020029` — monoton). **Belum diverifikasi di HP fisik** (butuh Liandi): widget + PIN dengan data asli, kontras/ukuran chip di perangkat, PIN membuka sesi setelah reload, interplay biometrik; APK/widget native baru dibangun CI setelah merge.

### 29 November 2026: Update v3.20.29 (Urutan Dashboard Global)
- **Urutan dashboard global (`src/dashboard.html` +70/−56, `tests/dashboard-order.test.js` BARU 303 baris, 9 tes; `tests/dash-a2-widget-konten.test.js` +18/−8)**: atas permintaan Liandi, urutan dashboard kini SAMA di mana-mana — semua tema, HP maupun desktop, semua pengguna: (1) Kekayaan Bersih (hero), (2) Cashflow Runway, (3) Dompet, (4) Tagihan Rutin Jatuh Tempo, (5) Kalender. Dompet pindah keluar dari kolom kanan grid ke alur utama selebar penuh (di atas banner due + kalender); banner due pindah dari atas runway ke sesudah Dompet; grid desktop tetap 2 kolom (kiri 7/12 kalender + Transaksi Terakhir, kanan 5/12 Utang & Piutang). Urutan khusus mobile Fase A (kalender `order-1` di atas Dompet) DICABUT — trik CSS `order` dihapus seluruhnya, jadi urutan visual = urutan DOM di 360px maupun 1280px. Isi, tombol, dan jumlah ketukan tiap seksi tidak berubah; Catat Kilat tetap tepat di bawah hero; budget/startHere/tren tetap di antara runway dan Dompet. Tidak ada pengaturan urutan per-pengguna (dicek: tidak ada kunci localStorage/setting urutan) — dan tidak dibangun UI pengaturan baru. Tema Pixel v3 utuh (CSS menarget id, bukan posisi); kontras hero tidak berubah (hero tidak pindah); widget Android tidak terpengaruh (snapshot-push baca `#dash-saldo-aktif` + data, bukan urutan DOM).
- **Tes**: 9 lock test baru `tests/dashboard-order.test.js` — urutan DOM lima seksi dibaca dari pohon hasil parse (bukan string mentah), pemetaan net worth = hero (label `dash.networth` + rumus), posisi non-target, larangan class `order-*`, struktur grid desktop, render nyata runway + banner via vm (isi di tempat, urutan tak berubah), dan pagar "tidak ada JS yang memindah seksi" + "tidak ada kunci pengaturan urutan". Dua asersi Fase A yang kedaluwarsa diperbarui (A2/9 → dicabut v3.20.29; A2/6 → Dompet sebelum kalender). Total suite: **747 tes** (738 baseline v3.20.28 + 9 baru), lolos di WIB (34,6 dtk) dan UTC (34,4 dtk); `check-syntax` lolos (121 JS/MJS, 14 TS, 3 inline HTML); build OK (`dist/version.json` v3.20.29/3020029, releaseId 2026-11-29-v3.20.29; SW precache **88 entri** — 6 shell + 24 vendor + 58 app, TETAP seperti v3.20.28; `dist/index.html` 450 KB; `dist/vendor/pixel/` lengkap; `theme-pixel` 254× di `dist/index.html` — audit-055 mencatat 253×, selisih 1 berasal dari cara hitung, bukan perubahan ini: seluruh kemunculan berasal dari `src/styles.html` (252, tak berubah) + `src/Index.html` (2, tak berubah)).
- **Catatan versi**: update ke v3.20.29 menimpa v3.20.28 tanpa uninstall (`versionCode 3020029` > `3020028` — monoton).
- **Catatan jujur / belum diverifikasi**: urutan baru di HP fisik Liandi dengan data asli (desktop + mobile), cold start Android, dan widget Android sesudah update. Kartu Dompet kini selebar penuh di desktop (dulu 5/12 di sidebar) — perubahan tampilan yang disengaja agar urutan visual = DOM; bila Liandi lebih suka Dompet tetap sempit, itu butuh desain grid baru, bukan sekadar kembalikan `order`.

### 29 November 2026: Update v3.20.28 (Tema Pixel v3 — CRT TOTAL)
- **Tema Pixel v3 — CRT TOTAL di atas v2 (`src/styles.html` +189, `web/ui-shell.js` +41, `tests/tema-pixel.test.js` +119; tanpa file baru)**: scanlines tebal (2px tiap 4px, alpha 0,08/0,09 — sebelumnya 1px tiap 3px), vignette CRT (tepi menggelap 12% terang / 20% gelap), flicker halus (satu ayunan 4,5 detik, redup ≤7% — bukan strobo, mati total di reduced motion), boot screen power-on tiap buka aplikasi ("MYKEUGUECH" + "▶ PRESS START" berkedip, menyala dari satu garis, hilang sendiri ≤1,1 detik, bisa di-skip ketukan/tombol, login tetap 1 ketukan), phosphor glow di angka hero + chromatic aberration 1px hanya di judul besar, dan layar kunci PIN menyala dari satu garis (CSS-only — alur PIN tidak disentuh). Semua fitur, angka, dan layar tetap sama; lima tema lain tidak tersentuh; tanpa inline style/script baru.
- **Tes**: 1 lock test baru `tests/tema-pixel.test.js` (9) — scanlines tebal, vignette, flicker (mati di reduce), boot screen (bisa di-skip, tanpa inline style, penjaga ganda), glow + chromatic aberration khusus judul besar, kunci dari garis, kontras tepi layar di bawah vignette + piksel teks di bawah scanline (terburuk 4,81:1 terang / 6,74:1 gelap untuk pasangan baru v3) — plus penguatan: blok reduce mengunci SEMUA animasi v3 (bukan hanya scanlines), ujung keyframes flicker dikunci opacity 1. Total suite: **738 tes** (737 baseline v3.20.27 + 1 baru), lolos di WIB (32,8 dtk) dan UTC (32,2 dtk); `check-syntax` lolos (120 JS/MJS, 14 TS, 3 inline HTML); build OK (`dist/version.json` v3.20.28/3020028, releaseId 2026-11-29-v3.20.28; SW precache **88 entri** — 6 shell + 24 vendor + 58 app, TETAP seperti v2 karena v3 tidak menambah file; `dist/vendor/pixel/` lengkap). Bukti ukur: `~/workspace/pixel-v3-evidence/` (13 skenario, 34 PNG + 15 measure JSON + `contrast-pixel-v3.json` — angka yang benar; klaim pekerja 1 "38 PNG + 13 JSON" salah hitung).
- **Catatan versi**: update ke v3.20.28 menimpa v3.20.27 tanpa uninstall (`versionCode 3020028` > `3020027` — monoton).
- **Catatan jujur / belum diverifikasi**: tampilan CRT di HP fisik Liandi — dashboard dengan data asli, mode gelap, cold start Android — masih perlu dicek langsung; begitu pula unlock passkey, impor CSV deskripsi, dan disconnect Telegram dengan bot asli yang masih menunggu verifikasi dari hotfix v3.20.24. Kontras gelap terburuk keseluruhan 5,62:1 (strip hero, pasangan lama v2 yang tidak berubah) — masih di atas ambang AA 4,5:1.

### 29 November 2026: Update v3.20.27 (Tema Pixel v2 — Konsol Game Boy + HUD + Font VT323)
- **Tema Pixel v2 — rombak total (`src/styles.html`, `web/pixel/pixel.css`, `web/pixel/vt323-latin-400-normal.woff2` + `OFL-VT323.txt` BARU, `build.mjs`)**: Aplikasi berbingkai konsol Game Boy — bezel layar 4px, strip "● POWER — MYKEUGUECH" + LED merah di sidebar, tanda "+" D-pad di menu (item aktif "▶"), tombol A/B di aksi hero dan tombol tambah melayang, scanlines halus di seluruh layar, focus ring 8-bit. Dashboard jadi HUD game: runway = HP bar (garis segmen + tab "HP"), budget = XP bar (tab "XP" + track ber-tick), dompet = slot inventory, transaksi = quest log (border tebal + penanda "▶"), kalender = tile peta, layar kosong "NO DATA". Layar masuk dan layar kunci PIN jadi boot cartridge ("MYKEUGUECH", "▶ PRESS START" berkedip, "INSERT COIN"); modal SweetAlert2 jadi dialog box berkotak dengan strip pixel. Font badan kedua VT323 (terminal CRT, lisensi OFL 1.1, self-hosted, lazy — hanya dimuat saat tema Pixel aktif); judul dan angka tetap Press Start 2P; teks kecil dinaikkan (12px→15px, 14px→16px). Dua cacat Pixel terperbaiki: (8a) angka total aset + judul "Ringkasan" tidak lagi terpotong di 360px, (8b) baris dompet bank non-utama tidak lagi menabrak ikon (nama + saldo dua baris); header kartu/kalender dibungkus rapi di layar kecil. Semua fitur, angka, dan layar tetap sama; lima tema lain tidak tersentuh; tanpa inline style/script baru.
- **Tes**: 1 lock test baru `tests/tema-pixel.test.js` (8) — bezel konsol, HP/XP bar, quest log, dialog box modal, boot screen login/kunci, scanlines, kontras strip hero (terburuk 5,62:1 ≥ AA 4,5:1, dihitung ulang dari warna asli dengan model blend audit-052), tanpa inline style/script baru (styles.html tetap 4 tag `<script>` lama). Dua pin diperbarui karena v2 SAH mengubahnya: `@font-face` 1→2 (VT323 baru — file 17.668 byte, sha256 `dc6a870a…a6ba9f6`, `OFL-VT323.txt` ikut ter-pin) dan precache 86→88 (+2 file vendor Pixel baru, delta terverifikasi dari build, `missing: []`). Total suite: **737 tes** (736 baseline v3.20.26 + 1 baru), lolos di WIB dan UTC; `check-syntax` lolos (120 JS/MJS, 14 TS, 3 inline HTML); build OK (`dist/version.json` v3.20.27/3020027, releaseId 2026-11-29-v3.20.27; SW precache **88 entri** — 86 main v3.20.26 + 2 file vendor Pixel baru). Bukti ukur: `~/workspace/pixel-v2-evidence/` (13 skenario, 38 PNG + measure JSON + `contrast-pixel-v2.json`).
- **Catatan versi**: update ke v3.20.27 menimpa v3.20.26 tanpa uninstall (`versionCode 3020027` > `3020026` — monoton).
- **Catatan jujur / belum diverifikasi**: tampilan Pixel v2 di HP fisik Liandi — dashboard dengan data asli, mode gelap, cold start Android — masih perlu dicek langsung; begitu pula unlock passkey, impor CSV deskripsi, dan disconnect Telegram dengan bot asli yang masih menunggu verifikasi dari hotfix v3.20.24.

### 29 November 2026: Update v3.20.26 (Widget Android Layar Utama + Ikon Shortcut Berbeda)
- **Widget Android layar utama — saldo + runway + tombol Catat (`scripts/android-widget/` BARU, `web/widget-snapshot.js` BARU, `scripts/patch-android-project.mjs`, `build.mjs`, `tests/widget-android.test.js` BARU)**: Dua ukuran widget di layar utama HP — "MyKeuGuech Saldo" 4×2 (saldo + runway + tombol "＋ Catat" + stempel waktu) dan "MyKeuGuech Saldo Ringkas" 2×2 — lewat plugin Capacitor kecil buatan sendiri `WidgetSnapshot` (tanpa dependensi baru). Arsitektur snapshot-push: aplikasi mendorong cuplikan `{v:1, saldo, runway:{status, safeDaily, daysLeft, wallet}, updatedAt}` ke SharedPreferences eksplisit `mykeuguech_widget` tiap selesai render dan tiap aplikasi ke background, lalu widget diperbarui seketika (tanpa menunggu `updatePeriodMillis` 30 menit). Saldo = uang aktif semua dompet (cabang yang sama dengan dashboard); runway = fungsi `computeCashflowRunway` yang sama dengan strip dashboard — tidak ada rumus kedua. Web-side fail-soft (push gagal → aplikasi jalan terus) + debounce 5 detik. Ketuk widget membuka aplikasi; ketuk "Catat" membuka form Pengeluaran lewat deep-link `getLaunchAction()` (cold-start via intent extra, warm-start via `handleOnNewIntent`). Kode native (4 Java + 6 XML) disuntikkan `scripts/patch-android-project.mjs` sesudah `cap add`/`cap sync`, mengikuti pola `NativeBiometricPlugin` yang sudah terbukti — selamat dari regenerasi `android/`. Privasi: hanya 4 angka + nama dompet acuan + waktu — tanpa rincian transaksi, tanpa token/sesi. Tanpa WorkManager (tidak ada data baru saat aplikasi mati) dan tanpa tarik Supabase langsung dari native (butuh token + tidak offline).
- **Ikon shortcut PWA berbeda per shortcut (`scripts/generate_icons.mjs`, `web/icons/shortcut-*.png` BARU, `web/manifest.webmanifest`)**: Keempat shortcut kini berikon sendiri — Pengeluaran (minus, rose-600), Pemasukan (plus, emerald-600), Scan Struk (braket scan, amber-600), Budgeting (grafik batang, indigo-600) — digambar generator yang sama (tanpa dependensi). `icon-192/512/maskable.png` byte-identik (fungsi `createPNG()` lama dipertahankan); nama/URL `?action=`/deskripsi shortcut tidak berubah.
- **Tes**: 8 tes baru `tests/widget-android.test.js` (format/validasi skema v1, kumpul data dari `walletBalances()` + `computeCashflowRunway`, push fail-soft + debounce, dispatch deep-link, wiring build + pagar tanpa import/token, simulasi patch 2x + idempotensi, XML well-formed + atribut wajib, 4 ikon shortcut berbeda + signature PNG). Total suite: **736 tes** (728 baseline v3.20.25 + 8 baru), lolos di WIB dan UTC; `check-syntax` lolos; build OK (`dist/version.json` v3.20.26/3020026, releaseId 2026-11-29-v3.20.26; SW precache **86 entri** — 85 main v3.20.25 + 1 modul baru `widget-snapshot.js`). Audit: `anti-slop/audit-052-dashboard-widget-2026-11-29.md` (gabungan Fase A + Fase B).
- **Catatan versi**: update ke v3.20.26 menimpa v3.20.24 tanpa uninstall (`versionCode 3020026` > `3020024` — monoton). Urutan merge: hotfix 3.20.24 → Fase A 3.20.25 (PR #25, sudah merge duluan) → Fase B 3.20.26; angka precache tetap 86 karena Fase A tidak menambah modul yang ter-precache.
- **Catatan jujur / belum diverifikasi**: build APK lewat CI Android (AAPT menerima XML widget? Gradle mengompilasi 4 berkas Java? `previewLayout`/`targetCell*` lolos di compileSdk 36?) dan uji di HP Liandi masih diperlukan — widget muncul di pemilih (2 entri), ukuran 4×2/2×2 pas + terbaca, saldo + runway sama dengan aplikasi sesudah buka aplikasi dan sesudah ke background, stempel waktu jujur saat basi, ketuk "Catat" ke form Pengeluaran (warm-start + cold-start), widget tetap ada + benar sesudah reboot dan sesudah update aplikasi, baterai tidak terasa boros, dan 4 ikon shortcut berbeda + tetap membuka aksi yang benar. Checklist lengkap: LAPORAN-FASE-B.md §6.

### 29 November 2026: Update v3.20.25 (Dashboard Fase A: Header Rapi di HP + Widget Baru)
- **Header HP kembali muat (`src/Index.html`, `src/styles.html`, `web/vendor/tailwind.min.css` diregenerasi)**: pem…9777 tokens truncated…si +1 di setiap UPDATE — otomatis, tidak peduli jalur tulisnya (PostgREST, RPC, refresh harga). Penegakan ada di sisi server: update/delete memakai `WHERE version = <versi-yang-dilihat-saat-mulai-edit>` (PostgREST), anggaran lewat RPC baru `save_budget_checked` (kunci baris `FOR UPDATE` supaya dua RPC bersamaan diserialisasi), hapus dompet lewat RPC baru `delete_wallet_checked` (mendelegasikan ke `delete_wallet()` lama yang tidak diubah). Kedua RPC hanya bisa dipanggil `authenticated` (revoke dari `public, anon` — pola Gelombang 4). Klien tidak pernah menulis kolom `version` sendiri. Migrasi wajib diterapkan SEBELUM klien ini ter-deploy (klien baru memuat kolom `version` di semua select; PostgREST menolak kolom yang belum ada — PGRST204).
- **Dialog konflik Bahasa Indonesia (`web/sync-conflict.js` baru, `web/ui-feat-offline.js`, `web/ui-form.js`, `web/ui-budget.js`, `web/ui-dashboard.js`, `web/ui-recurring.js`, `web/ui-wallets.js`, `web/ui-pro-reports.js`, 45 kunci `sync.*` baru — kamus 372 → 417)**: Bila tulisan ditolak server karena versi basi, aplikasi menampilkan dialog yang menjelaskan apa yang berubah dengan tiga pilihan — pakai versi saya (force-save, hanya setelah persetujuan), pakai versi terbaru, atau gabungkan bila tidak ada field yang diubah kedua belah pihak. Edit offline yang basi saat sinkronisasi diparkir (bukan di-retry membabi buta / ditimpa) dan ditanyakan lewat dialog yang sama. Jaring pengaman: error `MK_CONFLICT` yang lolos ke mana pun diubah menjadi kalimat ramah (`web/error-messages.js`).
- **Hapus kini idempotent (perubahan perilaku yang disengaja)**: Menghapus catatan yang sudah dihapus di perangkat lain kini mengembalikan `{alreadyDeleted: true}` dan dianggap selesai — dulu melempar "tidak ditemukan". Hapus basi (versi tidak cocok) tetap konflik; hapus dengan versi benar lolos; update atas baris yang sudah dihapus memberi pilihan pulihkan/biarkan (`deletedByOther`).
- **Bug yang ikut diperbaiki**: `fetchRecurringOnly` memetakan `active` ke string `'false'` — `Boolean('false') === true` — sehingga dialog bisa salah menandai field `active`. Kini lewat `recurringActiveValue()` di `web/supabase-planning.js`.
- **Tes**: 33 tes baru di `tests/optimistic-locking.test.js` (migrasi 2, handler 13, helper/dialog 9, flush offline 5, i18n/jaring pengaman 3, impor CSV 1) — termasuk dua perangkat edit data sama → `MK_CONFLICT` dan server tidak tertimpa, edit berurutan tanpa false positive, pemanggil lama tanpa versi tetap terlindungi (fetch-first), hapus ganda idempotent, impor CSV tidak berubah (`addedCount` 1, `skippedCount` 1). Total suite: 566 tes (533 baseline v3.20.16 + 33 baru), lolos di WIB dan UTC.
- **Catatan versi**: update ke v3.20.17 menimpa v3.20.16 tanpa uninstall (`versionCode 3020017` > `3020016` — monoton).
### 28 November 2026: Update v3.20.16 (Gelombang 7c: Login Passkey / WebAuthn — Verifikasi Server)
- **Login Passkey / WebAuthn Server (`supabase/migrations/20261128070000_wave3_webauthn.sql`, `supabase/functions/webauthn/index.ts`, `web/ui-feat-native-ux.js`, `tests/webauthn.test.js` baru)**: Draf server WebAuthn dari Gelombang 3 kini diverifikasi dan diaktifkan. Server menyimpan kredensial per pengguna di `webauthn_credentials` (kunci publik EC P-256 dalam JWK — kunci privat tidak pernah keluar dari perangkat) dan tantangan sekali pakai di `webauthn_challenges` (kedaluwarsa 5 menit, sekali pakai). Verifikasi tanda tangan di server, penghitung (counter) menolak assertion dengan counter ≤ tersimpan (anti-kloning). Klien kini memakai jalur server (`WEBAUTHN_SERVER_ENABLED = true`): enrollment + assertion lewat Edge Function `webauthn`, memakai `rpId` server bila ada. Dua bug nyata dari draf diperbaiki: (1) supabase-js v2 MELEMPAR `FunctionsHttpError` (bukan `{error}`) — pesan Indonesia dari server kini dibaca dari body `{error}` dengan fallback ramah; (2) penolakan server kini dihitung sebagai kegagalan biometrik, sedangkan server yang tidak terjangkau tetap fallback ke PIN. `deno check` lolos (Deno 2.9.8; pengetatan tipe `Uint8Array<ArrayBuffer>` — nol perubahan runtime; perintah yang benar di repo ini `DENO_NO_PACKAGE_JSON=1 deno check`).
- **Perbaikan migrasi sebelum diterapkan**: `purge_expired_webauthn_challenges()` SECURITY DEFINER tadinya memberi EXECUTE ke PUBLIC — dicabut dari `public, anon, authenticated`, hanya `service_role` (+ `postgres`). Jebakan lain diperiksa dan tidak kena (tidak ada `hmac`/`digest` tak berkualifikasi, tidak ada `to_regproc` berargumen). Migrasi diterapkan di produksi sebelum merge: 2 tabel ada, RLS aktif keduanya, policy tepat 3 (`webauthn_challenges_none` ALL `false`; `select_own` + `delete_own` `auth.uid() = user_id`), index 6/6, kedua tabel 0 baris. Function `webauthn` di-deploy v1 (verify_jwt true, ACTIVE); probe tanpa JWT → 401, JWT palsu → 401 (bukan 500 mentah).
- **Catatan jujur / belum diverifikasi**: end-to-end live dengan JWT pengguna asli (enroll + unlock melawan function + tabel live) belum dilakukan — hanya sampai probe gateway 401; pengguna biometrik interim lama harus daftar ulang sekali (kunci lokal `mk_webauthn_pubkey_v1` tidak terbawa ke server); jalur Android/Capacitor (`https://localhost`, rpId `localhost`) hanya dianalisis dari kode, belum dicoba di APK sungguhan; fungsi purge belum dipanggil siapa pun (belum ada cron) — tabel challenge akan tumbuh sampai ada pemanggil.
- **Tes**: 17 tes baru (15 di `tests/webauthn.test.js` + 2 S1); 3 tes lama yang mengunci status DRAF/jalur interim diperbarui ekspektasinya ke status terverifikasi (guard tidak dihapus). Total suite 533 (516 baseline + 17).
- **Catatan versi**: update ke v3.20.16 menimpa v3.20.15 tanpa uninstall (`versionCode 3020016` > `3020015` — monoton).
### 28 November 2026: Update v3.20.15 (Gelombang 7b: PIN Lebih Kuat — PBKDF2 600.000 Iterasi, Migrasi Transparan)
- **PBKDF2 100.000 → 600.000 iterasi (`web/ui-feat-account.js`, `web/ui-feat-offline.js`, `tests/pin-encryption-gating.test.js`, `tests/wave3-auth-profile.test.js`)**: Hash verifikasi PIN (`derivePinHash`) dan KEK pembungkus DEK (`pinCrypto.derivePinKek`) kini memakai 600.000 iterasi PBKDF2-HMAC-SHA256, mengikuti rekomendasi OWASP (sebelumnya 100.000; backup JSON sudah 600.000 sejak lama). Format hash baru membawa jumlah iterasi: `pbkdf2$600000$<hex>`; format lama `pbkdf2$<hex>` dibaca sebagai 100.000. `wrapPinDataKey` baru selalu menulis `iterations: 600000`; `unwrapPinDataKey` menghormati `wrap.iterations` yang tersimpan (fallback 100.000 bila field tidak ada), sehingga wrap lama tetap bisa dibuka.
- **Migrasi transparan tanpa aksi pengguna**: PIN benar yang diverifikasi terhadap hash lama memigrasi hash ke 600.000 (salt baru via `hashPin`, pola yang sama dengan migrasi legacy S6); PIN salah tidak memigrasi apa pun. Setelah unwrap DEK berhasil, `ensurePinDataKeyAfterUnlock` memanggil `migratePinDataKeyWrapIterations` yang membungkus ulang DEK YANG SAMA ke 600.000 (salt + IV baru) — wrap lama tidak pernah dihapus sebelum penggantinya aman tersimpan, dan bila re-wrap gagal aplikasi tetap jalan dengan wrap lama lalu mencoba lagi saat unlock berikutnya (fail-soft, tidak pernah mengunci pengguna keluar). Ganti PIN menghasilkan hash + wrap 600.000 sekaligus (rewrap DEK yang sama + `hashPin` baru); PIN lama ditolak sesudahnya.
- **Perilaku yang dipertahankan**: lockout/backoff PIN (60 detik → 5 → 15 → 60 menit, reset password akun setelah 3 lockout) tidak disentuh — migrasi hanya jalan setelah PIN terverifikasi benar dan lockout di-clear, dan tes membuktikan state lockout tidak berubah oleh migrasi. Wrap rusak tetap ditangani seperti semula (DEK baru, tanpa crash, data lama tak terbaca). Pengguna tanpa PIN / tanpa wrap tidak terpengaruh. Biometrik tetap fallback ke PIN sekali per buka aplikasi (migrasi terjadi di entri PIN itu).
- **Performa yang diukur (jujur, bukan klaim)**: di VM pengujian (Node v24.22.1, 4 CPU), satu PBKDF2-600k memakan median ~680 ms (`deriveBits` 664–750 ms, `deriveKey` 656–817 ms, 5 run) dibanding ~122 ms pada 100k. Jalur unlock menghitung PBKDF2 dua kali berurutan (verifikasi hash + unwrap KEK) ≈ 1,4 detik di VM ini; di WebView Android kelas bawah diperkirakan ~1–3 detik. Angka perangkat fisik sungguhan belum diukur (masuk "Belum Diverifikasi").
- **Tes**: 7 tes baru di `tests/pin-encryption-gating.test.js` ((a) pengguna baru langsung 600rb incl. `saveInitialAppPin` end-to-end; (b) pengguna lama: fixture hash `pbkdf2$<hex>` 100rb + wrap 100rb → unlock PIN benar migrasi hash + wrap ke 600rb; (c) DEK byte-identik sebelum/sesudah migrasi + data lama tetap terdekripsi; (d) PIN salah tidak memigrasi apa pun; (e) lockout/backoff tidak berubah; (f) wrap rusak → DEK baru tanpa crash; plus wrap tanpa field `iterations` dibuka dengan 100rb, dan ganti PIN → hash + wrap 600rb, DEK sama, PIN lama ditolak) dan 1 tes diperbarui di `tests/wave3-auth-profile.test.js` (format `derivePinHash` baru + `parsePinHashIterations`). Tes K2 lama diperbarui ke 600.000 iterasi.
- **Catatan versi**: update ke v3.20.15 menimpa v3.20.14 tanpa uninstall (`versionCode 3020015` > `3020014` — monoton).
### 28 November 2026: Update v3.20.14 (CSP Diperketat — Eksternalisasi JS Inline)
- **Eksternalisasi Modul JS (`build.mjs`, `src/Index.html`, `src/i18n.html`, `web/sw-register.js` baru, `web/sw.js`, `tests/wave7b-csp-tightening.test.js` baru)**: Semua modul `web/*.js` (54 file) kini ditulis build ke `dist/app/*.js` (diminifikasi esbuild, kecuali `web/config.js` yang tetap verbatim) dan dimuat lewat `<script src="./app/...">` sinkron — tanpa `defer`/`async` — dengan urutan yang SAMA PERSIS seperti saat masih di-inline (paritas perilaku: `error-messages.js` pertama, `config.js` di antara UI_CORE dan SUPABASE, `password-policy.js` sebelum consumer-nya, `sw-register.js` paling akhir). Kamus I18N (`src/i18n.html`, sumber tetap di sana agar tes i18n tidak berubah) diekstrak build ke `dist/app/i18n-dict.js` dan dimuat di `<head>` sebelum semua modul. Blok registrasi Service Worker yang dulu inline di akhir `src/Index.html` pindah ke `web/sw-register.js` baru. `dist/index.html` kini NOL blok `<script>` inline (dulu >40 blok, 990 KB → 300 KB; total dist tetap sebanding karena kode pindah ke `dist/app/`).
- **CSP Diperketat (`src/Index.html`)**: `script-src` kini hanya `'self'` — `'unsafe-inline'` dan `'unsafe-eval'` DIHAPUS (verifikasi: tidak ada `eval()`/`new Function()` di kode aplikasi; satu-satunya `new Function` ada di vendor SweetAlert2 untuk template deklaratif `<swal-function-param>` yang tidak pernah dipakai aplikasi — dicek `grep` di `src/` + `web/`). `img-src` kehilangan `https:` mentah (tidak ada gambar remote; semua gambar lokal/data:/blob:). Tambahan: `form-action 'self'` + `upgrade-insecure-requests`. `style-src` SENGAJA tetap `'unsafe-inline'` (atribut `style="..."` di 6 tempat `src/*.html` + banyak template `web/*.js`; menyapunya churn besar dengan nilai keamanan rendah — injeksi CSS tanpa eksekusi script). `frame-ancestors` TIDAK ditambahkan (diabaikan di meta CSP; butuh header HTTP yang tidak bisa diset di GitHub Pages).
- **Tailwind & Offline (`build.mjs`, `src/styles.html`, `web/sw.js`)**: Blok Play CDN (`tailwind.config` inline) diganti `<link rel="stylesheet" href="./vendor/tailwind.min.css">` — `copyVendorDir` tidak lagi melewati `tailwind.min.css`, jadi file itu kini tersalin ke `dist/vendor/` dan ikut ter-precache. Service worker mem-precache SEMUA file `dist/app/*.js` (placeholder baru `__APP_ASSETS__`, seperti `__VENDOR_ASSETS__`) supaya PWA tetap jalan offline — modul app yang dulu ikut ter-cache lewat `index.html` kini harus eksplisit masuk precache.
- **Tes Baru & Tulis Ulang (`tests/wave7b-csp-tightening.test.js` baru, 6 tes; `tests/wave2-xss-csp.test.js` 2.4, `tests/wave3-frontend-cdn-build.test.js` 3.4e/3.4g, `tests/wave5-build-reproducibility.test.js` 5.2d, `tests/i18n-build.test.js`)**: Guard lama yang mengunci blocker inline (2.4) dibalik menjadi guard pengetatan; 5.2d kini membandingkan total ukuran `dist/app/*.js` minified vs tanpa esbuild dan mengassert nol `<script>` inline; 3.4g membaca urutan load dari tag `<script src>` di `dist/index.html`. Total suite: 504 tes (498 baseline + 6 baru).
- **Catatan versi**: update ke v3.20.14 menimpa v3.20.13 tanpa uninstall (`versionCode 3020014` > `3020013` — monoton).
### 28 November 2026: Update v3.20.13 (Gelombang 7a: Tulisan Lebih Mudah Dibaca & Reset Kata Sandi Mencabut Sesi)
- **Teks Kecil Dinaikkan ke 12px — U34 (`src/Index.html`, `src/admin.html`, `src/ai.html`, `src/aset.html`, `src/budgeting.html`, `src/dashboard.html`, `src/form.html`, `src/histori.html`, `src/updates.html`, 25 file `web/ui-*.js`, `tests/wave6a-contrast-a11y.test.js`)**: Semua kelas `text-[10px]` (65 kemunculan) dan `text-[11px]` (215 kemunculan) di `src/` + `web/` (di luar `web/vendor/`) dinaikkan ke `text-xs` (12px), termasuk kombinasi responsif (`text-[10px] sm:text-[11px]` → `text-xs`). Satu pengecualian beralasan: lencana angka notifikasi `src/Index.html:216` tetap 11px — ukuran 12px tidak muat di lencana 16px (didokumentasikan Gelombang 6, dikunci tes Wave 6). U35 ikut tertutup di label statistik dashboard (kini 12px + `slate-600`). Inline `font-size:10/11px` di cabang print `web/ui-feat-backup.js` bukan kelas Tailwind sehingga tidak disentuh.
- **Tombol Hapus Kini Mengikuti Bahasa (`web/ui-assets.js`, `tests/wave-v320-upgrades.test.js`)**: Hardcode `confirmButtonText: 'Ya, Hapus'` saat menghapus aset diganti kunci i18n `btn.ya_hapus` (sudah ada di kamus); mode Inggris menampilkan "Yes, Delete" (dibuktikan lewat `node:vm`). `web/ui-wallets.js` sudah memakai kunci yang sama di kedua tempat, jadi tidak diubah. Tes lama yang mengunci hardcode diperbarui menjadi mengunci pemakaian i18n + ketiadaan literal.
- **Reset Kata Sandi Admin Kini Mencabut Sesi Target (`supabase/migrations/20261128120000_admin_revoke_user_sessions.sql`, `supabase/functions/admin-password/index.ts`, `supabase/README.md`, `tests/wave3-edge-functions.test.js`, `tests/wave2-sessions.test.js`)**: Penyelidikan di supabase-js 2.119.2 membuktikan `auth.admin.signOut` tetap membutuhkan JWT target (tidak dimiliki server) dan tidak ada metode admin berbasis user-id — jadi pencabutan dilakukan lewat RPC baru `admin_revoke_user_sessions(p_target_user_id)` (SECURITY DEFINER, `search_path = ''`, hanya `DELETE FROM auth.sessions`, ACL hanya `service_role`, penjaga `to_regprocedure`). Setelah `updateUserById` berhasil, `admin-password` memanggil RPC ini; hasilnya masuk audit (`sessions_revoked`, `sessions_revoke_error`) dan respons. Fail-soft: bila RPC gagal, reset tetap 200 tetapi kegagalan tercatat di console + audit + respons. Batasan jujur: access token JWT yang sudah diterbitkan tetap valid sampai `exp` (±1 jam) — yang mati adalah refresh token-nya, sehingga target tidak bisa masuk lagi tanpa login ulang. Import edge function tetap `npm:@supabase/supabase-js@2.45.4` (tidak ada API penolong di 2.119.2 yang membenarkan bump).
- **Pembersihan Server (operasional, tanpa PR kode)**: Deployment edge function nyasar `super-responder` (tercatat v6 di API) dihapus — grep membuktikan 0 pemanggil di `src/`/`web/`/`supabase/functions/`; probe sesudahnya 404. Edge secret `RESEND_API_KEY` dihapus — grep membuktikan 0 kode membacanya; daftar secret 16 → 15 nama. Kredensial Resend di Vault TIDAK disentuh. Probe pasca-hapus: `account-cleanup` tanpa secret tetap 403, `admin-password` tanpa JWT tetap 401.
- **Catatan versi**: update ke v3.20.13 menimpa v3.20.12 tanpa uninstall (`versionCode 3020013` > `3020012` — monoton).

### 28 November 2026: Update v3.20.12 (Notifikasi Admin di Dalam Aplikasi)
- **Notifikasi Admin di Dalam Aplikasi (`supabase/migrations/20261128110000_admin_notifications.sql`, `supabase/functions/account-cleanup/logic.ts`, `supabase/functions/account-cleanup/index.ts`, `src/admin.html`, `web/ui-admin.js`, `web/supabase-admin.js`, `src/i18n.html`)**: PR #11 (head `fe1abd6`, 8 commit, merge `fdcb003`; tes 497/497 WIB+UTC). Migrasi baru menambah tabel `admin_notifications` (hanya admin yang bisa membaca, lewat RLS + 2 RPC admin-only) untuk menggantikan email Resend. Panel admin kini punya bagian Notifikasi dengan lencana "belum dibaca" dan tombol tandai sudah dibaca (kunci i18n `adm.notif_*`). Akun yang sudah 6 hari tidak ada perubahan memunculkan notifikasi peringatan "akun ini akan dihapus besok"; hari ke-7 akun dihapus otomatis beserta seluruh datanya dan admin mendapat notifikasi konfirmasi. Penghapusan tetap otomatis dan tetap fail-closed: akun hari ke-7 HANYA dihapus bila notifikasi peringatan hari ke-6 sudah dibuat (`deletion_warning_sent_at` kini berarti "notifikasi peringatan admin dibuat"); akun ≥ 7 hari yang belum diperingatkan mendapat peringatan dulu dan baru dihapus pada run berikutnya; bila insert notifikasi gagal, akun TIDAK dihapus.
- **Email Resend Dihentikan**: Rencana email peringatan/konfirmasi via Resend dicoret atas keputusan Liandi 2026-11-28 ~15:04 WIB ("gausah by email, terlalu ribet") — domain `lisandimiko.web.id` terdelegasi ke 4 nameserver JogjaCamp yang semuanya menolak query zona (lame delegation), sehingga Resend tidak bisa memverifikasi domain tanpa perbaikan di registrar. Jalur Resend dihapus dari `account-cleanup`; secret `RESEND_API_KEY` tetap terpasang di Supabase tetapi TIDAK terpakai lagi, dan tidak ada lagi langkah produksi yang membutuhkan `RESEND_FROM_EMAIL`. Tidak ada perubahan jadwal: job `mk-account-cleanup` yang sudah ada tetap berjalan harian pukul 02:00 WIB (`0 19 * * *`).
- **Catatan versi**: update ke v3.20.12 menimpa v3.20.11 tanpa uninstall (`versionCode 3020012` > `3020011` — monoton).

### 28 November 2026: Update v3.20.11 (Tampilan & Pengalaman Pakai: Navigasi Lebih Lengkap, Tulisan Lebih Jelas)
- **Navigasi & Alur (`src/Index.html`, `src/dashboard.html`, `src/aset.html`, `src/laporan.html`, `src/form.html`, `web/ui-shell.js`, `web/ui-wallets.js`, `tests/wave6b-nav-forms-flows.test.js`)**: Layar Utang & Piutang kini ada di sidebar dan menggantikan tab Budget di navigasi bawah HP (Budget tetap satu ketukan dari sidebar dan Command Palette); penanda halaman aktif kini menunjuk Utang saat layar utang dibuka, bukan lagi Dashboard. Command Palette kini bisa dibuka dari HP lewat tombol kaca pembesar di header. Modal transfer menampilkan saldo dompet asal di tiap pilihan dan memperingatkan sebelum submit bila nominal melebihi saldo. Kolom nominal utama memakai keypad angka (`inputmode="decimal"`) di HP. Tombol "Transfer Antar Dompet" dan "Tarik Tunai" kini terpisah (sebelumnya satu label ganda). Entri "Restore Backup JSON" kini ada di menu "Ekspor & Backup" juga, berdampingan dengan "Unduh Backup JSON".
- **Kontras & Aksesibilitas (`src/styles.html`, `src/Index.html`, `web/ui-calendar.js`, `web/ui-budget.js`, `web/ui-pro-palette.js`, `tests/wave6a-contrast-a11y.test.js`)**: Tema Emerald digelapkan dari `#059669` (3,77:1) ke `#047857` (5,48:1) agar lolos WCAG AA; 32 situs teks `text-slate-400` (2,56:1) diganti `text-slate-500` (4,76:1) di mode terang; status budget "Aman"/"Peringatan" memakai `emerald-700`/`amber-700`. Keenam tombol tema kini menampilkan cincin fokus keyboard; tombol "Hapus" aturan auto-kategori dinaikkan ke 36px plus konfirmasi dua ketuk; klaster tombol aksi (kalender, budget, palette, filter, bahasa) dinaikkan ke 44px. Kolom cari Histori punya `aria-label`; Command Palette memakai `role="listbox"`/`option`/`aria-activedescendant`; keempat grafik canvas punya `role="img"` + `aria-label` yang diperbarui tiap render; sel kalender mengumumkan tanggal dalam format lokal ("Jumat, 28 November 2026, 3 transaksi"); input pencarian di HP memakai font 16px agar iOS tidak auto-zoom; label nav dan angka kalender naik ke 12px dan label kecil ke `slate-600`.
- **Pesan Error, Bahasa & Konsistensi (`web/error-messages.js`, `web/ui-wallets.js`, `web/ui-shell.js`, `src/i18n.html`, `tests/wave6c-ui-copy-consistency.test.js`)**: 17 situs pesan error mentah (plus 10 lagi yang ditemukan saat sapuan di `ui-admin.js`) kini melewati sanitizer `toUserErrorMessage()` — pengguna tidak lagi melihat pesan teknis database; banner gagal muat memakai judul generik tanpa kata "Supabase" dan diterjemahkan. 25 label tombol modal ("Simpan"/"Batal") yang di-hardcode Indonesia kini memakai kunci i18n, begitu pula judul/toast dompet dan teks kosong; kamus kini 347 kunci ID = 347 EN. Tombol utama "Tambah Dompet" dan "+" kategori kini memakai warna brand indigo (emerald hanya untuk hal semantik pemasukan); ikon dompet diseragamkan ke `ph ph-wallet`; teks terpotong kini punya `title` lengkap; dua kunci terjemahan Inggris yang bertabrakan diperbaiki (`budget.warning` → 'Approaching', `budget.lebih` → 'Over by'); "Reset" menjadi "Atur Ulang"; panel dompet dan layar utang kini punya empty state berikon + tombol tambah; template CSV kini berisi 2 baris contoh dan kalimat format.
- **Privasi & Instalasi (`web/ui-feat-account.js`, `web/ui-feat-native-ux.js`, `web/ui-feat-hooks.js`, `web/ui-feat-offline.js`)**: Re-lock otomatis kini menampilkan layar kunci penuh yang menutupi konten (bukan sekadar blur); label biometrik kini jujur ("Buka dengan Sidik Jari + PIN sekali") saat PIN masih diperlukan sekali. Firefox Android kini mendapat tombol install dengan petunjuk manual (sebelumnya tidak ada jalan install sama sekali). Saat pertama kali offline, toast menjelaskan bahwa transaksi tersimpan di perangkat dan terkirim otomatis saat online.

### 28 November 2026: Update v3.20.10 (Panel Admin: Aktivitas Terakhir & Pembersihan Akun Dormant)
- **Perubahan Terakhir di Panel Admin (`supabase/migrations/20261128100000_admin_last_activity_cleanup.sql`, `web/supabase-admin.js`, `web/ui-admin.js`, `src/admin.html`, `src/i18n.html`, `tests/admin-last-activity.test.js`, `tests/admin-last-activity-cleanup.test.js`)**: Migrasi baru menambah kolom `profiles.last_activity_at` dan `deletion_warning_sent_at` plus dua RPC: `touch_own_activity()` (SECURITY DEFINER — satu-satunya jalan karena UPDATE profiles sudah dicabut dari `authenticated` sejak Gelombang 1) dan `get_admin_user_activity()` (hanya admin, via `is_admin()`; mengembalikan 12 kolom termasuk `last_change_at`, `days_inactive`, `deletion_due_in_days`). "Perubahan terakhir" dihitung sebagai yang terbaru dari login (`last_sign_in_at` auth) atau perubahan data — memakai epoch absolut, bukan potongan tanggal, sehingga batas hari benar di WIB (tes membuktikan potongan tanggal UTC maupun WIB sama-sama salah memberi 7 untuk kasus 00:30 WIB). Panel admin kini menampilkan kolom Perubahan Terakhir (tanggal + "baru saja/hari ini/kemarin/N hari lalu") di tabel desktop dan kartu mobile, badge Dormant + hitung mundur "dihapus dalam N hari", serta filter Aktivitas Aktif (inaktif < 4 hari) / Dormant (≥ 4 hari). Bila RPC gagal, panel menampilkan error yang jelas, bukan daftar tanpa data aktivitas.
- **Pembersihan Otomatis Akun Dormant + Notifikasi Admin (`supabase/functions/account-cleanup/index.ts`, `supabase/functions/account-cleanup/logic.ts`, `supabase/schedule.sql`, `tests/account-cleanup.test.js`)**: Edge function baru `account-cleanup` (verify_jwt false; autentikasi via `x-cron-secret` timing-safe meniru telegram-bot, CORS fail-closed) berjalan harian pukul 02:00 WIB lewat job cron baru `mk-account-cleanup` (`0 19 * * *`, secret dibaca dari Vault seperti 4 job lama). Tiap jalan: akun aktif non-admin yang inaktif ≥ 6 hari dan belum diperingatkan memunculkan notifikasi peringatan H-1 di panel admin (flag `deletion_warning_sent_at` hanya diset bila notifikasi benar-benar dibuat, jadi kegagalan dicoba lagi besok); akun yang inaktif ≥ 7 hari dihapus — webhook bot personal dicabut dulu (best-effort), lalu `admin.deleteUser` (ON DELETE CASCADE menghapus seluruh data), lalu notifikasi konfirmasi dibuat untuk admin. Akun admin/pemilik dan akun suspended DIKECUALIKAN. (Rencana awal memakai email peringatan/konfirmasi via Resend — dicoret di v3.20.12 atas keputusan pemilik karena verifikasi domain Resend tidak mungkin dilakukan; tidak ada email yang pernah terkirim untuk fitur ini karena langkah produksi Resend belum pernah dijalankan. SMTP Supabase tidak terkonfigurasi (dicek: host/port/user/pass null) sehingga tidak dipakai.)
- **Pencatatan Aktivitas (`web/supabase-auth.js`, `web/ui-feat-offline.js`)**: `touchOwnActivity()` memanggil RPC setelah login/session restore berhasil dan setelah sinkronisasi antrean offline berhasil (bila ada item yang tersinkronisasi) — best-effort, tidak pernah memblokir login/sinkronisasi, throttle maksimal 1x/jam per perangkat via localStorage, kunci throttle dibersihkan saat logout.
- **Catatan versi**: branch fitur ini dan Gelombang 6 (perbaikan 41 temuan audit UI/UX) sempat memakai 3.20.10 di branch masing-masing — PR #9 merge duluan (62666ce), jadi Gelombang 6 naik ke 3.20.11 saat rebase ke main.

### 28 November 2026: Update v3.20.9 (Kualitas: Tes Eksekusi, Build Reproduksibel & Aplikasi Lebih Ringan)
- **Tes Eksekusi yang Menangkap Regresi (`tests/wave5-execution-tests.test.js` baru, `tests/wave5-build-reproducibility.test.js` baru, `tests/wave5-module-order.test.js` baru, `tests/wave5-version-consistency.test.js` baru)**: Inventarisasi 326 tes lama: ±215 eksekusi vs ±111 string-match. 56 tes baru ditambahkan (total 382): 31 tes eksekusi untuk webhook Telegram T7/T8 (10: `?bot` tak dikenal → 404, secret salah → 403, OTP lintas-bot ditolak, dedup `update_id`, `/saldo` via token pemilik), cron 2.3 (5: cap 200, log `cron_job_runs`, tanpa secret → 403 tanpa log), kebijakan password/PIN S5 (7: urutan, karakter sama, kata umum, local-part email), service worker (4: bypass host API, stale-while-revalidate), dan filter restore S26–S28 (5: transfer unmapped tidak dialihkan diam-diam, dedup id/signature). 9 uji mutasi dilakukan (hapus filter `user_id`, matikan cek secret, cap 200→1.000.000, dst.) — semuanya membuat tes jadi merah lalu dikembalikan. Tes urutan modul membuktikan dependensi pemuatan (bukti negatif: memindah `error-messages.js` ke akhir membuat 2 tes gagal); tes konsistensi versi menjadikan `package.json` satu-satunya sumber versi.
- **Dependensi & Build Reproduksibel (`package.json`, `package-lock.json` baru, `scripts/fetch-vendors.mjs`, `scripts/patch-android-project.mjs`, `build.mjs`, `src/styles.html`, `tests/wave-v320-upgrades.test.js`)**: `package-lock.json` baru (257 paket, dari `npm install`) dan semua dependensi di-pin eksak (tanpa caret `^`). Vendor diperbarui satu per satu dengan suite penuh di antaranya: `@supabase/supabase-js` 2.45.4 → **2.119.2**, `jspdf` 2.5.1 → **4.2.1**, `jspdf-autotable` 3.5.28 → **5.0.9** (URL + hash sha256/sha384 baru di manifest; kompatibilitas `doc.autoTable` dibuktikan lewat `node:vm` dengan pola pemakaian `web/ui-export.js`; tag `<script>` + SRI di `src/styles.html` ikut diperbarui). `build.mjs` kini membersihkan `dist/` secara penuh sebelum build (sebelumnya hanya `dist/vendor/` yang dihapus) dan mendukung `SOURCE_DATE_EPOCH` untuk `builtAt` deterministik — dua build dengan SDE yang sama menghasilkan `dist/` identik byte-per-byte (dibuktikan tes + manual). Skema `versionCode` baru `major*1000000+minor*1000+patch` di `build.mjs` dan `patch-android-project.mjs` (3.20.8 = 3020008; 3.100.0 vs 3.0.100 tidak lagi bertabrakan seperti skema lama). Minifikasi esbuild 0.28.2 (devDependency ter-pin, bukan npx) hanya pada modul `web/*.js` yang di-inline: `dist/index.html` 1.288 KB → 943 KB (−27%); 55/55 blok `<script>` inline lolos kompilasi sintaks dan penanda global tetap ada.
- **Struktur Kode & Tanggal (`web/error-messages.js`, 42 file `web/*.js`, `src/features-v21.html`, `src/features-v35.html`, `src/script.html` dihapus)**: Tiga file stub mati dihapus (hanya berisi 1 baris komentar; `build.mjs` mengintersep nama `include()`-nya, bukan membaca file-nya). Helper bersama baru di `web/error-messages.js` (dimuat pertama): `escapeHtml()`, `localToday()`, `localDateKey()`, `isValidIsoDate()` — 4 rantai escape dan validasi tanggal di berbagai modul kini mendelegasikan ke sana. **Perbaikan bug tanggal**: `localToday()` ternyata didefinisikan di `ui-wallets.js` (urutan muat ke-9) sementara 17 situs memakai fallback UTC `toISOString().slice(0,10)` yang salah di WIB sebelum 07:00 (tanggal UTC masih kemarin — kelas bug yang sama dengan bug validasi Gelombang 3); definisi dipindah ke modul pertama dan ke-17 fallback dihapus, begitu juga fallback bulan `toISOString().slice(0,7)` pada `currentPeriod`/`curPeriod`. Setiap modul `web/*.js` kini membawa header `// @depends-on:` dan urutannya ditegakkan tes topologis.
- **Pemeriksaan Sintaks & CI (`scripts/check-syntax.mjs`, `.github/workflows/deploy.yml`)**: `check-syntax.mjs` kini memeriksa 90 file JS/MJS (`node --check`, termasuk `tests/*.js`), 12 file TypeScript Edge Function (strip tipe + kompilasi `vm`; `tsc --noEmit` tidak dipakai karena import `npm:` + global Deno tak bisa di-resolve — type-check penuh tetap Belum Diverifikasi), dan 4 skrip inline HTML (kompilasi `vm`); uji negatif membuktikan tiap kategori yang rusak membuat check exit 1. CI `verify` kini menjalankan `npm ci` (lockfile) sebelum build agar dist yang diuji/di-deploy sama dengan build lokal (tanpa install, build fallback tanpa minifikasi); `Build dist` di PR kini tanpa syarat `config.js`; langkah baru "Smoke test dist" menegaskan `dist/index.html` >100 KB, meta `app-version` == `package.json`, `version.json` cocok, tanpa tag resource CDN, vendor lokal lengkap, dan `sw.js` tanpa placeholder.
- **Tindak lanjut migrasi Wave 4 (`supabase/migrations/20261128090000_wave4_cycle_for_date_revoke_fix.sql` baru, `db/schema.sql`, PR #7)**: Verifikasi produksi PR #6 menemukan §1 migrasi 080000 tidak pernah berjalan — penjaganya memakai `to_regproc('public.cycle_for_date(date, int)')` yang SELALU NULL (to_regproc tidak menerima daftar argumen; yang benar `to_regprocedure`), dan revoke dari PUBLIC saja tidak menghapus grant eksplisit ke `anon`. Produksi diperbaiki manual (ACL kini hanya postgres/authenticated/service_role; RPC anon → 401 permission denied) dan migrasi 090000 membuat perbaikan itu permanen di repo, `schema.sql` diselaraskan (revoke `public, anon`), plus guard test yang menolak `to_regproc` berargumen di semua file SQL.

### 28 November 2026: Update v3.20.8 (Hardening Kecil: Biometrik, Pesan Error & Cache Lebih Aman)
- **Biometrik Punya Batas Percobaan & Verifikasi Saat Dimatikan (`web/ui-feat-native-ux.js`, `web/ui-feat-account.js`, `tests/wave4-low-hardening.test.js`)**: Percobaan sidik jari/biometrik yang gagal kini dibatasi — 5 kali gagal beruntun mengunci biometrik 60 detik, lalu 5 menit, 15 menit, dan 60 menit (durasi yang sama dengan lockout PIN); selama terkunci, authenticator tidak dipanggil sama sekali dan tombol coba-lagi nonaktif dengan label yang jelas. Mematikan biometrik kini wajib memverifikasi PIN saat ini (fail closed bila verifier tidak tersedia). Sukses biometrik kini hanya menandai sesi unlocked (`markBiometricUnlocked`) — sebelumnya `markPinUnlocked()` mereset state lockout PIN, sehingga PIN yang sedang terkunci bisa dilewati lewat biometrik. State throttle disimpan di localStorage `mk_biometric_lock_state_v1` (lapisan tambahan; pembatas utama tetap di OS/authenticator) dan ikut terhapus saat logout.
- **Pesan Error Aman untuk Pengguna (`web/error-messages.js` baru, `web/ui-state.js`, `web/supabase-auth.js`, `web/supabase-auth-ui.js`, `web/ui-feat-account.js`, `web/ui-reports.js`, `build.mjs`, `tests/wave4-low-hardening.test.js`)**: Modul baru `toUserErrorMessage(error, lang)` memetakan pola Supabase/auth/jaringan/DB ke pesan ramah ID/EN, mengganti pesan berpenanda teknis (SQL, RLS, JWT, stack) dengan pesan umum, dan meneruskan pesan yang memang ditulis untuk pengguna (`error.userMessage` / validasi klien) apa adanya; pesan mentah tetap masuk `console.error`. `showActionError` memakai sanitizer dengan fallback generik bila helper belum termuat. Situs login/daftar/lupa/Google, modal recovery, ganti kata sandi, hapus akun, dan status laporan tidak lagi menempelkan `error.message` mentah; dialog logout tidak lagi menampilkan alasan gagal pertama antrean.
- **Pemulihan Kata Sandi, Logout & Hapus Akun (`web/supabase-auth-ui.js`, `web/supabase-auth.js`, `web/delete-account.html`, `tests/wave4-low-hardening.test.js`)**: Tombol batal di modal pemulihan kata sandi kini memanggil `endRecoverySession` — signOut best-effort, modal ditutup, pengguna diberi tahu untuk meminta tautan baru; sebelumnya tombol hanya `wrap.remove()` sehingga pengguna diam-diam tetap login di bawah sesi recovery (label tombol kini "Akhiri Sesi & Tutup"). `LOGOUT_STORAGE_KEYS` kini mencakup `mk_dismissed_update_version` (penanda pembaruan yang ditunda) dan `mk_biometric_lock_state_v1`. Halaman hapus akun kini selalu meminta kata sandi (bidang selalu terlihat, wajib diisi) dan mengirimkannya ke `delete-account` sebagai `{ confirmation: 'HAPUS', password }` sesuai verifikasi ulang server (T4) — sebelumnya halaman tidak pernah mengirim kata sandi, sehingga dengan sesi aktif penghapusan berjalan tanpa verifikasi ulang sama sekali. Catatan akun Google-only kini jujur: tanpa kata sandi akun, penghapusan belum bisa dilakukan dari halaman ini (server memang menolak akun OAuth-only — follow-up).
- **Database & Skrip (`supabase/migrations/20261128080000_wave4_low_hardening.sql` baru, `db/schema.sql`, `.github/workflows/deploy.yml`, `.github/workflows/android-build.yml`, `README.md`, `docs/ANDROID_PLAYSTORE_GUIDE.md`, `.gitignore`, `tests/wave4-low-hardening.test.js`)**: Migrasi baru (satu transaksi, idempotent, NOT VALID CHECK agar tidak pernah gagal pada data lama) menolak nominal negatif di `recurring`/`budgets`/`wallets.opening_balance` dan riwayat aset/target, serta memvalidasi `payrollDay` di `settings` (1–31); `cycle_for_date()` dicabut dari PUBLIC dan di-pin `search_path`. `db/schema.sql` (bootstrap v1 yang usang) kini menolak dijalankan ulang bila objek hardening sudah ada, memakai `IF NOT EXISTS`/`DROP POLICY IF EXISTS`, dan mem-pin `search_path` pada `cycle_for_date`. `SUPABASE_URL`/`SUPABASE_ANON_KEY` di kedua workflow CI kini dibaca dari GitHub **Secrets** (bukan Variables) — kedua Secret wajib dibuat di repo sebelum merge, karena `android-build.yml` berjalan saat push ke `main`. `.gitignore` kini mencakup `*.pem`/`*.key`/`*.p12`/`*.cer`, `google-services.json`, `GoogleService-Info.plist`, `*.apk`, `*.aab`. CRON_SECRET sudah keluar dari definisi job sejak Wave 2.3 (hanya dibaca dari Vault) — dicatat sebagai sudah selesai.
- **Bot Telegram & Frontend (`supabase/functions/telegram-bot/index.ts`, `web/sw.js`, `web/native-bridge.js`, `web/ui-export.js`, `web/ui-feat-backup.js`, `web/ui-feat-native-ux.js`, `tests/wave4-low-hardening.test.js`, `tests/wave3-edge-functions.test.js`)**: Endpoint `telegram-bot` kini menjawab 405 `Method Not Allowed` untuk metode non-POST (sebelumnya 200 `ok`); `telegram-setup` sudah 405. Cache service worker kini dibatasi 200 entri (tertua dihapus dulu) dan tidak diisi bila pemakaian storage melewati 80% kuota; kunci cache HTML kini menyertakan query string (`?v=2` vs `?v=3` tidak lagi berbagi kunci) sementara fallback offline tetap memakai precache. `openExternalUrl` kini memakai `isSafeExternalUrl` (hanya http/https; `javascript:`/`data:`/`file:` ditolak). Sanitasi formula spreadsheet kini juga menangkap spasi di depan pemicu (`= + - @`) dan karakter `| %` (OWASP) di CSV dan Excel (`safeExcelCell` dipindah ke lingkup modul dan diekspor). Dialog ekspor backup JSON kini memperingatkan bahwa JSON biasa **tidak terenkripsi** dan tombolnya bernama "JSON Biasa (Tidak Terenkripsi)". Selektor mati `[onclick*="addQuickNominalAmount"]` diganti `data-action` yang hidup. Tidak ada inline handler tersisa (verifikasi ulang Wave 2.4) dan judul notifikasi sistem sudah dipastikan teks polos, bukan HTML.

### 28 November 2026: Update v3.20.7 (Integritas Data: Restore Lengkap, Transfer Dicek Saldo & Validasi Menyeluruh)
- **Restore Kembali Utuh & Atomik (`web/finance-analysis-backup.js`, `web/ui-feat-backup.js`, `supabase/migrations/20261128060000_wave3_restore_rpc.sql`, `tests/wave3-restore-transfer.test.js`)**: Backup yang dibuat lalu di-restore kini mengembalikan semua 10 koleksi, termasuk transfer antar-dompet dan daftar utang/piutang yang sebelumnya hilang diam-diam. Bila dompet asal sebuah transaksi tidak ditemukan, restore berhenti dan melaporkan dompetnya — tidak lagi diam-diam memindahkan transaksi ke dompet pertama. Restore kini berjalan lewat RPC `restore_backup()` dalam satu transaksi database: semua masuk atau tidak sama sekali, dan restore yang diulang menjadi no-op berkat idempotency. Deduplikasi kini memakai ID transaksi yang stabil, jadi dua pembelian yang sama persis (mis. kopi tiap pagi) tidak lagi dianggap duplikat.
- **Transfer Antar-Dompet Dicek Saldo di Server (`supabase/migrations/20261128050000_wave3_transfer_rpc.sql`, `web/supabase-portfolio.js`, `tests/wave3-restore-transfer.test.js`)**: Transfer kini diproses RPC `transfer_between_wallets()` yang mengunci kedua dompet (`FOR UPDATE`), memeriksa kepemilikan dompet, dan menolak bila saldo tidak mencukupi (nominal + biaya) — saldo tidak bisa lagi minus, termasuk saat dua transfer bersamaan. Klien juga memeriksa saldo dulu dari data yang sudah dimuat dan menolak dengan pesan yang jelas. Batas nominal wajar Rp 999.999.999.999,99 ditegakkan di klien, server, dan database (`CHECK`).
- **Masuk & Kata Sandi Lebih Ketat (`web/native-bridge.js`, `web/supabase-auth.js`, `web/password-policy.js`, `web/ui-feat-account.js`, `supabase/functions/webauthn/index.ts`, `tests/wave3-auth-profile.test.js`)**: Login lewat aplikasi Android kini memeriksa kode pengaman `state` sekali pakai dan tidak lagi menerima token mentah dari tautan (cabang `setSession()` dihapus). Kata sandi baru di semua jalur (daftar, pemulihan, reset admin, ganti password) kini menolak pola mudah ditebak — 3 huruf sama berulang, urutan 4 karakter, kata sandi umum, dan kata sandi yang mengandung email — lewat validator bersama `web/password-policy.js` (aturan yang sama ditegakkan server di `admin-password`). PIN lama yang tersimpan dengan hash tanpa salt kini ditolak mentah sejak v3.20.7 (sebelumnya masih diterima dan dimigrasi diam-diam). Aplikasi kini mengunci sendiri setelah 2 menit tidak disentuh, bukan hanya saat tab disembunyikan. Profil yang hilang kini fail-closed (tidak lagi memakai cache offline untuk peran admin; cache kedaluwarsa 24 jam). Alur WebAuthn server-side (tabel `webauthn_credentials` + Edge Function `webauthn`) disiapkan sebagai draf yang belum diverifikasi — **jangan deploy dulu** — sementara verifikasi challenge client-side menjadi penahan interim.
- **Cadangan, Impor & Antrean Offline Lebih Ketat (`web/ui-feat-backup.js`, `web/transaction-import.js`, `web/ui-feat-offline.js`, `web/ui-feat-cache.js`, `tests/wave3-restore-transfer.test.js`)**: Cadangan terenkripsi kini memakai PBKDF2 600.000 iterasi (dari 150.000, sesuai OWASP) dan kata sandi minimal 12 karakter; cadangan lama 150.000 iterasi tetap bisa dibuka. Impor CSV kini menegakkan batas 500 baris data di dalam parser (bukan hanya di UI), menolak kategori tak dikenal, dompet kosong, dan nominal negatif dengan pesan yang menyebut barisnya. Antrean offline kini punya nomor urut (flush sesuai urutan), pemblokiran per target bila satu item gagal, cakupan operasi yang lebih luas (dompet, anggaran, target, recurring, aset, dll.), dan `api_savePeriod` tidak lagi pura-pura sukses saat offline. Snapshot offline kini menyimpan UID pengguna (bukan nama tampilan) dan kedaluwarsa 7 hari; snapshot akun lama dihapus saat akun berganti.
- **Database: Audit Tak Bisa Dipalsukan, Riwayat Aset & Pengaman Saldo (`supabase/migrations/20261128040000_wave3_database.sql`, `tests/wave3-database.test.js`)**: Catatan audit `admin_audit_logs` kini hanya bisa ditulis lewat RPC `admin_log_action()` dengan daftar aksi yang diizinkan, plus trigger append-only (UPDATE/DELETE selalu ditolak, termasuk oleh `service_role`) dan hash-chain yang bisa diverifikasi (`verify_admin_audit_log_chain()`). Celah `prevent_admin_lockout()` pada jalur DELETE (penghapusan admin terakhir lewat `service_role` lolos) ditutup. Tabel riwayat baru `asset_value_history` dan `financial_goal_history` mencatat setiap perubahan nilai/target aset — termasuk jalur dompet NULL dan edit langsung dari klien — lewat trigger. `create_asset_with_expense()` kini menolak quantity/harga beli negatif untuk semua tipe aset (sebelumnya hanya Crypto), didukung `CHECK` di tabel `assets`. OTP Telegram kini memakai HMAC-SHA256 dengan pepper dari Vault (bukan SHA-256 polos atas kode 8 digit) dan dibatasi 5 pembuatan per 10 menit.
- **Edge Function & Vendor Terverifikasi (`supabase/functions/admin-password/index.ts`, `supabase/functions/admin-user-ops/index.ts`, `supabase/functions/telegram-bot/*`, `supabase/functions/delete-account/index.ts`, `scripts/fetch-vendors.mjs`, `build.mjs`, `tests/wave3-edge-functions.test.js`, `tests/wave3-frontend-cdn-build.test.js`)**: CORS semua Edge Function kini fail-closed (default `*` dihapus; `telegram-setup` disatukan ke `ALLOWED_ORIGIN`); `delete-account` ikut diperbaiki saat final assembly. Reset kata sandi oleh admin kini tercatat di audit (`reset_password`) dan pemilik akun diberitahu lewat Telegram; hal yang sama untuk perubahan peran/status dan penghapusan akun. Kunci CoinGecko kini dikirim lewat header (bukan query string) dan `currency-api` di-pin ke `@2026.11.27` di Edge Function dan klien. Tanggal batch Telegram kini divalidasi terhadap kalender nyata, `/batch` dibatasi 50 baris + 1 per menit, ID recurring wajib UUID lengkap dengan konfirmasi hapus dua langkah, dan panggilan Gemini dibatasi per pengguna (10 OCR/jam, 3 insight/jam). Semua vendor kini terverifikasi hash-nya (sha256/sha384 di manifest) saat diunduh maupun dari cache; build gagal terbuka bila vendor hilang/rusak, tanpa lagi fallback diam-diam ke CDN (termasuk `document.write` Supabase yang dihapus); PR kini ikut mengunduh vendor agar artefak yang diverifikasi sama dengan yang di-deploy. CSP masih `unsafe-inline`/`unsafe-eval` (lihat audit-035 bagian Belum Diverifikasi).

### 28 November 2026: Update v3.20.6 (Bot Telegram Pribadi, Sesi Lebih Ketat & Antrean Offline Anti-Duplikat)
- **Bot Telegram Pribadi — Bring Your Own Bot (`supabase/migrations/20261128030000_wave2_personal_telegram_bots.sql`, `supabase/functions/telegram-setup/index.ts`, `supabase/functions/telegram-bot/core.ts`, `supabase/functions/telegram-bot/index.ts`, `supabase/functions/telegram-bot/ai.ts`, `web/supabase-admin.js`, `web/ui-admin.js`, `tests/wave2-telegram-personal-bot.test.js`)**: Tiap pengguna kini membuat botnya sendiri via @BotFather dan menghubungkannya lewat menu **Bot Telegram Saya** (panduan langkah demi langkah di aplikasi). Token divalidasi ke Telegram (`getMe`), dienkripsi AES-GCM 256-bit dengan kunci server (`TELEGRAM_TOKEN_ENCRYPTION_KEY`) sebelum disimpan di tabel baru `telegram_bots` (RLS aktif, tanpa akses klien), lalu webhook dipasang per pengguna dengan `link_secret` acak di URL dan `secret_token` acak di header. Semua pesan, pengingat, dan laporan dikirim lewat token bot pemilik chat (`resolveBotTokenForChat`, cache 60 detik; token env bersama hanya fallback transisi); unduhan foto/voice note juga memakai token bot pemilik request. Putus bot / hapus akun ikut memanggil `deleteWebhook`. OTP pairing kini disimpan sebagai hash SHA-256 (`otp_hash`) dan lookup-nya difilter `user_id` pemilik bot (T7); tulis langsung `telegram_chats`/`telegram_pairings` dari klien dicabut (T6, `telegram_chats` kini SELECT-only baris sendiri); dedup `update_id` webhook kini per bot.
- **Sesi & Kata Sandi Lebih Ketat (`web/supabase-admin.js`, `web/supabase-auth.js`, `web/ui-ai.js`, `web/ui-feat-offline.js`, `supabase/functions/delete-account/index.ts`, `supabase/functions/admin-password/index.ts`, `tests/wave2-sessions.test.js`)**: Ganti kata sandi kini wajib memverifikasi kata sandi lama (`signInWithPassword`) dan mencabut semua sesi lain (`signOut({ scope: 'others' })`). Hapus akun wajib autentikasi ulang dengan kata sandi saat ini (server memverifikasi sebelum menghapus). Keluar saat offline tetap menghapus token lokal (`signOut({ scope: 'local' })` + sapu kunci `sb-*-auth-token`) sehingga sesi lama tidak bisa masuk sendiri. Kunci Gemini pengguna kini dienkripsi dengan kunci PIN (Wave 1) saat disimpan, tidak lagi plaintext.
- **Antrean Offline Anti-Duplikat (`supabase/migrations/20261128020000_wave2_offline_idempotency.sql`, `web/ui-feat-offline.js`, `web/supabase-records.js`, `web/supabase-portfolio.js`, `tests/wave2-idempotency.test.js`)**: Setiap operasi antrean offline kini membawa `idempotency_key` yang dibuat sekali saat transaksi dibuat (tidak pernah dibuat ulang saat retry) dan disimpan di server dengan unique index `(user_id, idempotency_key)` pada `transactions` dan `transfers`. Bila pengiriman gagal di tengah jalan (lost response) lalu diulang, server mengembalikan baris yang sudah ada (konflik `23505`) alih-alih membuat duplikat. **Urutan deploy: migrasi ini wajib diterapkan SEBELUM klien baru ter-deploy, karena insert dengan kolom yang belum ada akan gagal.**
- **Sanitizer Allowlist & Migrasi Inline Handler (`web/ui-state.js`, `web/ui-delegated-actions.js`, `src/*.html`, `tests/wave2-xss-csp.test.js`)**: `renderHtml()` yang dulu hanya membuang `<script>` kini memakai sanitizer allowlist (`sanitizeHtml`/`sanitizeDocument`) yang membuang event handler, `<iframe srcdoc>`, dan vektor SVG. 183 inline handler (`onclick` dll.) dipindah ke delegated listener (`data-action`). CSP belum diperketat (masih `unsafe-inline`/`unsafe-eval`) karena build masih meng-inline semua JS — lihat audit-034 bagian Belum Diverifikasi.
- **Cron Terjaga: Batas Per-Run, Log & Vault (`supabase/migrations/20261128010000_wave2_cron_job_runs.sql`, `supabase/functions/telegram-bot/jobs.ts`, `supabase/schedule.sql`, `supabase/README.md`, `tests/wave2-cron.test.js`)**: `runRecurring` dibatasi 200 transaksi per jalan (sisanya dilewati tanpa diklaim, diambil run berikutnya). Setiap pemanggilan job tercatat di tabel baru `cron_job_runs` (job, pemicu, status, jumlah dibuat/dikirim/dilewati). `CRON_SECRET` keluar dari definisi pg_cron plaintext dan dibaca dari Supabase Vault (`vault.decrypted_secrets`); prosedur rotasi ada di `supabase/README.md`.

### 28 November 2026: Update v3.20.5 (Keamanan Data Lokal & Dompet Bank Utama untuk Cashflow Runway)
- **PIN sebagai Kunci Enkripsi & Gerbang Data (`web/ui-feat-account.js`, `web/ui-feat-cache.js`, `web/ui-feat-offline.js`, `web/ui-feat-hooks.js`, `web/ui-shell.js`, `tests/pin-encryption-gating.test.js`)**: PIN kini diminta *sebelum* data apa pun dimuat atau ditampilkan — termasuk dari snapshot offline — dan data lokal dienkripsi dengan DEK acak AES-GCM 256-bit yang dibungkus KEK turunan PIN (PBKDF2-SHA256 100.000 iterasi, domain `mk-data-key:`). Kunci yang sudah dibuka hanya hidup di memori; antrean offline dan snapshot IndexedDB tersimpan terenkripsi. Salah PIN berulang kini benar-benar mengunci: status lockout pindah ke IndexedDB (v3, store `pin_lock_state`) dengan jeda bertingkat 60 detik → 5 → 15 → 60 menit, dan setelah 3 kali terkunci pengguna wajib verifikasi ulang kata sandi akun.
- **Logout Aman & Admin di Sisi Server (`web/supabase-auth.js`, `web/supabase-admin.js`, `web/delete-account.html`, `supabase/functions/admin-user-ops/index.ts`, `supabase/migrations/20261128000000_wave1_admin_hardening.sql`, `tests/logout-offline-guard.test.js`, `tests/wave1-admin-hardening.test.js`)**: Logout kini ditahan bila antrean offline belum tersinkron — pengguna bisa sinkron sekarang, mengekspor cadangan darurat JSON, atau batal — sehingga transaksi offline tidak lagi hilang diam-diam. Aksi admin (ubah peran/status, putus Telegram, hapus akun) dipindah ke Edge Function `admin-user-ops` dengan verifikasi JWT, pemeriksaan admin aktif, dan audit server ke `admin_audit_logs`; pengguna pertama yang mendaftar tidak lagi otomatis menjadi admin, dan `UPDATE` langsung pada `profiles` dicabut dari peran `authenticated`. Reset kata sandi admin yang sebelumnya tidak bisa dipakai karena fungsinya terpasang dengan slug yang salah (`super-responder`) kini sudah diperbaiki dan terpasang sebagai `admin-password`.
- **Dompet Bank Utama sebagai Acuan Cashflow Runway (`web/finance-analysis-core.js`, `web/finance-analysis-portfolio.js`, `web/ui-wallets.js`, `web/ui-feat-recurring.js`, `web/finance-analysis-ai.js`, `web/supabase-core.js`, `tests/finance-analysis.test.js`)**: Pengguna kini bisa menandai satu dompet bank sebagai **Dompet Utama** (pengaturan `primaryBankWalletId` per pengguna, tanpa migrasi database). Strip Cashflow Runway lalu hanya memakai saldo dompet itu — dompet bank dan e-wallet lain otomatis dianggap tabungan dan tidak ikut menghitung — lengkap dengan label `Acuan: <nama dompet>` dan nama dompet acuan di ringkasan AI. Bila pengaturan kosong, dompetnya dihapus, atau bukan bank, perhitungan kembali ke total semua dompet seperti sebelumnya; angka Dana Darurat tetap memakai seluruh kas cair.

### 26 November 2026: Update v3.20.4 (Perbaikan Update Timpa In-Place APK Android & Polish Popup Mobile)
- **Signing Persisten APK & Verifikasi `apksigner` (`.github/workflows/android-build.yml`, `scripts/patch-android-project.mjs`, `.gitignore`)**: Memperbaiki masalah APK baru tidak bisa menimpa versi lama karena `ubuntu-24.04` (`XDG_CONFIG_HOME=/home/runner/.config`) membuat keystore acak berbeda di tiap run CI. `patch-android-project.mjs` kini menambatkan `signingConfigs.debug` secara eksplisit ke `android/debug-keystore.properties`; CI mengekspor `ANDROID_USER_HOME=$HOME/.android`, mendukung secret opsional `ANDROID_DEBUG_KEYSTORE_BASE64`, menyegarkan cache `android-debug-keystore-v1` tiap 5 hari lewat job keepalive, serta memverifikasi SHA-256 sertifikat APK dengan `apksigner verify --print-certs` sebelum publikasi ke GitHub Releases (`versionCode 32004`; APK lama `<= v3.20.3` perlu 1x uninstall sebelum memasang `v3.20.4`, lalu rilis berikutnya dapat langsung ditimpa).
- **Polish Popup & Floating Sheet Mobile (`src/styles.html`, `web/ui-pro-palette.js`, `web/ui-pro-reports.js`, `web/ui-calendar.js`, `web/ui-pro-insights.js`)**: Menyesuaikan bottom sheet mobile agar mengambang dengan 4 sudut membulat `28px` (bebas terpotong bezel melengkung & gesture/nav bar bawah pada perangkat iQOO 15R via `--safe-area-inset-bottom` & `overflow: hidden`), memosisikan `.swal2-close` absolut agar judul tidak terdorong turun, menambahkan bar aksi `.swal2-actions` sticky bersudut membulat pada sheet tinggi, merapikan spasi bawah `#mkCmdList` & penautan `#mkCmdCloseBtn` Command Palette, memberi spasi scrollbar & grid responsif pada Rekap Tahunan, meringkas nominal kalender tanpa `,00` (`tabular-nums`), serta memperkuat urutan inisialisasi AI & cincin fokus input.

### 25 November 2026: Update v3.20.3 (Perbaikan Kontras Dark Mode Popup, Layout Bottom Sheet & Polish Modal Form)
- **Kontras Tombol, Ikon Dark Mode & Bottom Sheet Mobile (`src/styles.html`)**: Menambatkan bottom sheet mobile ke tepi bawah viewport (`display: flex !important; justify-content: flex-end !important;` & `place-self: end stretch !important;`), memosisikan `.swal2-close` absolut di pojok kanan atas agar tidak mendorong judul turun, dan menempelkan bar `.swal2-actions` (`position: sticky; bottom: 0;`) pada bottom sheet tinggi. Memperbaiki kontras `.swal2-deny`, menghilangkan kotak putih masker ikon sukses mode gelap (`var(--mk-surface-elevated)`), menyembunyikan garis atas spinner `Swal.showLoading()`, merapikan grid drag handle & tata letak 1/2/3 tombol mobile, membatasi tinggi modal desktop `88dvh`, gating `:hover` desktop, serta menambah `color-scheme: dark`.
- **Polish Modal Pro, Kalender, Onboarding & Bahasa Indonesia (`web/ui-pro-insights.js`, `web/ui-pro-palette.js`, `web/ui-pro-reports.js`, `web/ui-calendar.js`, `web/ui-pro-quick.js`, `web/ui-budget.js`, `web/ui-debts.js`, `web/ui-form.js`, `web/ui-assets.js`, `web/ui-wallets.js`, `web/ui-admin.js`, `web/ui-feat-onboarding.js`)**: Menautkan `#mkCmdCloseBtn` setelah append, menambah padding bawah mobile `#mkCmdList` & `min-w-0 truncate` di Command Palette; menjadikan filter & kartu banding Rekap Tahunan responsif lengkap dengan spasi scrollbar (`pr-2`) di `Rekap 12 Siklus`; merapikan nominal kalender tanpa `,00` dengan `tabular-nums`; menambahkan label eksplisit, tab tersegmentasi, cincin fokus & badge total 100% di Kalkulator/Rebalance; serta menyeragamkan toast PWA, salin budget, onboarding, dan tombol aksi berbahasa Indonesia.

### 25 November 2026: Update v3.20.2 (Upgrade Gemini 4 Hydrogen, Interactions API, Enriched Financial AI & Redesign Popup)
- **Migrasi Gemini 4 Hydrogen & Interactions API (`web/ui-ai.js`, `web/supabase-auth.js`, `supabase/functions/telegram-bot/core.ts`, `supabase/functions/telegram-bot/ai.ts`, `supabase/README.md`)**: Mengganti model usang `gemini-2.5-flash` / `gemini-2.0-flash` menjadi default `gemini-4-hydrogen` (dengan auto-migrasi model tersimpan lama + fallback `gemini-3.5-flash-lite` & `gemini-4-argon`) melalui `POST /v1/interactions`, mode privat `store: false`, `thinking_level` resmi tanpa parameter usang (`temperature` / `thinkingBudget: 0` / `maxOutputTokens < 32768`), serta dialog konfigurasi AI lengkap (pemilih preset model Gemini 4 / Flash-Lite 3.5 + opsi kustom + kedalaman thinking).
- **Konteks Finansial Kaya, Fix Multi-Turn Chat & Markdown Aman (`web/finance-analysis-ai.js`, `web/ui-pro-insights.js`, `web/ui-feat-ai.js`, `src/ai.html`, `src/i18n.html`)**: Menambahkan `buildEnrichedAiSnapshot()` (rasio dana darurat, rasio utang, *cashflow runway*, *safe daily budget*, anomali belanja, alokasi aset, tren 3 siklus, target, dan utang aktif), `system_instruction` khusus analisis/chat/OCR, JSON Schema terstruktur (`CASHFLOW_ANALYSIS_SCHEMA` & `RECEIPT_OCR_SCHEMA`), perbaikan bug terpotongnya pertanyaan chat di atas 500 karakter lewat stateless `steps` (`buildAiChatSteps()`), renderer Markdown aman XSS untuk chat & ringkasan AI + tombol **Salin**, serta pembersihan `mk_gemini_thinking` saat logout.
- **Redesign Popup, Modal & Bottom Sheet (`src/styles.html`, `web/ui-asset-ops.js`, `web/ui-wallets.js`, `web/ui-feat-modals.js`, `web/ui-dashboard.js`, `web/ui-recurring.js`, `web/ui-pro-reports.js`, `web/ui-pro-palette.js`)**: Memperbaiki bug spesifisitas tombol `.swal2-confirm` agar menggunakan warna brand aplikasi tanpa menimpa aksen kontekstual, menambahkan backdrop blur, dark mode komprehensif, pil close & validasi, chevron `<select>` kustom, animasi masuk/keluar desktop ringan (`mkModalIn`/`mkModalOut`) serta sheet mobile (<= 639px), label aksesibel + grid responsif 2 kolom pada modal aset/dompet/target/jadwal rutin/rekap, dan footer shortcut bar pada Command Palette.

### 25 November 2026: Hotfix v3.20.1 (Native Android BiometricPrompt & Refresh Harga Aset Multi-Sumber)
- **Native Android BiometricPrompt & Perbaikan Sidik Jari (`scripts/patch-android-project.mjs`, `web/ui-feat-native-ux.js`, `web/ui-feat-account.js`)**: Menambahkan plugin Capacitor native `NativeBiometricPlugin.java` (`androidx.biometric:biometric:1.1.0`) dengan pendaftaran di `MainActivity.java` sebelum `super.onCreate()`, izin `USE_BIOMETRIC`/`USE_FINGERPRINT` di `AndroidManifest.xml`, registrasi `Capacitor.registerPlugin('NativeBiometric')`, pembersihan status biometrik saat PIN dihapus, tombol ulang **Buka dengan Sidik Jari** di layar kunci PIN, serta pemisahan jalur error WebView Android vs WebAuthn.
- **Refresh Harga Aset Multi-Sumber & Fallback Klien (`web/supabase-portfolio.js`, `web/ui-assets.js`, `supabase/functions/telegram-bot/jobs.ts`, `src/Index.html`, `web/sw.js`)**: Menambahkan fallback klien langsung (`fawazahmed0/currency-api` + CoinGecko) dan perluasan 50+ simbol crypto, Binance USDT ticker, serta origin Capacitor (`https://localhost`) di Edge Function `telegram-bot`, memperbaiki kalkulasi nilai awal crypto manual, mengizinkan endpoint pasar di CSP & bypass cache SW, serta menampilkan pesan informatif saat offline atau belum ada aset harga otomatis.

### 25 November 2026: Wave v3.20 (Native Android Stack, Cashflow Runway, Kalkulator Nominal, Offline Queue Penuh & Admin Panel v2)
- **Fix Tema Android, Notifikasi Native, Kamera OCR, Haptics, Pull-to-Refresh, Biometrik & Keystore (`web/ui-shell.js`, `web/native-bridge.js`, `web/ui-feat-ai.js`, `web/ui-feat-native-ux.js`, `web/ui-pro-hooks.js`, `web/ui-feat-account.js`, `scripts/patch-android-project.mjs`, `scripts/setup-android-keystore.mjs`)**: Memperbaiki `setTheme()` agar tidak menghapus kelas `mk-native-app`, menambahkan pengingat Android 20:00 & tagihan jatuh tempo (`@capacitor/local-notifications`), kamera Scan Struk native (`@capacitor/camera`), getaran taktil (`@capacitor/haptics`), *Pull-to-Refresh* + buka kunci biometrik sidik jari/WebAuthn, serta skrip helper `npm run cap:keystore`.
- **Cashflow Runway, Auto-Catat Rutin, Kalkulator Nominal, Onboarding 3-Langkah & Offline Mutasi Penuh (`web/finance-analysis-portfolio.js`, `web/ui-feat-recurring.js`, `web/ui-state.js`, `src/form.html`, `src/dashboard.html`, `web/ui-feat-onboarding.js`, `web/ui-feat-offline.js`)**: Menghitung proyeksi saldo akhir siklus & batas aman harian (`computeCashflowRunway()`), opsi *Auto-Catat Tagihan Rutin*, wizard onboarding pengguna baru 3 langkah, ekspresi aritmatika aman (`+`, `-`, `*`, `/`) langsung di kolom nominal, serta antrean offline untuk edit transaksi, hapus transaksi, dan transfer dompet.
- **Admin Panel v2 & Backup JSON AES-GCM (`supabase/migrations/20261125120000_admin_audit_and_telegram_unlink.sql`, `supabase/functions/admin-user-ops/index.ts`, `web/supabase-admin.js`, `web/ui-admin.js`, `src/admin.html`, `web/ui-feat-backup.js`)**: Menambahkan hapus akun user, putus tautan Telegram, dan log aktivitas admin, serta enkripsi/dekripsi opsional backup JSON berstandar **PBKDF2-SHA256 + AES-GCM 256-bit** dilengkapi suite uji `tests/wave-v320-upgrades.test.js`.

### 25 November 2026: Wave v3.19 (Standar Tampilan Android Material Design 3, Bottom Sheet Dialog & Proporsi Mobile 360dp)
- **Material 3 Tonal Surfaces & Native Bottom-Sheet Modals (`src/styles.html`, `src/Index.html`)**: Menambahkan sistem permukaan tonal Material Design 3 (`#f2f5f9` siang / `#080d17` malam OLED), padding *safe-area* atas/bawah penuh, navigation drawer beradius `28px` dengan item kapsul `48dp`, bottom nav indikator pill `56×32dp`, top app bar `56dp`, serta mengubah seluruh modal konfirmasi & input SweetAlert2 menjadi **Android Bottom Sheet** otomatis di layar `< 640px` lengkap dengan *drag handle* dan `prefers-reduced-motion`.
- **Proporsi Dashboard 360dp, Kalender & Form Thumb-Zone (`src/dashboard.html`, `src/form.html`, `web/ui-calendar.js`, `web/ui-wallets.js`, `web/ui-dashboard.js`, `web/ui-budget.js`)**: Menata ulang KPI Strip Hero Net Worth menjadi 2 tingkat agar nominal tidak terpotong di layar 360dp, menambah badge lingkaran hari ini di Kalender + segmented pill 3 bagian, menyusun baris transaksi Dashboard agar judul tetap lega, serta melengkapi Form Transaksi dengan dropdown chevron native, rail chip nominal dapat digulir, dan bar tombol simpan melayang (`sticky bottom-0`).
- **Konsistensi Seluruh Halaman & Auth Sheet (`src/{histori,budgeting,aset,laporan,ai,utang,admin,updates}.html`, `web/supabase-auth*.js`, `tests/android-m3-ui.test.js`)**: Menyeragamkan header kompak, grid tombol 2 kolom simetris, metrik Admin 2×2, menu dropdown Laporan anti-terpotong di HP, kartu login beradius `28px` berkontrol `48px`, pembaruan versi Android ke `3.19.1`, dan suite uji `tests/android-m3-ui.test.js`.
- **Popup Update Otomatis & GitHub Releases (`build.mjs`, `web/ui-feat-updates.js`, `src/updates.html`, `.github/workflows/android-build.yml`)**: Menambahkan pembuatan manifes `dist/version.json` otomatis, pembanding versi semver + popup Material 3 Bottom Sheet (*soft update* dan *force update* lewat `minSupportedVersion`), tombol **Cek Pembaruan**, pengecualian cache SW untuk `/version.json`, CSP `https://liandimiko.github.io`, serta publikasi `.apk` otomatis ke **GitHub Releases** lewat workflow tag `v*` atau input `publish_release`.
- **Hotfix v3.19.1 — Fix Freeze Penutupan Bottom Sheet Dialog (`src/styles.html`, `web/native-bridge.js`)**: Membatasi animasi `mkSheetUp` pada status `.swal2-popup.swal2-show` dan memetakan animasi tutup `.swal2-popup.swal2-hide` ke `mkSheetDown` (serta `animation: none !important` di `prefers-reduced-motion: reduce`) agar event `animationend` SweetAlert2 selalu terpanggil saat tombol **Tutup** / hardware **Back** ditekan pada Android (`< 640px`), disertai pemulihan kontainer `.swal2-hide` macet di `handleAndroidBackButton()`.

### 25 November 2026: Wave v3.18 (Cloud Build Android .apk/.aab, Kit Rilis Play Store, + Buat Budget & Bot /cari)
- **Cloud Build Android CI, Fix Lockfile, 1-Command `.apk` & Cold-Start OAuth (`.github/workflows/android-build.yml`, `scripts/build-android.mjs`, `scripts/patch-android-project.mjs`, `web/native-bridge.js`, `package.json`, `.gitignore`)**: Menambahkan workflow GitHub Actions Android (JDK 21 + Android SDK 36 + Gradle cache) bebas ketergantungan `package-lock.json` (`cache: npm` dihapus agar tidak gagal saat setup) dengan output berversi `MyKeuGuech-v3.18.0-debug.apk`, `-release.apk`, & `-release.aab` serta ringkasan unduh `GITHUB_STEP_SUMMARY`; menambahkan skrip build lokal 1-perintah `npm run cap:apk` / `cap:apk:release` / `cap:aab`, pemulihan cold-start Google OAuth via `App.getLaunchUrl()`, serta memperbaiki Groovy `withInputStream` & `rootProject.file()` di `patch-android-project.mjs`.
- **Generator Aset & Kit Kepatuhan Play Store (`scripts/generate-playstore-assets.mjs`, `docs/PLAYSTORE_LISTING_KIT.md`, `docs/ANDROID_PLAYSTORE_GUIDE.md`, `package.json`)**: Menambahkan perintah `npm run playstore:assets` untuk menghasilkan `playstore-assets/icon-512.png` (512×512) dan `playstore-assets/feature-graphic-1024x500.png` (1024×500), kit teks Store Listing ID/EN + jawaban Data Safety/Financial Features/App Access, serta alur terpadu dari migrasi SQL ke rilis Play Console.
- **1-Klik + Buat Budget & Upgrade Bot Telegram (`web/ui-budget.js`, `supabase/functions/telegram-bot/{planning,commands,index}.ts`)**: Menambahkan chip **`+ Budget <Kategori>`** berprediksi nominal di panel *Pengeluaran di Luar Budget*, mempercantik `/budget` Telegram dengan progres bar `▓░` + ringkasan transaksi luar budget, serta menambahkan perintah **`/cari`** (`handleCari`) untuk mencari riwayat transaksi langsung dari Telegram.

### 25 November 2026: Wave v3.17 (Normalisasi Kategori Lintas Fitur, Auto-Kategori Kata Utuh & Audit Budgeting)
- **Normalisasi Kategori Budgeting & Panel Luar Budget (`web/finance-analysis-core.js`, `web/finance-analysis-portfolio.js`, `web/ui-budget.js`, `web/finance-pro.js`)**: Menyelaraskan pencocokan kategori secara *case-insensitive* dan tanpa spasi di `summarizePeriod()`, `aggregateWalletAndPeriodFlows()`, `recommendCategoryBudgets()`, `computeAnnualRecap()`, `compareTwoPeriods()`, dan `renderBudgeting()` agar varian seperti `laundry` / `Laundry ` otomatis terhitung ke kartu budget `Laundry`, plus kartu lipat **Pengeluaran di Luar Budget** untuk memeriksa dan mengedit transaksi yang keluar dari kategori budget.
- **Perbaikan Auto-Kategori Kata Utuh, Form Edit, CSV, Laporan & Restore (`web/finance-pro.js`, `web/ui-form.js`, `web/ui-recurring.js`, `web/ui-feat-ai.js`, `web/transaction-import.js`, `web/ui-reports.js`, `web/ui-state.js`, `web/supabase-records.js`, `web/supabase-planning.js`, `web/ui-pro-palette.js`)**: Menggunakan batas kata utuh serta memprioritaskan aturan kustom & kategori pengguna di `applyAutoCategoryRules()` (mencegah substring seperti `pakaian` → `kai` atau `botol` → `tol`), mencegah `editTransaction()` & modal jadwal rutin menimpa kategori yang terhapus/beda kapitalisasi, menyamakan filter dompet utama + kategori di Laporan, menormalkan `api_addCategory()` untuk Restore JSON, dan mengkanonisasi kolom kategori impor CSV.
- **Bot Telegram & Migrasi SQL (`supabase/functions/telegram-bot/*.ts`, `supabase/migrations/20261125000000_normalize_categories_and_search.sql`)**: Menambahkan `normalizeCatKey()` & `resolveUserCategory()` pada parsing Gemini AI, `/tambah`, `/batch`, `/budget`, `/recurring`, dan laporan mingguan bot, serta migrasi SQL idempoten untuk `search_user_transactions()`, `rename_category_with_transactions()`, dan pembersihan data kategori historis.

### 25 November 2026: Wave v3.16 (Bundel Vendor Offline 100%, Bridge Native Android & Setup Capacitor 8 API 36)
- **Bundel Vendor Lokal 100% Offline (`scripts/fetch-vendors.mjs`, `build.mjs`, `web/sw.js`, `.github/workflows/deploy.yml`, `.gitignore`)**: Mengunduh versi ter-pin Supabase JS, Chart.js, SweetAlert2, Flatpickr, jsPDF, ikon Phosphor `.woff2`, dan font Inter ke `web/vendor/` lalu disalin ke `dist/vendor/`, ditulis ulang dari tag CDN di `dist/index.html`, dan diprecache ke Service Worker.
- **Bridge Native Android & Kualitas EN (`web/native-bridge.js`, `src/Index.html`, `src/styles.html`, `web/ui-shell.js`, `web/supabase-auth.js`, `web/ui-export.js`, `web/ui-feat-backup.js`, `web/ui-reports.js`, `web/ui-feat-hooks.js`, `web/ui-feat-account.js`)**: Menangani tombol *Back* Android bertahap, ekspor file CSV/Excel/PDF/Backup JSON via Android Share Sheet (`saveOrShareFile()`), deep link Google OAuth `com.mykeuguech.app://auth-callback`, penyembunyian prompt install PWA + skip registrasi SW di native app, CSS `SystemBars` (`--safe-area-inset-*`), serta dukungan bahasa EN pada modal Pengaturan Akun, PIN Lock, Catat Cepat, dan Ekspor.
- **Capacitor 8 Android API 36 & Perbaikan Config (`capacitor.config.json`, `package.json`, `scripts/prepare-native-assets.mjs`, `scripts/patch-android-project.mjs`, `docs/ANDROID_PLAYSTORE_GUIDE.md`, `web/delete-account.html`)**: Menyiapkan konfigurasi & skrip build Android 16 (API 36), generator ikon adaptif & splash screen, panduan upload keystore + rilis Play Store, dan memperbaiki pembacaan `window.APP_CONFIG` pada `web/delete-account.html` & fallback CI workflow.

### 24 November 2026: Wave v3.15 (Google Sign-In OAuth, Kesiapan Legal Play Store, Hapus Akun Mandiri & True Offline Read Cache)
- **Upgrade Auth & Onboarding (`web/supabase-auth-ui.js`, `web/supabase-auth.js`, `supabase/migrations/20261124000000_oauth_onboarding_display_name.sql`)**: Menambahkan tombol **Lanjutkan dengan Google** (`signInWithOAuth`), memperbaiki alur lupa kata sandi (`redirectTo` + `PASSWORD_RECOVERY` modal ganti password), memperbarui trigger `handle_new_user()` agar mengambil `full_name` / `name` dari metadata Google OAuth, serta menyertakan cache profil lokal aman (`mk_cached_profile_v1`) saat membuka aplikasi offline.
- **Kepatuhan Google Play Store (`supabase/functions/delete-account/index.ts`, `web/delete-account.html`, `web/privacy.html`, `web/terms.html`, `web/supabase-admin.js`, `web/ui-feat-account.js`, `build.mjs`, `web/manifest.webmanifest`)**: Menambahkan Edge Function `delete-account` dengan validasi konfirmasi + guard admin aktif terakhir, alur hapus akun mandiri di Pengaturan Akun maupun halaman web publik `delete-account.html`, halaman hukum `privacy.html` & `terms.html` yang dibundel oleh `build.mjs`, serta `"id": "./index.html"` pada `manifest.webmanifest`.
- **True Offline Read Cache, PIN Hardening & Bugfix Audit (`web/ui-feat-offline.js`, `web/ui-feat-cache.js`, `web/ui-shell.js`, `web/ui-state.js`, `web/sw.js`, `web/supabase-records.js`, `web/ui-export.js`, `web/ui-reports.js`)**: Menambahkan IndexedDB snapshot store `offline_snapshot` v2 agar PWA menampilkan data tersimpan terakhir saat dibuka offline (`Mode Offline · Data Cache Lokal`), memperketat PIN lokal (cooldown brute-force 60 detik, verifikasi PIN lama saat hapus/ganti PIN, dan auto-lock setelah 2 menit idle), memisahkan cache HTML halaman legal di Service Worker, serta memperbaiki dedup `keterangan` case-insensitive di `supabase-records.js`, total PDF bebas kategori Utang/Piutang di `ui-export.js`, dan nama file `template-transaksi-mykeuguech.csv`.

### 23 November 2026: Wave v3.14 (Ketahanan PWA Offline, Impor CSV Multi-Bank, Restore JSON 8 Koleksi, Bot Timeout & CI Verify)
- **Bugfix Core Frontend, Chart & Aset (`web/ui-dashboard.js`, `web/ui-feat-hooks.js`, `web/ui-pro-hooks.js`, `web/ui-shell.js`, `web/supabase-auth.js`, `web/ui-assets.js`, `web/ui-feat-charts.js`, `web/ui-feat-ai.js`, `web/ui-asset-ops.js`, `web/ui-pro-quick.js`)**: Mengekspor `buildEmptyTxPlaceholder()` agar state kosong Histori berjalan mulus, memblokir shortcut keyboard huruf saat `#mkCommandPalette` aktif & membatasi `Escape`, membersihkan `mk_last_market_refresh_ts` saat logout, menambahkan dukungan `prefers-reduced-motion` pada `Chart.defaults`, `window.scrollTo`, serta seluruh chart, menempatkan legend donut chart di bawah pada layar HP (`< 640px`), menghapus dead code `runAiFinancialChat()` lama di `ui-feat-ai.js`, memformat nominal IDR di modal Top-Up/Withdraw Aset, serta memfilter kategori & menambah pemilih dompet pada modal Template Cepat.
- **PWA Offline Queue, CSV E-Statement, Debt Cap & Restore 8 Koleksi (`web/sw.js`, `web/ui-feat-offline.js`, `web/ui-feat-updates.js`, `web/transaction-import.js`, `web/finance-pro.js`, `web/ui-pro-insights.js`, `web/finance-analysis-backup.js`, `web/ui-feat-backup.js`)**: Mem-precache `icon-512.png` & `icon-maskable.png`, menormalkan cache HTML `/?action=...` ke `./index.html` dengan `event.waitUntil`, menggunakan ulang koneksi IndexedDB + penanganan item poison-pill maksimal 3 kali retry (**Coba Ulang** / **Buang Gagal** + pill `Gagal (N)`), meningkatkan parser CSV rekening bank (preambel hingga 15 baris, `IDR`, tanda kurung akuntansi, suffix `DB/CR` tanpa spasi, dedup case-insensitive), mendukung token `Rp` di Quick-Add, menandai simulasi utang `capped` 600 bulan beserta peringatan UX, serta memperluas Backup/Restore JSON ke **8 koleksi** (`categories`, `wallets`, `transactions`, `budgets`, `goals`, `recurring`, `assets`, `debtDueDates`) lengkap dengan pemetaan ulang `walletId`.
- **Telegram Bot Hardening & GitHub Actions CI (`supabase/functions/telegram-bot/*.ts`, `.github/workflows/deploy.yml`)**: Menyeragamkan branding `MyKeuGuech Bot` / `MyKeuGuech`, menambahkan `AbortSignal.timeout()` di `tg()`, Gemini AI, media Telegram, dan CoinGecko, memperluas `CRYPTO_MAP` (`POL`, `SUI`, `TON`, `LTC`, `BCH`, `NEAR`, `APT`, `RENDER`), membatasi rentang query transaksi di cron `dailyReminder` (366 hari) & `weeklyReport` (7 hari) via filter server `.gte('tanggal', ...)`, memisahkan CI ke job `verify` (PR + push) & `deploy` di Node 22, serta memperbarui `tests/*.test.js`.

### 22 November 2026: Wave v3.13 (MyKeuGuech Rebrand, Mobile-Native CSS, Motion Craft, Form Inline Validation & WCAG Polish)
- **Branding `MyKeuGuech` & Hierarki WCAG (`web/manifest.webmanifest`, `src/*.html`, `web/ui-*.js`)**: Menyeragamkan nama produk menjadi **MyKeuGuech** across UI chrome, manifest PWA, ekspor PDF (`web/ui-export.js`), Backup JSON (`web/ui-feat-backup.js`), notifikasi browser (`web/ui-pro-hooks.js`), dan bot setup (`web/ui-admin.js`), merapikan hierarki heading `<h1..h3>` di seluruh view, mengganti tombol info `<i class="ph-info">` & toggle nominal Hero menjadi kontrol interaktif aksesibel (`showNetWorthInfo()`, `#heroHideNominalBtn`), menambah `aria-pressed` pada filter & switch tema/bahasa, serta menaikkan kontras badge/teks mode terang dan kolom `tabular-nums`.
- **Mobile-Native, Form UX & Panel Admin Mobile (`src/styles.html`, `tailwind.config.js`, `src/Index.html`, `src/form.html`, `src/admin.html`, `web/ui-form.js`, `web/ui-admin.js`)**: Mengaktifkan `future.hoverOnlyWhenSupported` agar tidak terjadi sticky hover di layar sentuh, menambah `viewport-fit=cover`, `interactive-widget=resizes-content`, `100dvh`, `env(safe-area-inset-*)`, input font-size minimal `16px` pada `pointer: coarse`, `enterkeyhint`, auto-grow note `#tr_keterangan`, validasi inline `novalidate` + `aria-invalid` pada form transaksi & split-bill (`setFormFieldError`), IDR formatted nominal across modals (`bindNominalInputs`), konfirmasi singkat hapus 1 transaksi dengan nama kategori & nominal + informasi Undo 6 detik, tombol **Reset Filter** di Histori/Laporan, serta daftar kartu mobile `#adm-user-mobile-list` di Panel Admin.
- **Motion Craft & Prefers Reduced Motion (`src/styles.html`, `web/ui-form.js`, `web/ui-pro-palette.js`, `web/ui-shell.js`)**: Mengganti seluruh `transition-all` dengan transisi terarah memakai token easing (`--ease-out`, `--ease-drawer`), melengkapi `.mk-toast` Undo 6 detik dengan progress bar yang jeda saat hover/focus/tab tersembunyi, menjaga `#mkCommandPalette` tetap 0ms instan dengan focus trap `Tab` & pemulihan fokus (`previousFocusEl`), fokus balik drawer `#sidebar`, serta dukungan proporsional `prefers-reduced-motion` dan `prefers-reduced-transparency`.

### 21 November 2026: Wave v3.12 (Modularisasi 100% Frontend, Input Nominal IDR, Undo Delete, Burn Rate Forecast & Multi-Origin CORS)
- **Fix Sinkronisasi Bulk Laporan & Ketahanan Startup (`web/ui-pro-reports.js`, `web/ui-state.js`, `web/ui-shell.js`, `web/ui-feat-offline.js`)**: Memperbaiki bug aksi massal Laporan (`addedTransactions` & `deletedTransactionIds` agar seluruh baris ter-update seketika di state lokal), mengganti spinner startup dengan Skeleton Shimmer Dashboard + banner **Muat Ulang Data** saat gagal muat awal (mencegah `Rp 0` palsu), serta menambahkan pill status jaringan `#networkStatusPill` (`Offline` / `Sync (N)`).
- **Modularisasi Total `features-v35.html` → 5 Modul `web/ui-pro-*.js` (`build.mjs`, `web/ui-pro-*.js`)**: Memecah ~1.143 baris JS pro terakhir dari HTML ke `ui-pro-quick.js`, `ui-pro-palette.js`, `ui-pro-reports.js`, `ui-pro-insights.js`, dan `ui-pro-hooks.js` (kini **30 modul UI** penuh bebas `.innerHTML`), membersihkan cache AI saat pindah periode & duplikasi strip rebalance, serta menghapus seluruh `alert()` native di `supabase-core.js` / `supabase-auth.js`.
- **UX Transaksi & Analitik Fintech (`src/form.html`, `src/budgeting.html`, `web/ui-form.js`, `web/ui-budget.js`, `web/finance-analysis-backup.js`)**: Input nominal ribuan otomatis (`1.500.000`) + tombol chip cepat (`+25rb`–`+500rb` & `Reset`), toast **Batalkan (Undo)** 6 detik pasca hapus transaksi, **Burn Rate & Proyeksi Akhir Siklus** (`computeCycleForecast`), layar Auth dwibahasa ID/EN + indikator kekuatan kata sandi, aksesibilitas (`skip_main`, `aria-current`, `prefers-reduced-motion`), multi-origin `ALLOWED_ORIGIN` + `Vary: Origin` di Edge Functions, serta `scripts/check-syntax.mjs` + `npm run check` / `npm run dev`.

### 20 November 2026: Wave v3.11 (Forensic Hardening P0–P2, Full Frontend Modularization 25 Modul UI & Bot Upgrade)
- **Fix Produksi Static Tailwind & Keamanan (`web/ui-budget.js`, `web/ui-state.js`, `src/features-v35.html`, `build.mjs`)**: Menghilangkan kelas dinamis status warna di Budgeting ke lookup kelas statis penuh, memperkuat `escapeAttrJS()` untuk menetralkan HTML entity (`&#39;`) serta newline sebelum render atribut event handler, mengganti pemakaian `escapeAttrJS` pada atribut HTML biasa ke `escapeHtmlJS`, memusatkan rendering HTML ke `renderHtml()` (`DOMParser` + penghapusan `<script>`) dan `<option>` ke `renderSelectOptions()` DOM murni (skor `aislop` naik ke `93/100`, `0 warning`), memperkuat guardrail regex Play CDN + memangkas `'unsafe-eval'` dari CSP hasil build `dist/index.html`.
- **Modularisasi Frontend Total (`web/ui-*.js`, `web/ui-feat-*.js`, `package.json`)**: Memecah `src/script.html` & `src/features-v21.html` menjadi **25 modul fokus (`15 web/ui-*.js` + `10 web/ui-feat-*.js`)** di bawah 330 baris agar seluruh kode JavaScript klien tercakup lint statis `aislop`, menghapus duplikat dead code `openNotificationsModal`, serta menambahkan `package.json`.
- **Performa Startup, PWA Offline & i18n (`web/ui-shell.js`, `web/sw.js`, `src/styles.html`, `src/i18n.html`)**: Memindahkan auto-refresh harga pasar ke background non-blocking ber-cooldown 10 menit + sinkronisasi snapshot, mempersempit bypass Service Worker ke `generativelanguage.googleapis.com` agar Google Fonts ikut ter-cache offline (plus precache `icon-192.png` & respons offline `503`), memindahkan font Inter ke `<link>` + menyamakan `boxShadow.xs` pada fallback `styles.html`, serta memperbaiki `updateDashboardTitle()` agar bahasa EN tetap sinkron.
- **Upgrade Telegram Bot & Test Suite (`supabase/functions/telegram-bot/*.ts`, `tests/i18n-build.test.js`)**: Menambahkan loop fallback model + safe `.json()` parsing pada `/insight` dengan default `gemini-2.5-flash` di bot & web, menambahkan pencocokan dompet pintar `matchWalletFromText` (`ewallet` & nama dompet kustom), membuka `/recurring add` untuk tanggal `1..31`, memperbaiki laporan `/budget copy` (`rows.length`), merapikan note/wallet default cron recurring, serta memperluas guard regresi di `tests/`.

### 20 November 2026: Wave v3.10 (Production-Grade Modularization, Static Tailwind CI, Mobile Laporan Cards, Auth Redesign, Security & PWA Polish)
- **Modularisasi Total Codebase (`web/finance-analysis*.js`, `web/supabase-*.js`, `supabase/functions/telegram-bot/*.ts`)**: Memecah seluruh file besar (>1.100 baris) menjadi modul-modul fokus di bawah 320 baris beserta perbaikan bug latensi `this.finishAssetWalletMutation` di modul portofolio—menghilangkan seluruh peringatan `complexity/file-too-large`.
- **Performa CSS Statis CI & Pembaruan PWA (`tailwind.config.js`, `web/tailwind-input.css`, `.github/workflows/deploy.yml`, `web/sw.js`)**: Mengompilasi CSS Tailwind v3.4.17 secara statis saat build CI (menggantikan CDN runtime JIT ~350 KB dan menjamin tampilan offline penuh), serta melengkapi Service Worker `SKIP_WAITING` + `controllerchange`.
- **Keamanan & Privasi (`web/supabase-auth.js`, `src/Index.html`, `src/styles.html`)**: Menambahkan header meta `Content-Security-Policy` & `Referrer-Policy`, `crossorigin="anonymous"` di seluruh CDN ter-pin, serta memperluas pembersihan `logout()` ke semua **13 key pengguna** di `localStorage` (termasuk Quick Templates, Auto-Cat Rules, Rebalance Targets, dan Browser Notif).
- **Redesign Auth, Laporan Mobile Cards & Polish Interaksi (`web/supabase-auth.js`, `src/laporan.html`, `src/script.html`, `src/features-v35.html`, `src/i18n.html`)**: Memperbarui overlay Login/Register agar selaras dengan brand & tema pengguna, menghadirkan tampilan kartu responsif `#list-laporan-mobile` yang tersinkron dengan bulk checkbox, navigasi keyboard `ArrowUp/ArrowDown/Enter` pada Command Palette (`Ctrl+K`), merapikan sel & label Kalender Bento, membersihkan sisa `console.log`, serta menambah test paritas `tests/i18n-build.test.js`.

### 20 November 2026: Wave v3.9 (UI/UX Cohesion, Mobile Bottom Nav & Perbaikan 13 Ikon Phosphor)
- **Redesign Mobile Bottom Navbar & Aksi Cepat (`src/Index.html`, `src/styles.html`, `src/features-v35.html`, `src/features-v21.html`)**: Menata ulang `#mobileBottomNav` menjadi grid 5 kolom simetris (`grid-cols-5`) dengan indikator pill pada tab aktif, tombol tengah **`+ Catat`** berikon crisp (`ph-bold ph-plus`) + ring border, auto-hide saat membuka Form Transaksi, serta mempercantik popup 4 aksi cepat dan header atas mobile agar sejajar penuh pada layar `>= 360px`.
- **Perbaikan 13 Ikon Phosphor v2.1.1 & Guard Regresi (`src/*.html`, `tests/pro-web-ui.test.js`)**: Mengoreksi seluruh kelas invalid `ph ph-*-bold` menjadi `ph-bold ph-*` (`ph-plus`, `ph-lightning`, `ph-check`, `ph-lock-key`) yang sebelumnya tampil blank pada Quick-Add, Dompet, Aset, Budgeting, Target, Rutin, Form Transaksi, dan Utang/Piutang, lengkap dengan test regresi statis di `tests/pro-web-ui.test.js`.
- **Executive Bento Dashboard (`src/dashboard.html`, `src/script.html`, `src/styles.html`, `src/features-v35.html`)**: Memadatkan 7 blok Dashboard menjadi 3 zona terstruktur—Hero Net Worth menyatu dengan strip 3 KPI Arus Kas, spotlight Quick-Add + template chips 1 baris gulir horizontal (`.no-scrollbar`), serta Bento 2 kolom (`xl:grid-cols-12`) berisi Kalender di kiri dan kartu Dompet berbaris rapat + split compact Utang/Piutang di kanan.
- **Keseragaman Visual Lintas Halaman (`src/dashboard.html`, `src/aset.html`, `src/histori.html`, `src/budgeting.html`, `src/laporan.html`, `src/ai.html`, `src/form.html`, `src/utang.html`, `src/admin.html`, `src/updates.html`)**: Menyelaraskan header ber-tile ikon (`w-11 h-11 rounded-2xl`), tipografi (`font-extrabold`), radius kartu (`rounded-3xl`) & tombol/input (`rounded-xl`), dropdown Laporan agar tidak terpotong di HP (`left-0 sm:left-auto sm:right-0`), padding form mobile + `min-w-0` di `#tr_kategori`, serta pemeliharaan kompatibilitas unit test `tests/finance-pro.test.js` & `tests/transaction-import.test.js`.

### 20 November 2026: Wave v3.5–v3.8 (Mobile Bottom Nav, Quick-Add Kilat, #Tag & Auto-Kategori, Bulk Actions, Rekap Tahunan, Kalkulator Lokal, AI Chat Multi-Turn, Rebalancing & Refactor)
- **Mobile-First UX & Catat Kilat (v3.5)**: Menambahkan Bottom Navigation Bar 5-tab khusus layar kecil (`#mobileBottomNav`), input Quick-Add 1 baris ala Telegram (`parseQuickTxInput`) + template transaksi cepat (`buildFrequentTemplates` & pin manual), merapikan 8 tombol Laporan menjadi dropdown **Impor & Aturan** (`#lapImportMenu`) dan **Ekspor & Backup** (`#lapExportMenu`), toast update PWA otomatis, serta **Command Palette (`Ctrl+K`)**.
- **Fitur Pro Lintas Siklus (v3.6)**: Sistem `#Tag` + filter chip di Histori & Laporan (`#historiTagBar`, `#lapTagBar`), aturan **Auto-Kategori** kustom (`openAutoCatRulesModal`) yang terintegrasi ke Quick-Add dan impor CSV BCA/Mandiri (`TransactionImport.parseTransactionCsv`), checkbox aksi massal Laporan (`#lapBulkBar`), **Rekap Tahunan 12 Siklus & Perbandingan Periode**, serta modal **Kalkulator Finansial Lokal** (*Pelunasan Utang Snowball/Avalanche*, *Bunga Majemuk*, dan *Cicilan vs Tunai*).
- **AI Multi-Turn, Rebalancing Portofolio & Notifikasi Browser (v3.7)**: Mengupgrade **AI Financial Chat** ke percakapan berlanjut multi-turn + cache analisis siklus aktif (`mk_ai_analysis_cache_v1` & `mk_ai_chat_history_v1` ikut dibersihkan saat logout), menambahkan **Target Alokasi & Rebalance Portofolio** (`openRebalanceTargetsModal`), dan pengingat **Web Notification Opt-In**.
- **Performa, Arsitektur & Kualitas Kode (v3.8)**: Menambahkan `<link rel="preconnect">`, `defer` pada `jspdf`, jalur opsional CSS Tailwind terkompilasi lokal (`web/vendor/tailwind.min.css`), memecah fungsi panjang di `web/finance-analysis.js`, `web/supabase-api.js`, & `web/transaction-import.js`, memusatkan logika Pro di `web/finance-pro.js`, menambah suite `tests/finance-pro.test.js` & `tests/pro-web-ui.test.js`, serta menaikkan skor `aislop` menjadi **78/100** (**3 warning tersisa**, nol defect/empty/duplicate/long-function).

### 20 November 2026: Wave v3.4 (Security Hardening, Atomic Asset/Wallet RPCs, Telegram Bot, Print Statement, Calendar & PWA Cache Busting)
- **Hardening Keamanan & Privasi**: Menghapus rahasia cron dan URL produksi hardcoded di `supabase/schedule.sql` (wajib rotasi `CRON_SECRET`), membersihkan seluruh key sensitif (`mk_gemini_*`, PIN Lock, antrean offline, IndexedDB `mykeuangan_offline_db`) saat `logout()`, meng-upgrade PIN Lock ke PBKDF2-SHA256 tersalt, menangkal HTML XSS pada judul dialog SweetAlert2, menetralkan formula injection (`=`, `+`, `-`, `@`, tab) pada ekspor CSV & Excel, dan menjaga `exportPDF()` tetap menampilkan nominal asli saat mode *Hide Nominal* aktif.
- **RPC Atomik Aset Multi-Tipe, Profil & Dompet**: Migrasi `supabase/migrations/20261120000000_hardening_assets_profile_wallets.sql` menambahkan RPC `update_own_display_name(text)` untuk user non-admin, menyatukan update `unit_label`/`price_per_unit`/`buy_price` secara atomik pada `create_asset_with_expense`, `top_up_asset`, dan `liquidate_asset` untuk `Crypto`/`Emas`/`USD`/`Saham`, serta mengamankan `delete_wallet` agar saldo pembuka dan histori non-internal tetap terjaga.
- **Kalender, Analitik, Cetak & Anti-Duplikasi Transaksi**: Menyinkronkan `kalenderYear`/`kalenderMonth` dengan perpindahan siklus periode, memisahkan arus kas bersih (`flowIn`/`flowOut`) dan hitungan filter di Kalender, memperbaiki `getDueRecurringBills`, memperbarui `last_run` lewat `api_markRecurringRun`, memformat nominal Rupiah pada notifikasi, menjaga `#recurringDueBanner` saat ganti bahasa, memperbaiki `topExpenses` (`category`/`amount`), `null` runway (`'—'`), dan container `@media print` pada *1-Page Statement*, memperbarui grafik `#netWorthChart` (skala sumbu-Y, delay render tab, tema), serta menyinkronkan multi-transaksi offline/Split Bill dan guard double-submit `#btnSubmitTrans`.
- **Telegram Bot, PWA & Hygiene Kode**: Mengoreksi kategori `/utang` ke `UtangPerson` + upsert `entities`, menjadikan pairing OTP atomik (`DELETE ... RETURNING`), menyaring user aktif serta tanggal akhir bulan (`29..31`) di cron bot, mendeduplikasi logika AI Gemini dan utang piutang dengan fallback terstruktur, menambahkan Service Worker *Network-First* untuk HTML + cache versioning berbasis SHA-256 build ID di `web/sw.js` & `build.mjs`, serta menuntaskan 11 error `no-undef` (`sessionUser`/`sessionRole` → `window.*`) sehingga skor `aislop` naik dari `48/100` menjadi `67/100` (hanya menyisakan 1 error `security/hardcoded-secret` atas public client anon key pada file konfigurasi lokal gitignored `web/config.js`).
- **Halaman Riwayat Pembaruan Publik (`src/updates.html`)**: Memindahkan catatan rilis dari panel admin ke halaman `#view-updates` yang dapat diakses semua pengguna di sidebar lengkap dengan pencarian kata kunci, filter topik, accordion rilis lama, titik indikator belum dibaca (`mk_last_seen_release`), serta info rilis di Pusat Notifikasi.

### 18 November 2026: Wave v3.3 (Batch Catat Rutin, Net Worth Evolution, Bot Telegram Transfer/Utang, Ringkasan Cetak & Filter Kalender)
- **Batch Eksekusi Tagihan Rutin Jatuh Tempo**: Banner peringatan cerdas `#recurringDueBanner` di Dashboard mendeteksi seluruh tagihan rutin yang jatuh tempo pada siklus berjalan (`getDueRecurringBills`), dilengkapi tombol **`⚡ Catat Semua Sekaligus`** (`batchRecordRecurring`) dengan dialog konfirmasi sekali klik.
- **Grafik Riwayat Pertumbuhan Kekayaan Bersih (Net Worth Evolution)**: Visualisasi Chart.js 6 siklus ke belakang (`computeNetWorthSeries`, `#netWorthChart`) di Tabungan & Investasi berbasis saldo kas riil, aset, piutang, dan utang historis.
- **Ekstensi Bot Telegram (`/transfer`, `/utang`, `/piutang`)**: Perintah baru untuk transfer antar dompet (`/transfer [dari] [ke] [nominal]`), pencatatan pinjaman/pembayaran cicilan (`/utang pinjam|bayar [nama] [nominal]`), serta peminjaman/pelunasan pihak lain (`/piutang beri|terima [nama] [nominal]`) langsung dari chat Telegram.
- **Lembar Ringkasan Finansial Eksekutif Siap Cetak (1-Page Financial Statement)**: Tombol **Ringkasan Cetak** (`openFinancialStatementModal`) di header Laporan & Ekspor untuk menyusun dan mencetak preview posisi neraca, arus kas, metrik rasio, dan top pengeluaran secara elegan.
- **Filter Kalender Finansial & Proyeksi Target**: Filter pill cepat (*Semua / 🔴 Keluar / 🟢 Masuk*) pada Kalender Finansial Dashboard serta kalkulator proyeksi pencapaian target keuangan cerdas (*Milestone Projection*) pada kartu Target Keuangan.

### 18 November 2026: Wave v3.2 (Top-Up/Jual Emas &amp; USD, Alokasi Portofolio, Anomaly Detector, Restore JSON &amp; PWA Shortcuts)
- **Top-Up & Pencairan Parsial Emas (gram) & Valas USD**: Modal `topUpAsset` dan `withdrawAsset` (`src/script.html` + `web/supabase-api.js`) kini menghitung konversi unit dan menyinkronkan `quantity` & rata-rata tertimbang `buy_price` ke Supabase.
- **Pemilih Tanggal & Catat Cepat Rutin**: Tambah input tanggal pada modal **Transfer Antar Dompet** dan **Utang/Piutang** (`src/script.html`), serta tombol 1-klik **`⚡ Catat`** di setiap kartu jadwal `#recurringList`.
- **Alokasi Portofolio & Anomaly Detector**: Panel bar bertumpuk 5 kelas aset (`computeAssetAllocation` di `web/finance-analysis.js`, `#assetAllocationPanel` di `src/aset.html`) plus banner **Beban Biaya Rutin & Lonjakan Pengeluaran** (`detectSpendingAnomalies`) di `Budgeting`.
- **Restore JSON Anti-Duplikat & PWA Shortcuts**: Tambah tombol **Restore JSON** (`prepareBackupRestorePayload`) di `src/laporan.html`, **App Shortcuts** (`?action=pengeluaran|pemasukan|scan|budgeting`) di `web/manifest.webmanifest`, tombol **Install Aplikasi (PWA)** di sidebar `src/Index.html`, serta migrasi model default AI ke `gemini-3.8-flash` dengan auto-fallback.

### 18 November 2026: Wave v3.1 (Rincian Dompet, Rasio Finansial, Split Bill, Backup JSON &amp; PIN Lock)
- **Rincian Dompet & Filter Histori**: Klik kartu dompet di `src/dashboard.html` untuk modal ringkasan mutasi + transaksi terakhir (`openWalletDetailModal()`), tambah cari & filter dompet di `src/histori.html`, Mobile FAB (`#mobileFabBtn`), serta shortcut keyboard (`N`, `H`, `/`).
- **Rasio Kesehatan, Auto-Budget & Split Bill**: Panel 3 rasio otomatis (*Dana Darurat Runway*, *Savings Rate*, *Rasio Utang vs Aset*) di `src/aset.html`, Generator **Rekomendasi Budget Otomatis** 3 siklus di `src/budgeting.html`, dan **Split Bill / Patungan** otomatis ke `Piutang` di `src/form.html`.
- **Laporan Dompet & Backup JSON**: Tambah kolom `Dompet` di tabel `#table-laporan` dan `exportPDF()`, plus unduh **Backup JSON** penuh di `src/laporan.html`.
- **Profil & PIN Lock Semua User**: Semua pengguna (bukan admin saja) kini memiliki tombol pengaturan di sidebar untuk ubah nama tampilan (`api_updateOwnProfile`), ganti password, dan kunci layar PIN 4–6 digit SHA-256 lokal (`openAccountSettingsModal()`).

### 18 November 2026: Roadmap v2.1–v3.0 (AI Multimodal, Grafik Budgeting, Notifikasi & Offline Sync)
- **Scan Struk AI & Tanya Jawab Keuangan**: Tombol **Scan Struk (AI)** di Form Transaksi (`src/form.html`), handler foto struk & *voice note* Gemini 2.5 Flash pada bot Telegram (`supabase/functions/telegram-bot/index.ts`), serta panel **Tanya & Simulasi Keuangan AI** on-demand (`src/ai.html`).
- **Grafik Budgeting & Kalkulator Target**: Donut Chart pengeluaran per kategori + Bar Chart arus kas 6 bulan vs budget dan saran setoran bulanan target di `src/budgeting.html`.
- **Pusat Notifikasi & Offline Queue**: Ikon lonceng `#notifBellBtn` di header `src/Index.html` dan antrean transaksi offline IndexedDB di `src/features-v21.html` dengan sinkronisasi otomatis saat kembali online.
- **Investasi Emas/USD, Bank Mutation CSV & Ekspor Excel**: Dukungan aset Emas (gram), Valas USD, Saham/Reksa Dana (`refreshPrices()`), parser e-statement bank BCA/Mandiri (`web/transaction-import.js`), ekspor `.xls` (`src/laporan.html`), jatuh tempo & riwayat utang (`debtDueDates`), serta header mobile satu baris.

### 18 November 2026: Comprehensive Upgrade, Tata Letak Modular & On-Demand Gemini AI
- **AI Cashflow Analyzer (On-Demand)**: Halaman khusus analisis arus kas (`src/ai.html`) memakai Google Gemini 2.5 Flash (`buildAiCashflowPayload`, `buildGeminiCashflowPrompt`, `parseGeminiCashflowResponse` di `web/finance-analysis.js`) dengan input API key di browser dan eksekusi hanya saat tombol ditekan.
- **Budgeting, Target Keuangan & Transaksi Rutin**: Halaman `Budgeting` (`src/budgeting.html`) kini menggabungkan anggaran kategori & tren 6 bulan bersama *Target Keuangan* (alokasi tabungan dari dompet via `contribute_to_goal`) dan *Tagihan & Transaksi Rutin* bulanan (tambah, edit, jeda/aktifkan, hapus).
- **Tabungan & Investasi (Savings & Investment)**: Halaman khusus `Tabungan & Investasi` (`src/aset.html`) mengelola portofolio aset (beli maupun cairkan/jual ke dompet via `liquidate_asset`), grafik pertumbuhan 30 hari, serta *Riwayat Transfer Terakhir* dompet.
- **Laporan, Histori & Kalender Interaktif**: Halaman khusus `Histori Transaksi` (`src/histori.html`), filter dompet pada laporan, ekspor CSV terfilter, dan klik tanggal pada kalender untuk melihat/menambah transaksi di tanggal tersebut.
- **Tata Letak Dashboard & Sistem Tema Menyeluruh**: Dashboard (`src/dashboard.html`) difokuskan pada urutan *Arus Kas & Saldo* → *Dompet* → *Utang & Piutang* → *Kalender*. Sistem tema warna (`Indigo`, `Pink`, `Violet`, `Blue`, `Emerald`, `Pixel (Game Boy)`) di `src/styles.html` & `src/script.html` kini mengubah banner Hero, navigasi aktif, tombol utama, fokus ring, dan grafik portofolio secara menyeluruh di mode terang maupun gelap, disertai pembaruan logo dan detail UI.
- **Admin Panel & UX Mobile**: Statistik global platform, pencarian & filter daftar pengguna, proteksi DB self-lockout admin, dark mode pada form login & seluruh modal, tombol salin perintah `/link` Telegram, tombol aksi selalu tampil di layar sentuh, serta target klik ≥40–44px dengan `aria-label`.
- **Security & Performance Hardening**: Service Worker (`web/sw.js`) tidak lagi mencache endpoint `supabase.co` atau `googleapis.com`, Cache Storage dibersihkan saat logout, verifikasi secret constant-time SHA-256 pada `telegram-bot`, pin versi library CDN di `src/styles.html`, seragamkan password minimal 8 karakter, dan mutasi API hanya mengambil tabel yang berubah.
- Migrasi `supabase/migrations/20261118000000_comprehensive_upgrade.sql`.

### 17 November 2026: Dompet dan pembelian aset
- Tambah dompet dengan jenis bank, e-wallet, atau tunai beserta saldo awal, lalu transfer saldo antar dompet.
- Pembelian aset dapat memakai dompet sumber. Aset dan transaksi pengeluaran kategori Investasi tersimpan bersama dalam satu operasi.
- Tombol tambah kategori diberi warna hijau dan tanda plus. Header mobile ditata ulang agar kontrol utama tidak bertumpuk.
- Migrasi `20261117000000_wallets_asset_purchases.sql` menambahkan jenis dompet e-wallet dan pencatatan pembelian aset.

### 17 November 2026: Laporan dan fitur keuangan
- Laporan kini memiliki filter tanggal, tipe, kategori, pencarian, dan paginasi. Ekspor PDF memakai hasil filter.
- Impor CSV menyediakan pratinjau, validasi baris, deteksi duplikasi, dan batas 500 transaksi per file.
- Target keuangan menyimpan nominal terkumpul, nominal tujuan, dan tenggat opsional.
- Insight budgeting membandingkan pengeluaran dengan periode sebelumnya, serta menampilkan kategori terbesar dan yang melewati anggaran.
- Panel admin menampilkan catatan rilis yang sama dengan pembaruan di README.
- Migrasi `20261116000000_financial_goals_and_transaction_search.sql` menyiapkan tabel target keuangan dan pencarian transaksi berhalaman.

### 🔒 Security Hardening
- **Fix XSS**: Semua template literal yang render data user kini menggunakan `escapeHtmlJS()` / `escapeAttrJS()` — mencakup kartu utang, daftar transaksi, laporan, dropdown kategori & budget
- **Fix `.gitignore`**: Tambah `.env`, `.env.*`, `*.local` agar file environment tidak ter-commit
- **Fix AI Model**: Ganti model tidak-valid `gemini-3.5-flash-lite` ke `gemini-2.5-flash`
- **Fix null dereference**: Cron job refresh harga aset tidak lagi crash saat tidak ada user JWT (batch refresh semua user yang punya aset)

### 📲 Progressive Web App (PWA)
- **`web/manifest.webmanifest`**: Web App Manifest lengkap (name, short_name, icons, display: standalone, theme_color, background_color)
- **`web/sw.js`**: Service Worker dengan strategi:
  - *Stale-While-Revalidate* untuk aset statis (JS, CSS, HTML)
  - *Network-First* untuk request ke Supabase API
  - Offline fallback ke cache
- **`web/icons/`**: Set ikon PNG (192px, 512px, maskable) + SVG fallback
- **`scripts/generate_icons.mjs`**: Script Node.js untuk regenerate ikon dari scratch
- **`build.mjs`**: Sinkronisasi otomatis PWA assets ke `dist/` saat build

### 👥 Multi-User & Authentication
- **Register / Login / Lupa Password**: UI multi-mode di modal login (tab: Masuk | Daftar | Lupa Password)
- **Supabase Auth integration**: `signUp()`, `signInWithPassword()`, `resetPasswordForEmail()`
- **Auto-onboarding**: Trigger `handle_new_user()` otomatis seed:
  - Wallet default (Kas & BCA)
  - Kategori transaksi default (8 pengeluaran + 3 pemasukan)
  - Settings awal (mata uang IDR, bahasa ID)
- **Profile & Role**: Tabel `profiles` menyimpan username, role (`user`/`admin`), status `suspended`
- **Suspend check**: User suspended ditolak oleh RLS, fungsi admin, dan Telegram Bot, termasuk untuk sesi yang masih aktif
- **First-user admin**: User pertama otomatis jadi admin via trigger

### 🔧 Admin Panel
- **`src/admin.html`**: UI Admin Panel lengkap
- **Metrics cards**: Total user, user aktif, user tersuspend
- **User table**: Kolom email, username, role, status, tanggal daftar, aksi
- **Actions**: Suspend/Aktifkan akun, toggle role user ↔ admin
- **Password**: Admin dapat mengganti password sendiri atau mengatur ulang password akun lain melalui Edge Function yang memverifikasi sesi dan role admin
- **Visibility**: Nav "Admin" hanya muncul jika role = `admin`

### 🤖 Telegram Pairing OTP
- **Self-service pairing**: User bisa hubungkan akun sendiri tanpa bantuan admin
- **Flow OTP**: Web generate OTP 8 digit → user kirim `/link OTP` di bot → bot verifikasi & bind dengan pembatasan percobaan
- **Expire 10 menit**: OTP kadaluarsa otomatis (kolom `expires_at` di `telegram_pairings`)
- **Command `/start PAIR_OTP`**: Support deep link untuk user baru yang belum pernah pakai bot
- **`supabase/migrations/20261114000001_telegram_pairings.sql`**: Tabel `telegram_pairings` dengan RLS
- **`supabase/migrations/20261115040200_application_hardening.sql`**: Pembatasan akun aktif, percobaan pairing, dan operasi transaksi atomik
- **`web/finance-analysis.js`**: Perhitungan tren budget dan siklus gajian yang diuji otomatis

### 🗄️ Database Migrations
- **`20261114000000_multiuser_onboarding.sql`**: Profiles, RBAC, trigger, RLS lengkap untuk semua tabel
- **`20261114000001_telegram_pairings.sql`**: Tabel OTP pairing Telegram

---

## 🗺 Roadmap

Fase v1–v3.20 (Multi-User SaaS, Offline-First PWA, Native Android Capacitor 8, Admin Panel v2, & Enkripsi Backup AES-GCM) telah selesai. Fokus rilis berikutnya:

- [x] Web PWA Offline-First + IndexedDB Snapshot & Antrean Sinkronisasi Mutasi Penuh
- [x] Multi-aset (Crypto, Emas, USD, Saham), Bank e-Statement CSV Import & Ekspor PDF/Excel/AES-GCM JSON
- [x] Android App Capacitor 8 (API 36), Native Plugins (Camera/Haptics/LocalNotifications) & Cloud Build APK/AAB (`android-build.yml`)
- [x] Ekspansi Panel Admin (hapus akun user, putus tautan Telegram & audit log)
- [ ] Google Play Console Closed Testing (12 tester × 14 hari) & rilis Production — lihat [docs/PLAYSTORE_LISTING_KIT.md](./docs/PLAYSTORE_LISTING_KIT.md)

---

## 🛠 Tech Stack

| Layer | Teknologi |
|---|---|
| Frontend | Vanilla HTML5 & Modular JavaScript ES6+ (`web/*.js`, `src/*.html`, zero runtime framework) |
| Styling & UI | Static Tailwind CSS v3.4.17, Chart.js 4.4, SweetAlert2 11, Flatpickr 4.6, jsPDF + AutoTable, Phosphor Icons 2.1, Inter Variable Font (self-hosted di `dist/vendor/`) |
| Offline & PWA | Custom Service Worker (`web/sw.js` Network-First HTML + SHA-256 build cache) + IndexedDB (`mykeuangan_offline_db`) |
| Mobile Native | Capacitor 9 (`@capacitor/app`, `browser`, `filesystem`, `share`, `splash-screen`) — Android 16 (API 36 / `minSdk 26`) |
| Backend & DB | Supabase (PostgreSQL + Row Level Security + PL/pgSQL RPC + Auth Email/Google OAuth 2.0) |
| Serverless | Deno TypeScript Edge Functions (`telegram-bot`, `admin-password`, `delete-account`) |
| Build & Test | Custom Node.js 22 bundler (`build.mjs`), syntax check (`check-syntax.mjs`), Built-in `node --test` |
| AI & Bot | Google Gemini 4 Hydrogen (Interactions API: Receipt OCR, Voice Note, Cashflow Analysis & Chat) + Telegram Bot API |
| Hosting & CI/CD | GitHub Pages + GitHub Actions (`deploy.yml` & `android-build.yml`) + Supabase Cloud |

---

## 👤 Author

**LiandiMiko** — [github.com/LiandiMiko](https://github.com/LiandiMiko)

> Dibuat dengan ❤️ untuk manajemen keuangan pribadi yang lebih baik.
