# Audit 067 — Header dan navigasi mobile (v3.20.43)

- Tanggal 1 Desember 2026 WIB
- Basis `0c83e72` (PR #56, v3.20.42)
- Branch `fix/mobile-header-navigation`

## Perubahan

- Di bawah 1024 px, pemilih periode dan empat tombol 44 px memakai satu baris. Status sinkronisasi memiliki baris sendiri sehingga panjang status tidak menggeser kontrol.
- Sidebar hanya tersedia di desktop. Tombol desktop menyinkronkan `aria-expanded` dan sidebar yang diciutkan tidak bisa difokuskan. Drawer, overlay, dan jalur Back Android khusus drawer dihapus.
- Lainnya memuat Aset dan menampilkan Admin sesuai peran. Tombol Lainnya tetap ditandai aktif saat salah satu halamannya dibuka. Pengaturan menyediakan aksi Keluar.
- Pertahankan entri panduan rilis v3.20.42. Sinkronkan metadata v3.20.43, README, dan Pembaruan. Tidak ada migrasi.

## Bukti

- 25 tes Node terfokus lulus pada basis v3.20.42. Tes mencakup grid header, pemisahan baris status, desktop sidebar, dan metadata versi.
- Kandidat implementasi sebelum dipindahkan ke branch ini lulus probe Chromium untuk delapan tema, dua mode warna, dan dua status sinkronisasi di 320 px. Probe juga mencakup 360–1023 px, Aset dari Lainnya, visibilitas Admin, dan toggle sidebar desktop di 1280 px.
- Probe tidak memakai akun produksi atau perangkat Android fisik.
- CI pertama mendeteksi ikon toggle baru belum tersedia di subset offline dan tes yang masih mengunci drawer, label, dan backdrop lama. Toggle memakai ikon yang sudah tersedia, lalu tes disesuaikan untuk menguji akses pengganti dan struktur desktop. Seluruh 54 tes terfokus untuk perubahan tersebut lulus.
