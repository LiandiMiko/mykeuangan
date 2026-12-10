// Gerbang sidik jari sertifikat DEBUG di CI (langkah 9 gelombang
// Catat Cepat + Dipercaya, antrean audit 10 Des 2026).
//
// APK debug yang dibagikan ke pengguna ditandatangani keystore debug
// persisten CI. Bila cache keystore hilang/berubah, workflow lama
// diam-diam membuat keystore BARU dan tetap hijau (cek lama hanya
// membandingkan APK vs keystore yang ada — keduanya sama-sama baru),
// lalu pengguna tidak bisa update timpa (Android menolak APK beda
// sertifikat; jalan keluarnya uninstall = data lokal hilang).
//
// Skrip ini mempin fingerprint publik yang diharapkan. Dipakai
// workflow android-build dua kali, KHUSUS jalur debug:
//   1. sesudah keystore dipastikan ada, SEBELUM disimpan ke cache
//      (keystore baru yang salah tidak boleh meracuni cache);
//   2. sesudah apksigner verify APK debug hasil build.
// Jalur signed release TIDAK digerbangi skrip ini — fingerprint-nya
// memang berbeda dan sudah dijaga check-android-release.mjs.
//
// Rotasi sertifikat debug yang SENGAJA = ubah pin di bawah dalam PR
// yang sama dengan rencana migrasi pengguna. Jangan longgarkan
// gerbang ini untuk membuat CI hijau.
//
// Masukan: berkas laporan `apksigner verify --print-certs` ATAU
// `keytool -list -v`. Tanpa dependensi baru.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Fingerprint SHA-256 sertifikat debug persisten CI (publik). */
export const EXPECTED_DEBUG_CERT_SHA256 =
  'C7:97:C2:1C:5F:0C:6F:53:72:35:42:FF:83:93:E1:16:B3:38:FE:2F:B6:BC:58:11:77:66:92:52:10:B2:BC:48';

export function normalizeFingerprint(value) {
  return String(value || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
}

/**
 * Ambil fingerprint penanda tangan dari laporan apksigner/keytool.
 * Mengembalikan null bila tidak bisa dipastikan TEPAT SATU
 * sertifikat (0 atau >1) — gerbang harus gagal, bukan menebak.
 */
export function parseCertFingerprint(report) {
  const text = String(report || '');
  const signers = [...text.matchAll(/^Signer #(\d+) certificate SHA-256 digest:\s*([0-9a-f:]+)\s*$/gim)];
  if (signers.length) {
    if (signers.length !== 1 || signers[0][1] !== '1') return null;
    const fp = normalizeFingerprint(signers[0][2]);
    return fp.length === 64 ? fp : null;
  }
  // keytool -list -v: baris "SHA256: C7:97:..." (satu alias debug).
  const keytool = [...text.matchAll(/^\s*SHA-?256:\s*([0-9a-f:]+)\s*$/gim)];
  if (keytool.length !== 1) return null;
  const fp = normalizeFingerprint(keytool[0][1]);
  return fp.length === 64 ? fp : null;
}

/** Bandingkan laporan dengan pin. Tidak pernah melempar. */
export function checkDebugCertReport(report) {
  const expected = normalizeFingerprint(EXPECTED_DEBUG_CERT_SHA256);
  const actual = parseCertFingerprint(report);
  if (!actual) {
    return { ok: false, actual: null, expected, reason: 'sertifikat-tidak-terbaca' };
  }
  if (actual !== expected) {
    return { ok: false, actual, expected, reason: 'fingerprint-berubah' };
  }
  return { ok: true, actual, expected, reason: 'cocok' };
}

function colonize(hex) {
  return (hex.match(/.{2}/g) || []).join(':');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2];
  let report = '';
  try {
    report = file && file !== '-' ? readFileSync(file, 'utf8') : readFileSync(0, 'utf8');
  } catch (error) {
    console.error('::error::Gerbang sertifikat debug: laporan tidak bisa dibaca (' + error.message + ').');
    process.exitCode = 1;
  }
  if (!process.exitCode) {
    const result = checkDebugCertReport(report);
    if (result.ok) {
      console.log('Sertifikat debug cocok dengan pin: ' + colonize(result.actual));
    } else if (result.reason === 'sertifikat-tidak-terbaca') {
      console.error('::error::Gerbang sertifikat debug GAGAL: fingerprint tidak terbaca / bukan tepat satu penanda tangan. ' +
        'Build dihentikan — jangan rilis APK yang sertifikatnya tidak terverifikasi.');
      process.exitCode = 1;
    } else {
      console.error('::error::Gerbang sertifikat debug GAGAL: fingerprint berubah. ' +
        'Diharapkan ' + colonize(result.expected) + ', ditemukan ' + colonize(result.actual) + '. ' +
        'Cache/secret keystore debug CI kemungkinan hilang atau berubah: APK ini TIDAK bisa update timpa ' +
        'di HP pengguna (Android menolak beda sertifikat). Jangan rilis. Pulihkan keystore debug persisten ' +
        '(secret ANDROID_DEBUG_KEYSTORE_BASE64 / cache android-debug-keystore-v1), atau bila rotasi memang ' +
        'disengaja, ubah pin EXPECTED_DEBUG_CERT_SHA256 di scripts/check-debug-cert.mjs lewat PR berisi rencana migrasi pengguna.');
      process.exitCode = 1;
    }
  }
}
