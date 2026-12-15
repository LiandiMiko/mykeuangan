# Rotasi Kunci Bocor (K1) — Runbook Ramah Awam

## Kenapa ini harus dilakukan

Pada 13 Oktober 2026, kunci master server lama (`service_role`,
format JWT panjang berawalan `eyJ`) pernah ikut ter-commit ke
repo publik ini (commit `1dcb5ef`). Kunci itu belum pernah
dimatikan, jadi siapa pun yang menemukannya di riwayat repo
secara teori bisa membaca/mengubah semua data. Belum ada bukti
penyalahgunaan yang terkonfirmasi, tapi kunci yang sudah
publik harus dianggap bocor dan dimatikan — bukan disembunyikan.

Cara mematikannya yang aman menurut Supabase: buat kunci format
baru, pindahkan semua pemakai ke kunci baru, **baru** nonaktifkan
kunci legacy. Selama masa pindah, kedua kunci hidup berdampingan
jadi aplikasi tidak mati di tengah jalan.

Dua kunci baru, jangan tertukar:

| Kunci | Bentuk | Sifat | Dipakai di |
|---|---|---|---|
| Publishable | `sb_publishable_...` | **Publik**, aman terlihat | Web, APK, `web/config.js` |
| Secret | `sb_secret_...` | **Master, rahasia mutlak** | Server/Edge Function saja |

Aturan yang tidak bisa ditawar:

- Nilai `sb_secret_...` dan password apa pun **tidak pernah**
  lewat chat, tidak pernah masuk repo, tidak pernah ditempel ke
  Paijo. Hanya Liandi yang menyentuhnya, langsung di dashboard.
- Publishable key boleh dibagikan ke Paijo (memang publik).
- Jangan nonaktifkan legacy sebelum semua langkah verifikasi
  di bawah hijau. Menonaktifkan itu bisa dibatalkan (re-activate)
  kalau ternyata ada pemakai yang terlewat, tapi tetap jangan
  buru-buru.

Penanda di tiap langkah: **[Liandi]** = klik yang hanya bisa
dilakukan Liandi di dashboard. **[Paijo]** = dikerjakan Paijo
di repo/CI. **[Berdua]** = Liandi klik, Paijo verifikasi hasil.

---

## Urutan aman

### 0. Persiapan di repo — sudah dikerjakan Paijo di PR ini

- **[Paijo]** Kode web menerima `SUPABASE_PUBLISHABLE_KEY`
  (diutamakan) atau `SUPABASE_ANON_KEY` legacy (cadangan).
  supabase-js web ter-bundle 2.119.2 mengirim kunci `sb_`
  hanya lewat header `apikey`, sesuai dokumentasi Supabase.
- **[Paijo]** Semua Edge Function membaca kunci baru dari env
  runtime `SUPABASE_SECRET_KEYS` / `SUPABASE_PUBLISHABLE_KEYS`
  (JSON per nama kunci, ambil `default`), jatuh ke env legacy
  selama kunci baru belum ada. supabase-js Edge dinaikkan dari
  2.45.4 (lama, belum paham kunci `sb_`) ke 2.119.2.
- **[Paijo]** Migrasi S1 (rate limit refresh harga), S2 (kuota
  Gemini persisten), S5 (role probe baca-saja) siap di PR.
  **Belum terpasang ke produksi.**
- **[Paijo]** Secret scanning CI (gitleaks) menjaga commit baru.
- **[Paijo]** `minSupportedVersion` disiapkan ke 3.23.0 (lihat
  langkah 6 soal APK lama).

> **Gerbang merge PR ini:** jangan merge sebelum migrasi
> S1/S2/S5 terpasang ke produksi + tercatat di buku besar
> `supabase_migrations.schema_migrations` + terverifikasi.
> Entri manifest di PR ini didaftarkan lebih dulu supaya
> gerbang drift CI bisa hijau; status `applied` di manifest
> baru menjadi benar sesudah pemasangan itu. Merge sebelum
> migrasi terpasang = Edge Function baru menolak refresh
> harga (503) dan kuota Gemini (fail-closed).

