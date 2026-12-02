# Audit 064: Dashboard, Tema, dan Login Ulang

- **Tanggal:** 2 Desember 2026
- **Versi yang ditinjau:** v3.20.40
- **Status:** temuan pada alur yang diminta sudah ditangani di source. Verifikasi penuh produksi dan keamanan masih terbuka.

## Cakupan

Meninjau perubahan untuk header mobile, pilihan tema, status sinkron, grafik net worth, nominal dashboard, animasi Pixel, aksi dompet utama dan hapus dompet, panduan Pengaturan, serta pemulihan data sesudah login ulang. Pemeriksaan mencakup kode dan tes regresi di repo. Ini bukan pengujian penetrasi atau pengesahan seluruh sistem production.

## Temuan

1. **MEDIUM - Data dashboard lama dapat tertinggal setelah login ulang.** `finishLogin()` memulihkan identitas sesi, tetapi alur yang sudah memiliki data tidak memuat ulang aplikasi. Dashboard berisiko tetap menampilkan state akun sebelumnya. Perubahan di `web/supabase-auth.js` memuat ulang setelah sesi baru tervalidasi.
2. **MEDIUM - Kategori transaksi kosong dapat menghentikan render.** Kode dashboard memanggil `startsWith()` pada nilai kategori tanpa menjamin nilainya berupa string. `web/ui-dashboard.js` kini menormalkan kategori kosong sebelum membandingkan.
3. **MEDIUM - Hasil hapus dompet dan pengaturan dompet utama dapat berbeda.** Penghapusan bisa berhasil sementara pembersihan preferensi dompet utama gagal. `web/ui-wallets.js` kini melaporkan keberhasilan penghapusan dan kegagalan preferensi secara terpisah. Keberhasilan RPC pada project Supabase pengguna belum dibuktikan.
4. **LOW - Beberapa kontrol mengambil ruang atau menduplikasi informasi.** Header mobile menampilkan status sinkron normal, Mission Control masih tersedia sebagai tema, dan panduan awal di Pengaturan menduplikasi panduan dashboard. Perubahan v3.20.40 menyederhanakan ketiganya.
5. **LOW - Informasi net worth dan identitas tema Pixel belum mengikuti susunan yang diminta.** Grafik enam bulan dipindahkan ke dashboard net worth, nominal utama diperbesar sedikit, dan tampilan Pixel diberi identitas serta animasi pembuka tersendiri. Animasi tetap membiarkan input pertama diterima.

## Batas pemeriksaan keamanan

`npm audit --omit=dev` tidak melaporkan kerentanan dependency production. Pemindaian pola kredensial umum pada file Git-tracked tidak menemukan kecocokan. Dua pemeriksaan tersebut bukan SAST menyeluruh, bukan pemeriksaan semua secret format, dan tidak membuktikan konfigurasi RLS, deployment migration, header production, maupun keamanan runtime.

## Belum diverifikasi

- Penghapusan dompet dan migration `delete_wallet_checked` pada project Supabase pengguna.
- Login dengan akun nyata, pergantian akun, dan pemulihan data offline pada browser production.
- Tampilan serta interaksi pada perangkat mobile fisik.
- Seluruh permukaan aplikasi melalui SAST formal, pemeriksaan deployment, atau penetration test.
