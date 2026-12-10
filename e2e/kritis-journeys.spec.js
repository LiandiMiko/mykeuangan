// Perjalanan kritis E2E (audit 10 Des 2026 Kritis 4).
// Semua di Mode Demo lokal: tanpa akun produksi, tanpa secret.
// Fixture waktu relatif terhadap hari ini (data demo memang
// digenerate relatif), jadi suite tidak basi oleh tanggal.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function enterDemo(page) {
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#view-dashboard')).toBeVisible();
  await expect(page.locator('#appLoader')).toBeHidden();
  await expect(page.locator('#dash-total-aset')).toContainText('Rp');
}

test('demo → PIN → dashboard tampil (regresi blank 7 Des)', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  await page.goto('/', { waitUntil: 'networkidle' });
  // Seed PIN 1234 persis format produksi (PBKDF2 600k, salt hex):
  // pengaturan PIN terkunci di Mode Demo, yang diuji di sini adalah
  // jalur unlock boot — jalur yang blank pada 7 Des 2026.
  await page.evaluate(async () => {
    const salt = '00112233445566778899aabbccddeeff';
    const enc = new TextEncoder();
    const keyMat = await crypto.subtle.importKey('raw', enc.encode('1234'), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: enc.encode(salt), iterations: 600000, hash: 'SHA-256' }, keyMat, 256);
    const hex = Array.from(new Uint8Array(bits)).map((x) => x.toString(16).padStart(2, '0')).join('');
    localStorage.setItem('mk_app_pin_salt', salt);
    localStorage.setItem('mk_app_pin_hash', 'pbkdf2$600000$' + hex);
    sessionStorage.removeItem('mk_pin_unlocked');
  });
  await page.reload({ waitUntil: 'networkidle' });

  // Satu prompt PIN saja (single-flight), bukan prompt ganda.
  await expect(page.locator('.swal2-popup')).toHaveCount(1);
  await expect(page.locator('.swal2-title')).toContainText('PIN');
  await page.locator('.swal2-input').fill('1234');
  await page.locator('.swal2-confirm').click();

  await expect(page.locator('#mkDemoBtn')).toBeVisible();
  await page.locator('#mkDemoBtn').click();
  await expect(page.locator('#view-dashboard')).toBeVisible();
  // Inti regresi: skeleton loader hilang dan angka dashboard tampil,
  // bukan layar putih selamanya.
  await expect(page.locator('#appLoader')).toBeHidden();
  await expect(page.locator('#dash-total-aset')).toContainText('Rp');
  expect(pageErrors).toEqual([]);
});

test('catat pengeluaran reimburse → masuk Piutang', async ({ page }) => {
  await enterDemo(page);
  await page.locator('#nav-record').click();
  await page.locator('#fab-out').click();
  await expect(page.locator('#view-form-transaction')).toBeVisible();

  await page.locator('#tr_nominal').fill('97000');
  await page.locator('#tr_advanced_details summary').click();
  await page.locator('#tr_reimburse_enable').check();
  await page.locator('#tr_reimburse_person').fill('Kantor');
  await page.locator('#tr_keterangan').fill('Kopi reimburse E2E');
  await page.locator('#formTransaction button[type=submit]').first().click();

  // Kembali ke dashboard dengan saldo Piutang bertambah 97.000.
  await expect(page.locator('#view-dashboard')).toBeVisible();
  await expect(page.locator('#dash-piutang')).toContainText('97.000');
});

test('backup JSON ekspor → restore merge dasar', async ({ page }) => {
  await enterDemo(page);
  await page.locator('#nav-laporan').click();
  await expect(page.locator('#view-laporan')).toBeVisible();
  await page.locator('#lapExportMenu summary').click();
  await page.locator('[data-action="exportBackupJson"]').click();
  await expect(page.locator('.swal2-title')).toContainText('Ekspor Backup JSON');

  const downloadPromise = page.waitForEvent('download');
  await page.locator('.swal2-confirm').first().click();
  const download = await downloadPromise;
  // Path ASCII di tmpdir: path hasil tes mengandung panah unicode
  // dari judul tes dan membuat File hasil setInputFiles tidak
  // terbaca handler restore di Chromium.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-e2e-'));
  const backupPath = path.join(tmpDir, 'backup.json');
  await download.saveAs(backupPath);
  const backup = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
  expect(Array.isArray(backup.transactions)).toBe(true);
  expect(backup.transactions.length).toBeGreaterThan(0);
  // Dialog ekspor harus benar-benar lepas dari DOM sebelum restore:
  // Swal baru yang ditembak saat animasi tutup berjalan bisa ikut
  // terhapus cleanup dialog lama.
  await expect(page.locator('.swal2-popup')).toHaveCount(0);

  // Restore file yang sama: semua sudah tersimpan, tidak dobel.
  await page.locator('#lapRestoreJsonInput').setInputFiles(backupPath);
  await expect(page.locator('.swal2-title')).toContainText('Semua Data Sudah Tersimpan');
  await page.locator('.swal2-confirm').first().click();

  // Restore dengan satu transaksi baru: merge menambah tepat satu.
  backup.transactions.push({
    ...backup.transactions[0],
    id: 'e2e-restore-1',
    keterangan: 'Transaksi Restore E2E',
    nominal: 12345
  });
  const modifiedPath = path.join(tmpDir, 'backup-modified.json');
  fs.writeFileSync(modifiedPath, JSON.stringify(backup));
  await page.locator('#lapRestoreJsonInput').setInputFiles(modifiedPath);
  await expect(page.locator('.swal2-title')).toContainText('Konfirmasi Restore');
  await page.locator('.swal2-confirm').first().click();
  await expect(page.locator('.swal2-title')).toContainText('Restore Selesai');
  await expect(page.locator('.swal2-html-container')).toContainText('1 entri baru');
});

test('template 1-ketuk tercatat → Urungkan → hilang dari histori', async ({ page }) => {
  await enterDemo(page);
  // Chip template demo nominal tetap (Kopi pagi Rp25.000) di dashboard.
  const chip = page.locator('#quickTemplateChips button', { hasText: 'Kopi pagi' }).first();
  await expect(chip).toBeVisible();
  await chip.click();

  // Tercatat: toast sukses + tombol Urungkan tampil.
  await expect(page.locator('#mkQuickUndoToast')).toContainText('Tercatat: Kopi pagi');
  await expect(page.locator('#btnUndoQuickTx')).toBeVisible();

  // Bukti tercatat di histori siklus ini (toast tetap hidup lintas view).
  await page.locator('#nav-histori').click();
  await expect(page.locator('#view-histori')).toBeVisible();
  await page.locator('#historiSearch').fill('Kopi pagi');
  await expect(page.locator('#view-histori')).toContainText('Kopi pagi');

  // Urungkan menghapus transaksi yang baru dibuat.
  await page.locator('#btnUndoQuickTx').click();
  await expect(page.locator('.swal2-title')).toContainText('Pencatatan dibatalkan.');
  await expect(page.locator('#view-histori')).not.toContainText('Kopi pagi');
});
