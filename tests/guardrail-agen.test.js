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

// Q7 (audit 094): untuk versi > 3.40.0 catatan audit wajib memuat angka
// suite penuh per zona (N/N, bukan sekadar menyebut zona) dan baris
// `Reviewer:` yang menyebut agen atau vendor reviewer.
const SUITE_UTC_RE = /UTC[^\n]*\d[\d.]*\/\d[\d.]*/;
const SUITE_WIB_RE = /Asia\/Jakarta[^\n]*\d[\d.]*\/\d[\d.]*/;
const REVIEWER_RE = /^Reviewer:[^\n]*\b(Claude|Anthropic|ChatGPT|OpenAI|Codex|Gemini|Cursor|Copilot|akatsuki|kage|sannin|anbu|jonin|chunin|genin)\b/im;
function kurangBuktiCatatan(body) {
  const kurang = [];
  if (!SUITE_UTC_RE.test(body)) kurang.push('angka suite UTC N/N');
  if (!SUITE_WIB_RE.test(body)) kurang.push('angka suite Asia/Jakarta N/N');
  if (!REVIEWER_RE.test(body)) kurang.push('baris Reviewer: yang menyebut agen/vendor');
  return kurang;
}

// Q10 (audit 094): entri docs/log-produksi.json yang lebih baru dari entri
// terakhir per audit 094 (atau waktunya tidak terbaca) wajib punya
// `permintaan`: teks tindakan + target yang diajukan agen SEBELUM izin.
const LOG_PERMINTAAN_SESUDAH = '2026-12-30T11:09:28Z';
const TINDAKAN_RE = /\b(pasang|deploy|jadwalkan|jalankan|aktifkan|nonaktifkan|jeda|ubah|hapus|isi|drop|apply_migration)\b/i;
function entriTanpaPermintaan(entri) {
  const batas = Date.parse(LOG_PERMINTAAN_SESUDAH);
  return entri.filter((e) => {
    const waktu = Date.parse(e && e.waktu);
    if (Number.isFinite(waktu) && waktu <= batas) return false;
    const p = typeof e.permintaan === 'string' ? e.permintaan.trim() : '';
    const target = String(e.target || '').split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);
    return !p || !TINDAKAN_RE.test(p) || !target.length || target.some((t) => !p.includes(t));
  }).map((e) => `${e && e.waktu} ${e && e.target}`);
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
  const body = read(path.join(dir, latest));
  assert.match(body, /\|[^\n]*Severity[^\n]*\|/i, `${latest}: review keamanan berupa tabel temuan dengan kolom Severity`);
  for (const tz of ['UTC', 'Asia/Jakarta']) {
    assert.ok(body.includes(tz), `${latest}: verifikasi menyebut hasil suite penuh ${tz}`);
  }
  if (semverGt(version, '3.40.0')) {
    assert.deepEqual(kurangBuktiCatatan(body), [],
      `${latest}: tulis angka suite "UTC … N/N", "Asia/Jakarta … N/N" dan baris "Reviewer: <agen/vendor>"`);
  }
});

