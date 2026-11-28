// Gate test Tailwind (audit-052, utang A1 item 2; pola tes "larangan class
// arbitrary" A2) — class literal di src/ + web/ HARUS ada di
// web/vendor/tailwind.min.css.
//
// Latar: audit dashboard v3.20.22 (saran 1) menemukan class `w-[120px]`
// hilang dari CSS Tailwind lama (build purge dari snapshot lama) sehingga
// pemilih bulan melebar 217px dan header HP meluber 47px. Regenerasi CSS
// menutupnya, tapi tanpa gate, class baru bisa hilang lagi tanpa ada tes
// yang berteriak. Tes ini adalah gate itu.
//
// Cara kerja: (1) kumpulkan SEMUA class literal dari atribut class="..."
// di src/**/*.html + web/**/*.html, template literal JS, argumen
// classList.add/remove/toggle, dan className; (2) parse selector CSS
// asli (unescape `\2c ` dkk.) menjadi himpunan class; (3) tiap kandidat
// harus ada di himpunan itu.
//
// Yang SENGAJA dilewati (bukan false positive yang disembunyikan):
// - class kustom dari blok <style> di tiap file HTML + safelist config
//   (bukan class Tailwind);
// - class hook JS (dipakai querySelector/getElementsByClassName, bukan
//   untuk styling);
// - ikon Phosphor (ph-*, dan nama ikon dari web/phosphor-subset/);
// - fragmen interpolasi ${...} (nama variabel, nilai banding, akhiran
//   nama ikon seperti 'up'/'down' pada `ph-caret-${...}`);
// - DEAD_HOOK_CLASSES di bawah: 2 class yang TERVERIFIKASI mati —
//   tidak ada aturan CSS, tidak di-query JS, tidak dirujuk tes mana pun
//   (grep 2026-11-29). Elemennya sudah distyling penuh oleh class
//   Tailwind di sebelahnya. Bila suatu hari keduanya dipakai, hapus dari
//   daftar ini (atau beri styling) — tes akan memaksa keputusan itu.
//
// Batasan jujur (didokumentasikan, bukan disembunyikan):
// - Class yang dirangkai lewat KONKATENASI string / variabel (mis.
//   `typeBadgeCls` di web/ui-admin.js:461, nilainya ternary literal)
//   TIDAK terlacak — gate hanya melihat literal di atribut class,
//   classList, dan className. Itu celah yang diketahui.
// - Bila web/vendor/tailwind.min.css TIDAK ADA (mis. temp-copy Wave 3.4),
//   tes ini lolos diam-diam (skip), supaya tidak memblokir setup lain.
//   Produksi tidak terpengaruh: deploy.yml + android-build.yml selalu
//   me-regenerasi CSS segar tiap build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSS_PATH = path.join(ROOT, 'web', 'vendor', 'tailwind.min.css');

// 2 class mati (lihat header): tidak ada aturan CSS, tidak di-query JS,
// tidak dirujuk tes. Elemennya sudah distyling penuh oleh class Tailwind
// di sebelahnya. Jangan tambah entri baru tanpa verifikasi yang sama.
const DEAD_HOOK_CLASSES = new Set(['mobile-nav-tab', 'start-step-badge']);

// 17 class yang DULU hilang dari CSS stale dan dipulihkan regenerasi
// (audit saran 1 + regen-check A1 + regen integrasi 2026-11-29).
// Dipakai tes kontrol-negatif: gate harus menandai tepat kelas-kelas ini
// bila dihapus dari himpunan CSS.
const AUDIT_REGENERATED_CLASSES = [
  'w-[120px]', 'min-[400px]:w-[148px]', 'min-[400px]:text-[28px]',
  'min-[400px]:px-3', 'hover:border-brand/40', 'sm:mt-5',
  'active:bg-brand-hover', '-mx-3', 'sm:-mx-4', 'bg-rose-50/60',
  'dark:bg-rose-500/5', 'border-l-4', '-mt-1', 'py-6', 'w-16', 'h-16',
  'z-[90]',
];

function cssUnescape(s) {
  return s
    .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\(.)/g, '$1');
}

