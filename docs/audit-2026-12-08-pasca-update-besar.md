# Audit Pasca Update Besar v3.21.1 — Perbaikan v3.21.2

Tanggal: 8 Desember 2026. Audit lima sudut sesudah update besar
v3.21.0/v3.21.1 menemukan bug terbukti kelompok A–I di bawah.
Semuanya diperbaiki dalam satu PR (branch `audit/pasca-update-besar`),
dengan tes regresi `tests/audit-pasca-update-besar.test.js` (13 tes)
+ 3 tes handler baru di `tests/webauthn.test.js`. Migrasi hanya file
di PR — **tidak diterapkan ke produksi dari pekerjaan ini**; urutan
pasang setelah merge ada di bagian akhir.

## A. Bot Telegram buta mata uang (P0) — diperbaiki

- `getWallets` mengambil `currency`. Pencatatan bot (tambah, AI,
  media, batch, utang/piutang, ganti dompet konfirmasi) hanya dompet
  IDR; default = dompet IDR pertama; tanpa dompet IDR ditolak jelas;
  dompet valas yang disebut eksplisit ditolak dengan arahan ke
  aplikasi, bukan dialihkan diam-diam.
- `/transfer` dan `/tarik` menolak bila salah satu dompet bukan IDR
  (sebelumnya insert langsung tanpa `to_nominal`, transfer IDR→USD
  menciptakan saldo `$nominal`). Insert IDR kini eksplisit
  `from_currency/to_currency = IDR`.
- `saveTx` pertahanan terakhir: dompet tujuan diverifikasi IDR di
  server sebelum insert (menutup undo/confirm/utang).
- Total kas/kekayaan bersih/laporan bot (status, saldo, bulan,
  cari, budget, insight, rekap harian/mingguan) hanya IDR dan
  berlabel; saldo valas tampil per dompet dengan mata uangnya;
  sisi masuk transfer memakai `to_nominal`.
- Utang/piutang bot diatribusikan ke dompet IDR pertama.
- Bukti: handler dijalankan sungguhan di tes (fake Supabase):
  transfer IDR→USD 0 insert, tarik bank valas ditolak, utang masuk
  dompet IDR, kas IDR persis, `to_nominal` dipakai.

## B. Recurring auto-post ke dompet valas (P0) — diperbaiki

- Migrasi `20261208050000_recurring_idr_wallet_guard.sql`:
  `post_recurring_occurrence_v2` default hanya dompet IDR pertama;
  `p_wallet_id` non-IDR → status `foreign_wallet_rejected`; tidak
  ada dompet IDR → status `no_idr_wallet` (skip tercatat, `last_run`
  tidak maju). Blok lain identik dengan definisi aktif
  `20261208020000`; revoke dari `public, anon`.
- Klien: pemilih dompet batch recurring hanya IDR
  (`walletOptions(..., { idrOnly: true })`), tanpa dompet IDR batch
  dan catat-satuan menolak dengan pesan jelas (jalur catat satuan
  sebelumnya juga jatuh ke `wallets[0]`), status penolakan server
  ditampilkan ke pengguna.

## C. Filter IDR — diperbaiki

- `ui-budget.js`: realisasi kategori, daftar transaksi kategori,
  dan luar-budget hanya IDR (konsisten dengan `summarizePeriod`).
- `ui-calendar.js`: total harian/footer hanya IDR; transaksi valas
  tetap terhitung aktivitas dan tampil di modal hari dengan mata
  uangnya.
- `ui-debts.js`: pemilih dompet transaksi utang/piutang hanya IDR.
- `detectRecurringCandidates`: hanya pola IDR, termasuk transaksi
  lama tanpa `currency` yang dompetnya valas (`options.wallets`
  diteruskan pemanggil).
- Impor CSV (`transaction-import.js` + `ui-reports.js`): default,
  pilihan eksplisit, dan kolom dompet per baris hanya IDR; tanpa
  dompet IDR impor ditolak jelas (kunci i18n baru
  `lap.import_no_idr_wallet`).

## D. Form nominal valas (UX P1) — diperbaiki

