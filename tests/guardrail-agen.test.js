// Guardrail proses lintas agen (Claude, ChatGPT/Codex, Cursor, Gemini).
// Mengunci aturan AGENTS.md yang bisa dicek mesin: pedoman + serah
// terima ada dan terbaru, setiap versi punya catatan audit berstruktur,
// gerbang tes tidak dihapus/di-skip, dan migrasi pending selalu lebih
// baru dari yang sudah terpasang. Aturan struktur catatan audit berlaku
// untuk versi sesudah v3.39.0 (catatan lama tidak ditulis ulang).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const pkg = JSON.parse(read('package.json'));
const version = pkg.version;

function semverGt(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i];
  }
  return false;
}

test('guardrail: AGENTS.md memuat aturan keras dan menunjuk serah terima + budaya audit', () => {
  const agents = read('AGENTS.md');
  for (const needle of [
    'Tidak ada transaksi yang tercatat otomatis',
    'Produksi hanya berubah atas izin pemilik',
    'docs/SERAH-TERIMA.md',
    'docs/BUDAYA-AUDIT.md',
    'review keamanan independen',
    'TZ=Asia/Jakarta'
  ]) {
    assert.ok(agents.includes(needle), `AGENTS.md harus memuat "${needle}"`);
  }
  for (const f of ['GEMINI.md']) {
    assert.match(read(f), /^@AGENTS\.md\s*$/m, `${f} mengimpor AGENTS.md`);
  }
  const budaya = read('docs/BUDAYA-AUDIT.md');
  for (const h of ['## Bukti', '## Tes', '## Review keamanan', '## Rilis', '## Produksi']) {
    assert.ok(budaya.includes('\n' + h + '\n'), `docs/BUDAYA-AUDIT.md punya bagian "${h}"`);
  }
});

test('guardrail: serah terima menyebut versi package.json saat ini', () => {
  const handoff = read('docs/SERAH-TERIMA.md');
  assert.ok(handoff.includes(`v${version}`),
    `docs/SERAH-TERIMA.md belum diperbarui untuk v${version}: tulis kondisi main, produksi dan pekerjaan berjalan`);
  assert.match(handoff, /\*\*Terakhir diperbarui:\*\* .+/);
});

test('guardrail: versi saat ini punya catatan audit, dan catatan baru berstruktur lengkap', () => {
  const dir = 'anti-slop';
  const notes = fs.readdirSync(dir).filter((f) => /^audit-\d{3}-.+\.md$/.test(f));
  const mention = new RegExp(`v${version.replace(/\./g, '\\.')}(?![\\d.])`);
  const matching = notes.filter((f) => mention.test(read(path.join(dir, f))));
  assert.ok(matching.length > 0, `tidak ada anti-slop/audit-NNN-*.md yang menyebut v${version}`);
  if (!semverGt(version, '3.39.0')) return;
  const latest = matching.sort().pop();
  const headings = read(path.join(dir, latest)).split('\n').filter((l) => /^##\s/.test(l)).join('\n');
  const sections = [
    ['implementasi', /^##\s.*(implementasi|perubahan)/im],
    ['review keamanan', /^##\s.*(review|keamanan)/im],
    ['verifikasi', /^##\s.*(verifikasi|bukti)/im],
    ['pemulihan', /^##\s.*(pemulihan|rollback|revert)/im]
  ];
  for (const [name, re] of sections) {
    assert.match(headings, re, `${latest} wajib punya bagian ${name} (lihat docs/BUDAYA-AUDIT.md#catatan-audit)`);
  }
});

test('guardrail: nomor catatan audit modern unik', () => {
  const nums = fs.readdirSync('anti-slop')
    .map((f) => /^audit-(\d{3})-/.exec(f)).filter(Boolean)
    .map((m) => Number(m[1])).filter((n) => n >= 82);
  const dup = nums.filter((n, i) => nums.indexOf(n) !== i);
  assert.deepEqual(dup, [], `nomor catatan audit ganda: ${dup.join(', ')}`);
});

test('guardrail: gerbang tes inti tetap ada', () => {
  for (const f of [
    'tests/release-reconciliation.test.js',
    'tests/ub-style-precache.test.js',
    'tests/wave6a-contrast-a11y.test.js',
    'tests/wave2-xss-csp.test.js',
    'tests/wave7b-csp-tightening.test.js',
    'tests/migration-drift-gate.test.js',
    'tests/whatsnew-klik-target.test.js',
    'tests/guardrail-agen.test.js'
  ]) {
    assert.ok(fs.existsSync(f), `${f} adalah gerbang inti dan tidak boleh dihapus`);
  }
});

test('guardrail: tidak ada tes node yang di-skip atau dibatasi .only', () => {
  const offenders = [];
  for (const f of fs.readdirSync('tests').filter((n) => n.endsWith('.test.js'))) {
    if (f === 'guardrail-agen.test.js') continue;
    const src = read(path.join('tests', f));
    if (/\b(test|t|it|describe|suite)\.(skip|only|todo)\s*\(|[{,]\s*(skip|only|todo)\s*:\s*(true|['"`])/.test(src)) {
      offenders.push(f);
    }
  }
  assert.deepEqual(offenders, [], `perbaiki kodenya, jangan skip tes: ${offenders.join(', ')}`);
});

test('guardrail: migrasi pending lebih baru dari migrasi terpasang, berkas = manifest', () => {
  const manifest = JSON.parse(read('supabase/migrations-manifest.json'));
  const entries = manifest.migrations;
  const files = fs.readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort();
  assert.deepEqual(entries.map((e) => e.file).slice().sort(), files, 'setiap berkas migrasi tercatat tepat sekali di manifest');
  const applied = entries.filter((e) => e.status === 'applied').map((e) => e.version).sort();
  const lastApplied = applied[applied.length - 1] || '0';
  for (const e of entries.filter((x) => x.status !== 'applied')) {
    assert.ok(e.version > lastApplied,
      `${e.file} belum terpasang tetapi stempelnya tidak lebih baru dari ${lastApplied}: beri stempel baru supaya urutan berkas = urutan pemasangan`);
  }
});
