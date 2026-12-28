# Audit 085 — Penangguhan otomatis dan permintaan pembukaan akun (v3.30.0)

Baseline `732534e` (main, v3.29.0), [PR #104](https://github.com/LiandiMiko/mykeuangan/pull/104). Pemilik meminta implementasi, lalu mengizinkan jeda cron, migrasi dan deploy Edge untuk simulasi setelah pengujian PostgreSQL dan Edge lulus. Merge dan aktivasi penghapusan belum disetujui.

## Implementasi

| ID | Perubahan |
|---|---|
| DOR-01 | Hitungan berdasarkan tanggal WIB. Pengingat 7/14, suspend 20, pengingat 21/28, peringatan final 29, penghapusan paling cepat 30. Tanggal aktivitas dibekukan selama suspend otomatis. |
| DOR-02 | Layar permintaan ID/EN dengan alasan opsional, batas 400 karakter, satu permintaan tertunda, jeda penolakan 24 jam. Status dan keputusan memakai data akun sendiri. |
| DOR-03 | Panel admin memuat permintaan lewat RPC aktivitas yang sama. Persetujuan dan penolakan memerlukan bukti verifikasi ulang untuk status dan akun terkait. SQL mengunci profil, memeriksa permintaan dan menulis audit beserta keputusan. |
| DOR-04 | Pengingat dan perubahan profil disimpan bersama dalam satu transaksi. Jika notifikasi aplikasi gagal, transisi dibatalkan. Telegram bersifat tambahan. Admin dan suspend manual dikecualikan. |
| RILIS | Metadata versi, kartu Yang Baru ID/EN, tombol ke Laporan, README, landing, privasi, syarat, manifest dan pengujian versi diperbarui. |

## Review independen dan perbaikan

Review menemukan bahwa akun lama yang sudah melewati hari ke-37 bisa tertutup tanpa waktu mengajukan permintaan. Sekarang transisi dimulai dengan pengingat. Jadwal awal paling cepat dua hari kalender setelah suspend dan tidak lebih awal dari hari ke-30. Penundaan tidak dapat bergeser karena pengajuan ulang. Penanda manual ditulis eksplisit. Klien hanya dapat mengubah read_at pada notifikasi.

Setelah pengecekan profil dan peringatan terbaru, SQL memeriksa ulang status dan permintaan di bawah kunci baris. Klaim mencegah perubahan status saat layanan Auth menyelesaikan penghapusan. Bila Auth gagal, hentikan worker, pastikan tidak ada operasi aktif, cocokkan hasil Auth dengan profil dan log. Hanya operator database yang dapat membersihkan klaim macet dalam transaksi terbatas pada ID yang diverifikasi, dengan pengaturan lokal app.reconcile_dormancy bernilai confirmed. Jangan mengulang penghapusan otomatis pada hasil yang belum pasti.

## Catatan integrasi

- Percobaan pertama gagal pada pemeriksaan tipe Edge dan aturan initplan RLS. Client Edge kini memakai tipe hasil pembuat client dan policy memakai subquery. Pemeriksaan drift menunggu entri ledger produksi.
- Migrasi `20261228160000_dormancy.sql` terpasang dengan ledger `20261228100212`. Cron `mk-account-cleanup` dijeda. Edge account-cleanup v13 dan admin-user-ops v18 aktif. Isi sumber di server dibandingkan dengan berkas yang diuji.
- Simulasi melalui HTTP 200 dengan preview=true. Tidak ada akun dihapus atau notifikasi dikirim. Uji positif memakai data sintetis.
- Sebelum aktivasi, verifikasi pembaruan klien lama, uji masuk Google dan Telegram di perangkat uji, serta minta persetujuan pemilik. Saat ini tidak ada publikasi APK atau perubahan minimum versi.

## Status verifikasi

- 64 tes lokal terarah lulus di UTC dan Asia/Jakarta pada putaran sebelum penyesuaian rilis.
- [PostgreSQL sintetis](https://github.com/LiandiMiko/mykeuangan/actions/runs/52271343042) lulus pada instalasi baru dan upgrade, termasuk pemasangan ulang, hak akses, persetujuan, penolakan dan batas penundaan.
- [Edge lint dan pemeriksaan tipe](https://github.com/LiandiMiko/mykeuangan/actions/runs/52271342985) serta [Playwright](https://github.com/LiandiMiko/mykeuangan/actions/runs/52271342979) lulus. Uji antarmuka 390 dan 1280 px menggunakan fungsi UI dengan RPC simulasi. Autentikasi perangkat nyata dan pengiriman Telegram tidak dijalankan.
- Catatan ini menyebut bukti pada commit yang telah diuji. Status akhir mengikuti checks untuk commit terakhir PR.

## Rekonsiliasi kandidat rilis

Verifikasi awal kandidat af5420d memunculkan delapan kegagalan. Contoh hitung mundur lama masih memakai tujuh hari dan mengharapkan tanggal hapus untuk admin. Pengujian sekarang mewajibkan pengecualian admin dan manual serta hitung mundur 30 hari. Pemeriksaan FK memverifikasi kedua relasi baru secara eksplisit. Inventaris migrasi, pohon README, jumlah 106 kartu pembaruan dan label aksesibilitas bahasa Inggris diselaraskan. Tes terarah termasuk panel admin lulus 79/79 pada UTC dan Asia/Jakarta. Hasil suite lengkap mengikuti GitHub Actions PR.