- Prefiks nominal mengikuti simbol mata uang dompet
  (`currencySymbol` baru di core); chip +25rb..+500rb sembunyi untuk
  valas; label porsi split/reimburse mengikuti mata uang.
- Ganti dompet oleh pengguna saat angka terisi dan mata uang beda:
  nominal/porsi dikosongkan + pesan, tidak diam-diam berubah arti.
  Pengisian programatik (edit/duplikat) tidak ikut terhapus.
- Split/reimburse/split-kategori membaca nominal sadar mata uang
  (`parseMoneyInput` + `currencyDecimal`); default reimburse dan
  duplikat mempertahankan sen persis lewat `formatMoneyInputValue`
  baru (juga duplikat transfer nominal/fee/nominal masuk; JPY/IDR
  tanpa desimal). Pesan sukses split/reimburse memakai mata uang
  dompet, bukan selalu Rupiah.

## E. Restore mata uang — diperbaiki

- `prepareBackupRestorePayload`: transaksi backup dengan currency
  ≠ mata uang dompet tujuan (existing + dompet baru dari backup)
  ditolak keras dengan pesan; currency yang ada tapi tak dikenal
  ditolak (tidak dinormalisasi diam-diam ke IDR); transaksi valas
  tanpa dompet ditolak. Backup lama tanpa field currency tetap IDR.
- Transfer backup diperlakukan sama (tak dikenal / mismatch asal /
  tujuan ditolak).

## F. Passkey enrollment bypass re-auth admin (P1) — diperbaiki

Pilihan desain: untuk akun admin, **begin dan finish-enrollment**
wajib bukti segar — password admin sendiri terverifikasi server-side
(sesi segar dicabut scope local), atau untuk admin Google-only token
OAuth segar pola `amr + iat` ≤10 menit yang sama dengan
`admin-reauth`. Passkey lama tidak dipilih sebagai bukti enrollment:
assertion dua tahap menambah kompleksitas, dan admin yang kehilangan
passkey lama tetap punya jalur password/Google. Kegagalan dicatat di
`admin_reauth_attempts` (aksi `enroll_passkey`) + audit
`reauth_failed`, lockout 5 gagal/15 menit yang sama. Kredensial baru
tidak pernah tersimpan tanpa bukti segar di finish, jadi tidak bisa
dipakai `admin_reauth` dari sesi curian. Non-admin tidak berubah.
Klien: admin ber-password diminta password sebelum enrollment; admin
Google-only memakai token sesi Google yang masih segar, selain itu
diminta login ulang Google lalu daftar dalam 10 menit.
Bukti: 3 tes handler baru (tanpa bukti 403 + 0 challenge, password
salah tercatat, finish tanpa bukti 0 kredensial, OAuth basi ditolak,
OAuth segar lolos).

## G. Google-only biolock lockout permanen (P1) — diperbaiki

- Dialog terkunci tanpa `passwordWrap` pada akun Google-only kini
  menawarkan "Masuk Ulang Google & Reset Kunci": konfirmasi dengan
  peringatan antrean offline lokal bisa hilang + data server utuh,
  lalu login ulang Google (redirect/native, `prompt:
  select_account`) atau langsung reset bila sesi Google masih segar.
- Resume di awal gerbang kunci memeriksa pending (≤30 menit), user
  sama, Google-only, dan token OAuth segar (`amr+iat`) sebelum
  reset. Reset menghapus blob, hash/salt, wrap DEK, ikatan sesi,
  kredensial biometrik lokal, arsip + history + retired per-uid,
  dan memasang `mk_offline_pin_disabled_v2:<uid>` agar blob rusak
  tidak dipulihkan `switchQueueIdentity` saat login berikutnya.
- Bukti: `resetLocalBiolockMaterial` dijalankan sungguhan di tes
  (arsip user lain utuh, penanda disabled terpasang).

## H. Drift grant produksi (P2) — migrasi defensif

`20261208060000_grant_hardening.sql` (idempoten, cek keberadaan
objek dengan `to_regclass`/`to_regprocedure`):

