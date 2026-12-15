# Antrean fitur Liandi — 16 Desember 2026

Status sesudah Gelombang U tahap 2 (PR #90). Urutan PR fitur berikut
beserta alasan; tidak ada yang boleh mencatat transaksi otomatis.

## Sudah dikerjakan bersama Gelombang U (aman, data yang ada)

4. **Rangkuman Minggu** — panel di lipatan "Wawasan lanjutan" dashboard:
   pengeluaran/pemasukan 7 hari terakhir vs 7 hari sebelumnya, 3 kategori
   teratas, dan kategori bocor (kenaikan terbesar). Kategori non-arus
   (utang/piutang/penyesuaian) dikecualikan; nominal ikut disamarkan saat
   mode sembunyikan nominal aktif.
3. **Langganan nganggur (label jujur)** — kartu langganan kini menyatakan
   pemakaian tidak tercatat di aplikasi dan aplikasi tidak tahu pengguna
   masih memakai layanan itu atau tidak. Tidak ada klaim pemakaian karangan.

## PR fitur berikut (berurutan)

1. **Pengingat tagihan dari deteksi riwayat (H-3, opt-in)** — infrastruktur
   pengingat Telegram yang ada sudah mengingatkan tagihan rutin/utang H-3
   dan H-1 (opt-in, sakelar nonaktif sampai bot terhubung). Yang belum:
   usulan jadwal dari pola riwayat transaksi (deteksi pola langganan sudah
   ada sebagai usulan konfirmasi). PR berikut: sambungkan usulan pola →
   konfirmasi pengguna → jadwal rutin → pengingat H-3. Alasan belum di PR
   ini: menyentuh alur server pengingat + persetujuan pengguna; tidak boleh
   mencatat otomatis, jadi butuh desain konfirmasi tersendiri.
2. **Belanja mingguan + rencana makan sesuai sisa budget** — butuh desain
   data baru (rencana menu, daftar belanja, preferensi) dan aturan sisa
   budget kategori makanan. PR tersendiri sesudah pengingat tagihan karena
   paling besar dan paling banyak keputusan rasa (menu Indonesia, harga
   pasar, jumlah orang).
3. **Langganan nganggur (tindak lanjut)** — sesudah label jujur di atas,
   langkah berikut hanya bila ada bukti pemakaian yang sah: penanda manual
   "terakhir kupakai" oleh pengguna sendiri. Tanpa itu, aplikasi tidak
   boleh menandai langganan sebagai nganggur.
4. **Rangkuman Minggu (pengembangan)** — kirim ringkasan mingguan opt-in
   lewat Telegram memakai infrastruktur pengingat yang sama, sesudah
   panel dashboard terbukti enak dibaca.
