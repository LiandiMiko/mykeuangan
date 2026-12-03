# Audit 076: Layar Awal Interaktif, Mode Demo Fitur Inti & Filter Rentang Grafik (`v3.20.51`)

- **Tanggal:** 3 Desember 2026 (WIB)
- **Branch:** `feat/konoha-v32051-welcome-demo-charts` di `C:/Users/Acer/Documents/GitHub/mykeuangan`
- **Basis Git:** `main` (`7ebcfd5`, `v3.20.50`)
- **Status:** Terverifikasi penuh (`982/982`) dan siap digabung/push ke `origin/main`

## Perubahan Utama (`v3.20.51`)
1. **Layar Awal Interaktif (`web/supabase-auth-ui.js`, `web/supabase-auth.js`, `src/styles.html`)**:
   - Memperbarui panduan 4 langkah (`AUTH_TOUR`) agar tetap menjaga seluruh kontrak ID (`#mkTourTitle`, `#mkTourNext`, `#mkTourBack`, `#mkLoginLink`, `#mkGoogleBtn`, `#mkTourEmail`) sambil menambah segmented progress pills (`[data-tour-step]`), pengalih bahasa `ID | EN` (`#mkAuthLangToggle`), gestur geser layar sentuh & tombol panah keyboard, serta pratinjau interaktif di setiap slide:
     - Langkah 1: Kartu Dompet Interaktif (`BCA`, `GoPay`, `Tunai`) + tombol sembunyi/tampilkan saldo.
     - Langkah 2: Simulasi Catat Kilat 1-Tap (`Kopi -25rb`, `Makan -45rb`, `+Bonus 500rb`) dengan saldo live.
     - Langkah 3: Simulasi Budget per kategori (`Makanan`, `Transport`) + tombol `+Rp150rb` dengan progress bar live.
     - Langkah 4: Sorotan keamanan + CTA **Daftar Google**, **Daftar Email**, dan **Coba Demo Langsung (Fitur Inti)** (`#mkDemoBtn`).
2. **Mode Demo Fitur Inti (`web/supabase-api.js`, `web/ui-feat-offline.js`, `web/ui-shell.js`, `web/supabase-auth.js`)**:
   - Membangun sandbox in-memory `window.__mkDemo` (`startDemoMode()`, `resetDemoMode()`, `exitDemoMode()`) dengan data contoh 12 bulan untuk fitur inti: **Dashboard**, **Dompet & Transfer**, **Catat & Split Transaksi**, **Laporan & Histori**, serta **Budgeting** (termasuk contoh Rollover & Kartu Kredit).
   - Membypass antrean offline IndexedDB dan snapshot lokal saat `__mkDemoMode` aktif, menampilkan banner `#mkDemoBanner`, serta menampilkan dialog ramah saat mengakses fitur akun/cloud non-inti (*Aset Live*, *Utang*, *AI Gemini*, *Telegram Bot*, *Pengaturan Akun*, *Shared Workspace*).
3. **Deduplikasi Net Worth Aset & Filter Rentang Grafik `3B · 6B · 12B · All`**:
   - Menghapus kartu `#netWorthChart` duplikat dari [src/aset.html](../src/aset.html) (tetap menjaga `renderNetWorthChart()` dan helper di [web/ui-feat-charts.js](../web/ui-feat-charts.js)).
   - Memperluas batas siklus `monthlyTrend`, `monthlyCashflowSeries`, dan `computeNetWorthSeries` hingga `60` siklus, menambah `resolveChartCycleCount()` di [web/finance-analysis-core.js](../web/finance-analysis-core.js), memperpanjang ambil `portfolio_snapshots` hingga 5 tahun di [web/supabase-core.js](../web/supabase-core.js), serta memasang kontrol `3B / 6B / 12B / All` (`setChartRange` & `filterSnapshotsByRange`) pada grafik Tren Dashboard, Arus Kas Budget, dan Portofolio Aset.

## Hasil Verifikasi
- `npm run build:css`: **lulus** (`Done in 4513ms`)
- `npm run check:syntax`: **lulus** (`153` JS/MJS, `14` TypeScript, `3` skrip inline HTML)
- `node build.mjs`: **lulus** (`dist/version.json`: `v3.20.51`, `versionCode: 3020051`, `buildId: 04765c5a2ccb`, `dist/index.html` `627 KB`, `dist/sw.js` cache `mykeuangan-04765c5a2ccb`, `35` vendor + `59` app assets)
- `node --test --test-concurrency=1`: **982/982 lulus** (`0` gagal, `0` dilewati — termasuk [tests/konoha-v32051-welcome-demo.test.js](../tests/konoha-v32051-welcome-demo.test.js) dan [tests/pre-signup-tour.test.js](../tests/pre-signup-tour.test.js))
- `git diff --check`: exit `0`
