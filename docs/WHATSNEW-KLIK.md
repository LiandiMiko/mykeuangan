# What's New Bisa Diklik ke Fitur — Aturan Rilis

Perintah Liandi 11 Des 2026: entri Riwayat Pembaruan (What's New) yang
punya lokasi fitur harus bisa diklik dan langsung membuka fitur itu.

## Aturan wajib setiap rilis berikutnya

1. Setiap poin kartu rilis di `src/updates.html` yang menyebut
   fitur/tampilan dengan lokasi nyata di aplikasi **wajib** diberi
   tombol "Lihat":
   `<button type="button" class="mk-release-go" data-action="openReleaseTarget" data-args='["<kunci>"]' aria-label="Lihat langsung: <nama fitur>"><span data-i18n="updates.see_feature">Lihat</span> <i class="ph ph-caret-right" aria-hidden="true"></i></button>`
   ditaruh di dalam `<dt>` poin tersebut (versi Indonesia dan English).
   `aria-label` ikut bahasa kartunya: kartu English (`<dl lang="en">`)
   wajib Inggris, mis. `aria-label="See it directly: Zakat in Budgeting"`
   — jangan menyalin label Indonesia ke kartu English.
2. `<kunci>` harus ada di registry `RELEASE_FEATURE_TARGETS`
   (`web/ui-feat-updates.js`): `{ view, anchor?, fallbackAnchor?,
   demoAnchor?, openDetails?, label }`. Target baru = tambah entri
   registry dulu. `demoAnchor` = elemen kontrol yang hidup di luar
   view terkunci demo (mis. banner demo); `fallbackAnchor` = bagian
   relevan bila anchor utama tersembunyi (panel kosong, tema lain).
3. Perbaikan tak terlihat (server, CI, drift, performa internal)
   **jangan dikarang targetnya** — biarkan teks biasa.
4. `tests/whatsnew-klik-target.test.js` menjaga: semua kunci tombol
   valid, view dikenal, elemen tujuan benar-benar ada di `src/*.html`
   (atau `web/ui-shell.js` untuk `demoAnchor` banner), aria-label
   kartu English berbahasa Inggris. Suite merah = target basi,
   perbaiki sebelum rilis.

## Perilaku klik (`openReleaseTarget`)

- Pindah tab tujuan (`switchView`), buka `<details>` bila perlu
  (mis. Split Bill), scroll ke bagian fitur, sorotan ring
  `.mk-release-highlight` hilang sendiri ±2,6 detik, fokus pindah ke
  bagian tujuan untuk keyboard/screen reader.
- `prefers-reduced-motion`: scroll instan, tanpa transisi sorotan.
- Mode Demo: tujuan terkunci (Pengaturan/Aset/AI/Admin/Utang)
  menampilkan gerbang demo yang jujur, bukan layar blank.
  Pengecualian `demoAnchor`: backsound Pixel di demo menyorot tombol
  kontrol di banner demo (`#demoPixelBgmMuteBtn`) tanpa pindah view
  dan tanpa gerbang daftar — kontrolnya memang bisa dicoba di demo.
- Backsound Pixel di tema non-Pixel: kontrolnya tersembunyi
  (`.mk-pixel-bgm-only`), jadi klik tidak menyorot judul view.
  Akun asli dibawa ke Pengaturan dan pemilih tema
  (`#settingsThemeRow`) disorot + petunjuk "backsound hanya ada di
  tema Pixel"; di demo tetap di halaman Pembaruan dengan petunjuk
  yang sama (kontrol banner baru muncul sesudah tema Pixel aktif).
- Terkunci PIN: klik tidak menavigasi dan memberi petunjuk jujur
  "buka kunci PIN dulu" (non-modal, di bawah lapisan dialog).
  Pagarnya sebatas cek flag sesi (`mk_app_pin_hash` ada +
  `sessionStorage.mk_pin_unlocked !== '1'`) — itu **bukan** bukti
  prompt PIN/biometrik sedang tampil dan bukan gerbang keamanan
  tersendiri; jangan mengklaim lebih dari itu.
- Panel tujuan kosong/tersembunyi (mis. langganan belum ada): jatuh
  ke `fallbackAnchor` (bagian induknya).

## Utang tercatat (penantang PR #86, belum dikerjakan)

- R5 dan R6 (ringan) dari laporan penantang What's New klik PR #86:
  sengaja belum ditambal di putaran tambal S1/R1–R4 ini; detailnya
  ada di laporan penantang tersebut, kerjakan pada gelombang
  berikutnya yang menyentuh What's New.
