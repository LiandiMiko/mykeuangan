# Budaya audit MyKeuGuech

Ini rujukan untuk setiap agen yang membangun, mereview, atau merilis. Dokumen ini dibaca saat [`AGENTS.md`](../AGENTS.md) menunjuk ke sini. Prinsip utamanya: **setiap klaim punya bukti**, dan bukti yang belum ada ditulis sebagai "belum diverifikasi", bukan dihilangkan.

## Bukti

- Klaim di PR atau catatan audit menyebut buktinya: perintah dan hasilnya (jumlah pass/fail per TZ), link run Actions, SHA commit, atau query read-only ke produksi.
- Bedakan dengan tegas **terbukti** (dijalankan dan lulus), **teruji sintetis** (demo/fake/Docker), dan **belum diverifikasi** (perangkat fisik, WebView Telegram, OAuth nyata). Yang terakhir tetap dicantumkan.
- Angka performa disertai cara ukurnya (CPU throttle, jumlah transaksi, satu atau beberapa kali ukur).
- Saat melanjutkan pekerjaan agen lain, klaimnya diperlakukan sebagai klaim yang perlu dicek, bukan sebagai fakta.

## Tes

Langkah standar sebelum PR:

```bash
npm run build:css
npm run build
TZ=UTC node --test --test-concurrency=1 tests/*.test.js
TZ=Asia/Jakarta node --test --test-concurrency=1 tests/*.test.js
```

- **Windows:** checkout CRLF menggagalkan sebagian tes. Jalankan tes di checkout LF terpisah:

  ```bash
  git -c core.autocrlf=false worktree add --detach <dir> <commit>
  ```

  Buat junction `node_modules` ke checkout utama (`cmd /c mklink /J`) dan salin `web/vendor`. Saat membersihkan, hapus junction itu dulu baru jalankan `git worktree remove`. Dengan urutan ini `node_modules` bersama tidak ikut terhapus. Di Windows, `tests/migration-drift-gate.test.js` memang gagal; CI Linux yang menjadi acuannya.
- **SQL:** migrasi baru membawa regresi di `tests/sql/` dan didaftarkan di `tests/sql/ci-run-release-migrations.sh`. Regresi ini dijalankan di Docker `postgres:17` (jalur fresh-feature dan upgrade-v32052).
- **Edge:** `deno lint` dan `deno check --frozen` harus tanpa error. Workflow `edge-functions.yml` menolak exit non-nol.
- **Tampilan:** cek dengan Playwright atau browser di 390 dan 1280 px, terang dan gelap. Hasilnya disebut di catatan audit.
- **Menulis tes:** tes baru menguji fungsi murni ditambah wiring. Tes yang memastikan bug sudah diperbaiki harus gagal di kode lama; sebutkan bahwa itu sudah dicek.

## Review keamanan

Setiap branch fitur direview oleh agen atau sesi yang tidak menulis kodenya. Mode review adalah hanya baca. Cakupannya disesuaikan dengan diff:

- **XSS:** data pengguna masuk ke HTML, atribut, `<style>`, Swal `html`, pesan Telegram (`parse_mode`), atau canvas.
- **Otorisasi:** RLS, `SECURITY DEFINER` dengan `search_path`, grant ke `anon`/`authenticated`, IDOR lewat ID di URL atau callback, dan re-auth admin.
- **Integritas data:**
  - hitungan ganda di saldo, utang, atau kekayaan bersih;
  - penulisan diam-diam saat render;
  - replay atau klik ganda;
  - konflik versi;
  - restore yang menimpa data.
- **Antrean offline:** target yang benar, konflik yang diparkir, dan follow-up.
- **Layar kunci PIN:** sheet atau modal tidak boleh tampil di atasnya.
- **Ekspor:** injeksi formula CSV, termasuk pemisah `;` di Excel id-ID; secret yang ikut terekspor; nama berkas.
- **Sumber pihak ketiga:** validasi rentang dan perlindungan dari lonjakan nilai.

Format setiap temuan:

| Kolom | Isi |
|---|---|
| Lokasi | `file:baris` |
| Skenario | input konkret → akibat |
| Severity | critical / high / medium / low / info, beserta alasannya |
| Perbaikan | perubahan terkecil yang menutupnya |

