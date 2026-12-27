// Parse reports produced by apksigner verify and aapt dump badging, not release notes or filenames.
//
// Rotasi kunci (APK Signature Scheme v3): APK publik lama ditandatangani
// kunci debug persisten CI. APK release ditandatangani DUA kunci:
//   - skema v2 (dibaca Android 8.0–8.1, API 26–27): tetap kunci lama;
//   - skema v3 + lineage (dibaca Android 9+, API 28+): kunci release baru,
//     dengan bukti bahwa kunci lama menyetujui pergantian.
// Jadi pengguna lama bisa update timpa tanpa uninstall. Gerbang ini
// memeriksa dua laporan apksigner per APK:
//   - `certs`       = `apksigner verify --print-certs --min-sdk-version 28`
//   - `legacyCerts` = `apksigner verify --print-certs --max-sdk-version 27`
// Kunci lama (legacy) wajib sama persis dengan APK publik sebelumnya.
// Kunci API 28+ hanya boleh berganti SEKALI, dari kunci debug terpin ke
// kunci release terpin di EXPECTED_RELEASE_CERT_SHA256. Kunci lain ditolak.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { EXPECTED_DEBUG_CERT_SHA256 } from './check-debug-cert.mjs';

const PACKAGE = 'com.mykeuguech.app';

/** Kunci asal rotasi: kunci debug persisten CI yang menandatangani APK publik lama. */
export const ROTATION_SOURCE_CERT_SHA256 = EXPECTED_DEBUG_CERT_SHA256;

/**
 * Fingerprint SHA-256 sertifikat kunci release baru (publik, bukan rahasia).
 * Dipin 27 Des 2026 dari ringkasan build release run 52050761646 (#154,
 * commit 3acbc26, langkah rotasi v3 lulus). Kunci lain tetap DITOLAK.
 */
export const EXPECTED_RELEASE_CERT_SHA256 = 'E3:80:36:1E:18:FA:D7:E4:EA:02:12:CA:A1:51:BC:4F:52:34:88:A4:07:B5:15:B8:36:0E:20:DC:99:48:BC:F6';

function normalize(value) {
  const hex = String(value || '').replace(/[^0-9a-f]/gi, '').toLowerCase();
  return hex.length === 64 ? hex : null;
}

function parseSigner(report) {
  const signers = [...String(report || '').matchAll(/^Signer #(\d+) certificate SHA-256 digest:\s*([0-9a-f:]+)\s*$/gim)];
  const certificate = normalize(signers[0]?.[2]);
  if (signers.length !== 1 || signers[0][1] !== '1' || !certificate) {
    throw new Error('Tidak dapat memastikan satu sertifikat penanda tangan APK.');
  }
  return certificate;
}

function parseApkReport({ certs, legacyCerts, badging }) {
  const certificate = parseSigner(certs);
  const legacyCertificate = parseSigner(legacyCerts);
  const packageLine = String(badging || '').match(/^package:.*$/m)?.[0] || '';
  const apkPackage = packageLine.match(/\bname='([^']+)'/)?.[1];
  const version = packageLine.match(/\bversionName='([^']+)'/)?.[1];
  const versionCode = Number(packageLine.match(/\bversionCode='(\d+)'/)?.[1]);
  if (apkPackage !== PACKAGE || !/^\d+\.\d+\.\d+$/.test(version || '') || !Number.isSafeInteger(versionCode) || versionCode <= 0) {
    throw new Error('Identitas paket Android atau versi APK tidak valid.');
  }
  return { certificate, legacyCertificate, version, versionCode, debuggable: /^application-debuggable\b/m.test(badging) };
}

export function verifyAndroidRelease(previousReports, candidateReports, previousTag, candidateTag, pins = {}) {
  const rotationSource = normalize(pins.rotationSource ?? ROTATION_SOURCE_CERT_SHA256);
  const releasePin = normalize(pins.release ?? EXPECTED_RELEASE_CERT_SHA256);
  const previous = parseApkReport(previousReports);
  const candidate = parseApkReport(candidateReports);
  if (candidate.debuggable) throw new Error('APK debuggable hanya untuk tes internal.');
  if (previousTag !== 'v' + previous.version || candidateTag !== 'v' + candidate.version) {
    throw new Error('Tag rilis berbeda dari versi di manifest APK.');
  }
  // Android 8.0–8.1 hanya membaca skema v2: kunci lama tidak boleh berubah.
  if (candidate.legacyCertificate !== previous.legacyCertificate) {
    throw new Error('Sertifikat berbeda; hentikan publikasi dan rencanakan migrasi pengguna tanpa kehilangan data.');
  }
  // Kunci API 28+ yang berbeda dari kunci v2 hanya sah bila itu kunci release terpin.
  if (candidate.certificate !== candidate.legacyCertificate && (!releasePin || candidate.certificate !== releasePin)) {
    throw new Error('Sertifikat rotasi belum dipin atau tidak cocok dengan EXPECTED_RELEASE_CERT_SHA256.');
  }
  if (candidate.certificate !== previous.certificate) {
    const firstRotation = previous.certificate === previous.legacyCertificate
      && previous.legacyCertificate === rotationSource
      && releasePin && candidate.certificate === releasePin;
    if (!firstRotation) {
      throw new Error('Sertifikat berbeda; hentikan publikasi dan rencanakan migrasi pengguna tanpa kehilangan data.');
    }
  }
  const incoming = candidate.version.split('.').map(Number);
  const installed = previous.version.split('.').map(Number);
  const delta = incoming.map((value, index) => value - installed[index]).find(Boolean) || 0;
  const expectedCode = incoming[0] * 1000000 + incoming[1] * 1000 + incoming[2];
  if (delta <= 0 || incoming[1] >= 1000 || incoming[2] >= 1000
      || candidate.versionCode !== expectedCode || candidate.versionCode <= previous.versionCode) {
    throw new Error('Versi kandidat dan versionCode harus maju dan cocok dengan skema rilis.');
  }
  return candidate;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [dir, previousTag, candidateTag] = process.argv.slice(2);
    const reports = (role) => ({
      certs: readFileSync(join(dir, role + '.certs'), 'utf8'),
      legacyCerts: readFileSync(join(dir, role + '.legacy.certs'), 'utf8'),
      badging: readFileSync(join(dir, role + '.badging'), 'utf8'),
    });
    const result = verifyAndroidRelease(reports('previous'), reports('candidate'), previousTag, candidateTag);
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (error) {
    console.error('::error::' + error.message);
    process.exitCode = 1;
  }
}