- `revoke all from anon` untuk semua tabel + sequence lama `public`.
- Lima fungsi workspace SECURITY DEFINER (`get_workspace_members_info`,
  `create_shared_workspace`, `is_workspace_member`,
  `create_workspace_invite`, `join_workspace_by_code`): revoke
  execute dari `public, anon`, grant execute `authenticated`.
- `transaction_attachments`: authenticated hanya
  `select, insert, delete`.
- `alter default privileges` (role postgres/supabase_admin bila ada
  + role saat ini): objek baru tidak otomatis grant ke
  anon/authenticated. **Konsekuensi migrasi berikutnya: wajib grant
  eksplisit seminimal mungkin + RLS**; lupa grant = gagal lantang,
  bukan terbuka diam-diam. `service_role` sengaja tidak dicabut
  (edge functions mengandalkannya).

## I. P2 cepat — diperbaiki

- Widget snapshot termask didorong saat logout (sebelum signOut).
- Cache hasil analisis AI ke `sessionStorage` saat kunci aktif
  (pola chat), salinan `localStorage` lama dibersihkan.
- `admin-user-ops delete_user` membersihkan berkas foto struk
  seperti `delete-account` (best-effort + log, sesudah audit,
  sebelum deleteUser).
- Banner + dialog batch recurring: total dipisah Keluar/Masuk,
  tidak lagi "Total tagihan" gabungan.
- Subtitle tema menyebut Ramp (ID/EN + fallback settings);
  fallback/migrasi Indigo dihapus (`theme-indigo` lama dikoersi
  Forest oleh `setTheme`).
- Copy getar jujur: bunyi ikut Bisu/volume, getar tidak ikut Bisu.
- `rec.day_prefix` EN = "On day".
- Badge "Menunggu sinkron" `bg-amber-800` + teks putih (kontras AA
  untuk teks 10px).
- Touch target ganti/hapus/batal foto dan tombol kartu recurring
  ≥44px (`min-h-11`/`w-11 h-11`).
- `FREQ_LABELS` mengikuti bahasa (kunci `rec.freq_*` ID/EN,
  termasuk opsi form).

## Ditunda (P2/P3) — dengan alasan

- **Lockout re-auth paralel atomik**: hitung gagal lalu catat masih
  dua langkah; memperbaikinya butuh RPC atomik + migrasi tersendiri
  dan pengujian konkurensi. Risiko terbatas oleh lockout yang sudah
  ada; jadwalkan sebagai pekerjaan keamanan tersendiri.
- **Kuota byte struk deklarasi klien**: kuota saat ini percaya
  ukuran yang dideklarasikan klien; penegakan byte asli butuh
  pemeriksaan di storage/edge saat unggah. Bukan jalur kehilangan
  data; ditunda agar tidak mencampur perubahan storage di PR ini.
- **Penyapu berkas yatim berkala**: butuh job terjadwal + kebijakan
  retensi (berapa lama berkas tanpa baris dianggap yatim). Cleanup
  saat hapus akun/transaksi sudah ada; penyapu adalah operasional
  baru yang perlu keputusan retensi.
- **`passwordWrap` basi**: bungkus password lama bisa tertinggal
  sesudah ganti password; memperbaikinya butuh alur re-wrap saat
  ganti password + tes perangkat. Jalan biometrik tetap utama.
- **Saldo yatim klien vs server**: rekonsiliasi saldo dompet yatim
  butuh keputusan produk (tampilkan/perbaiki/abaikan) dan data
  produksi untuk membuktikan bentuk yatimnya.
- **Split bill non-atomik**: dua insert terpisah; atomik butuh RPC
  server baru + migrasi. Kegagalan di tengah sudah terlihat pengguna
  dan bisa dikoreksi manual; RPC adalah gelombang tersendiri.
- **Anchor rekomendasi clamp hari**: rekomendasi tanggal 31 di bulan
  pendek; dampak kosmetik pada saran, bukan pencatatan.
- **Skip periode lewat**: melewati kemunculan yang sudah lewat
  belum didukung UI; perlu desain interaksi agar tidak salah skip.
