# Audit 051: Tema Pixel (Game Boy, Eksperimental) — v3.20.23 — 2026-11-29

Status: Complete (pekerja 1 implementasi di branch `feat/tema-pixel` dari `origin/main 4350d95`, v3.20.22 — review kritis + 1 perbaikan selektor oleh integrator, bump versi ke v3.20.23 saat integrasi; PR BELUM dibuat — jangan dibuka pekerja, koordinator yang membuka; pengujian manual di perangkat fisik belum dilakukan)

## Cakupan

Tema warna ke-6 (eksperimental) untuk MyKeuGuech, atas permintaan Liandi 2026-11-29 ~01:10 WIB: tema Pixel untuk seluruh aplikasi, ditambahkan ke palet warna, layout diserahkan ke Paijo, semua fitur tetap sama persis. Dibangun di branch, dites, lalu dirilis sebagai v3.20.23.

Isi: tombol tema ke-6 "Pixel (Game Boy)" di palet warna (sesudah Emerald); palet Game Boy DMG-01 + font Press Start 2P self-hosted; ~180 baris aturan `.theme-pixel` di `src/styles.html`; wiring `setTheme()` + build (`build.mjs`); 6 fungsi tes baru + update baseline 3 tes lama; bump v3.20.23; audit ini.

Tidak menyentuh: logika/fitur apa pun (tidak ada DOM yang dipindah/dihapus, target sentuh tidak berubah), `web/delete-account.html` (halaman standalone — di luar cakupan, sengaja), modul sync/offline, webauthn, edge functions, migrasi DB, secret/cron baru, Kantor Paijo, checklist. Tidak ada perubahan pada 5 tema lama (snapshot var dikunci tes).

## Temuan / Keputusan Desain

### 1. Lokasi font: `web/pixel/`, BUKAN `web/vendor/` — BENAR

Klaim pekerja 1 diverifikasi langsung: `git ls-files web/vendor/` KOSONG dan `.gitignore` memuat `web/vendor/` — folder itu hanya salinan lokal hasil `fetch-vendors` (13 entri di worktree ini), tidak pernah ter-commit. Preseden ter-commit yang benar adalah subset Phosphor di `web/phosphor-subset/` (ter-commit, 6 file). Jadi `web/pixel/` (ter-commit: `pixel.css`, woff2, `OFL.txt`) mengikuti pola yang sudah ada, dan build menyalinnya ke `dist/vendor/pixel/` mengikuti pola subset Phosphor. Keputusan ini BENAR dan tidak diubah.

### 2. Font + SRI diverifikasi ulang dari upstream (bukan dari klaim)

- **woff2 identik dengan upstream**: `sha256` file ter-commit `5bd44fee71c38c481d5b546bf29a65b6a6e69dd4ab89acd8de2d49baeebb8317` = `sha256` file `press-start-2p-latin-400-normal.woff2` yang diunduh langsung dari `cdn.jsdelivr.net/npm/@fontsource/press-start-2p@5.2.5/files/` (12.480 byte, magic bytes `wOF2`). Daftar file paket di jsDelivr (`data.jsdelivr.com`) juga mencatat ukuran 12.480 byte untuk file ini.
- **SRI sha384 jangkar BENAR**: `sha384` dari bytes `index.css` `@fontsource/press-start-2p@5.2.5` yang diunduh dari jsDelivr = `xzJcPSIZLXpQ+X9/7vKLUy1lIvK2cUy+o0GpeXu5MElVrj+iAVghXUdA11O8vZWl` — persis sama dengan `integrity=` di `src/styles.html`. File npm ini statis (bukan per-user-agent seperti Google Fonts), jadi SRI memang bisa dipakai.
- **OFL.txt identik dengan upstream**: byte-per-byte (4.413 byte) sama dengan `ofl/pressstart2p/OFL.txt` di repo `google/fonts` — lisensi SIL OFL 1.1 + atribusi "Copyright 2012 The Press Start 2P Project Authors (cody@zone38.net), Reserved Font Name Press Start 2P". (Percobaan pertama mengambil `OFL.txt` dari path jsDelivr yang salah — `/files/ofl.txt` dan `/OFL.txt` tidak ada di paket fontsource; yang benar adalah membandingkan dengan `google/fonts`, dan hasilnya identik.)
- **Tidak ada URL CDN yang lolos ke `dist/index.html` sebagai resource**: build me-rewrite jangkar fontsource menjadi `<link rel="stylesheet" href="./vendor/pixel/pixel.css">` (diperiksa di `dist/` hasil build segar). Satu-satunya kemunculan teks `fontsource`/`jsdelivr` yang tersisa di `dist/index.html` adalah (a) komentar HTML penjelas jangkar dan (b) `cdn.jsdelivr.net` di dalam `connect-src` CSP + komentar CSP — keduanya sudah ada sebelum tema ini (jsDelivr adalah sumber fetch kurs di `web/supabase-portfolio.js`) dan bukan tag resource. `grep` tag `<link>`/`<script>` dengan `src|href="https://…"` di `dist/index.html`: **0 hasil**.

