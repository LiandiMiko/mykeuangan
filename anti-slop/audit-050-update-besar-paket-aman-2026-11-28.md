# Audit 050: Update Besar (Paket Aman) — Google-only Delete Standalone, i18n, Ukur Ulang Precache — 2026-11-28

Status: Complete (3 branch pekerja + integrasi koordinator di branch `fix/update-besar-paket-aman` dari `origin/main 8bd049a`, v3.20.21 — bump versi ke v3.20.22 dilakukan saat integrasi; PR BELUM dibuat — jangan dibuka pekerja, koordinator yang membuka; pengujian manual di perangkat fisik belum dilakukan)

## Cakupan

"1 update besar — paket aman" yang dipilih Liandi 2026-11-28 23:39 WIB dari daftar kandidat sweep verifikasi menyeluruh (~23:08 WIB). Isi: 6 item. **TANPA** code-splitting per layar, **TANPA** purge Tailwind, **TANPA** hapus `'unsafe-inline'` dari `style-src` — ketiganya sengaja dikeluarkan dari paket ini (risiko tinggi/sedang, ditunda sebagai tindak lanjut).

- Item 1 — Google-only delete di halaman standalone `web/delete-account.html` (nilai TINGGI, celah nyata yang bisa ditemui pengguna).
- Item 2 — I18n-kan `'Ya, Putuskan'` di `web/ui-admin.js` (2 situs).
- Item 3 — Pindahkan inline `<style>` keluar dari `dist/index.html` — **DITOLAK terukur** (lihat Temuan; tidak masuk PR sebagai perubahan kode, hanya tes kunci + bukti ukur).
- Item 4 — 105 baris `txMsg(ID, EN)` di `web/ui-feat-account.js` → kunci kamus i18n.
- Item 5 — Ukur ulang byte precache SW dengan metode yang DINYATAKAN (menjawab selisih sweep vs klaim 7d).
- Item 6 — Bersihkan worktree lama yang sudah merge (di luar repo — tidak ada perubahan kode).

Tidak menyentuh: `supabase/functions/delete-account/` (v9 sudah mendukung alur OAuth — tidak diubah/di-deploy), `web/config.js`, modul sync/offline, webauthn, `web/ui-feat-native-ux.js`, Kantor Paijo, checklist. Tidak ada migrasi DB, tidak ada secret baru, tidak ada cron baru.

## Temuan / Akar Masalah

### Item 1 — Halaman standalone tertinggal dari PR #19

Aplikasi utama sudah bisa hapus akun Google-only sejak PR #19 (audit-048, v3.20.19), tapi halaman web standalone `web/delete-account.html` masih password-only:

- **Form hanya password** (`web/delete-account.html:52`): kolom `delEmail` + `delPass` (wajib) + ketik `HAPUS`.
- **Teks eksplisit yang menyesatkan** (baris ~59): "Jika akun Anda hanya memakai Google Sign-In tanpa kata sandi, Anda belum bisa menghapus akun dari halaman ini — penghapusan memerlukan verifikasi kata sandi akun."
- **`signInWithPassword` wajib** (baris ~184–192): tanpa sesi, halaman memanggil `signInWithPassword` dulu — akun Google-only tidak punya password sehingga selalu gagal di sini.
- **Arsitektur muat skrip halaman ini rapuh dan harus dipertahankan**: placeholder `<!-- __SUPABASE_SCRIPT__ -->` + skrip inline yang memanggil `window.supabase.createClient(...)` saat parse — itulah alasan tag `supabase.js` harus tetap sinkron (temuan 7d, dikunci tes wave7d). Perubahan item ini TIDAK boleh menambah `defer` ke `supabase.js` atau mengubah arsitektur muat skrip halaman ini.
- **Server sudah mendukung alur ini** (dibaca utuh oleh pekerja: `supabase/functions/delete-account/index.ts`): jalur OAuth memeriksa pemohon Google-only, `getUser(oauth_token)` = pemohon, providers token memuat `'google'`, `claims.sub` = pemohon, `amr` memuat `{ method: 'oauth', timestamp }` ≤ 600 detik **DAN** `iat` ≤ 600 detik (skew 60 detik). Gagal di langkah mana pun → 401 generik. Jadi tidak ada blocker di sisi server — yang tertinggal hanya klien halaman standalone.

