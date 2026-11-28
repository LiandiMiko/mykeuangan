# Audit 052: Dashboard + Widget — Fase A (Header/Kontras + Widget Baru) + Fase B (Widget Android) — 2026-11-29

Status: Complete (gabungan dua fase: **Fase A** — PR #25 MERGED 2026-11-29 ~02:46 WIB, merge `9c54a29`, v3.20.25 live, tes 728/728 WIB+UTC terverifikasi Paijo; **Fase B** — PR #26 OPEN, branch `feat/dash-b-widget-android`, direbase ke `origin/main 9c54a29` pasca-merge PR #25, v3.20.26 — Paijo yang verifikasi + merge sesudahnya; pengujian manual di perangkat fisik belum dilakukan untuk kedua fase; build APK lewat CI Android + uji HP Liandi masih diperlukan untuk Fase B)

> **CATATAN PENGGABUNGAN — BACA DULU:** file ini adalah SATU audit 052 yang memuat **kedua** bagian secara utuh — Bagian 1 = Fase A (dari PR #25, sudah merge), Bagian 2 = Fase B (dari PR #26). Nomor audit tetap 052. Isi substantif kedua bagian TIDAK diringkas.
>
> **Angka di dalam Bagian 1 adalah jejak sejarah integrasi, bukan kondisi final Fase A.** Bagian 1 ditulis saat integrasi di atas `origin/main b7cba8f` (v3.20.23, tema Pixel) dengan bump ke v3.20.24 dan angka tes **681/681**. Sesudah Fase A direbase ke main hotfix (`985d0a8`, PR #24) lalu merge sebagai PR #25, angka finalnya adalah **728/728 WIB+UTC, v3.20.25** (merge `9c54a29`, 2026-11-29 ~02:46 WIB). Jadi bila Bagian 1 menyebut 681 tes / v3.20.24 / "PR BELUM dibuat", bacalah sebagai kondisi saat integrasi itu ditulis.
>
> **Bagian 2 mendokumentasikan rebase PERTAMA Fase B** (ke main hotfix `985d0a8`, 706/706, v3.20.26 — lihat subbagian `### Rebase ke main hotfix — 985d0a8 (PR #24)` di Bagian 2). **Rebase KEDUA** (ke main Fase A `9c54a29`, PR #25) dicatat di subbagian terpisah di akhir Bagian 2, ditambahkan sesudah verifikasi pasca-rebase. Catatan di Bagian 2 bahwa "Kartu Fase A v3.20.25 BELUM ada di main — tidak dikarang" benar pada saat rebase pertama; sesudah rebase kedua kartu Fase A sudah ada sebagai `<details>` di bawah kartu terbuka Fase B, dan label jumlah rilis menjadi **"47 rilis"** (46 di main + 1 kartu Fase B).

# Bagian 1 — Fase A

## Cakupan

Program DASHBOARD + WIDGET dari audit dashboard v3.20.22
(`~/workspace/audit-dashboard-widget-v3-20-22.md`, 12 saran). **FASE A =
11 saran in-app (1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12)** — dikerjakan dua
pekerja paralel lalu digabung di sini. **FASE B (saran 10, widget Android)
menyusul di PR terpisah — BUKAN bagian PR ini**, hanya disebut agar tidak
dikira tertinggal.

- Saran 1 — Header HP meluber 47px (offline 132px), pemilih bulan 217px
  (A1).
- Saran 2 — Header kartu Dompet meluber 39px, "Tarik Tunai" terpotong
  (A1).
- Saran 3 — Kontras hero gagal di ujung gradien semua tema non-Indigo
  (A1).
- Saran 4 — Label terpotong di 360px: judul, utang/piutang, total
  kalender (A1).
- Saran 5 — Angka sel kalender terpotong; net harian disembunyikan di HP
  (A1).
- Saran 6 — Widget "Transaksi Terakhir" (A2).
- Saran 7 — Sparkline tren 6 siklus (A2).
- Saran 8 — Strip ringkas budget bulan ini (A2).
- Saran 9 — Urutan mobile: kalender paling bawah → kalender dulu, opsi
  (a) (A2).
- Saran 11 — Kartu "Mulai di sini" untuk akun baru (A2).
- Saran 12 — Kebocoran mode gelap: teks kosong target tanpa varian
  gelap (A1).

Tidak menyentuh: widget Android (Fase B), tema Pixel (sudah merge PR #23
— hanya diverifikasi utuh + kontrasnya), checklist, Kantor Paijo,
produksi, cron, migrasi DB, secret, CSP, dependensi jaringan baru. CSP
utuh (`script-src 'self'`), paritas i18n ID=EN dijaga (541=541).

## Temuan / Akar Masalah (ringkas — detail penuh di audit dashboard)

1. **Header HP (saran 1):** class `w-[120px]` di `src/Index.html` TIDAK
   ADA di `web/vendor/tailwind.min.css` (build purge dari snapshot lama)
   — input memakai lebar bawaan browser 217px → header meluber 47px
   (offline 132px, pil "Offline" menambah ~85px). Efek samping akar yang
   sama: `min-[400px]:text-[28px]` dan `min-[400px]:px-3` juga hilang.
2. **Kartu Dompet (saran 2):** 3 tombol butuh ~345px untuk ruang 300px
   di 360px → meluber 39px; "Tarik Tunai" terpotong 38px, judul "Dompet"
   terjepit 0px.
3. **Hero (saran 3):** gradien berakhir di `--color-brand-accent` —
   putih vs accent Emerald 2,49:1, Biru 2,77:1, Pink 3,67:1 (syarat 4,5:1
   untuk teks 12px); bahkan Indigo 4,47:1 tipis gagal.
4. **Label (saran 4):** satu pola `truncate` tanpa cara melihat
   lengkapnya — judul "Ringkasan Finansial" terpotong 17px, "Total Utang
   Saya (Netto)" / "Total Piutang (Mengutangi)", "TOTAL MASUK/KELUAR".
5. **Kalender (saran 5):** sel 47px, "+250 rb" butuh 48px → terpotong
   10px; net harian sengaja `hidden sm:block`.
6. **Widget (saran 6–8, 11):** dashboard tanpa transaksi terakhir
   (render `buildDashTxItemHtml` sudah ada tapi wadahnya di Histori),
   tanpa grafik tren, tanpa sinyal budget, tanpa panduan akun baru (hanya
   modal onboarding sekali tampil).
7. **Urutan (saran 9):** mobile `order-2` kalender vs `order-1` kolom
   kanan → kalender paling bawah.
8. **Dark leak (saran 12):** empty state target `text-slate-500` tanpa
   `dark:` → 3,75:1 di mode gelap.

## Perubahan yang Diterapkan

### A1 — `fix/dash-a1-header-kontras` @ `c6ddb94` (8 file, +443/−69)

1. **Saran 1 — `src/Index.html` + `src/styles.html`:** grup kanan header
   boleh membungkus (`flex-wrap` + `min-w-0`, bukan `shrink-0`); pil
   Offline dipaksa membungkus duluan (`#networkStatusPill { order: 99 }`
   di styles.html — class pil ditimpa JS tiap tampil, jadi order tidak
   bisa lewat HTML). Lebar pemilih bulan dijamin CSS eksplisit
   `.mk-month-picker` (120px / 148px ≥400px / 176px ≥640px) — BUKAN hanya
   mengandalkan Tailwind, karena class-nya pernah hilang dari CSS.
   Efek samping: angka net worth 28px di 400–639px
   (`#dash-total-aset.mk-hero-value`), padding header 12px.
2. **Saran 2 — `src/dashboard.html`:** header kartu Dompet di HP:
   "Tambah Dompet" pindah ke baris kedua selebar kartu (tombol
   `sm:hidden` baris kedua + tombol desktop `hidden sm:flex`); Transfer
   + Tarik tetap baris pertama. Label singkat baru
   `dash.withdraw_short` ("Tarik", bentuk lengkap `dash.transfer_full`
   di `title`).
3. **Saran 3 — `src/styles.html`:** gradien hero kini berakhir di
   `--color-brand-hover` (bukan accent); strip bawah beralas
   `.mk-hero-strip` (`rgba(2,6,23,0.25)`); label net worth putih penuh
   (bukan `text-white/90` — vs Pink hanya 3,95:1).
4. **Saran 4 — `src/dashboard.html` + `src/i18n.html`:** judul
   "Ringkasan Finansial" → "Ringkasan"; "Utang Saya" / "Piutang";
   "Masuk" / "Keluar" / "Net"; bentuk lengkap pindah ke `title` +
   `aria-label` (`dash.*_full`, 6 kunci baru); total Net kalender
   `text-sm` → `text-xs` di HP (dulu "-Rp 3.875.000" terpotong 9px).
5. **Saran 5 — `web/ui-calendar.js`:** format sel baru
   `formatShortIDRCell` ("+250rb", tanpa spasi — `formatShortIDR` untuk
   tempat lain TIDAK berubah); net harian kini tampil juga di HP
   (syarat: `mode === 'all'` + hari berisi masuk DAN keluar).
6. **Saran 12 — `web/ui-dashboard.js` (2 baris) + sapu grep:**
   empty state target + `dark:text-slate-400` (6,96:1); grep
   `text-slate-500` tanpa `dark:` di `web/*.js` + `src/*.html` selesai.
7. **Tes — `tests/dash-a1-header-kontras.test.js` (BARU, 8 tes)** +
   pin kamus 519 di `tests/wave6c-ui-copy-consistency.test.js`.

### A2 — `fix/dash-a2-widget-konten` @ `33cf143` (9 file, +1131/−16)

1. **Saran 6 — `src/dashboard.html` + `web/ui-dashboard.js`:**
   kartu "Transaksi Terakhir": 5 transaksi terakhir siklus ini, memakai
   ulang `buildDashTxItemHtml` (edit/hapus + empty state + CTA yang sudah
   ada) + tautan "Lihat Semua →" ke Histori. Histori tetap memakai render
   yang sama.
2. **Saran 7 — `src/dashboard.html` + `web/ui-dashboard.js` +
   `web/ui-feat-charts.js`:** kartu "Tren 6 Siklus": sparkline pemasukan
   vs pengeluaran (lazy-load Chart.js, `ensureChart()` yang sudah ada) +
   satu kalimat perbandingan vs siklus lalu; indikator "Memuat grafik…"
   + retry saat gagal (gap #7 ikut dipasang di kartu baru ini).
3. **Saran 8 — `web/ui-budget.js` + `web/ui-dashboard.js`:** strip
   budget: % terpakai + status Aman/Mendekati/Berisiko (logika status
   Budgeting yang sama, `computeBudgetStripInfo` — tidak ada hitungan
   baru); ketuk strip membuka layar Budgeting; tersembunyi bila tidak ada
   budget.
4. **Saran 9 — `src/dashboard.html`:** urutan mobile ditukar (opsi a):
   kalender `order-1` dulu, Dompet/Utang `order-2`; desktop tetap.
5. **Saran 11 — `src/dashboard.html` + `web/ui-feat-onboarding.js` +
   `web/ui-dashboard.js`:** kartu "Mulai di sini": 3 langkah (catat
   transaksi pertama → cek dompet → atur tanggal gajian) + progres
   "n dari 3", kriteria ketat (akun baru), tersimpan `localStorage
   mk_start_card_v1`, terhapus saat logout; tombol "Tutup" manual;
   pengguna lama tidak pernah melihatnya.
6. **Lainnya — `web/supabase-auth.js` (+3):** penghapusan status kartu
   saat logout (bagian dari saran 11).
7. **Tes — `tests/dash-a2-widget-konten.test.js` (BARU, 19 tes)** +
   pin kamus 535 di `tests/wave6c-ui-copy-consistency.test.js`.

### Integrasi (branch ini, `fix/dashboard-fase-a`)

1. **Merge A1 lalu A2 ke `origin/main b7cba8f` (v3.20.23).** Satu-satunya
   konflik konten: `tests/wave6c-ui-copy-consistency.test.js` — pin
   519 (A1) vs 535 (A2) → **541** (judul tes + daftar kunci = gabungan
   keduanya). `src/dashboard.html`, `src/i18n.html`,
   `web/ui-dashboard.js`, `src/styles.html`, `src/Index.html` merge
   OTOMATIS tanpa konflik (A1 vs Pixel tidak berbenturan — Pixel
   menambah blok `.theme-pixel` sendiri; gradien A1
   `brand-hover` dipertahankan di atas versi Pixel).
2. **Verifikasi tidak ada yang hilang (grep pasca-merge):**
   `mk-month-picker`, `withdraw_short`, `brand-hover`,
   `formatShortIDRCell`, `renderRecentTransactions`,
   `renderDashTrendSparkline`, `computeBudgetStripInfo`, kalender
   `order-1`, `renderStartHereCard`, `dark:text-slate-400` — semua ada;
   tema Pixel utuh (34 kemunculan `theme-pixel` di `src/styles.html`).
3. **Kamus i18n: 513 → 541 (+28: 6 A1 + 22 A2), NOL bentrok nama.**
   Diverifikasi mesin: 541 kunci unik, masing-masing tepat 2× (ID+EN),
   tidak ada duplikat.
4. **Bump versi → v3.20.24 (3020024)** (pola PR #22/#23): `package.json`,
   `src/Index.html` (meta + navUpdatesVersion), `src/updates.html`
   (entri rilis baru 2026-11-29 berbahasa Indonesia + entri 3.20.23 jadi
   `<details>` 4 item + "Menampilkan 45 rilis"), `README.md` (header +
   badge + nama APK + entri changelog), pin versi di 5 situs tes
   (`tests/android-m3-ui.test.js`, `tests/pro-web-ui.test.js` ×3,
   `tests/wave-v320-upgrades.test.js`). `versionCode` dihitung otomatis
   oleh `build.mjs` (3020024).
5. **Regenerasi `~/workspace/vendor-good/` (utang sistemik A1):**
   `npm run build:css` di worktree integrasi → `tailwind.min.css`
   60.110 → **60.664 byte** (+554; A1: 60.560 — selisihnya class A2).
   Class yang dulu hilang kini ADA: `w-[120px]`,
   `min-[400px]:w-[148px]`, `min-[400px]:text-[28px]`,
   `min-[400px]:px-3`. HANYA file itu yang disalin ke
   `~/workspace/vendor-good/` (12 entri vendor lain TIDAK disentuh).
   Semua test run integrasi memakai salinan vendor SEGAR ini (paling
   setara produksi — deploy.yml + android-build.yml memang me-regenerasi
   tiap build). Catatan: `web/vendor/` gitignored — regenerasi ini TIDAK
   ship lewat PR (produksi tidak pernah memakai snapshot stale); yang
   ship adalah CSS eksplisit A1 + gate test di bawah.
6. **Gate test Tailwind — DIPUTUSKAN: SHIP** (`tests/tailwind-class-gate.test.js`
   BARU, 3 tes). Lihat bagian "Gate test" di bawah.
7. **Perbaikan temuan verifikasi — tes kontras A1/3 mengunci 5 tema:**
   `tests/dash-a1-header-kontras.test.js:118` mengunci daftar tema
   `['blue','emerald','indigo','pink','violet']` (pra-Pixel) sehingga
   suite gagal 680/681 sesudah merge — BUKAN karena kontras Pixel gagal
   (Pixel lolos nyaman, terburuk 6,59:1), melainkan daftarnya belum
   mengenal tema ke-6. Diperbaiki (test-only): daftar + `'pixel'`, nama
   tes "kelima" → "keenam", komentar jejak angka + Pixel ~6,6.
   Setelah perbaikan: **681/681 WIB dan UTC.**

### Gate test Tailwind (utang A1 item 2) — EVALUASI + KEPUTUSAN: SHIP

Tugas: "class literal di src/+web/ harus ada di tailwind.min.css", syarat
mutlak: lolos di CSS segar, gagal dengan benar di CSS stale, NOL false
positive di markup saat ini. **Ketiga syarat TERPENUHI — tes di-ship.**

- **Prototipe (5 iterasi, `/tmp/gate-proto/proto*.mjs`):** pendekatan
  naif (cocok string selector) memberi **282 false positive** di CSS
  segar. Tiga perbaikan yang membuatnya tajam: (1) parse selector CSS
  asli via regex rule `([^{}]+)\{([^{}]*)\}` + unescape penuh (`\2c `
  → `,`, `\/` → `/`, dst.) — bukan menebak escaping Tailwind; (2)
  kumpulkan class kustom dari SEMUA blok `<style>` + hook
  querySelector + nama ikon Phosphor dari `web/phosphor-subset/`; (3)
  ekstraksi JS hanya dari bagian statis template literal (kurung
  `${...}` seimbang) + literal cabang ternary + argumen classList
  (toggle: hanya argumen pertama — argumen kedua adalah kondisi,
  bukan class).
- **Hasil akhir (proto7):** CSS segar → **2 "hilang"**, keduanya class
  MATI yang terverifikasi (bukan false positive matcher):
  `mobile-nav-tab` dan `start-step-badge` — tidak ada aturan CSS, tidak
  di-query JS, tidak dirujuk tes mana pun (grep 2026-11-29); elemennya
  sudah distyling penuh oleh class Tailwind di sebelahnya. Keduanya
  masuk allowlist eksplisit `DEAD_HOOK_CLASSES` dengan penjelasan —
  bila suatu hari dipakai, hapus dari daftar (tes memaksa keputusan).
- **Kontrol negatif:** CSS stale (60.110 byte) → **19 "hilang"** = 2
  mati + **17 class audit yang tepat** (`w-[120px]`,
  `min-[400px]:px-3`, `min-[400px]:text-[28px]`,
  `hover:border-brand/40`, `sm:mt-5`, `active:bg-brand-hover`,
  `-mx-3`, `sm:-mx-4`, `bg-rose-50/60`, `dark:bg-rose-500/5`,
  `border-l-4`, `-mt-1`, `py-6`, `w-16`, `h-16`, `z-[90]`,
  `dark:text-amber-600`). Gate menandai TEPAT kelas-kelas itu — tidak
  kurang, tidak lebih. Dibuktikan dua cara: (a) simulasi di tes
  (hapus 17 class dari himpunan → gate melaporkan tepat 17 itu);
  (b) end-to-end: ganti `web/vendor/tailwind.min.css` dengan salinan
  stale asli → 2 dari 3 tes gate GAGAL dengan benar; kembalikan CSS
  segar → 3/3 lolos.
- **Batasan jujur (terdokumentasi di header file tes, bukan
  disembunyikan):** class yang dirangkai lewat KONKATENASI string /
  variabel (mis. `typeBadgeCls` di `web/ui-feat-account.js:461`,
  nilainya ternary literal) TIDAK terlacak — gate hanya melihat literal
  di atribut class, classList, dan className. Bila
  `web/vendor/tailwind.min.css` TIDAK ADA (temp-copy Wave 3.4), tes
  lolos diam-diam (skip) supaya tidak memblokir setup lain.

## Verifikasi

- **PASS (`node --test`, TZ=Asia/Jakarta): 681/681 lolos, 0 gagal.**
  Baseline main b7cba8f (v3.20.23, diukur dulu sebelum merge):
  **651** — BUKAN 645 (Pixel +6). Final: 651 + 8 (A1) + 19 (A2) +
  3 (gate Tailwind) = **681**. Sebelum perbaikan daftar tema A1/3:
  680/681 (1 gagal — lihat Perubahan §7).
- **PASS (`node --test`, TZ=UTC): 681/681 lolos, 0 gagal.**
- **PASS (`node scripts/check-syntax.mjs`):** 113 JS/MJS, 14 TypeScript,
  3 skrip inline HTML.
- **PASS (`node build.mjs`):** `dist/index.html` 383.971 B,
  `dist/version.json` **v3.20.24 / 3020024**; 57 file `dist/app/`; SW
  precache **85 entri** (84 file unik; `./` + `./index.html` dua kunci
  untuk satu file), **2.677.649 byte** per-entri (file unik 2.293.678),
  0 file hilang; CSP `script-src 'self'` utuh.
- **PASS (`git diff --check`):** exit 0.
- **PASS (visual independen, Chromium 159 headless, branch gabungan —
  bukti `~/workspace/dash-inta-evidence/`, `verify-inta.mjs` +
  `measure-inta.json`, 10 run):**
  - Header: overflow **0** online DAN offline @360 dan @390 (dulu 47 /
    132); pemilih bulan **120px**; 5 tombol terlihat (offline 6
    termasuk pil "Offline" yang membungkus ke baris kedua, rata kanan);
    tombol terakhir right 352.
  - Header kartu Dompet: overflow **0** (dulu 39); judul "Dompet" 54px,
    clipped 0; "Transfer" + "Tarik" + "Tambah Dompet" (baris kedua)
    semua utuh.
  - Semua label clipped **0**: "Ringkasan", "Kekayaan Bersih",
    "Uang Aktif", "Total Pemasukan/Pengeluaran", "Masuk/Keluar/Net",
    "Utang Saya", "Piutang".
  - Kalender: sel 47px @360 / 51px @390; **0 angka terpotong**; baris
    net harian tampil di HP: "= 125rb", "= 3.8jt" (visible, clipped 0;
    run khusus `inta-360-kalender-netrow.png` — syarat tampil: hari
    berisi masuk DAN keluar).
  - Urutan mobile: Kalender top 1130 < Dompet top 2182 (kalender dulu).
  - Transaksi Terakhir: **5 item**; empty state akun baru benar.
  - Tren 6 Siklus: kalimat "Pengeluaran turun 82% vs siklus lalu",
    canvas sparkline 2 garis ter-render.
  - Strip budget: "Budget aman · 12% terpakai / Aman"; tersembunyi
    untuk akun baru.
  - Kartu "Mulai di sini": tampil + "0 dari 3" (akun baru);
    tersembunyi (akun aktif).
  - Kontras hero (`contrast-inta.txt`, 6 tema): SEMUA pasangan
    ≥ 4,5:1 — terburuk Indigo 5,60 / Pink **4,60** (tertipis, putih vs
    brand) / Violet 5,46 / Biru 5,14 / Emerald 5,48 / Pixel 6,30.
    Gradien terkomputasi semua tema berakhir di brand-hover; alas
    `.mk-hero-strip` rgba(2,6,23,0.25) ada. Dark mode: body
    rgb(8,13,23), hero + kartu terbaca.
- **Catatan kejujuran selama pengerjaan:** (a) Lingkungan tes disiapkan
  seperti pelajaran PR #12: symlink `node_modules` (hanya baca) dari
  worktree utama + SALINAN NYATA `web/vendor/` dari
  `~/workspace/vendor-good/` (yang kini SUDAH diregenerasi) — symlink
  dihapus sebelum PR dibuka; `web/vendor/` gitignored. (b) `git add -A`
  sesudah merge A2 sempat mengikutkan symlink `node_modules` ke commit
  merge (pola gitignore `node_modules/` hanya menutup direktori, bukan
  file symlink) — symlink itu DIHAPUS dari index di commit integrasi,
  sehingga diff PR vs `origin/main` bersih (tidak ada `node_modules`).
  (c) Harness
  visual sempat salah memberi tema (run pertama `verify-inta.mjs`):
  `setTheme()` butuh nama class LENGKAP (`'theme-pixel'`, bukan
  `'pixel'`) dan harus dipanggil SETELAH seed — akibatnya 5 foto
  hero-tema pertama identik byte dengan Indigo dan SUDAH DIHAPUS; foto
  pengganti terverifikasi via gradien terkomputasi. `verify-inta.mjs`
  sudah diperbaiki. (c) Ukur net harian sempat "tidak ketemu" karena
  regex harness saya (`/^>=/`) salah baca sumber — teks render
  sebenarnya `= 125rb` (konstruksi `'"= '` di `web/ui-calendar.js:206`
  menutup atribut + tag, lalu `= ` jadi teks); dibuktikan ulang dengan
  `startsWith('=')` + screenshot — BUKAN bug aplikasi.

## Temuan Sampingan saat Verifikasi (BUKAN regresi Fase A — dilaporkan, tidak diperbaiki di PR ini)

1. **Tema Pixel: judul + angka hero terpotong di 360px**
   (`inta-360-hero-theme-pixel.png`): judul "Ringkasan" (font pixel ~2x
   lebih lebar) menabrak pil bulan "(1 Nov - 30 Nov 2026)"; nilai net
   worth "Rp 12.900.0…" terpotong; nilai strip "+Rp 8.00…" /
   "-Rp 100.…" terpotong. Cacat lebar font Pixel yang SUDAH ADA sebelum
   Fase A (audit-051 sudah mencatat risikonya; dashboard data asli di
   Pixel memang belum terverifikasi). **Kontras Pixel LOLOS (6,30)** —
   yang gagal hanya lebar. A1 justru meringankan judul ("Ringkasan
   Finansial" → "Ringkasan"). Di luar 11 saran; ranah Pixel — tindak
   lanjut gelombang Pixel berikutnya.
2. **Baris dompet bank non-utama: nama hilang + saldo menabrak ikon**
   (terlihat di `inta-360-aktif-tengah.png`, dan IDENTIK di bukti A2
   `sesudah-360-aktif-tengah.png`): tombol detail hanya 118px (terjepit
   pil "Jadikan Utama" 124px + tombol edit 44px) sehingga blok nama 0px
   + saldo "Rp 4.975.000" (93px) menabrak ikon sejauh ~23px. Pemicu:
   dompet bank BUKAN utama dengan saldo ≥ ~Rp 1jt di 360px
   (`web/ui-wallets.js:88-131`, TIDAK disentuh A1/A2). Cacat SUDAH ADA
   di v3.20.22, bukan regresi penggabungan. Di luar 11 saran (saran 2
   hanya header kartu) — tindak lanjut.
3. **Label nav bawah "Dashboard" TAMPAK terpotong di screenshot** —
   diukur: label 65px dalam tab 70px, scrollWidth = clientWidth
   (TIDAK terpotong). Yang terlihat adalah artefak render 2x (huruf
   terakhir rapat ke tepi). Bukan bug.

## Belum Diverifikasi

- Pengujian manual di HP Liandi (daftar lengkap di change log + PR):
  header 360px online + offline, kartu Dompet, hero tema Emerald/Pink
  di bawah cahaya terang, kalender dengan angka besar (mis. "+12,5 jt"),
  rasa 5 baris Transaksi Terakhir, sparkline di kunjungan pertama
  (Slow 4G), kartu "Mulai di sini" dengan akun baru, strip budget
  diketuk → Budgeting, edit/hapus dari Transaksi Terakhir, persistensi
  kartu "Mulai di sini" lewat tutup-buka aplikasi + logout.
- Widget Android (Fase B) — PR terpisah; tidak ada di branch ini.
- Keputusan merge oleh Paijo (verifikasi independen + CI `verify` pada
  PR).
- First paint di 4G pelan + offline reload di HP Liandi (ukuran sandbox:
  salinan lokal `dist/`, bukan situs live).

# Bagian 2 — Fase B

## Cakupan

Program DASHBOARD + WIDGET dari audit dashboard v3.20.22
(`~/workspace/audit-dashboard-widget-v3-20-22.md`, 12 saran). **FASE B =
saran 10 saja (widget Android layar utama)** — dikerjakan sesudah Fase A
(PR #25, 11 saran in-app). Urutan merge yang direncanakan: hotfix
3.20.24 → Fase A 3.20.25 → Fase B 3.20.26.

- Saran 10 — Widget Android layar utama: saldo + runway + tombol "Catat"
  di layar utama HP, plus 4 ikon shortcut PWA yang berbeda (bagian dari
  saran yang sama: shortcut yang tidak tertukar).

Tidak menyentuh: 11 saran Fase A (ada di PR #25), tema Pixel, checklist,
Kantor Paijo, produksi, cron, migrasi DB, secret, CSP, dependensi baru.
CSP utuh (`script-src 'self'`), nol perubahan `package.json` selain nomor
versi, nol dependensi npm baru.

## Temuan / Akar Masalah (ringkas — detail penuh di LAPORAN-FASE-B.md)

1. **Widget tidak bisa tarik data sendiri.** Widget native tidak bisa
   membaca Supabase langsung (butuh token sesi di native storage +
   tidak offline) dan tidak bisa tahu kapan WebView menulis sesuatu.
   Satu-satunya arsitektur yang benar: **snapshot-push** — aplikasi
   mendorong cuplikan kecil tiap ada data baru; widget hanya
   menampilkan cuplikan terakhir + stempel waktu.
2. **Kandidat `@capacitor/preferences` DITOLAK (diverifikasi, lalu
   ditolak):** (a) tidak ada refresh seketika — satu-satunya pemicu
   adalah `updatePeriodMillis` (minimum 30 menit, di-batch OS saat
   Doze), jadi saldo basi 30+ menit adalah perilaku normal; (b)
   kopling ke detail implementasi plugin lain (file SharedPreferences
   `CapacitorStorage`); (c) tetap butuh mekanisme deep-link sendiri,
   jadi tidak menghemat apa-apa. Dipilih: **plugin Capacitor kecil
   `WidgetSnapshot` buatan sendiri** — file SharedPreferences eksplisit
   milik sendiri (`mykeuguech_widget`), `pushSnapshot()` menulis prefs
   DAN langsung me-refresh widget, nol dependensi baru.
3. **Ikon shortcut PWA identik.** Keempat shortcut memakai
   `icon-192.png` yang sama — tidak tertukar fungsinya, tapi tidak bisa
   dibedakan sekilas di layar utama.

## Perubahan yang Diterapkan

### Fase B — `feat/dash-b-widget-android` (3 commit, 21 file, +1410/−37 vs main 985d0a8)

1. **Web-side push — `web/widget-snapshot.js` (BARU, ~317 baris) +
   `build.mjs` (1 baris):** IIFE klasik tanpa import. Fungsi murni +
   teruji: `formatWidgetAmount` ("Rp 45,2 jt" / "Rp 320 rb" /
   "Rp 1,2 M"), `formatWidgetTime`, `parseSaldoText` (fallback baca
   `#dash-saldo-aktif`), `buildWidgetSnapshot` (validasi skema v1),
   `collectWidgetSnapshotData` (saldo dari `walletBalances()` →
   fallback DOM; runway dari `computeCashflowRunway` — fungsi yang
   SAMA dengan strip dashboard, bukan rumus kedua).
   `pushWidgetSnapshot({force})`: async, **tidak pernah throw**;
   no-op di web/PWA; debounce 5 detik (kecuali force); diagnostik di
   `window.__mkWidgetSnapshot`. Hook idempotent: bungkus
   `root.renderAll` (dorong tiap selesai render), plugin App
   `appStateChange` → `isActive === false` → push paksa, fallback
   `visibilitychange` hidden → push paksa, visible → cek aksi
   peluncuran. Deep-link `consumeWidgetLaunchAction()` memakai **peta
   yang sama** dengan `handlePwaShortcutAction` (pengeluaran →
   `openForm('Pengeluaran')`, pemasukan, scan → form + 180ms
   `triggerReceiptOcr()`, budgeting → `switchView('budgeting')`).
   Skema snapshot v1: `{v:1, saldo, runway:{status, safeDaily,
   daysLeft, wallet}, updatedAt}` — saldo = uang aktif semua dompet
   (BUKAN net worth; keputusan desain yang didokumentasikan), runway
   status `aman|caution|deficit`. Aturan fail-soft: bila saldo DAN
   runway dua-duanya kosong, snapshot TIDAK dibangun. `build.mjs`:
   `'widget-snapshot.js'` di `WEB_MODULES` tepat setelah
   `'native-bridge.js'`.
2. **Kode native widget — `scripts/android-widget/` (BARU, 10 berkas)
   + `scripts/patch-android-project.mjs` (+~115 baris):**
   `WidgetSnapshotPlugin.java` (`@CapacitorPlugin(name=
   "WidgetSnapshot")`: `pushSnapshot` — validasi v1 + `updatedAt`,
   tulis `mykeuguech_widget` MODE_PRIVATE, `refreshAllWidgets` — +
   `getLaunchAction` consume-once + `handleOnNewIntent` untuk
   warm-start; tanpa jaringan/token); `MkWidgetProvider.java` (baca
   snapshot, format cermin JS, `PendingIntent` buka aplikasi req 1001
   + "Catat" req 1002 `FLAG_IMMUTABLE` — wajib target SDK 36,
   `refreshAllWidgets` kedua ukuran); `MkWidgetProvider4x2.java` /
   `MkWidgetProvider2x2.java` (subclass kosong — identitas komponen);
   layout 4×2 (saldo 20sp + runway 13sp + chip "＋ Catat" emerald +
   "diperbarui --.--") dan 2×2 (saldo 18sp + runway 12sp + updated
   10sp, tanpa tombol Catat); info XML 250dp×110dp / 110dp×110dp,
   targetCell 4×2 / 2×2, `updatePeriodMillis=1800000` (30 menit,
   batas minimum sistem); drawable latar slate-900 `#0f172a` + chip
   emerald-600 `#059669`. Patch script: `writeWidgetFiles` (salin
   4 Java + 6 XML, throw lantang bila template hilang),
   `patchAndroidManifestWidget` (2 `<receiver>` APPWIDGET_UPDATE +
   meta-data, `android:exported="true"`), `patchMainActivityWidget`
   (`registerPlugin(WidgetSnapshotPlugin.class)` sebelum
   `super.onCreate(`) — semua idempotent; fungsi lama (biometrik
   dkk.) TIDAK diubah. **TIDAK ada WorkManager** — widget hanya
   menampilkan JSON kecil yang hanya berubah saat aplikasi berjalan;
   WorkManager butuh dependensi `androidx.work` + Worker + wakeup
   tanpa manfaat (tidak ada data baru yang bisa ia ambil saat
   aplikasi mati).
3. **Ikon shortcut berbeda — `scripts/generate_icons.mjs` (ganti)
   + `web/icons/shortcut-*.png` (BARU, 4 berkas) +
   `web/manifest.webmanifest` (4 baris):** `createPNG()` byte-identik
   (fungsi lama dipertahankan) — `icon-192/512/maskable.png` TIDAK
   berubah (dicek sha256 vs main, § Verifikasi). `createShortcutPNG`
   baru: pengeluaran rose-600 `#e11d48` + minus; pemasukan
   emerald-600 `#059669` + plus; scan amber-600 `#d97706` + braket
   scan; budgeting indigo-600 `#4f46e5` + 3 batang grafik. Manifest:
   tiap shortcut menunjuk ikonnya sendiri; nama/URL `?action=`/
   deskripsi tidak berubah. `build.mjs` sudah menyalin seluruh
   `web/icons/` → `dist/icons/`, jadi tidak ada perubahan build
   untuk ikon.
4. **Tes — `tests/widget-android.test.js` (BARU, 8 tes):**
   format/validasi/pagar snapshot; kumpul data dari
   `walletBalances()` + `computeCashflowRunway`; push fail-soft
   (web/PWA → false, plugin hilang → false, plugin throw → false,
   plugin sukses → true + payload v1) + debounce 5 detik; dispatch
   aksi deep-link (peta = shortcut PWA); wiring build + pagar (tanpa
   import/require/fetch/token); simulasi patch (patch 2× terhadap
   android/ scaffold di `os.tmpdir()` — 4 Java + 6 XML ada, manifest
   2 receiver + APPWIDGET_UPDATE, MainActivity registrasi plugin,
   `FLAG_IMMUTABLE`, idempotensi tepat 1); XML well-formed + atribut
   wajib; 4 ikon shortcut (4 shortcut, 4 ikon berbeda, berkas ada,
   signature PNG valid, tidak lagi memakai icon-192).
   (Catatan: draf awal LAPORAN-FASE-B menyebut "7 tes" — berkas
   final berisi **8** blok `test()`; angka 8 yang dipakai di semua
   hitungan.)

### Rebase ke main hotfix — `985d0a8` (PR #24) → v3.20.26

Baseline main baru diukur dulu: **698 tes lolos** (651 + 47 hotfix),
satu zona WIB, di checkout bersih `985d0a8` (worktree
`/tmp/mykeu-base-985d0a8`).

| Konflik / penyesuaian | Penyelesaian |
|---|---|
| `tests/ub-style-precache.test.js` — SATU-SATUNYA konflik isi | Kedua sisi mengubah baris yang sama (82 → 85 hotfix/Pixel, 82 → 83 Fase B). Diselesaikan ke **86**: main 85 + 1 modul baru. Lihat koreksi angka di bawah — ini penting. |
| `build.mjs` | Gabung OTOMATIS — baris `widget-snapshot.js` (Fase B, WEB_MODULES) + blok Pixel hotfix (rewrite font + verifikasi + salin `web/pixel/`) di wilayah berbeda; keduanya utuh. |
| `web/manifest.webmanifest`, `scripts/patch-android-project.mjs`, `scripts/generate_icons.mjs` | Gabung OTOMATIS (hotfix tidak menyentuh ketiganya). |
| `web/supabase-auth.js` | TIDAK disentuh Fase B — heartbeat hotfix `touchOwnActivity()` utuh (terverifikasi ada pasca-rebase). |
| Versi | 3.20.24 → **3.20.26** di semua tempat (package.json, Index.html, updates.html, README, pin tes android-m3 / pro-web-ui ×3 / wave-v320 + argumen versi simulasi patch di tes widget 3.20.22 → 3.20.26). PR #25 mengambil 3.20.25 — tidak ada tabrakan nomor. |
| `src/updates.html` | Kartu terbuka baru v3.20.26 (7 baris); kartu hotfix v3.20.24 jadi `<details>` 6 item — memakai blok details yang SAMA PERSIS isinya dengan yang dibuat Fase A di PR #25 (isi dl diverifikasi identik byte-per-kata, hanya spasi), supaya penggabungan nanti tidak bentrok isi; "Menampilkan 45 rilis" → **"46 rilis"**. Kartu Fase A v3.20.25 BELUM ada di main — tidak dikarang. |
| Tes pasca-rebase | **706/706 WIB + 706/706 UTC** (698 baseline hotfix + 8 widget); `check-syntax` lolos. |
| Build pasca-rebase | `dist/version.json` v3.20.26 / 3020026, releaseId 2026-11-29-v3.20.26; `dist/index.html` 365 KB; 58 file `dist/app/`; SW precache 86 entri. |

### KOREKSI ANGKA PRECACHE — penugasan menyebut main = 82, yang benar 85

Penugasan rebase memperkirakan main `985d0a8` = 82 entri dan Fase B =
83. **Itu keliru — dan diukur, bukan diasumsikan:** build nyata di
checkout bersih `985d0a8` menghasilkan **22 vendor assets, 57 app
assets**, dan tes `ub-style-precache` di main LOLOS pada angka **85**
(6 shell + 22 vendor + 57 app). Penyebab selisih: tema Pixel (PR #23,
merge sebelum hotfix) menambah **+3 entri vendor** (pixel.css + woff2
+ OFL.txt) — 82 → 85 — yang tidak ikut dihitung dalam perkiraan
penugasan. Jadi angka yang benar di branch ini: **85 + 1
(widget-snapshot.js) = 86** (6 shell + 22 vendor + 58 app; 85 file
unik — `./` + `./index.html` dua kunci untuk satu file, mekanisme yang
sudah dijelaskan audit-050). Tes `ub-style-precache.test.js` di
branch ini mem-pin **86** dengan komentar yang menjelaskan
perhitungannya. **Dampak ke depan:** Fase A (PR #25) membangun 85
entri di branch-nya — SAMA dengan main — karena Fase A tidak menambah
modul web yang ter-precache. Jadi angka 86 TETAP BENAR baik Fase A
merge sebelum maupun sesudah Fase B; tidak ada penyesuaian precache
yang tertunda karena urutan merge. (Bila suatu gelombang menambah
modul app baru, angka ini harus diukur ulang dari build nyata —
jangan salin dari PR lain.)

## Verifikasi

- **PASS (`node --test`, TZ=Asia/Jakarta): 706/706 lolos, 0 gagal**
  (baseline main 698 + 8 widget). Dijalankan 2× (sebelum + sesudah
  simpan bukti) — stabil 706/706.
- **PASS (`node --test`, TZ=UTC): 706/706 lolos, 0 gagal.**
- **PASS (`node scripts/check-syntax.mjs`):** 117 JS/MJS, 14
  TypeScript, 3 skrip inline HTML (115 → 117: + modul web +
  + 1 file tes).
- **PASS (`node build.mjs`):** `dist/version.json` **v3.20.26 /
  3020026**, releaseId 2026-11-29-v3.20.26; `dist/index.html` 365 KB;
  58 file `dist/app/` termasuk `dist/app/widget-snapshot.js`
  (5.415 B); `dist/index.html` memuat `widget-snapshot.js` 1×
  (script src) dan `dist/sw.js` memasukkannya ke `ASSETS_TO_CACHE`;
  manifest di dist memuat 4 `shortcut-*.png`; SW precache **86
  entri** (85 file unik), 0 hilang; CSP `script-src 'self'` utuh.
- **PASS (`git diff --check`):** exit 0.
- **PASS (simulasi patch Capacitor CLI ASLI — bukti
  `~/workspace/dash-intb-evidence/simulasi-patch-cap.log`):**
  `node node_modules/@capacitor/cli/bin/capacitor add android` →
  patch → `cap sync android` → patch. Sesudah patch #1: 4 berkas
  Java widget, 2 info XML, receiver 4×2 dan 2×2 masing-masing 1×,
  `registerPlugin(WidgetSnapshotPlugin.class)` 1×, `versionName
  "3.20.26"`. Sesudah `cap sync` (SEBELUM patch #2): 4 berkas Java
  tetap ada, receiver tetap 1× — sync tidak menghapusnya. Sesudah
  patch #2: tetap 4 Java + 2 info XML + 2 layout XML + 2 drawable
  XML, receiver 1× tiap ukuran, registrasi 1×, APPWIDGET_UPDATE 2×
  (satu per receiver — benar), `FLAG_IMMUTABLE` 2× (kedua
  PendingIntent — benar). Aset hasil sync memuat
  `widget-snapshot.js` + 4 ikon shortcut. (`npx cap` tidak dipakai —
  jalur `node …/bin/capacitor` langsung, seperti yang dibuktikan B2.)
- **PASS (safety check ikon — sha256):** `icon-192.png`,
  `icon-512.png`, `icon-maskable.png` **byte-identik** dengan
  `origin/main` (49093c03…, 7412a3b1… ×2). 4 ikon shortcut baru
  punya hash berbeda satu sama lain (76cc096c…, d8ca9d91…,
  dabbb672…, 9f3a83dc…).
- **Catatan kejujuran selama pengerjaan:** (a) Lingkungan tes
  disiapkan seperti pelajaran PR #12: symlink `node_modules` (hanya
  baca) dari worktree utama + SALINAN NYATA `web/vendor/` dari
  `~/workspace/vendor-good/` (diregenerasi segar) — symlink
  DIHAPUS sebelum PR dibuka; `web/vendor/` gitignored; `android/`
  hasil simulasi `cap add` DIHAPUS sesudah simulasi (tidak
  ter-ignore, tidak boleh ikut ke PR). (b) `grep -c WidgetSnapshot
  dist/index.html` di runbook memberi 0 — BUKAN karena wiring
  gagal: `WidgetSnapshot` (kapital) adalah nama plugin di dalam
  berkas JS, sementara `dist/index.html` memuat modul lewat nama
  berkas (`widget-snapshot.js`, 1×) — dan tes #5
  (`widget-android.test.js:210`) memeriksa wiring dengan cara yang
  benar + lolos; precache + `dist/app/` membuktikan modul
  terkirim. (c) VM memakai Node 24.22.1 (runbook menyebut Node 22
  sesuai CI) — tes + build lolos di VM; CI `verify` pada PR tetap
  menjadi penentu. (d) Baseline 698 + angka precache 85 diukur di
  checkout bersih `985d0a8` yang terpisah (`/tmp/mykeu-base-985d0a8`,
  dihapus sesudah dipakai), bukan diasumsikan dari laporan Fase A.

## Temuan Sampingan saat Verifikasi (BUKAN regresi Fase B — dilaporkan, tidak diperbaiki di PR ini)

Tidak ada. Satu catatan dari (b) di atas: ekspektasi grep runbook
(`WidgetSnapshot` kapital di `dist/index.html`) tidak cocok dengan
cara build memuat modul (nama berkas) — runbook Fase B sebaiknya
diperbaiki ke `grep -c "widget-snapshot" dist/index.html` (harus 1)
pada gelombang berikutnya; tes unit sudah memeriksa dengan benar.

## Belum Diverifikasi

- Build APK/AAB via CI (`android-build.yml`, `workflow_dispatch` →
  `debug-apk`) pada branch ini: AAPT menerima XML widget? Gradle
  mengompilasi 4 berkas Java? `previewLayout`/`targetCell*` lolos di
  compileSdk 36? — hanya CI yang bisa membuktikan.
- Ketahanan terhadap `cap sync` di CI (simulasi lokal membuktikan
  logika patch script + perilaku `cap` asli di VM, bukan perilaku
  `cap` di runner CI).
- Pengujian manual di HP Liandi (checklist lengkap LAPORAN-FASE-B.md
  §6, 10 item): widget muncul di pemilih sebagai 2 entri + preview
  benar; ukuran 4×2/2×2 pas + terbaca; saldo + runway sama dengan
  aplikasi sesudah buka aplikasi dan sesudah ke background; stempel
  waktu berubah + saldo basi terlihat jujur (>30 menit); ketuk widget
  → aplikasi terbuka; ketuk "＋ Catat" → form Pengeluaran (warm-start
  DAN cold-start); widget tetap ada + benar sesudah reboot dan
  sesudah update aplikasi; baterai tidak terasa boros; 4 ikon
  shortcut berbeda + tetap membuka aksi yang benar; privasi (saldo
  tampil di layar utama — bila tidak nyaman, opsi widget tanpa
  nominal adalah 1 perubahan layout, bukan arsitektur baru).
- Keputusan merge oleh Paijo (verifikasi independen + CI `verify`
  pada PR).

### Rebase ke main Fase A — `9c54a29` (PR #25) → v3.20.26

PR #25 (Dashboard Fase A, v3.20.25) merge 2026-11-29 ~02:46 WIB
(merge `9c54a29`), jadi PR #26 harus direbase sebelum merge. Baseline
main baru: **728 tes** (698 hotfix + 30 Fase A), diverifikasi Paijo
(728/728 WIB+UTC di head `0987413`). Rebase dikerjakan di worktree
`~/workspace/mykeuangan-dash-b`, branch `feat/dash-b-widget-android`
(head lama `06b4105`, base lama `985d0a8`). Commit 1–3 terap bersih;
commit 4 (`06b4105`) berhenti dengan **8 konflik**.

| Konflik | Penyelesaian |
|---|---|
| `package.json` | Versi → **3.20.26**; diff vs HEAD hanya baris versi. |
| `src/Index.html` | HEAD + 2 string versi → 3.20.26; `mk-month-picker` Fase A utuh; diff vs HEAD hanya 2 baris. |
| `tests/android-m3-ui.test.js`, `tests/pro-web-ui.test.js`, `tests/wave-v320-upgrades.test.js` | Dipulihkan dari HEAD + sed pin 3.20.25 → 3.20.26; diff vs HEAD tepat 5 baris pin; diff vs `06b4105` kosong. |
| `README.md` (4 blok) | Semua blok hanya beda versi → 3.20.26. **Plus koreksi urutan changelog hasil auto-merge yang salah:** entri Fase A (3.20.25) tadinya jatuh DI BAWAH entri hotfix (3.20.24); diurutkan ulang 3.20.26 → 3.20.25 → 3.20.24. Entri Fase B diperbarui: "Total suite **706 tes**" → "**736 tes** (728 baseline v3.20.25 + 8 baru)"; "85 main v3.20.24" → "85 main v3.20.25"; kalimat "v3.20.25 belum merge … angka precache akan bergeser" diganti fakta: Fase A sudah merge duluan, precache tetap 86. |
| `src/updates.html` (5 blok) | Kartu terbuka = **Fase B v3.20.26** (7 baris; "706 tes" → "736 tes" di baris "Yang Belum Terverifikasi"). Kartu **Fase A v3.20.25** (7 baris, utuh dari main) dijadikan `<details>` tepat di bawah kartu terbuka, memakai pola `<details>` hotfix yang sama. Kartu hotfix v3.20.24 (`<details>`, 6 item) dipertahankan sekali — blok details Fase B byte-identik dengan Fase A, jadi tidak ada duplikasi isi. Label jumlah rilis: **"46 rilis" → "47 rilis"**. |
| `anti-slop/audit-052-dashboard-widget-2026-11-29.md` (add/add) | Digabung jadi SATU file ini (lihat `CATATAN PENGGABUNGAN` di atas): Bagian 1 = Fase A utuh dari `## Cakupan` (334 baris main), Bagian 2 = Fase B utuh dari `## Cakupan` (263 baris branch); header + Status baru; catatan gabungan Fase B dibuang (diganti CATATAN PENGGABUNGAN). |
| `tests/ub-style-precache.test.js` | Bukan konflik (pin 86 sudah benar di kedua sisi). Komentar diperbarui: label "main v3.20.24" → "main v3.20.25" di pesan assertion + catatan rebase ke-2 ("main tetap 85 entri — Fase A tidak menambah modul ter-precache"); catatan rebase pertama (985d0a8, v3.20.24) dipertahankan sebagai sejarah. Pin tetap **86**. |

**KOREKSI ATAS PENUGASAN REBASE — "46 rilis tetap" keliru.** Penugasan
menyebut kartu Fase B ditambah dengan "46 rilis tetap". Itu salah:
main `9c54a29` SUDAH menampilkan 46 rilis (45 hotfix + 1 kartu Fase A);
menambah kartu Fase B menjadi **47**. Tes `tests/pro-web-ui.test.js:232-233`
menghitung `data-release-card` di runtime dan mencocokkannya dengan
label statis, jadi angka 47 dipaksakan tes — bukan pilihan. Bukti:
`grep -c data-release-card` = 47 di `src/updates.html` maupun di
`dist/index.html` hasil build.

**Dua insiden saat rebase (dipulihkan + diverifikasi, dicatat agar tidak
terulang):**
1. `git checkout --theirs src/Index.html` diam-diam MENGHAPUS markup
   header Fase A (`mk-month-picker` jadi 0) karena berkas branch
   mendahului Fase A. Dipulihkan via `git show HEAD:src/Index.html` +
   sed 2 string versi; diff vs HEAD = 2 baris. **Jangan pernah
   `--theirs` satu berkas utuh bila sisi lain punya perubahan yang
   tidak berkonflik — selesaikan markernya saja.**
2. Skrip Python penyelesai konflik memakai regex `re.S` + `.*` sesudah
   `>>>>>>>` yang menelan sampai akhir berkas, memotong ketiga berkas
   tes (133/167/135 baris vs HEAD 143/457/795). Dipulihkan dari HEAD +
   sed pin saja; diff terverifikasi. **Jangan pernah pakai DOTALL
   `.*` sesudah marker konflik; periksa panjang berkas sesudah
   penyelesaian berskrip.**

**Verifikasi pasca-rebase (worktree, node_modules symlink dari repo
utama + salinan vendor ASLI dari `~/workspace/vendor-good/` — vendor
worktree tadinya stale, `tailwind.min.css` 60.110 B, diganti yang segar
60.664 B):**
- `node --test` TZ=Asia/Jakarta: **736/736 lolos, 0 gagal** (698 baseline
  hotfix + 30 Fase A + 8 Fase B).
- `node --test` TZ=UTC: **736/736 lolos, 0 gagal.**
- `node scripts/check-syntax.mjs`: lolos (120 JS/MJS, 14 TypeScript,
  3 skrip inline HTML).
- `node build.mjs`: `dist/version.json` **v3.20.26 / 3020026**,
  releaseId 2026-11-29-v3.20.26; `dist/index.html` 386 KB; **58 file
  `dist/app/`** termasuk `widget-snapshot.js`; SW precache **86 entri**
  (6 shell + 22 vendor + 58 app — komposisi dikonfirmasi baris build
  "22 vendor assets, 58 app assets" + tes `ub-style-precache` lolos).
  Manifest dist: 4 shortcut dengan 4 ikon berbeda
  (`shortcut-pengeluaran/pemasukan/scan/budgeting.png`); 47 kartu rilis
  di `dist/index.html`.
- `w-[120px]` ada di CSS Tailwind segar; `mk-month-picker` 3× di
  `src/styles.html` + 1× di `src/Index.html`.

Hasil rebase: head baru **`f396c29`** (4 commit Fase B di atas
`9c54a29`, riwayat linear, working tree bersih). CI `verify` PR #26
pada head baru menyusul setelah push (force-with-lease); statusnya
dicatat di laporan integrator, bukan di sini.