// Parse selector CSS menjadi himpunan nama class (unescape penuh).
// Aturan dipisah dengan regex rule (bukan split '}') supaya aturan
// pertama di dalam @media tidak hilang bersama ekor aturan sebelumnya.
function cssClasses(css) {
  const set = new Set();
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selText = m[1].trim();
    if (!selText || selText.startsWith('@')) continue;
    for (const sel of selText.split(',')) {
      for (const c of sel.trim().matchAll(/\.((?:\\[0-9a-fA-F]{1,6}\s?|\\.|[^.:#\s\[>+~])+)/g)) {
        set.add(cssUnescape(c[1]));
      }
    }
  }
  return set;
}

function collectCustomAndHooks() {
  const custom = new Set([
    'active-nav', 'active-theme', 'mobile-nav-active', 'dark-swal', 'no-scrollbar',
    'hide', 'fade-in', 'view-section', 'mk-card-surface', 'brand-gradient',
    'release-summary',
  ]);
  const htmlFiles = [];
  for (const dir of ['src', 'web']) {
    for (const f of fs.readdirSync(path.join(ROOT, dir))) {
      if (f.endsWith('.html')) htmlFiles.push(path.join(dir, f));
    }
  }
  for (const f of htmlFiles) {
    const t = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const m of t.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
      for (const c of m[1].matchAll(/\.([A-Za-z_][\w-]*)/g)) custom.add(c[1]);
    }
  }
  const hook = new Set();
  const jsFiles = fs.readdirSync(path.join(ROOT, 'web'))
    .filter((f) => f.endsWith('.js')).map((f) => path.join('web', f));
  for (const f of jsFiles) {
    const t = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const m of t.matchAll(/querySelector(?:All)?\(['"]([^'"]+)['"]\)/g)) {
      for (const c of m[1].matchAll(/\.([A-Za-z_][\w-]*)/g)) hook.add(c[1]);
    }
    for (const m of t.matchAll(/getElementsByClassName\(['"]([^'"]+)['"]\)/g)) hook.add(m[1]);
  }
  return { custom, hook, htmlFiles, jsFiles };
}

function collectPhosphorIcons() {
  const icons = new Set();
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.css')) {
        const t = fs.readFileSync(p, 'utf8');
        for (const m of t.matchAll(/\.ph-([a-z0-9-]+)/g)) icons.add(m[1]);
      }
    }
  };
  walk(path.join(ROOT, 'web', 'phosphor-subset'));
  return icons;
}

// Pisah nilai atribut class="..." menjadi segmen statis + isi ${...}
// (kurung seimbang, jadi ${...{...}...} tidak bocor ke statis).
function splitTpl(v) {
  const statics = [];
  const interps = [];
  let out = '';
  let i = 0;
  while (i < v.length) {
    const j = v.indexOf('${', i);
    if (j < 0) { out += v.slice(i); break; }
    out += v.slice(i, j);
    statics.push(out);
    out = '';
    let depth = 1;
    let k = j + 2;
    let q = null;
    while (k < v.length && depth > 0) {
      const ch = v[k];
      if (q) { if (ch === q && v[k - 1] !== '\\') q = null; }
      else if (ch === "'" || ch === '"' || ch === '`') q = ch;
      else if (ch === '{') depth++;
      else if (ch === '}') depth--;
      k++;
    }
    interps.push(v.slice(j + 2, k - 1));
    i = k;
  }
  statics.push(out);
  return { statics, interps };
}

