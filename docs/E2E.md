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