### 3. Kontras palet Game Boy — dihitung ulang independen, SEMUA lolos AA

Rumus luminansi relatif WCAG yang sama dengan `tests/wave6a-contrast-a11y.test.js`, dihitung ulang dari nol (bukan menyalin angka pekerja 1):

| Pasangan | Rasio | Status |
|---|---|---|
| ink `#306230` di atas putih | 7,20:1 | lolos |
| putih di atas accent `#4a7c0f` (ujung terang gradien) | 5,02:1 | lolos |
| putih di atas hover `#244a24` | 10,10:1 | lolos |
| ink di atas brand-light `#eef3d8` | 6,33:1 | lolos |
| ink di atas kanvas terang `#e7edcf` | 5,97:1 | lolos |
| ink gelap `#9bbc0f` di atas kartu gelap `#121a10` | 8,12:1 | lolos |
| ink gelap di atas kartu slate-900 `#0f172a` | 8,16:1 | lolos |
| ink gelap di atas kanvas gelap `#0b100a` | 8,78:1 | lolos |
| slate-100 di atas kartu gelap | 16,23:1 | lolos |
| slate-800 (teks badan) di atas kanvas terang | 12,13:1 | lolos |
| slate-600 di atas kanvas terang | 6,28:1 | lolos |
| slate-500 `#64748b` di atas kanvas terang | 3,95:1 | GAGAL — alasan perbaikan ada di bawah |
| `#8bac0f` ASLI di atas putih | 2,62:1 | GAGAL — alasan penolakan ada di bawah |

Dua keputusan kontras yang BENAR dan dipertahankan: (a) `#8bac0f` asli (hijau terang Game Boy) **tidak** dipakai untuk teks/latar teks — digelapkan menjadi `#4a7c0f` (5,02:1); (b) `slate-500` hanya 3,95:1 di atas kanvas Pixel (lolos 4,76:1 di atas putih, tapi kanvas lebih gelap) → di tema Pixel TERANG dinaikkan ke `slate-600` (`html.theme-pixel:not(.dark) .text-slate-500 { color: #475569; }`, 6,28:1). Di mode gelap, `.text-slate-500` selalu berpasangan dengan `dark:text-slate-400` yang sudah lolos — perbaikan hanya mode terang, sesuai komentar kode. Nilai-nilai di atas dikunci tes `tema-pixel (5)` (toleransi 0,05) supaya laporan dan kode tidak hanyut.

### 4. Scoping ketat — tidak ada warna/ukuran yang bocor ke tema lain

Semua aturan baru berada di bawah `.theme-pixel`, `.dark.theme-pixel`, `html.theme-pixel:not(.dark)`, atau `[data-theme-btn="theme-pixel"]` (swatch — sengaja tidak di-scope `.theme-pixel` karena swatch harus menampilkan warna Pixel walau tema lain aktif, sama seperti swatch lain yang memakai `bg-*-600` permanen). Diperiksa satu per satu di diff `src/styles.html`: judul `h2`/`h3`, angka hero (`#dash-total-aset` dikunci 1,35rem/1,9rem karena Press Start 2P ~2x lebih lebar dari Inter dan elemen ini punya `overflow-hidden` + `truncate`), KPI hero 12px/14px, label `.uppercase` HANYA di `#sidebar` dan `#view-dashboard` (komentar jujur: tidak semua 80+ `.uppercase` di aplikasi — sebagian di template JS yang belum ditinjau), tombol utama, badge `#navUpdatesVersion`, `border-radius: 0` HANYA untuk `.rounded-2xl/.rounded-3xl/.rounded-[28px]` (pill/badge/avatar `rounded-full` sengaja tidak disentuh), `.nav-btn`/`.active-nav`, `.mk-card-surface` (border 2px, warna border status runway tidak ditimpa), `.brand-border-glow` → bayangan keras, dan modal SweetAlert2 (sudut 0 + border chunky; isinya tetap Inter).

