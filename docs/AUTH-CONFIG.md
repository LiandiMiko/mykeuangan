# Konfigurasi Supabase Auth yang diharapkan (checklist)

Konfigurasi Auth hidup di dashboard Supabase, bukan di repo, jadi tidak
ikut migrasi, backup DB, maupun gerbang CI. Dokumen ini adalah daftar
nilai yang diharapkan kode MyKeuGuech (v3.28) beserta cara pemilik
memverifikasinya. Tidak ada nilai rahasia di sini: client secret Google,
password SMTP, dan sejenisnya hanya diketik pemilik di dashboard.

Project produksi: `usauytablxbiktnepwsi` (Sydney, `ap-southeast-2`).
Tandai kolom "Cek" saat memverifikasi; ulangi setiap ada perubahan
dashboard, rotasi kunci, atau pindah region
(`docs/RENCANA-PINDAH-REGION-SINGAPURA.md`).

Kolom "Dasar" menjelaskan dari mana nilai itu datang:
**kode** = dipaksa/diasumsikan kode repo (salah = fitur rusak),
**README** = sudah tercatat di README bagian Konfigurasi Supabase Auth,
**saran** = rekomendasi keamanan, putuskan pemilik.

## 1. URL Configuration

Dashboard → Authentication → URL Configuration.

| Cek | Setting | Nilai yang diharapkan | Dasar |
| --- | --- | --- | --- |
| [ ] | Site URL | `https://liandimiko.github.io/mykeuangan/` (dengan subpath dan garis miring akhir) | README, kode (`authRedirectUrl`, cacat QA-3) |
| [ ] | Redirect URLs | `https://liandimiko.github.io/mykeuangan/` | kode `web/supabase-auth.js` (`origin + pathname`) |
| [ ] | Redirect URLs | `https://liandimiko.github.io/mykeuangan/index.html` | kode (pathname saat dibuka lewat `index.html`) |
| [ ] | Redirect URLs | `https://liandimiko.github.io/mykeuangan/delete-account.html` | kode `web/delete-account.html` (OAuth ulang sebelum hapus akun) |
| [ ] | Redirect URLs | `com.mykeuguech.app://auth-callback` | kode `web/native-bridge.js` + intent filter `scripts/patch-android-project.mjs` |
| [ ] | Redirect URLs | tidak ada wildcard `**` atau domain lain yang tidak dipakai | saran (redirect terbuka = kebocoran token OAuth) |

Cara verifikasi cepat: login Google di web, login Google di APK, lupa
password di web, dan buka `delete-account.html` lalu login Google.
Keempatnya harus kembali ke halaman asal, bukan ke 404 GitHub.

## 2. Provider

Dashboard → Authentication → Sign In / Providers.

| Cek | Setting | Nilai yang diharapkan | Dasar |
| --- | --- | --- | --- |
| [ ] | Email provider | aktif | kode (`signUp`, `signInWithPassword`, `resetPasswordForEmail`) |
| [ ] | Allow new users to sign up | ON | README (registrasi mandiri multi-user) |
| [ ] | Confirm email | ON | saran (akun tanpa bukti kepemilikan email bisa dipakai menyerobot alamat orang) |
| [ ] | Secure email change | ON (konfirmasi di email lama dan baru) | saran |
| [ ] | Google provider | aktif, Client ID Web dari Google Cloud Console | README, kode (`signInWithOAuth({ provider: 'google' })`) |
| [ ] | Google: Authorized redirect URI di Google Cloud | `https://usauytablxbiktnepwsi.supabase.co/auth/v1/callback` | kode (alur OAuth Supabase) |
| [ ] | Google: Skip nonce check | OFF | saran |
| [ ] | Provider lain (Apple, GitHub, dsb.) | nonaktif | kode tidak memakainya |
| [ ] | Anonymous sign-ins | OFF | kode: Mode Demo lokal tidak memakai sesi Supabase |
| [ ] | Phone provider | OFF | kode tidak memakainya |

## 3. Password

Dashboard → Authentication → Sign In / Providers → Email (bagian
password) atau Authentication → Policies, tergantung versi dashboard.

| Cek | Setting | Nilai yang diharapkan | Dasar |
| --- | --- | --- | --- |
| [ ] | Minimum password length | 8 | kode `web/password-policy.js` (`pw.length < 8` ditolak; maks 128) |
| [ ] | Password requirements | minimal huruf + angka (atau lebih ketat) | saran; kebijakan klien juga menolak password umum dan yang memuat bagian email |
| [ ] | Leaked password protection (HaveIBeenPwned) | ON bila paket mendukung | saran |

