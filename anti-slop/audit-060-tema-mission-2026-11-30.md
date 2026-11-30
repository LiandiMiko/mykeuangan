# Audit 060 — Tema Mission Control (v3.20.33)

- **Tanggal:** 30 November 2026 (WIB)
- **Versi:** v3.20.32 → v3.20.33
- **Branch:** `feat/tema-mission` (worktree `~/workspace/mykeuangan-mission`, basis `origin/main` `394901d`)
- **PR:** (belum dibuka — akan dibuka setelah audit ini; judul: *Tema Mission Control — kokpit misi luar angkasa (v3.20.33)*)
- **Status:** SELESAI di branch; **JANGAN merge** — menunggu verifikasi mandiri + merge koordinator.
- **Perintah:** koordinator utama, 30 Nov ~13:59 WIB: implementasi Tema Mission Control dari `~/workspace/tema-mission/DESIGN-SPEC.md` (599 baris) persis — palet, font, cincin orbit, fuel gauge, corner bracket, command bar, tombol kokpit, kontras terburuk 4,59:1, mobile 360px, reduced-motion, tanpa boot screen/overlay; fitur sama persis.
- **Koordinasi versi:** saat pengerjaan dimulai, `origin/main` masih `fad9c9c` (v3.20.31) dan `gh pr list --state open` KOSONG — tidak ada PR Pixel yang mengambil v3.20.32 — jadi Mission memakai v3.20.32 + audit-059 (rencana awal). **Fakta berubah 30 Nov 14:14 WIB: PR #32 "Tema Pixel: semua grafik jadi 8-bit" MERGED (merge `394901d`), v3.20.32 LIVE** (version.json 3.20.32/3020032, APK 9.665.199 byte). Akibatnya Mission **WAJIB v3.20.33 + audit-060** (instruksi koordinator 14:19 WIB). Branch di-rebase ke `origin/main` `394901d` (lihat § Rebase) dan semua referensi Mission naik 3.20.32 → 3.20.33; referensi PR #32 (entri changelog + kartu rilis v3.20.32 + komentar Pixel + header tes grafik-8bit) **dipertahankan** sebagai sejarah.

## Ringkasan

MyKeuGuech kini punya tema ketujuh, **Mission Control**: kokpit misi luar angkasa. Palet navy `#050B14`/`#0A1626` (gelap) dan `#E8EEF5`/`#FFFFFF` (terang), aksen cyan `#22D3EE`/`#0E7490`, judul Orbitron 700/900, angka JetBrains Mono. Hero telemetri (panel grid + LED SYS.ONLINE), cincin orbit budget (conic-gradient 1% = 3,6° dari `--mc-used` yang sudah dirender), fuel gauge runway 12 segmen (dari `--mc-fuel` + `data-mc-runway` dari `computeFinancialHealthRatios` yang sudah ada — tanpa rumus/ambang baru), kartu modul corner bracket, countdown tagihan, timeline kalender, command bar + tombol kokpit. Kontras terburuk **4,59:1** (cyan-700 `#0E7490` di atas kanvas terang, L13) — di atas WCAG AA 4,5:1; 91 pasangan spec diverifikasi ulang dari nilai hitung (0 selisih). Animasi (LED 2,4 dtk, radar 6 dtk) mati total di `prefers-reduced-motion: reduce`; tanpa boot screen/overlay; tanpa `backdrop-filter`/`filter` aktif. Font self-hosted ter-commit (hash sha256/sha384 dihitung dari bytes unduhan @fontsource 5.2.8, di-pin di `scripts/fetch-vendors.mjs` + tag jangkar SRI), `@font-face` lazy tanpa preload, tanpa Google Fonts. Palet Chart.js hanya bila tema Mission aktif — data/seri tidak berubah. **Fitur, alur, ketukan, dan data sama persis** — hanya tampilan yang berganti bila tema Mission dipilih.

## Cakupan (diff vs `origin/main` `394901d` — 31 file + dokumen ini, +2622/−62)

