# Audit 072: Perbaikan Konoha Gelombang 1, 2 & 3 (P0, P1 & P2 Keamanan/UI/CI) — `v3.20.47`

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

## Perbaikan yang Diterapkan (Gelombang 2)

8. **P1 UI/Mobile & Aksesibilitas (`src/form.html`, `src/dashboard.html`, `src/Index.html`, `src/settings.html`, `src/i18n.html`, `web/ui-delegated-actions.js`)**:
   - Mengangkat sticky wrapper tombol **Simpan Transaksi** (`bottom-[calc(3.5rem+var(--safe-area-inset-bottom,...))]`) agar tidak tertutup `#mobileBottomNav` di HP.
   - Mengganti `role="grid"` tanpa `row`/`gridcell` pada `#kalenderGrid` menjadi `role="region"`.
   - Menambahkan `dark:text-slate-300` pada tombol bahasa `ID`/`EN` serta menyinkronkan `document.documentElement.lang = currentLang` saat `DOMContentLoaded`.
   - Menambahkan dukungan `keydown` (`Enter` / `Space`) untuk elemen `role="button"` non-native di `ui-delegated-actions.js` dan `BLOCKED_ACTIONS` + pemeriksaan `hasOwnProperty` untuk memblokir panggilan global berbahaya (`callServer`, `_rawCallServer`, `fetch`, `eval`, dll.).
9. **P2 — Pembersihan Data Lokal Saat Hapus Akun Permanen (`web/ui-feat-account.js`, `web/supabase-auth.js`)**:
   - Mengirim `{ force: true, purgeDeletedAccount: true }` saat logout pasca hapus akun permanen; melewati `archiveQueuePin()`, menghapus `mk_last_user_id`, `mk_widget_show_balance`, seluruh kunci `mk_offline_pin_*` dan jurnal/tombstone milik `deletingUid`, menyaring `mk_offline_tx_queue_v1`, serta membersihkan store IDB `pending_transactions` (milik `deletingUid`) & `pin_lock_state`.
10. **P2 — Kuota Parsing Teks & Isolasi Tenant Bot Telegram (`supabase/functions/telegram-bot/{ai,commands,index,jobs}.ts`)**:
   - Menambahkan `GEMINI_PARSE_LIMIT_PER_HOUR = 30` di `consumeGeminiQuota(uid, 'parse')` dan menegakkannya sebelum `parseWithAI()` di `handleFreeText()`.
   - Mengisolasi webhook bot pribadi (`if (knownUid && reg.user_id !== knownUid)`) serta mengganti `send()` menjadi `sendWithToken(requestToken, ...)` pada handler pesan/error di `index.ts`, dan menghapus import `getWallets` yang tidak terpakai di `jobs.ts`.

## Perbaikan yang Diterapkan (Gelombang 3)

11. **P1/P2 CI/CD Hardening & Android Widget Thread-Safety (`.github/workflows/android-build.yml`, `.github/workflows/deploy.yml`, `scripts/android-widget/java/WidgetSnapshotPlugin.java`)**:
    - Membatasi `permissions:` top-level ke `contents: read` pada kedua workflow dan memindahkan `contents: write` ke job `build-android`; menyesuaikan `concurrency.cancel-in-progress` agar tidak membatalkan build branch `main` atau tag `v*`.
    - Memindahkan seluruh ekspresi `${{ ... }}` dari blok `run:` ke `env:`, mengganti `npm install` dengan `npm ci`, dan menambahkan `--stacktrace --no-daemon` pada `./gradlew assembleDebug` / `assembleRelease` / `bundleRelease`.
    - Menambahkan `volatile` pada `pendingAction` di `WidgetSnapshotPlugin.java`.
12. **P2 — Service Worker, Money Insights & Race Periode (`web/ui-feat-updates.js`, `web/ui-dashboard.js`, `web/ui-state.js`)**:
    - Menunggu `controllerchange` (dengan timeout fallback 1500ms + cleanup listener/timer) setelah `SKIP_WAITING` pada `applyUpdateAction()` sebelum memanggil `location.reload()`.
    - Menyimpan argumen render terakhir di `renderMoneyInsights()` sehingga `dismissInsight()` tetap me-render insight lain yang belum ditutup.
    - Menambahkan penjaga sequence monotonik `savePeriodSeq` di `saveCurrentPeriod()` agar penolakan out-of-order tidak me-rollback pilihan periode yang lebih baru.
13. **Catatan Keputusan Scope CSS**:
    - Selector `.theme-mission` di `src/styles.html` sengaja dipertahankan karena terikat kontrak penuh pada suite `tests/tema-mission.test.js`.

## Sinkronisasi Rilis
- Memperbarui versi ke `3.20.47` (`versionCode: 3020047`) di `package.json`, `package-lock.json`, `src/Index.html`, `src/updates.html` (`Menampilkan 68 rilis`), `README.md`, dan suite uji ter-pin.

## Hasil Verifikasi
- `npm run build:css`: **lulus** (`Done in 3157ms`).
- `npm run check:syntax`: **lulus** (`149` JS/MJS, `14` TypeScript, `3` skrip inline HTML).
- `node --test --test-concurrency=1`: **964/964 lulus** (`0` gagal, `0` dilewati).
- `node build.mjs`: **lulus** (`dist/version.json`: `v3.20.47`, `versionCode: 3020047`, `buildId: 01f67f52a5a1`, `dist/index.html` `605 KB`, `dist/sw.js` `35` vendor + `59` app assets).
- `git diff --check`: exit `0`. Worktree terpisah (`mykeuangan-ui-themes`, `mykeuangan-audit-064`) tidak tersentuh.
