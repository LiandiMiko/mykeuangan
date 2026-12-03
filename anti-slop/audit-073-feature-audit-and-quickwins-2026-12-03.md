# Audit 073: Perbaikan Audit Fitur & Quick Wins (`v3.20.48`)

- **Tanggal:** 3 Desember 2026 (WIB)
- **Branch:** `feat/konoha-v32048-audit-and-quickwins` di `C:/Users/Acer/Documents/GitHub/mykeuangan`
- **Basis Git:** `main` (`0559751`, `v3.20.47`)
- **Status:** Terverifikasi penuh di branch kerja (belum di-commit atau di-push)

## Bersih-Bersih Worktree & Branch
- Menarik `origin/main` (`0559751`) ke `main` lokal (`git pull --ff-only`).
- Menghapus 3 worktree lama (`mykeuangan-reconcile`, `mykeuangan-audit-064`, `mykeuangan-ui-themes`) dari registrasi Git dan menjalankan `git worktree prune` *(catatan: folder fisik `mykeuangan-ui-themes` mengalami `Permission denied` saat penghapusan oleh Git dan dapat dihapus manual bila masih tersisa)*.
- Menghapus 5 branch lokal usang dan `stash@{0}` hasil rekonsiliasi lama.

## Perbaikan Audit Fitur (Poin 1–7)
1. **Race Deep-Link Widget Android & Guard PIN (`web/widget-snapshot.js`, `web/ui-feat-account.js`, `web/ui-feat-hooks.js`)**: Mengecek `root.isDataReady` dan `isPinLocked()` sebelum memanggil `plugin.getLaunchAction()` dan sebelum `handlePwaShortcutAction()`, serta menjalankan ulang `consumeWidgetLaunchAction()` setelah PIN dibuka.
2. **Validasi Nominal & `primaryBankWalletId` Bot Telegram (`supabase/functions/telegram-bot/wallets.ts`, `planning.ts`)**: Menegakkan `validateNominal()` pada nominal & fee `handleTarik()` serta nominal `/budget set`, dan memilih `settings.primaryBankWalletId` pada `handleTarik()`.
3. **Konsistensi Budget `> 0` & Alert `> 100%` (`web/ui-budget.js`, `web/supabase-planning.js`, `planning.ts`)**: Menolak nominal budget `<= 0` di `editBudgetInline()` & `api_saveBudget()`, serta menyamakan `checkBudgetAlert()` pada ambang `pct > 100`.
4. **Dompet Default Tagihan Rutin & Refresh Batch Sekali (`web/ui-feat-recurring.js`, `web/ui-feat-updates.js`)**: Menambah `resolveDefaultRecurringWalletId()` berbasis `primaryBankWalletId`, memakainya di auto-post / batch / notif recurring, dan memanggil `refreshFromServer()` sekali sesudah loop batch selesai.
5. **User Activation File Picker CSV (`web/ui-reports.js`)**: Memanggil `input.click()` sinkron di handler klik `#lapImportBtn`, lalu memanggil `promptImportWallet()` saat file dipilih di event `change`.
6. **Overflow Daftar Aset Grid 3 Kolom (`web/ui-assets.js`)**: Menambah `gap-2`, `min-w-0 flex-1`, `shrink-0`, dan `truncate` pada baris daftar aset.
7. **Ekspor Excel SpreadsheetML XML (`web/ui-feat-backup.js`)**: Menghasilkan dokumen XML `urn:schemas-microsoft-com:office:spreadsheet` (`.xml`) yang bebas peringatan spoofing HTML `.xls` dengan sanitasi `safeExcelCell()`.

## Fitur Baru Quick Wins (`v3.20.48`)
- **Quick Win #2 — Rekonsiliasi Saldo Dompet (`web/ui-wallets.js`, `web/ui-feat-modals.js`, `src/i18n.html`)**: Tombol **Sesuaikan Saldo** di detail dompet membuka `reconcileWalletBalance()`, mempratinjau selisih aktual vs tercatat secara live (dengan peringatan antrean offline bila ada), dan mencatat transaksi berjenis `Pemasukan`/`Pengeluaran` berkategori `Penyesuaian Saldo` tanpa mengubah `openingBalance`.
- **Quick Win #3 — Input Suara / Voice-to-Transaction (`web/ui-pro-quick.js`, `src/dashboard.html`, `src/form.html`, `src/i18n.html`)**: Tombol mikrofon `startVoiceQuickAdd()` memakai `SpeechRecognition` / `webkitSpeechRecognition` (`id-ID` / `en-US`) dengan fallback ramah saat offline/tak didukung, mengisi **Catat Kilat** secara langsung atau mem-parsing ke field **Form Transaksi**.

## Hasil Verifikasi
- `node scripts/subset-phosphor.mjs`: **lulus** (`regular: 107 ikon` termasuk `microphone`, `bold: 17 ikon`, `fill: 7 ikon`).
- `npm run build:css`: **lulus** (`Done in 8361ms`).
- `npm run check:syntax`: **lulus** (`150` JS/MJS, `14` TypeScript, `3` skrip inline HTML).
- `node build.mjs`: **lulus** (`dist/version.json`: `v3.20.48`, `versionCode: 3020048`, `buildId: d1b9f1909b68`, `dist/index.html` `609 KB`, `dist/sw.js` `35` vendor + `59` app assets).
- `node --test --test-concurrency=1`: **970/970 lulus** (`0` gagal, `0` dilewati).
- `git diff --check`: exit `0`.

## Rencana Sprint Selanjutnya
- **Sprint 2:** Fitur #1 (*Realized vs Unrealized P/L + Timeline Aset/Target*), Fitur #4 (*Split Category + Itemized Receipt OCR*), Fitur #5 (*Jadwal Rutin Fleksibel + Radar Langganan*), Fitur #6 (*Budget Rollover & Sinking Funds*).
- **Sprint 3:** Fitur #7 (*Dompet Kartu Kredit & PayLater*) dan Fitur #8 (*Shared Workspace RLS Multi-Member*).
