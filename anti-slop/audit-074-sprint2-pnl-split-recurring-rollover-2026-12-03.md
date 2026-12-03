# Audit 074: Sprint 2 — Realized P/L, Split Category + OCR, Jadwal Rutin Fleksibel & Budget Rollover (`v3.20.49`)

- **Tanggal:** 3 Desember 2026 (WIB)
- **Branch:** `feat/konoha-v32049-sprint2-features` di `C:/Users/Acer/Documents/GitHub/mykeuangan`
- **Basis Git:** `main` (`fb9cc78`, `v3.20.48`)
- **Status:** Terverifikasi penuh dan siap digabung/push ke `origin/main`

## Skema & Migrasi (Step 48)
- Menambahkan [20261203090000_sprint2_pnl_split_recurring_rollover.sql](../supabase/migrations/20261203090000_sprint2_pnl_split_recurring_rollover.sql) secara idempotent (`BEGIN; ... COMMIT;`):
  - `asset_value_history`: kolom `realized_pnl`, `cost_basis`, `proceeds`.
  - `transactions`: kolom `split_group_id` + index `idx_transactions_user_split_group` (`WHERE split_group_id IS NOT NULL`).
  - `recurring`: kolom `frequency` (`weekly | biweekly | monthly | yearly`), `is_subscription`, `anchor_date`.
  - `budgets`: kolom `rollover_enabled`, `rollover_cap` (`CHECK (rollover_cap IS NULL OR rollover_cap >= 0)`).
- Didaftarkan di `README.md` (pohon migrasi + Step 48) serta dijaga oleh `tests/sprint1-isolasi-dokumen.test.js` (`47` file migrasi).

## Fitur Sprint 2 (`v3.20.49`)
1. **Fitur #1 — Realized vs Unrealized P/L & Timeline Aset/Target (`web/finance-analysis-portfolio.js`, `web/supabase-core.js`, `web/ui-state.js`, `web/ui-shell.js`, `src/aset.html`, `web/ui-assets.js`)**:
   - Menambahkan `computePortfolioPnlAndTimeline(assets, assetHistory, goalHistory)` untuk menghitung `totalMarketValue`, `totalCostBasis`, `totalUnrealizedPnl`, `totalRealizedPnl` (likuidasi aset), serta menggabungkan linimasa aset + target.
   - Menambahkan `fetchAssetHistorySafe()` & `fetchGoalHistorySafe()` dengan fallback aman dan merender `#assetPnlSummary` serta `#assetGoalTimelineDetails` di tab Aset.
2. **Fitur #4 — Split Category + Itemized Receipt OCR (`src/form.html`, `web/ui-form.js`, `web/ui-feat-hooks.js`, `web/finance-analysis-ai.js`, `web/ui-feat-ai.js`, `web/supabase-core.js`, `web/supabase-records.js`)**:
   - Menambahkan `#splitCategoryBox` pada Form Transaksi dengan baris dinamis multi-kategori (`addSplitCategoryRow`, `readSplitCategoryRows`, `applySplitCategoryItems`) dan pengikatan grup via `splitGroupId` (`split_group_id`) pada `submitTransaction`.
   - Memperkaya `buildReceiptOcrPrompt()` & `parseReceiptOcrResponse()` untuk mengembalikan array `items[]` opsional per kategori dan mengisi Form Split secara otomatis saat struk berisi `>= 2` kategori berbeda.
3. **Fitur #5 — Jadwal Rutin Fleksibel + Radar Langganan (`web/finance-analysis-backup.js`, `web/ui-recurring.js`, `web/ui-feat-recurring.js`, `web/supabase-core.js`, `web/supabase-planning.js`, `src/budgeting.html`)**:
   - Memperluas `getDueRecurringBills()` ke jadwal `weekly`, `biweekly`, `monthly`, dan `yearly` berbasis `anchorDate`, serta mengekspor `computeSubscriptionRadar()` (normalisasi beban bulanan & tahunan langganan aktif).
   - Menangani pencatatan batch `weekly`/`biweekly` lewat `api_addTransaction` (idempotency key per occurrence) + `api_markRecurringRun()`, serta merender `#subscriptionRadarCard` dan pilihan frekuensi/acuan/langganan pada modal jadwal rutin.
4. **Fitur #6 — Budget Rollover & Sinking Funds (`web/finance-analysis-core.js`, `web/ui-budget.js`, `web/supabase-core.js`, `web/supabase-planning.js`)**:
   - Menambahkan `computeBudgetRollovers(budgets, transactions, period, payrollDay, maxLookback)` untuk menghitung carry-over sisa siklus sebelumnya dengan batas opsional `rolloverCap`.
   - Menambahkan toggle Rollover / Sinking Fund + input `rolloverCap` di `editBudgetInline()`, badge `+Rollover` / `Sinking Fund` di kartu budget, serta pelestarian flag rollover di `api_copyBudget()`.

## Hasil Verifikasi
- `npm run build:css`: **lulus** (`Done in 5343ms`)
- `npm run check:syntax`: **lulus** (`151` JS/MJS, `14` TypeScript, `3` skrip inline HTML)
- `node build.mjs`: **lulus** (`dist/version.json`: `v3.20.49`, `versionCode: 3020049`, `buildId: 1afdb5a52bef`, `dist/index.html` `615 KB`, `dist/sw.js` cache `mykeuangan-1afdb5a52bef`, `35` vendor + `59` app assets)
- `node --test --test-concurrency=1`: **975/975 lulus** (`0` gagal, `0` dilewati, termasuk `tests/konoha-v32049-sprint2.test.js`)
- `git diff --check`: exit `0`

## Rencana Sprint Selanjutnya
- **Sprint 3 (`v3.20.50`):** Fitur #7 (*Dompet Kartu Kredit & PayLater*: limit kredit, jatuh tempo tagihan, statement balance) dan Fitur #8 (*Shared Workspace RLS Multi-Member*: undangan anggota keluarga/tim, peran editor/viewer, serta kebijakan RLS per `workspace_id`).