### Item 2 — `'Ya, Putuskan'` hardcoded

`web/ui-admin.js:530` (dialog putuskan Telegram pengguna, admin) dan `:739` (pemutus bot sendiri) masih memakai string literal `'Ya, Putuskan'` sebagai `confirmButtonText` — kelas yang sama dengan `'Ya, Hapus'` yang diperbaiki di Gelombang 7a. Mode Inggris menampilkan bahasa Indonesia di dialog itu.

### Item 3 — Inline `<style>` ternyata LEBIH CEPAT dibiarkan inline (DITOLAK)

Dua temuan — satu koreksi angka, satu keputusan:

- **Koreksi angka "33.642 byte": SALAH.** Blok `<style>` yang sebenarnya di `dist/index.html` v3.20.21 adalah **29.570 byte isi CSS** (29.586 karakter termasuk tag) — BUKAN 33.642 byte. Angka 33.642 adalah artefak regex naif `/<style[^>]*>([\s\S]*?)<\/style>/`: teks literal `<style>` di dalam **komentar CSP** `src/Index.html` (offset 918, kalimat "<style> di src/styles.html juga tetap inline") cocok sebagai pembuka, sehingga regex menyapu ~4 KB markup head (meta CSP, title, link, preload, komentar) sampai ke `</style>` yang asli. `dist/index.html` punya TIGA kemunculan tekstual `<style` tapi hanya SATU elemen `<style>` asli. Audit ini dan change log baru HARUS memakai 29.570 byte ("~29,6 KB"), jangan mengulang 33.642. (File hasil ekstraksi saat percobaan: `src/mk-theme.css` 29.571 byte — isi identik byte dengan blok inline + newline akhir; sudah dihapus saat revert.)
- **Keputusan: pemindahan DITOLAK — terukur memperburuk first paint di Slow 4G di SEMUA varian yang dicoba** (Chromium 159 headless, 2 run/kondisi, metode audit 7d, viewport ponsel 390×844, `dist/` disajikan lewat `http://127.0.0.1:8901/`):

  | Kondisi | Slow 4G load (ms) | Slow 4G LCP (ms) | FCP (ms) |
  |---|---|---|---|
  | Baseline — style inline | 7.609 / 7.683 | **2.708 / 2.712** | 2.264 / 2.272 |
  | Eksternal, tanpa preload | 7.930 / 8.060 | 3.416 / 3.256 | 2.692 / 2.732 |
  | Eksternal + preload `mk-theme.css` | 8.096 / 7.613 | 3.200 / 2.912 | 2.472 / 2.512 |
  | Eksternal + preload tema + 3 subset Phosphor (7 preload) | 7.617 / 7.603 | 2.800 / 2.820 | 2.376 / 2.392 |
  | **Setelah revert (keadaan akhir branch)** | **7.603 / 7.604** | **2.696 / 2.700** | = baseline |

  Varian terbaik pun masih +92–108 ms LCP (+3,4–4,0%) dan +104–128 ms FCP (+4,6–5,6%); warm-reload LCP juga +~170 ms (380/360 → 532/544). Mekanisme terbukti dari resource timing, bukan dugaan: tanpa preload, fetch CSS baru mulai ~1.949 ms dan FCP terkunci padanya; dengan 7 preload semua CSS selesai ≤1.811 ms tapi FCP tetap 2.376 ms — byte ekstra berebut pipa 1,6 Mbps, sedangkan saat inline byte CSS "menumpang" di aliran HTML. Offline TIDAK rusak di varian mana pun (shell lengkap, v3.20.21) dan CSP tidak berubah — yang rusak hanya first paint, dan itu sudah cukup untuk menolak sesuai instruksi ("lebih baik dicatat daripada dipaksa"). Build pasca-revert **identik byte dengan baseline** (cache id SW `9a20854ef466`, `index.html` 343.829 byte). Keputusan dikunci tes `ub-3-lock`. Opsi masa depan (critical-CSS kecil tetap inline, atau gabung tema ke `tailwind.min.css`) dicatat dan wajib diukur ulang sebelum diterima.

