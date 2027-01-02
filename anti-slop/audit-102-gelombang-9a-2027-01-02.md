# Audit 102 · Gelombang 9a · v3.47.0

Basis main d743bc8. Target daftar belanja di Budgeting tanpa menambah kartu Dashboard.

## Implementasi

Satu daftar aktif per kategori, maksimal 40 baris. Tujuh kolom menu dan patokan pembagian sisa anggaran untuk tujuh hari per orang. Harga dimasukkan pengguna. Centang untuk memilih barang yang dibawa ke formulir. Pengguna meninjau dan menyimpan pengeluaran sendiri. Daftar tidak dihapus saat mencatat. Penyimpanan melalui settings pengguna, maksimal 20 daftar atau 32 KB. Modul UI dimuat saat dibuka.

## Review keamanan

Reviewer: Codex review9a, agen independen. Review ulang setelah perbaikan selesai tanpa temuan penghalang.

| Temuan | Severity | Status |
|---|---|---|
| Token penulisan belum dirotasi untuk daftar | Tinggi | Token baru pada insert/update, syarat versi sebelumnya. |
| Daftar pada pergantian akun | Tinggi | Inisialisasi, refresh penuh, dan pemeriksaan sesi. |
| Status antrean, snapshot dan pemulihan | Sedang | Penanda antrean dan pengecekan pemilik. |
| Nominal di dialog sistem | Sedang | Nominal hanya ditampilkan dalam aplikasi. |

## Verifikasi

Putaran awal UTC 2101/2104 dan Asia/Jakarta 2101/2104. Dua pemeriksaan urutan kunci lama dan satu pemeriksaan kelengkapan catatan gagal. Urutan kunci lama dipertahankan, catatan verifikasi dilengkapi dan tes pemulihan ditambahkan. Chromium 360, 390 dan 1280 px lulus dengan data demo.
Hasil akhir UTC 2105/2105 dan Asia/Jakarta 2105/2105. Playwright 8c + 9a lulus 6/6, termasuk harga negatif, pemulihan daftar, mode privasi, penghapusan daftar dan tinjauan item terpilih. Transaksi dan anggaran tetap sama. Uji konkurensi sintetis menolak satu dari dua penulisan dengan token lama.

Data sintetis saja. Uji Android fisik dan WebView Telegram belum dilakukan.

## Pemulihan

Kembalikan perubahan melalui PR patch dengan versi lebih tinggi. Pertahankan pengaturan shoppingPlans dan antrean. Tidak ada migrasi atau deploy Edge.
