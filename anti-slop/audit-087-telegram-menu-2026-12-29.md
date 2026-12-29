# Audit 087 · Menu Telegram · v3.31.0

29 Desember 2026. Dasar v3.30.1, main 2d241a989d9b0b53216f083b9bc990ff5ffb1418.

## Masalah dan keputusan

Menu lama menampilkan delapan tindakan, sedangkan transfer, pinjaman, pengingat dan AI sulit ditemukan. Keyboard tetap kini menyediakan empat pintasan. /menu menampilkan delapan kelompok dengan navigasi inline. Tombol kiriman lama dan perintah teks tetap dilayani. Beranda tidak memuat histori keuangan.

- Bahasa Indonesia dan Inggris berlaku untuk menu inline. Balasan perintah lama tetap memakai bahasa masing-masing. Pilihan disimpan sebagai telegramMenuLang di settings per pemilik.
- Tampilan nominal dibuka atas permintaan. Sembunyikan mengganti isi panel aktif. Perintah, foto grafik, notifikasi dan bukti yang sudah dikirim tetap ada di chat.
- Arus kas menggunakan aturan IDR dan kategori lama. Grafik tujuh hari berupa PNG lokal. Ringkasan harian tersedia sesuai permintaan. Jadwal pengingat dan persetujuan pengiriman otomatis tidak diubah.
- Tombol web_app membuka aplikasi dengan tema dan autentikasi yang ada. Tidak ada login otomatis melalui Telegram. Tautan struk memakai UUID hasil insert pada fragmen URL. Pengguna harus memilih tindakan pada transaksi yang ada di data akunnya. Hapus tetap melalui konfirmasi aplikasi.
- Analisis tetap memerlukan perintah eksplisit `/insight`. Tips dihitung lokal tanpa API AI. Target dibuka di aplikasi. Tidak ada perubahan skema, cron atau migrasi.

## Bukti

Uji lokal Node 24 pada tests/v331-telegram-menu.test.js lulus 5/5 untuk navigasi, kalender, PNG, isolasi bot dan konfirmasi struk. Pemeriksaan sinkronisasi versi lulus. Hasil lengkap mengikuti CI commit PR.

## Urutan rilis dan pemulihan

Terbitkan web lebih dulu setelah persetujuan, lalu deploy telegram-bot beserta modul lokalnya. Uji di chat privat dengan bot uji dan akun sintetis sebelum produksi. Periksa pairing, /menu, bahasa, sembunyikan, perintah lama, grafik, pembukaan WebView, login, struk akun berbeda, batal dan konfirmasi. Pastikan /menu bekerja walau keyboard klien masih lama. Belum ada uji Telegram fisik. Jika bermasalah, kembalikan fungsi ke versi sebelumnya dan rollback web melalui PR. Tidak perlu menghapus preferensi.