### 1. Buat kunci format baru — [Liandi]

1. Buka dashboard Supabase → proyek MyKeuGuech →
   **Settings → API Keys**.
2. Buka tab **Publishable and secret API keys**.
3. Kalau ada tombol **Create new API keys**, klik. Ini aman:
   kunci baru lahir di samping kunci legacy, yang lama tetap
   jalan. Kunci baru bernama `default`.
4. Jangan salin nilai secret ke mana pun dulu selain langkah 2.

### 2. Pasang secret di Edge + GitHub — [Liandi] klik, [Paijo] verifikasi nama

Edge Function tidak perlu ditempeli secret key manual:
runtime Supabase menyuntikkan `SUPABASE_SECRET_KEYS` dan
`SUPABASE_PUBLISHABLE_KEYS` otomatis sesudah kunci dibuat.

1. **[Liandi]** Buka **Edge Functions → Secrets** di dashboard.
   Pastikan nama `SUPABASE_SECRET_KEYS` dan
   `SUPABASE_PUBLISHABLE_KEYS` muncul di daftar. Cukup laporkan
   "ada/tidak ada" ke Paijo — jangan salin nilainya.
2. **[Liandi]** Di GitHub repo → **Settings → Secrets and
   variables → Actions → Secrets**, buat secret baru:
   - `SUPABASE_PUBLISHABLE_KEY` = nilai publishable key
     (publik, tapi tetap disimpan sebagai secret supaya rapi).
   - `DRIFT_PROBE_DATABASE_URL` = menyusul di langkah 7
     (butuh password role probe dulu).
   - `SUPABASE_ANON_KEY` yang lama **biarkan dulu** sampai
     legacy dimatikan (langkah 8), sesudah itu hapus.
   - `SUPABASE_SERVICE_ROLE_KEY` **tidak perlu dibuat** —
     probe drift tidak lagi memakainya (S5). Kalau ternyata
     sudah ada, hapus.
3. **[Paijo]** Verifikasi nama secret yang terdaftar lewat API
   GitHub (nama saja, nilai tidak terlihat).

### 3. Pasang migrasi S1/S2/S5 + merge + deploy fungsi — [Berdua]

Urutan di dalam langkah ini penting:

1. **[Paijo, sesudah izin Liandi]** Pasang tiga migrasi PR ini
   ke produksi (idempotent), catat buku besar, probe objeknya
   (tabel/RPC/ACL/role benar-benar ada). Ini yang membuat
   status manifest menjadi benar.
2. **[Liandi]** Merge PR (atau perintahkan Paijo merge).
   Web ter-deploy otomatis ke GitHub Pages; versi web baru
   tetap memakai anon key lama sampai langkah 4, jadi tidak
   ada yang berubah bagi pengguna di titik ini.
3. **[Paijo, sesudah izin Liandi]** Deploy ulang semua Edge
   Function dari kode baru (`telegram-bot`, `telegram-setup`,
   `account-cleanup`, `admin-password`, `admin-reauth`,
   `admin-user-ops`, `delete-account`, `webauthn`) dengan
   `verify_jwt` sesuai `supabase/config.toml`. Sesudah deploy,
   fungsi membaca secret key baru dari env runtime.
4. **[Berdua]** Verifikasi fungsi hidup: bot Telegram membalas,
   refresh harga jalan (dan panggilan kedua dalam 5 menit
   ditolak sopan 429), insight/OCR bot jalan, login admin +
   re-auth jalan. Kalau ada yang gagal, legacy masih hidup —
   perbaiki dulu, jangan lanjut ke langkah 8.

### 4. Web + APK pindah ke publishable key — [Berdua]

1. **[Liandi]** Berikan nilai **publishable** key ke Paijo
   (aman, memang publik) atau edit sendiri `web/config.js`:
   ganti `SUPABASE_ANON_KEY: 'eyJ...'` menjadi
   `SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_...'`.
2. **[Paijo]** Commit perubahan config itu (PR kecil), merge
   sesudah izin, web ter-deploy. Verifikasi: buka web, login,
   data tampil, tidak ada error di konsol.
