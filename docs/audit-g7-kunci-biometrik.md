# Audit Gelombang 7 — Kunci Aplikasi Biometrik Tanpa PIN

Tanggal: 8 Desember 2026. Keputusan Liandi: PIN tidak perlu; sidik jari
utama, verifikasi wajah bila HP tidak mendukung sidik jari, prompt tidak
boleh tertutup animasi masuk, fallback password akun hanya bila
biometrik tidak bisa, opsi matikan kunci tetap ada.

## 1. Audit peran PIN existing (sebelum perubahan)

PIN bukan sekadar gerbang UI. Ia bahan kunci kripto nyata:

| Peran | Mekanisme existing |
|---|---|
| Enkripsi data lokal | DEK AES-GCM 256-bit acak, dibungkus KEK PBKDF2-HMAC-SHA256 600.000 iterasi dari PIN (`mk_pin_data_key_wrap`, `pinCrypto` di `ui-feat-offline.js`). DEK hanya di memori. |
| Snapshot offline + antrean offline + kunci Gemini | Dienkripsi DEK yang sama (`ui-feat-cache.js`, `ui-feat-offline.js`, `ui-ai.js`). |
| Sesi login | Token Supabase dienkripsi envelope `mk-pin-session-v1:` dengan KEK turunan PIN domain berbeda; adapter `supabase-core.js` mengembalikan null sebelum PIN benar. Menghapus hash lokal tidak membuka aplikasi. |
| Layar kunci | Overlay opaque `mkPinLockOverlay` + blur, idle/hidden auto-lock 2 menit, single-flight prompt (perbaikan blank .59), lockout bertingkat 60 dtk → 5 → 15 → 60 menit, 3 lockout/15 gagal → verifikasi password akun. |
| Widget | Saldo termask `••••` selama terkunci, menang atas saklar tampil saldo. |
| Backsound Pixel | Diam saat terkunci. |
| Biometrik existing | Android `BiometricPrompt` WEAK (plugin native di `scripts/patch-android-project.mjs`) dan WebAuthn server (Edge Function `webauthn`) — keduanya hanya assertion/gerbang UI. Keduanya **tidak bisa menurunkan DEK**, sehingga PIN tetap diminta sekali tiap buka dari nol. Ini celah yang ditutup gelombang ini. |
| Capacitor | Plugin native buatan sendiri (androidx.biometric 1.1.0, Apache-2.0); tidak ada plugin biometrik npm. |

Kesimpulan audit: menghapus PIN tanpa pengganti terikat kripto akan
menurunkan keamanan ke "sembunyikan UI di atas data yang bisa dibuka".
Itu ditolak.

## 2. Desain pengganti

Bahan kunci internal diganti rahasia acak 256-bit (bukan PIN, tidak
dihafal, tidak pernah disimpan plaintext). Seluruh mesin existing
(hash verifikasi, wrap DEK, envelope sesi, snapshot/antrean/Gemini,
widget termask, idle-lock) bekerja persis sama dengan rahasia itu
sebagai pengganti PIN. Rahasia hanya ada terbungkus dua jalan:

1. **Biometrik terikat kripto**
   - Android: kunci AES-256-GCM di Android Keystore,
     `setUserAuthenticationRequired(true)`, per pemakaian lewat
     `BiometricPrompt.CryptoObject`, `BIOMETRIC_WEAK` (sidik jari
     atau wajah kelas 2), `setInvalidatedByBiometricEnrollment(true)`
     (sidik jari/wajah baru ditambah → kunci mati → password →
     daftar ulang). Metode plugin baru: `wrapLockSecret`,
     `unwrapLockSecret`, `deleteLockKey`.
   - Web/PWA: WebAuthn PRF — output PRF → HKDF-SHA256 → KEK
     AES-GCM membungkus rahasia. Kredensial platform, UV required.
     Bila authenticator tidak memberi output PRF, pendaftaran gagal
     jujur dan **PIN lama dipertahankan** (tidak ada penurunan
     diam-diam ke gerbang UI).
2. **Pemulihan password akun**: PBKDF2 600.000 → AES-GCM. Password
   dibuktikan benar sekali saat pendaftaran (online), sesudah itu
   buka kunci password bekerja **offline** (password benar =
   dekripsi berhasil). Akun Google-only tidak punya password:
   diperingatkan eksplisit sebelum aktif; pemulihannya masuk ulang
   Google + atur ulang kunci, data server aman.

