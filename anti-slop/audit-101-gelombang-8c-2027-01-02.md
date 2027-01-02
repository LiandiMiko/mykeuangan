# Audit 101 · Gelombang 8c · v3.46.0

Basis pengembangan `58c286a`, dengan perubahan 8b dari `60f0661`. Simulasi anggaran per kategori dipilih sebagai langkah pertama perencanaan keuangan. Rincian paket D lama belum tersedia.

## Implementasi

| ID | Perubahan |
|---|---|
| PLAN-1 | Proyeksi dari sisa kategori setelah realisasi IDR dan rollover. Periode aktif menghitung hari ini, periode mendatang memakai seluruh siklus dan periode lampau tidak menampilkan simulasi. |
| PLAN-2 | Masukan rupiah utuh, negatif dan pecahan ditolak. Kelebihan anggaran tetap ditampilkan dengan batas harian nol. Tidak ada penyimpanan maupun panggilan server. |
| PLAN-3 | Teks ID/EN dan tombol Lihat mengarah ke daftar kategori. Mode sembunyikan nominal menghapus panel. |

## Review keamanan

Reviewer: Codex review_independen, sesi terpisah dari penulis.

| Temuan | Severity | Status |
|---|---|---|
| Input dan hasil bisa tertinggal pada tab tersembunyi | Rendah | Diperbaiki. Panel dihapus segera saat nominal disembunyikan. Review ulang selesai. |

## Verifikasi

| Pemeriksaan | Status | Bukti |
|---|---|---|
| Suite penuh | Lulus | UTC 2100/2100 dan Asia/Jakarta 2100/2100. Tidak ada tes dilewati. |
| Tes hitungan | Lulus | UTC 3/3, Asia/Jakarta 3/3. Akhir siklus, tahun kabisat, saldo minus dan masukan tidak valid. |
| Chromium demo | Lulus | 360, 390 dan 1280 px. Saldo anggaran dan daftar transaksi dibandingkan sebelum dan setelah simulasi. |
| Produksi | Belum dirilis | Tanpa migrasi atau fungsi baru. Android fisik dan WebView Telegram belum diverifikasi. |

## Pemulihan

Revert perubahan antarmuka dan perhitungan melalui PR patch dengan versi lebih tinggi. Tidak ada data simulasi yang perlu dikembalikan. Merge versi baru menerbitkan Pages dan APK otomatis.
