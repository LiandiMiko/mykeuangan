# Panduan Build Android & Rilis Google Play Store — MyKeuGuech

Panduan ini menyiapkan aplikasi Android **MyKeuGuech** (`com.mykeuguech.app`) berbasis **Capacitor 8** yang menargetkan **Android 16 (API Level 36)** sambil tetap menjaga versi **Web PWA GitHub Pages** berjalan paralel dari satu kode sumber yang sama.

---

## 0. Sinkronisasi Backend & Web Sebelum Build Android (Wave v3.17–v3.18)

Sebelum membangun `.apk` atau `.aab`, pastikan server Supabase & web sudah selaras dengan kode terbaru:

1. **Jalankan migrasi SQL terbaru** di **Supabase Dashboard → SQL Editor** (jika belum):
   - `supabase/migrations/20261124000000_oauth_onboarding_display_name.sql`
   - `supabase/migrations/20261125000000_normalize_categories_and_search.sql` (menormalkan kategori & filter dompet utama)
2. **Deploy ulang Edge Function Telegram Bot** (bila dipakai):
   ```powershell
   npx supabase functions deploy telegram-bot
   ```
3. **Push ke GitHub (`main`)** agar situs web PWA (`privacy.html`, `terms.html`, `delete-account.html`) ikut terbarui.

---

## 1. Prasyarat Lingkungan Lokal (Windows)

Pastikan toolchain berikut sudah terpasang agar Gradle & Capacitor 8 berjalan lancar:

1. **Node.js 22 LTS** atau lebih baru (`node -v`)
2. **Java Development Kit (JDK) 21** (`java -version`)
3. **Android Studio Otter (2025.2.1)** atau lebih baru
4. Di **Android Studio → SDK Manager**, centang & install:
   - **Android 16 (API 36)** SDK Platform
   - **Android SDK Build-Tools 36**
   - **Android SDK Command-line Tools**

---

## 2. Konfigurasi Supabase & Google OAuth untuk Android

Sebelum uji login Google di HP Android:

1. Buka **Supabase Dashboard → Authentication → URL Configuration → Redirect URLs** dan tambahkan:
   ```text
   com.mykeuguech.app://auth-callback
   ```
2. Buka **Supabase Dashboard → Edge Functions → Secrets** (untuk fungsi `admin-password` & `delete-account`):
   Pastikan `ALLOWED_ORIGIN` juga menyertakan asal origin WebView Android (`https://localhost`):
   ```text
   ALLOWED_ORIGIN=https://liandimiko.github.io,https://localhost
   ```

> **Catatan:** WebView Capacitor di Android berjalan pada origin `https://localhost`, sedangkan GitHub Pages berjalan di `https://liandimiko.github.io/mykeuangan/`.

---

## 3. Build Android — Cloud GitHub Actions vs Lokal Windows

### 3A. Opsi Cepat: Cloud Build APK & AAB via GitHub Actions (Tanpa Install Android Studio)

Repository sudah dilengkapi workflow **`.github/workflows/android-build.yml`** (lockfile-free tanpa `cache: npm` + caching Gradle lewat `gradle/actions/setup-gradle@v4`) yang otomatis menyiapkan JDK 21 + Android SDK 36, menghasilkan aset Play Store (`512x512` & `1024x500`), lalu membundel `.apk` / `.aab` dengan nama berversi (`MyKeuGuech-v3.20.8-*.apk`):

1. **Buat APK uji internal untuk HP Android (`debug-apk`):**
   - Push ke `main` atau tag menjalankan build internal; atau pilih `debug-apk` di tab **Actions**. Unduh artifact **`mykeuguech-android-debug-apk`** dari run tersebut. Debug APK tidak dipublikasikan ke GitHub Releases.
   - Android hanya mengizinkan update in-place jika identitas paket dan penandatangan kompatibel. Cache debug dapat kedaluwarsa atau berganti; jangan anggap semua debug APK dari CI kompatibel. Jika muncul error signature, jangan uninstall atau clear storage.
   - Kunci debug dan kunci rilis tidak dipertukarkan. Build signed tidak membuktikan kompatibilitas dengan pengguna lama yang awalnya memasang APK debug.
