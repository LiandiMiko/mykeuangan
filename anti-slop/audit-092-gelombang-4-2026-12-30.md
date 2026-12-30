# Audit 092 · Gelombang 4 · v3.40.0

Baseline `c52cab4d847974c2fb31d82f84b116138587f10f` (PR #113). Integrasi sumber `8934954` dan perbaikan `2ed62e8` pada branch `release/v3.40.0`.

## Implementasi

- Utang mencakup kartu dan PayLater, pembayaran melalui transfer serta simulasi cicilan. Arisan membedakan pencatatan uang dari penandaan setoran. Konfirmasi pengguna tetap diperlukan.
- Riwayat menggabungkan mutasi dan investasi. Budgeting menawarkan pola tagihan. Pengingat H-3 Android perlu diaktifkan per akun.
- Ekspor JSON pribadi terpisah dari cadangan untuk pemulihan. Tautan foto struk bersifat sementara. Perlakukan hasil ekspor sebagai data sensitif.
- Penyimpanan kredit dan arisan memerlukan kolom write_token. Kurs harian hanya usulan. Dua kandidat SQL di tests/sql diuji sebelum izin pemasangan, tanpa entri applied fiktif. Jangan merge sebelum keduanya terpasang dan manifest selaras.
- Tujuh modul antarmuka dimuat malas, satu modul riwayat dimuat saat awal. Kartu ID dan EN tidak mengumumkan kurs yang belum aktif.

## Review keamanan

Review independen oleh `review_independen`, termasuk pemeriksaan ulang perbaikan.

| Temuan | Severity | Tindak lanjut |
|---|---|---|
| PDP-1, ekspor lintas sesi | High | Cek pemilik dan sesi sebelum dan sesudah membaca ruang bersama, serta sebelum menyimpan. Uji pergantian akun membatalkan ekspor. |
| A-1, penulisan bersamaan | High | Filter pemilik, cek versi saat update dan tolak benturan saat insert. Wajib pasang migrasi token sebelum klien baru. |
| A-2, transaksi arisan ganda | High | Kunci idempotensi berdasarkan grup, putaran dan jenis. Kenali penanda antrean offline. |
| H3-1, notifikasi lintas akun | High | Izin per akun, pembatalan jadwal saat sesi berubah, pesan generik tanpa nama dan nominal. |
| FX-2, pembayaran lintas mata uang | Medium | Pertahankan desimal dan isi sisi tujuan untuk pembayaran lintas mata uang. |
| H3-2, preferensi lama | Low | Bersihkan kunci pemilik saat akun dihapus. Tunggu pembatalan jadwal pemilik sebelumnya. |

## Verifikasi

| Pemeriksaan | Hasil |
|---|---|
| Kasus terarah | 138/138 termasuk kartu rilis dan sinkronisasi versi. Uji awal mengungkap 9 kegagalan terkait fixture Telegram, snapshot dan penghapusan arisan tanpa versi. |
| Suite UTC dan Asia/Jakarta | Menunggu hasil CI commit kandidat. |
| PostgreSQL, Deno dan browser | Menunggu CI. |
| Produksi | Belum dipasang. QA HP fisik, WebView, izin notifikasi Android dan uji Telegram nyata belum diverifikasi. Merge kenaikan versi memicu publikasi APK otomatis. |

## Pemulihan

Sebelum merge, tahan rilis di PR. Setelah merge, pulihkan perubahan klien lewat PR versi lebih tinggi. Pertahankan data, antrean dan kolom tambahan. Jika job kurs bermasalah, minta izin untuk menjedanya, pertahankan kurs manual, lalu pulihkan Edge beserta modul bersama dan konfigurasi JWT sebelumnya. Jangan memutar balik transaksi pengguna. Berkas ekspor yang telah dibagikan tidak dapat ditarik kembali.