Dua hal yang sempat dicurigai dan ternyata BENAR: (a) dither `::after` di strip hero memakai `position: absolute; inset: 0` — div hero di `src/dashboard.html:21` memang `relative overflow-hidden` dan kontennya `.relative.z-10`, jadi `::after` menempel tepat di hero, di atas gradien tapi di bawah konten, dan terpotong rapi oleh `overflow-hidden`; (b) `.theme-pixel #view-updates h3` mengembalikan `font-family: inherit` supaya judul rilisan yang panjang tidak membungkus berbaris-baris dalam font pixel.

### 5. Temuan review — selektor tombol utama terlalu lebar (DIPERBAIKI di PR ini)

Satu-satunya temuan review yang berwujud perbaikan kode. Komentar di `src/styles.html` menyatakan "Tombol sekunder dan tombol dengan label panjang tetap Inter", tapi selektornya substring:

```css
.theme-pixel button[class*="bg-brand"],
.theme-pixel button[class*="brand-gradient"] {
```

Substring `bg-brand` ikut menangkap **21 tombol sekunder `bg-brand/10`**, chip **`hover:bg-brand/10`** (termasuk chip saran AI berlabel panjang — "Bagaimana cara menekan pengeluaran terbesar saya bulan ini sebesar 15%?" — font pixel ~2x lebih lebar dari Inter, rawan meluber), dan **`hover:bg-brand-hover` / `active:bg-brand-hover`** (11 + 2 situs). Hitungan dari `grep` atas seluruh `<button>` di `src/` + `web/`: token `bg-brand` persis 35 kemunculan (semua `bg-brand text-white` = tombol utama), token `brand-gradient` 2, `bg-brand/10` 21, `hover:bg-brand/10` termasuk di 21 `hover:bg-brand`, `dark:bg-brand/20` 1 (tombol sekunder, bukan primer — jadi token persis tidak akan salah menangkapnya).

Perbaikan (integrator, commit yang sama dengan implementasi): selektor dipersempit ke token persis `[class~="..."]` — cocok hanya bila `bg-brand`/`brand-gradient` adalah satu class utuh, termasuk bila muncul dari template literal (`${... ? 'bg-brand text-white' : ...}` dirender menjadi token utuh di runtime):

```css
.theme-pixel button[class~="bg-brand"],
.theme-pixel button[class~="brand-gradient"] {
```

Komentar diperbarui dengan alasan + hitungan; tes `tema-pixel (7)` ditambah 4 assertion yang mengunci selektor token dan melarang substring. Tes tema-pixel lolos 6/6 setelah perbaikan. Ini perbaikan kecil yang tepat sasaran — bukan redesign tema.

### 6. Baseline 3 tes lama — SAH, bukan pelemahan

Isi perubahan diperiksa, bukan hanya angkanya:

- `tests/ub-style-precache.test.js` — 82 → **85** entri, dengan komentar yang menjelaskan komposisi baru (6 shell + 22 vendor + 57 app; +3 file Pixel: `pixel.css` + woff2 + `OFL.txt`). Assertion `missing == []` dan mekanisme selisih 7d vs sweep TIDAK berubah — hanya angka baseline yang naik mengikuti aset baru. SAH.
- `tests/wave3-frontend-cdn-build.test.js` (3.4f) — 3 → **4** tag CDN SRI-eligible, dengan komentar bahwa +1 adalah jangkar fontsource. Loop yang memeriksa `integrity="sha384-…"` + `crossorigin="anonymous"` pada SETIAP tag tetap jalan untuk keempat tag — tidak ada tag yang dibebaskan. SAH.
- `tests/wave6a-contrast-a11y.test.js` (U5) — 5 → **6** tombol tema; pemeriksaan `focus:outline-none` tetap diterapkan ke semua tombol + assertion global `data-theme-btn[^>]*focus:outline-none`. SAH.

