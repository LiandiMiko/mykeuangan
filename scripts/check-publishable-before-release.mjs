// Gerbang rilis APK sesudah rotasi kunci K1 (tambal penantang
// S-3, 15 Des 2026).
//
// Jebakan yang dicegah: minSupportedVersion sudah naik ke
// 3.23.0, tapi APK 3.23.0 yang diterbitkan dari commit sebelum
// web/config.js pindah ke publishable key masih membawa anon
// key legacy — APK itu berada tepat di versi minimum dan akan
// mati saat legacy dimatikan, padahal What's New menjanjikan
// hanya versi DI BAWAH 3.23.0 yang tidak bisa terhubung.
//
// Aturan gerbang (dijalankan workflow Android sebelum build
// rilis diterbitkan): config yang benar-benar masuk APK harus
// memuat publishable key.
//   - web/config.js ter-track ADA: file itu sumber kebenaran
//     (workflow hanya menulis config fallback bila file tidak
//     ada), jadi secret GitHub SUPABASE_PUBLISHABLE_KEY TIDAK
//     berpengaruh selama file ter-track masih legacy. File
//     harus memuat sb_publishable_... dan tidak boleh memuat
//     sb_secret_.../JWT service_role.
//   - web/config.js TIDAK ada: config dibuat workflow dari
//     secret GitHub, jadi SUPABASE_PUBLISHABLE_KEY wajib ada
//     di env dan berawalan sb_publishable_.
// Nilai kunci tidak pernah dicetak; hanya nama/jenisnya.
//
// Pemakaian: node scripts/check-publishable-before-release.mjs [--root <dir>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function checkPublishableBeforeRelease({ root, env = process.env }) {
  const problems = [];
  let pkg = {};
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  } catch (_) { /* versi hanya untuk pesan */ }
  const version = pkg.version || '?';
  const minSupported = (pkg.appUpdate && pkg.appUpdate.minSupportedVersion) || '?';
  const cfgFile = path.join(root, 'web', 'config.js');
  if (fs.existsSync(cfgFile)) {
    const config = fs.readFileSync(cfgFile, 'utf8');
    if (/sb_secret_[A-Za-z0-9_-]{8,}/.test(config) ||
        /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*(?:cm9sZSI6InNlcnZpY2Vfcm9sZSI|InJvbGUiOiJzZXJ2aWNlX3JvbGUi|CJyb2xlIjoic2VydmljZV9yb2xlI)/.test(config)) {
      problems.push(
        'web/config.js memuat kunci RAHASIA (sb_secret_/service_role); ' +
        'rilis APK diblokir dan kunci itu harus dianggap bocor.');
    } else if (!/sb_publishable_[A-Za-z0-9_-]{8,}/.test(config)) {
      problems.push(
        `web/config.js ter-track belum memuat publishable key ` +
        `(masih anon legacy), padahal versi ${version} / ` +
        `minSupportedVersion ${minSupported}. APK yang diterbitkan ` +
        'sekarang akan mati saat legacy dimatikan. Selesaikan ' +
        'langkah 4 docs/ROTASI-KUNCI.md (commit config publishable) ' +
        'dulu. Catatan: secret GitHub SUPABASE_PUBLISHABLE_KEY ' +
        'tidak berpengaruh selama web/config.js ter-track ada.');
    }
  } else {
    const fromSecret = env.SUPABASE_PUBLISHABLE_KEY || '';
    if (!fromSecret.startsWith('sb_publishable_')) {
      problems.push(
        'web/config.js tidak ada dan secret GitHub ' +
        'SUPABASE_PUBLISHABLE_KEY belum terpasang/berformat ' +
        'publishable; APK rilis tidak boleh diterbitkan dari ' +
        'config legacy. Lihat docs/ROTASI-KUNCI.md langkah 2+4.');
    }
  }
  return problems;
}

const isMain = process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const rootArg = process.argv.indexOf('--root');
  const root = rootArg >= 0
    ? path.resolve(process.argv[rootArg + 1])
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const problems = checkPublishableBeforeRelease({ root });
  if (problems.length) {
    for (const problem of problems) console.error(`GERBANG RILIS APK: ${problem}`);
    process.exit(1);
  }
  console.log('Gerbang rilis APK OK: config publishable terkonfirmasi (nama/jenis saja).');
}
