# Audit 080 — Tampilan ringkas dan gerak (v3.26.0)

Baseline: `9123871` (v3.25.0, branch `chore/audit-upgrade-2026-12`, PR #97). Permintaan pemilik 27 Des 2026: "audit sekali lagi secara menyeluruh … ada yang bisa diringkas atau tampilannya diganti lebih compact tapi detailnya masih ada", label "English summary" dihapus karena sudah ada pilihan bahasa, dan "animasi juga terlalu flat". Diperiksa di HP 390 px, tablet 768 px, dan desktop 1280 px, terang dan gelap, mode demo lokal. Laporan audit Impeccable: 13/20 (1 P1, 8 P2, 3 P3).

## Implementasi

| ID | Perubahan |
|---|---|
| P1-HERO | Nominal kekayaan bersih terpotong diam-diam di tablet 768 px ("Rp 110.039.3"). Kini teks final diukur dan huruf dikecilkan secukupnya (min 18 px), diukur ulang saat lebar jendela berubah. |
| BAHASA | Label "English summary" dihapus dari 12 kartu rilis; blok `<dl lang="en">` hanya tampil saat bahasa EN dipilih dan menggantikan blok Indonesia (penanda `data-has-en`, bukan `:has`). `version.json` notes dari blok Indonesia saja. |
| TX-ROW | Baris transaksi Dashboard + Histori di HP ±190 px jadi 66 px; aksi salin/ubah/hapus di laci tombol ⋯ (satu laci aktif, Escape menutup). Desktop tetap aksi saat hover/fokus. |
| PAGE-EDGE | Garis 4 px sisi kiri kepala halaman (10 halaman) dihapus di tema default dan Biru; Pixel tetap 3 px. Isi kepala halaman tidak dipangkas (keterangan cakupan Histori dan catatan mata uang Budgeting adalah keputusan UX tercatat). |
| UPDATES | Hanya rilis terbaru terbuka; tanpa cari/filter tampil 12 rilis + tombol rilis lama; cari/filter tetap menyisir semua. Di HP ±26.000 px jadi ±1.800 px. |
| BUDGET | Sub-tab jadi panel ARIA (Ringkasan / Budget Kategori / Target & Zakat / Tagihan); urutan HTML tetap; sidebar, panel Zakat, dan What's New membuka panel pemilik. Donat proporsi diperkecil + daftar persen dan nominal (±320 px jadi 206 px). |
| DENSITY | Filter Laporan terlipat di HP dengan ringkasan (558 px jadi 78 px); rasio Aset satu kartu (±389 px jadi 279 px); transfer 5 baris + tombol; pengingat Telegram jadi sakelar `role="switch"`; grid dua kolom Dashboard mulai 1024 px dan grafik Budgeting mulai 768 px. |
| MOTION | Laci aksi muncul berurutan (200 ms), panel Budgeting bergeser searah tab (280 ms), `<details>` tumbuh/menyusut (260 ms, `::details-content`), hapus baris menutup celah, momen "tersimpan" (baris tersorot + nominal berdenyut) dijalankan sesudah dialog sukses tertutup, kilau pita siklus sekali (bukan loop). Masuk view 240 ms / stagger 18 ms dari audit lag PR #94 sengaja tidak diubah. |

| LAG-TAB | Keluhan sesudah pasang APK v3.26.0: pindah tab cepat Dashboard → Histori → Budgeting tersendat, sedangkan web v3.24.4 lancar. A/B web `main` vs branch (Chrome CPU 6x, HP 390x844, seed 5.000) sama lambatnya, jadi bukan regresi UI; profil menunjukkan switchView memaksa hitung gaya/tata letak view baru berkali-kali. Perbaikan: view tersembunyi `content-visibility: hidden` (bukan `display: none`) sehingga hasil render disimpan; `scrollTo` sebelum tukar view; URL (`pushState`) dan fokus judul sesudah frame pertama; ui-motion mencatat animasinya sendiri (tanpa `getAnimations`); posisi indikator nav di-cache (tanpa `getBoundingClientRect`/`innerWidth` per pindah tab); masuk tab satu lapisan section searah navigasi (`--mk-enter-shift`), bukan stagger 12 kartu yang membangunkan kartu `content-visibility: auto`. Hasil 12x ganti tab cepat vs `main`: frame macet 1.723-2.366 ms → 499-628 ms, hitung gaya 809-1.045 ms → 151-253 ms, frame terburuk 283-399 ms → 133-150 ms; JS switchView 115-164 ms → 20-39 ms. |

## Status verifikasi

| Pemeriksaan | Status |
|---|---|
| Suite Node penuh pada checkout LF (Tailwind diregenerasi), TZ=UTC dan TZ=Asia/Jakarta | PASS |
| Ukuran asli tiap blok di browser 390/768/1280 px (content-visibility dimatikan sementara saat mengukur) | PASS |
| Animasi baru terdaftar di `getAnimations()` dengan durasi yang benar; reduced-motion tetap nol `el.animate` (tes unit) | PASS |
| Mode EN menampilkan blok bahasa Inggris, mode ID blok Indonesia | PASS |
| E2E Playwright lokal dengan Chrome terpasang (`PW_CHROMIUM_PATH`): 14/15 lulus | PASS |
| `perf-gate` ganti tema lokal (ambang 150 ms) | FAIL lokal, juga gagal pada build `main` di mesin yang sama (Forest 173 ms); pindah tab lulus (median 53-132 ms). Di CI biasanya 53-74 ms |
| Pindah tab dengan akun asli (463 transaksi) di browser lokal: satu view tampil, URL dan fokus tetap diperbarui, grafik Budgeting/Dashboard tergambar | PASS |
| Rekaman gerak (motion capture) dan review motion | BLOCKED: panel browser tersembunyi, animasi tidak berjalan di halaman latar |

## Belum diverifikasi

- Kehalusan animasi dan pindah tab di HP fisik (Android WebView); angka di atas dari Chrome desktop dengan CPU diperlambat 6x.
- Animasi `<details>` di WebView lama tanpa `::details-content`: seharusnya tetap buka instan.
- E2E `whatsnew-klik` sesudah kartu lama dilipat (spec sudah membuka kartu pemilik tombol dan rilis lama lebih dulu).
- Ikon `ph-dots-three` dipilih karena sudah ada di subset Phosphor; subset tidak diregenerasi (Python/fontTools tidak terpasang).