3. **[Paijo]** Build APK 3.23.0 dari config baru dan terbitkan
   ke GitHub Releases seperti biasa. **[Liandi]** Pasang APK
   itu di HP (timpa versi lama, jangan uninstall) dan uji
   login + data tampil.

### 5. Inventaris pemakai kunci lama — [Paijo] + [Liandi] konfirmasi

Sebelum legacy dimatikan, pastikan tidak ada yang masih
memakai anon/service_role lama. Supabase tidak punya indikator
pemakaian otomatis, jadi ini cek manual:

- Web live: sudah publishable (langkah 4).
- APK terbaru: sudah publishable. APK lama di HP pengguna:
  lihat langkah 6.
- Edge Function: sudah secret key baru (langkah 3).
- pg_cron: memakai `x-cron-secret` dari Vault, bukan kunci
  Supabase — tidak terpengaruh.
- GitHub Actions: `SUPABASE_PUBLISHABLE_KEY` +
  `DRIFT_PROBE_DATABASE_URL`; tidak ada service_role.
- Skrip probe lokal lama di `scripts/probe-*.mjs` membaca anon
  key dari env/config: sesudah legacy mati, isi env-nya dengan
  publishable key bila mau dipakai lagi.
- Integrasi pihak ketiga/webhook database: **[Liandi]**
  konfirmasi tidak ada yang memakai service_role lama di luar
  daftar ini.

### 6. APK lama — apa yang terjadi, jujur

APK versi sebelum 3.23.0 membawa anon key legacy di dalamnya
dan tidak bisa diubah dari server. Urutan yang benar:

1. Terbitkan APK 3.23.0 (publishable) **dulu**, beri waktu
   pengguna update. APK lama menampilkan tawaran update lunak
   seperti biasa.
2. `minSupportedVersion` 3.23.0 di `version.json` membuat web
   lama wajib muat ulang, dan APK 3.23.0+ di masa depan wajib
   update bila minimum dinaikkan lagi — dengan pesan jelas
   "versi lama tidak lagi bisa terhubung ke server demi
   keamanan, data Anda aman di server".
3. Sesudah legacy dimatikan (langkah 8), APK lama yang belum
   update akan gagal terhubung. Itu memang tujuannya (kunci
   bocor harus mati), tapi pesannya di APK sangat lama bisa
   generik. Karena itu jangan matikan legacy di hari yang sama
   dengan rilis APK — beri jeda adopsi yang masuk akal, dan
   umumkan lewat What's New 3.23.0.

### 7. Password role probe drift (S5) — [Liandi]

Sesudah migrasi S5 terpasang (langkah 3), role
`drift_probe_ro` ada tapi belum bisa login (tanpa password).

1. **[Liandi]** Di dashboard Supabase → **SQL Editor**, jalankan
   (ganti dengan password acak panjang buatan sendiri, simpan
   di password manager):

   ```sql
   alter role drift_probe_ro with login password '<PASSWORD-BARU>';
   ```

2. **[Liandi]** Ambil connection string **Session pooler**
   dari tombol **Connect** di dashboard, ganti user menjadi
   `drift_probe_ro.<project-ref>` dan passwordnya dengan yang
   baru dibuat. Kalau password mengandung karakter khusus
   (`@`, `:`, `/`, `#`, dll), pakai bentuk URL-encoded-nya di
   connection string, atau pilih password alfanumerik panjang
   supaya tidak perlu encoding. Simpan utuh sebagai secret GitHub Actions
   `DRIFT_PROBE_DATABASE_URL` (langkah 2). Jangan tempel ke chat.
3. **[Paijo]** Jalankan workflow probe manual
   (`workflow_dispatch`) dan verifikasi hijau bersih, atau
   laporkan drift apa adanya.

### 8. Nonaktifkan kunci legacy — [Liandi], titik tidak bisa buru-buru

Hanya sesudah langkah 3–7 hijau:

