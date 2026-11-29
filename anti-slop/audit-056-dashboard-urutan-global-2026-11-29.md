# Audit 056 — Urutan Dashboard Global: Net Worth → Runway → Dompet → Due Recurring → Kalender

**Tanggal:** 29 November 2026
**Versi:** v3.20.29 (dari v3.20.28)
**Branch:** `feat/dashboard-urutan-global` → PR #29 (belum di-merge saat audit ini ditulis)
**Status:** SELESAI — implementasi + tes + build terverifikasi; menunggu verifikasi independen Paijo lalu merge
**Skor Konoha / pemindaian aislop:** tidak dijalankan dalam pengerjaan ini (di luar tugas yang diberikan; tidak ada skor yang dikarang)

## Status

Liandi meminta 29 Nov 2026 ~16:55 WIB: urutan dashboard diubah **GLOBAL** — sama di semua tema, desktop + HP, semua pengguna. Urutan baru dari atas: **(1) Net worth, (2) Cashflow runway, (3) Dompet, (4) Due recurring, (5) Kalender**.

Audit ini mendokumentasikan pemetaan seksi, restrukturisasi grid, dan penguncian urutan. Isi, interaksi, dan jumlah ketukan tiap seksi **tidak berubah** — yang pindah hanya urutannya. Urutan khusus mobile Fase A (kalender `order-1` di atas Dompet/Utang, PR #25) **DICABUT** dan diganti urutan global ini.

## Cakupan

- `src/dashboard.html` — reorder lima seksi + restrukturisasi grid (+70/−56)
- `tests/dashboard-order.test.js` — **BARU**, lock test urutan global (9 tes, 303 baris)
- `tests/dash-a2-widget-konten.test.js` — 2 asersi Fase A diperbarui (A2/9 dicabut, A2/6 disesuaikan) (+18/−8)
- Version bump v3.20.29: `package.json`, `src/Index.html`, `src/updates.html` (kartu rilis baru 6 item, 29 Nov 2026; kartu v3.20.28 jadi `<details>`; label "Menampilkan **50 rilis**"), `README.md`, pin versi di 4 file tes
- **Di luar cakupan:** keenam tema (tidak ada perubahan warna/class), semua fitur/logika, `web/config.js`, file anti-slop lama, widget Android (tidak ada perubahan — lihat §Temuan 8)

## Temuan Forensik / Akar Masalah

### 1. "Net worth" = hero — sudah pasti, bukan "Total Aset"
- Hero dashboard adalah satu blok `brand-gradient` berisi label kamus `dash.networth` = **"Kekayaan Bersih"** (EN: "Net Worth", `src/i18n.html:68,648`) dan nilai `#dash-total-aset`, dengan rumus tertulis di tooltip: `Total Kekayaan = Saldo Aktif + Aset + Piutang - Utang` (`dash.networth_tip`).
- Tidak ada elemen/seksi lain bernama "Total Aset": grep `Total Aset` di `web/` + `src/` hanya mengenai `#dash-total-aset` sebagai id nilai hero. `#dash-saldo-aktif` ("Uang Aktif") hanyalah sub-KPI **di dalam** hero, bukan seksi sendiri.
- Jadi seksi #1 = blok hero itu sendiri, dan hero **tidak pindah** — ia sudah di paling atas.

### 2. "Due recurring" = hanya `#recurringDueBanner` — tidak ada kartu recurring lain
- Satu-satunya wadah recurring di dashboard adalah `<div id="recurringDueBanner">`, diisi `checkAndRenderDueRecurringBanner()` (`web/ui-feat-recurring.js:44-46`, memakai `FinanceAnalysis.getDueRecurringBills`). Grep `recurring` di `src/dashboard.html` hanya mengenai banner ini + komentarnya.
- Banner tersembunyi (`hide`) bila tidak ada tagihan jatuh tempo — posisinya di urutan tetap dihitung dari wadahnya, bukan dari keterlihatannya.

### 3. Urutan LAMA (v3.20.28) — dan mengapa ia melanggar permintaan
Urutan DOM lama di `src/dashboard.html` (mobile = DOM, kecuali grid):

| # | Seksi (lama) | Keterangan |
|---|---|---|
| 1 | Hero net worth (`#dash-total-aset`) | sudah benar |
| — | Catat Kilat (`#quickAddCard`) | non-target |
| 2 | Due recurring (`#recurringDueBanner`) | **salah: harus #4** |
| 3 | Cashflow runway (`#cashflowRunwayStrip`) | **salah: harus #2** |
| — | Budget strip, Mulai di sini, Tren 6 Siklus | non-target |
| 4 | Kalender (`#kalenderGrid`) + Transaksi Terakhir | **salah: harus #5 (terakhir)** |
| 5 | Dompet (`#wallet-panel`) + Utang & Piutang | **salah: dompet harus #3** |

Di desktop lama, kalender (kolom kiri 7/12) dan dompet (kolom kanan 5/12) berdampingan di grid yang sama — urutan "sebelum/sesudah" di antara keduanya hanya didefinisikan oleh `order-1`/`order-2` Fase A, yaitu trik CSS yang membuat visual bergantung pada class, bukan pada DOM. Itu persis yang dilarang tugas ini.

### 4. Tidak ada pengaturan urutan per-pengguna — tidak ada default yang perlu diubah
- Semua kunci `localStorage` di `web/*.js`: `hideNominal`, `lang`, `mk_app_pin_hash`, `mk_app_pin_salt`, `mk_last_user_id`, `mk_native_notif_enabled`, `mode`, `theme` (+ `mk_auto_post_recurring`, `mk_auto_post_last_date` di recurring). Tidak satu pun mengatur urutan.
- Grep `mk_dash_order|dashOrder|dashboardOrder|dashboard_order|sectionOrder` di `web/` + `src/` = **nol**. Tidak ada UI pengaturan urutan di mana pun.
- Kesimpulan: tidak ada default yang perlu diubah, dan **tidak dibangun** UI pengaturan baru (sesuai tugas).

### 5. Grid 7/12 + 5/12 menghalangi urutan global — diputuskan restrukturisasi
Dompet harus tampil SEBELUM kalender di DOM maupun visual, sementara di grid lama dompet berada di kolom kanan yang DOM-nya sesudah kolom kalender. Dua opsi dipertimbangkan:
- **(a) Tukar kolom** (dompet kiri 7/12, kalender kanan 5/12) — **DITOLAK**. Banner due (#4) harus berada DI ANTARA dompet (#3) dan kalender (#5) di DOM; strip selebar penuh di tengah grid membuat penempatan kolom rapuh, dan di desktop kedua seksi akan mulai pada garis-y yang sama sehingga "dompet sebelum kalender" hanya benar dari kiri-ke-kanan — ambigu, bukan urutan atas-ke-bawah yang diminta.
- **(b) Dompet keluar dari grid ke alur utama selebar penuh** — **DIPILIH**. Urutan visual = urutan DOM tanpa ambiguitas di semua viewport; grid 2 kolom dipertahankan untuk kalender vs Utang & Piutang. Konsekuensi yang disengaja: kartu Dompet kini selebar penuh di desktop (dulu 5/12 di sidebar). Bila Liandi lebih suka Dompet tetap sempit, itu butuh desain grid baru — bukan sekadar mengembalikan `order`.

### 6. Pixel v3 (CRT total, PR #28) aman — CSS menarget id/class, bukan posisi
- Aturan Pixel di `src/styles.html` menarget id (`#cashflowRunwayStrip`, `#budgetStrip`, `#recurringDueBanner`) dan class (`.brand-gradient`, `.theme-pixel`); boot screen dibuat JS (`web/ui-shell.js`) dengan id-nya sendiri. Memindah node tidak mengubah id/class-nya.
- Hero (glow fosfor, `brand-gradient`) **tidak disentuh sama sekali** — blok hero byte-identik dengan v3.20.28 (verifikasi: `git diff` tidak menyentuh baris hero).
- Tidak ada inline script/style baru di diff (verifikasi: grep `^\++.*(<script|style=|onclick)` pada diff `dashboard.html` = nol). CSP utuh; `web/config.js` tidak disentuh.

### 7. Kontras WCAG AA tidak turun — hero tidak pindah, tidak ada pasangan warna baru
- Hero tidak pindah posisi dan warnanya tidak berubah, jadi semua pasangan kontras hero sama dengan v3.20.28 (terburuk terang 4,81:1, gelap 5,62:1 — audit-055). Kartu Dompet hanya berubah LEBAR (5/12 → penuh) dengan class/warna yang sama — lebar bukan pasangan kontras.
- Karena tidak ada pasangan warna baru, **tidak ada pengukuran ulang**; yang ada adalah kunci tes kontras hero (`tests/dash-a1-header-kontras.test.js`) yang lolos di suite penuh WIB + UTC.

### 8. Widget Android tidak terpengaruh — snapshot-push membaca data, bukan layout
- `web/widget-snapshot.js` mengumpulkan data dari `walletBalances()` + `computeCashflowRunway` (fungsi yang SAMA dengan strip dashboard) dan fallback membaca `#dash-saldo-aktif` via `getElementById` — id itu tidak pindah dan tidak berubah.
- File tersebut tidak mengandung `querySelector`, `children`, `parent`, atau `order` (grep = hanya `indexOf` pada status runway). Tidak ada ketergantungan pada urutan/posisi DOM.
- Tes `tests/widget-android.test.js` lolos penuh sebagai bagian dari 747 tes (WIB + UTC).

## Perubahan yang Diterapkan

### Urutan akhir LENGKAP (baru) — DOM = visual, mobile 360px maupun desktop 1280px

| Urutan | Seksi | Posisi baru |
|---|---|---|
| — | Header ("Ringkasan") | tetap |
| **1** | **Net worth** — hero `#dash-total-aset` | tetap (paling atas) |
| — | Catat Kilat `#quickAddCard` | tetap, tepat di bawah hero |
| **2** | **Cashflow runway** `#cashflowRunwayStrip` | **naik** dari bawah banner due → tepat sesudah Catat Kilat |
| — | Budget strip `#budgetStrip` | tetap (di antara runway dan Dompet) |
| — | Mulai di sini `#startHereCard` | tetap |
| — | Tren 6 Siklus `#dashTrendCard` | tetap |
| **3** | **Dompet** `#wallet-panel` | **pindah** dari kolom kanan grid → alur utama selebar penuh (`mb-4 sm:mb-5`), isi kartu byte-identik |
| **4** | **Due recurring** `#recurringDueBanner` | **pindah** dari atas runway → sesudah Dompet |
| **5** | **Kalender** `#kalenderGrid` | tetap di kolom kiri grid 7/12 (kini terakhir dari lima seksi) |
| — | Transaksi Terakhir `#dashRecentList` | tetap di bawah kalender, kolom yang sama |
| — | Utang & Piutang `#dash-hutang`/`#dash-piutang` | tetap di kolom kanan grid 5/12 (kini satu-satunya isi kolom kanan) |

- Class `order-1`/`order-2`/`xl:order-*` Fase A **dihapus seluruhnya** dari `src/dashboard.html` (grep `order-1 xl:order-1|order-2 xl:order-2` = nol). Di luar grid semuanya alur satu kolom; di dalam grid hanya kalender (+recent) vs utang — kalender satu-satunya seksi target di grid, jadi urutan visual kelima seksi = urutan DOM di kedua viewport tanpa trik apa pun.
- Komentar Fase A yang kedaluwarsa diperbarui di tempat (kalender, kolom kanan, Transaksi Terakhir, Zona 3); keputusan (b) §Temuan 5 dan pencabutan A2/9 didokumentasikan di markup.

### Version bump v3.20.28 → v3.20.29
- `package.json` (`version`), `src/Index.html` (meta `app-version` + span `#navUpdatesVersion` — diedit dengan edit tool, bukan `sed`, sesuai pelajaran v2), `src/updates.html` (artikel baru 6 item "Update v3.20.29: Urutan Dashboard Global"; artikel v3.20.28 diubah menjadi kartu `<details>` dengan isi 8 item utuh; label 49 → **50 rilis**), `README.md` (badge, nama APK, seksi changelog v3.20.29).
- `docs/` tidak memiliki referensi versi (grep `3.20.28` di `docs/` = nol) — tidak ada yang perlu diubah di sana.
- Pin versi di 4 file tes: `android-m3-ui` (meta), `pro-web-ui` (×3: nav, latest-release, pkg), `wave-v320-upgrades` (pkg), `widget-android` (param input `patchAndroidProject`, mengikuti pola bump v3.20.28).
- `versionCode` 3020028 → **3020029** otomatis via `parseVersionCode` (`build.mjs`); `minSupportedVersion` tetap 3.19.1.

### Lock test baru — `tests/dashboard-order.test.js` (9 tes)
1. Urutan DOM lima seksi dibaca dari **pohon hasil parse** (tokenizer HTML mini — urutan dokumen, bukan `indexOf` string mentah).
2. Net worth = hero: label kamus `dash.networth` + rumus Saldo Aktif + Aset + Piutang − Utang.
3. Non-target: quickAdd tepat di bawah hero; budget/startHere/tren di antara runway dan Dompet.
4. Non-target: Transaksi Terakhir di bawah kalender; Utang & Piutang sesudah kalender.
5. Larangan class `order-*` di class mana pun (regex `\b` agar `border-2` spinner tren tidak ikut tercocok).
6. Struktur visual: dompet + due di luar grid (anak langsung `#view-dashboard`); grid hanya kalender + utang; kolom kiri 7/12 sebelum kanan 5/12 (argumen viewport 360px vs 1280px di komentar tes).
7. **Render nyata (vm):** `checkAndRenderDueRecurringBanner()` dari `web/ui-feat-recurring.js` dijalankan dengan DB fixture (tagihan Internet jatuh tempo 15 Nov, hari ini 18 Nov) — strip runway + banner terisi DI TEMPAT, urutan DOM tidak berubah.
8. Pagar statis: tidak ada JS di `web/*.js` yang memindah kelima seksi (`appendChild`/`insertBefore`/dst. pada id seksi).
9. Pagar statis: tidak ada kunci pengaturan urutan per-pengguna.
- `tests/dash-a2-widget-konten.test.js`: A2/9 ditulis ulang (Fase A dicabut — menunjuk ke file lock test baru); A2/6 disesuaikan (Transaksi Terakhir kini sebelum Utang, bukan sebelum kolom Dompet/Utang; Dompet harus sebelum kalender).

## Catatan Migrasi Pengguna

- Tidak ada migrasi. Urutan baru berlaku untuk semua pengguna segera sesudah update ke v3.20.29, tanpa pengaturan apa pun — dan memang tidak dapat diubah per pengguna.
- Yang akan dilihat pengguna: Dompet lebih atas (tepat di bawah ringkasan tren), banner tagihan jatuh tempo sesudah Dompet, kalender + Transaksi Terakhir paling bawah. Semua tombol, angka, dan alur tetap sama; kartu Dompet di desktop kini selebar penuh (dulu setengah lebar di sidebar).
- Tidak ada berkas baru di precache (88 entri, tetap) dan tidak ada font/berkas baru.

## Verifikasi

### PASS — tes (29 Nov 2026)
- Baseline v3.20.28: **738/738** (`TZ=Asia/Jakarta`, 37,5 dtk; run dimulai sebelum edit pertama, tes A2 memuat `dashboard.html` pada saat require — sebelum edit mendarat; angka sama dengan audit-055).
- Sesudah perubahan, `TZ=Asia/Jakarta node --test`: **747/747 lolos, 0 gagal** (34,6 dtk).
- Sesudah perubahan, `TZ=UTC node --test`: **747/747 lolos, 0 gagal** (34,4 dtk).
- Baseline 738 + 9 lock test baru = 747. Tidak ada tes yang dihapus; 2 asersi Fase A diperbarui (bukan dihapus diam-diam — lihat §Perubahan).
- `node scripts/check-syntax.mjs`: **LOLOS** — 121 JS/MJS (120 + 1 file tes baru), 14 TS, 3 skrip inline HTML.
- `node build.mjs`: **LOLOS** — `dist/version.json` v3.20.29/3020029, `releaseId 2026-11-29-v3.20.29`, `releaseTitle "Update v3.20.29: Urutan Dashboard Global"`, `dist/index.html` 450 KB (461.447 byte), precache **88 entri** (6 shell + 24 vendor + 58 app — pin tes lolos), `dist/vendor/pixel/` lengkap (5 file), "Menampilkan 50 rilis" hadir.
- `theme-pixel` **254×** di `dist/index.html` (audit-055 mencatat 253×). Selisih 1 BUKAN dari perubahan ini: seluruh kemunculan berasal dari `src/styles.html` (252×, tidak berubah) + `src/Index.html` (2×, tidak berubah); `src/dashboard.html` dan `src/updates.html` mengandung 0×, dan semua 254 kemunculan di bundle berada SEBELUM bagian updates. Angka 253 di audit-055 adalah selisih cara hitung, bukan regresi.

### PASS — lain-lain
- `git diff origin/main...HEAD`: **12 berkas, +633/−90** — kode +488/−90 dalam 11 berkas (commit `e873141`) ditambah audit ini sendiri (+145 baris). `web/config.js` dan file anti-slop lama tidak disentuh.
- **Tidak ada perintah yang kena flag pemeriksaan risiko eksekusi** selama pengerjaan ini (izin eksplisit Liandi 29 Nov 16:55 WIB sudah ada sebelum pengerjaan dimulai).

### Catatan jujur
- Skrip transformasi `src/updates.html` sempat menghasilkan judul kartu `<details>` yang salah ("Update v3.20.28: Tema Pixel v2 …" — karena replace `v3.20.27`→`v3.20.28` jalan sebelum replace judul). Tertangkap oleh verifikasi grep sebelum commit dan diperbaiki; judul kini "Update v3.20.28: Tema Pixel v3 — CRT TOTAL" dengan isi 8 item yang benar.
- Tes render vm sempat bocor: `maybeAutoPostDueRecurring()` (async, tak di-await) membaca `navigator.onLine` sesudah tes selesai (`ReferenceError: navigator is not defined`, 1 file gagal). Diperbaiki dengan `navigator: { onLine: true }` di sandbox (pola yang sama dipakai harness dash-a2); sesudahnya 28/28 pada kedua file tes yang dijalankan terpisah, 747/747 pada suite penuh.
- Asersi `order-1`/`order-2` di skrip reorder sempat gagal dua kali karena hitungan substring (`border-2` mengandung `order-2`); skrip tidak menulis file sebelum semua asersi lolos, jadi tidak ada file yang sempat rusak.

## Belum Diverifikasi

- **Urutan baru di HP fisik Liandi dengan data asli — hanya Liandi yang bisa memastikan** (desktop + mobile, banner due tampil/sembunyi dengan tagihan nyata, kalender + Transaksi Terakhir di bawah).
- Cold start Android sesudah update (bundle terverifikasi di `dist`, bukan di perangkat).
- Widget Android sesudah update (data snapshot terverifikasi tidak bergantung layout — §Temuan 8 — tapi tampilan widget di layar utama HP belum dicek).
- Penilaian Liandi atas kartu Dompet selebar penuh di desktop — perubahan tampilan yang disengaja (§Temuan 5); bila tidak disukai, butuh desain grid baru, bukan sekadar mengembalikan `order`.
- Unlock passkey di HP fisik, impor CSV deskripsi via UI, disconnect Telegram dengan bot asli — di luar cakupan; dicatat dari hotfix v3.20.24.
