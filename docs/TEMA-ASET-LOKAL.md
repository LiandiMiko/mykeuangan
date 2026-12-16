# Tema & Aset Lokal — Keputusan Liandi 16 Des 2026

Keputusan Liandi (16 Des 2026 11:57 WIB): **tema/aset/font/animasi
dibundel di dalam aplikasi; ukuran aplikasi besar tidak masalah;
yang penting animasi + pindah tema tidak lemot; database saja yang
online.**

## Artinya untuk kode

- Semua aset tema adalah berkas lokal repo sendiri yang disalin
  build ke `dist/vendor/` (font Press Start 2P + VT323 + backsound
  Pixel di `web/pixel/`, Plus Jakarta Sans di `web/plus-jakarta/`,
  Inter/Phosphor/Chart.js di `web/vendor/`). Tag CDN di
  `src/styles.html` hanya jangkar source yang di-rewrite
  `build.mjs` menjadi berkas lokal — tidak ada fetch eksternal
  saat klik ganti tema, dan tidak ada aset berlisensi tak jelas
  yang diunduh (font-font itu OFL, lisensinya ikut di foldernya).
- Font semua tema + backsound Pixel dipanaskan (unduh lokal +
  decode) saat **idle sesudah boot**
  (`scheduleThemeAssetWarmup`, `web/ui-shell.js`), supaya klik
  ganti tema pertama tidak membayar fetch/decode.
- Animasi hanya memakai properti GPU (`transform`/`opacity`);
  bar memakai `scaleX`, bukan transisi `width`.
- Ganti tema: class tema terpasang dan ter-paint dulu, kerja
  grafik berjalan di `requestAnimationFrame` (klik beruntun
  di-coalesce) dan cukup mewarnai ulang instance Chart yang sama
  (`update tanpa animasi`, `recolorThemeCharts` di
  `web/ui-feat-charts.js`) — hanya grafik view aktif; view lain
  ditandai kotor dan digambar saat dibuka.
- Di APK (`.mk-native-app`): transisi warna tema 380 ms dan blur
  header tanggal Histori dimatikan; web mempertahankan rasa
  visualnya.
- Ukuran bundle/APK boleh tumbuh demi kecepatan; yang dijaga
  adalah gerbang perf pindah tema di `e2e/perf-gate.spec.js`
  (median-5 < 150 ms, klik sampai kerja tema selesai, HP390
  throttle 4× seed 5.000 transaksi).

## Restrukturisasi 16 Des 2026 (v3.24.2)

Diagnosis sesudah v3.24.1 masih lemot di HP fisik (HP390 throttle
4× seed 5.000): sinkron `setTheme` 1–58 ms, tetapi paint
212–1.059 ms, RecalcStyle 348–560 ms, 34–110 transisi warna
berjalan serentak. Akar: transisi warna massal (`mk-theme-anim`
380 ms + transisi global tombol/tautan + `transition-colors`)
me-recalc/repaint viewport tiap frame ±380 ms; gerbang lama hanya
mengukur sinkron+kerja grafik sehingga tidak terlihat. Isolasi:
tanpa transisi RecalcStyle Ramp 689→329 ms; view tersembunyi
dikosongkan tidak menolong (display:none sudah dilewati).

Perubahan: ganti tema/gelap **atomik** (`.mk-theme-switching`
mematikan semua transisi selama dua frame, `mk-theme-anim`
dihapus), transisi interaksi global hanya transform/opacity,
blur header/nav mati di <1024px, animasi pause saat halaman
tersembunyi, panel view aktif `contain: layout style`, tema sama
tidak me-recalc/mewarnai ulang. Gerbang perf kini juga mengukur
paint (<300 ms) dan menuntut nol transisi berjalan sesudah ganti
tema. Identitas 5 tema tidak berubah; aset tetap lokal.
