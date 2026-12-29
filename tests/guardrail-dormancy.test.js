// Pengaman penghapusan akun tidak aktif (audit ulang 29 Des 2026).
// Penghapusan nyata hanya boleh terjadi bila pemilik menyetel
// DORMANCY_ENABLED=true, aksi = delete, dan klaim SQL berhasil. Tes ini
// mengunci ketiga syarat itu supaya tidak bisa dilonggarkan diam-diam.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const read = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const edge = read('supabase/functions/account-cleanup/index.ts');

test('dormancy: default simulasi, aktif hanya bila DORMANCY_ENABLED persis "true"', () => {
  assert.match(edge,
    /const preview = req\.headers\.get\('x-dry-run'\) === 'true' \|\|\s*Deno\.env\.get\('DORMANCY_ENABLED'\) !== 'true';/,
    'ekspresi preview harus default true; jangan dibalik atau diberi nilai bawaan lain');
  assert.doesNotMatch(edge, /DORMANCY_ENABLED'\)\s*(===|!==)\s*'(1|yes|on)'/);
});

test('dormancy: deleteUser hanya sesudah cabang preview dan klaim "claimed"', () => {
  const deletes = edge.match(/auth\.admin\.deleteUser\(/g) || [];
  assert.equal(deletes.length, 1, 'tepat satu pemanggilan deleteUser');
  const at = edge.indexOf('auth.admin.deleteUser(');
  const previewBranch = edge.indexOf("if (preview || action !== 'delete') {");
  const claimGuard = edge.indexOf("if (claim !== 'claimed')");
  assert.ok(previewBranch > 0 && previewBranch < at, 'cabang preview/non-delete keluar lebih dulu');
  assert.ok(claimGuard > 0 && claimGuard < at, "klaim 'claimed' dicek sebelum deleteUser");
});

test('dormancy: advance_dormancy default preview di SQL', () => {
  const files = fs.readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort();
  const defs = files.map((f) => read('supabase/migrations/' + f))
    .filter((s) => /function public\.advance_dormancy\(/.test(s));
  assert.ok(defs.length > 0, 'advance_dormancy didefinisikan');
  const latest = defs[defs.length - 1];
  assert.match(latest, /advance_dormancy\(p_user uuid,\s*p_action text,\s*p_day int,\s*p_preview boolean default true\)/);
  const body = latest.slice(latest.indexOf('function public.advance_dormancy('));
  const returns = body.match(/if p_preview is not false then return/g) || [];
  assert.ok(returns.length >= 4, 'setiap cabang aksi kembali lebih dulu saat preview');
});
