# Audit 072: Perbaikan Konoha Gelombang 1 (P0 & P1 Kritis) — `v3.20.47`

- **Tanggal:** 3 Desember 2026 (WIB)
- **Branch / Worktree:** `fix/konoha-audit-wave1` di `C:/Users/Acer/Documents/GitHub/mykeuangan-reconcile`
- **Basis Git:** `origin/main` (`286dc30`, `v3.20.46`)
- **Status:** Diverifikasi penuh di worktree (belum di-commit atau di-push)

## Perbaikan yang Diterapkan (Gelombang 1)

1. **P0 — Pemulihan sesi terikat PIN saat cold boot & race `<script defer>` (`web/supabase-auth.js`, `tests/pin-session-binding.test.js`)**:
   - Mengambil `hasPinBoundSession` & `restorePinBoundSession` dari `window.__mkFeat.pinSession` (fallback ke `window.__mkFeat`), bukan hanya dari root `window.__mkFeat`.
   - Menambahkan guard idempoten `started` dan menunggu `DOMContentLoaded` bila `document.readyState === 'interactive'` dan `window.__mkFeat.pinSession` belum dimuat akibat urutan eksekusi `<script defer>`.
2. **P0 — Crash & korupsinya `mergeQueuedOfflineTx()` pada cache offline (`web/ui-feat-cache.js`, `tests/konoha-audit-wave1.test.js`)**:
   - Memfilter `item.op`: menghapus target untuk `api_deleteTransaction`, memperbarui in-place untuk `api_updateTransaction`, menambahkan entri untuk `api_addTransaction`, dan melewati operasi non-transaksi (`api_addTransfer`, `api_saveBudget`, dll.).
3. **P1 — Self-rejection flush transfer offline > 50% saldo (`web/supabase-portfolio.js`, `web/ui-feat-offline.js`, `tests/konoha-audit-wave1.test.js`)**:
   - Melewati pre-check saldo `DB` lokal di `checkTransferBalancePrecondition()` ketika `window.__mkQueueDispatchOwner` aktif (server RPC `transfer_between_wallets` tetap menguji saldo otoritatif) dan menghapus transfer optimistik dari `DB.transfers` setelah sync `api_addTransfer` berhasil.
4. **P1 — Hilangnya `baseVersion`/`base` saat edit offline kedua (`web/ui-feat-offline.js`, `tests/konoha-audit-wave1.test.js`)**:
   - Mempertahankan `baseVersion` dan snapshot `base` asli dari item antrean `offline-upd-*` yang sudah ada serta menjaga properti `version` pada respons optimistik.
5. **P1 — `api_deleteWallet` kehilangan `version` & `legacy_id` pada refetch transaksi (`web/supabase-portfolio.js`, `tests/konoha-audit-wave1.test.js`)**:
   - Menyertakan `version,legacy_id` pada kedua query `fetchAll('transactions', ...)` di `api_deleteWallet()`.
6. **P1 — Dompet bersaldo negatif menggandakan `openingBalance` 2× (`web/ui-wallets.js`, `tests/konoha-audit-wave1.test.js`)**:
   - Mempertahankan tanda minus pada nilai awal `#wl-bal`, listener input nominal bertanda, dan parsing `preConfirm()` di `editWallet()`.
7. **P1 Keamanan — CORS fail-closed & validasi origin/RP-ID `webauthn` (`supabase/functions/webauthn/index.ts`, `tests/webauthn.test.js`)**:
   - Mengganti `ALLOWED_ORIGIN || '*'` dengan `resolveAllowedOrigin()` fail-closed (menolak `*` dan origin asing `403`, mengizinkan `ALLOWED_ORIGIN` serta origin WebView native yang terdokumentasi), membungkus parsing URL `rpId` dengan `try/catch`, dan memeriksa `clientData.origin` terhadap `allowedOrigin`.

## Sinkronisasi Rilis
- Memperbarui versi ke `3.20.47` (`versionCode: 3020047`) di `package.json`, `package-lock.json`, `src/Index.html`, `src/updates.html` (`Menampilkan 68 rilis`), `README.md`, dan suite uji ter-pin.

## Hasil Verifikasi
- `npm run check:syntax`: **lulus** (`147` JS/MJS, `14` TypeScript, `3` skrip inline HTML).
- `node --test --test-concurrency=1`: **954/954 lulus** (`0` gagal, `0` dilewati).
- `node build.mjs`: **lulus** (`dist/version.json`: `v3.20.47`, `versionCode: 3020047`, `buildId: 86f6cc58accb`, `dist/index.html` `604 KB`, `dist/sw.js` `35` vendor + `59` app assets).
- `git diff --check`: exit `0`. Worktree terpisah (`mykeuangan-ui-themes`, `mykeuangan-audit-064`) tidak tersentuh.