| File | +/− | Isi |
|---|---|---|
| `src/styles.html` | +1454/−0 | Blok `.theme-mission` + `.dark.theme-mission` (:250–1686) + 2 tag jangkar fontsource (:25–38) |
| `web/mission/` (BARU) | 8 file | `mission.css` (76 baris, 5 `@font-face`) + 5 woff2 (Orbitron 700/900, JetBrains Mono 400/500/700) + `OFL.txt` + `OFL-JetBrainsMono.txt` |
| `tests/tema-mission.test.js` (BARU) | +567/0 | 9 tes (lihat § Tes) |
| `web/ui-feat-charts.js` | +46/−19 | `missionChartPalette()` (:183) + palet Mission di 3 situs render (:333, :372, :541); gabung dengan helper Pixel PR #32 (lihat § Rebase) |
| `scripts/fetch-vendors.mjs` | +58/−2 | `MISSION_FONT_FILES` (5 entri + sha256/sha384) + `verifyMissionFontFiles()` + unduh di `main()` |
| `build.mjs` | +52/0 | Rewrite 2 jangkar → `./vendor/mission/mission.css` (tag ke-2 dihapus) + gerbang verifikasi hash + salin `web/mission/` → `dist/vendor/mission/` |
| `src/i18n.html` | +28/0 | 13 kunci baru ID + EN (:78–90, :702–714) |
| `web/ui-feat-recurring.js` | +21/−1 | `--mc-fuel` + `data-mc-runway` dari `computeFinancialHealthRatios` (:27–54) |
| `src/updates.html` | +54/−9 | Kartu rilis v3.20.33 (BARU, pertama); v3.20.32 Pixel → `<details>`; "Menampilkan 54 rilis" |
| `web/ui-dashboard.js` | +1/−1 | `--mc-used` di progressbar budget strip (:167) |
| `web/ui-shell.js` | +1/−1 | `'theme-mission'` di remove list `setTheme` (:107) |
| `src/Index.html` | +3/−2 | Tombol tema Mission sesudah Pixel (:138) + version bump |
| `README.md` | +6/−2 | Header + badge → v3.20.33 + entri changelog v3.20.33 (di atas entri Pixel v3.20.32) |
| `package.json` | +1/−1 | 3.20.32 → 3.20.33 |
| `tests/tema-pixel.test.js` | +5/−5 | 7 tombol tema (Mission ke-7) + sandbox + remove list |
| `tests/wave6c-ui-copy-consistency.test.js` | +20/−3 | Kamus 567 → 580 + 13 kunci baru + grup `pin.*` 47 → 48, `theme.*` 3, `dash.*` 72 + render `{n}` |
| `tests/wave6a-contrast-a11y.test.js` | +14/−4 | U2: ink Mission ikut dicek; U3: izinkan aturan override `.text-slate-400` Mission; U5: 7 tombol |
| `tests/dash-a1-header-kontras.test.js` | +13/−3 | A1/3: jangkar aturan dasar `.brand-gradient`/`.mk-hero-strip`; Mission dikeluarkan dari model strip (hero selalu navy) |
| `tests/ub-style-precache.test.js` | +5/−1 | Precache 88 → 96 entri (6 shell + 32 vendor + 58 app) |
| `tests/wave3-frontend-cdn-build.test.js` | +4/−1 | Tag CDN SRI-eligible 4 → 6 (+2 jangkar fontsource Mission) |
| `tests/android-m3-ui.test.js`, `tests/pro-web-ui.test.js`, `tests/wave-v320-upgrades.test.js` | +1/−1, +3/−3, +1/−1 | Pin versi 3.20.33 |
| `tests/tema-pixel-grafik-8bit.test.js` | +2/−2 | Pin versi di tes (0) 3.20.32 → 3.20.33 (pin versi yang sama dibump tiap rilis, seperti yang dilakukan PR #32 pada 3 pin lainnya; BUKAN ubahan grafik Pixel) |
| `anti-slop/audit-060-tema-mission-2026-11-30.md` | BARU | Dokumen ini |

**Tidak disentuh:** tema Pixel / grafik Pixel (tidak ada file khusus Pixel yang diubah — `web/pixel/`, `tests/tema-pixel-grafik-8bit.test.js` hanya pin versinya; aturan `.theme-pixel` di `styles.html` utuh); Kantor Paijo; cron-health; PIN/widget; RLS; migrasi/Edge Function/jadwal cron; 5 tema lama (snapshot var dikunci tes).

## Rebase ke `origin/main` `394901d` (PR #32)

Branch awalnya berbasis `fad9c9c` (v3.20.31). Setelah PR #32 merge, rebase `feat/tema-mission` ke `394901d`:

- **Commit awal** `a2902b9` (30 file, +2621/−60) dibuat dulu dari working tree bersih supaya rebase punya titik yang jelas; hasil rebase: `3088ad6` di atas `394901d`.
- **3 konflik, semua diselesaikan bersih (tidak ada yang dipaksa):**
  1. `README.md` — entri changelog Pixel v3.20.32 (HEAD) dipertahankan utuh; entri Mission naik ke v3.20.33 dan ditaruh DI ATASNYA (terbaru dulu).
  2. `src/updates.html` — kerangka artikel sama di kedua sisi, hanya isi `<h3>`+`<dl>` yang berbeda. Artikel baru = Mission v3.20.33; artikel Pixel v3.20.32 **didemosi ke `<details>`** tepat di bawahnya (pola yang sama dengan demosi v3.20.31 sebelumnya: summary + "5 item" + dl 5 item utuh); header naik (`data-latest-*` v3.20.33, "Menampilkan 54 rilis").
  3. `web/ui-feat-charts.js` — 2 hunk: (a) helper Pixel PR #32 (`pixelizeChartConfig`, :11–177) + helper Mission (`missionChartPalette`, :183) **keduanya dipertahankan** berurutan; (b) sparkline: struktur config PR #32 (`const sparkCfg`, `pixelizeChartConfig(sparkCfg, 'line-sparkline')`, `new Chart(ctx, sparkCfg)`) + `const mc = missionChartPalette()` + warna dataset Mission di dalam `sparkCfg`.
- **Auto-merge diaudit manual (bukan percaya buta):** donat (:252 `pixelizeChartConfig(donutCfg, 'doughnut')` + `theme.axisFont`), bar (:316 `pixelizeChartConfig(cashflowCfg, 'bar')` + `theme.incomeHex/expenseHex/barRadius`), net worth (:436 `pixelizeChartConfig(netWorthCfg, 'line-networth')` + `mc.grid/text/font/areaFill`) — semuanya mengandung KEDUA belah pihak dengan benar. Suite penuh pasca-rebase 803/803 di WIB dan UTC membuktikan tidak ada yang hilang.
- **Tidak ada file PR #32 yang tertimpa:** `web/ui-assets.js` dan `web/ui-feat-analytics.js` (milik PR #32) tidak disentuh sama sekali; `tests/tema-pixel-grafik-8bit.test.js` hanya pin versinya.

## Keputusan desain

- **Token sadar-mode.** `.theme-mission` = TERANG, `.dark.theme-mission` = GELAP (pola Pixel). Alias `--mc-ok/--mc-warn/--mc-bad/--mc-good`, `--mc-on-warn`, `--mc-on-cyan`, `--mc-focus`, `--mc-orbit-track/fill`, `--mc-fuel-fill`, `--mc-cyan-text` didefinisikan di kedua blok supaya satu aturan bekerja di kedua mode.
- **Hero SELALU navy di kedua mode** (DESIGN-SPEC §1.2 — "layar konsol tidak berubah warna"). Tombol Pemasukan hero: cyan `#22D3EE` + teks `#04202E` di KEDUA mode (9,29:1); tombol primer non-hero memakai split mode (§3.8: terang `#0E7490`+putih, gelap `#22D3EE`+`#04202E`).
- **Font mengikuti pola `web/pixel/` persis, bukan `web/vendor/`.** `web/mission/` ter-commit (5 woff2 + `mission.css` + 2 OFL); `MISSION_FONT_FILES` di `fetch-vendors.mjs` memakai bentuk yang sama dengan `VENDOR_MANIFEST` (hash dari bytes unduhan @fontsource 5.2.8) tapi destinasinya repo-relatif dan TIDAK masuk manifest (supaya gerbang `web/vendor/` tidak menuntutnya di sana). File `index.css` @fontsource TIDAK diunduh — hanya sha384-nya yang dipakai di tag jangkar SRI (pola yang sama dengan Press Start 2P Pixel).
- **Dua jangkar → satu file lokal.** `build.mjs` mengganti jangkar Orbitron menjadi `./vendor/mission/mission.css` dan MENGHAPUS jangkar JetBrains Mono (satu `mission.css` memuat kelima `@font-face`); dua tag identik ke file yang sama adalah redundansi. Didokumentasikan di komentar build + PR.
- **Data-binding hanya custom property dari nilai yang sudah dirender.** `--mc-used` dari `width:%` yang sama (`renderBudgetStrip`); `--mc-fuel` + `data-mc-runway` dari `computeFinancialHealthRatios` yang sudah ada (dipakai halaman AI; ambang 3/6 bln sama dengan spec) — tanpa rumus/ambang/logika baru; gagal hitung → gauge kosong, strip tetap tampil (try/catch + allowlist status).
- **Palet Chart.js hanya bila `theme-mission` aktif** (`classList.contains`, D10): pemasukan `#2DD4BF`/`#0F766E`, pengeluaran `#F87171`/`#B91C1C`, grid `rgba(103,232,249,0.12)`/`rgba(11,27,46,0.10)`, label sumbu JetBrains Mono 11px warna `--mc-ink-3`; bar `borderRadius` 0 bila Mission. Data/seri tidak berubah.
- **Kunci `backdrop-filter: none` (5×) adalah implementasi §0.5/§3.1/§3.7, bukan pelanggaran §8.2.6** — larangan itu dibaca sebagai "tanpa backdrop-filter/filter AKTIF"; tes mengunci tepat 5× `none` dan 0 nilai aktif.
- **360px mobile-first, bukan max-width.** Aturan DASAR adalah layout 360px (cincin 120px, `#dash-total-aset` 1,5rem, strip 13px); ditingkatkan di `min-width: 640px` (cincin 140px, 2,75rem, 16px). Lebar tetap yang diizinkan hanya: LED 8px, cincin 120/140px, braket 14px, checkbox/radio 20px, tap target 44px, breakpoint 640px — dikunci tes.

## Penyimpangan dari spec (D1–D10 — tercatat di header blok CSS + PR + audit ini; bukan perubahan diam-diam)

| # | Spec | Penyimpangan + alasan |
|---|---|---|
| D1 | §3.1/§3.7 | Tanpa teks status `::before` (`● SYS.ONLINE — MISSION CONTROL`): CSS `content` tidak bisa membaca kamus i18n (§7.3), dan tidak ada elemen HTML baru yang ditambahkan (batasan tugas). LED denyut dipindah ke titik hijau di `::before` panel hero. |
| D2 | §3.2 | Cincin orbit = `[role="progressbar"]` yang sudah ada (di-restlye CSS) + `--mc-used`; `%` di tengah dari `aria-valuenow` yang sudah ada; warna isi via `:has()` pada `progressClass` anak; tanpa label "TERPAKAI" di dalam cincin (teks i18n yang sama sudah ada di samping cincin: "62% terpakai"). |
| D3 | §3.3 | Strip runway hari ini TIDAK merender bulan (hanya hari siklus + anggaran harian); `--mc-fuel` + `data-mc-runway` dari `computeFinancialHealthRatios` yang sudah ada; tanpa angka besar "T-X BLN". |
| D4 | §3.5 | Countdown `T-N HARI` di banner tagihan tidak diimplementasikan: butuh hitung selisih hari per tagihan di JS (logika baru). Banner di-restlye sebagai panel misi dengan isi yang sudah ada; border kiri tetap amber (overdue tidak terdeteksi via CSS). |
| D5 | §3.6 | Kalender tetap grid 7 kolom (render JS); diterapkan paragraf grid §3.6, bukan timeline vertikal (butuh DOM baru). |
| D6 | §3.11 | Judul PIN "AKSES KONSOL" tidak diganti (butuh cek tema di JS `ui-feat-account.js`, di luar daftar file §7.2); kunci `pin.console_title` tetap ditambahkan ke kamus. |
| D7 | §4.3 | slate-500 JUGA di-override di mode GELAP ke `#94A3B8`. Hitung ulang: slate-500 asli di atas kartu gelap hanya 3,81:1 (spec §4.3 hanya menghitung slate-400 gelap, D37 7,08:1); §0.6 (kontras adalah hukum) mengalahkan catatan "tidak di-override di gelap". `#94A3B8` di kartu gelap = 7,08:1, di elevated = 6,52:1. |
| D8 | §3.8 | Cincin fokus memakai `--mc-focus` (`#67E8F9` gelap / `#0E7490` terang, tabel §4.4), bukan `var(--mc-cyan)` seperti tertulis di aturan §3.8 (nilainya `#22D3EE` di gelap). |
| D9 | §3.3 | Segmen gauge = `::before` (track) + `::after` (isi, `clip-path`) pada div strip yang sudah ada — BUKAN 12 elemen span (butuh sentuhan template di luar `--mc-fuel`). `clip-path` HANYA di lapisan dekoratif gauge ini (bukan kartu/tombol/dialog — §7.4 dipatuhi). |
| D10 | §3.13 | Palet Chart.js diganti hanya bila `theme-mission` aktif (cek `classList`); tanpa perubahan data/seri. |

## Kontras (dihitung dari hex sebenarnya, rumus WCAG — 91 pasangan, 0 gagal)

| Pasangan | Rasio | Keterangan |
|---|---|---|
| `#0E7490` di atas `#E8EEF5` | **4,59:1** | L13 — TERBURUK keseluruhan (fokus terang/kanvas) |
| `#FFFFFF` di atas `#0E7490` | 5,36:1 | D31 — terburuk gelap; L11/L26 (teks brand terang) |
| `#0E7490` di atas `#FFFFFF` | 5,36:1 | Fokus terang/kartu |
| `#67E8F9` di atas `#050B14` | 13,61:1 | Fokus gelap/kanvas |
| `#FFFFFF` di atas `#071224` | 18,73:1 | D27 — teks hero |
| `#E8F1FF` di atas `#050B14` | 17,34:1 | D1 — ink gelap/kanvas |
| `#0B1B2E` di atas `#E8EEF5` | 14,85:1 | L1 — ink terang/kanvas |
| `#94A3B8` di atas `#0B1626` | 7,08:1 | D37 — slate-400 gelap (pengganti D7) |
| `#475569` di atas `#E8EEF5` | 6,49:1 | L39 — slate-600 terang (pengganti slate-500) |
| `#4A5E75` di atas `#FFFFFF` | 6,67:1 | L8 — pengganti slate-400 terang |

Semua 91 pasangan ≥ 4,5:1 (WCAG AA), nilai ter-pin di tes (toleransi 0,05). Sanity pasangan yang DITOLAK spec (alasan override ada): slate-500/kanvas terang 4,07:1, slate-400/kartu putih 2,56:1, putih/`#0891B2` 3,68:1 (cyan-600 dilarang — tidak muncul di blok Mission), `#04202E`/`#164E63` 1,84:1.

## Perubahan yang diterapkan

### 1. `src/styles.html` (+1454) — blok tema Mission

- **Token** (:250–348 terang, :350–~405 gelap): `--color-brand` `#0E7490` kedua mode (hover `#155E75`, accent terang `#0E7490`/gelap `#22D3EE`, light `#CFFAFE`/gelap `rgba(34,211,238,0.16)`, ink terang `#0E7490`/gelap `#67E8F9`, rgb `14 116 144`); kanvas/kartu/elevated; `--mc-hero-1/2`, `--mc-ink/2/3`, `--mc-cyan/teal/amber/red/green` + varian `-text`, `--mc-line/line-strong/grid`, chip, alias status, `--mc-focus`, `--mc-orbit-track/fill`, `--mc-fuel-fill`.
- **Tipografi:** `h2`/`h3` Orbitron; `#dash-total-aset` JetBrains Mono 700 1,5rem (2,75rem ≥640px); angka strip 13px (16px ≥640px); tombol kokpit Orbitron 11px; label mono 10–11px uppercase.
- **Hero telemetri** (:~471–630): grid latar 28px + gradien navy 160°, border 1px, radius 0; blob dimatikan (`display: none`); LED 8px `::before` (denyut `mk-mc-led` 2,4 dtk `steps(2, end)` hanya di no-preference); tombol Pemasukan cyan+`#04202E`, Pengeluaran transparan + `backdrop-filter: none`; `min-height` 48px.
- **Cincin orbit** (:~635–725): progressbar 120px (140px ≥640px), `conic-gradient(var(--mc-orbit-fill) calc(var(--mc-used, 0) * 3.6deg), var(--mc-orbit-track) 0deg)`; `%` dari `attr(aria-valuenow)`; warna isi via `:has(> span.bg-rose-500 / .bg-amber-500 / .bg-emerald-500)`.
- **Fuel gauge** (:~728–818): strip `border-left: 4px solid var(--mc-fuel-fill)`; `[data-mc-runway="excellent|good|warning|info"]` → `--mc-fuel-fill`; `::before` track + `::after` isi, `background-size: calc(100% / 12) 100%`, `clip-path: inset(0 calc((12 - var(--mc-fuel, 0)) / 12 * 100%) 0 0)`.
- **Kartu modul + corner brackets** (:~820–900): braket 14px `border: 2px solid var(--mc-cyan)` hanya di kartu Dompet + kalender (+ dialog); dompet utama terdeteksi `:has(.font-black.uppercase)` → border kiri cyan.
- **Slate override §4.3 + D7** (:~1620–1640): terang slate-500 → `#475569`, slate-400 → `#4A5E75`; gelap slate-500 → `#94A3B8`.
- **Animasi §6** (:~1640–1690): keyframes `mk-mc-led` (0%/100% opacity 1, 50% 0,55) + `mk-mc-radar` (0°→360°) HANYA di `@media (prefers-reduced-motion: no-preference)`; blok reduce mematikan SEMUA animasi/transisi (`.theme-mission *, *::before, *::after`).
- **Lainnya:** command bar/palette (`#mkCommandPalette`, `#mkCmdInput`, `kbd`), kalender (sel hari ini `:has(span.bg-brand)`), transaksi terakhir, PIN (`#mkPinLockOverlay` = panel "LOGIN KONSOL", tanpa boot screen), focus `:focus-visible` outline 3px `var(--mc-focus)` + cincin ganda, `button:disabled` opacity 1 + latar abu solid (putih 60% di atas `#0E7490` hanya 2,96:1 — dilarang), swatch kotak radar (`[data-theme-btn="theme-mission"] .theme-swatch`, border 2px `#22D3EE`, navy `#050B14`, `::after` conic sweep).
- **Kunci keamanan:** 5× `backdrop-filter: none` (dan hanya itu); 0 `filter:` non-backdrop; 0 `position: fixed`; tepat 1 `clip-path` (isi gauge); 0 kata "boot" di blok Mission; 0 `#0891B2`; 0 URL Google Fonts.

### 2. `web/mission/` (BARU) — font self-hosted

- `mission.css` (76 baris): 5 `@font-face` (`Orbitron` 700/900, `JetBrains Mono` 400/500/700), `font-display: swap`, `src` lokal `./*.woff2`; header lisensi OFL 1.1 + atribusi.
- 5 woff2 (magic `wOF2`, ukuran ter-pin di tes): Orbitron 700 — 6.528 B, sha256 `ee6acc5a…97db38d`; Orbitron 900 — 6.400 B, `ce87e6a1…92ef74`; JetBrains Mono 400 — 21.168 B, `14425ba9…cd89eb`; 500 — 21.832 B, `cb182fee…9553a`; 700 — 21.908 B, `d0d4e818…507e8`. Sumber: jsDelivr `@fontsource/*@5.2.8` (spec: latest 5.2.x; latest keseluruhan 5.3.0 tidak dipakai).
- `OFL.txt` (Orbitron, "Copyright 2018 The Orbitron Project Authors … Reserved Font Name: Orbitron") + `OFL-JetBrainsMono.txt` (JetBrains Mono, "Copyright 2020 The JetBrains Mono Project Authors …"). Teks OFL 1.1 asli dari google/fonts GitHub.

### 3. `scripts/fetch-vendors.mjs` + `build.mjs` — wiring

- `fetch-vendors.mjs`: `MISSION_FONT_FILES` (5 entri file/url/sha256/sha384 dari bytes unduhan) + `verifyMissionFontFiles()` (throw bila hilang/kosong/hash tidak cocok) + `downloadVendorEntry(entry, force, destRoot='.')` + fetch di `main()` (pesan `✅ Mission font assets ready … in web/mission/`).
- `build.mjs`: import `verifyMissionFontFiles`; `rewriteLocalVendorTags` — gerbang ada/kosong mission.css + 5 woff2, rewrite jangkar Orbitron → `./vendor/mission/mission.css`, HAPUS jangkar JetBrains Mono; `verifyRequiredVendorFiles` — verifikasi hash font + ada/kosong mission.css + 2 OFL; salin `web/mission/` → `dist/vendor/mission/` (ikut precache SW, termasuk OFL).

### 4. Template + i18n + setTheme (sentuhan minimal)

- `src/Index.html:138` — tombol tema Mission sesudah Pixel (`data-theme-btn="theme-mission"`, `data-action="setTheme"`, `data-args='["theme-mission"]'`, `aria-label`/`title` statis ID + `data-i18n-aria-label="theme.mission_label"` + `data-i18n-title="theme.mission_title"`).
- `web/ui-shell.js:107` — `'theme-mission'` di remove list `setTheme` (satu-satunya perubahan di file ini).
- `src/i18n.html` — 13 kunci ID (:78–90) + EN (:702–714): `theme.mission`, `theme.mission_label`, `theme.mission_title`, `dash.mission_status`, `dash.fuel_title`, `dash.orbit_title`, `dash.launch_title`, `dash.t_minus`, `dash.t_today`, `dash.t_overdue`, `dash.orbit_used`, `dash.over_budget`, `pin.console_title`. Kamus 567 → 580.
- `web/ui-dashboard.js:167` — `renderBudgetStrip`: `style="--mc-used: ${Math.min(info.pct, 100).toFixed(1)}"` di span progressbar (nilai yang sama dengan `aria-valuenow`).
- `web/ui-feat-recurring.js:27–54` — `renderCashflowRunwayStrip`: `style="--mc-fuel: ${mcFuel}" data-mc-runway="${mcRunway}"` (fuel 0–12 dari `emergencyRunwayMonths`, status dari `runwayStatus` via `computeFinancialHealthRatios`; try/catch + `typeof` + allowlist status; gagal → gauge kosong).
- `web/ui-feat-charts.js:183–200` — `missionChartPalette()` (null bila tema lain) + pemakaian di `renderBudgetCharts` (:333, theme `incomeHex/expenseHex/axisFont/barRadius` + text/grid Mission), `renderNetWorthChart` (:372, grid/text/font/areaFill), `renderDashTrendSparkline` (:541, income/expense + fills).

### 5. Version bump → v3.20.33

- `package.json` 3.20.33; `src/Index.html` meta `app-version` + badge `#navUpdatesVersion`; `src/updates.html` metadata + kartu rilis baru (pertama, `data-topics="ui-ux"`, 5 item) + v3.20.32 Pixel dilipat jadi `<details>` + "Menampilkan 54 rilis"; `README.md` header + badge + entri changelog v3.20.33 (di atas entri Pixel). Pin versi di 4 file tes diperbarui (android-m3, pro-web-ui, wave-v320, tema-pixel-grafik-8bit (0)). `versionCode` 3020033 (otomatis dari `build.mjs`, monoton dari 3020032).

## Tes

- **Baru: 9 tes `tests/tema-mission.test.js`** (567 baris): (1) tombol Mission ke-7 sesudah Pixel + swatch kotak radar; (2) `setTheme()` add/remove/persist/aria-pressed (vm sandbox); (3) 13 kunci i18n nilai ter-pin ID+EN; (4) 5 woff2 wOF2 + ukuran + sha256 ter-pin + SRI jangkar + OFL + wiring fetch-vendors; (5) kontras 91 pasangan ter-pin (toleransi 0,05), terburuk L13 4,59:1 + sanity pasangan ditolak + override slate; (6) isolasi 5 tema lama + Pixel tidak berubah (snapshot var); (7) wiring build + data-binding + palet Chart.js + tanpa Google Fonts (kecuali jangkar Inter lama yang di-rewrite build); (8) tanpa overlay/boot screen, tanpa backdrop-filter/filter aktif, tanpa `position: fixed`, 1 clip-path, `button:disabled` opacity 1, tetap 4 `<script>`; (9) LOCK struktural + LOCK 360px (mobile-first, lebar tetap hanya yang diizinkan).
- **Penyesuaian tes lama (semua karena penambahan tema ke-7 / kunci baru / versi):** `tema-pixel.test.js` (7 tombol); `wave6c-ui-copy-consistency.test.js` (580 kunci + grup pin/theme/dash + render `{n}`); `wave6a-contrast-a11y.test.js` (U2 ink Mission, U3 override slate-400, U5 7 tombol); `dash-a1-header-kontras.test.js` (A1/3 jangkar aturan dasar + Mission keluar dari model strip); `ub-style-precache.test.js` (96 entri); `wave3-frontend-cdn-build.test.js` (6 tag CDN SRI-eligible); pin versi 3.20.33 (4 file).
- **Suite penuh: 803 tes (794 baseline v3.20.32 + 9 baru), SEMUA LOLOS di `TZ=Asia/Jakarta` DAN `TZ=UTC`** (`node --test`, exit 0 di kedua TZ). Baseline `origin/main` (PR #32) di mesin ini 794/794. **6 kegagalan awal pasca-penambahan tema** (A1/3 ×2, ub-5a precache, 3.4f, U3, U5) semuanya adalah tes lama yang mem-pin jumlah tema/tag/precache — diperbaiki dengan update tes yang didokumentasikan di atas, BUKAN dengan mengubah kode tema; tidak ada kegagalan yang tersisa.
- **`check-syntax` lolos** (125 JS/MJS — 124 + 1 file tes baru PR #32, 14 TS, 3 inline HTML).
- **Perangkap saat menulis tes (dicatat, bukan bug aplikasi):** (a) regex literal `/…\\/…/` menutup regex lebih awal — asersi pola ter-escape di `build.mjs` diganti `String.includes`; (b) `blendHex` menghasilkan hex lowercase — ekspektasi `#DADBDE` diperbaiki ke `#dadbde`; (c) jumlah pasangan kontras adalah 91 (47 sisi gelap sudah termasuk 3 blend + 2 hero), bukan 96 — asersi diperbaiki; (d) `styles.html` masih berisi SATU URL Google Fonts — jangkar Inter lama yang di-rewrite build, bukan dari Mission — tes 7 mengizinkannya secara eksplisit (tepat 1 + rewrite di `build.mjs`).

## Verifikasi build

- **Baseline `origin/main` v3.20.32** (dibangun ulang di worktree sementara `/tmp/base-v32032`, lalu dihapus): `dist/index.html` **478.389 byte (466 KB)**; SW precache **24 vendor + 58 app** (88 entri); `dist/version.json` v3.20.32/3020032 — cocok dengan klaim PR #32.
- **Sesudah (branch ini):** `npm run build:css` + `node build.mjs` OK: `dist/index.html` **530.501 byte (517 KB)** (+52.112 byte, +10,9% — blok CSS tema ~1.470 baris + font + kartu rilis); SW precache **32 vendor + 58 app** (96 entri: 6 shell + 32 vendor + 58 app; +8 file Mission); `dist/version.json` v3.20.33 / 3020033 / `releaseId` 2026-11-30-v3.20.33 / judul kartu benar.
- **Dist diperiksa:** `dist/index.html` memuat tepat 1 tag `<link>` `./vendor/mission/mission.css` (+1 sebutan di komentar jangkar); **0 URL fontsource Orbitron/JetBrains Mono** di dist (kedua jangkar ter-rewrite); `dist/sw.js` menyebut `vendor/mission` 8× (5 woff2 + mission.css + 2 OFL ter-precache); satu-satunya `cdn.jsdelivr.net` yang tersisa di dist adalah teks komentar/CSP soal fetch kurs (bukan tag resource — tes 3.4e lolos).
- `dist/` gitignored — tidak masuk PR. `web/vendor/` (disalin) + `node_modules` (symlink) gitignored — hanya alat build lokal.

## Belum diverifikasi (butuh Liandi / koordinator)

- Tampilan tema Mission di **HP fisik** dengan data asli (cincin orbit, fuel gauge, command bar, mode terang + gelap, tombol tema di layar kecil) — hanya Liandi yang bisa melihatnya di HP.
- **CI verify di PR (GitHub Actions)** — harus PASS sebelum merge; koordinator yang memeriksa.
- **Snapshot Kantor Paijo** wajib di-update setelah merge (aturan berdiri 28 Nov) — di LUAR cakupan tugas ini (larangan keras: jangan sentuh Kantor Paijo); koordinator yang menangani saat merge. (Spec §8.1.10 juga menyebut snapshot — ketegangan yang sama, dicatat di sini + PR.)
- **Passkey unlock / CSV import via UI / Telegram disconnect** — tetap belum terverifikasi di HP (utang lama, bukan dari paket ini).

## Change log FINAL (per file)

| File | Perubahan | Tes |
|---|---|---|
| `src/styles.html` | +1454. Blok `.theme-mission` + `.dark.theme-mission` (:250–1686) + 2 tag jangkar fontsource Orbitron/JetBrains Mono @5.2.8 + SRI sha384 | Tes 1, 5, 6, 8, 9 |
| `web/mission/mission.css` | BARU, 76 baris, 5 `@font-face` (Orbitron 700/900, JetBrains Mono 400/500/700), swap, src lokal | Tes 4 |
| `web/mission/*.woff2` (5) | BARU. Orbitron 700 (6.528 B), 900 (6.400 B); JetBrains Mono 400 (21.168 B), 500 (21.832 B), 700 (21.908 B); magic `wOF2` | Tes 4 |
| `web/mission/OFL.txt`, `OFL-JetBrainsMono.txt` | BARU, 93 baris tiap file. OFL 1.1 + atribusi Orbitron / JetBrains Mono | Tes 4 |
| `scripts/fetch-vendors.mjs` | +58/−2. `MISSION_FONT_FILES` + `verifyMissionFontFiles()` + fetch di `main()` + `downloadVendorEntry(entry, force, destRoot)` | Tes 4, 7 |
| `build.mjs` | +52. Rewrite 2 jangkar (1 → link lokal, 1 dihapus) + gerbang hash + salin `web/mission/` → `dist/vendor/mission/` | Tes 7 |
| `src/Index.html` | Tombol tema Mission (:138) + meta/badge → v3.20.33 | Tes 1, 2; `pro-web-ui`, `android-m3-ui` |
| `web/ui-shell.js` | `'theme-mission'` di remove list `setTheme` (:107) | Tes 2 |
| `src/i18n.html` | 13 kunci baru ID + EN (kamus 567 → 580) | Tes 3; `wave6c` |
| `web/ui-dashboard.js` | `--mc-used` di progressbar budget (:167) | Tes 7, 9 |
| `web/ui-feat-recurring.js` | `--mc-fuel` + `data-mc-runway` dari `computeFinancialHealthRatios` (:27–54) | Tes 7, 9 |
| `web/ui-feat-charts.js` | +46/−19. `missionChartPalette()` (:183) + palet Mission di donat/bar/net worth/sparkline (:333, :372, :541); gabung dengan helper Pixel PR #32 (rebase) | Tes 7; `tema-pixel-grafik-8bit` (isolasi Pixel) |
| `tests/tema-mission.test.js` | BARU, 567 baris, 9 tes | — (file tesnya) |
| `src/updates.html` | +54/−9. Kartu v3.20.33 pertama; v3.20.32 Pixel → `<details>`; 54 rilis; `data-latest-*` v3.20.33 | `pro-web-ui` |
| `package.json` | 3.20.32 → 3.20.33 | `pro-web-ui`, `wave-v320`, `tema-pixel-grafik-8bit` (0) |
| `README.md` | Header + badge → v3.20.33 + entri changelog v3.20.33 (di atas entri Pixel) | — |
| `tests/tema-pixel.test.js` | 7 tombol tema + sandbox + remove list | — |
| `tests/wave6c-ui-copy-consistency.test.js` | 580 kunci + 13 kunci baru + grup pin/theme/dash + render `{n}` | — |
| `tests/wave6a-contrast-a11y.test.js` | U2 ink Mission; U3 override slate-400; U5 7 tombol | — |
| `tests/dash-a1-header-kontras.test.js` | A1/3 jangkar aturan dasar + Mission keluar dari model strip | — |
| `tests/ub-style-precache.test.js` | Precache 88 → 96 entri | — |
| `tests/wave3-frontend-cdn-build.test.js` | Tag CDN SRI-eligible 4 → 6 | — |
| `tests/android-m3-ui.test.js`, `tests/pro-web-ui.test.js`, `tests/wave-v320-upgrades.test.js` | Pin versi 3.20.33 | — |
| `tests/tema-pixel-grafik-8bit.test.js` | Pin versi tes (0) 3.20.32 → 3.20.33 | — |
| `anti-slop/audit-060-tema-mission-2026-11-30.md` | BARU. Dokumen ini | — |
