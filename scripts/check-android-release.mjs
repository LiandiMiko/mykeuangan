// Parse reports produced by apksigner verify and aapt dump badging, not release notes or filenames.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const PACKAGE = 'com.mykeuguech.app';

function parseApkReport(certs, badging) {
  const signers = [...certs.matchAll(/^Signer #(\d+) certificate SHA-256 digest:\s*([0-9a-f:]+)\s*$/gim)];
  const certificate = signers[0]?.[2].replaceAll(':', '').toLowerCase();
  if (signers.length !== 1 || signers[0][1] !== '1' || !/^[0-9a-f]{64}$/.test(certificate || '')) {
    throw new Error('Tidak dapat memastikan satu sertifikat penanda tangan APK.');
  }
  const packageLine = badging.match(/^package:.*$/m)?.[0] || '';
  const apkPackage = packageLine.match(/\bname='([^']+)'/)?.[1];
  const version = packageLine.match(/\bversionName='([^']+)'/)?.[1];
  const versionCode = Number(packageLine.match(/\bversionCode='(\d+)'/)?.[1]);
  if (apkPackage !== PACKAGE || !/^\d+\.\d+\.\d+$/.test(version || '') || !Number.isSafeInteger(versionCode) || versionCode <= 0) {
    throw new Error('Identitas paket Android atau versi APK tidak valid.');
  }
  return { certificate, version, versionCode, debuggable: /^application-debuggable\b/m.test(badging) };
}

export function verifyAndroidRelease(previousReports, candidateReports, previousTag, candidateTag) {
  const previous = parseApkReport(previousReports.certs, previousReports.badging);
  const candidate = parseApkReport(candidateReports.certs, candidateReports.badging);
  if (candidate.debuggable) throw new Error('APK debuggable hanya untuk tes internal.');
  if (previousTag !== 'v' + previous.version || candidateTag !== 'v' + candidate.version) {
    throw new Error('Tag rilis berbeda dari versi di manifest APK.');
  }
  if (candidate.certificate !== previous.certificate) {
    throw new Error('Sertifikat berbeda; hentikan publikasi dan rencanakan migrasi pengguna tanpa kehilangan data.');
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
      badging: readFileSync(join(dir, role + '.badging'), 'utf8'),
    });
    const result = verifyAndroidRelease(reports('previous'), reports('candidate'), previousTag, candidateTag);
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (error) {
    console.error('::error::' + error.message);
    process.exitCode = 1;
  }
}
