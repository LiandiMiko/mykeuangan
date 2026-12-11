// Gerbang drift migrasi (tambal drift 11 Des 2026).
//
// Latar: dua migrasi 5 Des belum terpasang produksi selama 6 hari
// dan tidak ada yang tahu, karena tidak ada daftar resmi migrasi
// terpasang yang wajib diperbarui. Gerbang ini jalan di CI (job
// verify yang sudah required) dan GAGAL bila:
//   1. file supabase/migrations/*.sql tidak tercatat di
//      supabase/migrations-manifest.json (manifest tertinggal),
//   2. entri manifest menunjuk file yang tidak ada / status bukan
//      'applied' / ledgerVersion kosong,
//   3. RPC yang dipanggil klien (src/, web/, supabase/functions/)
//      tidak didefinisikan oleh migrasi mana pun di repo.
//
// Urutan aman migrasi baru: tulis file migrasi -> pasang ke
// produksi (idempotent) -> catat buku besar schema_migrations ->
// tambah entri manifest -> PR. Merge sebelum pasang = CI merah,
// memang disengaja supaya drift tidak terulang diam-diam.
//
// Fungsi murni diekspor untuk tes (tests/migration-drift-gate.test.js);
// CLI membaca repo dari argumen --root (default: root repo ini).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function parseMigrationFileName(file) {
  const m = /^(\d{14})_([a-z0-9_]+)\.sql$/.exec(file);
  return m ? { version: m[1], name: m[2] } : null;
}

// Nama RPC dari panggilan .rpc(...) — termasuk bentuk ternary
// .rpc(v2 ? 'restore_backup_v2' : 'restore_backup', ...).
export function extractClientRpcs(source) {
  const rpcs = new Set();
  const callRe = /\.rpc\(([^)]*)\)/gs;
  let m;
  while ((m = callRe.exec(source)) !== null) {
    const arg = m[1];
    // Hanya argumen pertama (sebelum koma di luar string/ternary
    // sederhana): ambil semua literal string snake_case di segmen
    // sebelum '{' payload.
    const head = arg.split('{')[0];
    for (const s of head.matchAll(/['"]([a-z][a-z0-9_]*)['"]/g)) {
      rpcs.add(s[1]);
    }
  }
  return rpcs;
}

// Nama fungsi yang didefinisikan migrasi (create [or replace] function).
export function extractDefinedFunctions(sql) {
  const fns = new Set();
  const clean = sql.replace(/--.*$/gm, '');
  for (const m of clean.matchAll(
    /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?"?([a-z][a-z0-9_]*)"?\s*\(/gi
  )) {
    fns.add(m[1].toLowerCase());
  }
  return fns;
}

export function checkDrift({ migrationFiles, manifest, clientRpcs, definedFunctions }) {
  const problems = [];
  const entries = (manifest && manifest.migrations) || [];
  const byFile = new Map();
  for (const e of entries) {
    if (byFile.has(e.file)) problems.push(`manifest duplikat: ${e.file}`);
    byFile.set(e.file, e);
  }
  const fileSet = new Set(migrationFiles);
  for (const file of migrationFiles) {
    const parsed = parseMigrationFileName(file);
    if (!parsed) {
      problems.push(`nama file migrasi tidak baku (14 digit_version_nama.sql): ${file}`);
      continue;
    }
    const e = byFile.get(file);
    if (!e) {
      problems.push(
        `manifest tertinggal: ${file} belum tercatat di supabase/migrations-manifest.json ` +
        `(pasang ke produksi + catat buku besar dulu, lalu tambah entri status 'applied')`
      );
      continue;
    }
    if (e.version !== parsed.version || e.name !== parsed.name) {
      problems.push(`manifest tidak cocok nama file: ${file} vs version=${e.version} name=${e.name}`);
    }
    if (e.status !== 'applied') {
      problems.push(`migrasi belum terpasang menurut manifest: ${file} status='${e.status}'`);
    }
    if (!/^\d{14}$/.test(String(e.ledgerVersion || ''))) {
      problems.push(`ledgerVersion tidak valid untuk ${file}: '${e.ledgerVersion}'`);
    }
  }
  for (const e of entries) {
    if (!fileSet.has(e.file)) {
      problems.push(`manifest menunjuk file yang tidak ada di repo: ${e.file}`);
    }
  }
  for (const rpc of [...clientRpcs].sort()) {
    if (!definedFunctions.has(rpc)) {
      problems.push(
        `RPC dipanggil klien tapi tidak didefinisikan migrasi mana pun: ${rpc} ` +
        `(drift kelas 5 Des: klien memanggil fungsi yang belum terpasang)`
      );
    }
  }
  return problems;
}

function readTreeFiles(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...readTreeFiles(p, exts));
    else if (exts.some((x) => ent.name.endsWith(x))) out.push(p);
  }
  return out;
}

export function collectFromRepo(root) {
  const migDir = path.join(root, 'supabase', 'migrations');
  const migrationFiles = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
  const manifest = JSON.parse(
    fs.readFileSync(path.join(root, 'supabase', 'migrations-manifest.json'), 'utf8')
  );
  const definedFunctions = new Set();
  for (const f of migrationFiles) {
    for (const fn of extractDefinedFunctions(fs.readFileSync(path.join(migDir, f), 'utf8'))) {
      definedFunctions.add(fn);
    }
  }
  const clientRpcs = new Set();
  const clientDirs = [
    path.join(root, 'src'),
    path.join(root, 'web'),
    path.join(root, 'supabase', 'functions')
  ];
  for (const dir of clientDirs) {
    for (const file of readTreeFiles(dir, ['.js', '.html', '.ts'])) {
      // vendor hasil unduhan bukan kode klien kita.
      if (file.includes(`${path.sep}vendor${path.sep}`)) continue;
      for (const rpc of extractClientRpcs(fs.readFileSync(file, 'utf8'))) {
        clientRpcs.add(rpc);
      }
    }
  }
  return { migrationFiles, manifest, clientRpcs, definedFunctions };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const rootArg = process.argv.indexOf('--root');
  const root = rootArg >= 0
    ? path.resolve(process.argv[rootArg + 1])
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const data = collectFromRepo(root);
  const problems = checkDrift(data);
  if (problems.length) {
    console.error('GERBANG DRIFT MIGRASI GAGAL:');
    for (const p of problems) console.error(' - ' + p);
    process.exit(1);
  }
  console.log(
    `Gerbang drift migrasi lolos: ${data.migrationFiles.length} file migrasi ` +
    `tercatat applied di manifest, ${data.clientRpcs.size} RPC klien ` +
    `semuanya didefinisikan migrasi repo.`
  );
}
