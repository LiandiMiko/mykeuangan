// Probe drift Edge Functions di dalam repo (v3.28).
//
// Tanpa akses produksi: memeriksa bahwa daftar fungsi yang diharapkan
// konsisten di tiga tempat dan kodenya bisa di-bundle per fungsi.
// GAGAL bila:
//   1. direktori fungsi di supabase/functions/ tanpa index.ts;
//   2. himpunan fungsi berbeda antara direktori, supabase/config.toml
//      ([functions.<nama>] + verify_jwt boolean), dan tabel
//      docs/EDGE-FUNCTIONS.md (nilai verify_jwt juga harus sama);
//   3. impor relatif keluar dari fungsinya sendiri selain ../_shared/,
//      menunjuk file yang tidak ada, atau mengimpor nama yang tidak
//      diekspor file _shared;
//   4. impor remote tidak dipin versi persis (npm:pkg@x.y.z / jsr:)
//      atau memakai URL https:// mentah;
//   5. fungsi verify_jwt=false tanpa pemeriksaan secret timing-safe
//      (safeEqual) di kodenya;
//   6. supabase/functions/deno.json atau deno.lock hilang.
//
// Fungsi murni diekspor untuk tests/v328-edge-functions-probe.test.js.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function parseConfigToml(text) {
  const out = new Map();
  let current = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const sec = /^\[functions\.([a-z0-9_-]+)\]$/.exec(line);
    if (sec) { current = sec[1]; out.set(current, { verifyJwt: null }); continue; }
    if (/^\[/.test(line)) { current = null; continue; }
    const kv = /^verify_jwt\s*=\s*(true|false)$/.exec(line);
    if (current && kv) out.get(current).verifyJwt = kv[1] === 'true';
  }
  return out;
}

export function parseDocsTable(text) {
  const out = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^\|\s*`([a-z0-9_-]+)`\s*\|\s*`(true|false)`\s*\|/.exec(line);
    if (m) out.set(m[1], m[2] === 'true');
  }
  return out;
}