### 7. Tidak ada perubahan logika/fitur di luar presentasi

Diff lengkap `git diff origin/main` (7 file diubah + 2 file baru + folder `web/pixel/`): `src/styles.html` (var + aturan CSS), `src/Index.html` (1 tombol), `web/ui-shell.js` (1 baris `rootCls.remove(..., 'theme-pixel')`), `build.mjs` (gerbang + rewrite + salin), 3 tes baseline, `tests/tema-pixel.test.js` baru. Tidak ada perubahan handler, state, fetch, storage, atau alur. `setTheme()` tetap generik (iterasi `querySelectorAll('[data-theme-btn]')` untuk `aria-pressed`/`.active-theme`) — tidak ada enumerasi tema lain yang tertinggal: `grep theme-emerald` di `src/ web/ tests/ build.mjs scripts/` hanya menemukan tombol, blok var, `setTheme()`, dan tes. Tes sandbox `tema-pixel (2+3)` membuktikan: aktifkan Pixel → class + `localStorage` + `aria-pressed` benar; pindah ke Emerald → Pixel hilang; kembali ke Default → tidak ada class tema tersisa.

### 8. Batasan yang didokumentasikan (bukan bug — sengaja, sesuai permintaan "jangan redesign")

- **Tombol "Masuk Sekarang" di layar login tetap Inter.** Mekanisme: overlay login dirender `web/supabase-auth-ui.js:36,90` dengan inline style `primaryBtn` dan tombolnya TIDAK punya atribut `class` sama sekali (hanya `id` + `style`), jadi selektor tombol utama tidak menangkapnya. Judul "Masuk ke Akun"-nya sendiri SUDAH berfont pixel lewat `.theme-pixel h2` (inline style h2 tidak mengatur `font-family`). Terlihat di screenshot render (lihat Verifikasi).
- **Halaman hapus akun standalone tidak memakai tema Pixel** — `web/delete-account.html` tidak memakai sistem tema sama sekali (dikunci tes `tema-pixel (7)`: `doesNotMatch /theme-pixel/`).
- **Elemen Tailwind hardcode tidak ikut berubah** — warna yang ditulis langsung sebagai class Tailwind (bukan var `--color-brand`) tetap seperti semula di tema Pixel.
- **Dashboard dengan data nyata BELUM terlihat** — render hanya layar login (lihat Belum Diverifikasi).

## Perubahan yang Diterapkan

