// Gelombang 1 (v3.27): .gitattributes LF + GitHub Actions ke major
// berbasis node24 (node20 di runner GitHub sudah usang).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('.gitattributes: teks LF, biner tidak dikonversi', () => {
  const attrs = read('.gitattributes');
  assert.match(attrs, /^\* text=auto eol=lf$/m);
  for (const ext of ['png', 'jpg', 'webp', 'woff2', 'ico', 'mp3', 'ogg', 'jks', 'apk', 'aab']) {
    assert.match(attrs, new RegExp(`^\\*\\.${ext} binary$`, 'm'), ext);
  }
});

// Major minimum yang action.yml-nya memakai runtime node24
// (dicek di tag rilisnya lewat API GitHub saat upgrade).
const MIN_NODE24_MAJOR = {
  'actions/checkout': 5,
  'actions/setup-node': 5,
  'actions/setup-java': 5,
  'actions/cache/restore': 5,
  'actions/cache/save': 5,
  'actions/cache': 5,
  'actions/upload-artifact': 6,
  'actions/download-artifact': 7,
  'actions/configure-pages': 6,
  'actions/upload-pages-artifact': 5,
  'actions/deploy-pages': 5,
  'gradle/actions/setup-gradle': 5,
  // v3.28 edge-functions.yml: setup-deno v2 memakai runs.using node24.
  'denoland/setup-deno': 2
};

test('Workflow: semua action di major node24, tetap di-pin SHA + komentar versi', () => {
  const dir = path.join(root, '.github', 'workflows');
  let checked = 0;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.yml'))) {
    const yml = read(`.github/workflows/${f}`);
    for (const m of yml.matchAll(/^\s*(?:-\s*)?uses:\s*([^@\s]+)@([0-9a-f]{40}) # v(\d+)\.\d+\.\d+\s*$/gm)) {
      const [, name, , major] = m;
      const min = MIN_NODE24_MAJOR[name];
      assert.ok(min, `${f}: action ${name} belum terdaftar di peta node24`);
      assert.ok(Number(major) >= min, `${f}: ${name} v${major} < v${min} (masih node20)`);
      checked++;
    }
    const usesCount = [...yml.matchAll(/^\s*(?:-\s*)?uses:/gm)].length;
    const pinned = [...yml.matchAll(/^\s*(?:-\s*)?uses:\s*\S+@[0-9a-f]{40} # v\d+\.\d+\.\d+\s*$/gm)].length;
    assert.equal(pinned, usesCount, `${f}: setiap uses wajib SHA + "# vX.Y.Z"`);
  }
  assert.ok(checked >= 27, `jumlah uses terperiksa terlalu sedikit: ${checked}`);
});

test('deploy.yml: setup-node memakai cache npm (lockfile ada)', () => {
  const yml = read('.github/workflows/deploy.yml');
  assert.match(yml, /uses: actions\/setup-node@[0-9a-f]{40} # v5\.\d+\.\d+\r?\n\s+with:\r?\n\s+node-version: 24\r?\n\s+cache: npm/);
  assert.ok(fs.existsSync(path.join(root, 'package-lock.json')));
});