export function extractImports(source) {
  const specs = [];
  const re = /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:([^;'"]*?)\s+from\s+)?['"]([^'"]+)['"]/g;
  let m;
  while ((m = re.exec(source)) !== null) {
    const clause = m[1] || '';
    const named = /\{([\s\S]*?)\}/.exec(clause);
    const names = named
      ? named[1].split(',').map((s) => s.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim()).filter(Boolean)
      : [];
    specs.push({ spec: m[2], names });
  }
  return specs;
}

export function exportedNames(source) {
  const names = new Set();
  for (const m of String(source).matchAll(/export\s+(?:async\s+)?(?:function|const|let|var|class|type|interface)\s+([A-Za-z_$][\w$]*)/g)) {
    names.add(m[1]);
  }
  return names;
}

export function checkEdgeFunctions({ functionDirs, files, config, docs, hasDenoJson, hasDenoLock }) {
  const problems = [];
  if (!hasDenoJson) problems.push('supabase/functions/deno.json tidak ada');
  if (!hasDenoLock) problems.push('supabase/functions/deno.lock tidak ada');

  for (const fn of functionDirs) {
    if (!files.has(`${fn}/index.ts`)) problems.push(`fungsi ${fn} tanpa entrypoint ${fn}/index.ts`);
    if (!config.has(fn)) problems.push(`fungsi ${fn} tidak dideklarasikan di supabase/config.toml`);
    if (!docs.has(fn)) problems.push(`fungsi ${fn} tidak ada di tabel docs/EDGE-FUNCTIONS.md`);
  }
  for (const [fn, c] of config) {
    if (!functionDirs.includes(fn)) problems.push(`config.toml mendeklarasikan fungsi yang tidak ada di repo: ${fn}`);
    if (typeof c.verifyJwt !== 'boolean') problems.push(`config.toml: verify_jwt ${fn} bukan boolean eksplisit`);
    if (docs.has(fn) && docs.get(fn) !== c.verifyJwt) {
      problems.push(`verify_jwt ${fn} beda: config.toml=${c.verifyJwt} docs=${docs.get(fn)}`);
    }
  }
  for (const fn of docs.keys()) {
    if (!functionDirs.includes(fn)) problems.push(`docs/EDGE-FUNCTIONS.md mencantumkan fungsi yang tidak ada: ${fn}`);
  }

  for (const [rel, source] of files) {
    const [owner] = rel.split('/');
    for (const { spec, names } of extractImports(source)) {
      if (spec.startsWith('npm:')) {
        if (!/^npm:(@[a-z0-9._-]+\/)?[a-z0-9._-]+@\d+\.\d+\.\d+(\/[\w./-]+)?$/.test(spec)) {
          problems.push(`${rel}: impor npm tidak dipin versi persis: ${spec}`);
        }
        continue;
      }
      if (spec.startsWith('jsr:')) {
        if (!/^jsr:@[a-z0-9_-]+\/[a-z0-9_-]+@\d+\.\d+\.\d+(\/[\w./-]+)?$/.test(spec)) {
          problems.push(`${rel}: impor jsr tidak dipin versi persis: ${spec}`);
        }
        continue;
      }
      if (/^https?:/.test(spec)) { problems.push(`${rel}: impor URL mentah dilarang: ${spec}`); continue; }
      if (!spec.startsWith('.')) { problems.push(`${rel}: impor tidak dikenal: ${spec}`); continue; }
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
      const [targetOwner] = target.split('/');
      if (targetOwner !== owner && targetOwner !== '_shared') {
        problems.push(`${rel}: impor lintas fungsi (${spec}); taruh kode bersama di _shared/`);
        continue;
      }
      if (!files.has(target)) { problems.push(`${rel}: impor menunjuk file yang tidak ada: ${spec}`); continue; }
      if (targetOwner === '_shared' && names.length) {
        const exported = exportedNames(files.get(target));
        for (const n of names) {
          if (!exported.has(n)) problems.push(`${rel}: ${n} tidak diekspor oleh ${target}`);
        }
      }
    }
  }

  for (const [fn, c] of config) {
    if (c.verifyJwt !== false || !functionDirs.includes(fn)) continue;
    const own = [...files].filter(([rel]) => rel.startsWith(`${fn}/`)).map(([, s]) => s).join('\n');
    if (!/safeEqual\(/.test(own)) {
      problems.push(`fungsi ${fn} verify_jwt=false tanpa pemeriksaan secret timing-safe (safeEqual)`);
    }
  }
  return problems;
}

function readTs(dir, base = '') {
  const out = new Map();
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${ent.name}` : ent.name;
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) for (const [k, v] of readTs(abs, rel)) out.set(k, v);
    else if (ent.name.endsWith('.ts')) out.set(rel, fs.readFileSync(abs, 'utf8'));
  }
  return out;
}

export function collectFromRepo(root) {
  const fnRoot = path.join(root, 'supabase', 'functions');
  const functionDirs = fs.readdirSync(fnRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== '_shared' && !d.name.startsWith('.'))
    .map((d) => d.name)
    .sort();
  return {
    functionDirs,
    files: readTs(fnRoot),
    config: parseConfigToml(fs.readFileSync(path.join(root, 'supabase', 'config.toml'), 'utf8')),
    docs: parseDocsTable(fs.readFileSync(path.join(root, 'docs', 'EDGE-FUNCTIONS.md'), 'utf8')),
    hasDenoJson: fs.existsSync(path.join(fnRoot, 'deno.json')),
    hasDenoLock: fs.existsSync(path.join(fnRoot, 'deno.lock')),
  };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const data = collectFromRepo(root);
  const problems = checkEdgeFunctions(data);
  if (problems.length) {
    console.error('PROBE DRIFT EDGE FUNCTIONS GAGAL:');
    for (const p of problems) console.error(' - ' + p);
    process.exit(1);
  }
  console.log(
    `Probe drift Edge Functions lolos: ${data.functionDirs.length} fungsi ` +
    `(${data.functionDirs.join(', ')}) konsisten di direktori, config.toml, dan docs/EDGE-FUNCTIONS.md.`
  );
}
