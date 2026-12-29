# Serah terima antar-agen

Dokumen ini adalah titik awal setiap sesi agen (lihat [`AGENTS.md`](../AGENTS.md)). Isinya menggambarkan kondisi saat terakhir diperbarui. Bila berbeda dengan `origin/main` atau produksi, yang benar adalah `origin/main` dan produksi. Perbarui dokumen ini di akhir setiap sesi.

**Terakhir diperbarui:** 29 Desember 2026, oleh Claude (Opus 5.5).
**Versi `main`:** v3.39.0 (`674bb27`, PR #108). APK v3.39.0 sudah terbit di Releases.

## Kondisi produksi

Dibaca read-only pada 29 Desember 2026.

**Migrasi terakhir di buku besar:**

| Ledger | Migrasi |
|---|---|
| `20261229032722` | `telegram_pending_kinds` |
| `20261228100212` | `dormancy` |
| `20261227164740` | `cron_log_retention` |

**Cron:**

| Job | Jadwal | Status |
|---|---|---|
| `mk-account-cleanup` | `0 19 * * *` | **Dijeda.** Penghapusan akun karena tidak aktif belum disetujui pemilik untuk diaktifkan. |
| `mk-cron-watchdog` | — | Aktif |
| `mk-cron-log-retention` | — | Aktif |
| `mk-recurring` | — | Aktif |
| `mk-reminders` | — | Aktif |
| `mk-snapshot` | — | Aktif |
| `mk-webauthn-purge` | — | Aktif |

**Edge Function:**

| Fungsi | Versi | `verify_jwt` |
|---|---|---|
| `telegram-bot` | v43 | false |
| `account-cleanup` | v13 | false |
| `admin-user-ops` | v19 | — |
| `delete-account` | v18 | — |
| `webauthn` | v11 | — |
| `admin-password` | v15 | — |
| `admin-reauth` | v5 | — |
| `telegram-setup` | v13 | — |

**Error `rate_limited` di `refresh_prices`:** ini muncul karena pembatas laju aplikasi saat pengguna menekan "segarkan harga" berulang. Ini bukan kegagalan sumber harga.

## Pekerjaan yang sedang berjalan

### Gelombang 4 (akan dirilis sebagai v3.40.0)

**Isi:**
- **Kartu kredit dan PayLater:**
  - belanja pakai PayLater dicatat sebagai pengeluaran dan tagihan, tanpa mengurangi kas;
  - utang PayLater ditampilkan di satu tempat;
  - minimal bayar dan simulasi cicilan.
- Pelacak arisan.
- Log mutasi dan investasi di Riwayat, plus baris "Ditabung & diinvestasikan".
- Deteksi pola tagihan → jadwal → pengingat H-3.
- Kurs valas harian sebagai usulan. Ini butuh migrasi `fx_rates_daily` dan job `fx_rates` di `telegram-bot`.
- Ekspor data lengkap (UU PDP).

**Status:** integrasi sementara ada di branch `release/v3.31.0`, yang bercabang dari main v3.30.0. Branch ini harus di-merge ulang dengan main v3.39.0 dan dinomori ulang ke v3.40.0. Migrasi kurs juga harus diberi stempel waktu sesudah `20261229110000`.

**Sisa pekerjaan:**
1. Selesaikan perbaikan review untuk ekspor PDP. Bila ekspor punya foto struk, hapus akun ditahan sampai foto diunduh. Tabel baru dari migrasi dormancy juga harus ikut diekspor.
2. Kurs: tolak lonjakan lebih dari 10% per hari.
3. Gram emas: follow-up gram yang ditahan harus memeriksa nilai server terlebih dahulu.
4. Tambahkan `creditWalletMeta` dan `arisanGroups` ke backup/restore dan antrean offline.
5. Tunggu hasil review keamanan PayLater/arisan.

**Langkah produksi yang menunggu izin pemilik** (sesudah review lulus):
1. Pasang migrasi `fx_rates_daily`.
2. Deploy `telegram-bot` dengan `fx-rates.ts`, `verify_jwt` false.
3. Pasang jadwal `mk-fx-rates` pukul 07.00 WIB.
4. Jalankan job sekali secara manual.

Rinciannya ada di catatan audit gelombang 4 saat dirilis.

## Menunggu pemilik

- **Backup DB harian:** isi `SUPABASE_DB_URL` dan `BACKUP_ENCRYPTION_PUBLIC_KEY` di Environment `backup` (lihat `docs/BACKUP-DB.md`). Sampai diisi, workflow hanya menulis notice dan tidak membuat backup.
- **Pengaktifan penghapusan akun tidak aktif:** `mk-account-cleanup` dan `DORMANCY_ENABLED`. Ini menunggu persetujuan khusus sesudah uji perangkat (lihat audit 085).
- **Firebase untuk push FCM, dan keputusan pindah region ke Singapura:** keduanya belum dikerjakan.

## Risiko dan tindak lanjut yang diketahui

- **Belum diuji di perangkat Android fisik:**
  - share Kilas Balik dan tanggal Ramadan (v3.29);
  - widget 4×2, pengingat perangkat, dan biometrik (v3.39);
  - WebView Telegram / Mini App (v3.34).
- **Saran advisor Supabase** (audit 088/089):
  - aktifkan perlindungan password bocor;
  - tinjau fungsi `SECURITY DEFINER` yang bisa dijalankan `anon`/`authenticated`;
  - tinjau lima FK tanpa indeks;
  - tinjau policy initplan `workspace_invites`.
- **Panjang ke depan:**
  - long task prewarm Dashboard/Budgeting/Rutin sekitar 0,4–0,5 detik di HP lambat;
  - penampil admin `client_errors` sebaiknya memakai `textContent`.
