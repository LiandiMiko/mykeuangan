# Audit 084: Gelombang 3 roadmap, fitur musiman (v3.29.0)

**Baseline:** `b27247f` (main, v3.28.0). Sumbernya rencana 5 gelombang Konoha yang sudah disetujui pemilik (Gate 1).

**Pembagian kerja:**
- @jonin A (branch `worktree-agent-ad99abca6a8b530d2`): Kilas Balik dan Lampiran SPT.
- @jonin B (branch `worktree-agent-a23395cb0822104ac`): amplop Ramadan, streak hemat, dan target emas.
- @akatsuki meninjau kedua branch. Perbaikannya dikerjakan oleh pembangun masing-masing.
- Parent mengintegrasikan semuanya di `release/v3.29.0`.

Rilis ini tanpa migrasi DB dan tanpa deploy Edge Function. Data baru disimpan di settings key-value milik pengguna (RLS per baris).

## Implementasi

| ID | Perubahan |
|---|---|
| KILAS-BALIK | `web/ui-kilas-balik.js` dimuat malas. **Isi rekap** per tahun kalender: pemasukan, pengeluaran, selisih, rasio menabung, 3 kategori teratas, bulan paling boros, pengeluaran tunggal terbesar, hari tanpa belanja, perubahan nilai portofolio dari snapshot, dan target tercapai. **Aturan hitung:** hanya transaksi IDR; transfer, utang/piutang, dan penyesuaian saldo dibuang, sama seperti `monthlyCashflowSeries`. **Tampilan:** sheet bergaya story yang bisa digeser dan dipakai dengan keyboard; Escape mengembalikan fokus. **Bagikan:** PNG 1080×1350 lewat canvas → `saveOrShareFile`, dengan "Sembunyikan nominal" aktif secara bawaan. **Pintu masuk:** tombol di Laporan, plus kartu musiman Dashboard 15 Des–31 Jan bila ada minimal 10 transaksi; kartu bisa ditutup per tahun. |
| LAMPIRAN-SPT | `web/ui-lampiran-spt.js` dimuat malas. **Daftar harta per 31 Des:** saldo dompet IDR dihitung dari transaksi dan transfer (011/012/019), aset dengan harga perolehan bila ada (051, 032, 036, 034, 039, 061, 043, 059, …), dan piutang (021/029). **Daftar utang:** UtangApp, kartu kredit/PayLater bersaldo minus, dan utang lainnya (101/102/109). **Pratinjau:** tabel yang bisa disunting hanya di sesi, tanpa tulis ke DB. **Unduhan:** PDF (jsPDF + autotable, SRI) dan CSV. **Disclaimer:** bukan nasihat pajak, dan nilai aset memakai kondisi saat ini. |
| AMPLOP-RAMADAN | `web/ui-amplop-ramadan.js` dimuat malas. **Tanggal:** 1 Ramadan dan 1 Syawal dihitung dengan `Intl` kalender `islamic-umalqura` (cadangan tabular ±1 hari), bisa diedit, dan diberi label perkiraan. **Amplop:** zakat fitrah (jiwa × tarif, bawaan Rp 50.000 dengan catatan BAZNAS daerah), mudik, baju Lebaran, angpao, takjil, dan hampers. THR hanya ditampilkan sebagai info. **Penulisan:** kategori dan budget baru dibuat setelah Tinjau → Konfirmasi lewat API yang sudah ada; tidak ada transaksi yang tercatat otomatis. **Ringkasan musim:** terpakai vs amplop. |
| STREAK-HEMAT | `web/ui-calendar.js`: hari tanpa pengeluaran ditandai di sel kalender, plus chip streak berjalan, terbaik tahun ini, dan jumlah bulan ini. Transfer, utang/piutang, dan penyesuaian saldo tidak dihitung sebagai belanja. Memakai tanggal lokal. Animasi kecil hanya muncul tanpa `prefers-reduced-motion`. |
| TARGET-EMAS | `web/ui-goal-gold.js` dimuat malas. **Gram** disimpan di setting baru `goalGoldGrams` `{goalId: {grams, manualPricePerGram?, priceUpdatedAt?}}`, mengikuti pola `categoryIcons`: parser, API, mock demo, cache terenkripsi, backup/restore. **Harga per gram:** rata-rata tertimbang aset emas, atau harga manual. **Simpan:** `target_amount` = gram × harga saat disimpan. **Kartu:** menampilkan "x g dari y g". Tombol "Perbarui target rupiah" hanya muncul bila harga berubah, dan tidak ada penulisan saat render. |
| RILIS | **Versi** 3.28.0 → 3.29.0. **Kartu Yang Baru** v3.29.0 (ID + EN) dengan 5 tombol Lihat. **Registry target:** `kilas-balik`, `lampiran-spt`, `amplop-ramadan`, `streak-hemat`, `target-emas`, ditambah id jangkar `lapKilasBalikBtn`, `asetSptBtn`, `dashKalenderCard`. **Precache** 106 → 110 entri (4 modul lazy baru). |

