# Audit 089 · Evaluasi bulanan, perangkat dan Edge

29 Desember 2026 · PR #108 · dasar 14d593330a8ad55a718b8b57495d49577af6d727

Kandidat v3.39.0 menggabungkan enam tahap. Tidak ada publikasi versi antara, migrasi, penghapusan data atau perubahan akun produksi.

## Performa dan Telegram

- Jawaban tombol berjalan bersama penanganan setelah verifikasi identitas dan status. Tetap ditunggu di finally. Pemeriksaan privasi mendahului navigasi. Kelas transisi tema dilepas satu frame lebih lambat untuk menjaga pengecatan ulang grafik.
- Sampel handler awal 1,81–2,84 detik. Belum ada sampel sesudah deploy. Target dua detik belum terbukti.
- Node 24, satu kali pengukuran fungsi reviewCashFlow sesudah pembuatan data sintetis, 10.000 baris 17,4 ms, 50.000 baris 53,3 ms. Selisih heap 1.857.160 dan 743.936 byte, dipengaruhi GC. Ini bukan puncak memori atau durasi startup Android.

## Keamanan

- Deno 2.9.10, delapan fungsi lulus tanpa error tipe pada Actions 52493418594. Workflow menolak setiap exit non-nol termasuk utang lama. Daftar lama dibiarkan untuk diagnostik. Tidak ada pelemahan pemeriksaan WebAuthn.
- Metadata Supabase dibaca tanpa data pengguna. 44 tabel publik dengan RLS, 48 kebijakan. Dari 28 fungsi SECURITY DEFINER yang dapat dijalankan authenticated, semua menetapkan search_path. Sebanyak 20 merujuk auth.uid(), tujuh is_admin(), satu is_workspace_member(). Ini pemeriksaan struktural. Satu akses anonim untuk penghitung aktivasi. Perlu verifikasi semantik per fungsi.
- Advisor menunjukkan perlindungan sandi bocor belum aktif, lima FK tanpa indeks dan satu kebijakan workspace_invites perlu ditinjau. Tidak mengubah konfigurasi Auth, indeks, atau kebijakan. Uji database sintetis untuk kepemilikan dan dua jalur migrasi lulus pada Actions 52493418556.

## UI dan simulasi

- Panel Ringkasan ID/EN memakai warna tema dan mode gelap. Perhitungan saat dibuka mengikuti periode gajian, arus IDR dan privasi. Skor hanya rasio tabungan dengan ambang 20%. Target memakai surplus simulasi satu periode. Periode berjalan dapat belum lengkap.
- Browser 360 px untuk bahasa dan penyembunyian nominal lulus di Actions 52492899099. Belum ada penilaian visual semua kombinasi tema pada perangkat fisik.

## Android dan cadangan

- Widget 4×2 memisahkan intent masuk dan keluar. Biometrik menolak permintaan paralel. Pengingat lokal sekali pakai tanpa nominal. Uji fisik setelah build masih diperlukan termasuk kunci, izin notifikasi dan pembatalan.
- Cadangan sesi opt-in, maksimum lima revisi baru per pemilik. Enkripsi dan dekripsi ulang mendahului penyimpanan. Preview memakai perencana restore. Tidak ada restore otomatis atau penimpaan riwayat. Unduhan diperlukan untuk pemulihan setelah perangkat hilang.
- Simulasi ini di tingkat aplikasi. Pemulihan penuh PostgreSQL dari salinan terisolasi, pemantauan Telegram pascadeploy dan verifikasi APK masih terpisah.

## Pemeriksaan lanjutan

- Actions 52493418602 lulus untuk revisi lokal dan pemisahan akun demo. Verifikasi pada commit yang sama menemukan ikon clock di luar subset. Ikon diganti dengan database yang sudah tersedia.
- Simulasi memakai agregat per versi data, akun dan periode. Uji menggagalkan akses ulang ke daftar transaksi dan memastikan perubahan target dibaca. Uji browser mencatat durasi tampilan pertama setelah seed 10.000 dan 50.000 transaksi, pembukaan evaluasi, perubahan persentase dan selisih heap bila tersedia. Waktu tidak mencakup login atau unduhan.