Patokan severity:

- **High:** membobol kontrol yang eksplisit dan punya akibat nyata.
- **Medium:** pelanggaran batas yang dampaknya terbatas, atau kehilangan data pengguna lewat alur normal.
- **Low:** butuh syarat yang jarang terjadi atau dampaknya kecil.

Saran best-practice yang tidak punya jalur kerusakan tidak dilaporkan sebagai temuan.

Sesudah perbaikan, delta perbaikan direview ulang. Sisa yang diterima sebagai risiko dicatat dengan alasannya.

## Rilis

### Versi

Nomor versi naik di:

- `package.json`;
- `package-lock.json` (dua tempat);
- `src/Index.html` (`app-version` dan `navUpdatesVersion`);
- `README.md` (kepala dan badge);
- `docs/SETUP.md` (nama berkas APK/AAB di bagian Android);
- tes versi.

Daftar tes versi diperoleh lewat `git grep -l "<versi lama>" -- tests`. `tests/release-reconciliation.test.js` mengunci sinkronisasinya. `appUpdate.minSupportedVersion` hanya dinaikkan bila ada alasan kuat yang dicatat.

### Kartu "Yang Baru"

Kartu ditulis di `src/updates.html`, disisipkan sesudah penanda `<!-- LATEST RELEASE (OPEN CARD) -->`:

- Isinya dua bahasa: ID, lalu blok `lang="en"`.
- Setiap fitur yang punya lokasi di aplikasi diberi tombol "Lihat". Targetnya terdaftar di `RELEASE_FEATURE_TARGETS` (`web/ui-feat-updates.js`), dan jangkarnya ada di `src/*.html` (lihat [`WHATSNEW-KLIK.md`](WHATSNEW-KLIK.md)).
- Kartu rilis sebelumnya dilipat, lalu `data-latest-version`, `Update vX` di kepala, dan jumlah "Menampilkan N rilis" diperbarui.
- Teksnya ditulis untuk pengguna: apa yang berubah dan cara memakainya, tanpa istilah internal.
- Kartu hanya mengumumkan fitur yang sudah aktif bagi pengguna saat rilis. Fitur bot atau server yang belum di-deploy belum boleh masuk kartu.
- `tests/guardrail-kartu-rilis.test.js` memeriksa kartu terbaru: dua `<dl>` tertutup (ID lalu EN, tidak bersarang), jumlah fitur ID = EN, blok EN tanpa kalimat Indonesia, dan isinya bukan salinan kartu lama.
- Memperbaiki teks kartu tanpa rilis APK: pakai `[web-only]` di pesan commit merge.

### Catatan audit

Setiap rilis membawa satu berkas `anti-slop/audit-NNN-<topik>-<tanggal>.md`:

- NNN adalah nomor berikutnya sesudah yang terbesar.
- Isinya menyebut versi `vX.Y.Z` dan baseline SHA.
- Bagian yang **wajib** ada:
  1. **Implementasi:** tabel ID → perubahan.
  2. **Review keamanan:** tabel temuan dengan kolom Severity → status (diperbaiki / diterima beserta alasan). Tulis baris `Reviewer:` yang menyebut agen atau vendor reviewer, dan apakah ia sesi lain dari penulis.
  3. **Verifikasi:** tabel pemeriksaan → status → bukti. Wajib memuat hasil suite penuh `UTC` dan `Asia/Jakarta` dalam bentuk angka pass/total (misalnya `UTC 1.893/1.893`), run Actions, dan probe produksi. Untuk versi sesudah v3.40.0, angka suite dan baris `Reviewer:` dikunci `tests/guardrail-agen.test.js`.
  4. **Pemulihan:** cara revert atau menonaktifkan bila terjadi regresi, termasuk urutan produksi.
- Bagian tambahan bila relevan: catatan integrasi (konflik merge, tes yang gagal acak beserta perbaikannya) dan hal yang belum diverifikasi.

### PR dan merge

