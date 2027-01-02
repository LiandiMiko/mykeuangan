// Gelombang "1 update besar" (paket aman) — item 5 (ukur ulang precache)
// + kunci keputusan item 3.
//
// Item 5: kunci metode ukur byte precache supaya angka laporan 7d
// (2.554.312) dan angka sweep (2.219.080) tidak lagi terlihat
// bertentangan — keduanya benar dengan metode berbeda: daftar precache
// memuat './' DAN './index.html' sebagai dua kunci cache terpisah yang
// menunjuk file yang sama, jadi jumlah per-entri (yang disimpan browser)
// = jumlah file unik + tepat satu ukuran index.html. Tes di bawah
// mengunci hubungan itu. Angka absolut TIDAK dikunci di sini (berubah
// tiap rilis); yang dikunci adalah hubungannya.
//
// Item 3 (pindah <style> inline ke file CSS): DITOLAK berdasarkan ukur
// (lihat UB-PRECACHE-NOTE.md). Ringkasnya: 4 varian diukur di Chromium
// 159 headless Slow 4G (2 run tiap kondisi) — inline 2.708/2.712 ms LCP;
// eksternal tanpa preload 3.416/3.256 ms; +preload tema 3.200/2.912 ms;
// +preload tema+Phosphor 2.800/2.820 ms — semuanya lebih buruk dari
// baseline. Tes ub-3-lock di bawah mengunci keadaan yang DIPUTUSKAN
// (style tetap inline) supaya percobaan ulang tidak terjadi diam-diam;
// percobaan ulang yang sah harus memperbarui tes ini + melampirkan
// angka ukur baru yang membuktikan first paint tidak memburuk.
//
// EXECUTION-style: bagian dist menjalankan build BENAR-BENAR di salinan
// repo di direktori temp (pola Wave 3.4/5.2/7b/7d).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_TOP_DIRS = new Set(['.git', 'node_modules', 'dist', 'android', 'supabase']);

function makeTempRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ub-style-precache-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(REPO_ROOT, dir, {
    recursive: true,
    filter: (src) => {
      const rel = path.relative(REPO_ROOT, src);
      if (!rel) return true;
      return !SKIP_TOP_DIRS.has(rel.split(path.sep)[0]);
    }
  });
  return dir;
}

function buildTempRepo(t) {
  const dir = makeTempRepo(t);
  const result = spawnSync(process.execPath, ['build.mjs'], {
    cwd: dir, encoding: 'utf8', timeout: 600000, env: { ...process.env }
  });
  assert.equal(result.status, 0, `build gagal di repo temp:\n${result.stdout}\n${result.stderr}`);
  return dir;
}

// Daftar precache dist/sw.js -> total dua varian metode (a): per-entri
// (seperti yang disimpan browser) dan file unik.
function precacheInventory(dir) {
  const sw = fs.readFileSync(path.join(dir, 'dist', 'sw.js'), 'utf8');
  const m = sw.match(/const ASSETS_TO_CACHE = \[([\s\S]*?)\];/);
  assert.ok(m, 'ASSETS_TO_CACHE tidak ditemukan di dist/sw.js');
  const entries = [...m[1].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]);
  let totalPerEntry = 0;
  let totalUnique = 0;
  const seen = new Set();
  const missing = [];
  for (const e of entries) {
    const rel = e === './' ? 'index.html' : e.replace(/^\.\//, '');
    const p = path.join(dir, 'dist', rel);
    if (!fs.existsSync(p)) { missing.push(e); continue; }
    const size = fs.statSync(p).size;
    totalPerEntry += size;
    if (!seen.has(rel)) { totalUnique += size; seen.add(rel); }
  }
  return { entries, totalPerEntry, totalUnique, missing };
}

