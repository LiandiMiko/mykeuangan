# Audit 055 — Tema Pixel v3: CRT TOTAL (Scanlines Tebal + Vignette + Flicker + Boot Screen)

**Tanggal:** 29 November 2026
**Versi:** v3.20.28 (dari v3.20.27)
**Branch:** `feat/tema-pixel-v3` → PR #28 (belum di-merge saat audit ini ditulis)
**Status:** SELESAI — implementasi + tes + build terverifikasi; menunggu verifikasi independen Paijo lalu merge
**Skor Konoha `website_ai_detector` pada `src/`:** **0 — Human-Built** (PASS, band Human-Built; 13 berkas, 515.023 byte, dipindai 2026-11-29T08:20:48Z)
**Pemindaian aislop:** tidak dijalankan (MCP tidak tersedia — skor tidak dikarang)

## Status

Pixel v2 (PR #27, v3.20.27, live 29 Nov 2026 13:08 WIB) sudah merombak total tema Pixel jadi konsol Game Boy + HUD + font VT323. Liandi mengeceknya di HP-nya 29 Nov ~15:01 WIB dan menilai masih "kurang extreme", lalu memilih arah **CRT TOTAL** (29 Nov 15:02 WIB): scanlines tebal, vignette, flicker, boot screen tiap buka.

Audit ini mendokumentasikan Pixel v3: lapisan CRT di atas v2 — frame Game Boy, HUD, dan VT323 v2 **tidak dibuang**, hanya ditambah efek layar tabung. Semua perubahan ter-scope class `.theme-pixel` / `.dark.theme-pixel`. Lima tema lain tidak berubah satu piksel pun. Fitur sama persis: DOM id, aksi, dan jumlah ketukan tidak berubah.

## Cakupan

- `src/styles.html` — blok baru "TEMA PIXEL v3 — CRT TOTAL" (append-only, +189/−1; kode v2 tidak diubah) + 5 baris tambahan di blok `reduce` v2.6
- `web/ui-shell.js` — `showPixelBootScreen()` + pemanggilan sesudah `setTheme()` di `DOMContentLoaded` (+41)
- `tests/tema-pixel.test.js` — lock test baru (9) + penguatan pekerja 2 (+142 total)
- Version bump v3.20.28: `package.json`, `src/Index.html`, `src/updates.html` (kartu rilis baru 8 item, 29 Nov 2026; label "Menampilkan **49 rilis**"), `README.md`, pin versi di tes
- **Di luar cakupan:** 5 tema lain, semua fitur/logika, `web/config.js`, file anti-slop lama

## Temuan Forensik / Akar Masalah

1. **v2 masih terasa "halus" (keluhan Liandi, terkonfirmasi dari kode).** Scanlines v2 hanya 1px/3px dengan alpha tipis, tanpa vignette, tanpa flicker, tanpa boot screen saat buka aplikasi — dari kejauhan tampilan v2 masih terbaca sebagai "aplikasi biasa berbingkai konsol". Akar: v2 menahan efek demi keamanan (semua efek dibuat halus agar tidak mengganggu keterbacaan).
2. **Vignette 0,14 terlalu kuat di tepi terang.** Saat verifikasi pekerja 1, pasangan kanvas tepi hanya 4,59:1 — lolos AA tapi margin tipis (0,09 di atas ambang). Akar: vignette menggelapkan tepi tempat teks sekunder duduk. Diturunkan ke 0,12 → terburuk 4,81:1.
3. **Blok `reduce` v2 hanya mengunci `::after`.** Pekerja 2 menemukan: vignette (`::before`) dan kedua overlay (`#mkPxBootOverlay`, `#mkPinLockOverlay`) tidak ada di daftar reduce — paling penting yang terakhir, karena animasi kunci (`mk-px-crt-on`) murni CSS dan tidak digate JS bila reduce, sehingga layar kunci tetap "menyala" walau pengguna minta tanpa gerakan. Ditambah ketiganya ke daftar + dikunci tes.
4. **Amplitudo flicker hanya dikunci di titik tengah (0,93).** Ujung siklus 0%/100% tidak dikunci — amplitudo bisa membesar tanpa ketahuan tes. Pekerja 2 mengunci `opacity: 1` di kedua ujung (amplitudo ≤7% dikunci dua arah).
5. **Boot overlay tanpa penjaga ganda.** `showPixelBootScreen` bisa membuat overlay dua kali bila dipanggil ulang, dan tidak ada kunci "tanpa inline style" di fungsinya. Pekerja 2 menambah kunci: tidak ada `.style` / `setAttribute('style'` di fungsi, dan penjaga `if (document.getElementById('mkPxBootOverlay')) return;`.

## Perubahan yang Diterapkan

Semua perubahan di bawah `.theme-pixel` / `.dark.theme-pixel`, kecuali `showPixelBootScreen()` yang hanya berjalan bila tema Pixel aktif. DOM id, aksi, jumlah ketukan tidak berubah.

### Scanlines tebal (semua layar)
- `html.theme-pixel::after` ditimpa di blok v3: garis **2px tiap 4px** (v2: 1px/3px), alpha `--px-scan` 0,08 terang / 0,09 gelap. Tetap `z-95`, `pointer-events: none`, di bawah loader (100) dan Swal (1060). Terukur live: gradient `…0px, …2px, transparent 2px, transparent 4px`, z 95.

### Vignette CRT
- `html.theme-pixel::before` baru, `z-94` (di bawah scanlines, di atas layar kunci z-90): `radial-gradient(ellipse, transparent 55%, var(--px-vig) 100%)`. Terang **12%**, gelap **20%** — tepi menggelap melengkung seperti layar tabung cembung, tengah tetap terang.

### Flicker halus
- `mk-px-flicker`: opacity 1 → 0,93 → 1 dalam **4,5 dtk (0,22 Hz, amplitudo ≤7%)**, hanya di `prefers-reduced-motion: no-preference`, `will-change: opacity` (lapisan compositor, tanpa repaint). Blok `reduce` mematikan animasi `::after`/`::before` dan kedua overlay; JS boot tidak membuat overlay bila reduce. Bukan strobo — tidak ada risiko photosensitive dari frekuensi/amplitudo ini.

### Boot screen tiap buka
- `showPixelBootScreen()` di `web/ui-shell.js` (`createElement` + `textContent`, tanpa inline script/style, tanpa ubah DOM lama): overlay `#mkPxBootOverlay` (`z-1050`: di atas login z-1000, di bawah Swal z-1060), "MYKEUGUECH" + "▶ PRESS START" berkedip, mengembang dari satu garis (`mk-px-crt-on`, clip-path, 380 ms). **Hilang otomatis ≤1,1 dtk** (terukur: 986 mdtk terang / 924 mdtk gelap sesudah terlihat); **skip ketukan 11 mdtk / 34 mdtk**; sesudah skip, tombol login paling atas di titiknya (`topIsButton: true`) — login tetap 1 ketukan. `aria-hidden: true`.

### Phosphor glow + chromatic aberration
- Angka hero (`#dash-total-aset`, `#dash-saldo-aktif`, `#dash-cash-in/out`) glow `--px-phos` (terang 0,45 / gelap 0,55); split RGB 1px **hanya** di `#dashTitle`, judul boot, dan "MYKEUGUECH" layar kunci — tidak di angka hero, tidak di badan teks. Terukur live di probe computed.

### Power-off saat layar kunci (CSS-only)
- `#mkPinLockOverlay { animation: mk-px-crt-on 380ms steps(6,end) both; }`. Hook bersih ditemukan (`showPinLockOverlay()` di `web/ui-feat-account.js:1027`, dipanggil sebelum prompt PIN; overlay dipakai ulang via `.hide` = display:none sehingga animasi masuk jalan tiap kali kunci muncul) — perubahan JS tidak diperlukan. Terukur live: `animation-name: mk-px-crt-on, 0.38s` di terang+gelap. Catatan jujur: efek power-OFF murni (layar aplikasi menciut) tidak bisa terlihat karena saat kunci muncul konten sudah tertutup overlay opaque + blur; yang terlihat pengguna adalah layar kunci menyala dari garis — itulah yang dianimasikan.

### v2 dipertahankan (tanpa regresi)
- Blok v2 tidak diubah; semua perbaikan v2 terverifikasi ulang: hero 208px tidak terpotong, Mandiri "Rp 1.174.567" utuh, KPI/kalender `clipped: false`, HP/XP bar, quest log, dialog box modal (Swal asli "Hapus dompet?" tetap border 4px).

### Ide kreatif yang DIBUANG karena batasan keras
- Vignette terang 0,14 → diturunkan ke 0,12 (pasangan tepi 4,59:1, margin terlalu tipis).
- `backdrop-filter`/filter full-screen & animasi `background-position` untuk flicker — ditolak (berat); flicker hanya opacity + `will-change`.
- Animasi `scaleY` untuk power-on — ditolak (memipihkan huruf); dipakai `clip-path` inset yang hanya menyingkap.
- Menunda prompt PIN 250 mdtk demi animasi collapse aplikasi — ditolak (mengubah timing alur kunci); versi CSS-only.
- Chromatic aberration di angka hero / badan teks — ditolak (keterbacaan); hanya judul besar.

### Pin tes yang diperbarui
1. `tests/tema-pixel.test.js` — lock test baru (9): selektor CRT baru (scanlines 2px/4px, vignette, flicker, boot overlay, glow/split), tanpa inline style/script baru (`styles.html` tetap tepat 4 tag `<script>` lama), boot overlay bisa di-skip + tidak menambah ketukan (mekanisme: pointerdown/keydown dismiss + auto-hapus 1100 ms + overlay di bawah Swal), flicker mati di reduced-motion (termasuk `::before` + kedua overlay), kontras strip hero dihitung ulang.
2. Pin versi v3.20.28 di 4 file tes lama (android-m3-ui, pro-web-ui ×3, wave-v320-upgrades, widget-android). Precache **tetap 88** (v3 tidak menambah file) — pin tidak berubah, lolos.

## Catatan Migrasi Pengguna

- Tidak ada migrasi. Tema Pixel tetap pilihan ke-6 di palet warna; pengguna tema lain tidak melihat perubahan apa pun. Pengguna Pixel akan melihat lapisan CRT penuh saat update ke v3.20.28 — boot screen muncul tiap buka aplikasi (≤1,1 dtk, bisa di-skip dengan ketukan), lalu semua tombol, menu, dan alur tetap di tempat dan cara yang sama.
- Tidak ada font/berkas baru: v3 memakai Press Start 2P + VT323 yang sudah ada (lazy, hanya saat tema Pixel aktif). Precache tetap 88 entri.

## Verifikasi

### PASS — tes (dijalankan pekerja 2 DAN koordinator sendiri, 29 Nov 2026)
- `TZ=Asia/Jakarta node --test` (tanpa argumen path): **738/738 lolos, 0 gagal** — pekerja 2: 32,9 dtk (dijalankan 2×, hasil sama); koordinator: 31,6 dtk.
- `TZ=UTC node --test`: **738/738 lolos, 0 gagal** — pekerja 2: 32,4 dtk; koordinator: 31,4 dtk.
- Baseline: 737/737 v3.20.27 + 1 lock test baru (9) = 738.
- `node scripts/check-syntax.mjs`: **LOLOS** — 120 JS/MJS, 14 TS, 3 skrip inline HTML.
- `node build.mjs`: **LOLOS** — `dist/version.json` v3.20.28/3020028, `releaseId 2026-11-29-v3.20.28`, `dist/index.html` 444 KB, precache **88 entri** (6 shell + 24 vendor + 58 app — pin tes lolos), `dist/vendor/pixel/` lengkap (5 file), `theme-pixel` 253× di `dist/index.html`, "Menampilkan 49 rilis" hadir, `showPixelBootScreen` 1× di `dist/app/ui-shell.js`.

### PASS — kontras hero Pixel v3 (metode audit-052/054, dari warna computed live; skrip `contrast-pixel-v3.mjs` → `contrast-pixel-v3.json`)
15 pasangan × 2 mode, **semua ≥ 4,5:1 (WCAG AA)**. Terburuk terang **4,81:1** (teks sekunder di atas kanvas tepi + vignette 12%); terburuk gelap keseluruhan **5,62:1** (strip hero cash-out — warisan v2 yang tidak berubah). Terburuk di antara pasangan BARU v3 saja: 6,74:1 gelap (angka hero di bawah scanline). 11 pasangan v2 tidak berubah (terburuk v2 tetap 5,62:1). Nuansa: skrip default memakai fg sidebar gelap `#94a3b8` (7,24:1) sementara run dengan file measure memakai slate-300 (12,50:1) — keduanya lolos; tes 9 memakai yang konservatif (`#94a3b8`).

### PASS — visual (Chromium headless-shell 159, server statis `dist/`, profil Chrome baru; driver CDP `shoot-pixel-v3.mjs`)
- 13 tag, **34 PNG + 15 `measure-*.json`** (13 skenario + 2 warna) + `contrast-pixel-v3.json` di `~/workspace/pixel-v3-evidence/` (README lengkap di sana). Foto diperiksa langsung: boot tertangkap di tengah animasi garis, scanlines kentara, vignette menggelapkan sudut, split RGB terlihat di "Ringkasan"/"MYKEUGUECH" gelap.
- `scrollW == innerW` semua run (tanpa overflow horizontal); hero/KPI/kalender `clipped: false` semua run; saldo Mandiri "Rp 1.174.567" utuh; boot terlihat + bisa di-skip (terukur di atas); login/kunci/modal via probe computed-style (bukan hanya screenshot).
- Koreksi hitungan (pelajaran dari v2): pekerja 1 menulis "38 PNG + 13 JSON" — hitungan benar yang dipakai di sini adalah **34 PNG + 15 measure-JSON** (dihitung ulang pekerja 2 dan koordinator).

### PASS — lain-lain
- Konoha `website_ai_detector` pada `src/`: skor **0 — Human-Built** (PASS; 13 berkas, 515.023 byte, 2026-11-29T08:20:48Z).
- `git diff --stat origin/main...HEAD`: **12 berkas, +589/−26**; **3 commit** (`4381b5c` implementasi, `a4d56b9` pin + version bump, `bfcf1be` audit-055). Angka ini ditulis SETELAH semua commit selesai (pelajaran dari audit-054 yang menulis angka sebelum commit audit). `web/config.js` dan file anti-slop lama tidak disentuh.
- **Tidak ada perintah yang kena flag pemeriksaan risiko eksekusi** selama koordinasi ini (izin eksplisit Liandi 29 Nov 15:02 WIB sudah diberikan sebelum koordinasi dimulai).
- Catatan: dua exec pekerja 1 tercatat gagal (SIGTERM + output-drain timeout) — proses latar harness/server yang dimatikan saat bersih-bersih, bukan deliverable; verifikasi penuh diulang pekerja 2 dan koordinator dan semuanya lolos.

### Catatan jujur
- Pekerja 1 sempat menulis angka bukti yang salah di laporannya (38 PNG + 13 JSON); angka benar (34 PNG + 15 JSON) sudah ditetapkan dan dipakai di audit + kartu rilis ini.
- Satu run harness pertama memakai parsing loop yang salah dan menghasilkan 4 PNG + 2 JSON salah label — file itu sudah dihapus dan ketiga run diulang dengan benar (didokumentasikan di README evidence).
- Animasi blink (kursor ▶, LED, PRESS START) kadang tertangkap fase mati di screenshot statis — itu perilaku blink yang benar, bukan cacat; keberadaannya terverifikasi via probe.
- Efek power-OFF murni tidak terlihat (lihat §Perubahan — kunci menyala dari garis adalah yang dianimasikan, bukan aplikasi menciut).

## Belum Diverifikasi

- **Tampilan CRT v3 di HP fisik Liandi — hanya Liandi yang bisa memastikan** (flicker di layar sungguhan, boot screen tiap buka di perangkat nyata, cold start Android; semua bukti dari Chromium headless 159 di VM).
- `prefers-reduced-motion: reduce` di browser sungguhan — hanya dikunci tes unit + review kode, belum diprobe di harness.
- Login/kunci dengan sesi nyata (hanya demo data + overlay injeksi, seperti v2); cold start Android/APK (bundle terverifikasi di `dist`, bukan di perangkat).
- Unlock passkey di HP fisik, impor CSV deskripsi via UI, disconnect Telegram dengan bot asli — di luar cakupan Pixel; dicatat dari hotfix.