- Body PR memuat ringkasan (diff tree), bukti sebelum/sesudah, dan bahaya merge (one-way/two-way door, blast radius).
- Merge hanya sesudah semua check hijau: verify, E2E, gitleaks, release migrations, wallet-ownership, dan Edge Functions bila fungsi berubah.
- Sesudah merge, workflow Android menerbitkan APK untuk setiap kenaikan versi. Verifikasi asetnya di Releases API dan `app-version` di Pages.
- **Merge yang menaikkan versi = rilis publik APK.** Catatan audit menyebut hal ini. Fitur yang belum diuji di perangkat fisik dicatat sebagai "belum diverifikasi di perangkat" di catatan audit dan di serah terima, bukan "tidak dipublikasikan".

## Produksi

Urutan tetap untuk setiap perubahan produksi:

1. Siapkan dan uji semuanya di lokal/CI lebih dulu. Untuk migrasi, sertakan regresi SQL. Suite penuh harus **hijau di CI pada commit yang akan dipasang**; hasil hijau sebagian tidak cukup.
2. Minta izin pemilik dengan daftar tindakan yang tepat: nama migrasi, fungsi yang di-deploy (lengkap dengan `verify_jwt`), blok jadwal, dan run percobaan. Tunggu jawaban di chat, lalu catat kutipan dan waktunya di `docs/log-produksi.json`, bersama `permintaan`: teks tindakan dan target persis seperti yang diajukan sebelum izin. Tes guardrail menolak migrasi terpasang yang tidak punya entri di log ini, dan entri baru tanpa `permintaan`.
3. Pasang migrasi lewat MCP `apply_migration` dengan nama yang sama dengan berkasnya. Konfirmasi MCP kedaluwarsa sekitar 10 menit, jadi minta ulang bila lewat.
4. Catat `ledgerVersion` dari buku besar ke manifest (`status: "applied"`), lalu ubah langkah di `docs/SETUP.md` menjadi "Sudah terpasang".
5. Deploy fungsi bersama semua berkasnya plus `../_shared/*`, lalu probe:
   - POST tanpa secret → 401/403;
   - OPTIONS → 204;
   - GET yang tidak didukung → 405.
6. Jalankan job baru sekali secara manual, lalu cek `cron_job_runs` dan tabel targetnya.
7. Tulis semuanya di bagian verifikasi catatan audit dan lengkapi `bukti` di `docs/log-produksi.json`, termasuk deploy Edge Function (fungsi dan versinya).

Kondisi produksi dibaca dengan query read-only: `supabase_migrations.schema_migrations`, `cron.job`, `cron_job_runs`, dan daftar Edge Function. Fitur yang menghapus data (misalnya `mk-account-cleanup`) tetap dijeda sampai pemilik menyetujui pengaktifannya secara khusus.

## Konflik merge yang biasa terjadi

- **`build.mjs` `LAZY_MODULES`, `web/lazy-modules.js`, dan `tests/wave7d-performa.test.js`:** gabungkan kedua sisi. `ui-category-icons.js` tetap terakhir.
- **`tests/ub-style-precache.test.js`:** hitung ulang jumlahnya, yaitu jumlah lama ditambah modul dari kedua sisi.
- **`src/i18n.html`:** gabungkan kedua blok, lalu pastikan tidak ada kunci ganda.
- **Migrasi dan manifest:** entri yang sudah terpasang di produksi diletakkan lebih dulu. Migrasi yang belum terpasang diberi stempel waktu ulang supaya lebih baru dari yang terpasang (diperiksa `tests/guardrail-agen.test.js`), dan nomor langkahnya di `docs/SETUP.md` digeser.
- **Nomor versi bentrok** karena agen lain sudah merilis: naikkan ke versi sesudah `origin/main`, lalu ganti label versi hanya pada baris tambahan branch itu.

## Jebakan yang sudah diketahui

- Transaksi tanpa dompet dibebankan ke dompet **pertama** (`computeWalletBalances`).
- Kategori `utang`/`piutang` dan "Penyesuaian Saldo" bukan arus belanja atau penghasilan (`isNonFlowCategory`). Transfer jenis `investasi` disimpan di `DB.transfers`, bukan di transaksi.
- `rtk` dan `gh` mungkin tidak terpasang. GitHub API bisa dipakai lewat `curl -H "User-Agent: mykeu-check"`.
- Body PR tidak boleh menyebut nama agen dengan `@`.
- Tes yang memeriksa substring di data acak (timestamp, ciphertext, DER) rawan gagal acak. Periksa strukturnya, bukan panjang atau substringnya.
