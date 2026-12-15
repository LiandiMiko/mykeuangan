// Bukti perilaku aturan .gitleaks.toml dengan gitleaks ASLI
// (tambal penantang S-1/S-2, 15 Des 2026).
//
// Kenapa ada: tes teks config saja pernah meloloskan fragmen
// base64 alignment ketiga yang salah ketik. Skrip ini membuat
// dummy PALSU (bukan kunci asli siapa pun) untuk tiap format
// rahasia proyek, menjalankan binary gitleaks terpin pada tiap
// dummy, dan gagal bila yang harus tertangkap lolos atau yang
// publik/placeholder ikut tertangkap.
//
// Pemakaian: node scripts/check-secret-scan-rules.mjs [path-gitleaks]
// Binary dicari dari argv[2], env GITLEAKS_BIN, lalu "gitleaks"
// di PATH. Dijalankan CI di job required verify (deploy.yml)
// dan workflow secret-scan — sesudah checksum binary terpin
// diverifikasi di workflow yang sama.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gitleaksBin = process.argv[2] || process.env.GITLEAKS_BIN || 'gitleaks';
const config = path.join(root, '.gitleaks.toml');

function b64url(text) {
  return Buffer.from(text, 'utf8').toString('base64url');
}
// JWT dummy: tanda tangan palsu, payload role tertentu. Tiga
// panjang pad menghasilkan tiga alignment base64 dari fragmen
// "role":"service_role" (pad 0/1/2 terbukti beda alignment).
function dummyJwt(role, pad) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({
    pad: 'x'.repeat(pad), role, exp: 1999999999,
  }));
  return `${header}.${payload}.${'A'.repeat(43)}`;
}

const longFake = 'Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk';
// [nama, isi file, harusTertangkap]
const cases = [
  ['service_role JWT alignment pad0', dummyJwt('service_role', 0), true],
  ['service_role JWT alignment pad1', dummyJwt('service_role', 1), true],
  ['service_role JWT alignment pad2', dummyJwt('service_role', 2), true],
  ['anon JWT (publik)', dummyJwt('anon', 0), false],
  ['sb_secret dummy', `sb_secret_${'Ab1'.repeat(12)}`, true],
  ['sb_publishable dummy (publik)', `sb_publishable_${'Ab1'.repeat(12)}`, false],
  ['token Telegram dummy', `123456789:AA${'aB3_-xY9'.repeat(4)}abcd`, true],
  ['kunci Gemini dummy', `AIza${'Ab1_-xY9'.repeat(4)}abc`, true],
  ['assignment CRON_SECRET dummy', `CRON_SECRET = '${longFake}'`, true],
  ['assignment GEMINI_API_KEY dummy', `GEMINI_API_KEY: '${longFake}'`, true],
  ['connection string berpassword dummy',
    'postgresql://drift_probe_ro.contohref:' + 'Sandi' + 'Palsu123@' +
    'aws-0-ap-southeast-2.pooler.supabase.com:5432/postgres', true],
  ['PAT Supabase dummy', `sbp_${'a1b2c3d4'.repeat(5)}`, true],
  ['PAT GitHub dummy', 'ghp_' + 'Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2', true],
  ['placeholder connection string',
    'postgresql://user:<PASSWORD>@host:5432/db', false],
  ['placeholder CRON_SECRET',
    "CRON_SECRET = 'GANTI-DENGAN-SECRET-ACAK-PANJANG'", false],
];

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gitleaks-rules-'));
let failures = 0;
try {
  for (const [name, content, shouldCatch] of cases) {
    const dir = fs.mkdtempSync(path.join(tmp, 'case-'));
    fs.writeFileSync(path.join(dir, 'file.txt'), `x = ${content}\n`);
    const run = spawnSync(gitleaksBin, [
      'dir', dir, '--config', config, '--redact', '--no-banner',
    ], { encoding: 'utf8', timeout: 60000 });
    if (run.error) {
      console.error(`GAGAL menjalankan gitleaks (${gitleaksBin}): ${run.error.message}`);
      process.exit(2);
    }
    const caught = run.status === 1;
    const ok = caught === shouldCatch && (run.status === 0 || run.status === 1);
    if (!ok) failures += 1;
    console.log(
      `${ok ? 'OK  ' : 'GAGAL'} ${name}: ` +
      `${caught ? 'tertangkap' : 'lolos'} (diharapkan ${shouldCatch ? 'tertangkap' : 'lolos'}, exit ${run.status})`
    );
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
if (failures) {
  console.error(`Aturan secret scanning TIDAK sesuai perilaku: ${failures} kasus gagal.`);
  process.exit(1);
}
console.log(`Semua ${cases.length} kasus dummy secret scanning sesuai perilaku.`);
