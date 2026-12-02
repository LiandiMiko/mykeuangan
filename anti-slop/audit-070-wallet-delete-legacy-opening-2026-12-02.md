# Audit 070 — Hapus dompet dengan saldo awal lama

- 2 Desember 2026 WIB, setelah rilis v3.20.45.
- Log produksi menunjukkan penolakan di constraint saldo awal saat menghapus dompet. Pemeriksaan agregat menemukan dua pilihan dompet terdampak dalam satu akun. Keduanya memiliki kandidat pengganti lain yang menghasilkan saldo awal gabungan nonnegatif.
- RPC memilih kandidat yang valid dengan urutan yang sudah dipakai aplikasi. Jika dompet bawaan dihapus, transaksi lama tanpa referensi eksplisit ikut berpindah ke kandidat terpilih. Konversi biaya transfer, kontrol kepemilikan, dan pemeriksaan versi tetap berlaku.
- Regresi lokal pada PostgreSQL disposable menguji kandidat pertama yang tidak memenuhi syarat, saldo sebelum dan sesudah, transaksi tanpa referensi, penolakan atomik tanpa kandidat valid, serta regresi biaya transfer dan pemulihan backup.
- Migrasi hanya mengganti fungsi. Perubahan dompet berlaku ketika pengguna mengonfirmasi penghapusan dari aplikasi.