1. **`web/pixel/` BARU (ter-commit)** — `press-start-2p-latin-400-normal.woff2` (12.480 byte, sha256 `5bd44fee71c38c481d5b546bf29a65b6a6e69dd4ab89acd8de2d49baeebb8317`), `pixel.css` (SATU `@font-face`, `font-display: swap`, `src` lokal relatif, + atribusi + sha256 di komentar header), `OFL.txt` (4.413 byte, identik `google/fonts`).
2. **`src/styles.html`** — jangkar fontsource + SRI sha384 (dengan komentar: hanya jangkar source, build me-rewrite; tanpa preload); blok `.theme-pixel` + `.dark.theme-pixel` (palet Game Boy, lihat Temuan 3); swatch kotak catur; ~180 baris aturan scoping Pixel (lihat Temuan 4); perbaikan kontras `slate-500` → `slate-600` di Pixel terang; modal SweetAlert2 sudut 0.
3. **`src/Index.html`** — tombol ke-6 `data-theme-btn="theme-pixel"` sesudah Emerald ("Pixel (Game Boy)"), swatch `theme-swatch w-7 h-7 block` (tanpa `rounded-full`, tanpa `bg-*-600`).
4. **`web/ui-shell.js`** — `setTheme()` me-remove `'theme-pixel'` (1 baris).
5. **`build.mjs`** — gerbang gagal-jelas (throw bila `web/pixel/pixel.css` / woff2 hilang atau kosong, di `rewriteLocalVendorTags` dan `verifyRequiredVendorFiles`) + rewrite jangkar → `./vendor/pixel/pixel.css` + salin `web/pixel/` → `dist/vendor/pixel/` (ikut precache SW; `OFL.txt` ikut terkirim bersama font; woff2 lazy — tanpa preload).
6. **`tests/tema-pixel.test.js` BARU** — 6 fungsi tes: (1) tombol ke-6 sesudah Emerald + swatch kotak; (2+3) `setTheme()` aktifkan Pixel, persist, pindah tema me-remove-nya (sandbox `vm`, pola `wave-v320-upgrades.test.js`); (4) font ada + magic `wOF2` + ukuran/hash ter-pin + 1 `@font-face` + lisensi OFL; (5) 12 pasangan kontras ≥ 4,5:1 + snapshot var terang/gelap + sanity `slate-500` 3,95:1; (6) snapshot var 5 tema lama tidak berubah (terang + ink gelap); (7) wiring build + tanpa preload + `delete-account.html` di luar cakupan + selektor tombol token-persis (perbaikan review, Temuan 5).
7. **Baseline 3 tes lama** (lihat Temuan 6): precache 82 → 85; tag CDN SRI 3 → 4; tombol tema 5 → 6.
8. **Version bump → v3.20.23 (3020023)** (saat integrasi): `package.json`; `src/Index.html` (meta `app-version` + `#navUpdatesVersion`); `src/updates.html` (entri rilis baru 2026-11-29 berbahasa Indonesia + entri 3.20.22 jadi `<details>` + "Menampilkan 44 rilis"); `README.md` (header + badge + nama file APK + entri changelog baru + "Kelima tombol tema" → "Keenam" + daftar tema di § "Tata Letak Dashboard & Sistem Tema Menyeluruh" tambah `Pixel (Game Boy)`); pin versi di tes (`tests/android-m3-ui.test.js:133`, `tests/pro-web-ui.test.js:167,229,354`, `tests/wave-v320-upgrades.test.js:135`). `versionCode` dihitung otomatis oleh `build.mjs` (`parseVersionCode` → 3020023). Entri changelog versi lama TIDAK diubah.
9. **Audit ini** (`anti-slop/audit-051-tema-pixel-2026-11-29.md`).

## Verifikasi

Perintah dijalankan di worktree implementasi `~/workspace/mykeuangan-pixel` (branch `feat/tema-pixel`, head `65d94d8` + bump; `node_modules` symlink sementara dari `~/workspace/mykeuangan`, dihapus saat bersih-bersih):

