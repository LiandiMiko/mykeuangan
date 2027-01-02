# Audit 100 · Gelombang 8b · v3.45.0

Basis `58c286a`, v3.44.0. Audit repo, regresi dan pemeriksaan produksi baca saja pada 2 Januari 2027. Audit 099 menyebut paket D tanpa rincian fitur. Pencarian issue untuk paket D dan Gelombang 8b tidak menemukan spesifikasi.

## Implementasi

| ID | Temuan dan perubahan |
|---|---|
| OBS-1 | Tabel tersedia tetapi helper belum terhubung. Delapan fungsi melaporkan 5xx dan exception. Bot mencatat juga kegagalan webhook yang tetap dibalas 200. Pesan log berupa nilai tetap, tanpa isi permintaan. |
| OBS-2 | Alarm Edge bila lebih dari 20 kegagalan dalam 60 menit. Klaim per fungsi dan jam WIB, terpisah dari pemeriksaan cron. |
| UX-1 | Memilih ulang tema tidak mengubah kelas warna yang sudah tepat. Kelas bertumpuk dibersihkan. |
| UX-2 | Pilihan bahasa aktif tidak menjalankan renderAll lagi. Kamus EN yang gagal terisi bisa dimuat ulang. Sinkronisasi bahasa tetap berjalan. |
| UX-3 | Status bot tidak terhubung diperiksa lagi setelah 10 detik, terhubung setelah 60 detik. Saat pemeriksaan otomatis status nonaktif tetap terlihat. Cek manual, pergantian akun dan validasi ulang koneksi aktif tetap memakai status memeriksa. |
| OPS-1 | Antrean penghapusan kosong saat pemeriksaan. Cron cleanup dijeda. Berkas lama tanpa metadata belum dipindai. Tidak ada perubahan jadwal, data finansial atau skema. |

## Review keamanan

Reviewer: Codex review_kurasi, sesi independen dari penulis.

| Temuan | Severity | Status |
|---|---|---|
| Timeout bisa memicu alarm ganda | Sedang | Klaim dipertahankan saat hasil pengiriman tidak diketahui. |
| Tujuan alarm cron terlalu luas | Sedang | Kedua jenis alarm memeriksa admin aktif, ID chat positif dan deduplikasi. |
| Kelas tema bertumpuk dan kamus kosong | Rendah | Kelas diuji secara lengkap dan status pemuatan yang gagal dibersihkan. |
| Simpan pengingat terlambat dapat menimpa preferensi lokal akun baru | Sedang | Respons sukses, rollback dan dialog diperiksa terhadap pemilik serta generasi panel. Tombol dan aksi jam serta uji kirim memakai pemeriksaan koneksi. Review ulang selesai. |
| Jalur log runtime lama | Batas cakupan | Pembatasan pesan berlaku untuk tabel edge_errors. Detail log runtime lama tidak diaudit satu per satu. |

## Verifikasi

| Pemeriksaan | Status | Bukti |
|---|---|---|
| Kandidat 8b lokal | Lulus | UTC 2097/2097 dan Asia/Jakarta 2097/2097. Kedua proses membaca tes pengingat tambahan. Suite diulang pada SHA final oleh Actions PR #140. |
| Basis rilis sebelumnya | Lulus | UTC 2086/2086 dan Asia/Jakarta 2086/2086 pada [main 2e57102](https://github.com/LiandiMiko/mykeuangan/actions/runs/53115319812). |
| Produksi baca saja | Lulus | Watchdog aktif, cleanup mati, rantai audit valid. Service role memiliki izin INSERT error, eksekusi RPC dan pelepasan klaim. |
| Tema 390 px | Lulus | Chromium demo tidak mencatat mutasi kelas untuk Pink aktif dan menghapus kelas Blue yang bertumpuk. |
| Perangkat | Belum diverifikasi | HP Android fisik, WebView Telegram dan pengiriman Telegram nyata. |

Tes helper kini mengunci impor di delapan fungsi karena syarat lama melarang pemasangan sebelum integrasi. Pengecualian audit kueri bot terbatas pada tabel klaim tanpa data pengguna. Tes memeriksa kedua filter pelepasan. Uji kurs awal gagal karena urutan impor pada harness. Impor bersama ditempatkan lebih dulu dan uji kurs diulang.

Pada `61b5478` tes tema Pixel dan Ramp mengharuskan daftar kelas eksplisit saat penghapusan, serta tes kartu memeriksa label aksesibilitas. Implementasi dan label diperbaiki tanpa melonggarkan tes.

Pada `5370257`, [CI UTC dan Asia/Jakarta](https://github.com/LiandiMiko/mykeuangan/actions/runs/53177757934) masing-masing lulus 2097/2097. [Playwright](https://github.com/LiandiMiko/mykeuangan/actions/runs/53177757974) mendeteksi dua kegagalan pada fixture tanpa pemilik. Simulasi login sekarang memasang ID sintetis sesuai alur `supabase-auth.js` dan menguji kontrol dinonaktifkan setelah logout meski stub bot mengaku terhubung. Ketiga tes Chromium lokal terkait lulus pada 390 dan 1280 px. Seluruh 39 berkas Edge produksi cocok dengan basis `58c286a` saat diperiksa.

## Tindak lanjut audit

- Dalam 24 jam sebelum pemeriksaan, 53 run cron pada tujuh jenis job tidak mencatat status error atau run yang tersangkut lebih dari 30 menit. Ini hanya mencakup run yang masuk tabel. Antrean kosong tidak membuktikan ketiadaan berkas yatim.
- Advisor Supabase masih melaporkan perlindungan kata sandi bocor, dua kategori hak eksekusi fungsi SECURITY DEFINER, RLS tanpa policy dan indeks tidak terpakai. Periksa kebutuhan klien per fungsi sebelum mengubah hak. Tabel internal tertentu sengaja menolak semua akses klien. Tidak ada perubahan Auth, izin atau indeks.
- Audit 099 K5 dan K6 masih terbuka, terkait jalur cadangan PIN dan pemulihan saat kunci perangkat hilang. Jangan menghapus kunci lama secara otomatis.
- Dependabot terpisah. PR #134 dan #136 gagal pada tes yang mengunci versi mayor action. PR #138 gagal menjalankan perintah build Tailwind dan E2E. Periksa kompatibilitas alat build secara terpisah. PR #132, #133, #135 dan #137 lulus workflow yang terlihat saat audit, belum direview untuk merge.

## Pemulihan

Jika terjadi regresi, deploy ulang fungsi terdampak dari sumber produksi sebelumnya sesuai log dan izin per fungsi, bot lebih dahulu bila masalahnya pengiriman alarm. Biarkan tabel dan antrean tetap ada. Untuk web dan Android, gunakan PR patch dengan versi baru setelah CI hijau. Merge rilis menaikkan versi dan menerbitkan APK otomatis.

## Deploy produksi 2 Januari 2027 WIB

- `ef995b8` lulus [CI UTC 2097/2097 dan Asia/Jakarta 2097/2097](https://github.com/LiandiMiko/mykeuangan/actions/runs/53178489900), [Playwright 44/44](https://github.com/LiandiMiko/mykeuangan/actions/runs/53178489875), Deno dan PostgreSQL.
- Delapan fungsi sesuai izin di log produksi, bot terakhir. Semua 47 berkas sama dengan sumber. OPTIONS 200/204, POST tanpa kredensial 401/403. Rantai audit valid, cleanup dijeda dan watchdog aktif. Tidak ada pesan atau kegagalan buatan. Pengiriman alarm nyata belum diverifikasi.