Kebijakan klien bisa dilewati pemanggil API langsung; nilai server di
atas adalah batas yang sebenarnya.

## 4. Email, OTP, dan SMTP

| Cek | Setting | Nilai yang diharapkan | Dasar |
| --- | --- | --- | --- |
| [ ] | Custom SMTP | aktif (Brevo/Resend/sejenis), pengirim domain sendiri | README (built-in SMTP dibatasi 2 email/jam) |
| [ ] | Email OTP expiration | 3600 detik atau kurang | saran (link konfirmasi/reset tidak hidup berhari-hari) |
| [ ] | Email OTP length | 6 atau lebih | saran |
| [ ] | Template "Reset Password" dan "Confirm signup" | memakai `{{ .ConfirmationURL }}` / `{{ .RedirectTo }}` bawaan, tanpa URL keras ke domain lain | kode (redirect diatur klien) |

OTP pairing Telegram bukan OTP Supabase Auth: itu 8 digit, HMAC
server-side, kedaluwarsa 10 menit, dibatasi per chat (migrasi
`telegram_pairings` + `consume_telegram_pairing_attempt`).

## 5. Rate limit

Dashboard → Authentication → Rate Limits. Nilai di bawah adalah batas
atas yang wajar untuk aplikasi keuangan pribadi; angka lebih ketat
boleh.

| Cek | Setting | Nilai yang diharapkan | Dasar |
| --- | --- | --- | --- |
| [ ] | Email sent per hour | sesuai kuota SMTP, mis. 30 | saran |
| [ ] | Sign up and sign in (per 5 menit per IP) | 30 atau kurang | saran |
| [ ] | Token verifications (OTP/magic link, per 5 menit per IP) | 30 atau kurang | saran |
| [ ] | Token refreshes (per 5 menit per IP) | bawaan (150) | kode: aplikasi me-refresh sesi saat kembali dari background |
| [ ] | Anonymous sign-ins | 0 / nonaktif | kode tidak memakainya |

Lapisan aplikasi menambah batas sendiri di atas rate limit GoTrue:
verifikasi password `delete-account` dan `admin-reauth` dikunci sesudah
5 gagal dalam 15 menit per pengguna (migrasi `20261208040000`,
`20261227090100`).

## 6. Sesi dan JWT

Dashboard → Authentication → Sessions / Settings → JWT.

| Cek | Setting | Nilai yang diharapkan | Dasar |
| --- | --- | --- | --- |
| [ ] | JWT expiry (access token) | 3600 detik | kode: bukti segar admin/hapus akun diterbitkan terpisah (TTL 5 menit), jadi access token tidak perlu lebih pendek |
| [ ] | Detect and revoke compromised refresh tokens | ON | saran |
| [ ] | Refresh token reuse interval | 10 detik | saran (bawaan) |
| [ ] | Kunci JWT / signing key | asimetris (ES256/RS256) bila sudah dimigrasi, legacy HS256 dimatikan sesudah semua klien pakai kunci baru | `docs/ROTASI-KUNCI.md` |
| [ ] | Multi-factor (TOTP) | opsional; aplikasi belum memakai MFA Supabase (passkey adalah `webauthn` Edge Function sendiri) | kode |

## 7. Lain-lain

| Cek | Setting | Nilai yang diharapkan | Dasar |
| --- | --- | --- | --- |
| [ ] | Auth hooks | tidak ada, kecuali yang sengaja dipasang dan didokumentasikan | kode tidak bergantung pada hook |
| [ ] | CAPTCHA (Attack Protection) | opsional; bila diaktifkan, klien perlu diubah dulu (`captchaToken`) | kode belum mengirim captcha |
| [ ] | Trigger `on_auth_user_created` | ada (membuat baris `public.profiles`) | migrasi `20261114000000_multiuser_onboarding.sql` |
| [ ] | Trigger penanda ganti password (`profiles.password_changed_at`) | ada | migrasi `20261223120000_password_changed_at.sql` |

Trigger di baris terakhir hidup di database (ikut migrasi dan backup);
dicantumkan di sini karena dua-duanya bergantung pada tabel `auth.users`.
