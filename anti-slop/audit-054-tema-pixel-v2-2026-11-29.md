# Audit 054 — Tema Pixel v2: Desain Ulang Kreatif Total (Konsol Game Boy + HUD)

**Tanggal:** 29 November 2026
**Versi:** v3.20.27 (dari v3.20.26)
**Branch:** `feat/tema-pixel-v2` → PR #27 (belum di-merge saat audit ini ditulis)
**Status:** SELESAI — implementasi + tes + build terverifikasi; menunggu verifikasi independen Paijo lalu merge
**Skor Konoha `website_ai_detector` pada `src/`:** **0 — Human-Built** (PASS, band Human-Built; 13 berkas, 500.950 byte, dipindai 2026-11-29T05:59:34Z)
**Pemindaian aislop:** tidak dijalankan (MCP tidak tersedia — skor tidak dikarang)

## Status

Tema Pixel v1 (PR #23, v3.20.23) adalah ganti kulit: warna hijau konsol, font Press Start 2P di judul, sudut siku, bayangan keras. Layout tidak disentuh. Liandi mengecek di HP-nya 29 Nov ~12:15 WIB dan menilai perubahannya tidak masif, layout masih sama — lalu meminta: "kreasikan sekreatif mungkin dan ubah semua".

Audit ini mendokumentasikan Pixel v2: rombak total tampilan + layout **hanya di dalam tema Pixel** (ter-scope class `.theme-pixel` / `.dark.theme-pixel`). Lima tema lain tidak berubah satu piksel pun. Fitur sama persis: DOM id, aksi, dan jumlah ketukan tidak berubah.

## Cakupan

- `src/styles.html` — blok "TEMA PIXEL v2 — ROMBAK TOTAL" (~1.143 baris baru)
- `web/pixel/pixel.css` — `@font-face` kedua (VT323)
- `web/pixel/vt323-latin-400-normal.woff2` — baru, 17.668 B, OFL-1.1
- `web/pixel/OFL-VT323.txt` — baru, teks lisensi OFL 1.1 VT323
- `build.mjs` — gate Pixel kini juga memeriksa `vt323-latin-400-normal.woff2`
- `tests/tema-pixel.test.js` — pin `@font-face` 1→2 + pin VT323 + lock test baru (8)
- `tests/ub-style-precache.test.js` — pin precache 86→88
- Version bump v3.20.27: `package.json`, `src/Index.html`, `src/updates.html` (kartu rilis baru 8 item, 29 Nov 2026; label "Menampilkan **48 rilis**"), `README.md`, pin versi di tes
- **Di luar cakupan:** 5 tema lain, semua fitur/logika, `web/config.js`, file anti-slop lama

## Temuan Forensik / Akar Masalah

1. **v1 memang hanya re-skin (terkonfirmasi dari kode, bukan dugaan).** `web/pixel/pixel.css` hanya 19 baris (satu `@font-face` Press Start 2P). Styling sebenarnya di `src/styles.html` hanya ~135 baris: font h2/h3, angka hero, tombol, sudut siku, nav, permukaan kartu, brand glow, hero `::after`. Tidak ada perubahan layout apa pun — keluhan Liandi akurat.
2. **Cacat Pixel 8a (hero/judul 360px, sudah diketahui sejak audit dashboard):** judul "Ringkasan" menabrak pil bulan dan angka hero terpotong di 360px karena font Press Start 2P sangat lebar. Akar: ukuran font hero tidak disesuaikan dengan lebar viewport + blok judul `min-w-0` mengecil sebelum membungkus.
3. **Cacat Pixel 8b (dompet non-utama 360px, sudah diketahui):** nama dompet 0px + saldo menabrak ikon bila saldo ≥ ~Rp1jt. Akar: baris dompet tidak membungkus; nama terdesak hingga lebar nol.
4. **Cacat tambahan yang ditemukan saat verifikasi v2:**
   - `flex-wrap: wrap` saja tidak cukup untuk header kartu — blok judul `min-w-0` mengecil sebelum membungkus → perlu `flex: 1 1 100%` (deterministik).
   - **Selektor `div.p-3.5` tidak valid** (titik harus di-escape) — satu selektor invalid dalam daftar koma membuang seluruh aturan (probe: selektor cocok tapi `flex-wrap` tetap `nowrap`). Diperbaiki jadi `div.p-3\.5`.
   - Modal mobile tetap membulat 28px — aturan sheet global (0,4,0) mengalahkan v1 (0,2,0) → override `html.theme-pixel …` (0,5,1).
   - Teks strip runway/budget terpotong oleh `truncate` → di Pixel dibiarkan membungkus.
   - Harness: profil Chrome lama menyajikan build basi via SW cache — semua berkas final diambil sesudah rebuild + profil baru.

## Perubahan yang Diterapkan

Semua perubahan CSS-only di bawah `.theme-pixel` / `.dark.theme-pixel`. DOM id, aksi, jumlah ketukan tidak berubah.

### Bingkai konsol (semua layar)
- Bezel 4px tinta di sekitar view utama, latar dither titik 8px, scanlines halus (`z-95`, `pointer-events: none`, di bawah Swal `z-1060`), focus ring 8-bit (outline 3px + cincin ganda), transisi `steps()` 120 ms, semua animasi dimatikan di `prefers-reduced-motion: reduce`.

### Header / sidebar / bottom-nav
- Header kertas + dither + border bawah 3px; sidebar strip "● POWER — MYKEUGUECH" + LED merah berkedip di tile logo + tanda "+" D-pad di nav (aktif: "▶"); FAB Catat = tombol A bulat; `kbd` Ctrl K PS2P 8px.

### Hero + perbaikan 8a
- Border 4px + bayangan keras + cincin kertas (gelap: glow backlight hijau); blob dekorasi jadi oktagon berundak; Pemasukan/Pengeluaran = pil Start/Select dengan lencana A/B bulat; angka hero 16px (<400px) / 1,15rem / 1,9rem (≥640px); KPI jadi 1 kolom <640px; sapaan "Ringkasan ▶" berkedip.
- "Ringkasan" + pil bulan membungkus ke 2 baris; angka hero muat penuh (terukur 208px, tidak terpotong).

### Dashboard HUD
- Runway = HP bar (strip segmen + tab "HP" + lencana "Aman: Rp 8.062.500/hari"); budget = XP bar (strip segmen + tab "XP", isi oranye 96% + takik segmen); dompet = slot inventory (ikon ber-border + rel kiri, saldo PS2P 11px di bawah ikon); transaksi = entri quest-log (border 3px + "▶" + bayangan keras); kalender = tile peta (sel ber-border, sel kosong dither, angka VT323 13px, hari ini kotak hijau); tren = legenda kotak; "Mulai di sini" = badge angka PS2P.

### Perbaikan 8b (dompet non-utama 360px)
- Baris membungkus — nama + saldo baris 1, "Jadikan Utama" + edit baris 2; terukur Mandiri "Rp 1.174.567" penuh, nama tidak terpotong. Header kartu 360px ("Dompet", "Utang & Piutang", "Transaksi Terakhir", "Kalender" + "November 2026") semuanya utuh (judul baris 1, tombol baris 2 rata kanan).

### Login = boot cartridge · Kunci/PIN = boot cartridge
- Login: "▶ PRESS START" + "INSERT COIN", kartu border 4px + bayangan 8px, logo kotak + border 3px, judul PS2P, label/input VT323 15–17px, tombol "Masuk Sekarang" PS2P 11px. Terang: kartu `#f6f8ea`/border `#0f380f`; gelap: `#121a10`/`#9bbc0f`.
- Kunci: kanvas + dither, "MYKEUGUECH" PS2P 15px, "▶ PRESS START" berkedip, logo + LED merah.

### Modal = dialog box · Form / admin / toast / flatpickr
- Modal: border 4px tinta + bayangan keras, judul PS2P 12px, isi VT323 17px, tombol border 2px + bayangan, strip pixel di atas dialog (≥640px), gagang sheet kotak 36×6px (<640px). Strip segmen hijau/kuning di atas dialog terverifikasi di desktop.
- Input/select/textarea border 3px kotak + bayangan; `th` admin PS2P 9px; command palette border 3px; toast border 3px + bayangan; flatpickr border 3px kotak, hari terpilih brand.

### Empty state · Chart.js
- "NO DATA" PS2P di widget Transaksi Terakhir, Histori masuk/keluar, dompet kosong, dan "NO DATA — " di kartu tren (pesan asli tetap di bawahnya).
- Isi canvas Chart.js **tidak bisa** diwarnai ulang via CSS (batasan jujur) — warna seri ikut `--color-brand` otomatis, legenda jadi kotak, `image-rendering: pixelated`.

### Font kedua: VT323 — DIPAKAI
- Monospace sempit (~0,5em) + x-height besar → terbaca nyaman mulai 13px; cocok dengan Press Start 2P (judul/angka) tanpa mengorbankan keterbacaan badan teks. Aturan ukuran Pixel: `.text-xs` 12px→15px, `.text-sm` 14px→16px, dengan re-assert ukuran terkunci (h3 12px, tombol utama PS2P 11px, sel kalender 13px).
- Self-hosted OFL-1.1, `font-display: swap`, lazy via `@font-face` di `web/pixel/pixel.css` (bukan di `styles.html` — itu rumah yang benar, meski memicu pin tes yang diperbarui). Unduhan berhasil dari jsDelivr (`@fontsource/vt323@5.2.5`), woff2 latin terverifikasi (magic `wOF2`, sha256 `dc6a870a116251f87186b5a787702fc7bf6939f2126f66ca82e0a7142a6ba9f6` — cocok persis dengan header `pixel.css` dan berkas sebenarnya, diverifikasi koordinator).

### Ide kreatif yang DIBUANG karena batasan keras
- `clip-path` sudut berundak di kartu/tombol — memotong bayangan keras + focus ring (hanya dipakai di blob hero + pil bulan yang dekoratif).
- Mewarnai ulang isi canvas Chart.js via CSS — mustahil; hanya `--color-brand` + legenda/kontainer.
- Memindah tombol "Jadikan Utama"/edit atau mengubah target sentuh dompet — ditolak; perbaikan murni CSS (wrap), ketukan sama.
- Menaruh `@font-face` VT323 di `styles.html` demi lolos pin tes — ditolak (arsitektur salah); pin diperbarui.
- Judul kartu 11px atau mengecilkan tombol header demi muat 1 baris — ditolak; dipilih wrap (kunci h3 12px v1 dipertahankan).
- Scanlines di atas modal / vignette CRT berat — ditolak demi keterbacaan (scanlines `z-95`, di bawah Swal `z-1060`; tanpa vignette).

### Pin tes yang diperbarui (keduanya terverifikasi, bukan asal percaya)
1. `tests/tema-pixel.test.js` (tes 4): `@font-face` 1 → 2 (Press Start 2P + VT323) + pin baru OFL-VT323.txt dan blok `@font-face` VT323.
2. `tests/ub-style-precache.test.js:91`: precache 86 → 88 — delta tepat +2 (`vt323-latin-400-normal.woff2` + `OFL-VT323.txt`), `missing: []`. Komposisi kini 6 shell + 24 vendor + 58 app.
3. Lock test baru `tema-pixel (8)`: bezel konsol, scanlines, HP bar, XP bar, quest-log, dialog box modal, boot screen kunci/login, token `--px-ink` terang/gelap; tanpa inline style/script baru (`styles.html` tetap tepat 4 tag `<script>` lama, dicek identik ke induk `06129f9`); kontras strip hero dihitung ulang dari warna asal dengan model blend audit-052.

## Catatan Migrasi Pengguna

- Tidak ada migrasi. Tema Pixel tetap pilihan ke-6 di palet warna; pengguna tema lain tidak melihat perubahan apa pun. Pengguna Pixel akan melihat tampilan baru penuh saat update ke v3.20.27 — semua tombol, menu, dan alur tetap di tempat dan cara yang sama; hanya tampilannya yang berubah total.
- Dua font pixel kini diunduh lazy (hanya saat tema Pixel aktif): Press Start 2P 12.480 B + VT323 17.668 B. Pengguna 5 tema lain tidak mengunduh apa pun.
- Precache service worker naik 86 → 88 entri (2 berkas Pixel baru).

## Verifikasi

### PASS — tes (dijalankan koordinator sendiri, 29 Nov 2026)
- `TZ=Asia/Jakarta node --test` (tanpa argumen path): **737/737 lolos, 0 gagal** (durasi 33,5 dtk).
- `TZ=UTC node --test`: **737/737 lolos, 0 gagal** (durasi 34,8 dtk).
- Baseline sebelum pin diperbarui: 734/736 (2 gagal = 2 pin sah: `@font-face` 1→2 dan precache 86→88). Sesudah pin + 1 lock test baru: 737/737 di kedua zona.
- `node scripts/check-syntax.mjs`: **LOLOS** — 120 JS/MJS, 14 TS, 3 skrip inline HTML.
- `node build.mjs`: **LOLOS** — `dist/version.json` v3.20.27/3020027, `releaseId 2026-11-29-v3.20.27`, `dist/index.html` 441.585 byte, precache 88 entri, `dist/vendor/pixel/` lengkap (pixel.css 2.646 B + 2 woff2 + 2 OFL).

### PASS — kontras hero Pixel (metode audit-052, dari warna computed live; skrip `contrast-pixel-v2.mjs` → `contrast-pixel-v2.json`)
Gradien hero `#306230 → #244a24` identik di terang dan gelap. Semua ≥ 4,5:1 (WCAG AA); terburuk 5,62:1.

| Pasangan | Terang | Gelap |
|---|---|---|
| Angka putih vs ujung terang #306230 | 7,20:1 | 7,20:1 |
| Angka putih vs ujung hover #244a24 | 10,10:1 | 10,10:1 |
| Saldo putih vs komposit strip (#1c3921) | 12,68:1 | 12,68:1 |
| Cash-in emerald-200 vs sel strip (white/15) | 6,19:1 | 6,19:1 |
| Cash-out rose-200 vs sel strip (white/15) — terburuk | 5,62:1 | 5,62:1 |
| Cash-in emerald-200 vs sel strip (white/10) | 7,25:1 | 7,25:1 |
| Cash-out rose-200 vs sel strip (white/10) | 6,59:1 | 6,59:1 |
| Judul slate-900/putih di atas kartu | 17,85:1 | 17,85:1 |
| Teks umum VT323 di atas kartu | 14,63:1 | 16,30:1 |
| Teks sekunder di atas kanvas | 6,28:1 | 7,50:1 |

### PASS — visual (Chromium headless-shell 159, server statis `dist/` port 8102, driver CDP `shoot-pixel-v2.mjs`; tema/mode disetel sebelum boot; renderer asli + data demo 10 transaksi, 3 dompet)
- 13 skenario final (build terakhir, profil Chrome baru), 38 PNG + `measure-*.json` di `~/workspace/pixel-v2-evidence/` (README lengkap di sana).
- `scrollW == innerW` semua run (tanpa overflow horizontal); hero/KPI/kalender `clipped: false` semua run; saldo Mandiri "Rp 1.174.567" utuh; login/kunci/modal terukur via probe computed-style (bukan hanya screenshot).
- 360 terang/gelap (aktif + kosong), 1280 terang/gelap, login terang/gelap, kunci terang/gelap, modal 360 terang/gelap + 1280 terang (strip pixel).

### PASS — lain-lain
- Konoha `website_ai_detector` pada `src/`: skor **0 — Human-Built** (PASS; 13 berkas, 500.950 byte, 2026-11-29T05:59:34Z).
- sha256 VT323 diverifikasi koordinator: `dc6a870a116251f87186b5a787702fc7bf6939f2126f66ca82e0a7142a6ba9f6`.
- `git diff --stat origin/main...HEAD`: 15 berkas, +1.496/−36; 2 commit (`1c9118c` implementasi, `2924080` pin + version bump). `web/config.js` dan file anti-slop lama tidak disentuh.
- **Tidak ada perintah yang kena flag pemeriksaan risiko eksekusi** selama koordinasi ini (berbeda dengan upaya pertama yang berhenti di setup — izin eksplisit Liandi 29 Nov 12:18 WIB sudah diberikan sebelum koordinasi ini dimulai).

### Catatan jujur
- Pekerja kedua sempat merusak span `navUpdatesVersion` di `src/Index.html` lewat perintah `sed` pertama saat bump versi. Langsung ketahuan dari `git diff`, diperbaiki, diff akhir ditinjau bersih + dikunci tes `wave5-version-consistency` dan `pro-web-ui` (46 tes terkait lolos sesudah perbaikan).
- Kartu dashboard terukur putih (`#ffffff`) / slate-900 gelap (`#0f172a`) — `--px-paper` (`#f6f8ea`/`#121a10`) dipakai di kartu login, layar kunci, dan kanvas; kontras tetap lolos di semua pasangan terukur.
- Animasi blink (kursor ▶, LED, PRESS START) kadang tertangkap fase mati di screenshot statis — itu perilaku blink yang benar, bukan cacat; keberadaannya terverifikasi via probe (`::after` "▶ PRESS START", animasi `mk-px-blink`).

## Belum Diverifikasi

- **Tampilan Pixel v2 di HP fisik Liandi — hanya Liandi yang bisa memastikan** (semua bukti dari Chromium headless 159 di VM; dashboard data asli, mode gelap, cold start Android belum terlihat).
- Login/kunci dengan sesi nyata (hanya demo data + overlay injeksi); cold start Android/APK (bundle terverifikasi di `dist`, bukan di perangkat).
- Unlock passkey di HP fisik, impor CSV deskripsi via UI, disconnect Telegram dengan bot asli — di luar cakupan Pixel; dicatat dari hotfix.
