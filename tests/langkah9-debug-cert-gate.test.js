// Langkah 9 gelombang Catat Cepat + Dipercaya: gerbang sidik jari
// sertifikat debug di CI. Cache keystore hilang tidak boleh lagi
// diam-diam menghasilkan APK beda sertifikat (pengguna gagal update
// timpa). Tes tidak membaca APK di luar repo (fixture laporan di
// sini); APK contoh v3.21.4 diverifikasi manual saat langkah ini
// dikerjakan, fingerprint-nya sama dengan pin di bawah.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PIN = 'C7:97:C2:1C:5F:0C:6F:53:72:35:42:FF:83:93:E1:16:B3:38:FE:2F:B6:BC:58:11:77:66:92:52:10:B2:BC:48';

async function loadGate() {
  return import('../scripts/check-debug-cert.mjs');
}

test('gerbang debug: pin = fingerprint publik yang diharapkan', async () => {
  const gate = await loadGate();
  assert.equal(gate.EXPECTED_DEBUG_CERT_SHA256, PIN);
});

test('gerbang debug: laporan apksigner cocok (berbagai format) lolos', async () => {
  const gate = await loadGate();
  const hexLower = PIN.replaceAll(':', '').toLowerCase();
  for (const report of [
    `Signer #1 certificate SHA-256 digest: ${hexLower}\n`,
    `Signer #1 certificate SHA-256 digest: ${PIN}\nVerifies\n`,
    `Certificate fingerprints:\n\t SHA256: ${PIN}\n`, // keytool -list -v
  ]) {
    const r = gate.checkDebugCertReport(report);
    assert.equal(r.ok, true, report);
    assert.equal(r.reason, 'cocok');
  }
});

test('gerbang debug: fingerprint berubah / tak terbaca / penanda ganda GAGAL', async () => {
  const gate = await loadGate();
  const wrong = 'ab'.repeat(32);
  const berubah = gate.checkDebugCertReport(`Signer #1 certificate SHA-256 digest: ${wrong}\n`);
  assert.equal(berubah.ok, false);
  assert.equal(berubah.reason, 'fingerprint-berubah');
  assert.equal(berubah.actual, wrong.toUpperCase());

  for (const report of [
    '',
    'bukan laporan sertifikat',
    // Dua penanda tangan: tidak bisa dipastikan, jangan tebak.
    `Signer #1 certificate SHA-256 digest: ${PIN.replaceAll(':', '')}\nSigner #2 certificate SHA-256 digest: ${wrong}\n`,
    'Signer #1 certificate SHA-256 digest: abc123\n', // kependekan
  ]) {
    const r = gate.checkDebugCertReport(report);
    assert.equal(r.ok, false, JSON.stringify(report));
    assert.equal(r.reason, 'sertifikat-tidak-terbaca');
  }
});

test('gerbang debug: CLI exit 0 cocok, exit 1 berubah dengan pesan jelas', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-debug-cert-'));
  try {
    const okFile = path.join(dir, 'ok.txt');
    fs.writeFileSync(okFile, `Signer #1 certificate SHA-256 digest: ${PIN.replaceAll(':', '').toLowerCase()}\n`);
    const ok = spawnSync(process.execPath, ['scripts/check-debug-cert.mjs', okFile], { encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /cocok dengan pin/);

    const badFile = path.join(dir, 'bad.txt');
    fs.writeFileSync(badFile, `Signer #1 certificate SHA-256 digest: ${'cd'.repeat(32)}\n`);
    const bad = spawnSync(process.execPath, ['scripts/check-debug-cert.mjs', badFile], { encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /fingerprint berubah/);
    assert.match(bad.stderr, /tidak bisa update timpa/i);
    assert.match(bad.stderr, /Jangan rilis/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('gerbang debug: workflow memasang gerbang di jalur debug saja', () => {
  const wf = fs.readFileSync('.github/workflows/android-build.yml', 'utf8');
  const gates = [...wf.matchAll(/node scripts\/check-debug-cert\.mjs (\S+)/g)].map((m) => m[1]);
  assert.deepEqual(gates, ['/tmp/debug-keystore.txt', '/tmp/debug-certs.txt'],
    'tepat dua gerbang: keystore + APK debug');
  // Gerbang keystore SEBELUM cache disimpan (anti-racun cache) dan
  // gerbang APK sesudah apksigner verify debug.
  const keystoreGate = wf.indexOf('check-debug-cert.mjs /tmp/debug-keystore.txt');
  const saveCache = wf.indexOf('Save persistent CI debug keystore');
  assert.ok(keystoreGate > 0 && keystoreGate < saveCache);
  const apksignerDebug = wf.indexOf('verify --print-certs android/app/build/outputs/apk/debug/app-debug.apk');
  const apkGate = wf.indexOf('check-debug-cert.mjs /tmp/debug-certs.txt');
  assert.ok(apksignerDebug > 0 && apksignerDebug < apkGate);
  // Jalur signed release TIDAK ikut tergerbangi pin debug.
  const releaseStart = wf.indexOf('Build Signed Release APK & AAB');
  const releaseEnd = wf.indexOf('Upload Release APK artifact');
  assert.ok(releaseStart > 0 && releaseEnd > releaseStart);
  assert.doesNotMatch(wf.slice(releaseStart, releaseEnd), /check-debug-cert/);
});
