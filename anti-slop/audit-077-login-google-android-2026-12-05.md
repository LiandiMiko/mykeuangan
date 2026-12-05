# Audit 077 — Login Google Android (v3.20.52)

## Temuan
APK v3.20.51 meminta state milik aplikasi melalui parameter provider lalu mengharapkan nilai yang sama pada deep link. Klien Supabase juga belum memilih PKCE meskipun aplikasi hanya menerima kode otorisasi.

## Perubahan
Android memakai PKCE dengan verifikasi kode oleh SDK. URL kembali tetap memakai alamat yang terdaftar. Verifier dan waktu mulai login bertahan ketika WebView dibuat ulang. Respons ke rute lain, token mentah, percobaan kedaluwarsa dan callback tanpa percobaan aktif ditolak. Opsi autentikasi web tetap mengikuti konfigurasi sebelumnya.

## Bukti
Tes SDK vendor membandingkan challenge S256 yang dikirim saat login dengan hash verifier yang digunakan instance baru untuk menukar kode. Endpoint pengujian memakai respons sintetis. Tes bridge mencakup callback satu kali dan pemulihan sesudah restart. Suite UTC lulus 980 tes. Login Google pada HP pelapor belum diverifikasi.
