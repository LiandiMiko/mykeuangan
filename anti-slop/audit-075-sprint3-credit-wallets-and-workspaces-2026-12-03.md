# Audit 075: Sprint 3 — Dompet Kartu Kredit/PayLater & Shared Workspace RLS Multi-Member (`v3.20.50`)

- **Tanggal:** 3 Desember 2026 (WIB)
- **Branch:** `feat/konoha-v32050-sprint3-credit-workspaces` di `C:/Users/Acer/Documents/GitHub/mykeuangan`
- **Basis Git:** `main` (`ccae504`, `v3.20.49`)
- **Status:** Terverifikasi penuh (`979/979`) dan siap digabung/push ke `origin/main`

## Skema & Migrasi (Step 49)
- Menambahkan [20261203120000_sprint3_credit_wallets_and_workspaces.sql](../supabase/migrations/20261203120000_sprint3_credit_wallets_and_workspaces.sql) secara idempotent (`BEGIN; ... COMMIT;`):
  - `public.wallets`: constraint `wallets_kind_check` diperluas menjadi `('bank', 'cash', 'ewallet', 'credit_card', 'paylater')`, plus kolom opsional `credit_limit`, `billing_day`, dan `due_day` (dengan `CHECK` batas aman).
  - Tabel baru ber-RLS aktif: `public.workspaces`, `public.workspace_members` (`CONSTRAINT workspace_members_pkey PRIMARY KEY (workspace_id, user_id)`), `public.workspace_invites`, dan `public.workspace_transactions`.
  - Fungsi `SECURITY DEFINER` zero-recursion (`SET search_path = public, pg_temp`, menjaga `public.is_active_user()`): `is_workspace_member()`, `create_shared_workspace()`, `create_workspace_invite()`, `join_workspace_by_code()` (`ON CONFLICT ON CONSTRAINT workspace_members_pkey DO NOTHING`), dan `get_workspace_members_info()`.
- Didaftarkan di `README.md` (pohon migrasi + Step 49) serta dijaga oleh `tests/sprint1-isolasi-dokumen.test.js` (`48` file migrasi) + `tests/hotfix-bug2-asset-on-conflict.test.js`, `tests/hotfix-bug4-delete-history.test.js`, dan `tests/hotfix-p0-ambiguous-id.test.js`.

## Fitur Sprint 3 (`v3.20.50`)
1. **Fitur #7 — Dompet Kartu Kredit & PayLater (`web/finance-analysis-core.js`, `web/supabase-core.js`, `web/supabase-portfolio.js`, `web/ui-wallets.js`, `web/ui-feat-modals.js`)**:
   - Menambahkan `computeCreditWalletSummary(wallet, balance, todayStr)` untuk menghitung tagihan berjalan (`usedAmount`), sisa limit (`availableLimit`), persentase utilisasi, status (`clear`/`active`/`warning`/`over`), serta tanggal jatuh tempo berikutnya (`nextDueDate`, `daysUntilDue`).
   - Memperluas `api_addWallet()` & `api_updateWallet()` untuk `credit_card`/`paylater` beserta validasi `creditLimit`, `billingDay`, dan `dueDay` dengan fallback kolom opsional yang aman; merender status limit & tombol cepat **Bayar Tagihan Sekarang** (`openTransferModal('pay_credit')`) di detail dompet.
2. **Fitur #8 — Shared Workspace RLS Multi-Member (`src/settings.html`, `web/ui-feat-settings.js`, `web/supabase-planning.js`)**:
   - Menambahkan 9 handler client API (`api_getWorkspaces`, `api_createWorkspace`, `api_createWorkspaceInvite`, `api_joinWorkspaceByCode`, `api_getWorkspaceLedger`, `api_addWorkspaceTransaction`, `api_deleteWorkspaceTransaction`, `api_removeWorkspaceMember`, `api_deleteWorkspace`).
   - Menambahkan baris **Workspace Bersama** pada [src/settings.html](../src/settings.html) serta modal pengelolaan workspace, pembuatan kode undangan (`owner`/`editor`/`viewer`), pencatatan transaksi kas bersama, dan daftar anggota di [web/ui-feat-settings.js](../web/ui-feat-settings.js).

## Hasil Verifikasi
- `npm run build:css`: **lulus** (`Done in 2790ms`)
- `npm run check:syntax`: **lulus** (`152` JS/MJS, `14` TypeScript, `3` skrip inline HTML)
- `node build.mjs`: **lulus** (`dist/version.json`: `v3.20.50`, `versionCode: 3020050`, `buildId: 53539de843d6`, `dist/index.html` `618 KB`, `dist/sw.js` cache `mykeuangan-53539de843d6`, `35` vendor + `59` app assets)
- `node --test --test-concurrency=1`: **979/979 lulus** (`0` gagal, `0` dilewati — termasuk [tests/konoha-v32050-sprint3.test.js](../tests/konoha-v32050-sprint3.test.js))
- `git diff --check`: exit `0`
