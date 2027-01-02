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
- Sumber kedua independen (G8): kurs referensi ECB lewat Frankfurter
  (`api.frankfurter.dev/v1/<tanggal>?base=EUR`), dihitung ulang ke Rupiah
  per unit. Sebelum upsert, tiap mata uang yang ada di kedua sumber
  dibandingkan; beda lebih dari 2% = run error tanpa tulis, alasannya
  (mata uang, persen, tanggal ECB) tercatat di `cron_job_runs.error`.
  ECB tidak menerbitkan SAR dan tidak terbit di akhir pekan/libur: SAR
  dilewati, dan tanggal ECB boleh tertinggal sampai 5 hari. Sumber kedua
  tidak tersedia (HTTP gagal, payload aneh, data terlalu lama) = run
  tetap jalan dengan `fx_check: "unavailable"` dan `warning` di hasil
  job; bila tersedia, hasil job memuat `fx_check: "ok"`,
  `fx_compared`, dan `fx_skipped`.
- Sesudah upsert, job menghapus baris kurs dengan tanggal WIB lebih tua
  dari 90 hari. Run tercatat di `cron_job_runs` sebagai `fx_rates`
  dan diawasi watchdog (ambang 26 jam).
- Klien hanya membaca tabel ini untuk usulan di Pengaturan; kurs
  tersimpan pengguna tidak pernah ditulis job.

## Catatan error Edge (`edge_errors`, G8, migrasi terpasang)

Migrasi `supabase/migrations/20270101090300_g8_edge_errors.sql` terpasang 1 Januari 2027. Tabel `public.edge_errors` sudah tersedia untuk helper
`supabase/functions/_shared/edge-error-log.ts`:

- `logEdgeError(client, fungsi, kode, err)` menulis satu baris (nama
  fungsi, kode pendek, pesan tersaring maks 300 karakter, waktu).
  Best-effort: tidak pernah melempar, timeout 2 detik, gagal = `false`.
  Token bot, URL bertoken, JWT, kunci `sb_*`, Bearer, email, UUID,
  query string URL, dan deret angka panjang (chat id) disaring di helper
  dan sekali lagi oleh trigger `edge_errors_guard` di database. Jangan
  kirim body request, user id, atau email.
- Tabel RLS tanpa policy, tanpa hak anon/authenticated; trigger
  membuang baris bila satu fungsi sudah mencatat 500 baris dalam satu jam.
- Alarm: `edge_errors_claim_alerts(now(), 20)` mengklaim fungsi dengan
  lebih dari 20 error dalam 60 menit terakhir, sekali per fungsi per jam
  WIB (`edge_error_alerts`, pola `cron_watchdog_claim_alerts`).
  `formatEdgeErrorAlert` di helper menyusun pesan admin.
- Retensi: `purge_cron_logs` (job `mk-cron-log-retention` yang sudah
  ada) menghapus `edge_errors` dan `edge_error_alerts` lebih dari 30
  hari, serta tabel percobaan (`admin_reauth_attempts`,
  `telegram_pairing_attempts`, `telegram_otp_creation_attempts`) lebih
  dari 90 hari dan `admin_notifications` yang sudah dibaca lebih dari
  180 hari.

Gelombang 8b mengimpor `_shared/edge-error-log.ts` dari delapan entrypoint.
`monitorEdge` melaporkan respons 5xx dan exception yang lolos dari handler.
Bot juga melaporkan kegagalan webhook yang dibalas 200. Hanya kode tetap dan
status HTTP ditulis. Respons 4xx, isi permintaan dan detail exception tidak
dikirim ke tabel ini. Di Edge Runtime penulisan memakai `waitUntil`.

Job `cron_watchdog` memeriksa dua RPC secara terpisah. Alarm dikirim satu
kali per chat pribadi admin aktif per kelompok klaim. Jika semua pengiriman
ditolak atau penerima tidak ada, klaim dilepas agar dapat dicoba lagi.
Jika Telegram timeout, klaim dipertahankan karena pesan mungkin sudah diterima.
Pemasangan dan bukti produksi mengikuti `SERAH-TERIMA.md` langkah F.

## Deploy

PR dan push tidak pernah men-deploy fungsi. Deploy hanya lewat
workflow manual `.github/workflows/edge-deploy.yml` (G8) atau, selama
workflow itu belum diaktifkan, manual oleh pemilik (CLI
`supabase functions deploy <nama>` yang membaca `verify_jwt` dari
`config.toml`, atau MCP/dashboard dengan nilai yang sama seperti tabel
di atas). Sesudah deploy, cocokkan `verify_jwt` di dashboard dengan
tabel ini.

### Deploy lewat workflow (G8)

**Actions → Deploy Edge Function (manual) → Run workflow**, pilih branch
`main` dan satu fungsi (atau `all`). Urutan job:

1. Gerbang: run dari selain `main` ditolak; secret
   `SUPABASE_ACCESS_TOKEN` atau `SUPABASE_PROJECT_REF` kosong ditolak
   (gagal tertutup, merah, tidak ada deploy); ref project wajib 20 huruf
   kecil/angka.
2. Checkout commit yang dipilih, `node scripts/check-edge-functions.mjs`,
   Deno 2.9.10 terpin, `deno check --frozen` semua entrypoint.
3. `npx supabase@3.8.0 functions deploy <fungsi> --remote=<ref> --use-api --yes`.
   `--no-verify-jwt` hanya untuk `telegram-bot` dan `account-cleanup`;
   langkah ini membaca `verify_jwt` tiap fungsi di `config.toml` dan
   berhenti bila nilainya tidak sama dengan tabel di atas. CLI 3.x memakai
   `--remote=<ref>` sebagai pengganti `--project-ref`.
4. Ringkasan job: fungsi, commit, versi CLI, dan keluaran
   `supabase functions list` (versi per fungsi) untuk dicocokkan.

Workflow memakai `permissions: contents: read` dan Environment
`production`. Secret tidak pernah dicetak; CLI membaca token dari env.

#### Langkah pemilik (sekali)

1. Buat Personal Access Token khusus deploy di
   [supabase.com/dashboard/account/tokens](https://supabase.com/dashboard/account/tokens)
   (nama mis. `github-edge-deploy`, masa berlaku sependek yang nyaman).
   Token ini memberi akses Management API ke semua project akun itu:
   perlakukan seperti kata sandi, rotasi bila bocor.
2. GitHub → **Settings → Environments → New environment** →
   `production`.
   - **Required reviewers**: tambahkan diri sendiri (setiap run menunggu
     persetujuan).
   - **Deployment branches and tags**: *Selected branches* → `main`.
   - **Environment secrets**: `SUPABASE_ACCESS_TOKEN` (token langkah 1)
     dan `SUPABASE_PROJECT_REF` (ref project, bagian subdomain
     `<ref>.supabase.co`).
   Jangan isi kedua secret ini sebagai secret repo biasa: secret repo
   terbaca workflow mana pun tanpa reviewer.
3. Uji dengan satu fungsi yang aman diulang (mis. `webauthn`), setujui
   run, lalu cocokkan ringkasan versi dan `verify_jwt` di dashboard.
4. Sesudah itu deploy berikutnya cukup lewat workflow; catat run-nya di
   log produksi seperti deploy manual.

Selama Environment belum dibuat, GitHub membuatnya otomatis saat run
pertama TANPA reviewer, tetapi secret-nya kosong sehingga job berhenti di
gerbang. Buat Environment dan reviewer sebelum mengisi secret.
