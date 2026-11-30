# Audit 059 — Tema Pixel: semua grafik jadi 8-bit (v3.20.32)

- **Tanggal:** 30 November 2026 (WIB)
- **Versi:** v3.20.31 → v3.20.32
- **Branch:** `feat/pixel-grafik-8bit` (worktree `~/workspace/mykeuangan-pixel-8bit`, basis `origin/main` `fad9c9c`)
- **PR:** [#32](https://github.com/LiandiMiko/mykeuangan/pull/32) — *Tema Pixel: semua grafik jadi 8-bit (v3.20.32)*, commit `7c6ef66`
- **Status:** SELESAI di branch; **JANGAN merge** — menunggu verifikasi mandiri + merge koordinator.
- **Perintah:** Liandi, 30 Nov ~13:57 WIB: "di bagian yg tema pixel itu ya grafiknya ubah ke 8bit harus totalitas kalo bikin tema" + "semua lah harus sesuai".
- **Koordinasi versi:** saat pengerjaan TIDAK ADA PR terbuka (cek `gh pr list --state open` 13:58 WIB dan diulang sebelum version bump — tetap kosong; Mission Control belum membuka PR), jadi v3.20.32 + audit-059 diambil paket ini. `origin/main` tetap `fad9c9c` (v3.20.31) selama pengerjaan.

## Ringkasan

Tema Pixel (Game Boy) sudah total di v3.20.28 (PR #28) — KECUALI grafik. Lima grafik Chart.js tetap halus/modern walau tema Pixel aktif: garis bezier, gradien, titik bulat, bar membulat, tooltip membulat, font Inter. Paket ini menutup celah itu dengan satu helper terpusat `pixelizeChartConfig(config, kind)` di `web/ui-feat-charts.js`: kelima grafik Chart.js + bar alokasi DOM kini 8-bit bila `.theme-pixel` aktif, dan TIDAK BERUBAH bila tema lain aktif (dibuktikan tes isolasi + tes render nyata). Hanya presentasi — data, skala, angka, logika, jumlah ketukan, dan i18n tidak berubah. Tanpa library grafik baru, tanpa font baru (font Pixel yang sudah self-hosted), Chart.js tetap lazy-load. Kontras teks grafik terburuk **6,02:1** (tooltip `#9bbc0f` di atas `#0f380f`) — lolos WCAG AA di kedua mode Pixel.

## Cakupan (diff vs `origin/main` — 13 file, +1076/−35)

| File | +/− | Isi |
|---|---|---|
| `web/ui-feat-charts.js` | +187/−9 | Helper terpusat Pixel 8-bit (`isPixelTheme`, `pixelChartColors`, `pixelizeChartConfig`, :53–177) + 4 situs `new Chart` direstruktur jadi config → pixelize → `new Chart` |
| `web/ui-assets.js` | +6/−1 | `renderPortfolioChart` mem-pixelize config sebelum `new Chart` (:143–144) |
| `web/ui-feat-analytics.js` | +19/−2 | `renderAssetAllocation` memetakan segmen ke palet Game Boy bila Pixel (:165–182) |
| `src/styles.html` | +21/−4 | Komentar usang grafik diperbarui + aturan alokasi DOM di bawah `.theme-pixel` |
| `tests/tema-pixel-grafik-8bit.test.js` | +634/0 (BARU) | 18 tes |
| `src/updates.html` | +54/−9 | Kartu rilis v3.20.32 (BARU, pertama); v3.20.31 → `<details>`; "53 rilis" |
| `tests/pro-web-ui.test.js` | +3/−3 | Pin versi 3.20.32 (nav, latest-release, pkg) |
| `tests/android-m3-ui.test.js` | +1/−1 | Pin meta 3.20.32 |
| `tests/wave-v320-upgrades.test.js` | +1/−1 | Pin pkg 3.20.32 |
| `package.json`, `src/Index.html`, `README.md` | +14/−6 | Version bump 3.20.32 (README: header + badge + entri changelog) |
| `anti-slop/audit-059-tema-pixel-grafik-8bit-2026-11-30.md` | BARU | Dokumen ini |

**Tidak disentuh:** Mission Control (tidak ada file-nya yang diubah — paket ini tidak menyentuh apa pun di luar daftar di atas); `web/lazy-vendors.js` (Chart.js tetap lazy-load, tanpa perubahan); `web/pixel/pixel.css` (tidak ada font baru — tetap tepat 2 `@font-face`); `build.mjs` (tidak ada modul baru — helper tinggal di file yang sudah terdaftar); `src/i18n.html` (tidak ada kunci i18n baru — kamus tetap 567); semua migrasi/Edge Function/jadwal cron.

## Inventaris grafik (audit ulang dengan grep — bukan percaya buta)

Grep `new Chart` / `ensureChart` / `<canvas` di `origin/main` + verifikasi ulang di branch ini:

| # | Grafik | Lokasi | Jenis | Diubah |
|---|---|---|---|---|
| 1 | Donat kategori pengeluaran | `web/ui-feat-charts.js:235` (`renderCategoryDonutChart`, canvas `#budgetCategoryChart` di `src/budgeting.html:91`) | Chart.js doughnut | Ya — `pixelizeChartConfig(donutCfg, 'doughnut')` :234 |
| 2 | Bar arus kas 6 bulan | `web/ui-feat-charts.js:299` (`renderCashflowBarChart`, `#budgetCashflowChart`, `src/budgeting.html:103`) | Chart.js bar | Ya — `'bar'` :298 |
| 3 | Line kekayaan bersih 6 siklus | `web/ui-feat-charts.js:411` (`renderNetWorthChart`, `#netWorthChart`, `src/aset.html:77`) | Chart.js line | Ya — `'line-networth'` :410 |
| 4 | Sparkline tren 6 siklus dashboard | `web/ui-feat-charts.js:564` (`renderDashTrendSparkline`, `#dashTrendChart`, `src/dashboard.html:175`) | Chart.js line (2 dataset, sumbu sembunyi) | Ya — `'line-sparkline'` :563 |
| 5 | Line portfolio 30 hari | `web/ui-assets.js:144` (`renderPortfolioChart`, `#portfolioChart`, `src/aset.html:53`) | Chart.js line (3 dataset) | Ya — `'line-portfolio'` :143 |
| 6 | Bar alokasi portofolio (DOM, bukan canvas) | `web/ui-feat-analytics.js:135` (`renderAssetAllocation`, `#assetAllocationPanel`) | Div DOM + legenda DOM | Ya — palet Game Boy per kunci :165–182 + CSS :baru |
| — | Rasio keuangan (runway, savings rate, utang/aset) | `web/ui-feat-analytics.js:98` (`renderFinancialRatios`) | Kartu angka DOM, tanpa canvas/bar | TIDAK — bukan grafik (diperiksa; tes 16 menguncinya) |
| — | Canvas OCR struk | `web/ui-feat-ai.js:101` (`createElement('canvas')`, maxDim 1280, `toDataURL('image/jpeg', 0.82)`) | Downscale gambar struk untuk OCR | TIDAK — bukan grafik (diperiksa; tes 14 menguncinya) |

Tidak ada `new Chart` / canvas lain: grep `new Chart` di seluruh `web/` hanya menemukan 5 situs di atas (4 + 1); grep `<canvas` di `src/` hanya menemukan 5 canvas grafik + tidak ada canvas lain; `Chart` di `web/ui-shell.js:86` dan `web/lazy-vendors.js:79` hanya default font + lazy-load, bukan situs grafik.

## Keputusan desain

- **Helper terpusat di `web/ui-feat-charts.js`, bukan file baru.** File baru berarti menambah entri `build.mjs` (daftar modul + precache SW) untuk satu fungsi — helper tinggal di file yang sudah memuat 4 dari 5 grafik dan sudah terdaftar di build; `ui-assets.js` (dimuat lebih dulu) memanggilnya lewat `root.pixelizeChartConfig` dengan penjaga `typeof` (saat render, semua modul sudah termuat). `ui-feat-analytics.js` memakai `root.pixelChartColors()` dengan penjaga yang sama. Tidak ada duplikasi logika di 5 tempat.
- **VT323 untuk tick/legenda/isi tooltip; Press Start 2P hanya judul tooltip.** Press Start 2P sengaja TIDAK dipakai untuk tick/legenda: di ukuran ≤10px yang muat di layar 360px ia tidak terbaca dan label terpotong. VT323 14px adalah font pixel yang sama dengan yang dipakai kalender tema Pixel (`styles.html`: "12,5rb" 6 karakter ≈ 39px di tile 42px). Keduanya sudah self-hosted — tanpa font baru.
- **Tooltip sama di kedua mode** (`#0f380f` + `#9bbc0f`, 6,02:1). Satu pasangan tooltip untuk terang + gelap: kontrasnya sama dan terburuk — tidak ada pasangan tooltip yang lebih buruk di mode mana pun, jadi angka terburuk grafik adalah satu angka yang sama di kedua mode.
- **Terang: `deep` = `darkest` = `#0f380f`.** Pengeluaran selalu tingkat paling gelap, dibedakan dari brand `#306230` (pemasukan/total). Bukan typo — ada komentar di kodenya.
- **Isi (fill) solid translusen, bukan tanpa isi.** Net worth + Total portfolio tetap `fill: true` dengan warna solid hex+alpha (`#8bac0f33` terang / `#9bbc0f2e` gelap) — solid, bukan gradien; bentuk area di bawah garis dipertahankan supaya tren tetap terbaca.
- **Sparkline tetap tanpa titik** (`pointRadius: 0` dipertahankan, hanya `pointHoverRadius` 0→5 kotak). Sparkline kecil di dashboard tidak boleh jadi berisik — 8-bit-nya datang dari stepped + warna + tooltip.
- **Pemetaan alokasi per kunci, bukan per indeks.** Bar menyaring segmen bernilai 0 tapi legenda tidak — pemetaan per indeks akan membuat warna segmen di bar dan legenda bergeser. Pemetaan per kunci (`cash/emas/crypto/usd/other` → indeks palet) menjamin keduanya selalu sama.
- **Ganti tema tidak me-render ulang grafik yang sudah tergambar** — perilaku yang sama dengan mode gelap/terang yang sudah ada (warna dibaca saat render; render ulang terjadi saat pindah view). Bukan regresi: sebelum paket ini pun ganti tema tidak me-render ulang grafik. Liandi/grafik yang sedang tampil berubah 8-bit saat view di-render ulang (pindah halaman lalu kembali).

## Batasan jujur (yang TIDAK bisa 8-bit penuh)

- **Chart.js menggambar vektor halus, bukan piksel 1-bit.** "8-bit" di sini adalah stepped geometry + titik kotak + palet Game Boy + font pixel + `image-rendering: pixelated` pada canvas (aturan itu sudah ada sejak v2 Pixel dan dipertahankan). Garis diagonal stepped masih di-anti-alias oleh canvas — tidak ada cara jujur membuat Chart.js menggambar garis benar-benar bergerigi tanpa menulis renderer sendiri, dan itu di luar lingkup (dilarang tambah library). Yang dicapai adalah tampilan 8-bit yang konsisten, bukan piksel literal.
- **Isi `#8bac0f` hanya 2,44:1 di atas kartu terang** — dipakai sebagai ISI (bukan teks), dibedakan lewat border tinta + legenda. Bukan pelanggaran AA: WCAG 4,5:1 berlaku untuk teks, dan semua TEKS grafik ≥ 6,02:1.

## Kontras (dihitung dari hex sebenarnya)

| Pasangan | Rasio | Keterangan |
|---|---|---|
| `#0f380f` di atas `#f6f8ea` | 12,26:1 | Tick/legenda, Pixel terang |
| `#9bbc0f` di atas `#121a10` | 8,12:1 | Tick/legenda, Pixel gelap |
| `#9bbc0f` di atas `#0f380f` | **6,02:1** | Tooltip (TERBURUK, kedua mode) |
| `#f6f8ea` di atas `#0f380f` | 12,26:1 | Kertas di atas tinta |
| `#0f380f` di atas `#e7edcf` | 10,93:1 | Ink di atas kanvas terang |
| `#9bbc0f` di atas `#0b100a` | 8,78:1 | Ink gelap di atas kanvas gelap |

Semua pasangan teks grafik ≥ 4,5:1 (WCAG AA). Angka terburuk 6,02:1 di-pin di tes (toleransi 0,05).

## Perubahan yang diterapkan

### 1. `web/ui-feat-charts.js` (+187/−9) — helper + 4 situs

- **Helper (:11–177).** `isPixelTheme()` (class `theme-pixel` di `<html>`); `pixelChartColors()` (palet + pasangan teks/latar terang/gelap, ter-pin di tes); `pixelizeChartConfig(config, kind)` — mengembalikan `false` + config utuh bila Pixel nonaktif, `true` bila diterapkan. Aturan umum semua grafik: legenda (VT323 14px, warna ink, `pointStyle: 'rect'`), tooltip (latar `#0f380f`, teks `#9bbc0f`, border 2px, `cornerRadius: 0`, judul Press Start 2P 8px, isi VT323 15px), skala (tick VT323 14px warna ink, grid `borderDash: [2,2]`). Aturan per jenis: donat → isi palet per indeks + border kertas 3px; bar → warna `[brand, darkest, mid]` + `borderRadius: 0` + `borderSkipped: false`; line → `tension: 0`, `stepped: true`, `pointStyle: 'rect'`, `borderJoinStyle: 'miter'`, dataset ke-2+ `borderDash: [4,4]`; net worth + Total portfolio → `fill: true` solid translusen.
- **4 situs direstruktur** (config inline → `const xxxCfg = {...}; pixelizeChartConfig(xxxCfg, kind); new Chart(ctx, xxxCfg)`): donat :234–235, bar :298–299, net worth :410–411, sparkline :563–564. Tidak ada perubahan data/logika di config aslinya.
- **Ekspor** di `Object.assign(root, ...)` ujung file: `isPixelTheme, pixelChartColors, pixelizeChartConfig`.

### 2. `web/ui-assets.js` (+6/−1) — portfolio

- `renderPortfolioChart` :143–144: config dari `buildPortfolioChartConfig(snapshots)` (tidak diubah) lalu `root.pixelizeChartConfig(portfolioCfg, 'line-portfolio')` dengan penjaga `typeof` — modul ini dimuat sebelum `ui-feat-charts.js` di `build.mjs`, jadi pemanggilan langsung tanpa penjaga akan `TypeError` bila helper belum ada.

### 3. `web/ui-feat-analytics.js` (+19/−2) — alokasi DOM

- `renderAssetAllocation` :165–182: bila Pixel aktif, `allocColor(s)` memetakan `s.key` ke `pixelChartColors().palette` (cash→0, emas→1, crypto→2, usd→3, other→0); dipakai di bar (`:186`) dan legenda (`:193`). Bila tidak, `s.color` asli. Data/urutan/persentase tidak berubah.

### 4. `src/styles.html` (+21/−4) — CSS

- Komentar usang di atas `.theme-pixel #dashTrendCard` diperbarui: dulu "warna grafik … tidak diubah via CSS karena isi canvas tidak terjangkau stylesheet" — kini menunjuk ke `pixelizeChartConfig()`.
- Aturan baru (semua di bawah `.theme-pixel`, tidak ada aturan grafik global): `#assetAllocationPanel .rounded-full { border-radius: 0; }` dan `#assetAllocationPanel .tabular-nums` VT323 15px. Aturan `.theme-pixel canvas { image-rendering: pixelated; }` sudah ada sejak v2 — dipertahankan, tidak diduplikasi.

### 5. Version bump → v3.20.32

- `package.json` 3.20.32; `src/Index.html` meta `app-version` + badge `#navUpdatesVersion`; `src/updates.html` metadata + kartu rilis baru (pertama, `data-topics="ui-ux"`, 5 item) + v3.20.31 dilipat jadi `<details>` + "Menampilkan 53 rilis"; `README.md` header + badge + entri changelog. Pin versi di 3 file tes diperbarui (lihat tabel cakupan). `versionCode` 3020032 (otomatis dari `build.mjs`, monoton dari 3020031).

## Tes

- **Baru: 18 tes `tests/tema-pixel-grafik-8bit.test.js`** (634 baris): (0) pin versi 3.20.32; (1) helper diekspor + deteksi tema; (2) palet terang/gelap ter-pin; (3) tema lain tidak berubah (config utuh, `false`); (4–8) pixelize per jenis grafik (donat/bar/net worth/portfolio/sparkline); (9) larangan global — tanpa gradien/bezier/rounded/font Inter di kedua mode; (10) kontras ≥ 4,5:1, terburuk 6,02:1; (11) wiring 5 situs + tanpa library/font baru + tanpa string Indonesia baru; (12) render alokasi Pixel vs normal (vm); (13) CSS hanya di bawah `.theme-pixel`; (14) OCR diperiksa-tidak-diubah; (15) muat label 360px; (16) rasio bukan grafik; (17) **render nyata** dengan Chart stub penangkap — Pixel menerima config 8-bit, tema lain config normal.
- **Suite penuh: 794 tes (776 baseline v3.20.31 + 18 baru), SEMUA LOLOS di `TZ=Asia/Jakarta` DAN `TZ=UTC`** (`npm run check` = check-syntax + test, exit 0 di kedua TZ). Baseline `origin/main` bersih di mesin ini juga 776/776 — setelah `web/vendor/` disalin dari clone lama + `node_modules` di-symlink + `npm run build:css` (semua gitignored, tidak masuk diff). Kegagalan 5.2x/7d yang dicatat audit-058 adalah lingkungan sandbox saat itu (vendor/esbuild belum tersedia), bukan kode.
- **`check-syntax` lolos** (124 JS/MJS — 123 + 1 file tes baru, 14 TS, 3 inline HTML).
- **Perangkap lintas-realm (ditemukan saat menulis tes):** `assert.deepEqual` strict menolak objek/array yang dibuat di dalam sandbox `vm` walau isinya sama (prototipe realm berbeda). Tes memakai helper `plain()` (JSON round-trip) untuk nilai silang-realm. Bukan bug kode aplikasi.

## Verifikasi build

- `npm run build` OK: `dist/version.json` v3.20.32 / `versionCode` 3020032 / `releaseId` 2026-11-30-v3.20.32; SW precache **TETAP 24 vendor + 58 app** seperti v3.20.31 (tidak ada modul/font/library baru); `dist/index.html` **466 KB** (naik dari 461 KB — kartu rilis + CSS baru).
- `dist/` gitignored — tidak masuk PR.

## Belum diverifikasi (butuh Liandi / koordinator)

- Tampilan grafik Pixel di HP fisik dengan data asli (donat, bar, net worth, sparkline, portfolio, alokasi) di mode Pixel terang + gelap — hanya Liandi yang bisa melihatnya di HP.
- CI verify di PR (GitHub Actions) — harus PASS sebelum merge; koordinator yang memeriksa.

## Change log FINAL (per file)

| File | Perubahan | Tes |
|---|---|---|
| `web/ui-feat-charts.js` | +187/−9. Helper Pixel 8-bit terpusat (baris 11–177); donat/bar/net worth/sparkline direstruktur config → pixelize → `new Chart`; ekspor 3 helper di `window` | Tes 1–11, 13, 15, 17 |
| `web/ui-assets.js` | +6/−1. Portfolio di-pixelize sebelum `new Chart` (:143–144), dijaga `typeof` | Tes 7, 11, 17 |
| `web/ui-feat-analytics.js` | +19/−2. Alokasi DOM memakai palet Game Boy per kunci bila Pixel (:165–182); rasio tidak diubah | Tes 12, 16 |
| `src/styles.html` | +21/−4. Komentar grafik diperbarui; aturan alokasi DOM di bawah `.theme-pixel` | Tes 13 |
| `tests/tema-pixel-grafik-8bit.test.js` | BARU, 634 baris, 18 tes | — (file tesnya) |
| `src/updates.html` | +54/−9. Kartu v3.20.32 pertama; v3.20.31 → `<details>`; 53 rilis | `wave5-version-consistency`, `pro-web-ui`, `updates-view` |
| `package.json` | 3.20.31 → 3.20.32 | `wave5-version-consistency` |
| `src/Index.html` | Meta + badge → v3.20.32 | `wave5-version-consistency`, `pro-web-ui`, `android-m3-ui` |
| `README.md` | +10/−2. Header + badge + entri changelog v3.20.32 | `wave5-version-consistency` |
| `tests/pro-web-ui.test.js` | +3/−3. Pin v3.20.32 | — |
| `tests/android-m3-ui.test.js` | +1/−1. Pin meta v3.20.32 | — |
| `tests/wave-v320-upgrades.test.js` | +1/−1. Pin pkg v3.20.32 | — |
| `anti-slop/audit-059-…md` | BARU. Dokumen ini | — |
