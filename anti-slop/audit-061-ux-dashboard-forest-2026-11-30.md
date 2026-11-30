# Audit 061 — Dashboard Modern Fintech Premium: Forest Jadi Default Baru (v3.20.34)

- **Tanggal:** 30 November 2026 (WIB)
- **Versi:** v3.20.33 → v3.20.34
- **Branch:** `feat/ux-dashboard-forest` (worktree `~/workspace/mykeuangan-ux-fase0`, basis `origin/main` `f7ce121`)
- **PR:** (belum dibuka — akan dibuka setelah audit ini; judul: *Dashboard Modern Fintech Premium — Forest jadi default baru (v3.20.34)*)
- **Status:** SELESAI di branch; **JANGAN merge** — menunggu verifikasi mandiri + merge koordinator.
- **Perintah:** koordinator utama, 30 Nov 16:48 WIB. Otorisasi eksplisit Liandi, 30 Nov 16:48 WIB, verbatim: **"Gas — forest jadi default baru, lanjutkan worktree UX dari origin/main"**. (Kutipan ini yang membuka blokir execution-risk check pada git; preseden: Sprint 1 Keamanan 16:38 WIB.)
- **Dasar kerja:** laporan bedah `~/workspace/ux-visual-review/BEDAH-DASHBOARD-DESKTOP.md` (12 bagian, rencana Fase 0–5 + QA gate 20 item §11) dan laporan verifikasi Fase 0 `~/workspace/ux-visual-review/VERIFIKASI-FASE0.md` — dibaca dulu; yang sudah selesai di Fase 0 tidak dikerjakan ulang (B7 bukan bug, B8 disengaja, B4/B5 sudah diperbaiki PR #10).
- **Koordinasi versi:** saat pengerjaan dimulai, `origin/main` masih `f7ce121` (v3.20.33, PR #33 merged) dan `gh pr list --state open` KOSONG — Sprint 1 Keamanan (paralel, target v3.20.34) belum membuka PR. **Jadi pekerjaan ini mengambil v3.20.34 + audit-061.** Dicek ulang 30 Nov ~17:20 WIB (setelah `git fetch`): `origin/main` tetap `f7ce121`, tetap tidak ada PR terbuka. Bila Sprint 1 Keamanan membuka PR duluan dan merge duluan, PR ini rebase ke v3.20.35.

## Ringkasan

Dashboard MyKeuGuech kini **Modern Fintech Premium** dengan **forest (#176B4D) sebagai default baru**; Indigo tetap tersedia sebagai opsi (tidak pernah dihapus) dan ketujuh tema tetap ada. Dashboard tersusun **6 zona**: Net Worth di pusat (Total Assets − Total Liabilities, + Investasi terpisah, + delta pemasukan/pengeluaran vs siklus gajian lalu), Available Cash TERPISAH dari investasi, 4 KPI, Cash Flow dengan periode **siklus gajian** (ganti periode mengubah SELURUH ringkasan, bukan cuma grafik), Money Insights maks 3 (statistik saja, sumber+periode jelas, bisa ditutup, tidak ada bila data belum cukup), Quick actions menonjol, dan Recent transactions maks 5 (dulu 5, kini dibatasi 50 dengan tombol "Tampilkan semua" di Histori). Layout desktop 1280+: sidebar **240px** (dulu 288px), konten maks **1440px**, padding 32px; mobile satu kolom berurutan. Navigasi dikelompokkan (Utama / Kelola / Lainnya), Pengaturan menjadi view sungguhan, bottom nav 5 slot (Dashboard, Histori, Catat/FAB, Budget, Lainnya). Onboarding diperbaiki (B3: flag wizard ditulis SETELAH wizard selesai), form catat 5 → 3 ketukan (segmented tipe di dalam form, autofocus nominal, chip kategori + memori, default Dompet Utama, disclosure untuk lanjutan, Scan Struk jadi tautan teks, validasi blur + peringatan duplikat). Tokenisasi: token teks/semantik/radius/sentuh + palet forest light/dark + **Plus Jakarta Sans self-hosted** untuk heading (Inter tetap untuk body, angka tabular). Kontras hero ≥ 4,5:1 di SEMUA tema; `bg-emerald-600` → `bg-emerald-700`; `text-slate-400` pada teks nyata → `text-slate-500`; target sentuh ≥ 44px. Kamus i18n 580 → **688 kunci** (108 baru, paritas ID+EN). **Fitur, logika, perhitungan, data, API, RLS, alur simpan transaksi, siklus gajian, dan struktur database TIDAK berubah** — hanya tampilan dan alur tampilan yang berubah.

## Cakupan (diff vs `origin/main` `f7ce121` — 50 file diubah + 4 file/grup baru + dokumen ini, +1537/−295 pada file terlacak)

| File | +/− | Isi |
|---|---|---|
| `src/styles.html` | +122/−15 | `:root` kini forest (brand #176B4D, hover #12563E, canvas #F5F7F5, card #FFFFFF); token baru `--mk-text` #17241E, `--mk-text-secondary` #3D4A42, `--mk-text-muted` #5F7166, `--mk-border` #E6ECE8, `--mk-success` #16865B, `--mk-warning` #9A6B1A, `--mk-danger` #BE3A40, soft bg, `--mk-radius-*` 12/16/18px, `--mk-touch` 44px; heading Plus Jakarta Sans (kecuali Pixel/Mission); `.dark` = forest dark; blok `.theme-indigo` BARU berisi nilai `:root` lama + `.dark.theme-indigo` berisi nilai dark lama; jangkar fontsource Plus Jakarta Sans (SRI sha384) |
| `web/plus-jakarta/` (BARU) | 3 file | `plus-jakarta-sans-latin-wght-normal.woff2` 27.444 byte (WOFF2 valid, @fontsource-variable/plus-jakarta-sans@5.2.5, sha256 `1262bff0…e40`), `plus-jakarta.css`, `OFL.txt` |
| `src/i18n.html` | +230/−10 | **108 kunci baru** ID+EN (lihat § Kamus): dash.* 6, form.* 7, insight.* 10, nav.* 5, ob.* 20, offline.synced 1, quick.help 1, settings.* 21, start.* 2, wallet.* 35; total kamus 580 → **688** |
| `src/Index.html` | +79/−43 | Sidebar `lg:w-72` → `lg:w-60` (240px), nav dikelompokkan Utama/Kelola/Lainnya + entri Catat Transaksi, Target Keuangan, Tagihan Rutin, Pengaturan; Pembaruan pindah ke footer sidebar; 8 swatch tema (Forest pertama, inline `#176B4D`), `w-11 h-11`; tombol header 40px → 44px; bottom nav slot 4 Budget + slot 5 Lainnya (`openMoreSheet`); `<?!= include('settings');?>`; konten `max-w-7xl` → `max-w-[1440px]`; meta `app-version` + badge → v3.20.34 |
| `src/settings.html` (BARU) | 124 baris | View Pengaturan sungguhan: Akun & Keamanan, Preferensi (8 swatch), Integrasi, Zona Berbahaya |
| `web/ui-feat-settings.js` (BARU) | 21 baris | `renderSettingsPrimaryWallet()` (terdaftar di `build.mjs` `UI_FEATURES_MODULES`) |
| `web/ui-shell.js` | +79 | `migrateLegacyThemePreference()` (marker `mk_theme_migrated_v1`; tersimpan `''` → `'theme-indigo'` tepat sekali; tanpa preferensi → forest); dipanggil SEBELUM `setTheme` pertama; remove list `setTheme` + `'theme-indigo'`; `toggleSidebar` `lg:-ml-72` → `lg:-ml-60`; `openMoreSheet()` (Laporan, Utang & Piutang, Analisis AI, Pembaruan, Pengaturan) + `openBudgetingSection(headingId)`; `renderAll` memanggil `renderSettingsPrimaryWallet` (try/catch) |
| `web/ui-dashboard.js` | +292 | `moneyDisplay(n, sign)` (bentuk pendek `Rp999,9M` bila teks penuh > 14 karakter, `title` = nilai penuh; hormat `hideNominal`); `applyHeroNominal()` + `toggleHeroNominal()` (tap/klik hero = expand nilai penuh); `prevCycleDelta()` via `FinanceAnalysis.shiftPeriod(period, -1)` (null bila tanpa data siklus lalu — tanpa angka palsu); `HISTORI_LIMIT = 50` + `historiLimitFor()` + `showAllHistori()` + `historiShowAllButtonHtml()`; `renderMoneyInsights()` + `computeMoneyInsights()` (maks 3, dismiss per periode via `mk_insights_dismissed_v1`, hilang bila data belum cukup; aturan: belanja/pendapatan naik-turun ≥5% vs siklus lalu, kategori teratas ≥40% belanja, {n} budget ≥80%, runway kas ≤14 hari; statistik saja, tanpa klaim AI); `renderDashboard` di-rewire (hero + delta + cap 50 + insights); strip budget `title` nilai penuh; tombol edit/hapus tx `w-9 h-9` → `w-11 h-11`; tombol dismiss insight `text-slate-500 dark:text-slate-400` (perbaikan A1/12, lihat § Tes) |
| `src/dashboard.html` | +48/−18 | Tombol info hero `w-8 h-8` → `w-11 h-11`; `#dash-total-aset` `data-action="toggleHeroNominal"` + `role="button"` + `tabindex="0"` + `title`; label strip hero solid `text-white` (dulu `text-white/85`, `text-white/80`); sub-nilai solid `text-white` (dulu `text-emerald-200`/`text-rose-200`, tanda +/− dipertahankan); grid `sm:grid-cols-3` → `sm:grid-cols-4` + sel **Investasi** (`#dash-total-investasi`); `<p id="dash-in-delta">` / `#dash-out-delta` (solid white, `aria-live="polite"`); `<p data-i18n="quick.help">` permanen; `<div id="moneyInsights">` sesudah `#budgetStrip`; sparkline `role="img"`; "Lihat Semua →" + "Kelola Detail" `min-h-9` → `min-h-11`; baris sambutan `start.welcome_sub`; tombol tutup kartu mulai `w-9 h-9` → `w-11 h-11` |
| `web/ui-feat-onboarding.js` | +103 | **B3 diperbaiki:** `setItem(ONBOARDING_DONE_KEY, '1')` pindah ke SETELAH langkah 3 selesai (tidak pernah di early return/X/Escape/backdrop); `runStepOneNoWallet()` (tanpa dompet: modal info `ob.no_wallet_*`, "Buat Dompet" → `addWallet`, wizard TIDAK ditandai selesai — berjalan lagi di login berikut — atau lewati ke langkah 2); langkah 3 + tombol "Buat Target Keuangan" (`ob.step3_goal` → `openGoalForm()`); `msg()`/`isEn()` dihapus — semua teks via `t()` (`ob.*`); `computeStartCardSteps` data-derived (dompet selesai = >1 dompet ATAU `primaryBankWalletId` terisi; gajian selesai = `payrollDay` ≠ 28; **nilai hilang/bukan angka TIDAK dihitung selesai** — perbaikan bug NaN yang ditemukan saat pengujian, lihat § Tes); pemanggilan `markStartStepDone(step)` dihapus dari handler klik kartu (fungsi tetap diekspor untuk kompatibilitas) |
| `web/ui-form.js` | +142 | Segmented tipe di dalam form (`#tr_type_in`/`#tr_type_out`, `data-action="setFormType"`, `role="group"`); `#tr_kategori_chips` (maks 6, terakhir dipakai dulu); `<details id="tr_advanced_details">` (catatan/tag, Split Bill, kalkulator — isi tetap di DOM agar submit tetap membaca saat tertutup); memori kategori `mk_last_category_<tipe>` (maks 10 tersimpan, 6 dirender); `renderCategoryChips()` / `pickFormCategory()` / `updateTypeSegmented()` / `setFormType()` (ganti tipe tanpa keluar form, tanpa reset nominal/tanggal/catatan; kategori dipertahankan bila valid di tipe baru); `openForm` menerapkan kategori terakhir + dompet default `primaryBankWalletId` (fallback dompet pertama) + autofocus nominal (60ms, `preventScroll`); validasi nominal saat blur (`form.nominal_invalid`, hanya bila non-kosong dan tidak valid); peringatan duplikat sebelum simpan (kategori + nominal + tipe + tanggal sama → Swal konfirmasi `form.duplicate_*`, "Tetap Simpan" lanjut, batal kembali ke form tanpa simpan; edit mengecualikan diri sendiri); `rememberCategory` saat simpan berhasil; `editTransaction` membuka details bila ada catatan + render ulang chip |
| `src/form.html` | +42/−12 | Scan Struk jadi tautan teks kecil (id `btnScanReceipt` + `triggerReceiptOcr` dipertahankan); segmented tipe; wadah chip kategori; `<details>` lanjutan; quick chip (+25rb dst.) tetap terlihat di luar details |
| `web/ui-wallets.js` | +111 | `walletKindLabel` + badge utama + label tambah/edit/hapus/transfer via `t()`; "Jadikan Utama" `min-h-11` + `t('wallet.set_primary')`; `openPrimaryWalletPicker()` BARU (Swal radio, dompet bank saja) + diekspor |
| `web/ui-feat-analytics.js` | +20 | Cap 50 baris + tombol tampil-semua yang sama (`filterHistoriView`, flag bersama `root.__mkHistoriShowAll`); tombol edit/hapus `w-10 h-10` → `w-11 h-11` |
| `web/ui-feat-offline.js` | +21 | Online + 0 pending + 0 gagal → pil persisten "✓ Tersinkron" (`t('offline.synced')`, `ph-check-circle`, nada emerald) — tidak lagi disembunyikan; `h-10 lg:h-11` → `h-11`; tidak ada lagi `pill.classList.add('hide')` di file |
| `src/histori.html` | +5/−2 | Subjudul cakupan siklus gajian kehilangan `hidden sm:block` — tampil juga di HP (Fase 2) |
| `scripts/fetch-vendors.mjs` + `build.mjs` | +48/+37 | `PLUS_JAKARTA_FONT_FILES` (hash sha256/sha384 dari bytes unduhan) + `verifyPlusJakartaFontFiles()` + unduh di `main()`; `build.mjs`: gerbang verifikasi, rewrite jangkar → `./vendor/plus-jakarta/plus-jakarta.css`, `copyVendorDir` |
| `scripts/subset-phosphor.mjs` | +3 | `'trend-up'`, `'trend-down'` di `DYNAMIC_ICONS.regular` (ikon dinamis `ph-${it.icon}` di insights tidak tertangkap pemindai statis); subset diregenerasi: **107 regular** (termasuk `dots-three`, `gear-six`, `check-circle`, `trend-down`), 17 bold, 7 fill |
| `web/phosphor-subset/` (6 file) | bin+css | WOFF2 + CSS subset diregenerasi (regular 11.864 → 12.592 byte; bold 3.188 → 3.076; fill 2.000 → 1.772) |
| `src/updates.html` | +54/−9 | `data-latest-release="2026-11-30-v3.20.34"`, `data-latest-version="v3.20.34"`, badge "Update v3.20.34", "Menampilkan 55 rilis", kartu rilis BARU di atas (5 item, ramah awam); kartu v3.20.33 didemosi ke `<details>` (5 item utuh) |
| `README.md` | +9/−2 | Header + badge → v3.20.34; entri changelog "30 November 2026: Update v3.20.34" di atas (suite 818 tes, `dist/index.html` 549 KB, versionCode 3020034, item terbuka: HP fisik, LCP, B8) |
| `package.json` | +1/−1 | 3.20.33 → 3.20.34 |
| `tests/ux-dashboard-forest.test.js` (BARU) | 397 baris | **15 tes** (lihat § Tes) |
| `tests/tema-pixel.test.js` + `tests/tema-mission.test.js` | +37/+28 | 8 tombol tema, urutan `['', 'theme-indigo', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel', 'theme-mission']` (pixel idx 5→6, mission 6→7); snapshot `:root` → forest + entri `theme-indigo` nilai Indigo lama; ink dark Indigo `#a5b4fc`; urutan migrasi `migrateLegacyThemePreference(); setTheme(...)` |
| `tests/wave6a-contrast-a11y.test.js` | +6 | U5: 7 → 8 tombol tema |
| `tests/ub-style-precache.test.js` | +7 | Precache 96 → **100** (6 shell + 35 vendor + 59 app) |
| `tests/wave3-frontend-cdn-build.test.js` | +5 | Tag CDN SRI-eligible 6 → **7** (+1 jangkar fontsource Plus Jakarta Sans) |
| `tests/wave6b-nav-forms-flows.test.js` | +27 | 6B-U1: bottom nav baru (Budget + Lainnya, Utang di sidebar + sheet Lainnya); 6B-U10: tombol palette mobile `w-10 h-10` → `w-11 h-11` (44px); 6B-U11: sandbox vm + `t()` untuk label jenis dompet |
| `tests/wave6c-ui-copy-consistency.test.js` | +63 | Kamus 580 → **688** + 108 kunci baru; grup `quick.*` 10 → 11, `dash.*` 72 → 78; 6C/U7: `bg-emerald-600` → `bg-emerald-700`; 6C/U37: jendela slice hero 200 → 400 karakter |
| `tests/dash-a2-widget-konten.test.js` | +19 | Mock `payrollDay` 1 → **28** (default produksi); tes A2/11 ketuk-dompet ditulis ulang untuk perilaku A5 (ketuk TIDAK menandai selesai) |
| `tests/android-m3-ui.test.js`, `tests/pro-web-ui.test.js`, `tests/wave-v320-upgrades.test.js`, `tests/tema-pixel-grafik-8bit.test.js` | +6/+6/+2/+4 | Pin versi 3.20.33 → **3.20.34**; grid hero `sm:grid-cols-3` → `sm:grid-cols-4` |
| `src/admin.html`, `src/ai.html`, `src/laporan.html`, `web/ui-admin.js`, `web/ui-ai.js`, `web/ui-budget.js`, `web/ui-feat-ai.js`, `web/ui-feat-backup.js`, `web/ui-feat-recurring.js`, `web/ui-pro-insights.js`, `web/ui-pro-quick.js`, `web/ui-recurring.js`, `web/ui-reports.js` | kecil | Perbaikan kontras `bg-emerald-600` → `bg-emerald-700` (hover → 800), `bg-amber-600` → `bg-amber-700`, `text-emerald-600` → `text-emerald-700`, `text-amber-600` → `text-amber-700` (22 kemunculan di `src/*.html` + `web/*.js`). Hex `#059669` di `web/ui-feat-backup.js` dibiarkan (hanya print) |
| `anti-slop/audit-061-ux-dashboard-forest-2026-11-30.md` | BARU | Dokumen ini |

**Tidak disentuh:** pekerjaan Sprint 1 Keamanan; Kantor Paijo (lihat § Catatan: snapshot Kantor Paijo akan basi setelah merge ini — pemutakhirannya BUKAN tugas PR ini, harus dikerjakan pemilik Kantor Paijo); fitur/logika/perhitungan/data/API/RLS; ketujuh tema lama (tetap tersedia, snapshot var dikunci tes); alur simpan transaksi; siklus gajian; struktur database; migrasi/Edge Function/jadwal cron.

## Kamus i18n — 108 kunci baru (580 → 688, paritas ID+EN dikunci tes)

dash.* 6 (hero_collapse, hero_expand, investasi, show_all, showing_all, vs_prev_cycle); form.* 7 (advanced, duplicate_save, duplicate_text, duplicate_title, nominal_invalid, notes_tags, type); insight.* 10 (budget_near, dismiss, income_down, income_up, runway_low, source, spending_down, spending_up, title, top_category); nav.* 5 (kelola, lainnya, more, record, settings); ob.* 20 (create_wallet, next, no_wallet_text, no_wallet_title, primary_wallet, skip, step1_text, step1_title, step2_invalid, step2_label, step2_save_next, step2_text, step2_title, step3_dashboard, step3_first_tx, step3_goal, step3_pin, step3_text, step3_tg, step3_title); offline.synced 1; quick.help 1; settings.* 21 (account, account_pin, account_pin_sub, danger, delete, guide, guide_sub, integrations, language, payday, payday_sub, preferences, primary_wallet, primary_wallet_sub, pwa, subtitle, telegram, telegram_sub, theme, theme_sub, title); start.* 2 (welcome, welcome_sub); wallet.* 35 (add_title, amount, balance_hint, balance_invalid, balance_now, balance_number, delete_btn, delete_confirm_text, delete_title, delete_transfer_text, delete_transfer_title, deleted, edit_title, fee, kind_bank, kind_cash, kind_ewallet, kind_label, name, name_required, need_two, need_two_text, no_bank, nominal_above_zero, note_optional, opening, pick_primary, pick_primary_text, primary_badge, recorded, same_wallet, set_primary, transfer_date, transfer_from, transfer_to). Rename: `nav.aset` → 'Aset & Investasi', `nav.histori` → 'Histori (Siklus Ini)', `nav.laporan` → 'Semua Transaksi & Laporan'. **B6 diperbaiki:** `setLang()` kini mengatur `document.documentElement.lang = lang`.

## Keputusan desain

- **Migrasi preferensi tema (hati-hati).** `:root` kini forest, jadi class kosong `''` = forest. Pengguna lama yang tersimpan `theme == ''` (artinya Indigo) dimigrasi TEPAT SEKALI oleh `migrateLegacyThemePreference()` (marker `localStorage` `mk_theme_migrated_v1`): `''` → `'theme-indigo'`; tanpa kunci tersimpan → tetap tanpa kunci (forest); pengguna forest yang kemudian menyimpan `''` TIDAK dimigrasi ulang. Migrasi berjalan SEBELUM `setTheme` pertama (dikunci tes sandbox: 3 skenario + idempotensi).
- **Kontras: ganti nilai blueprint bila gagal AA, jangan pertahankan angka yang salah.** Blueprint meminta muted `#718078` (4,15:1 — gagal) → dipakai `#5F7166` (5,20:1 di atas putih); warning `#C58A2C` (2,98:1) → `#9A6B1A` (4,67:1); danger `#D84B50` (4,16:1) → `#BE3A40` (5,43:1). Angka blueprint tetap dicatat di audit ini sebagai penyimpangan yang disengaja demi AA.
- **Kontras per tema (putih vs brand / hover, dihitung Python 30 Nov):** forest 6,47/8,65; indigo 6,29/7,90; pink 4,60/6,04; violet 5,70/7,10; blue 5,17/6,70; emerald 5,48/7,68; pixel 7,20/10,10; mission 5,36/7,27 — **semua ≥ 4,5:1**, terburuk pink 4,60:1. emerald-700 `#047857` = 5,48; amber-700 `#b45309` = 5,02; rose-600 `#e11d48` = 4,7. Muted `#5F7166` 5,20/4,83; warning `#9A6B1A` 4,67; danger `#BE3A40` 5,43.
- **`.dark` TIDAK meng-override `--color-brand`.** Meng-override akan merusak dark pink/violet/blue/emerald/pixel — `.dark` hanya mengatur forest dark (canvas `#0C1512`, card `#122019`, ink `#7BC9A6`); tiap tema membawa `.dark.theme-*` sendiri.
- **A5: status kartu "Mulai di sini" diturunkan dari data.** Mengetuk langkah tidak lagi menandainya selesai (perilaku lama A2/11). Dompet selesai bila >1 dompet ATAU Dompet Utama dipilih; gajian selesai bila `payrollDay` diubah dari default 28; transaksi selesai bila ada transaksi. Kartu hilang bila 2 dari 3 langkah selesai, atau bila ditutup manual. **Catatan jujur:** pengguna yang tanggal gajinya memang 28 tidak pernah bisa menyelesaikan langkah gajian lewat data — tapi kartu tetap hilang lewat 2 langkah lain.
- **B8 (sel kalender tanpa +/−) TETAP seperti apa adanya — keputusan desain terbuka untuk Liandi.** Perubahan sadar PR #25 (commit `cf00073`, "format padat tanpa tanda +/− (warna membedakan masuk/keluar)", `web/ui-calendar.js:193-195`). Tidak dikembalikan diam-diam. Bila dipertahankan apa adanya, ini gagal WCAG 1.4.1 untuk pengguna buta warna (hanya warna yang membedakan). Butuh keputusan Liandi.
- **B7 (FAB "Catat") BUKAN bug** — `openQuickAddMenu` ada dan tetap berfungsi setelah redesign (QA gate F4).
- **Nominal panjang tidak boleh terpotong tanpa jalan keluar.** Hero memakai `moneyDisplay`: bentuk pendek `Rp999,9M` bila teks penuh > 14 karakter, `title` = nilai penuh, dan **tap/klik hero** (`toggleHeroNominal`, `role="button"`, `tabindex="0"`) menampilkan nilai penuh. Nominal panjang `Rp999.999.999.999` (15 karakter) → bentuk pendek + expand. Strip budget juga mendapat `title` nilai penuh.
- **Insights = statistik, bukan nasihat AI.** Aturan murni data (delta ≥5% vs siklus lalu, kategori ≥40%, budget ≥80%, runway ≤14 hari); tiap insight membawa label sumber (`insight.source`); tidak ada kalimat menghakimi; tidak ada bila data belum cukup; bisa ditutup per periode.
- **Perubahan vs periode lalu = delta cashflow, BUKAN perubahan net worth.** Riwayat net worth tidak ada di data (tidak ada snapshot kekayaan per periode), jadi perubahan net worth vs periode lalu **tidak bisa dihitung** — yang ditampilkan adalah delta pemasukan/pengeluaran vs siklus lalu (sumber: `FinanceAnalysis.shiftPeriod(period, -1)`). "Waktu update harga" tidak ditampilkan — tidak ada sumber harga per jenis aset yang bisa diverifikasi.
- **Plus Jakarta Sans self-host, tidak pernah hotlink.** Pola fetch-vendors yang sama dengan Pixel/Mission: woff2 ter-commit, hash sha256/sha384 di-pin, jangkar SRI di `src/styles.html`, build me-rewrite ke `./vendor/plus-jakarta/plus-jakarta.css`. Inter tetap untuk body; angka tabular (`tabular-nums`).

## Tes

**Suite penuh: 818 tes — 812 lolos, 6 gagal di WIB dan UTC (hasil IDENTIK di kedua zona waktu).** 818 = 803 baseline v3.20.33 + 15 tes baru. `npm run check:syntax` lolos (127 JS/MJS, 14 TypeScript, 3 skrip inline HTML).

### Tes baru `tests/ux-dashboard-forest.test.js` — 15/15 lolos (WIB)

1. Token forest `:root` + snapshot `.theme-indigo` + token semantik/radius/sentuh + cek AA untuk muted/warning/danger pengganti; 2. Kontras putih-vs-brand/hover per tema ≥ 4,5:1 (terburuk Pink ≈ 4,60:1); 3. Migrasi tema sandbox (3 skenario + idempotensi + urutan sebelum `setTheme` pertama); 4. 8 swatch berurutan, Forest pertama inline `#176B4D`, semua `w-11 h-11`; 5. Sidebar `lg:w-60` (tanpa `lg:w-72`), konten `max-w-[1440px]`, `md:p-8`; 6. Bottom nav Budget + Lainnya (`openMoreSheet`, 5 entri view); 7. View Pengaturan (baris yang diharapkan, 8 swatch); 8. B3 (flag setelah langkah 3, tepat sekali di `openOnboardingWizard`), jalur tanpa dompet, langkah A5 data-derived, tanpa pemanggilan `markStartStepDone(step)`; 9. B6 `documentElement.lang = lang`; 10. `role="img"` pada sparkline + `#navUpdatesDot`; 11. Tanpa `bg-emerald-600` di `web/*.js` (kecuali vendor) atau `src/*.html` (kecuali swatch tema emerald); 12. Strip hero putih solid (tanpa `text-white/NN`, tanpa `text-emerald-200`/`text-rose-200` di irisan strip), delta `aria-live`, `shiftPeriod(period, -1)`; 13. Elemen + wiring Fase 1 & Fase 4 (insights maks 3, tanpa klaim AI di string render — komentar dihapus dulu sebelum dicek — pil offline, Scan Struk tautan teks); 14. Plus Jakarta self-host (magic WOFF2 + 27.444 byte, OFL, jangkar @fontsource 5.2.5, wiring build, tanpa hotlink Google Fonts); 15. 108 kunci i18n baru hadir di ID dan EN.

### 11 kegagalan lama yang diperbaiki sesi ini (bukan regresi baru — tes lama mengunci perilaku lama)

| Tes | Penyebab | Perbaikan |
|---|---|---|
| A1/12 (`dash-a1-header-kontras.test.js:220`) | Tombol dismiss insight `text-slate-500` tanpa varian `dark:` | **Kode:** tambah `dark:text-slate-400` di `web/ui-dashboard.js` (kebocoran dark mode nyata) |
| A2/11 ×3 (`dash-a2-widget-konten.test.js:443,465,476`) | Tes mengunci perilaku lama "ketuk = selesai" | **Kode (bug nyata):** `Number(DB.payrollDay) !== 28` — bila `payrollDay` hilang, `Number(undefined)` = NaN dan `NaN !== 28` = true → langkah gajian salah terhitung selesai. Diperbaiki: `Number.isFinite(pd) && pd !== 28`. **Tes:** mock `payrollDay` 1 → 28 (default produksi `web/ui-state.js`); tes ketuk-dompet ditulis ulang untuk A5 (ketuk membuka dashboard + scroll, TIDAK menandai; dompet kedua dari data yang menandai) |
| 3.4f (`wave3-frontend-cdn-build.test.js:177,201`) | Jangkar Plus Jakarta = tag SRI-eligible ke-7 | **Tes:** 6 → 7 |
| 6B-U1 | Bottom nav tak lagi berisi Utang (kini Budget + Lainnya) | **Tes:** komposisi baru + Utang di sidebar + sheet Lainnya (`{ view: 'utang', ... }` di `ui-shell.js`) |
| 6B-U10 | Tombol header kini `w-11 h-11` (44px) | **Tes:** regex `w-10 h-10` → `w-11 h-11` |
| 6B-U11 | Sandbox vm tanpa `t()` — `walletKindLabel` kini via kamus | **Tes:** tambah `t` (Bank/Tunai/E-Wallet) ke sandbox |
| 6C/U7 | `bg-emerald-600` → `bg-emerald-700` (perbaikan kontras) | **Tes:** 2 asersi |
| 6C/U37 | Jendela slice hero 200 karakter terlalu sempit setelah kelas memanjang (`cursor-pointer` + atribut toggle) | **Tes:** slice 200 → 400 karakter (bukan regresi tampilan) |
| UB/i18n (`wave6c-ui-copy-consistency.test.js:554`) | `quick.*` 10 → 11 (`quick.help`); `dash.*` 72 → 78 (6 kunci baru, tadinya tertutup di balik kegagalan quick.*) | **Tes:** 10 → 11, 72 → 78 |

Juga diperbaiki selama pengujian: U3 — tombol dismiss insight `text-slate-400` → `text-slate-500` (aturan U3: slate-400 hanya di baris ikon).

### 6 kegagalan tersisa — LINGKUNGAN, bukan regresi (dibuktikan baseline)

`5.2a`, `5.2a2`, `5.2g`, `5.2b`, `5.2c`, `5.2d` (semua di `tests/wave5-build-reproducibility.test.js`) gagal karena **`node_modules/esbuild` tidak ada di worktree ini** — build berjalan TANPA minifikasi (peringatan "esbuild tidak ditemukan"). `npm ci --no-audit --no-fund` (perintah yang sama dengan CI `.github/workflows/deploy.yml:31`) **gagal di VM ini** dengan `EPERM chown` pada `node_modules/xml-js/bin/cli.js.…` — pembatasan filesystem VM, bukan masalah repo. **Bukti baseline:** worktree sementara bersih dari `origin/main` `f7ce121` (tanpa satu pun perubahan branch ini) gagal pada **6 tes yang sama persis** (`node --test tests/wave5-build-reproducibility.test.js`, WIB). Di CI (yang menjalankan `npm ci`), keenam tes ini diharapkan lolos — PR ini menunggu hasil CI sebagai pembuktian. `5.2e` gagal di baseline tapi lolos di branch ini hanya karena worktree baseline belum pernah menjalankan `fetch-vendors` (tanpa `web/vendor/`) — bukan efek kode.

## QA gate 20 item (bedah §11) — per item

**Cara ukur:** kontras dihitung dari nilai hex (Python, 30 Nov); perilaku diuji node --test (WIB + UTC); ukuran bundle dari `node build.mjs`; render nyata di browser/HP **tidak tersedia bagi tim ini** — item yang butuh render ditandai TERBUKA dengan jujur, bukan diklaim lolos.

### Visual (5)

| # | Item | Hasil |
|---|---|---|
| V1 | Forest default + 7 tema tetap tersedia, ganti tema bekerja | **Lolos (tes).** 8 swatch berurutan Forest pertama (tes 4); migrasi legacy (tes 3); snapshot `:root` + `.theme-indigo` dikunci (tes 1–2); remove list `setTheme` mencakup `theme-indigo` (tes tema-pixel/mission) |
| V2 | Kontras hero ≥ 4,5:1 di SEMUA tema | **Lolos (hitung).** Label strip hero solid `text-white` (tes 12); putih vs brand/hover per tema ≥ 4,5:1, terburuk pink 4,60:1 (tes 2); B2 selesai — scrim tidak lagi diandalkan |
| V3 | Nominal panjang tidak terpotong tanpa jalan keluar (hero 360px + desktop 1024px) | **Lolos di level kode/tes, TERBUKA di level render.** `moneyDisplay` bentuk pendek + `title` + expand tap (tes 12–13); **verifikasi visual di 360px dan 1024px nyata belum dilakukan (butuh browser)** |
| V4 | Dashboard 6 zona tampil berurutan, Net Worth pusat + Available Cash terpisah | **Lolos di level kode/tes** (tes 13: zona + wiring; sel Investasi baru; `renderDashboard` rewire). **Urutan visual mobile nyata belum dilihat (butuh browser)** |
| V5 | Plus Jakarta Sans untuk heading, Inter body, angka tabular | **Lolos (tes + build).** WOFF2 valid + wiring build + tanpa hotlink (tes 14); `dist/vendor/plus-jakarta/` berisi 3 file; aturan heading di `styles.html` (kecuali Pixel/Mission) |

### Responsif (6)

| # | Item | Hasil |
|---|---|---|
| R1 | 360px: hero, strip, kartu tidak overflow; teks tidak terpotong | **TERBUKA — butuh screenshot browser 360px.** Kode: `min-w-0`, `overflow-hidden`, bentuk pendek nominal, grid 4 kolom responsif |
| R2 | 390px: bottom nav 5 slot + FAB tidak bertumpuk | **TERBUKA — butuh screenshot browser 390px.** Kode: `grid-cols-5`, slot Budget + Lainnya, FAB `openQuickAddMenu` |
| R3 | 768px (tablet): bukan desain desktop penuh | **TERBUKA — butuh screenshot browser 768px.** Kode: breakpoint `sm:`/`lg:` (sidebar 240px hanya `lg:`), konten `max-w-[1440px]` |
| R4 | 1440px desktop: sidebar 240px, konten maks 1440px, padding 32px | **Lolos di level kode (tes 5).** Render nyata 1440px **TERBUKA** (butuh screenshot) |
| R5 | Target sentuh ≥ 44px (hero info, header, swatch, edit/hapus) | **Lolos (tes + kode).** `w-11 h-11` hero info, header, swatch, edit/hapus; 6B-U10; tes 4 |
| R6 | Dark mode forest dirancang (bukan invert) | **Lolos (tes + kode).** `.dark` forest dark (canvas `#0C1512`, card `#122019`, ink `#7BC9A6`); A1/12 `dark:text-slate-400` diperbaiki sesi ini; **cek visual dark nyata TERBUKA** |

### Fungsional (5)

| # | Item | Hasil |
|---|---|---|
| F1 | Quick-add (FAB + sidebar Catat) tetap berfungsi | **Lolos (kode + tes).** `openQuickAddMenu` tidak disentuh; FAB `data-action="openQuickAddMenu"` + entri sidebar baru; `quick.help` permanen (tes 13). **Tap FAB di HP fisik TERBUKA** |
| F2 | Ganti periode siklus mengubah SELURUH ringkasan | **Lolos (kode + tes).** Delta via `shiftPeriod(period, -1)` (tes 12); insights + histori memakai periode yang sama |
| F3 | Insights maks 3, bisa ditutup, hilang bila data kurang | **Lolos (tes 13 + kode).** Dismiss per periode (`mk_insights_dismissed_v1`); aturan ambang dikunci di `computeMoneyInsights` |
| F4 | Form 3 ketukan: segmented tipe, autofocus, chip + memori, default Dompet Utama, duplikat | **Lolos (tes 13 + kode).** `setFormType` tanpa reset; `fillWalletSelect` default `primaryBankWalletId`; chip maks 6; Swal duplikat. **Hitung ketukan nyata di HP TERBUKA** |
| F5 | Onboarding B3 + jalur tanpa dompet + goal opsional | **Lolos (tes 8).** Flag setelah langkah 3; `runStepOneNoWallet`; tombol `ob.step3_goal` |

### Aksesibilitas (4)

| # | Item | Hasil |
|---|---|---|
| A1 | Kontras teks ≥ 4,5:1 semua tema (bukan cuma hero) | **Lolos (hitung + tes 1–2).** Muted/warning/danger pengganti ≥ 4,5:1; emerald-700 5,48; amber-700 5,02; slate-500 5,20 |
| A2 | Fokus keyboard: swatch tanpa `outline-none`, hero bisa tab + Enter | **Lolos (kode + tes 9–10).** `focus:outline-none` swatch dihapus (Fase 5); hero `tabindex="0"` + `role="button"`; swatch `w-11 h-11` |
| A3 | `role="img"` sparkline + `#navUpdatesDot`; `lang` dinamis | **Lolos (tes 9–10).** B6 diperbaiki |
| A4 | B8 (+/− kalender) — keputusan Liandi | **TERBUKA — butuh keputusan Liandi** (lihat § Keputusan desain). Bila dipertahankan, gagal WCAG 1.4.1 untuk buta warna |

### Performa (5)

| # | Item | Hasil |
|---|---|---|
| P1 | `dist/index.html` 549 KB (tidak membengkak) | **Lolos (build).** 549 KB — sama dengan v3.20.33; Plus Jakarta +27 KB woff2 diimbangi subset Phosphor yang menyusut |
| P2 | Precache SW 100 entri (6 shell + 35 vendor + 59 app) | **Lolos (build + tes).** `dist/sw.js`: 35 vendor + 59 app; tes ub-style-precache |
| P3 | Tanpa hotlink CDN di `dist/index.html` | **Lolos (build + tes).** 0 `src="https…"` / `href="https…"` di dist (hanya URL di CSP/API allowlist); tes 3.4f |
| P4 | Font self-host (tanpa Google Fonts) | **Lolos (tes 14 + build).** `dist/vendor/plus-jakarta/` 3 file |
| P5 | LCP ≤ 2,5 dtk | **TERBUKA — tidak bisa diukur tanpa browser.** Tidak ada angka LCP yang dikarang. Yang terukur: bundle 549 KB, 100 precache, tanpa hotlink |

## Batas jujur / celah terbuka (jangan ditutup-tutupi)

1. **Screenshot baseline + LCP nyata tidak bisa dilakukan tim ini** (tanpa browser, tanpa akun demo). QA gate R1–R4, V3–V4 (render), R6 (visual dark), F1/F4 (HP fisik) ditandai TERBUKA di atas. Butuh agen browser + akun demo berisi + akun baru, desktop+mobile, light+dark.
2. **B8 (+/− kalender)** butuh keputusan Liandi.
3. **Verifikasi HP fisik** masih butuh Liandi: hero di HP nyata, tap FAB, tema Mission Control, Presentation Mode, pil LIVE via JSONP.
4. **Tokenisasi parsial:** hanya token teks/semantik/radius/sentuh yang ditambah; ±110 literal hex di `styles.html` masih ada — bukan tokenisasi penuh.
5. **i18n parsial:** `msg()` di onboarding disatukan ke `t()`; `tAuth()` di `web/supabase-auth-ui.js` TIDAK disatukan di pass ini. Aria-label wadah chip kategori masih hardcode Indonesia ("Kategori terakhir dipakai", tanpa kunci).
6. **Net worth vs periode lalu tidak bisa dihitung** (tanpa riwayat net worth); "waktu update harga" tidak ditampilkan (tanpa sumber harga terverifikasi).
7. **6 tes 5.2\* gagal di lingkungan ini** (esbuild hilang; `npm ci` EPERM chown di VM) — dibuktikan baseline origin/main; pembuktian akhir menunggu CI di PR.
8. **Snapshot Kantor Paijo akan basi setelah merge ini** (AGENTS.md: wajib diperbarui tiap merge) — PR ini DILARANG menyentuh Kantor Paijo (lingkup tugas); pemutakhiran snapshot harus dikerjakan pemilik Kantor Paijo setelah merge.

## Verifikasi build (30 Nov ~17:20 WIB, setelah perbaikan terakhir)

- `npm run build:css` + `node build.mjs`: OK (peringatan esbuild hilang — build tanpa minifikasi, sama seperti baseline).
- `dist/version.json`: v3.20.34 / versionCode 3020034 / `releaseId` 2026-11-30-v3.20.34 / judul rilis "Update v3.20.34: Dashboard Modern Fintech Premium — Forest Jadi Default Baru".
- `dist/index.html` **549 KB** (sama dengan angka di README + kartu rilis v3.20.34); SW precache 35 vendor + 59 app (+6 shell = 100); `dist/vendor/plus-jakarta/` berisi `plus-jakarta-sans-latin-wght-normal.woff2` + `plus-jakarta.css` + `OFL.txt`; 0 hotlink `src="https…"`/`href="https…"` di `dist/index.html`.
- `npm run check:syntax`: lolos (127 JS/MJS, 14 TS, 3 inline HTML).
- Suite penuh: **WIB 812/818** (6 gagal 5.2\* lingkungan) dan **UTC 812/818** (6 gagal yang sama) — identik.
- `git fetch` 30 Nov ~17:20 WIB: `origin/main` tetap `f7ce121` (v3.20.33), tidak ada PR terbuka — v3.20.34 + audit-061 sah untuk PR ini.

## Change log FINAL per file

Lihat tabel § Cakupan (per file, apa yang berubah) + § Kamus i18n (108 kunci) + § Tes (15 tes baru + 11 perbaikan tes lama + 1 bug NaN yang ditemukan saat pengujian). Ringkasnya: 50 file diubah (+1537/−295) + 4 file/grup baru + dokumen ini; satu-satunya perubahan perilaku yang disengaja di luar tampilan: migrasi preferensi tema (legacy `''` → Indigo), flag wizard B3 (ditulis setelah selesai), status kartu mulai A5 (dari data, bukan ketukan), cap histori 50 + tampil-semua, pil offline "Tersinkron", dan default Dompet Utama di form. Semua perubahan lain adalah tampilan, kontras, atau kamus.
