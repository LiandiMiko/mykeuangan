// Gerbang ratchet `deno check` Edge Functions (v3.28).
//
// Latar: saat gerbang ini dibuat, `deno check` atas 8 fungsi
// menghasilkan 45 error tipe lama (klien Supabase tanpa tipe
// Database -> `never`, body `unknown`, null-check). Memperbaiki
// semuanya sekaligus menyentuh jalur keamanan (webauthn,
// delete-account, admin-*) tanpa manfaat perilaku. Gerbang ini
// membekukan utang itu di supabase/functions/deno-check-baseline.json
// dan GAGAL bila:
//   * ada error tipe BARU (sidik jari file|kode|pesan baru, atau
//     jumlahnya naik),
//   * ada error non-tipe (modul/impor tidak ditemukan, lockfile
//     tidak cocok dengan --frozen, sintaks) — kelas yang membuat
//     deploy gagal atau fungsi mati saat boot.
// Error lama yang hilang hanya dicatat (baseline boleh diperkecil
// dengan --update; tidak boleh diperbesar diam-diam di PR).
//
// Pemakaian CI:
//   deno check --frozen <entrypoint...> > deno-check.txt 2>&1 || true
//   node scripts/deno-check-ratchet.mjs deno-check.txt
// Perbarui baseline (hanya bila error berkurang):
//   node scripts/deno-check-ratchet.mjs deno-check.txt --update

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BASELINE_PATH = path.join(ROOT, 'supabase', 'functions', 'deno-check-baseline.json');

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;

export function parseDenoCheck(output) {
  const lines = String(output || '').replace(ANSI, '').replace(/\r/g, '').split('\n');
  const errors = [];
  const fatal = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const ts = /^(TS\d+) \[ERROR\]: (.*)$/.exec(line);
    if (ts) {
      let file = null;
      for (let j = i + 1; j < Math.min(lines.length, i + 40); j += 1) {
        if (/^TS\d+ \[ERROR\]/.test(lines[j])) break;
        const at = /^\s+at file:\/\/\S*?\/((?:_shared|[a-z0-9-]+)\/[A-Za-z0-9_.-]+\.ts):\d+:\d+\s*$/.exec(lines[j]);
        if (at && !/\/deno-dir\/|\/npm\/registry/.test(lines[j])) { file = at[1]; break; }
      }
      errors.push({ code: ts[1], message: ts[2].trim(), file: file || '(tanpa lokasi)' });
      continue;
    }
    if (/^error: /.test(line) && !/^error: Type checking failed\.?$/.test(line)) {
      fatal.push(line.trim());
    }
  }
  return { errors, fatal };
}

export function fingerprintCounts(errors) {
  const counts = {};
  for (const e of errors) {
    const key = `${e.file}|${e.code}|${e.message}`;
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

export function compareToBaseline(counts, baseline) {
  const base = (baseline && baseline.errors) || {};
  const added = [];
  const removed = [];
  for (const [key, n] of Object.entries(counts)) {
    const b = base[key] || 0;
    if (n > b) added.push({ key, count: n - b });
  }
  for (const [key, b] of Object.entries(base)) {
    const n = counts[key] || 0;
    if (n < b) removed.push({ key, count: b - n });
  }
  return { added, removed };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const file = process.argv[2];
  if (!file) {
    console.error('Pemakaian: node scripts/deno-check-ratchet.mjs <keluaran-deno-check.txt> [--update]');
    process.exit(2);
  }
  const { errors, fatal } = parseDenoCheck(fs.readFileSync(file, 'utf8'));
  const counts = fingerprintCounts(errors);
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const { added, removed } = compareToBaseline(counts, baseline);

  if (process.argv.includes('--update')) {
    if (fatal.length || added.length) {
      console.error('Menolak --update: ada error fatal atau error tipe baru. Perbaiki dulu.');
      process.exit(1);
    }
    const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
    fs.writeFileSync(BASELINE_PATH, JSON.stringify({ ...baseline, total: errors.length, errors: sorted }, null, 2) + '\n');
    console.log(`Baseline diperbarui: ${errors.length} error tipe lama tersisa.`);
    process.exit(0);
  }

  for (const r of removed) {
    console.log(`::notice::Error tipe lama hilang (${r.count}x): ${r.key} — perkecil baseline dengan --update.`);
  }
  if (fatal.length || added.length) {
    console.error('GERBANG DENO CHECK GAGAL:');
    for (const f of fatal) console.error(' - fatal: ' + f);
    for (const a of added) console.error(` - error tipe baru (${a.count}x): ${a.key}`);
    process.exit(1);
  }
  if (errors.length === 0 && !/Check /.test(fs.readFileSync(file, 'utf8'))) {
    console.error('GERBANG DENO CHECK GAGAL: keluaran deno check kosong (deno tidak jalan?).');
    process.exit(1);
  }
  console.log(`Gerbang deno check lolos: ${errors.length} error tipe lama (baseline ${baseline.total}), tanpa error baru atau fatal.`);
}