- **PASS (`TZ=Asia/Jakarta node --test`)**: **651 tes, 651 lolos, 0 gagal** (645 baseline v3.20.22 + 6 fungsi tes `tema-pixel.test.js` baru). Durasi ~66 dtk.
- **PASS (`TZ=UTC node --test`)**: **651 tes, 651 lolos, 0 gagal** (pra-bump di worktree implementasi; pasca-bump diulang di worktree verify — 651/651, lihat bawah).
- **PASS (`node scripts/check-syntax.mjs`)**: 110 JS/MJS (`node --check`, termasuk `tests/*.js`), 14 TypeScript (strip + vm compile), 3 skrip inline HTML (vm compile).
- **PASS (`node build.mjs`)**: `dist/version.json` **v3.20.23 / 3020023** (`releaseId 2026-11-29-v3.20.23`, judul rilis dari `updates.html`); `dist/index.html` **353 KB** (362.112 byte); **57 file `dist/app/`**; **57 tag `<script defer>`**; SW cache `mykeuangan-885e88f5d636`, **22 vendor assets**, 57 app assets; `dist/vendor/pixel/` berisi 3 file (`pixel.css`, woff2, `OFL.txt`); ketiganya ada di precache `dist/sw.js`; tombol Pixel ada di `dist/index.html`; 0 tag `<link>`/`<script>` dengan `src|href` CDN di `dist/index.html`.
- **PASS (tes precache `ub-5a`, bagian dari suite)**: **85 entri** precache (6 shell + 22 vendor + 57 app), 0 file hilang.
- **Render Chromium headless (pekerja 1, screenshot di `~/workspace/tema-pixel-render/`)** — diperiksa ulang oleh integrator dari file PNG-nya: `01-desktop-pixel-light.png` (1280px, terang) dan `03-mobile-pixel-light.png` (390px, terang) menampilkan layar login dengan tema Pixel aktif — judul "Masuk ke Akun" berfont Press Start 2P, tombol "Masuk Sekarang" gradien hijau Game Boy (tetap Inter — batasan yang didokumentasikan, Temuan 8), tidak ada overflow horizontal di 390px, 0 error. `02-desktop-pixel-dark.png` menampilkan varian gelap. Screenshot menampilkan layar login — dashboard dengan data nyata BELUM terverifikasi visual (lihat Belum Diverifikasi).
- **Verifikasi independen (worktree verify terpisah `~/workspace/mykeuangan-verify-pixel`, branch `verify-pixel`, dari head `feat/tema-pixel` 36117aa)** — SALINAN NYATA `web/vendor/` dari `~/workspace/vendor-good/` (13 entri, bukan symlink) + symlink `node_modules` dari `~/workspace/mykeuangan` (dihapus sesudahnya):
  - `TZ=Asia/Jakarta node --test`: **651/651 lolos, 0 gagal** (~44 dtk).
  - `TZ=UTC node --test`: **651/651 lolos, 0 gagal** (~33 dtk).
  - `node scripts/check-syntax.mjs`: lolos (110 JS/MJS, 14 TS, 3 inline HTML).
  - `node build.mjs`: lolos — `dist/version.json` v3.20.23/3020023 (`releaseId 2026-11-29-v3.20.23`); SW cache `mykeuangan-885e88f5d636` (SAMA dengan build worktree implementasi — build deterministik); 22 vendor assets, 57 app assets; `dist/index.html` 362.112 byte; tombol Pixel di `dist/index.html`; `dist/vendor/pixel/` 3 file; ketiganya di precache `dist/sw.js`; 0 tag `<link>`/`<script>` dengan `src|href` CDN di `dist/index.html`; 57 file `dist/app/`.
  - Render Chromium headless (chrome-headless-shell Playwright + CDP, `dist/` disajikan `http://127.0.0.1:8902/`, skrip `/tmp/verify-pixel-render.mjs`): `setTheme` global; `setTheme('theme-pixel')` → class `theme-pixel`, `getComputedStyle(h2).fontFamily` = `"Press Start 2P", Inter, …`, `document.fonts.check('12px "Press Start 2P"')` = true, `localStorage.theme` = `theme-pixel`, tidak ada overflow horizontal di 1280px (`scrollWidth == innerWidth == 1280`); reload → class + tema + font tetap (`theme-pixel` persisten); mode gelap + Pixel → class `dark theme-pixel`; mobile 390px → tidak ada overflow horizontal (`scrollWidth == innerWidth`); **0 console error / exception selama seluruh sesi**. Screenshot di `/tmp/verify-pixel-render/` (`verify-desktop-pixel-light.png`, `verify-desktop-pixel-dark.png`, `verify-mobile-pixel-light.png`) — desktop identik dengan screenshot pekerja 1 (`~/workspace/tema-pixel-render/01-desktop-pixel-light.png`).
  - Worktree verify + branch-nya dihapus sesudah selesai; symlink `node_modules` di kedua worktree dihapus; server HTTP lokal dimatikan.

## Belum Diverifikasi

- **Tema Pixel di dashboard dengan data asli** — angka besar hero (`#dash-total-aset` dikunci 1,35rem/1,9rem), judul kartu terpanjang ("Tagihan & Transaksi Rutin", 25 karakter, `h3` dikunci 12px), tombol utama, dan label `.uppercase` di sidebar/dashboard belum terlihat dengan data nyata. Butuh sesi login / HP Liandi: buka dashboard, dompet, kalender, dan layar akun dalam Pixel terang + gelap di 360–393px, periksa tulisan terpotong/meluber.
- **Mode gelap Pixel di HP fisik** — baru terlihat di screenshot desktop headless (`02-desktop-pixel-dark.png`); belum di layar HP.
- **Persistensi tema lewat tutup-buka aplikasi (cold start)** — persistensi lewat reload sudah dibuktikan tes sandbox + render headless; cold start aplikasi Android belum.
- **Tampilan di browser Liandi** — font self-hosted (bukan CDN) seharusnya lolos dari blok `connect-src` ke GitHub yang pernah dilaporkan di Kantor Paijo, tapi belum dibuktikan dari browser-nya langsung.
