// Probe drift migrasi berkala (tambal drift 11 Des 2026, S5
// 15 Des 2026: role baca-saja, bukan service_role).
//
// Dijalankan terjadwal mingguan dari GitHub Actions
// (.github/workflows/migration-drift-probe.yml). Read-only:
// terhubung ke Postgres produksi sebagai role drift_probe_ro
// (migrasi 20261215090200) yang HANYA punya SELECT pada
// supabase_migrations.schema_migrations, lalu membandingkan
// buku besar itu dengan manifest repo.
//
// Kenapa bukan service_role lagi: secret CI yang bocor tidak
// boleh berarti akses penuh data pengguna. Role probe yang
// bocor hanya membocorkan daftar versi/nama migrasi. Pemeriksaan
// "RPC klien terdefinisi migrasi repo" tetap dijaga gerbang CI
// required scripts/check-migration-drift.mjs (tidak dilemahkan);
// probe mingguan ini khusus membuktikan buku besar PRODUKSI
// selaras manifest.
//
// Anti-spam: melapor (exit 1 + berkas laporan untuk issue) HANYA
// bila drift ditemukan. Tanpa secret, probe menyatakan TERBLOKIR
// di ringkasan dan exit 0 — tidak membuat issue/red mingguan,
// tapi juga tidak mengklaim produksi bersih.
//
// Secret yang dibutuhkan (Settings -> Secrets -> Actions):
//   DRIFT_PROBE_DATABASE_URL  (connection string session pooler
//                              sebagai drift_probe_ro; password
//                              dibuat Liandi sendiri, lihat
//                              docs/ROTASI-KUNCI.md. JANGAN
//                              pernah ditempel di chat/repo.)
// Connection string TIDAK pernah dicetak ke log.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { collectFromRepo } from './check-migration-drift.mjs';

// Perbandingan murni (dites di tests/migration-drift-gate.test.js).
// snapshot.functions opsional: jalur role baca-saja tidak
// membacanya (hanya buku besar); bila disediakan, RPC klien
// tetap diperiksa seperti sebelumnya.
export function compareSnapshot({ manifest, clientRpcs }, snapshot) {
  const problems = [];
  const ledger = new Map();
  for (const row of (snapshot && snapshot.ledger) || []) {
    ledger.set(`${row.version}:${row.name}`, row);
  }
  const manifestKeys = new Set();
  for (const e of (manifest && manifest.migrations) || []) {
    const key = `${e.ledgerVersion}:${e.name}`;
    manifestKeys.add(key);
    if (!ledger.has(key)) {
      problems.push(
        `manifest mengklaim terpasang tapi buku besar produksi tidak punya: ` +
        `${e.file} (ledgerVersion ${e.ledgerVersion})`
      );
    }
  }
  for (const key of ledger.keys()) {
    if (!manifestKeys.has(key)) {
      problems.push(`buku besar produksi punya baris di luar manifest repo: ${key}`);
    }
  }
  if (snapshot && Array.isArray(snapshot.functions)) {
    const prodFunctions = new Set(snapshot.functions.map(String));
    for (const rpc of [...clientRpcs].sort()) {
      if (!prodFunctions.has(rpc)) {
        problems.push(`RPC dipanggil klien tapi ABSEN di produksi: ${rpc}`);
      }
    }
  }
  return problems;
}

// Baca buku besar lewat psql sebagai drift_probe_ro. Query-nya
// tetap (bukan input pengguna): hanya version+name, terurut.
export function parseLedgerTsv(text) {
  return String(text || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [version, name = ''] = line.split('\t');
      return { version: String(version || '').trim(), name: String(name || '').trim() };
    })
    .filter((row) => /^\d{14}$/.test(row.version));
}

// Connection string dipecah ke env libpq (PGHOST/PGUSER/
// PGPASSWORD/...), TIDAK pernah jadi argumen psql: argumen
// proses terlihat di daftar proses runner selama psql jalan
// (tambal penantang ringan R-2). Password hanya hidup di env
// proses anak ini dan tidak dicetak.
export function psqlEnvFromDatabaseUrl(databaseUrl) {
  const url = new URL(databaseUrl);
  const env = {
    PGHOST: decodeURIComponent(url.hostname),
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGDATABASE: decodeURIComponent(url.pathname.replace(/^\//, '')) || 'postgres',
  };
  if (url.password) env.PGPASSWORD = decodeURIComponent(url.password);
  const sslmode = url.searchParams.get('sslmode');
  if (sslmode) env.PGSSLMODE = sslmode;
  return env;
}

function fetchLedger(databaseUrl) {
  const out = execFileSync('psql', [
    '-X',
    '-v', 'ON_ERROR_STOP=1',
    '-At',
    '-F', '\t',
    '-c',
    "select version, coalesce(name, '') " +
    'from supabase_migrations.schema_migrations order by version'
  ], {
    encoding: 'utf8',
    timeout: 30000,
    env: {
      ...process.env,
      ...psqlEnvFromDatabaseUrl(databaseUrl),
      PGCONNECT_TIMEOUT: '10',
      PGAPPNAME: 'mykeuguech-drift-probe',
      // Password hanya dari psqlEnvFromDatabaseUrl di atas;
      // jangan pernah menulis connection string ke log psql.
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  return parseLedgerTsv(out);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const databaseUrl = process.env.DRIFT_PROBE_DATABASE_URL;
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  const report = (text) => {
    console.log(text);
    if (summaryPath) fs.appendFileSync(summaryPath, text + '\n');
  };
  if (!databaseUrl) {
    report(
      'PROBE DRIFT TERBLOKIR: secret DRIFT_PROBE_DATABASE_URL belum ada di ' +
      'GitHub Actions, jadi produksi TIDAK diperiksa run ini. Buat password ' +
      'role drift_probe_ro dan simpan connection string-nya sebagai secret ' +
      'itu (lihat docs/ROTASI-KUNCI.md). Ini bukan bukti produksi bersih.'
    );
    process.exit(0);
  }
  let ledger;
  try {
    ledger = fetchLedger(databaseUrl);
  } catch (e) {
    // Sengaja tanpa detail error mentah: pesan psql bisa memuat
    // host/user. Cukup kode keluarnya untuk diagnosis kasar.
    console.error(
      'Probe gagal membaca buku besar produksi sebagai drift_probe_ro ' +
      `(psql exit ${e && e.status != null ? e.status : 'tidak diketahui'}). ` +
      'Periksa secret DRIFT_PROBE_DATABASE_URL dan password role.'
    );
    process.exit(1);
  }
  const data = collectFromRepo(root);
  const problems = compareSnapshot(data, { ledger });
  if (problems.length) {
    const text = [
      'DRIFT MIGRASI TERDETEKSI probe berkala:',
      ...problems.map((p) => '- ' + p),
      '',
      'Tindak lanjut: verifikasi objek per migrasi, pasang yang absen,',
      'selaraskan buku besar + supabase/migrations-manifest.json.'
    ].join('\n');
    fs.writeFileSync(path.join(root, 'migration-drift-report.md'), text + '\n');
    report(text);
    process.exit(1);
  }
  report(
    `Probe drift bersih: ${ledger.length} baris buku besar produksi ` +
    'cocok manifest repo (dibaca sebagai drift_probe_ro, SELECT saja).'
  );
}
