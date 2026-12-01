# Audit 069 — Dashboard dan sistem MyKeuGuech (v3.20.45)

- Tanggal 2 Desember 2026 WIB.
- Basis produksi `ee845c4`, v3.20.44. Temuan database berdasarkan metadata read-only project `mykeu`.
- Lingkup perubahan kandidat: tampilan dan navigasi, tema, sinkronisasi, grafik, relogin, dan UI dompet.

## Hasil

| Area | Bukti dan kondisi |
| --- | --- |
| Mobile dan desktop | Probe Chromium memakai markup aplikasi, CSS dan Tailwind aktual. Logo 24 px kanan atas, bulan dan empat sasaran sentuh satu baris pada keadaan normal. 48 kombinasi lebar 320–1280 px, empat tema, dan dua mode lulus. Bentuk emblem Pixel berbeda dari logo warna solid. Sidebar desktop tetap tersedia. |
| Tema | Forest, Pink, Blue, Pixel adalah pilihan awal. Tema lama yang tersimpan kembali ke Forest. Admin dapat menyembunyikan dan menampilkan Blue/Pixel setelah migrasi. Forest dan Pink dijaga tetap tersedia. Opsi ini membaca konfigurasi setelah sesi dimuat. Penyimpanan terakhir belum disinkronkan ketika perangkat offline. Bekas aturan CSS tema lama tidak lagi dipilih dari UI. |
| Keamanan admin | Migrasi memberi pengguna login hak membaca katalog. Hanya kolom `enabled` bisa ditulis dan RLS memakai `is_admin()`. Definisi produksi memeriksa identitas sesi, peran admin, dan status aktif. Tes disposable memeriksa pengguna biasa, admin ditangguhkan, admin aktif dan pembatasan grant. |
| Dashboard dan data | Startup sebelumnya memanggil fungsi lokal dan melewati wrapper render Histori, widget, dan pembaruan navigasi. Sesudah payload dimuat, startup memanggil hook publik. Tes runtime sintetis memeriksa transaksi dan periode yang sudah diterapkan ketika render dipanggil. Periode invalid dari server memakai siklus uang gajian saat ini. Pemilih bulan diisi dari periode Dashboard sebelum flatpickr dibuat. Re-login pada akun dan perangkat yang melaporkan masalah masih perlu diverifikasi. |
| Net Worth | Label tren tetap menjelaskan arus kas enam siklus dan grafik dipindah ke dalam kartu. Hover grafik tidak menawarkan nominal saat mode privasi aktif. Nominal utama dibuat sedikit lebih besar. |
| Dompet | Bintang di samping nama rekening menggantikan teks tombol. Kandidat menahan penghapusan dompet terakhir dan menghentikan pesan sukses bila pengguna batal saat dialog konflik. RPC versi dan pemeriksaan kepemilikan tetap digunakan. |
| Hapus dompet — temuan terbuka | RPC produksi ada. Ia mengurangi biaya transfer internal dari saldo awal dompet pengganti. Database melarang saldo awal negatif. Kondisi ini membuat penghapusan ditolak secara atomik. Memindahkan biaya menjadi transfer ke dompet yang sama juga tidak kompatibel dengan validator transfer, perhitungan saldo server, dan restore. Kandidat menampilkan alasan penolakan tanpa mengubah pembukuan. Belum diketahui apakah kondisi ini yang terjadi pada akun pelapor. |
| Sinkronisasi dan cache | Status sehat disembunyikan. Status offline, gagal, antrean tertunda, dan perlu pemulihan tetap bisa dilihat. Proteksi kepemilikan antrean, pembatasan PIN, dan preservasi data saat logout terdapat pada regresi PR #53. Isolasi lintas perangkat dan pemulihan data legacy masih memerlukan bukti end-to-end. |
| Autentikasi dan UX | Panduan tetap di layar sebelum daftar, tautan panduan di Pengaturan dihapus. OAuth, PIN, dan reset memakai alur yang ada. Pixel boot berlangsung maksimal 2,1 detik, dapat dilewati, dan mengikuti Kurangi Gerakan. |
| Supabase | 26/26 tabel public berstatus RLS aktif dan ada 28 policy public. Health Advisor kosong. Security Advisor memberi 18 peringatan fungsi SECURITY DEFINER yang dapat dipanggil authenticated, 1 proteksi password bocor, dan 1 tabel privat dengan RLS tanpa policy. Ini inventaris izin, belum pengujian lintas akun per fungsi. |
| Performa | Performance Advisor mencatat 17 peringatan RLS initplan, 5 foreign key tanpa indeks pendukung dan 2 indeks belum terpakai. Belum ada pengukuran beban atau latensi per query. |
| Integrasi eksternal | Telegram, Google OAuth, pengiriman email, AI, notifikasi, dan tanda tangan APK tidak disentuh. Build web dan Android v3.20.44 sudah diverifikasi sebelumnya. Kandidat v3.20.45 belum diuji dengan callback/akun produksi, perangkat fisik, atau layanan eksternal aktif. |

## Gerbang sebelum rilis

- CI aplikasi dan database harus lulus pada commit final. Katalog tema memerlukan migrasi `20261202001000_theme_catalog.sql` dengan verifikasi kebijakan.
- Kasus hapus dompet terkait biaya perlu pembuktian solusi yang mempertahankan saldo, histori, keamanan kepemilikan, dan putaran backup/restore. Jangan melonggarkan constraint hanya untuk menyelesaikan gejalanya.
- Pemeriksaan relogin email/Google dan PIN pada HP pelapor perlu memastikan Dashboard, kalender, grafik, dan dompet menggunakan sesi serta periode yang sama.
