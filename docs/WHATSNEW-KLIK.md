# What's New Bisa Diklik ke Fitur — Aturan Rilis

Perintah Liandi 11 Des 2026: entri Riwayat Pembaruan (What's New) yang
punya lokasi fitur harus bisa diklik dan langsung membuka fitur itu.

## Aturan wajib setiap rilis berikutnya

1. Setiap poin kartu rilis di `src/updates.html` yang menyebut
   fitur/tampilan dengan lokasi nyata di aplikasi **wajib** diberi
   tombol "Lihat":
   `<button type="button" class="mk-release-go" data-action="openReleaseTarget" data-args='["<kunci>"]' aria-label="Lihat langsung: <nama fitur>"><span data-i18n="updates.see_feature">Lihat</span> <i class="ph ph-caret-right" aria-hidden="true"></i></button>`
   ditaruh di dalam `<dt>` poin tersebut (versi Indonesia dan English).
2. `<kunci>` harus ada di registry `RELEASE_FEATURE_TARGETS`
   (`web/ui-feat-updates.js`): `{ view, anchor?, fallbackAnchor?,
   openDetails?, label }`. Target baru = tambah entri registry dulu.
3. Perbaikan tak terlihat (server, CI, drift, performa internal)
   **jangan dikarang targetnya** — biarkan teks biasa.
4. `tests/whatsnew-klik-target.test.js` menjaga: semua kunci tombol
   valid, view dikenal, elemen tujuan benar-benar ada di `src/*.html`.
   Suite merah = target basi, perbaiki sebelum rilis.

## Perilaku klik (`openReleaseTarget`)

- Pindah tab tujuan (`switchView`), buka `<details>` bila perlu
  (mis. Split Bill), scroll ke bagian fitur, sorotan ring
  `.mk-release-highlight` hilang sendiri ±2,6 detik, fokus pindah ke
  bagian tujuan untuk keyboard/screen reader.
- `prefers-reduced-motion`: scroll instan, tanpa transisi sorotan.
- Mode Demo: tujuan terkunci (Pengaturan/Aset/AI/Admin/Utang)
  menampilkan gerbang demo yang jujur, bukan layar blank.
- Terkunci PIN/biometrik: klik tidak menavigasi di balik layar kunci.
- Panel tujuan kosong/tersembunyi (mis. langganan belum ada): jatuh
  ke `fallbackAnchor` (bagian induknya).