Pendaftaran membuktikan kedua bungkus bisa dibuka **sebelum** bahan
kunci diganti; gagal di titik mana pun sebelum commit = keadaan lama
utuh. Blob `mk_biolock_v1` ditulis sebelum DEK dibungkus ulang
sehingga crash di tengah migrasi tetap bisa dipulihkan lewat
biometrik/password, dan hash diperbaiki sendiri saat unlock berikut.

## 3. Alur pengguna

- Pengguna PIN lama: sesudah PIN benar, tawaran pindah (bisa ditunda
  7 hari) atau dari Pengaturan. Verifikasi PIN lama sekali +
  password akun sekali + biometrik → PIN pensiun, DEK sama (data
  lokal tidak dienkripsi ulang), antrean lama tetap terbaca.
- Pengguna tanpa kunci: tidak dipaksa; aktif hanya dari
  Pengaturan/onboarding atas persetujuan eksplisit.
- Buka aplikasi: overlay kunci tampil dulu, prompt biometrik
  sesudahnya; animasi boot Pixel ditunda sampai sesudah unlock
  (sebelumnya overlay boot z-1050 bisa menutupi overlay kunci
  z-90), animasi masuk view memang sudah sesudah unlock. Gagal/
  batal → dialog coba lagi / password akun / keluar, berulang.
  Cooldown biometrik existing tetap berlaku; password selalu bisa
  dicoba → tidak ada lockout permanen.
- Matikan kunci: re-auth biometrik/password, data lokal dan sesi
  kembali plaintext, kunci Keystore dihapus.
- Widget tetap termask saat terkunci; backsound tetap diam;
  idle-lock meminta biometrik lagi (DEK dibuang dari memori).
- Logout/ganti akun: blob ikut terhapus/terarsip bersama bahan
  kunci antrean lama.

## 4. Keamanan jujur — batasnya

- Setara/lebih kuat dari PIN: bahan kunci 256-bit acak (PIN 4–6
  digit hanya ~13–20 bit walau PBKDF2 600rb), dibuka hanya oleh
  kunci Keystore/PRF yang butuh biometrik benar, atau password
  akun (PBKDF2 600rb). Replay assertion tidak berguna: tidak ada
  assertion yang diterima sebagai bukti — yang dibutuhkan hasil
  dekripsi.
- Yang tetap tidak dilindungi (sama seperti PIN): sesi/data di
  memori selama aplikasi terbuka; penyerang yang tahu password
  akun; perangkat yang sudah di-root/dibobol saat aplikasi
  terbuka; counter cooldown lokal yang bisa dihapus (pembatas
  utama tetap OS/authenticator).
- Web PRF bergantung dukungan authenticator/browser; belum bisa
  dibuktikan di lingkungan ini untuk semua HP. Jalur gagalnya aman
  (PIN dipertahankan), bukan terkunci di luar.
- Kode Java plugin belum bisa dikompilasi di lingkungan ini (tidak
  ada JDK/Android SDK); wajib dibuktikan di APK/HP asli sebelum
  rilis: aktifkan, kunci, buka sidik jari, buka wajah, tambah
  sidik jari baru (invalidasi), fallback password offline.
- Tidak ada migrasi DB / Edge Function baru. WebAuthn server
  existing tetap untuk re-auth admin, tidak disentuh.

## 5. Audit skill

- agency_agents (persona security): bypass UI ditolak — dekripsi
  adalah buktinya; replay assertion tidak berlaku; bungkus
  dibuktikan sebelum commit; arsip bahan lama; invalidasi
  biometrik baru. Temuan → desain di atas.
- supabase_demo_account_verification: tidak menyentuh WebAuthn
  server; tidak ada perubahan server untuk diverifikasi. Jalur
  password memakai `signInWithPassword` existing.
- frontend-design + ui-ux-pro-max: seksi Pengaturan satu blok
  jelas (status, satu tombol utama min-height 44px, hint jujur),
  tema resmi existing dipakai apa adanya, layar kunci existing
  dipertahankan.
- motion-design + gsap: urutan overlay kunci → prompt →
  animasi masuk; boot Pixel tidak lagi menutupi prompt.
- konoha: pembacaan terbatas per modul (account/native-ux/
  offline/shell/widget/auth) sebelum mengubah.
- webapp-testing: Playwright mock native — prompt tampil tanpa
  overlay boot, gagal → fallback password, sukses → masuk,
  nol page error.
- copywriting: copy ID+EN `biolock.*`, konkret dan jujur
  (termasuk peringatan Google-only dan PRF tidak didukung),
  tanpa janji berlebihan.
