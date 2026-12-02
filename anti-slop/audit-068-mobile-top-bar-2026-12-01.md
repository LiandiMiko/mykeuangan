# Audit 068 — Top Bar Mobile (v3.20.44)

- Tanggal 1 Desember 2026 WIB
- Basis `8b011cd` (PR #57, v3.20.43)

## Perubahan

- Ikuti anotasi pengguna. Logo 40 px dan wordmark di kiri, empat tombol aksi di kanan, serta pemilih periode di kanan pada baris kedua.
- Gunakan palet, permukaan, radius, dan aksen Pixel/Mission dari tema aktif. Empat tombol aksi mempertahankan target 44 px.
- Di Dashboard mobile, tempatkan status ringkas di kanan nominal Kekayaan Bersih. Bila ruang sempit, status boleh turun tanpa memaksa nominal menyusut. Halaman mobile lain serta desktop menempatkan tombol yang sama di header. Antrian, penanda gagal/offline, dan aksi sinkronisasi memakai implementasi sebelumnya.
- Sinkronkan versi, README dan Pembaruan. Tidak ada migrasi database.

## Bukti

- Sepuluh tes Node terkait header dan rekonsiliasi lulus. Probe Chromium lulus untuk 320 kombinasi dari lima lebar 320–1023 px, delapan tema, dua mode warna, dan empat status. Probe juga memeriksa perpindahan halaman, breakpoint desktop, serta satu tombol sync yang sama.
- Probe memakai CSS, markup, dan shell aplikasi dengan status sintetis. Tidak memakai akun produksi atau Android fisik.

## Publikasi web lebih dulu

- Pengguna meminta mencoba pembaruan di web terlebih dahulu. Push ke main biasanya membangun dan menerbitkan APK otomatis. Job Android kini melewati push ke main jika pesan commit memuat `[web-only]`. Deploy Pages, build dengan tag, dan dispatch manual tetap berlaku. Merge rilis ini memakai penanda tersebut.

## Rilis web dan Android

- Setelah web v3.20.44 tersedia dan diverifikasi di build `0c4fcb8eb805`, pengguna meminta rilis web dan Android bersama. Rilis lanjutan menggunakan versi v3.20.44 dan source aplikasi yang sudah tayang, melalui push main reguler. Verifikasi workflow penerbitan dan aset APK pada tag rilis.
