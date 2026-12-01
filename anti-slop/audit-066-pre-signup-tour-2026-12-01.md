# Audit 066 — Panduan Sebelum Daftar (v3.20.42)

- Tanggal 1 Desember 2026 WIB
- Basis `ce06ef4` (PR #55, v3.20.41)
- Branch `feat/pre-signup-guide`

## Temuan dan perubahan

Sebelumnya boot tanpa sesi membuka formulir login dan tautan daftar langsung membuka formulir email. Pengunjung kini mendapat tiga langkah penggunaan dasar dan satu langkah pilihan akun. Panduan mengambil contoh dompet, transaksi/transfer, dan dashboard/anggaran tanpa memakai data akun.

- Pengguna bisa maju, kembali, atau masuk dari setiap langkah. Tautan daftar dari login membuka panduan. Formulir email bisa kembali ke pilihan daftar.
- Langkah terakhir memakai handler OAuth Google web/native yang sama dengan login. Formulir email tetap memakai kebijakan kata sandi dan redirect konfirmasi yang sudah ada.
- Sesi yang pulih tetap membuka aplikasi. Kegagalan verifikasi atau pemulihan sesi tetap membuka login. Panduan tampil kembali saat aplikasi dibuka tanpa sesi dan tidak membuat penanda lintas akun.
- CSS memakai palet tema dan menghormati Kurangi Gerakan. Judul menerima fokus saat langkah berganti. Shell di bawah panel disembunyikan selama autentikasi.
- Sinkronkan versi, README, dan riwayat pembaruan. Tidak ada migrasi.

## Bukti

- Tes Node memeriksa pilihan daftar hanya muncul pada langkah terakhir dan guest boot menuju panduan. Jalur kegagalan pemulihan tetap menuju login.
- Probe Chromium memakai modul UI/auth asli dengan respons Supabase simulasi pada 360×640 dan 1024×768. Lulus untuk ID/EN, fokus, maju/kembali, Google web/native, submit email, login dan tautan reset, mode gelap dan Kurangi Gerakan.
- Pengujian tidak mencakup redirect penyedia Google sungguhan atau pengiriman email oleh Supabase. CI produksi dan publikasi dicatat setelah proses rilis.