1. **[Liandi]** Dashboard → **Settings → API Keys** → tab
   legacy (`anon` / `service_role`) → **Disable** / nonaktifkan
   kunci legacy. Ini yang membunuh JWT bocor dari commit
   `1dcb5ef` untuk selamanya.
2. **[Liandi]** Hapus secret GitHub `SUPABASE_ANON_KEY` lama.
3. Kalau ternyata ada pemakai terlewat yang mati, kunci legacy
   bisa diaktifkan lagi dari tempat yang sama sambil pemakai
   itu dipindahkan — jangan panik, tapi jangan biarkan hidup
   lebih lama dari yang perlu.

### 9. Verifikasi kunci lama benar-benar mati — [Berdua]

Tanpa memakai kunci bocor untuk membaca data apa pun:

1. **[Liandi]** Di tab legacy dashboard, status kunci lama
   terbaca **Disabled**.
2. **[Berdua]** Web + APK 3.23.0 tetap bisa login dan data
   tampil normal sesudah legacy mati. Bot Telegram tetap
   membalas; refresh harga + insight tetap jalan.
3. **[Liandi, opsional]** Cek penolakan di log: dashboard →
   **Logs** — request dengan kunci lama (kalau ada yang
   mencoba) tertolak 401. Paijo tidak memegang dan tidak
   menguji kunci bocor itu sendiri.
4. **[Paijo]** Probe drift manual hijau; secret scanning CI
   hijau; catat tanggal legacy dimatikan di tracker.

### 10. T1: Leaked password protection — [Liandi]

Supaya pengguna tidak bisa memakai kata sandi yang sudah bocor
di kebocoran data lain (dicek ke HaveIBeenPwned tanpa mengirim
kata sandi aslinya):

1. Dashboard → **Authentication → Sign In / Providers → Email**.
2. Nyalakan **Prevent use of leaked passwords**, lalu **Save**.
   (Statusnya juga terlihat di **Authentication → Attack
   Protection**.)
3. Catatan jujur: fitur ini butuh paket **Pro ke atas** di
   Supabase. Kalau sakelarnya terkunci karena paket gratis,
   jangan upgrade diam-diam — laporkan ke Paijo, keputusan
   biaya di tangan Liandi. Selama belum aktif, kata sandi
   lama pengguna tidak berubah; perlindungan ini hanya
   menolak kata sandi bocor saat daftar/ganti kata sandi.
4. Verifikasi: **Advisors → Security Advisor** → peringatan
   "Leaked Password Protection Disabled" hilang sesudah
   **Rerun linter**.

### 11. Push protection GitHub — [Liandi]

Secret scanning CI di repo ini memeriksa sesudah commit
terdorong. Push protection GitHub menolak rahasia **sebelum**
masuk riwayat:

1. GitHub repo → **Settings → Code security** (atau
   **Advanced Security**).
2. Di bagian **Secret scanning**, aktifkan **Push protection**
   (repo publik: gratis). Aktifkan juga **Secret scanning**
   alerts bila belum.
3. Sesudah aktif, push berisi pola rahasia yang dikenal GitHub
   akan ditolak dengan penjelasan. Itu perilaku yang diinginkan;
   jangan bypass kecuali benar-benar bukan rahasia.

---

## Sesudah rotasi selesai

- Riwayat git **tidak** ditulis ulang: commit lama tetap ada,
  tapi kuncinya sudah mati. Menulis ulang riwayat repo publik
  tidak menarik kembali salinan yang sudah terunduh orang.
- Pertimbangkan migrasi terpisah ke **JWT signing keys**
  asimetris Supabase (token sesi pengguna masih ditandatangani
  secret bersama lama). Itu pekerjaan sendiri, bukan bagian
  rotasi ini.
- Setiap secret key baru yang bocor di masa depan: buat kunci
  pengganti bernama lain, pindahkan pemakainya, hapus yang
  bocor. Publishable/secret bisa dirotasi per komponen tanpa
  mematikan semuanya.

## Rujukan resmi Supabase

- Migrasi ke publishable/secret keys:
  https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys
- Jenis kunci API:
  https://supabase.com/docs/guides/getting-started/api-keys
