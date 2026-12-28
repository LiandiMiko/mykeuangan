# Audit 086 — Pengaturan tanpa bot Telegram · v3.30.1

28 Desember 2026 · Baseline v3.30.0 (`46b8644951af3fcc743389fc338e960cd77ede98`)

## Reproduksi dan penyebab

Pengguna melaporkan Pengaturan, pergantian bahasa dan tema lambat sampai bot terhubung. Pada baseline, respons belum terhubung maupun kegagalan pemeriksaan mencapai batas pengaman 100 render panel dalam uji terisolasi. Angka ini menghitung render, bukan permintaan jaringan.

Di `web/ui-reminders.js`, status belum terhubung memicu `refreshBotStatus().then(() => renderReminderSettings())`. Cache mengembalikan Promise yang sudah selesai. Setiap render menjadwalkan render berikutnya sehingga browser sulit memproses input. Status terhubung menghentikan siklus.

## Perubahan dan batas dampak

- Pisahkan pemeriksaan status dari pembaruan panel. Hasil pemeriksaan hanya memperbarui tampilan sekali.
- Pakai ulang hasil selama 10 detik untuk status belum terhubung atau gagal dan 60 detik untuk status terhubung. Tombol cek ulang melewati cache. Satu permintaan aktif per panel, respons akun lama diabaikan.
- Bedakan pesan gagal dan belum terhubung dalam bahasa Indonesia dan Inggris. Mode demo tetap lokal.
- Tidak ada perubahan database, Edge Function, cron, pairing atau data keuangan.

## Bukti dan verifikasi

- `node --test tests/v3301-reminder-status.test.js` lulus 6/6 di UTC dan Asia/Jakarta. Saat belum terhubung atau permintaan gagal, satu pemeriksaan menghasilkan dua render termasuk tampilan awal.
- Uji sinkronisasi versi, lockfile, kartu rilis dan jumlah riwayat lulus lokal.
- `e2e/settings-telegram.spec.js` memeriksa Pengaturan, bahasa, tema dan cek ulang pada lebar 390 dan 1280 piksel dengan status Telegram simulasi. Hasil browser dan suite lengkap dicatat di CI PR. Belum ada pengukuran di perangkat pengguna.

## Pemulihan

Jika terjadi regresi, revert commit hotfix dan terbitkan ulang web melalui jalur rilis biasa. Versi sebelumnya memiliki risiko lag yang sama saat bot belum terhubung.
