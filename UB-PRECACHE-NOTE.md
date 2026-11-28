# Catatan worker item 3 + 5 — "1 update besar" (paket aman)

Branch: `fix/ub-style-precache` (dari `origin/main` 8bd049a, v3.20.21).
Semua angka di bawah terukur di build segar + Chromium 159 headless
(Playwright, `~/.cache/ms-playwright/`), viewport ponsel 390×844,
`dist/` disajikan lewat `http://127.0.0.1:8901/` (metode audit 7d —
Chromium sandbox tidak bisa menembus proxy egress ke github.io).
Log mentah: `ub-measure-logs/` di branch ini.
Alat ukur: `~/workspace/7d-work/measure.mjs` (dipakai ulang tanpa ubah),
`ub-probe-fcp.mjs` + `ub-probe-lcp.mjs` (probe FCP/LCP rinci),
`ub-measure-precache.mjs` (metode (a)).

## Item 3 — KEPUTUSAN: DITOLAK (tidak masuk branch)

Pemindahan blok `<style>` inline ke file CSS eksternal **terukur
memperburuk first paint di Slow 4G di SEMUA varian yang dicoba**,
termasuk setelah dua putaran perbaikan (preload). Sesuai instruksi
tugas ("lebih baik dicatat daripada dipaksa"), perubahan item 3
di-REVERT penuh — branch ini kembali identik byte dengan baseline
v3.20.21 (cache id SW `9a20854ef466`, `dist/index.html` 343.829 byte).
Yang tertinggal dari item 3 hanyalah bukti ukur + tes kunci
(`ub-3-lock` di `tests/ub-style-precache.test.js`).

### Angka ukur — Slow 4G cold load (1,6 Mbps, RTT 150 ms), 2 run tiap kondisi

| Kondisi | Load (ms) | LCP (ms) | FCP (ms, probe) |
|---|---|---|---|
| Baseline — style inline | 7.609 / 7.683 | 2.708 / 2.712 | 2.264 / 2.272 |
| Eksternal, tanpa preload | 7.930 / 8.060 | 3.416 / 3.256 | 2.692 / 2.732 |
| Eksternal + preload mk-theme.css | 8.096 / 7.613 | 3.200 / 2.912 | 2.472 / 2.512 |
| Eksternal + preload tema + 3 subset Phosphor (7 preload) | 7.617 / 7.603 | 2.800 / 2.820 | 2.376 / 2.392 |
| **Setelah revert (keadaan branch ini)** | **7.603 / 7.604** | **2.696 / 2.700** | — ( = baseline) |

Varian terbaik sekalipun (7 preload) masih konsisten lebih buruk dari
baseline: LCP +92 s.d. +108 ms (+3,4–4,0%), FCP +104 s.d. +128 ms
(+4,6–5,6%). Warm reload LCP juga memburuk (+~170 ms: 380/360 →
532/544). Load total tidak berubah; cold-load LCP terlalu berisik
untuk dipakai (baseline 304/568) — Slow 4G LCP + FCP yang dipakai
sebagai penentu karena sangat stabil antar-run (baseline 2.708/2.712,
selisih 4 ms).

### Mekanisme (terbukti dari resource timing, bukan dugaan)

1. Tanpa preload: `mk-theme.css` baru mulai diunduh ~1.949 ms (parser
   baru mencapai `<link>`-nya di akhir `<head>`); FCP (2.732 ms)
   terjadi tepat setelah CSS itu selesai (2.679 ms) — first paint
   TERKUNCI pada file CSS eksternal.
2. Dengan preload tema: fetch mulai ~185 ms, selesai ~1.171 ms — tapi
   FCP tetap 2.472 ms karena first paint juga tertahan pada stylesheet
   `<head>` yang PALING AKHIR ditemukan (subset Phosphor, ditemukan
   parser ~1.900 ms, selesai ~2.350 ms).
