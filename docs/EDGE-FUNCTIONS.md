# Edge Functions: daftar, verify_jwt, dan gerbang CI

Dokumen ini adalah daftar resmi Edge Function MyKeuGuech. Tabel di
bawah dibaca oleh `scripts/check-edge-functions.mjs`: nama fungsi dan
nilai `verify_jwt` harus sama persis dengan direktori
`supabase/functions/<nama>/` dan `supabase/config.toml`. Menambah,
menghapus, atau mengubah `verify_jwt` fungsi berarti mengubah ketiganya
di PR yang sama.

| Fungsi | verify_jwt | Autentikasi di handler | Dipanggil oleh |
| --- | --- | --- | --- |
| `account-cleanup` | `false` | `x-cron-secret` timing-safe (`safeEqual`) | pg_cron `mk-account-cleanup` |
| `admin-password` | `true` | JWT + admin aktif + bukti re-auth segar | Panel admin web/APK |
| `admin-reauth` | `true` | JWT + admin aktif + password/OAuth segar | Panel admin web/APK |
| `admin-user-ops` | `true` | JWT + admin aktif + bukti re-auth segar | Panel admin web/APK |
| `delete-account` | `true` | JWT + password/OAuth segar, batas 5 gagal/15 menit | Pengaturan akun, `delete-account.html` |
| `telegram-bot` | `false` | Webhook: header `X-Telegram-Bot-Api-Secret-Token` per bot; job: `x-cron-secret` atau JWT pengguna (hanya `refresh_prices`, `reminder_test`) | Telegram, pg_cron, web |
| `telegram-setup` | `true` | JWT pengguna aktif | Pengaturan bot Telegram |
| `webauthn` | `true` | JWT + challenge sekali pakai | Passkey web/APK |

`verify_jwt = false` hanya untuk pemanggil yang tidak membawa JWT
Supabase (Telegram, pg_cron). Fungsi seperti itu wajib memeriksa secret
sendiri secara timing-safe; probe gagal bila kode fungsinya tidak
memanggil `safeEqual(`.

## Gerbang CI

Workflow `.github/workflows/edge-functions.yml` (PR dan push `main`
yang menyentuh `supabase/functions/**`, `supabase/config.toml`, atau
dokumen ini) menjalankan:

1. `node scripts/check-edge-functions.mjs`: konsistensi repo, tanpa
   akses produksi. Juga jalan di job `verify` (`deploy.yml`).
   - setiap direktori fungsi punya `index.ts`;
   - daftar fungsi sama di direktori, `config.toml`, dan tabel ini;
   - impor relatif hanya ke file fungsi sendiri atau `../_shared/`,
     file tujuan ada, nama yang diimpor dari `_shared` benar-benar
     diekspor;
   - impor `npm:`/`jsr:` dipin versi persis, tanpa URL `https://`;
   - `deno.json` dan `deno.lock` ada.
2. `deno lint` dengan `supabase/functions/deno.json` (aturan
   `recommended` kecuali `no-explicit-any` dan `require-await`, dua
   aturan gaya yang dilanggar kode lama di banyak tempat). Pelanggaran
   lain wajib nol; dua pengecualian lokal memakai `deno-lint-ignore`
   beralasan.
3. `deno check --frozen` untuk semua entrypoint, lalu
   `node scripts/deno-check-ratchet.mjs`. `--frozen` membuat CI gagal
   bila dependensi tidak cocok dengan `deno.lock`. Saat gerbang dibuat
   ada 45 error tipe lama (klien Supabase tanpa tipe `Database`, body
   `unknown`, null-check) yang dibekukan di
   `supabase/functions/deno-check-baseline.json`. Error tipe baru atau
   error fatal (impor tidak ditemukan, lockfile tidak cocok) membuat CI
   merah. Saat error lama diperbaiki, perkecil baseline:

   ```bash
   cd supabase/functions
   deno check --frozen */index.ts > ../../deno-check.txt 2>&1
   cd ../..
   node scripts/deno-check-ratchet.mjs deno-check.txt --update
   ```

Versi Deno dipin di workflow (2.9.10). Menaikkan versi Deno bisa
mengubah teks pesan error; jalankan ulang `--update` di PR yang sama.

## Memperbarui `deno.lock`

Lockfile hanya berubah bila versi dependensi berubah (mis. menaikkan
`npm:@supabase/supabase-js@2.119.2` di semua fungsi):

```bash
cd supabase/functions
deno install --entrypoint */index.ts
```

Commit `deno.lock` bersama perubahan versi.

## Job kurs valas harian (`telegram-bot`, v3.40)

Job `fx_rates` (hanya jalur `x-cron-secret`, jadwal `mk-fx-rates`
07.00 WIB) mengisi tabel global `fx_rates_daily` (migrasi
`20261230130000_fx_rates_daily.sql`). Fungsi murninya ada di
`telegram-bot/fx-rates.ts` dan dites di
`tests/v331-kurs-otomatis.test.js`.

- Sumber: currency-api dengan URL bertanggal (hari ini WIB, lalu
  kemarin), mirror jsDelivr `@YYYY-MM-DD` lalu
  `YYYY-MM-DD.currency-api.pages.dev`. Versi terpin
  `CURRENCY_API_VERSION` (refresh harga aset) tidak dipakai karena
  isinya beku di 2026-11-27.
- Mata uang: USD, SGD, MYR, EUR, JPY, SAR, AUD, CNY, GBP. Tiap nilai
  wajib ada dan berada di rentang wajar `FX_RATE_BOUNDS`; tanggal
  payload wajib sama dengan tanggal URL dan tidak lebih tua dari 3
  hari. Satu saja gagal = run error, tidak ada baris yang ditulis.
- Respons HTTP gagal dari satu mirror dilewati; payload yang terbaca
  tapi tidak lolos validasi menghentikan run (tidak mencari mirror
  lain yang "cocok").
- Pembanding hari-ke-hari (review L1): sebelum upsert, kurs tersimpan
  terakhir per mata uang (tanggal sebelum tanggal baru, maks 30 hari)
  dibaca; selisih lebih dari 10% atau gagal membaca = run error tanpa
  tulis, alasannya (mata uang, persen, tanggal pembanding) tercatat di
  `cron_job_runs.error` dan dikabarkan watchdog. Mata uang yang belum
  punya baris lama lolos. Bila lompatan itu ternyata nyata (krisis
  kurs), admin memeriksa sumbernya lalu menyisipkan satu baris
  pembanding baru secara manual (SQL Editor, `service_role`) sebelum
  menjalankan job lagi.
- Sesudah upsert, job menghapus baris kurs dengan tanggal WIB lebih tua
  dari 90 hari. Run tercatat di `cron_job_runs` sebagai `fx_rates`
  dan diawasi watchdog (ambang 26 jam).
- Klien hanya membaca tabel ini untuk usulan di Pengaturan; kurs
  tersimpan pengguna tidak pernah ditulis job.

## Deploy

CI tidak men-deploy fungsi. Deploy tetap manual oleh pemilik (CLI
`supabase functions deploy <nama>` yang membaca `verify_jwt` dari
`config.toml`, atau MCP/dashboard dengan nilai yang sama seperti tabel
di atas). Sesudah deploy, cocokkan `verify_jwt` di dashboard dengan
tabel ini.
