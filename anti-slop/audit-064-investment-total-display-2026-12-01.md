# Audit 064 — Total Investasi di Dashboard dan Aset (v3.20.40)

- **Tanggal:** 1 Desember 2026 (WIB)
- **Basis:** `8e5d9a5e88383dbfdbecf15173889773a1fb4965` (v3.20.39), PR #53
- **Branch:** `fix/investment-total-display`

## Bukti dan akar masalah

HTML produksi v3.20.39 memuat dua elemen dengan ID `dash-total-investasi` yang sama. `renderDashboard` mencari nominal lewat `getElementById`, sehingga hanya satu elemen menerima nilai. Halaman Aset dapat menampilkan nilai awal Rp 0 saat portofolio memiliki nilai.

## Perubahan

- Beri label nominal Aset ID `assets-total-investasi`. Perbarui kedua label melalui helper format nominal yang sama dan satu hasil perhitungan.
- Tambahkan regresi yang menjalankan `renderDashboard` dengan dua label dan memeriksa total awal, perubahan nilai, dan portofolio kosong.
- Sinkronkan versi package, lockfile, shell, README dan riwayat pembaruan. Pertahankan isi catatan v3.20.39.

## Verifikasi

- Pemeriksaan sintetis dengan V8 menolak markup lama dan lulus pada perubahan. Pemeriksaan konsistensi metadata rilis juga lulus dengan harness V8.
- CI GitHub menjalankan tes Node dan build rilis. Bukti perangkat Android dan alur akun nyata berada di luar cakupan regresi sintetis ini.
- Perubahan hanya menyentuh frontend dan metadata rilis. Tidak ada migrasi atau penulisan data Supabase.
