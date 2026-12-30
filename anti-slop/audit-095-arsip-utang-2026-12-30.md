# Audit 095 · Gelombang 5 · v3.41.0

Dasar main `0e7ae0370ab96a02068b011668bb0733f2641b05` setelah PR #118. PR #116 masih terpisah.

## Implementasi

| ID | Perubahan |
| --- | --- |
| G5-1 | Riwayat kartu dan deteksi kemungkinan ganda |
| G5-2 | Arsip dan pemulihan atomik per kartu |
| G5-3 | Rekonsiliasi kas, total utang, SPT dan Telegram |

Kartu dengan riwayat membuka daftar transaksi sebelum diarsipkan. Kecocokan tanggal, jenis, dompet, nominal dan catatan memicu label kemungkinan ganda. Tidak ada penghapusan transaksi atau pencatatan pelunasan. Kartu kosong tetap dapat dihapus. Pemulihan memerlukan nama aktif yang kosong.

RPC security invoker memindahkan kategori dalam satu transaksi dan memeriksa pemilik, ID serta versi. Awalan Utang atau Piutang dipertahankan supaya kas tidak berubah. Agregat web, SQL, SPT dan Telegram mengeluarkan arsip dari total utang aktif. Kekayaan bersih bisa berubah. Arsip terbatas pada kategori baku IDR maksimal 80 karakter tanpa split. Transaksi baru setelah pengarsipan bisa membentuk kartu aktif baru.

## Review keamanan

Reviewer: Codex review_kurasi, sesi independen dari penulis.


| Temuan | Severity | Penutupan |
| --- | --- | --- |
| Variasi kapitalisasi bisa menyisakan sebagian saldo | Sedang | Dialog dan SQL menolak perbedaan kapitalisasi. |
| Akun bisa berganti saat dialog terbuka | Sedang | Periksa sesi sebelum menulis dan menerapkan hasil. RPC memeriksa auth.uid(). |
| Penanda arsip bertabrakan dengan data lama | Sedang | Prasyarat SQL pada transaksi, kategori dan jadwal. Hitungan awal transaksi produksi dengan penanda persis nol. |

Review independen kedua menutup ketiganya. Terapkan bot sebelum mengaktifkan arsip. Hindari penggunaan klien versi lama untuk melihat total utang sesudah aktivasi.

## Verifikasi

| Pemeriksaan | Bukti |
| --- | --- |
| Unit lokal | 6/6 tes v341-debt lulus, termasuk kas semua grup, batal, akun berganti dan kategori campuran. |
| Baseline sebelum perubahan, audit 094 d74c8ae | UTC 1.904/1.904, Asia/Jakarta 1.904/1.904. Ini hasil versi sebelumnya. |
| UTC dan Asia/Jakarta | Suite penuh di CI PR. Hasil per commit dicatat di PR. |
| PostgreSQL sintetis | CI menjalankan kandidat pada basis baru dan upgrade, termasuk uji isolasi, versi lama, pemulihan dan kas. |
| Android | QA fisik belum dilakukan. Merge versi memicu penerbitan APK otomatis. |

Dua tes drift menolak pemanggilan RPC yang belum terpasang (UTC 1.914/1.916). Adapter diuji terpisah di tests/fixtures/debt-archive-handler.js sampai ledger dan manifest cocok. Pindahkan fungsi ke web/supabase-records.js dan ulangi CI sebelum merge.

## Pemulihan

Sebelum aktivasi, tahan rilis. Setelah ada arsip, pertahankan pembacaan penanda di bot dan aplikasi, nonaktifkan penulisan lewat patch dan sediakan pemulihan per kartu dengan persetujuan pengguna. Jangan mengganti kategori massal atau menurunkan versi pembaca saat arsip masih ada.