### Item 4 — 105 baris `txMsg` lolos dari tes paritas kamus

`grep -c 'txMsg(' web/ui-feat-account.js` = 105 **baris**, isinya **118 panggilan** dan **92 pasangan (ID,EN) unik** (26 pemakaian ulang). `txMsg` adalah helper pasangan dwibahasa inline — satu-satunya file di `web/` yang memakainya — dan pola ini tidak dihitung tes paritas kamus (pin 423=423), sehingga penambahan string baru di file ini tidak pernah tertangkap. Dampak nyata: seluruh kalimat baru di dialog akun PR #19 memakai pola ini (tercatat di audit-048 sebagai "417 = 417"), dan konsistensi bahasa bergantung pada disiplin manual.

### Item 5 — Selisih byte precache TERJELASKAN (keduanya benar)

Sweep 28 Nov 23:08 WIB mengukur **2.219.080 byte** dari build segar, sedangkan laporan 7d mengklaim **2.554.312 byte** (82 entri cocok, 0 file hilang). Ukur ulang dengan dua metode yang dinyatakan (build segar v3.20.21, 82 entri):

| Metode | Byte | Keterangan |
|---|---|---|
| (a) Jumlah ukuran file di disk, **per entri** daftar precache | **2.562.496** | `./` dan `./index.html` dihitung 2× (dua kunci cache) |
| (a') Jumlah ukuran **file unik** | **2.218.667** | tanpa ganda |
| (b) Jumlah byte cache di Chromium (metode audit 7d: `caches.keys()` → jumlah `blob().size` per entri, setelah cold load + 4 detik) | **2.562.496** (run 1 dan run 2, identik) | = metode (a) per-entri, persis |

- **Klaim 7d 2.554.312 BENAR** — itu angka metode (b) pada build cabang 7d: log `~/workspace/7d-work/after-v32021.log` mencatat `cachesInfo: entries 82, bytes 2554312` (persis sama).
- **Sweep 2.219.080 BENAR** — itu angka metode (a') file unik.
- **Selisih 335.232 byte = tepat satu `index.html`.** Daftar precache SW memuat `'./'` DAN `'./index.html'` sebagai dua kunci cache berbeda untuk file yang sama; browser menyimpan keduanya (`cache.addAll`), jadi jumlah per-entri melebihi jumlah file unik tepat sebesar satu index.html. Bukti pada build yang sama: 2.562.496 − 2.218.667 = 343.829 = persis ukuran `index.html` build ini. Mekanisme ini dikunci tes `ub-5a`.
- Sisa selisih kecil (bukan selisih metode): klaim 7d vs ukur-ulang (metode b) = **+8.184 byte (+0,32%)** — `index.html` build ini 343.829 byte vs ~335–340 KB pada build 7d (noise antar-build, sumber persisnya tidak ditelusuri lebih jauh). File unik ukur-ulang 2.218.667 vs sweep 2.219.080 = **−413 byte (−0,02%)**.
- **Aturan pengutipan ke depan**: nyatakan SELALU metodenya. Angka yang dikutip sebagai "byte precache SW" adalah **2.562.496 byte (82 entri, metode per-entri/browser)** dengan catatan kaki "file unik 2.218.667 byte; selisihnya satu `index.html` 343.829 byte yang ter-precache dua kali (`./` dan `./index.html`)". Jangan kutip 2.219.080 sebagai "total precache" tanpa kualifikasi — itu total file unik, bukan isi cache browser. (Seandainya item 3 jadi — TIDAK jadi: 83 entri, (a) 2.534.967, (a') 2.219.688 — angka ini hanya arsip percobaan, JANGAN dipakai.)

### Item 6 — 26 worktree lama

`git worktree list` saat sweep menunjukkan 26 worktree (pekerja 7a/7b/7c, verifikasi, integrasi). Semuanya sudah merge — tapi itu harus dibuktikan per branch (`git branch --merged origin/main`) sebelum menghapus, bukan diasumsikan. Worktree utama `~/workspace/mykeuangan` dan worktree integrasi `~/workspace/mykeuangan-ub` TIDAK pernah jadi kandidat hapus. Beberapa worktree detached HEAD harus dicek satu per satu. (Daftar yang dihapus/dibiarkan ada di change log.)

### Temuan saat verifikasi integrasi — stub `localToday` hardcoded '2026-11-28' (DIPERBAIKI di PR ini)

Verifikasi integrasi menemukan 1 tes gagal di WIB (644/645) sementara UTC lolos 645/645 — tepat setelah tengah malam WIB (29 Nov 00:04 WIB; UTC masih 28 Nov 17:04). Tes `3.5 web AI: kuota harian 50 habis` (`tests/wave3-edge-functions.test.js:889`): seed kuota memakai tanggal lokal sebenarnya (`new Date()` → 2026-11-29 WIB), tapi sandbox `loadUiAi` men-stub `localToday: () => '2026-11-28'` (baris 859 — tanggal penulisan tes). Kode aplikasi BENAR (`web/ui-ai.js:26` `aiTodayKey()` memakai `localToday()` — sudah diperbaiki ke komponen lokal sejak Gelombang 5.3 Q10); yang salah hanya stub tes. Seed 2026-11-29 ≠ stub 2026-11-28 → kuota terbaca 0 → fetch lolos (1 ≠ 0). PR ini tidak menyentuh file itu sebelumnya (`git diff origin/main` atas kedua file kosong) — ini bom waktu yang sudah ada di `origin/main` dan meledak di tengah malam lokal; mulai 07:00 WIB 29 Nov (UTC ikut 29 Nov) tes ini akan gagal di KEDUA zona waktu. Perbaikan (test-only, tanpa perubahan perilaku aplikasi): stub menghitung tanggal lokal sebenarnya dengan rumus yang sama seperti tes. Setelah perbaikan: **645/645 WIB dan 645/645 UTC, exit 0 keduanya.**

## Perubahan yang Diterapkan

1. **Item 1 — `web/delete-account.html` (+291/−~)** — alur yang sama persis seperti PR #19, tanpa mengubah arsitektur muat skrip (placeholder `<!-- __SUPABASE_SCRIPT__ -->` tetap, tag supabase.js tetap sinkron, tanpa `defer` baru):
   - Deteksi akun dari `sb.auth.getUser()` → `app_metadata.providers` (Google-only ⟺ tepat `['google']`); bila tidak bisa ditentukan → fallback ke jalur password (fail-closed).
   - Google-only + sesi segar (amr `oauth` ≤ 10 menit DAN iat ≤ 10 menit, dicek lokal — keputusan akhir tetap di server): kolom password disembunyikan (+ `required` dimatikan supaya validasi browser tidak menghalangi), ketik HAPUS → kirim `{ confirmation: 'HAPUS', oauth_token: accessToken }` tanpa password.
   - Google-only + sesi basi: tombol submit berubah jadi "Lanjutkan dengan Google" → simpan penanda `sessionStorage` `mk_delete_account_google_pending_v1` (TTL 10 menit, kunci yang sama dengan aplikasi) → `signInWithOAuth({ provider: 'google', options: { redirectTo: halaman ini, queryParams: { prompt: 'select_account' } } })`. Setelah kembali: penanda dibersihkan, pesan "Login Google berhasil — ketik HAPUS sekali lagi…"; bila token sudah tidak segar → pesan kedaluwarsa, penanda dibersihkan, tidak ada penghapusan. Resume juga ditangani lewat listener `SIGNED_IN` (sekali-jalan).
   - Tanpa sesi: tombol baru "Masuk dengan Google" (di samping form email+password) supaya akun Google-only yang belum login tidak mentok di form password — ini hanya login, bukan penghapusan, dan tidak menyimpan penanda hapus.
   - Akun ber-password: **tidak berubah sama sekali** (password tetap wajib + ketik HAPUS; tanpa sesi tetap `signInWithPassword` dulu).
   - Teks menyesatkan baris ~59 dihapus, diganti: "Akun yang hanya memakai Google Sign-In (tanpa kata sandi) juga bisa dihapus dari halaman ini: masuk dengan Google, lalu ikuti verifikasi login ulang Google bila diminta. Penghapusan tetap memerlukan bukti login Google yang masih segar (kurang dari 10 menit)."
   - Jalur K3 (tawaran Ekspor Darurat antrean offline sebelum wipe lokal) tidak berubah dan tetap jalan di kedua jalur; urutan guard → signOut → clear dipertahankan.
   - Test surface `window.__mkDeleteAccountPage` ditambahkan (pola `__mkFeat` di aplikasi) untuk pengujian helper.
   - Catatan jujur: setelah redirect kembali dari Google, URL masih memuat hash `#access_token=…` (perilaku default supabase-js, sama seperti login OAuth lain di halaman ini; fragmen tidak dikirim ke server). Tidak dibersihkan demi perubahan minimal.
   - Batasan warisan PR #19, di luar cakupan: akun magic-link-only (`providers ['email']` tanpa password) tetap tidak bisa hapus akun (masuk jalur password dan `signInWithPassword` gagal).
2. **Item 1 — Tes — `tests/standalone-google-delete-account.test.js` (BARU, +430, 15 tes)** — vm, skrip inline dieksekusi nyata, Supabase di-stub (tanpa panggilan sungguhan): 3 statis (sinkronitas skrip, teks, wiring) + 1 helper (deteksi + kesegaran, termasuk kunci desain iat-segar-amr-basi) + 6 perilaku Google (segar, basi→OAuth+penanda, resume segar, resume basi, penanda kedaluwarsa, token keburu basi saat submit→alih reauth) + 5 regresi/batal (password, tanpa-sesi password, tombol Masuk dengan Google, batal tanpa HAPUS, SIGNED_IN).
3. **Item 1 — Tes — `tests/wave4-low-hardening.test.js` (+17/−~)** — tes §4.4 diperbarui: asersi lama mengunci batasan "belum bisa" sebagai syarat; kini mengunci jalur password tetap kirim password + jalur Google kirim `oauth_token` + catatan lama hilang. Bukan pelonggaran — asersi password dipertahankan utuh.
4. **Item 2 — `web/ui-admin.js` (4 baris)** — 2 situs `confirmButtonText: 'Ya, Putuskan'` → `t('btn.ya_putuskan')` (dialog putuskan Telegram admin ~530 dan pemutus bot sendiri ~739).
5. **Item 2 — `src/i18n.html` (+186/−2, bagian dari total di bawah)** — kunci baru `btn.ya_putuskan` = "Ya, Putuskan" / "Yes, Disconnect", mengikuti pola `btn.ya_hapus` Gelombang 7a.
6. **Item 4 — `web/ui-feat-account.js` (211 baris berubah)** — semua 118 panggilan `txMsg` → `t()`; `grep txMsg web/ src/` kini **0**. Helper `txMsg` dihapus; `isEn()` dipertahankan (masih dipakai 5 situs `toUserErrorMessage`).
7. **Item 4 — `src/i18n.html` (+186/−2 total)** — **90 kunci baru** (ID+EN): 1 Item A + 89 Item B. **Kamus: 423 → 513.** Dedup (3 pasangan memakai kunci yang sudah ada): 'Aktif'/'Active' → `rec.active`; 'Pengeluaran'/'Expense' → `dash.btn_pengeluaran`; 'Pemasukan'/'Income' → `dash.btn_pemasukan`. 'Keluar'/'Sign Out' TIDAK didedup — kunci `cal.filter_out` yang ada artinya "Out" (filter), bukan keluar akun — jadi kunci baru `akun.sign_out`. 89 kunci baru: `pin.*` 44, `akun.*` 34, `quick.*` 7 (dari 3 → 10), `pwa.*` 4 (grup `pin.*`/`akun.*`/`pwa.*` baru sepenuhnya). Nilai karakter-persis (ID tetap ID, EN tetap EN — termasuk tag `<strong>`, `&amp;`, `⋮`, `→`) — diverifikasi mesin per kunci saat konversi, bukan mata. 8 situs berangka (mis. "Coba lagi dalam 90 detik", "Terkunci 5 menit") memakai placeholder `{n}` + `.replace('{n}', …)` karena `t()` tidak punya interpolasi — tidak ada preseden pola ini di repo, tapi ini satu-satunya cara tanpa mengubah kalimat; tes baru menegaskan render-nya persis (ID dan EN, 8 contoh).
8. **Item 4 — Tes — `tests/wave6c-ui-copy-consistency.test.js` (+81)** — pin paritas diperbarui ke **513=513** + 2 tes baru + perbaikan U39 ('Gaji atau pemasukan lain' → kunci `quick.income_desc` + nilai kamus). 3 tes lama yang mengunci string yang dipindah diperbaiki tanpa dilonggarkan: U39, U30 PWA ('Tambahkan ke Layar Utama' → kunci `pwa.install_firefox/ios` + nilai kamus, di `tests/wave6b-nav-forms-flows.test.js`), teks PIN jujur (→ `pin.app_hint` + nilai kamus, di `tests/pin-encryption-gating.test.js`). 1 tes runtime (S6 `tests/wave3-auth-profile.test.js`) gagal karena sandbox-nya men-stub `t: (k) => k` sehingga judul Swal jadi nama kunci — diperbaiki dengan memuat kamus asli di sandbox (seperti tes google-only-delete), sehingga asersi 'PIN Lama' kini menguji string sungguhan.
9. **Item 3 — TIDAK ADA perubahan kode aplikasi** (ditolak terukur — lihat Temuan). Yang tertinggal: bukti ukur + tes kunci di `tests/ub-style-precache.test.js` (di bawah). File percobaan `src/mk-theme.css` sudah dihapus saat revert; build pasca-revert identik byte dengan baseline v3.20.21.
10. **Item 5 — `tests/ub-style-precache.test.js` (BARU, +114, 2 tes)** — `ub-5a` (hubungan metode precache, 82 entri: per-entri 2.562.496 = unik 2.218.667 + satu index.html 343.829) dan `ub-3-lock` (kunci keputusan item 3: style tetap inline; percobaan ulang harus memperbarui tes ini + melampirkan angka ukur). Alat ukur (`ub-measure-precache.mjs`, `ub-probe-fcp.mjs`, `ub-probe-lcp.mjs`) + log mentah (10 log, `ub-measure-logs/`) + catatan worker (`UB-PRECACHE-NOTE.md`) disimpan di `~/workspace/ub-work/` (di luar repo, seperti `~/workspace/7d-work/` untuk 7d) — BUKAN di repo.
11. **Item 6 — bersih-bersih worktree** (di luar repo; daftar di change log): tiap worktree diverifikasi `git branch --merged origin/main` sebelum dihapus; worktree utama dan worktree integrasi tidak pernah jadi kandidat.
12. **Version bump → v3.20.22 (3020022)** (saat integrasi): `package.json`, `src/Index.html` (meta app-version + navUpdatesVersion), `src/updates.html` (entri rilis baru berbahasa Indonesia + entri 3.20.21 jadi `<details>` + "Menampilkan 43 rilis"), `README.md` (header + badge + entri changelog baru), pin versi di tes (`tests/android-m3-ui.test.js`, `tests/pro-web-ui.test.js`, `tests/wave-v320-upgrades.test.js`). `versionCode` dihitung otomatis dari versi oleh `build.mjs` (`parseVersionCode`: major*1000000+minor*1000+patch → 3020022).
13. **Temuan verifikasi — `tests/wave3-edge-functions.test.js` (stub `localToday`, test-only)** — `localToday: () => '2026-11-28'` (hardcode tanggal penulisan tes) → menghitung tanggal lokal sebenarnya (`getFullYear()`/`getMonth()`/`getDate()` dengan rumus yang sama seperti tes kuota). Tidak ada perubahan perilaku aplikasi (`web/ui-ai.js` sudah benar — memakai `localToday()`). Tanpa perbaikan ini suite gagal 644/645 di WIB setelah tengah malam lokal (dan di kedua zona waktu mulai 07:00 WIB 29 Nov).

## Verifikasi

- **PASS (`node --test`, TZ=Asia/Jakarta)**: **645/645 lolos, 0 gagal** — baseline 626 + 15 (item 1) + 2 (item 2+4) + 2 (item 3/5) — setelah integrasi + bump versi + perbaikan stub `localToday` (temuan verifikasi: sebelum perbaikan, run WIB 29 Nov 00:04 gagal 644/645 pada tes kuota harian AI 3.5 karena stub hardcoded '2026-11-28'; setelah perbaikan, exit 0). (Per cabang pekerja: 641/641 item 1, 628/628 item 2+4, 628/628 item 3/5 — semuanya WIB dan UTC.)
- **PASS (`node --test`, TZ=UTC)**: **645/645 lolos, 0 gagal**.
- **PASS (`node scripts/check-syntax.mjs`)**: sintaks terverifikasi (107+ JS/MJS, 14 TypeScript, skrip inline HTML — angka persis dari run integrasi dicatat di change log).
- **PASS (`node build.mjs`)**: `dist/version.json` **v3.20.22 / 3020022**; 57 file `dist/app/`; 57 tag `<script defer>`; `supabase.js` TANPA defer (tetap sinkron); 3 preload; CSP `script-src 'self'` utuh; subset Phosphor utuh; SW precache 82 entri.
- **PASS (Konoha `website_ai_detector` pada src/)**: skor 0 = Human-Built (dijalankan koordinator saat integrasi; angka persis di change log).
- **PASS (`git diff --check`)**: keluar kode `0`.
- **PASS (pengukuran item 3/5)**: lihat tabel di Temuan — angka Slow 4G LCP/FCP 2 run per kondisi (item 3) dan byte precache 2 metode + run Chromium ganda yang identik (item 5).
- **Catatan kejujuran selama pengerjaan**: (a) Lingkungan tes disiapkan seperti pelajaran PR #12: symlink `node_modules` (hanya baca) dari worktree utama + SALINAN NYATA `web/vendor/` — keduanya dihapus sebelum PR dibuka. (b) Pekerja item 1 dan 2 tidak menjalankan Konoha detector — koordinator yang menjalankan saat integrasi; tidak ada skor yang dikarang di sini. (c) Angka "33.642 byte" dari brief sweep adalah artefak regex (lihat Temuan item 3) — audit ini memakai 29.570 byte.

## Belum Diverifikasi

- Penghapusan akun Google-only end-to-end terhadap Supabase sungguhan dari halaman standalone (tidak ada penghapusan akun nyata yang dilakukan dari VM ini) — butuh uji manual Liandi: jalur cepat (baru login Google), jalur login ulang (sesi > 10 menit, browser DAN Android via browser HP), jalur batal, regresi akun password, tanpa-sesi + "Masuk dengan Google" (langkah lengkap di change log).
- `'Ya, Putuskan'` mode Inggris + spot-check ID/EN layar akun di perangkat sungguhan (verifikasi runtime hanya lewat tes vm dengan kamus asli + stub Swal, bukan browser/perangkat nyata — alur yang butuh sesi login belum diklik sungguhan).
- First paint di 4G pelan + offline reload di HP Liandi (ukuran sandbox: salinan lokal `dist/`, bukan situs live; skor Lighthouse dan HP sungguhan tidak terukur di sandbox — keterbatasan yang sama seperti audit 7d).
- Keputusan merge oleh Paijo (verifikasi independen + CI `verify` pada PR).