3. Dengan 7 preload: semua CSS mulai ~180 ms dan selesai ≤1.811 ms,
   tapi FCP tetap 2.376 ms — pipa 1,6 Mbps yang sama harus membawa
   byte ekstra (CSS kini di koneksi paralel yang berebut bandwidth
   dengan aliran HTML + `supabase.js` 221 KB). Saat inline, 29,5 KB
   CSS itu "menumpang" di dalam aliran HTML yang memang sedang
   diunduh — tidak ada koneksi/rebutan tambahan.
4. Offline TIDAK rusak di varian manapun (shell tampil lengkap,
   1.144 karakter, v3.20.21) dan CSP tidak berubah — yang rusak hanya
   first paint. Itu sudah cukup untuk menolak.

### Koreksi angka "33.642 byte" (penting untuk audit-050)

Blok `<style>` yang sebenarnya di `dist/index.html` v3.20.21 adalah
**29.570 byte isi CSS** (29.586 karakter termasuk tag) — BUKAN
33.642 byte. Angka 33.642 adalah artefak regex naif
`/<style[^>]*>([\s\S]*?)<\/style>/`: teks literal `<style>` di dalam
**komentar CSP** `src/Index.html` (offset 918, kalimat "<style> di
src/styles.html juga tetap inline") cocok sebagai pembuka, sehingga
regex menyapu ~4 KB markup head (meta CSP, title, link, preload,
komentar) sampai ke `</style>` yang asli. `dist/index.html` punya
TIGA kemunculan tekstual `<style` tapi hanya SATU elemen `<style>`
asli. Audit-050 / change log baru HARUS memakai 29.570 byte (atau
"~29,6 KB"), jangan mengulang 33.642. (File hasil ekstraksi saat
percobaan: `src/mk-theme.css` 29.571 byte — isi identik byte dengan
blok inline + newline akhir; sudah dihapus saat revert.)

## Item 5 — Ukur ulang byte precache SW (build segar v3.20.21)

### Hasil (82 entri, 0 file hilang)

| Metode | Byte | Keterangan |
|---|---|---|
| (a) Jumlah ukuran file di disk, **per entri** daftar precache | **2.562.496** | `./` dan `./index.html` dihitung 2× (dua kunci cache) |
| (a') Jumlah ukuran **file unik** | **2.218.667** | tanpa ganda |
| (b) Jumlah byte cache di Chromium (metode audit 7d: `caches.keys()` → jumlah `blob().size` per entri, setelah cold load + 4 dtk) | **2.562.496** (run 1 dan run 2, identik) | = metode (a) per-entri, persis |

Alat metode (a): `ub-measure-precache.mjs` (di branch ini).

### Penjelasan selisih vs klaim 7d (2.554.312) dan sweep (2.219.080)

- **Klaim 7d 2.554.312 BENAR** — itu angka metode (b) pada build
  cabang 7d: log `~/workspace/7d-work/after-v32021.log` mencatat
  `cachesInfo: entries 82, bytes 2554312` (persis sama).
- **Sweep 2.219.080 BENAR** — itu angka metode (a') file unik.
- **Selisih 335.232 byte = tepat satu `index.html` pada build sweep.**
  Daftar precache SW memuat `'./'` DAN `'./index.html'` sebagai dua
  kunci cache berbeda untuk file yang sama; browser menyimpan
  keduanya (`cache.addAll`), jadi jumlah per-entri melebihi jumlah
  file unik tepat sebesar satu index.html. Bukti pada build yang
  sama: 2.562.496 − 2.218.667 = 343.829 = persis ukuran
  `index.html` build ini. Mekanisme ini juga dikunci tes `ub-5a`.
- Sisa selisih kecil (bukan selisih metode): klaim 7d vs ukur-ulang
  saya (metode b) = **+8.184 byte (+0,32%)** — `index.html` build
  ini 343.829 byte vs ~335–340 KB pada build 7d (isi `updates.html`/
  CSS tema yang sama; sumber persisnya tidak ditelusuri lebih jauh,
  masih dalam noise antar-build). File unik saya 2.218.667 vs sweep
  2.219.080 = **−413 byte (−0,02%)**, kemungkinan build sweep dari
  tree/keadaan berbeda — dicatat apa adanya, bukan disembunyikan.
- Rekomendasi untuk audit-050: nyatakan SELALU metodenya. Angka
  yang sebaiknya dikutip sebagai "byte precache SW" adalah
  **2.562.496 byte (82 entri, metode per-entri/browser)** dengan
  catatan kaki "file unik 2.218.667 byte; selisihnya satu
  `index.html` 343.829 byte yang ter-precache dua kali (`./` dan
  `./index.html`)". Jangan kutip 2.219.080 sebagai "total precache"
  tanpa kualifikasi — itu total file unik, bukan isi cache browser.
- Seandainya item 3 jadi (TIDAK jadi): 83 entri, (a) 2.534.967,
  (a') 2.219.688 — angka ini hanya arsip percobaan, JANGAN dipakai.

## Yang berubah di branch ini (final, setelah revert item 3)

- `tests/ub-style-precache.test.js` (BARU): 2 tes — `ub-5a` (hubungan
  metode precache, 82 entri) dan `ub-3-lock` (kunci keputusan item 3:
  style tetap inline; percobaan ulang harus memperbarui tes ini +
  melampirkan angka ukur).
- `UB-PRECACHE-NOTE.md` (file ini).
- `ub-measure-precache.mjs` (alat metode (a)), `ub-probe-fcp.mjs`,
  `ub-probe-lcp.mjs` (alat probe FCP/LCP), `ub-measure-logs/`
  (10 log ukur: before ×2, after-no-preload ×2,
  after-theme-preload ×2, after-7-preload ×2, after-revert ×2).
- TIDAK ADA perubahan pada kode aplikasi, build, SW, CSP, config,
  Kantor Paijo, checklist, audit-046, atau change log 7d.
  TIDAK ada bump versi (`dist/version.json` tetap v3.20.21).

## Verifikasi

- Tes: **628/628 WIB** dan **628/628 UTC** (baseline 626 + 2 tes baru).
- `node scripts/check-syntax.mjs`: OK (108 JS/MJS, 14 TS, 3 inline).
- `git diff --check`: bersih.
- Build produksi: `dist/index.html` 343.829 byte, 57 file `dist/app`,
  57 tag `<script defer>`, `supabase.js` TANPA defer, 3 preload,
  CSP `script-src 'self'`, SW precache 82 entri, cache id
  `mykeuangan-9a20854ef466` (identik dengan baseline).
- Performa pasca-revert terkonfirmasi kembali ke baseline
  (Slow 4G LCP 2.696/2.700 vs baseline 2.708/2.712).

## Yang TIDAK dikerjakan / belum terverifikasi

- Item 3 TIDAK dikerjakan (ditolak terukur — lihat atas). Opsi masa
  depan bila koordinator mau mencoba lagi: (a) critical-CSS kecil
  tetap inline + sisanya eksternal; (b) gabung tema ke
  `tailwind.min.css` (satu file, tanpa request tambahan) — keduanya
  WAJIB diukur ulang Slow 4G FCP/LCP 2 run sebelum diterima.
- Skor Lighthouse, HP sungguhan, dan dashboard setelah login tetap
  tidak terukur di sandbox (keterbatasan yang sama seperti audit 7d).
- Pengukuran di atas memakai salinan lokal `dist/` (server
  `127.0.0.1`), bukan situs live — sama seperti audit 7d.

## Langkah tes manual untuk Liandi (setelah PR ini merge)

1. Buka aplikasi di HP dengan sinyal 4G pelan (bukan Wi-Fi): layar
   awal (skeleton loader) harus tampil ~2,7 detik (LCP) — sama
   seperti v3.20.21, TIDAK lebih lambat. Bila terasa lebih lambat
   dari biasa, laporkan.
2. Offline reload: matikan data/Wi-Fi, tutup lalu buka lagi aplikasi
   — shell (menu + v3.20.21) harus tampil lengkap seperti biasa.
3. Tidak ada yang berubah secara visual — tema/warna/dark mode harus
   persis sama (item 3 memang tidak jadi, jadi tidak ada risiko
   visual; langkah ini hanya konfirmasi).
