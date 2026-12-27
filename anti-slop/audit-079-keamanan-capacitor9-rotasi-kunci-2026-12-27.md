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

## Status verifikasi

| Pemeriksaan | Status |
|---|---|
| Migrasi `password_changed_at` di produksi (buku besar `20261224034921`), lalu deploy `admin-reauth`, `delete-account`, `webauthn` dengan `verify_jwt` aktif; preflight OPTIONS ketiganya 200 | PASS |
| CI PR #95 (verify, dua mode Release migrations, wallet-ownership, E2E, gitleaks). Kegagalan `database-regression` diperbaiki di stub CI `auth.users`, bukan di migrasi | PASS |
| Build `main` sesudah PR #96 (API 36) | PASS |
| Suite Node penuh pada checkout LF, TZ=UTC dan TZ=Asia/Jakarta: 1529/1529 | PASS |
| Build web lokal v3.25.0; `version.json` notes membaca kalimat pembuka tiap poin | PASS |
| Kartu What's New dilihat di 390 px gelap dan 1280 px terang (mode demo), tanpa overflow | PASS |
| E2E Playwright di CI PR #97 (commit `3acbc26`, termasuk `whatsnew-klik` dan `tambal-pr90`) | PASS |
| Run `release-apk` dengan rotasi kunci v3 (run 52050761646, commit `3acbc26`): APK bertanda tangan terbentuk, verifikasi `apksigner` per rentang SDK lulus | PASS |

Suite penuh pada checkout Windows (CRLF) gagal 25–32 tes yang sama sebelum dan sesudah perubahan ini; penyebabnya akhir baris dan URL ESM, bukan kode.

## Belum diverifikasi

- Pemasangan APK release menimpa v3.24.4 debug di HP fisik, Android 9+ dan Android 8.x.
- Login Google di APK release. Tidak butuh SHA-1: login memakai `signInWithOAuth` Supabase di Chrome Custom Tab dan deep link `com.mykeuguech.app://auth-callback`, jadi tidak bergantung pada kunci APK; tetap diuji di HP fisik.
- Sumber `webauthn` yang di-deploy belum dibandingkan byte demi byte dengan commit.

## Gate sebelum publikasi APK

1. Keystore release dibuat dan empat secret `ANDROID_KEYSTORE_*` terpasang (selesai 27 Des 2026).
2. Run `release-apk` dari branch hijau, lalu SHA-256 sertifikat release dipin ke `EXPECTED_RELEASE_CERT_SHA256` lewat PR (selesai 27 Des 2026: `E3:80:36:1E:…:99:48:BC:F6`, run 52050761646).
3. Redirect URL `com.mykeuguech.app://auth-callback` terdaftar di Supabase Auth (sudah dipakai APK debug v3.24.4 dengan package yang sama). OAuth client Android dan SHA-1 tidak diperlukan karena login Google tidak memakai Google Sign-In native.
4. APK release dipasang menimpa v3.24.4 debug di HP fisik tanpa uninstall: data utuh, dan login Google berhasil.
5. Keystore debug persisten CI (cache `android-debug-keystore-v1`) wajib tetap hidup untuk setiap rilis. Bila hilang, pengguna Android 8.x harus uninstall sekali.
