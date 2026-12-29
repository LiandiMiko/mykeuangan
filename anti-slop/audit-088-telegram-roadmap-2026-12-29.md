# Audit 088 · Telegram, web, Android dan database

29 Desember 2026 · Dasar 53f7296187ce88dbc151dac2cee54d59736e61d1 · PR #107

Pelaksanaan berurutan dalam satu kandidat v3.34.0. Nomor antara adalah tahapan kerja. Tidak ada klaim publikasi versi antara.

## 1 · Reliabilitas (v3.31.1)

- Sampel awal versi Edge 41 berisi enam POST HTTP 200. Durasi upstream minimum 4.103 ms, median 5.047,5 ms, maksimum 15.877 ms. Sampel tidak memisahkan perintah dan tidak mengukur waktu layar pengguna. HTTP 200 tidak membuktikan seluruh handler sukses.
- Ringkasan dan tips membaca periode terpilih. Saldo dan estimasi masih memerlukan histori penuh. Cache bahasa dibatasi 256 pemilik dan 30 detik. Tidak ada cache saldo. Log durasi hanya memuat kelompok perintah, milidetik dan status kesalahan handler. Target menu sederhana di bawah dua detik belum terukur.
- Kegagalan pencatatan update menghentikan pemrosesan. Kunci unik bot dan update tetap menjadi pagar retry. Wizard juga memakai satu nonce per langkah dan kunci idempotensi per transaksi. Ini tidak menjamin semua alur lama aman dari dua ketukan berbeda.
- CHECK produksi semula hanya menerima pending, undo dan lock. [Uji PostgreSQL](https://github.com/LiandiMiko/mykeuangan/actions/runs/52440869741) lulus pada fresh-feature, upgrade-v32052 dan wallet-ownership sebelum perubahan produksi. Migrasi 20261229110000_telegram_pending_kinds.sql diterapkan dengan izin pemilik. Ledger 20261229032722, enam jenis sesi dan RLS terverifikasi. Tidak ada perubahan riwayat transaksi atau jadwal cron.

## 2 · Input dan privasi (v3.31.2)

- Catat → Pemasukan/Pengeluaran → dompet IDR → kategori → keypad → periksa → Simpan. Sesi berakhir setelah lima menit tanpa langkah baru. Tombol lama ditolak. Gangguan setelah pengambilan langkah bisa mengharuskan pengguna membuka ulang Catat. Periksa riwayat sebelum mengulang simpan.
- Perubahan kategori lewat tombol struk hanya untuk transaksi Telegram milik sendiri, IDR, bukan split, dengan pemeriksaan versi. Pengubahan nominal pada transaksi tersimpan dan penghapusan melalui aplikasi. /hapus kini membuka peninjauan transaksi terakhir dan mengikuti konfirmasi aplikasi.
- Mode privat di Lainnya membatasi balasan interaktif per akun. Pesan lama dan pengingat terjadwal tetap terlihat. Pengguna tetap dapat mematikan pengingat. Panel baru tersedia ID/EN. Keyboard tetap dan sebagian perintah lama masih berbahasa Indonesia.

## 3 · Analisis lokal (v3.32.0)

- Grafik PNG tujuh hari dan bulan berjalan, perbandingan dua pekan, serta tips kategori. Saldo awal, utang/piutang, penyesuaian saldo dan mata uang asing tidak dihitung sebagai belanja IDR. Perintah /insight lama tetap eksplisit.
- Tanda belanja tinggi berarti hari ini melebihi dua kali median hari belanja pada 28 hari penuh sebelumnya. Estimasi menggunakan kas sekarang dikurangi rata-rata pengeluaran 28 hari dikali jarak hari menuju tanggal gajian berikutnya. Memerlukan minimal tujuh hari belanja. Tidak memasukkan gaji, tagihan mendatang atau pola musiman. Bukan prediksi terjamin.

## 4 · Mini App (v3.33.0)

- Tombol web_app dengan mkView=dashboard membuka tampilan ringkas di aplikasi yang sama. Parameter hanya memilih tampilan. Login, gerbang PIN dan tema tetap mengikuti web. Grafik interaktif dan kalender memakai data lokal pengguna. Menyamarkan nominal juga meratakan tinggi batang.
- Uji Playwright memakai demo dan viewport 360 piksel. Pengujian pada WebView Telegram nyata, OAuth, perangkat Android fisik serta perpindahan akun tetap diperlukan.

## 5 · Pemeriksaan lintas komponen (v3.34.0)

| Area | Bukti | Tindak lanjut |
|---|---|---|
| Web | Validasi versi, riwayat, batas tanggal, UI demo dan Playwright di CI PR | Uji cache setelah publikasi Pages dan pemulihan sesi saat kembali dari Telegram |
| Android | capacitor.config.json memakai HTTPS, mixed content dan debugging WebView dinonaktifkan. patch-android-project.mjs mengatur allowBackup false | Uji upgrade APK, biometrik, OAuth dan layar kecil. Push main dengan versi baru tanpa tag memicu jalur publikasi signed APK otomatis |
| Database | 44/44 tabel biasa dan terpartisi di public memakai RLS, 48 kebijakan. Advisor health tidak mengembalikan temuan | RLS aktif tidak membuktikan seluruh kebijakan benar. Periksa izin per peran dan uji isolasi sebelum perubahan berikutnya |
| Telegram | Tes webhook privat, penolakan grup, klik ganda, sesi usang, akun berbeda dan privasi. Pemeriksaan cakupan query diperluas ke navigation.ts dan wizard.ts | Uji pairing, /menu, pembayaran berulang, edit kategori, pembatalan, mode privat dan pengingat di bot nonproduksi |

### Tindak lanjut Supabase

1. Tinjau pengaktifan perlindungan kata sandi bocor yang ditandai advisor. Periksa kompatibilitas dan akses paket lebih dahulu.
2. Advisor menandai satu fungsi SECURITY DEFINER yang dapat dijalankan anonim dan 28 oleh pengguna terautentikasi. Tinjau tujuan dan batas izin, termasuk pencatatan aktivasi yang memang tersedia sebelum login. Jangan mencabut izin secara massal. Tujuh tabel dengan RLS tanpa kebijakan perlu dicocokkan dengan kebutuhan akses server.
3. Evaluasi satu peringatan initplan RLS pada workspace_invites dan lima foreign key tanpa indeks dengan beban kerja representatif. Delapan indeks dilaporkan belum terpakai. Jangan menghapus hanya berdasarkan statistik sementara.

Tidak ada perubahan hak akses, kebijakan autentikasi, indeks, atau publikasi Android dalam audit ini. Pemeriksaan statis dan pengujian sintetis ini tidak menggantikan pengujian perangkat atau audit independen.

## Urutan penerbitan

Periksa hasil terbaru di PR, uji bot privat dan perangkat, lalu minta persetujuan merge. Pastikan Pages tersedia dan periksa status APK sebelum memperbarui Edge secara terpisah. Sertakan wizard.ts, seluruh dependensi relatif dan autentikasi webhook yang sama. Setelah deploy, cek navigasi, waktu respons dan error. Bila bermasalah, kembalikan paket fungsi versi 41 dan rilis perbaikan web. CHECK yang diperluas kompatibel dengan versi lama. Jangan menyempitkannya selama sesi baru masih ada.

### Koreksi pengujian WebAuthn

CI 52442803641 pada 9f9822e gagal pada satu pemeriksaan panjang DER lama. Node menghasilkan 69 byte. Kedua tes kini memakai pemeriksaan struktur yang sama, dan keduanya tetap memverifikasi tanda tangan. Tidak ada perubahan autentikasi produksi. Seluruh 21 tes lokal WebAuthn lulus setelah koreksi.