test('ub-5a precache metode (a): jumlah per-entri = jumlah file unik + tepat satu index.html', (t) => {
  const dir = buildTempRepo(t);
  const inv = precacheInventory(dir);
  const indexBytes = fs.statSync(path.join(dir, 'dist', 'index.html')).size;
  // Rebase ke main hotfix (985d0a8, v3.20.24): main sudah 85 entri
  // Rebase ke-2 ke main Fase A (9c54a29, v3.20.25): main tetap 85 entri
  // (Fase A tidak menambah modul yang ter-precache).
  // (baseline v3.20.21: 6 shell + 19 vendor + 57 app; +3 file Pixel
  // → 6 shell + 22 vendor + 57 app). Fase B +1 modul app
  // (widget-snapshot.js) → 86: 6 shell + 22 vendor + 58 app.
  // Tema Pixel v2 +2 file vendor Pixel (vt323-latin-400-normal.woff2
  // + OFL-VT323.txt di web/pixel/ → dist/vendor/pixel/) → 88:
  // 6 shell + 24 vendor + 58 app. Delta terverifikasi dari build
  // (node build.mjs: 88 entri, 5 entri vendor/pixel, missing: []).
  // Tema Mission Control v3.20.33 +8 file vendor Mission (5 woff2
  // Orbitron + JetBrains Mono + mission.css + OFL.txt +
  // OFL-JetBrainsMono.txt di web/mission/ → dist/vendor/mission/)
  // → 96: 6 shell + 32 vendor + 58 app.
  // Sprint 1 UX v3.20.34 +3 file vendor Plus Jakarta Sans (woff2 +
  // plus-jakarta.css + OFL.txt di web/plus-jakarta/ →
  // dist/vendor/plus-jakarta/) +1 modul app (ui-feat-settings.js)
  // → 100: 6 shell + 35 vendor + 59 app. Delta terverifikasi dari
  // build (node build.mjs: 100 entri, 35 vendor, 59 app, missing: []).
  // Tambal lemot v3.22.1 langkah 1: GSAP dicabut dari muatan awal
  // (fetch-vendors + build) → precache 111 - 1 = 110 entri.
  // Tambal lag 2 langkah 3: +1 app/i18n-en.js (kamus EN malas,
  // tetap ter-precache supaya offline) → 111 entri.
  // v3.28: +1 app/client-error-reporter.js (pencatat error klien),
  // +1 app/finance-analysis-restore.js (restore backup dipisah dari
  // finance-analysis-backup.js, dimuat malas tapi tetap ter-precache
  // supaya restore jalan offline), +1 app/ui-category-icons.js (pemilih
  // ikon kategori, lazy) → 106 entri.
  // v3.29: +4 modul app lazy — Kilas Balik (ui-kilas-balik.js),
  // Lampiran SPT (ui-lampiran-spt.js), amplop Ramadan
  // (ui-amplop-ramadan.js), target emas dalam gram (ui-goal-gold.js) —
  // tetap ter-precache supaya jalan offline → 110 entri.
  // Gelombang 4: +8 modul app — lazy: usulan kurs (ui-kurs-usulan.js),
  // ekspor PDP (ui-ekspor-pdp.js), PayLater & kartu kredit (ui-kredit.js),
  // arisan (ui-arisan.js), detail transfer (ui-riwayat-mutasi.js), pola
  // tagihan (ui-pola-tagihan.js), jatuh tempo H-3 (ui-jatuh-tempo.js);
  // eager: log transfer + ringkasan tabungan (riwayat-log.js) → 118 entri.
  // Gelombang 8: +1 ./anti-frame.js (skrip anti-clickjacking sinkron di
  // <head>, root dist) → 119 entri.
  assert.equal(inv.entries.length, 120, `precache harus 120 entri (110 v3.29 + 8 gelombang 4 + 1 gelombang 8 + 1 belanja), ketemu ${inv.entries.length}`);
  assert.deepEqual(inv.missing, [], `file precache hilang: ${inv.missing.join(', ')}`);
  // Mekanisme selisih 7d vs sweep: './' dan './index.html' adalah dua
  // kunci cache berbeda untuk file yang sama — browser menyimpan
  // keduanya, jadi total per-entri melebihi total file unik tepat
  // sebesar satu index.html.
  assert.equal(
    inv.totalPerEntry - inv.totalUnique, indexBytes,
    `selisih metode (a) per-entri vs unik harus tepat satu index.html (${indexBytes} byte), ketemu ${inv.totalPerEntry - inv.totalUnique}`
  );
  assert.ok(inv.totalUnique > 2000000, `total file unik harus > 2 MB, ketemu ${inv.totalUnique}`);
  assert.ok(inv.totalPerEntry > inv.totalUnique, 'total per-entri harus lebih besar dari total unik (ada ./ ganda)');
});

test('ub-3-lock item 3 DITOLAK: blok gaya tema tetap inline di dist/index.html (keputusan terukur)', (t) => {
  // Lihat UB-PRECACHE-NOTE.md ("Item 3 — KEPUTUSAN: DITOLAK"): pemindahan
  // ke file eksternal terukur memperburuk first paint/LCP Slow 4G di
  // SEMUA varian yang dicoba (+92 s.d. +708 ms LCP). Sampai ada pendekatan
  // baru yang TERUKUR tidak memburuk, style tetap inline di sini.
  const dir = buildTempRepo(t);
  const html = fs.readFileSync(path.join(dir, 'dist', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
  const realStyle = html.match(/\n<style>\n([\s\S]*?)\n<\/style>/);
  assert.ok(realStyle, 'dist/index.html harus memuat blok <style> tema inline');
  assert.ok(realStyle[1].length > 10000, `isi blok <style> terlalu kecil (${realStyle[1].length} byte) — tema hilang?`);
  assert.match(realStyle[1], /:root\s*\{[^}]*--color-brand:/, 'blok <style> harus memuat variabel tema :root');
  assert.doesNotMatch(html, /href="\.\/mk-theme\.css"/, 'tidak boleh ada <link> mk-theme.css (item 3 ditolak — lihat UB-PRECACHE-NOTE.md)');
  assert.ok(!fs.existsSync(path.join(dir, 'dist', 'mk-theme.css')), 'dist/mk-theme.css tidak boleh ada (item 3 ditolak)');
  const preloads = html.match(/<link rel="preload"[^>]*>/g) || [];
  assert.equal(preloads.length, 3, `preload harus tetap 3 (7d), ketemu ${preloads.length}`);
});