## Review keamanan @akatsuki

| Temuan | Severity | Status |
|---|---|---|
| A1: sheet Kilas Balik (z-index 95, listener di `document`) berada di atas overlay kunci PIN (z 90), sehingga rekap rupiah terbaca dan bisa dibagikan tanpa PIN setelah aplikasi terkunci karena idle | medium | Diperbaiki (`4400fd6`): sheet z 85; `closeSensitiveSheets()` di `lockForIdle()` dan `showPinLockOverlay()` |
| A2: sanitasi formula CSV bisa ditembus lewat `;` di Excel locale id-ID (`x;=HYPERLINK(...)`) | low | Diperbaiki di `ui-lampiran-spt.js` dan ekspor CSV lama `ui-export.js`, plus tes paritas |
| B1: Amplop menimpa budget periode lain tanpa terlihat (label "baru" dari baris basi, padahal versi budget lama ikut dikirim) | medium | Diperbaiki (`d1a3de0`): usulan dihitung ulang per periode, tinjau menampilkan "ubah lama → baru", peringatan amplop dobel, cek ulang sebelum menulis |
| B2: streak memutar per hari sejak transaksi paling awal; tanggal `0202-03-15` membuat dashboard terkunci sekitar 1,4 detik dan +57 MB di setiap render | medium | Diperbaiki: batas 3660 hari, `isNoSpendDate` menggantikan daftar yang terus tumbuh; tes < 50 ms |
| B3: `goalGoldGrams` ditulis utuh tanpa versi; antrean offline bisa mengembalikan gram yang sudah diubah di perangkat lain | low | Diperbaiki: API berbasis patch `{goalId, entry\|null}`, baca terkini sebelum tulis, antrean ber-target `goal:<id>` |
| R1 (review ulang `d1a3de0`): amplop berlabel "baru" dikirim tanpa versi, sehingga `api_saveBudget` mengambil versi terbaru lalu menimpa budget yang baru dibuat perangkat lain | low | Diperbaiki: item baru dikirim dengan versi `0`. `save_budget_checked` meng-insert bila baris belum ada, dan mengembalikan konflik bila baris sudah ada (`version` selalu ≥ 1) |
| R2 (review ulang `d1a3de0`): saat `api_saveGoal` offline konflik dan diparkir, patch gram untuk goal yang sama tetap terkirim di flush yang sama. Bila pengguna memilih versi server, gram menjadi baru sementara target rupiah tetap lama | low | Diterima sebagai risiko yang diketahui. Yang berubah hanya metadata gram milik pengguna sendiri, `target_amount` tidak berubah tanpa konfirmasi "Perbarui target rupiah", dan kartu menampilkan selisihnya. Perbaikan menyeluruh (menyertakan patch gram ke konflik yang diparkir) dicatat untuk gelombang berikutnya |

## Catatan integrasi

- **Konflik merge A+B** di `build.mjs`, `web/lazy-modules.js`, `tests/ub-style-precache.test.js`, dan `tests/wave7d-performa.test.js` diselesaikan dengan menyatukan kedua sisi. `ui-category-icons.js` tetap terakhir di `LAZY_MODULES`.
- **`tests/biolock-g7.test.js`** gagal acak: timestamp `createdAt` atau ciphertext bisa kebetulan memuat digit `2580`. Tes kini memeriksa per nilai teks, bukan JSON utuh.
- **Pemindai** Konoha `anti_slop` gagal jalan di lingkungan ini (`npx-cli.js` tidak ada), dan `aislop_scan` menghitung global lintas-skrip lama sebagai cacat. Komentar di modul baru ditinjau manual.

## Status verifikasi

| Pemeriksaan | Status |
|---|---|
| Suite Node branch A (`4400fd6`), checkout LF, UTC + WIB | PASS (1667/1667) |
| Suite Node branch B (`d1a3de0`), checkout LF, UTC + WIB | PASS (1672/1672) |
| Cek visual Playwright 390 dan 1280 px, terang + gelap, Mode Demo (A: 5/5; B: amplop, emas, streak) | PASS (@jonin) |
| Review ulang @akatsuki atas `f7a87dc..d1a3de0`: B1–B3 tertutup untuk skenario yang dilaporkan; sisa R1 (diperbaiki) dan R2 (diterima) | PASS |
| Suite Node penuh hasil integrasi `b493db5`, checkout LF, UTC + WIB | PASS (1704/1704) |
| Tes `tests/v329-*.test.js` sesudah perbaikan R1 | PASS (67/67) |