2. **Untuk build Signed Release `.apk` (`release-apk`), `.aab` (`release-aab`), atau `all` di Cloud:**
   - Buat file `.jks` dengan `keytool` (lihat Bagian 5), konversi ke Base64 di PowerShell:
     ```powershell
     [Convert]::ToBase64String([IO.File]::ReadAllBytes("android/mykeuguech-upload.jks")) | Set-Clipboard
     ```
   - Tambahkan **4 GitHub Repository Secrets** (*Settings → Secrets and variables → Actions → Secrets*):
     - `ANDROID_KEYSTORE_BASE64` (hasil Base64 dari clipboard)
     - `ANDROID_KEYSTORE_PASSWORD`
     - `ANDROID_KEY_ALIAS` (mis. `mykeuguech-upload`)
     - `ANDROID_KEY_PASSWORD`
   - Jalankan workflow dengan `build_type: release-apk`, `release-aab`, atau `all` lalu unduh artifact **`mykeuguech-android-release-apk`** (`MyKeuGuech-v3.18.0-release.apk`) / **`mykeuguech-android-release-aab`** (`MyKeuGuech-v3.18.0-release.aab`).

> Pastikan GitHub Repository Secrets (`SUPABASE_URL` & `SUPABASE_ANON_KEY` di *Settings → Secrets and variables → Actions → Secrets*) sudah terisi jika `web/config.js` belum tersedia; workflow akan langsung memberi pesan jelas bila kedua secret tersebut kosong.

### 3A.1. Gerbang GitHub Releases publik dan transisi signing

1. **Rilis otomatis (sejak 27 Des 2026, keputusan pemilik):** setiap push ke `main` yang membawa versi `package.json` baru (tag `v<versi>` belum ada di origin) langsung membangun signed release APK dan menerbitkannya ke GitHub Releases. Push tanpa kenaikan versi hanya membangun debug APK. Environment **`android-public`** hanya mengizinkan branch `main`, tanpa reviewer wajib. Penyaring sebelum terbit adalah CI hijau di PR (wajib sebelum merge) plus pemeriksaan di poin 3; uji perangkat fisik tidak lagi menjadi syarat terbit, jadi lakukan setelah rilis memakai checklist di bawah.
2. Jalur manual tetap ada untuk menerbitkan ulang dari `main`: workflow `build_type: release-apk`, `publish_release: true`, dan `device_qa_confirmed: true`. AAB tidak diunggah otomatis ke GitHub Releases atau Play Store.
3. Job publikasi hanya menerima release APK non-debug. APK kandidat dan APK publik terakhir diverifikasi ulang per rentang SDK (Android 8.x dan Android 9+); package ID harus sama, signer harus sama kecuali rotasi terpin di poin 4, serta versionName/tag dan versionCode harus sesuai dan bergerak maju. Artefak lama tidak ditimpa/dihapus. Jika aset pembanding tidak dapat dibuktikan, signer berbeda, atau tag sudah menunjuk commit lain, hentikan.
4. **Transisi debug → release lewat rotasi kunci (APK Signature Scheme v3):** aset publik lama (s.d. v3.24.x) adalah debug APK yang ditandatangani keystore debug persisten CI. Release APK kini ditandatangani dua kunci dalam satu file: skema v2 tetap kunci lama (Android 8.0–8.1, API 26–27), skema v3 memakai kunci release baru beserta *lineage* yang ditandatangani kunci lama (Android 9+, API 28+, `--rotation-min-sdk-version 28`). Pengguna lama memasang release APK di atas versi debug **tanpa uninstall**. Syaratnya:
   - Keystore debug persisten CI (cache `android-debug-keystore-v1` atau secret `ANDROID_DEBUG_KEYSTORE_BASE64`) tetap hidup dan lolos pin `scripts/check-debug-cert.mjs`. Kunci ini masih dipakai di setiap rilis untuk skema v2; job keepalive 5 hari menjaga cache-nya. Bila hilang, build release gagal tertutup.
   - Fingerprint SHA-256 kunci release dipin di `EXPECTED_RELEASE_CERT_SHA256` (`scripts/check-android-release.mjs`) lewat PR. Ambil nilainya dari ringkasan build `release-apk` pertama (fingerprint publik, bukan rahasia). Selama pin kosong, job publikasi menolak APK hasil rotasi.
   - Login Google tidak bergantung pada kunci APK: aplikasi memakai `signInWithOAuth` Supabase di Chrome Custom Tab (OAuth client Web di Supabase) lalu kembali lewat `com.mykeuguech.app://auth-callback`, jadi pergantian kunci tidak butuh SHA-1 atau OAuth client Android di Google Cloud. Yang wajib hanya Redirect URL itu terdaftar di Supabase Auth. Bila kelak memakai Google Sign-In native (`signInWithIdToken`, plugin Google Auth), SHA-1 kunci release harus didaftarkan saat itu.
   - Gerbang publikasi hanya mengizinkan rotasi **sekali**, dari kunci debug terpin ke kunci release terpin; kunci v2 tidak boleh berubah, dan kunci lain ditolak. Jangan menaikkan versi minimum atau menyuruh pengguna uninstall.
