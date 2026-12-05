# Audit 078 — Stabilisasi data keuangan (kandidat v3.20.53)

Baseline: `82a23d2c21767e82e721bb69bec9fadec43f0ecb` (v3.20.52, PR #63). Cakupan hanya sepuluh temuan P1/P2 audit ulang. Tidak ada akses ke akun pengguna atau data produksi, backfill transaksi, perubahan keystore, atau deploy.

## Implementasi

| ID | Perubahan |
|---|---|
| FIN-01 | Backup personal berversi dan restore atomik v2 mempertahankan tipe dan konfigurasi kartu/PayLater, rollover, jadwal berulang, serta relasi split. Backup lama tetap terbaca; backend lama ditolak tanpa menurunkan kualitas data. Data workspace tidak masuk ekspor personal. |
| FIN-02 | Web dan jadwal Telegram memakai kalender kejadian server dengan tanggal bisnis Asia/Jakarta dan kunci per kejadian, termasuk proteksi replay hasil lama. Jadwal nonbulanan tidak membuat backfill sebelum cutover; konfigurasi jadwal lama yang kurang lengkap perlu diperiksa. |
| FIN-03 | Split mengunci satu operasi dengan jumlah fixed-point, satu RPC atomik, dan kunci retry yang disimpan sebelum kirim. Antrean lama tidak dihapus dan riwayat split yang sejak dulu tidak lengkap tidak diubah. |
| FIN-04 | Hapus akun melepaskan identitas pencatat tanpa menghapus nominal/riwayat kas bersama. Owner bisa memindahkan kepemilikan atau mengarsipkan; ownerless read-only untuk anggota lain. |
| FIN-05 | Total dihitung di database dari seluruh ledger. Halaman transaksi berpaginasi dengan urutan stabil tanpa mengubah total. |
| REL-01 | Pipeline database mempertahankan job lama dan menambah matriks fresh-feature / upgrade berisi data v3.20.52 sintetis; menjalankan empat regresi SQL baru. |
| REL-02 | APK debug tetap artefak QA, bukan update publik. Checker Android membedakan web dan aset signed Android. Publikasi manual memerlukan QA fisik serta pemeriksaan package/sertifikat/versi terhadap APK publik sebelumnya. |
| FIN-06 | Mutation yang meminta detail kredit tidak dapat jatuh balik ke payload yang membuang detail secara diam-diam. Dompet biasa tidak mengirim kolom kredit kosong yang tidak relevan. |
| SEC-01 | Tooling `@capacitor/assets` diperbarui dan versi transitif yang perlu dipatok dikunci. Scan npm penuh sesudah perubahan: 0 entri, turun dari 8 pada baseline audit. Ini tidak mencakup vendor web, Deno, Gradle, atau signing. |
| SEC-02 | Email anggota tidak dikirim sebagai informasi workspace. Kebijakan privasi dan pesan hapus akun menjelaskan integrasi dan retensi transaksi bersama. |

## Bukti pengujian dan keputusan rilis

- Suite Node UTC dan Asia/Jakarta, syntax gate, serta build web produksi dijalankan di checkout lokal kandidat.
- PostgreSQL 17.12 disposable: dua skenario rantai penuh (49 migrasi baseline + 4 baru) lulus, termasuk fixture restore, kalender, split, dan ledger. Mode upgrade memeriksa riwayat sebelum/sesudah. Jalur single-user digunakan karena socket lokal dibatasi, sehingga bukan run Docker/GitHub Actions atau pembuktian concurrency baru. Workflow lama dengan tes concurrency dipertahankan.
- Chromium lokal 390 px memakai data demo: alokasi desimal yang selisih ditolak; setelah dikoreksi, dua baris tersimpan dalam grup yang sama. Tidak ada write eksternal atau exception JavaScript pada skenario ini.
- Capacitor CLI & pembuatan asset Android berhasil dalam proyek lokal sementara dengan tooling baru. Build APK signed, OAuth, dan upgrade di HP fisik belum diuji. Sertifikat yang tidak cocok dengan APK v3.20.52 tetap memblokir rilis; jangan bypass atau paksa uninstall.
- CI mengisi satu baris audit sintetis untuk melewati keterbatasan migrasi historis yang menginisialisasi sequence dengan nol pada log kosong. Itu bukan perbaikan bootstrap instalasi benar-benar kosong dan bukan instruksi untuk menambah riwayat produksi.
- Standar Konoha/anti-slop repo dipakai sebagai format bukti; command `/konoha` tidak tersedia di lingkungan ini. Review database menekankan RLS, lock scope, indeks foreign key, dan audit fixture tanpa data pribadi.

## Gate sebelum cutover

1. Rekonsiliasi daftar migrasi dan fungsi di staging. Uji restore dengan file dummy sebelum pemilik data melakukan migrasi.
2. Terapkan Step 50–53 di staging sesuai urutan, lalu uji web dan Edge Telegram yang cocok. Jangan mengubah transaksi historis secara otomatis. Bila jadwal lama tidak memiliki acuan, review manual tanpa menebak.
3. Penuhi QA upgrade Android dan login Google di perangkat. Jangan ganti atau hapus rilis lama untuk memaksa upgrade lintas sertifikat.
4. Pastikan CI kandidat hijau. Cek web build ID dan aset yang benar-benar tersedia setelah publikasi resmi, bukan sekarang. Pembatalan rilis tidak berarti menghapus histori atau antrean pengguna.
