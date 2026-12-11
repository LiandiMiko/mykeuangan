// Probe drift migrasi berkala (tambal drift 11 Des 2026).
//
// Dijalankan terjadwal mingguan dari GitHub Actions
// (.github/workflows/migration-drift-probe.yml). Read-only:
// memanggil RPC public.migration_drift_snapshot() (EXECUTE hanya
// service_role, lihat migrasi 20261211120000) lalu membandingkan
// buku besar produksi + nama fungsi public dengan manifest repo
// dan RPC yang dipanggil klien.
//
// Anti-spam: melapor (exit 1 + berkas laporan untuk issue) HANYA
// bila drift ditemukan. Tanpa secret, probe menyatakan TERBLOKIR
// di ringkasan dan exit 0 — tidak membuat issue/red mingguan,
// tapi juga tidak mengklaim produksi bersih.
//
// Secret yang dibutuhkan (Settings -> Secrets -> Actions):
//   SUPABASE_URL               (sudah ada)
//   SUPABASE_SERVICE_ROLE_KEY  (BELUM ada per 11 Des 2026 —
//                               ditambah Liandi sendiri dari
//                               dashboard Supabase; jangan pernah
//                               ditempel di chat/repo)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectFromRepo } from './check-migration-drift.mjs';

// Perbandingan murni (dites di tests/migration-drift-gate.test.js).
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
  const prodFunctions = new Set(((snapshot && snapshot.functions) || []).map(String));
  for (const rpc of [...clientRpcs].sort()) {
    if (!prodFunctions.has(rpc)) {
      problems.push(`RPC dipanggil klien tapi ABSEN di produksi: ${rpc}`);
    }
  }
  return problems;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  const report = (text) => {
    console.log(text);
    if (summaryPath) fs.appendFileSync(summaryPath, text + '\n');
  };
  if (!url || !key) {
    report(
      'PROBE DRIFT TERBLOKIR: secret SUPABASE_SERVICE_ROLE_KEY belum ada di ' +
      'GitHub Actions, jadi produksi TIDAK diperiksa run ini. Tambahkan secret ' +
      'itu (dari dashboard Supabase) untuk mengaktifkan probe mingguan. ' +
      'Ini bukan bukti produksi bersih.'
    );
    process.exit(0);
  }
  const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/rpc/migration_drift_snapshot`, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json'
    },
    body: '{}'
  });
  if (!res.ok) {
    console.error(`Probe gagal memanggil snapshot RPC: HTTP ${res.status}`);
    process.exit(1);
  }
  const snapshot = await res.json();
  const data = collectFromRepo(root);
  const problems = compareSnapshot(data, snapshot);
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
    `Probe drift bersih: ${snapshot.ledger.length} baris buku besar produksi ` +
    `cocok manifest repo, ${data.clientRpcs.size} RPC klien semuanya ada di produksi.`
  );
}
