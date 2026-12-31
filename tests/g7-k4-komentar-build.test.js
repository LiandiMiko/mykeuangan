// K4 (audit v3.30–3.42): index.html hasil build tanpa komentar HTML di
// luar <script>/<style>/<textarea>/<pre> dan tanpa komentar CSS di
// <style>. Isi <script> tidak disentuh; komentar kondisional/legal
// dipertahankan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stripHtmlComments, stripCssComments } from '../scripts/strip-html-comments.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_TOP_DIRS = new Set(['.git', 'node_modules', 'dist', 'android', 'supabase']);

test('K4: komentar HTML dibuang, isi script/textarea/pre utuh', () => {
  const src = [
    '<!doctype html>',
    '<html><head>',
    '  <!-- catatan pengembang -->',
    '  <meta name="a" content="b"><!-- sebaris -->',
    '  <!--[if IE]><p>lama</p><![endif]-->',
    '  <!--! lisensi pihak ketiga -->',
    '  <script src="./app/x.js"></script>',
    '  <script type="application/json">{"a":"<!-- tetap -->"}</script>',
    '</head><body>',
    '<!--',
    '  komentar banyak baris berisi <style> dan <script>',
    '-->',
    '<textarea><!-- isi textarea --></textarea>',
    '<PRE><!-- isi pre --></PRE>',
    '<p>a<!-- x -->b</p>',
    '</body></html>'
  ].join('\n');
  const out = stripHtmlComments(src);
  assert.doesNotMatch(out, /catatan pengembang|sebaris|komentar banyak baris|<!-- x -->/);
  assert.match(out, /<!--\[if IE\]><p>lama<\/p><!\[endif\]-->/, 'komentar kondisional tetap');
  assert.match(out, /<!--! lisensi pihak ketiga -->/, 'komentar legal tetap');
  assert.match(out, /\{"a":"<!-- tetap -->"\}/, 'isi script tidak disentuh');
  assert.match(out, /<textarea><!-- isi textarea --><\/textarea>/);
  assert.match(out, /<PRE><!-- isi pre --><\/PRE>/);
  assert.match(out, /<p>ab<\/p>/);
  assert.match(out, /<meta name="a" content="b">\n/, 'komentar sebaris dibuang, baris tetap');
  assert.doesNotMatch(out, /\n\s*\n/, 'baris yang hanya berisi komentar ikut hilang');
});

test('K4: komentar CSS di <style> dibuang tanpa merusak string dan token', () => {
  const css = [
    '/* judul blok */',
    '.a { color: red; } /* sebaris */',
    '.b::before { content: "/* bukan komentar */"; }',
    ".c { background: url('data:x/*y*/z'); }",
    '.d { border: 1px/**/solid red; }',
    '/*! @license tetap */',
    '.e { margin: 0 }'
  ].join('\n');
  const out = stripCssComments(css);
  assert.doesNotMatch(out, /judul blok|sebaris/);
  assert.match(out, /content: "\/\* bukan komentar \*\/"/);
  assert.match(out, /url\('data:x\/\*y\*\/z'\)/);
  assert.match(out, /border: 1px solid red/, 'komentar pemisah token diganti spasi');
  assert.match(out, /\/\*! @license tetap \*\//);
  assert.ok(out.startsWith('.a {'), 'baris komentar penuh hilang');
  const html = '<style>\n  /* x */\n  .a{}\n</style><script>/* biar */</script>';
  assert.equal(stripHtmlComments(html), '<style>\n  .a{}\n</style><script>/* biar */</script>');
});

test('K4: build.mjs membuang komentar sebelum index.html ditulis dan di-hash', () => {
  const build = fs.readFileSync(path.join(REPO_ROOT, 'build.mjs'), 'utf8');
  assert.match(build, /import \{ stripHtmlComments \} from '\.\/scripts\/strip-html-comments\.mjs';/);
  assert.match(build, /const html = stripHtmlComments\(buildHtmlBundle\(config, pkg\.version\)\);/);
  const csp = fs.readFileSync(path.join(REPO_ROOT, 'src', 'Index.html'), 'utf8').match(/Content-Security-Policy" content="([^"]+)"/);
  assert.ok(csp, 'meta CSP ada');
  assert.doesNotMatch(csp[1], /'sha(256|384|512)-/, 'CSP tanpa hash inline: stripping tidak perlu menghitung ulang hash');
});

function outsideExcluded(html) {
  return html.replace(/<(script|style|textarea|pre)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
}

test('K4: dist/index.html hasil build tanpa komentar di luar elemen yang dikecualikan', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g7-k4-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(REPO_ROOT, dir, {
    recursive: true,
    filter: (src) => {
      const rel = path.relative(REPO_ROOT, src);
      return !rel || !SKIP_TOP_DIRS.has(rel.split(path.sep)[0]);
    }
  });
  const result = spawnSync(process.execPath, ['build.mjs'], { cwd: dir, encoding: 'utf8', timeout: 600000 });
  assert.equal(result.status, 0, `build gagal:\n${result.stdout}\n${result.stderr}`);
  const html = fs.readFileSync(path.join(dir, 'dist', 'index.html'), 'utf8');
  const stray = outsideExcluded(html).match(/<!--(?!\[if|!|<!\[endif)[\s\S]{0,60}/);
  assert.equal(stray, null, `komentar HTML tersisa: ${stray && stray[0]}`);
  for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    assert.doesNotMatch(m[1].replace(/"[^"\n]*"|'[^'\n]*'/g, ''), /\/\*(?!!)/, 'komentar CSS tersisa di <style>');
  }
  assert.match(html, /<meta\s+name="app-version"/);
  assert.match(html, /Content-Security-Policy/);
});
