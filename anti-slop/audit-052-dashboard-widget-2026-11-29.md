# Audit 052: Dashboard Fase A — Header/Kontras (A1) + Widget Baru (A2) — 2026-11-29

Status: Complete (2 branch pekerja + integrasi di branch `fix/dashboard-fase-a` dari `origin/main b7cba8f`, v3.20.23 tema Pixel — bump versi ke v3.20.24 dilakukan saat integrasi; PR BELUM dibuat — integrator yang membuka, Paijo yang verifikasi + merge; pengujian manual di perangkat fisik belum dilakukan)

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
