# Audit 092 · Gelombang 4 · v3.40.0

Baseline `c52cab4d847974c2fb31d82f84b116138587f10f` (PR #113). Integrasi sumber `8934954` dan perbaikan `2ed62e8` pada branch `release/v3.40.0`.

## Implementasi

- Utang mencakup kartu dan PayLater, pembayaran melalui transfer serta simulasi cicilan. Arisan membedakan pencatatan uang dari penandaan setoran. Konfirmasi pengguna tetap diperlukan.
- Riwayat menggabungkan mutasi dan investasi. Budgeting menawarkan pola tagihan. Pengingat H-3 Android perlu diaktifkan per akun.
- Ekspor JSON pribadi terpisah dari cadangan untuk pemulihan. Tautan foto struk bersifat sementara. Perlakukan hasil ekspor sebagai data sensitif.
- Penyimpanan kredit dan arisan memerlukan kolom write_token. Kurs harian hanya usulan. Kedua berkas SQL yang diuji di tests/sql dipindahkan tanpa perubahan ke supabase/migrations sesudah verifikasi ledger produksi.
- Tujuh modul antarmuka dimuat malas, satu modul riwayat dimuat saat awal. Kartu ID dan EN tidak mengumumkan kurs yang belum aktif.

## Review keamanan

Review independen oleh `review_independen`, termasuk pemeriksaan ulang perbaikan.

| Temuan | Severity | Tindak lanjut |
|---|---|---|
| PDP-1, ekspor lintas sesi | High | Cek pemilik dan sesi sebelum dan sesudah membaca ruang bersama, serta sebelum menyimpan. Uji pergantian akun membatalkan ekspor. |
| A-1, penulisan bersamaan | High | Filter pemilik, cek versi saat update dan tolak benturan saat insert. Wajib pasang migrasi token sebelum klien baru. |
| A-2, transaksi arisan ganda | High | Kunci idempotensi berdasarkan grup, putaran dan jenis. Kenali penanda antrean offline. |
| H3-1, notifikasi lintas akun | High | Izin per akun, pembatalan jadwal saat sesi berubah, pesan generik tanpa nama dan nominal. |
| FX-2, pembayaran lintas mata uang | Medium | Pertahankan desimal dan isi sisi tujuan untuk pembayaran lintas mata uang. |
| H3-2, preferensi lama | Low | Bersihkan kunci pemilik saat akun dihapus. Tunggu pembatalan jadwal pemilik sebelumnya. |

## Verifikasi

| Pemeriksaan | Hasil |
|---|---|
| Kasus terarah | 138/138 termasuk kartu rilis dan sinkronisasi versi. Uji awal mengungkap 9 kegagalan terkait fixture Telegram, snapshot dan penghapusan arisan tanpa versi. |
| Suite UTC dan Asia/Jakarta | [03085a8, UTC 1.893/1.893 dan Asia/Jakarta 1.893/1.893](https://github.com/LiandiMiko/mykeuangan/actions/runs/52683309357). |
| PostgreSQL, Deno dan browser | [PostgreSQL 3/3](https://github.com/LiandiMiko/mykeuangan/actions/runs/52683309399) dan [Deno](https://github.com/LiandiMiko/mykeuangan/actions/runs/52683309365) lulus. [Browser 30/31](https://github.com/LiandiMiko/mykeuangan/actions/runs/52683309355) pada 03085a8. Chromium mengukur tombol Ramp 43,99997 px di layar 390 px. Batas tes tetap 44 px, tinggi minimum tombol aksi dinaikkan menjadi 48 px. Hasil pengujian ulang dicatat di PR #114. |
| CI sebelum migrasi | [UTC dan Asia/Jakarta 1.893/1.893 masing-masing](https://github.com/LiandiMiko/mykeuangan/actions/runs/52734456575), [browser 31/31](https://github.com/LiandiMiko/mykeuangan/actions/runs/52734456577), [SQL 3/3](https://github.com/LiandiMiko/mykeuangan/actions/runs/52734456576), [Deno lulus](https://github.com/LiandiMiko/mykeuangan/actions/runs/52734456868) pada `c52cdd2`. |
| Produksi | Ledger `20261230110910` untuk fx_rates_daily dan `20261230110928` untuk setting_write_token. Ketiga definisi fungsi cocok dengan SQL yang diuji. RLS kurs aktif, klien tidak dapat menulis. Trigger terbatas pada dua kunci. Izin di docs/log-produksi.json. |
| Aktivasi kurs | Tabel kosong saat verifikasi. Job dan deploy bot belum dijalankan. Cron cleanup tetap dijeda. |
| Perangkat | QA HP fisik, WebView, izin notifikasi Android dan uji Telegram nyata belum diverifikasi. Merge kenaikan versi memicu publikasi APK otomatis. |

Uji arisan di Chromium lokal mengonfirmasi pembatasan demo, kemudian pembuatan grup dengan akun sintetis tanpa transaksi baru. Uji baca sumber kurs 30 Desember mendapat HTTP 404 untuk hari berjalan. Sembilan kurs tanggal 29 Desember lolos validasi melalui sumber cadangan. Tidak ada penulisan produksi.

## Pemulihan

Sebelum merge, tahan rilis di PR. Setelah merge, pulihkan perubahan klien lewat PR versi lebih tinggi. Pertahankan data, antrean dan kolom tambahan. Jika job kurs bermasalah, minta izin untuk menjedanya, pertahankan kurs manual, lalu pulihkan Edge beserta modul bersama dan konfigurasi JWT sebelumnya. Jangan memutar balik transaksi pengguna. Berkas ekspor yang telah dibagikan tidak dapat ditarik kembali.

## Bukti publikasi 30 Desember 2026

PR [#114](https://github.com/LiandiMiko/mykeuangan/pull/114) menggabungkan `e7b2626` ke main pada `850824c`. Setelah pencatatan dua migrasi yang identik dengan kandidat, [tiga uji SQL](https://github.com/LiandiMiko/mykeuangan/actions/runs/52737779261) lulus. Sebelum merge, satu kasus hover desktop lulus setelah diulang. Setelah merge seluruh tes browser lulus tanpa pengulangan.

| Pemeriksaan | Hasil |
|---|---|
| [CI dan Pages](https://github.com/LiandiMiko/mykeuangan/actions/runs/52738390387) | UTC dan Asia/Jakarta masing-masing 1.893/1.893. Endpoint version.json mengembalikan 3.40.0 dan build e40a79d1367f. |
| [Playwright](https://github.com/LiandiMiko/mykeuangan/actions/runs/52738390380) | 31/31, termasuk arisan sintetis dan ukuran tombol Ramp. |
| [Deno](https://github.com/LiandiMiko/mykeuangan/actions/runs/52738390467) | Pemeriksaan kode lulus. Deploy Edge perlu izin terpisah. |
| [Android](https://github.com/LiandiMiko/mykeuangan/actions/runs/52738390398) | Pemeriksaan tanda tangan dan publikasi berhasil. API Releases menampilkan MyKeuGuech-v3.40.0-release.apk berstatus uploaded, 9.655.483 byte. QA HP fisik belum dilakukan. |

## Catatan integrasi (addendum audit lintas vendor 30 Des)

Addendum ini ditulis sesudah audit independen Claude atas v3.39.1–v3.40.0 (Q1, Q3, Q11). Isi audit di atas tidak diubah.

**Isi yang dibawa merge `2a258d6`.** Merge ini menggabungkan tiga induk: `c52cab4`, `8934954` (gelombang 4C) dan `2ed62e8` (perbaikan review). Sebagian kode hanya ada di hasil merge, tidak ada di commit induk mana pun. Jadi kode itu tidak lewat commit yang bisa direview terpisah. Rinciannya:

| Berkas | Isi yang hanya ada di merge |
|---|---|
| `web/ui-ekspor-pdp.js` | `checkOwner()` dan `verifyOwner()`: pemilik sesi dicek sebelum dan sesudah setiap halaman dibaca, lalu sebelum berkas disimpan. Ekspor batal bila akun berganti di tengah jalan. |
| `web/supabase-admin.js` | `assertSettingOwner()` dan `saveSettingVersion()`. Kredit dan arisan kini ditulis dengan filter `user_id` dan cek `write_token`. Insert yang bentrok (23505) ditolak sebagai konflik. |
| `web/supabase-admin.js` | Resolusi konflik: `api_saveCreditWalletMeta` dan `api_saveArisanGroups` versi `8934954` (baca `value`, tulis lewat `setSetting`) diganti versi berversi di atas. Komentar `v3.31` diganti `v3.40`. |
| `web/ui-jatuh-tempo.js` | Notifikasi H-3 per akun: kunci izin `ENABLED_KEY:<user_id>`, mode demo tanpa notifikasi, antrean `__mkDueQueue` supaya jadwal pemilik lama selesai dibatalkan dulu. Kartu kredit valas ditampilkan dengan mata uangnya. |

**Hasil review lintas vendor.** Audit independen Claude (akatsuki dan kage) atas v3.39.1–v3.40.0, termasuk merge ini, tidak menemukan temuan critical atau high. Ada dua temuan low di area Gelombang 4:

- G4-L1: dua modal berisi angka tidak ditutup saat aplikasi terkunci.
- G4-L2: restore pengaturan kredit bisa menimpa entri yang baru diisi perangkat lain.

Keduanya diperbaiki di audit 094 (`anti-slop/audit-094-sisa-audit-chatgpt-2026-12-30.md`).

**Catatan reviewer.** Reviewer v3.40.0 yang ditulis di bagian Review keamanan di atas (`review_independen`) adalah subagen dari sesi penulis, bukan sesi atau vendor lain. Review lintas vendor pertama atas rilis ini adalah audit Claude 30 Desember di atas.