5. App Android baru memeriksa aset terbaru yang benar-benar publik melalui GitHub Releases; debug-only, prerelease, atau Pages yang lebih baru tidak memicu update Android. Build yang sudah terpasang sebelum perbaikan masih memakai manifest Pages; biarkan minimum lama tetap, abaikan tawaran versi Android yang belum terbit, dan jangan instal versi lebih lama.


### 3B. Opsi Lokal Windows: Build 1-Perintah `.apk` / `.aab`

Setelah prasyarat Bagian 1 (Node.js 22+, JDK 21, Android SDK 36) terpasang, jalankan dari root repository:

```powershell
# 1. Install dependensi Capacitor 8 (cukup sekali atau saat package.json berubah)
npm install

# 2. Build Debug APK 1 perintah (otomatis build:prod + cap add/sync + patch API 36 + gradlew assembleDebug)
npm run cap:apk
```

File APK langsung disalin ke `release\MyKeuGuech-v3.18.0-debug.apk` (folder `release/` otomatis diabaikan Git).

Jika ingin build bertahap secara manual atau membuka proyek di Android Studio:

```powershell
npm run build:prod
npm run playstore:assets
npm run cap:init:android
npm run cap:assets
npm run cap:sync
```

Untuk build signed produksi 1-perintah di Windows setelah menyiapkan `android/keystore.properties` (Bagian 5):

```powershell
npm run cap:apk:release   # hasil: release\MyKeuGuech-v3.18.0-release.apk
npm run cap:aab           # hasil: release\MyKeuGuech-v3.18.0-release.aab
```

---

## 4. Uji Coba di HP Android Fisik (Wajib Sebelum Rilis)

Aktifkan **Developer Options → USB Debugging** di HP Android, sambungkan kabel USB, lalu:

```powershell
npm run cap:open
```

Di Android Studio, pilih perangkat HP Anda lalu tekan **Run (▶)**. Untuk melihat console WebView secara langsung dari PC, buka `chrome://inspect` di Google Chrome.

