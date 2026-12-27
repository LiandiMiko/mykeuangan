# E2E Browser (Playwright)

Suite end-to-end perjalanan kritis MyKeuGuech di browser nyata
(audit semua skill 10 Desember 2026, Kritis 4). Semua perjalanan
berjalan di **Mode Demo lokal** — tanpa akun produksi, tanpa secret,
data demo digenerate relatif terhadap hari ini jadi suite tidak basi
oleh tanggal.

Perjalanan yang diuji (`e2e/kritis-journeys.spec.js`):

1. **Demo → PIN → dashboard** — regresi blank putih setelah PIN
   (7 Des 2026): satu prompt PIN, unlock, dashboard tampil dan
   skeleton loader hilang.
2. **Catat pengeluaran reimburse → Piutang** — form catat dengan
   centang Reimburse ke "Kantor" menambah saldo Piutang dashboard.
3. **Backup JSON ekspor → restore merge** — ekspor backup dari menu
   Laporan, restore file yang sama (semua sudah tersimpan, tidak
   dobel), lalu restore dengan satu transaksi baru (merge +1).

## Menjalankan lokal

```bash
npm ci
npm run vendors:fetch
npm run build:css
npm run build
npx playwright install chromium   # sekali saja
npm run test:e2e
```

Sudah punya Chromium Playwright di mesin (mis. dari venv Python)?
Tunjuk binary-nya supaya tidak unduh ulang:

```bash
PW_CHROMIUM_PATH=~/.cache/ms-playwright/chromium-*/chrome-linux64/chrome npm run test:e2e
```

Server statis `dist/` dijalankan otomatis oleh Playwright
(`e2e/serve.mjs`, port 4173) — pastikan `npm run build` sudah
dijalankan sesudah perubahan kode terakhir.

## CI

Workflow `.github/workflows/e2e.yml` menjalankan suite ini di setiap
PR dan push ke `main` sebagai job **E2E browser (Playwright)**,
terpisah dari job deploy. Retry terbatas 2x di CI (di
`playwright.config.js`): flake sesaat tidak menggagalkan gerbang,
kegagalan nyata tetap merah. Laporan HTML diunggah sebagai artifact
bila job gagal.

## Gerbang performa relatif (v3.28)

`e2e/perf-gate.spec.js` tidak lagi memakai ambang absolut saja. Sesudah
throttle CPU 4x dipasang, `e2e/perf-baseline.js` menjalankan beban
sintetis tetap (sort angka, format Rupiah, DOM kecil di batas layout
`contain: strict`) tujuh kali di halaman yang sama. Mediannya adalah
baseline runner. Ambang efektif setiap metrik:

```
ambang = ambangAcuan * clamp(baseline / BASELINE_REF_MS, 1, 3)
```

- Runner secepat mesin acuan atau lebih cepat: ambang acuan tetap
  (tab 300 ms, render pertama 2.000 ms, tema 150 ms, paint tema
  300 ms). Pengetatan tidak hilang.
- Runner lebih lambat: ambang naik sebanding, paling banyak 3x, jadi
  regresi besar (kelas v3.22.0, 2.069 ms) tetap merah.
- FPS scroll tidak diskalakan (diukur tanpa throttle).

`BASELINE_REF_MS` (60 ms) masih estimasi: laptop dev terukur baseline
~200 ms dengan pindah tema 154-390 ms, sedangkan CI pernah mencatat
53-74 ms untuk kerja tema yang sama. Setiap run mencetak
`perf baseline runner: sampel=... median=... skala=...x`; sesudah
beberapa run CI, ganti `BASELINE_REF_MS` dengan median baseline CI
yang biasa. Batas waktu tes tema dinaikkan ke 180 detik supaya runner
lambat tidak gagal karena waktu dinding.
