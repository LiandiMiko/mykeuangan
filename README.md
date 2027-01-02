# 💰 MyKeuGuech — Personal Finance App (Web PWA & Android)

> **v3.47.0** — Multi-User SaaS · Offline-First PWA · Android App (Capacitor 9 / API 36 · Material 3 · Biometric/Haptics/Camera/Notif) · Telegram Bot & Gemini 4 AI · Security Hardened

Aplikasi manajemen keuangan pribadi multi-user berbasis **Web PWA (GitHub Pages)** dan **Aplikasi Android (`.apk` / `.aab` via Capacitor 9)** dari satu codebase yang sama — dibangun dengan **Vanilla JS modular + Static Tailwind CSS + Supabase (PostgreSQL RLS & Deno Edge Functions) + Gemini 4 Hydrogen**.

🌐 **Live Web App (PWA):** [liandimiko.github.io/mykeuangan](https://liandimiko.github.io/mykeuangan/) · **Tentang / Landing:** [liandimiko.github.io/mykeuangan/landing.html](https://liandimiko.github.io/mykeuangan/landing.html) (halaman penjelasan publik; root tetap aplikasi)

[![Live PWA](https://img.shields.io/badge/Live%20PWA-GitHub%20Pages-4f46e5?logo=githubpages&logoColor=white)](https://liandimiko.github.io/mykeuangan/)
[![Version](https://img.shields.io/badge/Version-v3.47.0-10b981)](./src/updates.html)
[![Android](https://img.shields.io/badge/Android-Capacitor%209%20%7C%20API%2036-3DDC84?logo=android&logoColor=white)](./docs/SETUP.md#-aplikasi-android-apk--aab--capacitor-9)
[![Supabase](https://img.shields.io/badge/Backend-Supabase%20RLS-3ECF8E?logo=supabase&logoColor=white)](https://supabase.com)
[![PWA](https://img.shields.io/badge/PWA-Offline--First-blueviolet?logo=googlechrome)](./docs/SETUP.md#-pwa--install-sebagai-aplikasi)

> **Item keamanan terbuka (15 Des 2026):** JWT `service_role` legacy yang pernah ter-commit publik pada 13 Okt 2026 (commit `1dcb5ef`) **belum mati**. Aplikasi sudah pindah ke kunci format baru, tetapi kunci legacy baru benar-benar mati sesudah pemilik menonaktifkannya dan me-revoke legacy JWT secret di dashboard Supabase (langkah 8/8B), terbaca **Revoked**. Runbook: [`docs/ROTASI-KUNCI.md`](./docs/ROTASI-KUNCI.md). Allowlist commit lama di `.gitleaks.toml` bukan bukti kunci sudah mati.

---

## Fitur

- **Transaksi:** catat manual, scan struk AI, impor CSV/e-statement bank, ekspor CSV/Excel/PDF, transaksi rutin.
- **Dompet:** bank, kas, kartu kredit dan PayLater, transfer antardompet, rekonsiliasi saldo.
- **Budgeting:** anggaran per kategori, rollover, burn rate, evaluasi bulanan.
- **Target:** target tabungan dengan rekomendasi setoran bulanan.
- **Aset:** crypto, emas, valas USD, saham dan reksa dana dengan refresh harga.
- **Utang dan piutang:** jatuh tempo, pinjol, arisan, arsip yang bisa dipulihkan.
- **Telegram:** catat transaksi, cek saldo, foto struk dan voice note lewat bot; pairing OTP mandiri.
- **AI:** analisis arus kas dan tanya jawab keuangan on-demand dengan Gemini.
- **Offline dan Android:** PWA offline dengan antrean sinkronisasi; APK Capacitor 9 dengan biometrik, kamera dan widget.
- **Admin:** statistik platform, suspend akun, atur password, log audit.
- **Keamanan:** RLS Supabase, kunci PIN, sanitasi XSS, cadangan terenkripsi AES-GCM.

Rincian lengkap tiap fitur ada di [`docs/SETUP.md`](./docs/SETUP.md#-fitur-rincian).

---

## Quick Start (Lokal)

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

**Admin pertama:** pendaftar baru TIDAK PERNAH otomatis menjadi admin. Penunjukan admin pertama dilakukan manual sesuai prosedur di [`supabase/README.md`](./supabase/README.md).

---

## Dokumentasi

| Berkas | Isi |
|---|---|
| [`docs/SETUP.md`](./docs/SETUP.md) | Struktur proyek, setup Supabase, seluruh langkah migrasi SQL (Step 1 dst.), Auth, Edge Functions, GitHub Pages/Actions, Admin, Telegram, PWA, Android, keamanan |
| [`docs/CHANGELOG.md`](./docs/CHANGELOG.md) | Riwayat rilis lengkap |
| [`supabase/README.md`](./supabase/README.md) | Bootstrap admin, rotasi `CRON_SECRET`, jadwal cron |
| [`docs/AUTH-CONFIG.md`](./docs/AUTH-CONFIG.md) | Checklist konfigurasi Supabase Auth |
| [`docs/EDGE-FUNCTIONS.md`](./docs/EDGE-FUNCTIONS.md) | Daftar Edge Function dan `verify_jwt` |
| [`docs/MIGRATION-DRIFT.md`](./docs/MIGRATION-DRIFT.md) | Aturan stempel migrasi dan gerbang drift |
| [`docs/BACKUP-DB.md`](./docs/BACKUP-DB.md) | Backup DB terenkripsi dan latihan restore |
| [`docs/ROTASI-KUNCI.md`](./docs/ROTASI-KUNCI.md) | Runbook rotasi kunci |
| [`docs/ANDROID_PLAYSTORE_GUIDE.md`](./docs/ANDROID_PLAYSTORE_GUIDE.md) | Build Android dan rilis Play Store |
| [`docs/BUDAYA-AUDIT.md`](./docs/BUDAYA-AUDIT.md) | Alur tes, rilis, dan catatan audit |
| [`AGENTS.md`](./AGENTS.md) | Aturan kerja untuk agen dan kontributor |

---

## Tech Stack

| Layer | Teknologi |
|---|---|
| Frontend | Vanilla HTML5 & Modular JavaScript ES6+ (`web/*.js`, `src/*.html`, zero runtime framework) |
| Styling & UI | Static Tailwind CSS v3.4.17, Chart.js 4.4, SweetAlert2 11, Flatpickr 4.6, jsPDF + AutoTable, Phosphor Icons 2.1, Inter Variable Font (self-hosted di `dist/vendor/`) |
| Offline & PWA | Custom Service Worker (`web/sw.js` Network-First HTML + SHA-256 build cache) + IndexedDB (`mykeuangan_offline_db`) |
| Mobile Native | Capacitor 9 (`@capacitor/app`, `browser`, `filesystem`, `share`, `splash-screen`) — Android 16 (API 36 / `minSdk 26`) |
| Backend & DB | Supabase (PostgreSQL + Row Level Security + PL/pgSQL RPC + Auth Email/Google OAuth 2.0) |
| Serverless | Deno TypeScript Edge Functions (daftar lengkap di [`docs/EDGE-FUNCTIONS.md`](./docs/EDGE-FUNCTIONS.md)) |
| Build & Test | Custom Node.js 22 bundler (`build.mjs`), syntax check (`check-syntax.mjs`), Built-in `node --test` |
| AI & Bot | Google Gemini 4 Hydrogen (Interactions API: Receipt OCR, Voice Note, Cashflow Analysis & Chat) + Telegram Bot API |
| Hosting & CI/CD | GitHub Pages + GitHub Actions (`deploy.yml` & `android-build.yml`) + Supabase Cloud |

---

## 👤 Author

**LiandiMiko** — [github.com/LiandiMiko](https://github.com/LiandiMiko)

> Dibuat dengan ❤️ untuk manajemen keuangan pribadi yang lebih baik.