### Checklist Uji Perangkat Fisik
- [ ] **Splash Screen & Status Bar:** Tidak ada teks terpotong notch/punch-hole, warna bar sesuai mode Terang/Gelap (`SystemBars`).
- [ ] **Navigasi Tombol Back:** Menekan *Back* di modal/drawer akan menutup overlay dulu; di menu lain kembali ke Dashboard; tekan *Back* 2× di Dashboard untuk keluar.
- [ ] **Upgrade tanpa uninstall:** Pasang APK publik sebelumnya di HP tes. Buat transaksi dummy, catat jumlah histori, lalu antrikan satu transaksi offline. Pasang kandidat di atasnya dan pastikan data lokal tetap ada; saat online, antrean terkirim tepat satu kali. Status setelah upgrade diperiksa, bukan disimpulkan dari signature.
- [ ] **Google OAuth:** Klik **Lanjutkan dengan Google** → login di Chrome Custom Tab → otomatis kembali ke app dan masuk Dashboard. Ulangi ketika OS membuat ulang WebView saat browser terbuka, saat Google dibatalkan lalu dicoba ulang, dan setelah logout/login. Pastikan callback tidak diproses dua kali dan akun yang aktif benar.
- [ ] **Regresi login:** Email/password pada Android dan Google login di web tetap bekerja. Uji hanya dengan akun sintetis; jangan rekam password/token di laporan.
- [ ] **Halaman update:** Tidak ada prompt APK saat hanya Pages yang baru, saat APK terakhir tertinggal, atau saat metadata rilis belum tersedia. Bila sudah ada paket signed yang lebih baru, tautan membuka tag yang tepat dan update tidak dipaksa.
- [ ] **Batas verifikasi:** Hasil build, metadata release dan pengujian Node/mock tidak menutup QA fisik. Catat hasil di bukti rilis sebelum menandai `device_qa_confirmed`.
- [ ] **Mode Offline:** Matikan Wi-Fi & Data Seluler → tutup paksa lalu buka ulang aplikasi → tampilan UI, ikon Phosphor, font Inter, dan cache data terakhir tetap tampil penuh.
- [ ] **Ekspor Native Share Sheet:** Coba ekspor CSV / Excel / PDF / Backup JSON → dialog Share bawaan Android muncul dan file dapat dibagikan/disimpan.
- [ ] **Hapus Akun & Legal:** Tautan *Kebijakan Privasi* / *Syarat & Ketentuan* terbuka di Custom Tab, serta **Hapus Akun & Data Permanen** berfungsi di akun tester.
- [ ] **PIN Auto-Lock:** Keluar ke Home > 2 menit lalu kembali ke app → layar PIN terkunci dan tombol *Back* tidak membypass PIN.

---

## 5. Upload Keystore & Build Signed `.aab`

Jangan pernah meng-commit file `.jks`, `.keystore`, atau `android/keystore.properties` ke Git (sudah masuk `.gitignore`).

1. Buat **Upload Keystore** otomatis lewat helper (atau jalankan `keytool` manual; simpan file & password di tempat aman, misal Password Manager):
   ```powershell
   npm run cap:keystore
   ```
   Perintah di atas membuat `android/mykeuguech-upload.jks`, menyusun `android/keystore.properties`, dan mencetak panduan pengisian 4 GitHub Repository Secrets (`ANDROID_KEYSTORE_*`). Alternatif manual:
   ```powershell
   keytool -genkey -v -keystore android/mykeuguech-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias mykeuguech-upload
   ```
2. Salin `android/keystore.properties.example` menjadi `android/keystore.properties` dan isi sesuai keystore Anda.
3. Jalankan sinkronisasi & build Android App Bundle (`.aab`):
   ```powershell
   npm run cap:sync
   cd android
   .\gradlew bundleRelease
   ```
   Hasil `.aab` siap unggah tersedia di:
   `android\app\build\outputs\bundle\release\app-release.aab`

---

## 6. Checklist Pengajuan Google Play Console (Fase 4)

> Gunakan teks & jawaban siap salin lengkap di **[docs/PLAYSTORE_LISTING_KIT.md](./PLAYSTORE_LISTING_KIT.md)**.

1. **Google Play Console Account** (biaya registrasi satu kali USD 25 + verifikasi identitas KTP/DUNS).
2. **Store Listing:** Nama `MyKeuGuech: Keuangan & Budget`, unggah `playstore-assets/icon-512.png` (`512x512`) & `playstore-assets/feature-graphic-1024x500.png` (`1024x500`), plus minimal 4 screenshot HP Indonesia/English.
3. **App Content & Kepatuhan:**
   - **Privacy Policy URL:** `https://liandimiko.github.io/mykeuangan/privacy.html`
   - **Account Deletion URL:** `https://liandimiko.github.io/mykeuangan/delete-account.html`
   - **Financial Features Declaration:** Pilih *My app does not offer regulated financial services* (*personal expense tracker & manual portfolio book-keeping only*).
   - **Data Safety:** Deklarasikan Email, Nama Tampilan, dan catatan keuangan pengguna terenkripsi in-transit (HTTPS), tidak dijual ke pihak ketiga, dan bisa dihapus mandiri.
   - **App Access:** Sediakan 1 akun email+password demo khusus tim reviewer Google Play.
4. **Closed Testing (Akun Developer Pribadi Baru):** Undang minimal **12 tester** opt-in selama **14 hari berturut-turut** sebelum mengajukan akses rilis *Production*.