test('guardrail Q7: pemeriksa catatan audit menolak catatan tanpa angka suite atau tanpa reviewer', () => {
  const lengkap = '| Suite UTC | 1.893/1.893 |\n| Suite Asia/Jakarta | 1.893/1.893 |\n\nReviewer: Claude akatsuki (lintas vendor)';
  assert.deepEqual(kurangBuktiCatatan(lengkap), []);
  assert.deepEqual(kurangBuktiCatatan('Suite UTC dan Asia/Jakarta lulus.\nReviewer: Claude'),
    ['angka suite UTC N/N', 'angka suite Asia/Jakarta N/N'], 'menyebut zona tanpa angka tidak cukup');
  assert.deepEqual(kurangBuktiCatatan('UTC 10/10\nAsia/Jakarta 10/10\nReviewer: sesi lain'),
    ['baris Reviewer: yang menyebut agen/vendor']);
  assert.deepEqual(kurangBuktiCatatan('UTC 10/10\nAsia/Jakarta 10/10\nDireview oleh Claude.'),
    ['baris Reviewer: yang menyebut agen/vendor'], 'wajib baris Reviewer:');
  assert.deepEqual(kurangBuktiCatatan('UTC 10/10, Asia/Jakarta lulus\nReviewer: ChatGPT'),
    ['angka suite Asia/Jakarta N/N']);
  // Catatan audit 094 (yang menambah aturan ini) ikut memenuhi aturan.
  const n094 = fs.readdirSync('anti-slop').find((f) => /^audit-094-/.test(f));
  assert.ok(n094, 'catatan audit 094 ada');
  assert.deepEqual(kurangBuktiCatatan(read(path.join('anti-slop', n094))), []);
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
    'tests/guardrail-agen.test.js',
    'tests/guardrail-dormancy.test.js',
    'tests/guardrail-kartu-rilis.test.js'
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

test('guardrail: jumlah tes dan assert di tes inti tidak turun dari baseline', () => {
  const base = JSON.parse(read('tests/guardrail-baseline.json')).berkas;
  const turun = [];
  for (const [f, min] of Object.entries(base)) {
    assert.ok(fs.existsSync(f), `${f} tercatat di baseline tetapi hilang`);
    const src = read(f);
    const now = f.endsWith('.sql')
      ? { tests: 0, asserts: (src.match(/\bassert\b/gi) || []).length }
      : { tests: (src.match(/\btest\s*\(/g) || []).length, asserts: (src.match(/\bassert(\.\w+)?\s*\(/g) || []).length };
    if (now.tests < min.tests || now.asserts < min.asserts) {
      turun.push(`${f}: test ${min.tests}→${now.tests}, assert ${min.asserts}→${now.asserts}`);
    }
  }
  assert.deepEqual(turun, [], 'tes inti melemah; kembalikan atau catat alasannya di catatan audit lalu perbarui tests/guardrail-baseline.json');
});

test('guardrail: migrasi produksi baru tercatat di docs/log-produksi.json dengan izin pemilik', () => {
  const log = JSON.parse(read('docs/log-produksi.json'));
  const manifest = JSON.parse(read('supabase/migrations-manifest.json'));
  const baru = manifest.migrations.filter((e) => e.status === 'applied' && String(e.ledgerVersion || '') > log.batasLedger);
  for (const e of baru) {
    const entri = log.entri.find((x) => x.jenis === 'migrasi' && String(x.target).includes(e.file));
    assert.ok(entri, `${e.file} terpasang (ledger ${e.ledgerVersion}) tanpa entri di docs/log-produksi.json`);
    assert.ok(typeof entri.izin?.kutipan === 'string' && entri.izin.kutipan.trim(), `${e.file}: kutipan izin pemilik wajib diisi`);
    assert.ok(entri.izin?.waktu, `${e.file}: waktu izin wajib diisi`);
    assert.ok(Array.isArray(entri.bukti) && entri.bukti.length > 0, `${e.file}: bukti (run CI, probe, buku besar) wajib diisi`);
  }
});

test('guardrail Q10: entri log produksi baru wajib punya permintaan (tindakan + target sebelum izin)', () => {
  const log = JSON.parse(read('docs/log-produksi.json'));
  assert.deepEqual(entriTanpaPermintaan(log.entri), [],
    'isi "permintaan" dengan teks tindakan + target yang diajukan ke pemilik sebelum izin diberikan');
  const contoh = { jenis: 'migrasi', target: '20261230140000_dormancy_rebase_schedule.sql',
    izin: { kutipan: 'izinkan', waktu: '2026-12-31T00:59:00Z' }, bukti: ['ledger'] };
  const nanti = '2026-12-31T01:00:00Z';
  assert.deepEqual(entriTanpaPermintaan([{ ...contoh, waktu: LOG_PERMINTAAN_SESUDAH }]), [], 'entri sampai batas tidak diwajibkan');
  assert.equal(entriTanpaPermintaan([{ ...contoh, waktu: nanti }]).length, 1, 'tanpa permintaan');
  assert.equal(entriTanpaPermintaan([{ ...contoh, waktu: nanti, permintaan: '   ' }]).length, 1, 'permintaan kosong');
  assert.equal(entriTanpaPermintaan([{ ...contoh, waktu: nanti, permintaan: 'Boleh pasang migrasinya?' }]).length, 1, 'target wajib disebut');
  assert.equal(entriTanpaPermintaan([{ ...contoh, waktu: nanti, permintaan: '20261230140000_dormancy_rebase_schedule.sql' }]).length, 1, 'tindakan wajib disebut');
  assert.equal(entriTanpaPermintaan([{ ...contoh, waktu: 'kemarin',
    permintaan: 'Pasang 20261230140000_dormancy_rebase_schedule.sql' }]).length, 0, 'waktu tak terbaca tetap diperiksa');
  assert.equal(entriTanpaPermintaan([{ ...contoh, waktu: 'kemarin' }]).length, 1, 'waktu tak terbaca tidak meloloskan');
  assert.deepEqual(entriTanpaPermintaan([{ ...contoh, waktu: nanti,
    permintaan: 'Pasang migrasi 20261230140000_dormancy_rebase_schedule.sql ke produksi lewat apply_migration' }]), []);
  assert.deepEqual(entriTanpaPermintaan([{ ...contoh, jenis: 'edge', waktu: nanti, target: 'account-cleanup v15',
    permintaan: 'Deploy account-cleanup dari commit X, verify_jwt=false' }]), []);
});