function collectCandidates() {
  const { custom, hook, htmlFiles, jsFiles } = collectCustomAndHooks();
  const phIcons = collectPhosphorIcons();
  const candidates = new Map();
  const shapeOk = (cls) => {
    // Bukan class Tailwind bila ada huruf besar (nama variabel JS seperti
    // typeBadgeCls) atau karakter sintaks JS.
    if (/[A-Z]/.test(cls)) return false;
    return /^[!]?-?[A-Za-z][\w\-]*(:[A-Za-z0-9\-\[\]_\/\.%#(),+]+)*$/.test(cls)
      || (/^\[?[A-Za-z]/.test(cls) && !/[\$\{\}`'"()?;=<>]/.test(cls));
  };
  const skip = (cls) => {
    if (!cls || !shapeOk(cls)) return true;
    const base = cls.replace(/^!/, '').split(':').pop();
    if (custom.has(base) || hook.has(base)) return true;
    if (cls === 'ph' || base.startsWith('ph-')) return true;
    if (base.startsWith('mk-') || base.startsWith('swal2-')) return true;
    if (phIcons.has(base)) return true;
    return false;
  };
  const add = (cls, loc) => {
    if (skip(cls)) return;
    if (!candidates.has(cls)) candidates.set(cls, []);
    candidates.get(cls).push(loc);
  };
  for (const f of htmlFiles) {
    const t = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const m of t.matchAll(/class="([^"]+)"/g)) {
      for (const tok of m[1].split(/\s+/)) add(tok, f);
    }
  }
  for (const f of jsFiles) {
    const t = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const m of t.matchAll(/class="([^"]*)"/g)) {
      const { statics, interps } = splitTpl(m[1]);
      for (const p of statics) {
        for (const tok of p.split(/\s+/)) add(tok, `${f}:tpl-static`);
      }
      for (let ii = 0; ii < interps.length; ii++) {
        // Akhiran nama ikon (ph-caret-${... ? 'up' : 'down'}) bukan class.
        if (/ph-[a-z0-9-]*$/.test(statics[ii] || '')) continue;
        for (const br of interps[ii].matchAll(/\?\s*'([^']+)'\s*:|:\s*'([^']+)'/g)) {
          const s = br[1] ?? br[2];
          for (const tok of s.split(/\s+/)) add(tok, `${f}:tpl-branch`);
        }
      }
    }
    for (const m of t.matchAll(/classList\.(add|remove)\(([^)]+)\)/g)) {
      for (const lit of m[2].matchAll(/'([^']+)'|"([^"]+)"/g)) {
        const s = lit[1] ?? lit[2];
        for (const tok of s.split(/\s+/)) add(tok, `${f}:classList`);
      }
    }
    // toggle('kelas', kondisi): hanya argumen pertama yang class.
    for (const m of t.matchAll(/classList\.toggle\(([^)]+)\)/g)) {
      const lit = m[1].match(/'([^']+)'|"([^"]+)"/);
      if (lit) {
        const s = lit[1] ?? lit[2];
        for (const tok of s.split(/\s+/)) add(tok, `${f}:classList`);
      }
    }
    for (const m of t.matchAll(/className\s*=\s*'([^']+)'|className\s*=\s*"([^"]+)"/g)) {
      const s = m[1] ?? m[2];
      for (const tok of s.split(/\s+/)) add(tok, `${f}:className`);
    }
  }
  return candidates;
}

function findMissing(candidates, cssSet) {
  const missing = [];
  for (const cls of candidates.keys()) {
    if (DEAD_HOOK_CLASSES.has(cls)) continue;
    if (!cssSet.has(cls.replace(/^!/, ''))) {
      missing.push({ cls, loc: candidates.get(cls)[0] });
    }
  }
  return missing;
}

test('tailwind-gate: semua class literal di src/+web/ ada di tailwind.min.css', () => {
  if (!fs.existsSync(CSS_PATH)) return; // skip diam-diam bila vendor belum disalin
  const cssSet = cssClasses(fs.readFileSync(CSS_PATH, 'utf8'));
  assert.ok(cssSet.size > 800, `himpunan class CSS terlalu kecil (${cssSet.size}) — parser rusak?`);
  const candidates = collectCandidates();
  assert.ok(candidates.size > 700, `kandidat class terlalu sedikit (${candidates.size}) — ekstraktor rusak?`);
  const missing = findMissing(candidates, cssSet);
  assert.deepEqual(missing, [], `class literal hilang dari tailwind.min.css (jalankan npm run build:css): ${
    missing.map((m) => `${m.cls} ← ${m.loc}`).join('; ')}`);
});

test('tailwind-gate/kontrol-negatif: gate menandai 17 class audit bila dihapus dari CSS', () => {
  if (!fs.existsSync(CSS_PATH)) return;
  const cssSet = cssClasses(fs.readFileSync(CSS_PATH, 'utf8'));
  for (const c of AUDIT_REGENERATED_CLASSES) {
    assert.ok(cssSet.has(c), `class audit ${c} harus ada di CSS segar (bila tidak, regen belum jalan)`);
  }
  // Simulasi CSS stale: buang 17 class audit dari himpunan.
  const staleSet = new Set(cssSet);
  for (const c of AUDIT_REGENERATED_CLASSES) staleSet.delete(c);
  const candidates = collectCandidates();
  const missing = findMissing(candidates, staleSet).map((m) => m.cls).sort();
  assert.deepEqual(missing, [...AUDIT_REGENERATED_CLASSES].sort(),
    'gate harus menandai TEPAT 17 class audit (tidak kurang, tidak lebih) pada CSS stale');
});

test('tailwind-gate/matcher: unescape \\2c dan interpolasi ${} ditangani', () => {
  // \2c + spasi terminator (bentuk escape koma Tailwind).
  const set = cssClasses('.transition-\\[background-color\\2c opacity\\2c transform\\]{x:1}'
    + '.sm\\:grid-cols-\\[140px_minmax\\(0\\2c 1fr\\)\\]{x:1}');
  assert.ok(set.has('transition-[background-color,opacity,transform]'));
  assert.ok(set.has('sm:grid-cols-[140px_minmax(0,1fr)]'));
  // Aturan pertama di dalam @media tidak boleh hilang.
  const set2 = cssClasses('@media (min-width:400px){.min-\\[400px\\]\\:px-3{padding:0}}');
  assert.ok(set2.has('min-[400px]:px-3'));
  // Dead hook memang diizinkan secara eksplisit, bukan karena lolos matcher.
  assert.ok(DEAD_HOOK_CLASSES.has('mobile-nav-tab'));
  assert.ok(DEAD_HOOK_CLASSES.has('start-step-badge'));
});
