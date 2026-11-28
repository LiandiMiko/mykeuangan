// Ukur byte precache SW — metode (a): jumlah ukuran file di disk.
// Cara pakai: node ub-measure-precache.mjs [distDir]
// Membaca daftar ASSETS_TO_CACHE dari <distDir>/sw.js, lalu menjumlahkan
// ukuran tiap file yang terdaftar (path relatif terhadap distDir).
// './' dihitung sebagai index.html (keduanya kunci cache yang sama;
// dicatat terpisah supaya tidak ganda secara diam-diam).
import fs from 'node:fs';
import path from 'node:path';

const distDir = process.argv[2] || 'dist';
const swPath = path.join(distDir, 'sw.js');
const sw = fs.readFileSync(swPath, 'utf8');
const m = sw.match(/const ASSETS_TO_CACHE = \[([\s\S]*?)\];/);
if (!m) { console.error('ASSETS_TO_CACHE tidak ditemukan di', swPath); process.exit(1); }
const entries = [...m[1].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]);

let total = 0;
let totalTanpaDuplikatRoot = 0;
const missing = [];
const rows = [];
const seen = new Set();
for (const e of entries) {
  const rel = e === './' ? 'index.html' : e.replace(/^\.\//, '');
  const p = path.join(distDir, rel);
  if (!fs.existsSync(p)) { missing.push(e); continue; }
  const size = fs.statSync(p).size;
  rows.push({ entry: e, file: rel, bytes: size });
  total += size;
  if (!seen.has(rel)) { totalTanpaDuplikatRoot += size; seen.add(rel); }
}
console.log(`dist: ${distDir}`);
console.log(`entri precache: ${entries.length} (file hilang: ${missing.length}${missing.length ? ' — ' + missing.join(', ') : ''})`);
console.log(`METODE (a) — jumlah byte semua entri (termasuk './' = index.html, dihitung 2x karena dua kunci cache): ${total}`);
console.log(`METODE (a') — jumlah byte file unik (tanpa ganda './' vs './index.html'): ${totalTanpaDuplikatRoot}`);
console.log(`index.html: ${fs.statSync(path.join(distDir, 'index.html')).size} byte`);
for (const r of rows) console.log(`  ${String(r.bytes).padStart(8)}  ${r.entry}`);
