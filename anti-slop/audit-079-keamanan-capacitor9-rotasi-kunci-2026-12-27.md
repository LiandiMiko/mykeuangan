# Audit 079 — Tambalan audit keamanan, Capacitor 9, dan rotasi kunci APK (v3.25.0)

Baseline: `ff23d88` (v3.24.4, merge PR #94). Audit penuh v3.24.2 plus audit inkremental v3.24.4, digabung jadi satu laporan (90 temuan). Perubahan masuk lewat PR #95 (tambalan + Capacitor 9), PR #96 (SDK CI), dan PR #97 (rotasi kunci + rilis v3.25.0). Tidak ada akses ke data pengguna, dan tidak ada backfill transaksi.

## Implementasi

| ID | Perubahan |
|---|---|
| SEC-REAUTH | `admin-reauth`, `delete-account`, dan enrollment passkey admin di `webauthn` menolak bukti berbasis password selama 24 jam sesudah password berganti. Waktu ganti diisi trigger `auth.users` ke `profiles.password_changed_at` (migrasi `20261223120000`), bukan oleh klien. Gagal membaca kolom itu berarti permintaan ditolak. |
| SEC-XSS | Nama dompet di judul dialog hapus, ubah, dan rekonsiliasi di-escape. |
| SEC-LOCK | Ganti password membungkus ulang (atau membuang) wrap password kunci aplikasi di perangkat tempat password diganti, jadi password lama tidak lagi membuka perangkat itu. Wrap di perangkat lain tidak ikut diubah. |
| SEC-CI | Semua GitHub Actions di-pin ke SHA commit. Tailwind dipasang dari lockfile, bukan `npx --yes`. |
| CAP-9 | Paket `@capacitor/*` naik ke 9.x, Node 24 wajib di semua workflow. `MainActivity` memanggil `EdgeToEdge.enable`, fade splash 200 ms dipertahankan, dan R8 tetap mati sampai APK minified lolos QA di HP. |
| SDK-36 | Target awal API 37 gagal di CI karena paket `platforms;android-37` tidak ada (nama yang benar `android-37.0`). PR #96 menurunkan target ke API 36, dan build `main` kembali hijau. Naik ke API 37 butuh PR terpisah yang diuji di CI. |
| SIGN-ROT | APK release memakai rotasi kunci APK Signature Scheme v3. Skema v2 tetap kunci debug CI (Android 8.0–8.1), sedangkan skema v3 plus lineage memakai kunci release (Android 9+). Gerbang publikasi membandingkan sertifikat per rentang SDK. Kunci v2 wajib sama, dan kunci 9+ hanya boleh berganti sekali ke `EXPECTED_RELEASE_CERT_SHA256`. |
| REL-3250 | Versi naik ke 3.25.0, dengan kartu What's New, README, dan `supabase/README.md` ikut diperbarui. `minSupportedVersion` tetap 3.23.0. |

## Bukti pengujian dan keputusan rilis

- Produksi Supabase: migrasi `password_changed_at` terpasang dengan versi buku besar `20261224034921`, sesudah itu tiga fungsi di-deploy dengan `verify_jwt` tetap aktif. Preflight OPTIONS ketiganya 200. Sumber `webauthn` yang di-deploy belum dibandingkan byte demi byte dengan commit.
- CI PR #95: verify, dua mode Release migrations, wallet-ownership, E2E, dan gitleaks hijau. Kegagalan `database-regression` karena stub `auth.users` tanpa `encrypted_password` diperbaiki di stub CI, bukan dengan mengubah migrasi.
- Tes lokal yang menyentuh file berubah lulus. Suite penuh di Windows gagal 31 tes karena akhir baris CRLF dan URL ESM; kegagalan itu tidak terjadi di CI Linux.
- Format keluaran `apksigner` untuk APK berotasi belum terbukti. Langkah build berhenti (fail-closed) bila format berbeda. Run `release-apk` pertama dari branch menjadi buktinya.

## Gate sebelum publikasi APK

1. Keystore release dibuat dan empat secret `ANDROID_KEYSTORE_*` terpasang (selesai 27 Des 2026).
2. Run `release-apk` dari branch hijau, lalu SHA-256 sertifikat release dipin ke `EXPECTED_RELEASE_CERT_SHA256` lewat PR. Sampai pin terisi, publikasi rotasi ditolak.
3. SHA-1 kunci release didaftarkan sebagai Android OAuth client baru di Google Cloud. Client lama jangan dihapus.
4. APK release dipasang menimpa v3.24.4 debug di HP fisik tanpa uninstall: data utuh, dan login Google berhasil.
5. Keystore debug persisten CI (cache `android-debug-keystore-v1`) wajib tetap hidup untuk setiap rilis. Bila hilang, pengguna Android 8.x harus uninstall sekali.
