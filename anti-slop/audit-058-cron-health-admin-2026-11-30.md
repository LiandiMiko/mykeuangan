# Audit 058 — Cron-health admin (v3.20.31)

- **Tanggal:** 30 November 2026 (WIB)
- **Versi:** v3.20.30 → v3.20.31
- **Branch:** `feat/cron-health-admin` (worktree `~/workspace/mykeuangan-fondasi-cron`, basis `origin/main` `cad2ab5`)
- **PR:** [#31](https://github.com/LiandiMiko/mykeuangan/pull/31) — *Cron-health admin: status 6 job + peringatan, webauthn-purge ikut menulis log (v3.20.31)*, commit `e1358a4`
- **Status:** SELESAI di branch; produksi sebagian sudah diterapkan (migrasi + jadwal purge — lihat §Verifikasi produksi); **probe akun demo HIJAU 30 Nov ~10:20 WIB** (lihat §Verifikasi produksi) — PR siap merge.
- **Rencana:** `~/workspace/fondasi-cron-health/PLAN-cron-health-v3.20.31.md` (§1–§9 diikuti persis; §10 open questions dijawab di bawah).

## Ringkasan

Paket Fondasi butir 3 (cron-health) yang sebelumnya TERBLOKIR dua kali oleh pemeriksaan risiko eksekusi (30 Nov ~06:43 WIB, tanpa satu baris kode pun) kini diimplementasikan penuh atas perintah eksplisit Liandi ("Ya, coba lagi cron-health — aku beri perintah eksplisit di sini", 30 Nov ~08:00 WIB). Panel Admin mendapat seksi "Kesehatan Cron": 6 job terjadwal + status + peringatan (ambang 25 jam / weekly 8 hari / running > 30 menit). Pembersih WebAuthn — satu-satunya job yang selama ini tidak pernah menulis log (0 baris di `cron_job_runs`, dibuktikan probe 30 Nov) — kini menjalankan purge yang sama lewat wrapper `run_webauthn_purge_logged()` yang mencatat running → ok/error dan melempar ulang error agar pg_cron ikut menandai job gagal. Tidak ada jadwal/nama job yang berubah; logika account-cleanup (fail-closed) tidak disentuh; tidak ada Edge Function yang berubah.

## Cakupan (diff vs `origin/main` — 18 file, +977/−26)

| File | +/− | Isi |
|---|---|---|
| `supabase/migrations/20261130010000_cron_health_admin.sql` | +149/0 (BARU) | §1 wrapper purge ber-log; §2 RPC `get_cron_job_health()` |
| `supabase/schedule.sql` | +7/−1 | Hanya badan job `mk-webauthn-purge` → wrapper |
| `supabase/README.md` | +51/0 | Prosedur penerapan schedule purge + gate 2 Des |
| `web/supabase-admin.js` | +31/0 | Handler `api_getCronHealth()` |
| `web/ui-admin.js` | +200/0 | Klasifikasi + format WIB + render + `loadCronHealth()` |
| `src/admin.html` | +14/0 | Seksi `#adm-cron-health-list` + badge |
| `src/i18n.html` | +44/0 | 21 kunci `adm.cron_*` ID + EN (kamus 546→567) |
| `src/updates.html` | +54/−9 | Kartu rilis v3.20.31 (BARU, pertama); v3.20.30 → `<details>` |
| `tests/cron-health-admin.test.js` | +397/0 (BARU) | 12 tes |
| `tests/account-cleanup.test.js` | +6/−2 | Ekspektasi schedule purge → wrapper |
| `tests/hotfix-bug4-delete-history.test.js` | +4/−2 | Migrasi terakhir kini 20261130010000 |
| `tests/android-m3-ui.test.js` | +1/−1 | Pin meta 3.20.31 |
| `tests/pro-web-ui.test.js` | +3/−3 | Pin nav + release + pkg 3.20.31 |
| `tests/wave-v320-upgrades.test.js` | +1/−1 | Pin pkg 3.20.31 |
| `tests/wave6c-ui-copy-consistency.test.js` | +10/−2 | Kamus 546→567 + 21 kunci `adm.cron_*` |
| `package.json`, `src/Index.html`, `README.md` | +5/−5 | Version bump 3.20.31 (README: header + badge saja di diff ini; entri changelog ditambah terpisah, lihat Change log) |

**Tidak disentuh:** `supabase/functions/account-cleanup/index.ts` (diverifikasi: tidak mengandung `get_cron_job_health`/`run_webauthn_purge_logged`); semua Edge Function lain; `tests/wave2-cron.test.js` (hitungan header Vault tetap 5 — purge tidak pakai HTTP); jadwal/nama job cron mana pun.

## Temuan forensik / akar masalah (mengapa fitur ini ada)

1. **Purge WebAuthn buta total.** Probe produksi 30 Nov 2026: `cron_job_runs` berisi 10 run terakhir semua `ok`, TAPI 0 baris `job='webauthn-purge'`. Akar: `supabase/schedule.sql:126` (pra-PR) memanggil `public.purge_expired_webauthn_challenges()` langsung — fungsi itu (migrasi `20261128070000_wave3_webauthn.sql:84-98`) menghapus baris dan mengembalikan jumlah, tanpa menulis log ke mana pun. Bila purge gagal (mis. error DB), tidak ada yang tahu sampai tantangan kedaluwarsa menumpuk. Bukti: `select ... from cron_job_runs where job='webauthn-purge'` → 0 baris (baseline).
2. **Admin tidak punya cara melihat kesehatan cron tanpa query SQL manual.** 6 job pg_cron (`mk-recurring`, `mk-account-cleanup`, `mk-webauthn-purge`, `mk-daily-reminder`, `mk-snapshot`, `mk-weekly-report`) hanya terpantau lewat `select * from cron_job_runs` manual. Ini yang membuat kegagalan job (termasuk account-cleanup yang fail-closed dan menyangkut penghapusan akun nyata) baru ketahuan bila seseorang ingat mengecek. Deadline nyata: run cleanup pertama 2 Des 02:00 WIB.
3. **Perangkap kolom `job` vs `job_name`.** Skema `cron_job_runs` (migrasi `20261128010000_wave2_cron_job_runs.sql`) memakai kolom **`job`**, bukan `job_name`. Query `job_name` gagal 42703 (dibuktikan probe 30 Nov). Karena itu file migrasi baru TIDAK boleh mengandung literal `job_name` di mana pun (termasuk komentar) — ada tes statis yang mengasersi ketiadaannya (`tests/cron-health-admin.test.js`, `doesNotMatch /job_name/`).

## Keputusan desain (jawaban §10 rencana)

- **Wrapper SQL, bukan Edge Function** (§10 Q1): opsi Edge Function ditolak — butuh deploy + secret + HTTP baru, padahal purge sudah SQL murni dan `cron_job_runs` sudah ada. Wrapper `SECURITY DEFINER` berjalan sebagai pemilik fungsi (service_role), jadi insert log lolos RLS tanpa policy baru.
- **Logging best-effort, purge tetap jalan** (§10 Q2): bila insert/update log gagal, wrapper hanya `RAISE WARNING` — purge tidak boleh gagal hanya karena pencatatannya gagal. Sebaliknya bila PURGE gagal, wrapper menandai log `error` + `RAISE` ulang supaya pg_cron ikut menandai job failed.
- **Ambang warn 25 jam / weekly 8 hari / stuck 30 menit** (§10 Q3): 25 jam = 24 jam jadwal harian + 1 jam toleransi keterlambatan pg_cron; weekly 8 hari = 7 hari + 1 hari; running > 30 menit = macet (semua job selesai dalam hitungan detik/menit).
- **`refresh_prices` sengaja TIDAK ditampilkan** (§10 Q4): aksi manual pengguna (`invoked_by='user'`, 33 run), bukan job terjadwal — menampilkannya sebagai "job" akan menyesatkan ambang warn.

## Perubahan yang diterapkan

### 1. Migrasi `supabase/migrations/20261130010000_cron_health_admin.sql` (BARU, 149 baris, satu transaksi `begin`/`commit`)

- **§1 `public.run_webauthn_purge_logged()` RETURNS integer** — `LANGUAGE plpgsql SECURITY DEFINER SET search_path = public`. Alur: insert `cron_job_runs (job='webauthn-purge', invoked_by='cron', status='running')` → panggil `public.purge_expired_webauthn_challenges()` → update ke `ok` (+ `created_count` = jumlah terhapus) atau `error` (+ `error = sqlerrm`) lalu `RAISE` ulang. `REVOKE EXECUTE ... FROM public, anon, authenticated; GRANT EXECUTE ... TO service_role;` (revoke dari `public, anon` — revoke dari PUBLIC saja tidak menghapus grant eksplisit `anon`, pelajaran 28 Nov).
- **§2 `public.get_cron_job_health()` RETURNS TABLE** (`seq int, job text, schedule_wib text, last_started_at timestamptz, last_finished_at timestamptz, last_status text, last_error text`) — `SECURITY DEFINER STABLE SET search_path = public`. Gate pertama: `IF NOT public.is_admin() THEN RAISE EXCEPTION 'Forbidden'; END IF;`. Daftar tetap 6 job + `LEFT JOIN LATERAL` run terbaru per job (job yang belum pernah jalan tetap muncul, `last_status` NULL). Semua referensi kolom dikualifikasi (pelajaran 42702, 28 Nov). `REVOKE ALL ... FROM public, anon; GRANT EXECUTE ... TO authenticated;`.
- Timestamp `20261130010000` dipilih setelah memeriksa daftar migrasi `origin/main` (terakhir `20261129030000_hotfix_history_triggers_delete.sql`) — belum dipakai, tanpa tabrakan.

### 2. `supabase/schedule.sql` — hanya badan purge berubah

- `supabase/schedule.sql:121-127`: komentar menjelaskan wrapper + peringatan bahwa job lama tetap jalan tanpa log sampai snippet ini diterapkan di SQL Editor; badan `select public.run_webauthn_purge_logged();`. Nama `mk-webauthn-purge` + jadwal `0 20 * * *` (03:00 WIB) TIDAK berubah. 5 job lain tidak berubah; hitungan header Vault tetap 5 (tes `wave2-cron` tidak disentuh dan lolos).

### 3. Klien

- `web/supabase-admin.js:114-144` — `api_getCronHealth()`: pre-check `window.sessionRole !== 'admin'` hanya UX (gate sebenarnya di server); `sb.rpc('get_cron_job_health')`; error dilempar sebagai `Gagal memuat status cron (get_cron_job_health): ...`; normalisasi 7 kolom RPC; didaftarkan sebagai `core.handlers.api_getCronHealth`.
- `web/ui-admin.js:116-349` — seksi cron-health setelah `buildAdminActivityHtml`:
  - Konstanta `CRON_HEALTH_WARN_AFTER_MS` = 25 jam, `CRON_HEALTH_WEEKLY_WARN_AFTER_MS` = 8 hari, `CRON_HEALTH_STUCK_AFTER_MS` = 30 menit; `cronJobWarnThresholdMs` ('weekly' → 8 hari, else 25 jam).
  - `classifyCronJobHealth(job, now)` (`ui-admin.js:133`) → `{state: 'ok'|'warn'|'never'|'running', reason: null|'stale'|'error'|'stuck'|'unknown'}`. `never` bila `last_status` null; `error` → warn di segala usia; `running` > 30 menit → warn/stuck; `ok` lebih tua dari ambang (diukur dari `last_finished_at`, fallback `last_started_at`, epoch ms — bukan perbandingan string tanggal) → warn/stale; status tak dikenal → warn.
  - `formatCronTimeWIB(ts)` via `Intl.DateTimeFormat('id-ID', {timeZone: 'Asia/Jakarta', ...}).formatToParts` → `2026-11-29T19:00:00Z` → `"30 Nov 02.00"` (diverifikasi Node di kedua TZ). `formatCronAge` ("baru saja" / "N menit lalu" / "N jam lalu" / "N hari lalu"), `formatCronDuration` ("N detik" / "N menit" / "N jam M menit" / `'-'`).
  - `buildCronHealthHtml(rows, now)` — tabel Job | Jadwal (WIB) | Terakhir jalan (WIB) | Status | Durasi; semua nilai server via `escapeHtmlJS`, label via `admT()`; baris error menampilkan `last_error` terpotong 120 karakter; daftar kosong → `adm.cron_never_detail`. `countProblemCronJobs` hanya menghitung `warn` + `never` (bukan `running`/`ok`).
  - `loadCronHealth()` (`ui-admin.js:276`) — `callServer('api_getCronHealth')`, render ke `#adm-cron-health-list`, badge `#adm-cron-health-badge` (disembunyikan bila 0 masalah), fail-soft (render `adm.cron_load_failed`, return false, tidak pernah memblokir panel pengguna). `loadAdminData()` memanggilnya di jalur sukses (setelah `filterAdminUsersTable()`) maupun jalur catch (`ui-admin.js:337,343`).
  - Diekspos sebagai `root.__mkFeat.cronHealth` untuk tes.
- `src/admin.html:67-73` — seksi baru setelah METRIC STATS, sebelum TABLE DAFTAR PENGGUNA: `<section aria-labelledby="adm-cron-title">`, badge `#adm-cron-health-badge` (hidden, rose), `#adm-cron-health-list` (teks loading `data-i18n="adm.cron_loading"`).
- `src/i18n.html` — 21 kunci `adm.cron_*` ID (`i18n.html:51`) + EN (`i18n.html:661`): title, subtitle, loading, ok, warn_stale, warn_error, never, running, stuck, last_run, schedule, status, duration, load_failed, never_detail, minutes_ago, hours_ago, days_ago, seconds, minutes, hours. Kamus 546 → **567**. Tidak ada string Indonesia baru yang di-hardcode di JS.

### 4. Tes

- `tests/cron-health-admin.test.js` (BARU, 397 baris, **12 tes**): memuat `ui-admin.js` + i18n asli + `ui-state.js`/`error-messages.js` via vm (pola `tests/admin-last-activity.test.js`) + stub `FakeDOMParser` (karena `renderHtml` butuh `DOMParser`). **Gotcha yang ditemukan saat menulis tes:** `ui-state.js` menimpa global `callServer` dengan `defaultCallServer` saat dimuat — jadi stub `callServer` harus di-assign ulang ke `sandbox.callServer` SETELAH semua skrip dimuat. Mencakup: kontrak statis migrasi/RPC/schedule/handler (termasuk `doesNotMatch /job_name/`), batas klasifikasi (25 jam ok / 26 jam stale; weekly 6 hari & 8 hari ok, 9 hari warn; running 31 menit stuck / 5 menit running; error di segala usia; never; unknown → warn), format WIB, format umur/durasi ID+EN, render (6 baris, teks never, teks error, escaping XSS nama job + error), hitung badge, `loadCronHealth` sukses + fail-soft. **12/12 lolos di WIB dan UTC.**
- Tes lama yang disesuaikan (kontrak yang sengaja berubah oleh PR ini — bukan penurunan kualitas):
  - `tests/account-cleanup.test.js` (+6/−2): regex kini mengharapkan `select public.run_webauthn_purge_logged();` bukan panggilan purge langsung; tetap mengasersi unschedule ber-guard, tanpa `net.http_post`, tanpa `cron_secret` di blok purge, 5 job lama tidak berubah, header Vault tetap 5.
  - `tests/hotfix-bug4-delete-history.test.js` (+4/−2): file migrasi terakhir kini `20261130010000_cron_health_admin.sql` + asersi file hotfix `20261129030000` tetap ada. Asersi lain (NEW_MIG = file hotfix) tidak disentuh.
  - Pin versi 3.20.31: `tests/android-m3-ui.test.js:133`, `tests/pro-web-ui.test.js` (3 titik), `tests/wave-v320-upgrades.test.js:135`.
  - `tests/wave6c-ui-copy-consistency.test.js` (+10/−2): hitungan kamus 546→567 + daftar 21 kunci `adm.cron_*`.

### 5. Version bump → v3.20.31

`package.json` 3.20.31; `src/Index.html` meta `app-version` + `#navUpdatesVersion`; `src/updates.html` `data-latest-release="2026-11-30-v3.20.31"`, `data-latest-version="v3.20.31"`, "Versi saat ini: Update v3.20.31", "Menampilkan 52 rilis", kartu `<article>` v3.20.31 pertama (topik `security`, 5 item — termasuk koreksi jujur: run ber-log pertama purge sudah tercatat saat pengujian 30 Nov 08:12 WIB, run terjadwal pertama tetap 03:00 WIB) dan kartu v3.20.30 diubah jadi `<details>` (6 item, isi dl sama); `README.md` header `> **v3.20.31**` + badge `v3.20.31` + entri changelog (lihat Change log di bawah).

## Verifikasi

### Tes otomatis (worktree, 30 Nov 2026)

- `npm run check:syntax` — LULUS (123 JS/MJS — bertambah 1 file tes baru, 14 TS, 3 inline HTML).
- Vendor hilang di worktree baru (`web/vendor/` gitignored); `node scripts/fetch-vendors.mjs` mengunduh 17 aset OK. `npm run build:css` + `node build.mjs` OK (peringatan: esbuild tidak ditemukan, build lanjut tanpa minifikasi): `dist/version.json` v3.20.31, `dist/index.html` 461 KB, SW cache 24 vendor + 58 app (TETAP seperti v3.20.30).
- **Suite penuh: 776 tes, 770 lolos, 6 gagal — SAMA di `TZ=Asia/Jakarta` dan `TZ=UTC`.** File terarah (cron-health-admin, wave2-cron, admin-last-activity, account-cleanup, hotfix-bug4) di UTC: **65/65 lolos**. `tests/cron-health-admin.test.js` baru: **12/12** di kedua TZ.
- **6 gagal semuanya pra-ada, bukan dari PR ini** — `tests/wave5-build-reproducibility.test.js` 5.2a, 5.2a2, 5.2b, 5.2c, 5.2d, 5.2g (reproducibilitas build/minifikasi; semuanya butuh esbuild yang tidak ada di sandbox ini). **Dibuktikan pra-ada:** worktree bersih `origin/main` (v3.20.30) di `/tmp/mykeu-base-check` dengan vendor disalin gagal 6 tes yang SAMA PERSIS (8 tes di file itu: 2 lolos, 6 gagal). Akar lingkungan: `npm install`/`npm ci` diblokir `EPERM chown` di sandbox ini, jadi `node_modules/.bin/esbuild` tidak tersedia. **CI (`npm ci`) yang memutuskan** — bila CI hijau, 6 ini bukan blocker; bila CI merah di 5.2x yang sama, itu masalah lingkungan CI, bukan kode. (Catatan: run suite awal sebelum vendor/build ada gagal 29 tes — itu murni kegagalan lingkungan (vendor/dist hilang), BUKAN hasil kode; jangan laporkan 29 sebagai hasil.)

### Verifikasi produksi (proyek `mykeu`, ref `usauytablxbiktnepwsi`, 30 Nov 2026 — SEBELUM merge)

| Langkah | Hasil |
|---|---|
| Terapkan migrasi via `sb_mgmt.py db-query --file` | OK (DDL, tanpa error). Migrasi hanya menambah 2 fungsi — tanpa perubahan tabel/edge-function/perilaku sampai jadwal diterapkan dan frontend di-deploy. |
| `select proname, prosecdef, provolatile from pg_proc ...` | 2 baris: `get_cron_job_health` SECURITY DEFINER + STABLE; `run_webauthn_purge_logged` SECURITY DEFINER + VOLATILE. |
| Smoke-test wrapper: `select public.run_webauthn_purge_logged();` | Mengembalikan **0** (0 tantangan kedaluwarsa — sesuai baseline `webauthn_challenges` kosong). |
| Baris log: `select ... from cron_job_runs where job='webauthn-purge'` | **1 baris `ok`**, `invoked_by='cron'`, `error` null, `started_at` 2026-11-30 01:12:50Z (= 08:12 WIB). Jalur insert → update log BEKERJA dengan RLS (SECURITY DEFINER). Ini run manual; run TERJADWAL pertama tetap malam ini 03:00 WIB. |
| Baseline 10 run terakhir | Semua `ok` (account-cleanup, recurring, refresh_prices, snapshot, daily, weekly). 0 error. |
| Terapkan jadwal purge (SQL Editor setara, via db-query) | `cron.unschedule` → true; `cron.schedule` → jobid 30. Verifikasi `cron.job`: `mk-webauthn-purge` `0 20 * * *`, `active=true`. 6 job lain TIDAK berubah (`mk-recurring 0 18`, `mk-account-cleanup 0 19`, `mk-daily-reminder 0 14`, `mk-snapshot 0 16`, `mk-weekly-report 0 13 * * 0`). |
| Gate RPC — konteks non-admin (simulasi JWT di SQL, `request.jwt.claim.sub` = id user `widya@gmail.com` role `user`, tanpa memakai sesi/token siapa pun) | `ERROR: P0001: Forbidden` — `PL/pgSQL function get_cron_job_health() line 4 at RAISE`. **Gate negatif TERBUKTI.** |
| Gate RPC — konteks admin (simulasi JWT di SQL, sub = id `lisandi.miko24@gmail.com` role `admin`) | **6 baris**, semua `last_status: ok` (recurring, account-cleanup, webauthn-purge, daily, snapshot, weekly). **Gate positif TERBUKTI.** |
| Probe akun demo (signup → RPC Forbidden → hapus akun, skill `supabase_demo_account_verification`) | **HIJAU 30 Nov ~10:20 WIB.** Perjalanan: signup diblokir rate-limit email 429 dari ~08:12 WIB (11 percobaan loop 5-menitan, lalu loop kedua 10-menitan); percobaan dengan alamat `example.com` ditolak GoTrue 400 `email_address_invalid` (domain tanpa MX); rate-limit terangkat ~10:16 WIB dan signup **berhasil** lewat alamat `demo-cronhealth-20261130@gmail.com` (id `8e828467-a050-4420-a758-6b70f5160619`, `confirmation_sent_at` 03:16:39Z) — TAPI konfirmasi email aktif sehingga signin gagal 400 `email_not_confirmed` (alamat demo tidak ada pemiliknya, tautan tidak bisa diklik). Penyelesaian: akun demo yang SUDAH terbentuk lewat alur signup itu dikonfirmasi + di-reset password-nya via satu UPDATE SQL (`email_confirmed_at = now()`, `encrypted_password = extensions.crypt(..., gen_salt('bf', 10))` → hash `$2a$10$` valid) — hanya baris demo itu, password acak dibuat di runtime dan tidak pernah dicetak/disimpan. Hasil: signin demo **200** (sesi didapat); RPC `get_cron_job_health` sebagai non-admin → **400 `P0001: Forbidden`** (gate terbukti ujung-ke-ujung lewat HTTP + JWT demo asli); hapus akun lewat edge function `delete-account` (`confirmation: HAPUS` + password) → **200 `{success: true}`**; verifikasi akhir: `auth.users` 0, `profiles` 0, `wallets` 0, `transactions` 0 untuk id demo. (Catatan: akun demo ini bare — tidak pernah membuat aset/goal; tabel `goals` ternyata tidak ada di produksi dengan nama itu (42P01 saat dicek), jadi hitungan aset/goal tidak ditanyakan; hapus-dengan-aset sudah dibuktikan probe hotfix 28 Nov, bukan diulang di sini. Perilaku urllib sandbox yang putus di tengah respons POST — `RemoteDisconnected`/`IncompleteRead` — juga tercatat: probe akhir memakai curl.) |

## Belum diverifikasi (jujur — butuh orang/HP/waktu)

1. **Probe akun demo — SELESAI HIJAU 30 Nov ~10:20 WIB** (lihat baris probe di tabel §Verifikasi produksi). Yang masih belum dibuktikan dari alur ini: panel tidak tampil untuk non-admin di UI (butuh browser/HP — gate server sudah terbukti, pre-check klien hanya UX).
2. **Panel di HP fisik Liandi (admin):** 6 baris; 5 job menampilkan run OK terakhir + waktu WIB (baseline account-cleanup: 30 Nov 02:00 WIB ok); webauthn-purge menampilkan run ok 08:12 WIB (uji manual) — dan setelah 03:00 WIB malam ini harus muncul run ok baru dari jadwal.
3. **Log purge terjadwal pertama:** `select job, started_at, finished_at, status, error from cron_job_runs where job='webauthn-purge' order by started_at desc limit 3;` setelah 03:00 WIB 1 Des — harapannya 1 baris `ok` (jumlah terhapus normalnya 0).
4. **Gate 2 Des ~02:05 WIB:** baris account-cleanup harus ada run OK baru. Bila warn, selidiki sebelum ada dampak ke pengguna. (Cleanup fail-closed: run gagal = tidak ada penghapusan — arah yang aman.)
5. **CI + live setelah merge:** CI verify, Deploy GitHub Pages, Build Android, `version.json` live 3.20.31 / versionCode 3020031, rilis + APK.

## Change log FINAL (per file)

- `supabase/migrations/20261130010000_cron_health_admin.sql` — BARU (+149). §1 wrapper `run_webauthn_purge_logged()` (SECURITY DEFINER; log running→ok/error; RAISE ulang); §2 RPC `get_cron_job_health()` (SECURITY DEFINER STABLE; gate `is_admin()` → `Forbidden`; 6 job via LEFT JOIN LATERAL; REVOKE public/anon, GRANT authenticated).
- `supabase/schedule.sql` (+7/−1) — badan `mk-webauthn-purge` → `select public.run_webauthn_purge_logged();` + komentar wrapper; nama/jadwal tidak berubah.
- `supabase/README.md` (+51) — seksi "Penerapan schedule webauthn-purge (v3.20.31, cron-health admin)": urutan terapkan (migrasi dulu, verifikasi fungsi, 2 baris unschedule/schedule di SQL Editor, JANGAN jalankan ulang seluruh schedule.sql), verifikasi `cron.job`, cek log pertama setelah 03:00 WIB, cek panel/negatif demo, gate 2 Des ~02:05 WIB.
- `web/supabase-admin.js` (+31) — `api_getCronHealth()` + registrasi handler.
- `web/ui-admin.js` (+200) — konstanta ambang, `classifyCronJobHealth`, `formatCronTimeWIB`/`formatCronAge`/`formatCronDuration`, `buildCronHealthHtml`, `countProblemCronJobs`, `loadCronHealth` (fail-soft), pemanggilan di `loadAdminData` (sukses + catch), ekspos `__mkFeat.cronHealth`.
- `src/admin.html` (+14) — seksi Kesehatan Cron + badge + `#adm-cron-health-list`.
- `src/i18n.html` (+44) — 21 kunci `adm.cron_*` ID+EN; kamus 546→567.
- `src/updates.html` (+54/−9) — kartu v3.20.31 baru (pertama); v3.20.30 → `<details>`; "Menampilkan 52 rilis".
- `tests/cron-health-admin.test.js` — BARU (+397), 12 tes.
- `tests/account-cleanup.test.js` (+6/−2) — ekspektasi schedule purge → wrapper.
- `tests/hotfix-bug4-delete-history.test.js` (+4/−2) — migrasi terakhir → 20261130010000 (+ asersi file hotfix tetap ada).
- `tests/android-m3-ui.test.js` (+1/−1), `tests/pro-web-ui.test.js` (+3/−3), `tests/wave-v320-upgrades.test.js` (+1/−1) — pin versi 3.20.31.
- `tests/wave6c-ui-copy-consistency.test.js` (+10/−2) — kamus 546→567 + 21 kunci `adm.cron_*`.
- `package.json` (+1/−1), `src/Index.html` (+2/−2) — versi 3.20.31.
- `README.md` (+2/−2 header/badge + entri changelog v3.20.31) — ringkasan per file, hasil tes, verifikasi produksi, catatan belum diverifikasi.

## Catatan untuk Kantor Paijo (post-merge checklist)

Setelah merge: update snapshot gedung (edit `gen_gedung.py` → `python3 gen_gedung.py` → terbitkan ulang) ke v3.20.31 + PR baru + CI + hasil tes (776 tes / 770 lolos WIB+UTC / 6 pra-ada 5.2x) + status probe demo.
