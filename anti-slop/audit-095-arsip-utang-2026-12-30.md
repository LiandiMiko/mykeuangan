# Audit 095 · Gelombang 5 · v3.41.0

Dasar main `0e7ae0370ab96a02068b011668bb0733f2641b05` setelah PR #118. Integrasi PR #116 dari main 094bdaa.

## Implementasi

| ID | Perubahan |
| --- | --- |
| G5-1 | Riwayat kartu dan deteksi kemungkinan ganda |
| G5-2 | Arsip dan pemulihan atomik per kartu |
| G5-3 | Rekonsiliasi kas, total utang, SPT dan Telegram |
| G5-4 | Koreksi nominal, nolkan atau hapus satu baris termasuk kategori lama tanpa kartu. Nominal positif tetap wajib di basis data. Input 0 mengarsipkan satu transaksi dengan nilai asli dan dapat dipulihkan. Perubahan positif dan penghapusan menampilkan selisih kas. |

Kartu dengan riwayat membuka daftar transaksi sebelum diarsipkan. Kecocokan tanggal, jenis, dompet, nominal dan catatan memicu label kemungkinan ganda. Tidak ada penghapusan transaksi atau pencatatan pelunasan. Kartu kosong tetap dapat dihapus. Pemulihan memerlukan nama aktif yang kosong.

RPC security invoker memindahkan kategori dalam satu transaksi dan memeriksa pemilik, ID serta versi. Awalan Utang atau Piutang dipertahankan supaya kas tidak berubah. Agregat web, SQL, SPT dan Telegram mengeluarkan arsip dari total utang aktif. Kekayaan bersih bisa berubah. Arsip terbatas pada kategori baku IDR maksimal 80 karakter tanpa split. Transaksi baru setelah pengarsipan bisa membentuk kartu aktif baru.

## Review keamanan

Reviewer: Codex review_kurasi, sesi independen dari penulis.


| Temuan | Severity | Penutupan |
| --- | --- | --- |
| Variasi kapitalisasi bisa menyisakan sebagian saldo | Sedang | Dialog dan SQL menolak perbedaan kapitalisasi. |
| Akun bisa berganti saat dialog terbuka | Sedang | Periksa sesi sebelum menulis dan menerapkan hasil. RPC memeriksa auth.uid(). |
| Penanda arsip bertabrakan dengan data lama | Sedang | Prasyarat SQL pada transaksi, kategori dan jadwal. Hitungan awal transaksi produksi dengan penanda persis nol. |
| Undo lintas akun, klik ganda dan kebocoran nominal | Tinggi | Periksa pemilik, nonaktifkan tombol segera dan tampilkan pemberitahuan tanpa rincian keuangan. |
| Koreksi transaksi kredit mengubah tagihan | Tinggi | Blokir dompet kartu kredit dan PayLater. |
| Pemulihan satu baris mendahului kartu lengkap | Sedang | Pulihkan kartu terlebih dahulu agar namanya tidak berbenturan. |

Review independen kedua menutup ketiganya. Bot sudah aktif sebelum rilis web. Hindari penggunaan klien versi lama untuk melihat total utang sesudah aktivasi.

## Verifikasi

| Pemeriksaan | Bukti |
| --- | --- |
| Unit lokal | 6/6 tes v341-debt lulus, termasuk kas semua grup, batal, akun berganti dan kategori campuran. |
| Suite penuh f76dc04 | [UTC 1.917/1.917 dan Asia/Jakarta 1.917/1.917](https://github.com/LiandiMiko/mykeuangan/actions/runs/52791706232), tanpa skip. |
| Browser f76dc04 | [32/32](https://github.com/LiandiMiko/mykeuangan/actions/runs/52791706222), termasuk alur sintetis batal, arsip dan pulihkan. |
| Edge f76dc04 | [Deno lulus](https://github.com/LiandiMiko/mykeuangan/actions/runs/52791706187). |
| PostgreSQL sintetis f76dc04 | [Tiga job lulus](https://github.com/LiandiMiko/mykeuangan/actions/runs/52791706221). Kandidat diuji pada basis baru dan upgrade termasuk isolasi, versi lama, pemulihan dan kas. |
| Produksi | Hitungan penanda transaksi awal nol. Bot v46 ACTIVE, 15 berkas cocok. Migrasi debt_archive ledger 20261230163805, kedua fungsi cocok, anon ditolak. Tidak ada pengarsipan akun. |
| Android | QA fisik belum dilakukan. Merge versi memicu penerbitan APK otomatis. |

Tes performa streak lokal Asia/Jakarta melewati 50 ms sekali dan lulus saat diulang serta di CI tanpa perubahan batas. Dua tes drift menolak pemanggilan RPC yang belum terpasang (UTC 1.914/1.916). Adapter diuji terpisah di tests/fixtures/debt-archive-handler.js sampai ledger dan manifest cocok. Setelah ledger cocok, adapter dipindahkan ke web/supabase-records.js dan diuji dari modul sebenarnya. SQL dipindahkan tanpa perubahan. CI 8a9a3d0 sebelum produksi lulus pada run 52792265902, 52792265914, 52792266060 dan 52792265878.

CI integrasi fe4d481 menemukan inventaris migrasi terpin belum menyebut debt_archive. Tambahkan berkas ke daftar tes sesuai ledger tanpa mengurangi pemeriksaan. Pemilik memilih kendali manual per baris. Tidak ada koreksi data pengguna lewat akses produksi.

### Verifikasi rilis akhir

- PR #119 di `cec6be3` lulus [suite UTC 1.917/1.917 dan Asia/Jakarta 1.917/1.917](https://github.com/LiandiMiko/mykeuangan/actions/runs/52795382830), [browser 34/34](https://github.com/LiandiMiko/mykeuangan/actions/runs/52795382815), [PostgreSQL](https://github.com/LiandiMiko/mykeuangan/actions/runs/52795382822) dan [Edge](https://github.com/LiandiMiko/mykeuangan/actions/runs/52795382861). Review independen ulang menutup temuan G5-4.
- Setelah merge `0ff61dd`, [Pages](https://github.com/LiandiMiko/mykeuangan/actions/runs/52796119084) melayani build `9d645207145c`. [APK](https://github.com/LiandiMiko/mykeuangan/releases/tag/v3.41.0) dan tag cocok dengan commit rilis. QA fisik belum dilakukan.

## Pemulihan

Sebelum aktivasi, tahan rilis. Setelah ada arsip, pertahankan pembacaan penanda di bot dan aplikasi, nonaktifkan penulisan lewat patch dan sediakan pemulihan per kartu dengan persetujuan pengguna. Jangan mengganti kategori massal atau menurunkan versi pembaca saat arsip masih ada.