- **Runway tagihan lewat tempo**: proyeksi runway belum memasukkan
  tagihan yang sudah lewat tempo secara khusus; butuh definisi
  produk agar tidak dobel hitung dengan saldo saat ini.
- **Dedup restore `skippedDates`**: restore bisa menggandakan
  tanggal skip; dampaknya jadwal yang sama dilewati (idempoten
  secara perilaku), perbaikan dedup aman dilakukan terpisah.
- **Ringkasan recurring bulanan**: fitur ringkasan baru, bukan bug;
  menunggu prioritas produk.
- **i18n hardcoded luas**: banyak string Indonesia hardcoded di luar
  kamus; menerjemahkan semuanya adalah pekerjaan besar tersendiri
  (yang disentuh PR ini sudah memakai kunci i18n).
- **Viewer foto navigasi/zoom**: peningkatan UX penampil struk,
  bukan bug; menunggu prioritas.
- **`mission.css` mati**: CSS tema Mission Control yang sudah
  dihapus masih tertinggal; menghapusnya aman tapi menyentuh build
  CSS — dilakukan terpisah agar PR ini fokus perilaku.
- **Warning konsol anonim**: peringatan konsol untuk sesi anonim
  belum ditelusuri sumbernya; tidak berdampak ke pengguna.
- **Muatan awal +8,1%**: regresi ukuran muatan awal dari update
  besar; optimasi bundle adalah pekerjaan performa tersendiri
  dengan pengukuran sebelum/sesudah.

## Verifikasi

- Tes penuh `TZ=Asia/Jakarta`: **1179/1179 lolos** (baseline 1163 +
  13 tes regresi baru `tests/audit-pasca-update-besar.test.js` + 3 tes
  handler enrollment admin di `tests/webauthn.test.js`).
- Tes penuh `TZ=UTC`: **1179/1179 lolos**.
- `npm run check:syntax`: lolos (181 JS/MJS, 15 TypeScript edge
  function, 3 skrip inline HTML).
- `npm run build`: lolos, `dist/version.json` v3.21.2.
- Playwright demo lokal (Chromium, mode demo, build dist): dashboard
  tampil v3.21.2 tanpa page error; kelima tema (Forest/Pink/Blue/
  Pixel/Ramp) berpindah class + tersimpan; backsound Pixel bermain
  (`playing: true`, konteks audio running, volume 30) sesudah klik
  pertama; form transaksi dengan dompet USD suntikan: prefiks berubah
  Rp → $, nominal IDR yang sudah terisi dikosongkan saat ganti dompet
  beda mata uang, chip +25rb..+500rb tersembunyi.

## Urutan pasang setelah merge

1. Merge PR (web v3.21.2 ter-deploy + APK debug terbit via CI).
2. Terapkan migrasi `20261208050000_recurring_idr_wallet_guard.sql`
   (B), lalu `20261208060000_grant_hardening.sql` (H). Verifikasi:
   posting recurring ke dompet valas berstatus
   `foreign_wallet_rejected`, tanpa dompet IDR `no_idr_wallet`;
   `anon` tidak punya grant tabel public; lima fungsi workspace
   tidak bisa dieksekusi anon; `transaction_attachments`
   authenticated hanya select/insert/delete.
3. Deploy edge functions yang berubah: `telegram-bot` (A),
   `webauthn` (F), `admin-user-ops` (I). Tanpa deploy ini bot masih
   buta mata uang dan enrollment admin belum wajib bukti segar.
4. Cek HP: form valas (prefiks/chip/ganti dompet), duplikat
   split/transfer valas sen persis, daftar passkey admin
   (password/Google), dialog kunci Google-only, widget sesudah
   logout, banner recurring masuk/keluar, tema Ramp di subtitle.

Catatan urutan: klien v3.21.2 aman jalan sebelum migrasi/deploy
(pemilih IDR di klien, status server baru ditampilkan generik bila
migrasi belum ada; enrollment admin dari klien baru mengirim bukti
yang diabaikan server lama). Perlindungan penuh B/F/A aktif setelah
langkah 2–3.
