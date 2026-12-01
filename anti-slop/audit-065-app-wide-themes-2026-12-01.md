# Audit 065 — Tema di Seluruh Aplikasi (v3.20.41)

- **Tanggal:** 1 Desember 2026 WIB
- **Basis:** `cd9a0d3c761b10c587d9ce22dd5f8393261a2858` (PR #54, v3.20.40)
- **Branch:** `fix/app-wide-themes`

## Akar masalah

Pemilih tema menerapkan kelas pada root dokumen. Gradien dashboard membaca token brand, sedangkan panel tampilan dan baris hasil render memakai langsung kelas netral Tailwind (antara lain `bg-white dark:bg-slate-900` dan `bg-slate-50 dark:bg-slate-800`). Pink, Violet, Blue, dan Emerald sebelumnya tidak memiliki palet permukaan sendiri.

## Perubahan

- Shell navigasi, kartu, baris netral, kontrol, dan judul halaman memakai token tema aktif. Judul beraksen diterapkan pada Aset, Histori, Utang, Form Transaksi, Laporan, Budgeting, AI, Pembaruan, Admin, dan Pengaturan.
- Forest memakai panel bernuansa daun dan sudut lembut. Indigo memakai aksen indigo dengan bingkai rapi. Pink memakai panel rose yang membulat. Violet memakai aksen ganda dan sudut asimetris. Blue memakai panel biru dan sudut ringkas. Emerald memakai permukaan teal dengan sudut bergantian. Pixel memakai pola titik dan sudut siku. Mission Control memakai grid dan bingkai ramping.
- Aturan permukaan memetakan pasangan utilitas netral. Kelas status pemasukan, pengeluaran, peringatan, dan bahaya tetap membawa makna masing-masing.
- Sinkronkan metadata versi, README, dan riwayat pembaruan. Tidak ada migrasi database.

## Verifikasi

- Pemeriksaan sintetis V8 menunjukkan snapshot lama gagal pemeriksaan tema, lalu kandidat lulus pemeriksaan permukaan terang/gelap, kontras judul dan deskripsi minimal 4,5:1, dan pengait template. Pemeriksaan ini membaca token dan markup.
- GitHub CI menjalankan suite Node dan build. Uji visual browser dengan sesi login, perangkat Android, serta publikasi calon rilis belum diverifikasi saat log ini ditulis.
