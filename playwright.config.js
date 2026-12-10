// E2E browser MyKeuGuech (audit 10 Des 2026 Kritis 4).
// Perjalanan kritis di Mode Demo lokal — tanpa akun produksi,
// tanpa secret. Lihat docs/E2E.md untuk cara jalan lokal.
const { defineConfig } = require('@playwright/test');

const PORT = 4173;

module.exports = defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  // Retry terbatas di CI saja: kegagalan nyata tetap merah sesudah
  // 2x coba ulang, flake jaringan lokal tidak menggagalkan gerbang.
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1280, height: 900 },
    trace: 'retain-on-failure',
    // Mesin lokal yang sudah punya Chromium Playwright bisa
    // menunjuk binary-nya tanpa unduh ulang.
    launchOptions: process.env.PW_CHROMIUM_PATH
      ? { executablePath: process.env.PW_CHROMIUM_PATH }
      : {}
  },
  webServer: {
    command: 'node e2e/serve.mjs',
    url: `http://127.0.0.1:${PORT}/version.json`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000
  }
});
