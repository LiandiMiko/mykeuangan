# Audit 064 Follow-up: Dashboard, Tema, dan Login Ulang

- **Tanggal:** 2 Desember 2026
- **Versi:** v3.20.40
- **Status:** Partial. Source dan regresi yang diminta sudah diperbarui. Live Supabase, perangkat fisik, dan sebagian tes build Windows belum terverifikasi.

## Perubahan

- `src/Index.html`, `src/styles.html`, `src/i18n.html`, `web/ui-shell.js`, dan `web/ui-feat-offline.js`: header mobile lebih ringkas, status sync normal disembunyikan, hanya Forest/Indigo/Pink/Pixel yang dapat dipilih, dan presentasi Pixel dibedakan.
- `src/dashboard.html`, `web/ui-dashboard.js`, dan `web/ui-feat-charts.js`: grafik net worth enam bulan ditempatkan di dashboard, nominal utama diperbesar sedikit, dan kategori kosong ditangani sebelum render.
- `web/supabase-auth.js`: sesi login ulang yang tervalidasi memuat ulang data ketika aplikasi sebelumnya sudah siap.
- `web/ui-wallets.js`: kontrol dompet utama memakai bintang; kegagalan membersihkan preferensi dilaporkan terpisah dari penghapusan yang sudah berhasil.
- `src/settings.html`: panduan awal duplikat di Pengaturan dihapus. Startup Pixel diperpanjang tanpa menahan input.
- `web/phosphor-subset/fill/style.css` dan font subset fill: glyph bintang ditambahkan.
- Tes yang mengasumsikan line ending LF atau path POSIX dinormalisasi agar berjalan lintas platform.
- `package.json`, `package-lock.json`, `README.md`, dan `src/updates.html`: metadata v3.20.40 serta catatan rilis diperbarui. Tidak ada migration baru.

## Verifikasi

- `node --test --test-concurrency=1`: 941 tes, 934 lulus, 7 gagal. Semua 7 kegagalan berasal dari `EPERM` ketika tes `tests/wave5-build-reproducibility.test.js` membuat symlink `esbuild` di Windows. Dua assertion line-ending/path yang juga gagal pada run sebelumnya sudah diperbaiki dan lulus.
- `node --test --test-concurrency=1 tests/account-cleanup.test.js tests/hotfix-bug4-delete-history.test.js`: 33 lulus, 0 gagal.
- Targeted suites sebelumnya: 195 lulus, 0 gagal.
- `node scripts/check-syntax.mjs`: PASS, 142 JS/MJS, 14 TypeScript, dan 3 skrip inline HTML.
- `node build.mjs`: PASS, menghasilkan `dist/version.json` v3.20.40.
- `npm audit --omit=dev`: 0 vulnerability dilaporkan.
- Pemindaian pola umum kredensial pada file Git-tracked: tidak menemukan kecocokan. Ini bukan jaminan bahwa semua format secret sudah terdeteksi.
- `pnpm audit --prod`: BLOCKED karena repo tidak memiliki `pnpm-lock.yaml`; `package-lock.json` dipakai untuk audit dependency.

## Belum diverifikasi

- Migration `delete_wallet_checked` dan aksi hapus dompet pada Supabase production. Build lokal tidak membuktikan migration sudah diterapkan.
- Login, pergantian akun, dan pemulihan antrean offline dengan akun nyata.
- Interaksi pada perangkat mobile fisik.
- Tujuh tes build yang membuat symlink pada Windows. Tes-tes tersebut perlu dijalankan pada runner yang mengizinkan symlink atau diperbaiki terpisah.
- Audit SAST menyeluruh, konfigurasi deployment production, dan penetration test. Tidak ada klaim bahwa seluruh aplikasi telah lulus pemeriksaan keamanan.
