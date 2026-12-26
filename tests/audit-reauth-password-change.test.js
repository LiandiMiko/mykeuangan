// Audit 23 Des 2026 (temuan high X-9cd792d412 + saudaranya di
// delete-account dan enrollment passkey admin): password yang baru
// diganti tidak boleh menjadi bukti re-auth, karena pemegang sesi
// curian bisa memilihnya sendiri lewat PUT /auth/v1/user.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');

const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

function loadGuard(relPath, name) {
  const src = read(relPath);
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start > 0, `${name} harus ada di ${relPath}`);
  const end = src.indexOf('\n}\n', start);
  const fnSrc = src.slice(start, end + 2);
  const js = stripTypeScriptTypes(
    `const PASSWORD_CHANGE_COOLDOWN_MS = 24 * 60 * 60 * 1000;\n${fnSrc}\nglobalThis.__fn = ${name};`,
    { mode: 'strip' });
  const sandbox = {};
  vm.runInNewContext(js, sandbox);
  return sandbox.__fn;
}

const GUARDS = [
  ['supabase/functions/admin-reauth/index.ts', 'isPasswordProofBlocked'],
  ['supabase/functions/webauthn/index.ts', 'isPasswordProofBlocked'],
  ['supabase/functions/delete-account/index.ts', 'isPasswordRecentlyChanged'],
];

test('guard: null = boleh, <24 jam = tolak, >=24 jam = boleh, tak terbaca = tolak', () => {
  const now = Date.parse('2026-12-23T12:00:00Z');
  for (const [file, name] of GUARDS) {
    const fn = loadGuard(file, name);
    assert.equal(fn(null, now), false, `${file}: belum pernah diganti`);
    assert.equal(fn(undefined, now), false, `${file}: kolom kosong`);
    assert.equal(fn('2026-12-23T11:00:00Z', now), true, `${file}: diganti 1 jam lalu`);
    assert.equal(fn('2026-12-22T12:00:01Z', now), true, `${file}: tepat di bawah 24 jam`);
    assert.equal(fn('2026-12-22T11:59:59Z', now), false, `${file}: lewat 24 jam`);
    assert.equal(fn('bukan-tanggal', now), true, `${file}: fail-closed`);
    assert.equal(fn(12345, now), true, `${file}: tipe aneh fail-closed`);
  }
});

test('ketiga fungsi membaca password_changed_at dan menolak sebelum signInWithPassword', () => {
  for (const [file, name] of GUARDS) {
    const src = read(file);
    assert.match(src, /password_changed_at/, `${file} harus membaca kolom`);
    const guardAt = src.indexOf(`${name}(`, src.indexOf(`function ${name}(`) + 10);
    const signInAt = src.indexOf('signInWithPassword({');
    assert.ok(guardAt > 0 && signInAt > 0 && guardAt < signInAt,
      `${file}: cek password baru diganti harus sebelum signInWithPassword`);
    assert.match(src, /code: 'password_recently_changed'/);
  }
});

test('migrasi: kolom + trigger auth.users AFTER UPDATE OF encrypted_password, idempoten', () => {
  const sql = read('supabase/migrations/20261223120000_password_changed_at.sql');
  assert.match(sql, /add column if not exists password_changed_at timestamptz/);
  assert.match(sql, /security definer/);
  assert.match(sql, /set search_path = ''/);
  assert.match(sql, /drop trigger if exists on_auth_user_password_changed on auth\.users/);
  assert.match(sql, /after update of encrypted_password on auth\.users/);
  assert.match(sql, /new\.encrypted_password is distinct from old\.encrypted_password/);
  assert.match(sql, /revoke all on function public\.handle_auth_password_changed\(\) from public, anon, authenticated/);
  const manifest = JSON.parse(read('supabase/migrations-manifest.json'));
  assert.ok(manifest.migrations.some((m) => m.file === '20261223120000_password_changed_at.sql'));
});

test('XSS nama dompet: judul SweetAlert hapus/rekonsiliasi/ubah dompet di-escape', () => {
  const src = read('web/ui-wallets.js');
  for (const key of ['wallet.delete_title', 'wallet.reconcile_title', 'wallet.edit_title']) {
    const line = src.split('\n').find((l) => l.includes(`t('${key}')`));
    assert.ok(line, `${key} harus ada`);
    assert.match(line, /\.replace\('\{name\}', \(\) => escapeHtmlJS\((w\.)?name\)\)/,
      `${key}: nama dompet wajib lewat escapeHtmlJS (fungsi pengganti, supaya $& tidak diproses)`);
  }
});

test('CI: setiap uses: di-pin ke SHA commit, tailwind dari lockfile (bukan npx --yes)', () => {
  const dir = '.github/workflows';
  for (const f of fs.readdirSync(dir)) {
    const yml = read(`${dir}/${f}`);
    for (const m of yml.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)) {
      assert.match(m[1], /@[0-9a-f]{40}$/, `${f}: ${m[1]} harus di-pin ke SHA commit`);
    }
    assert.doesNotMatch(yml, /npx --yes tailwindcss/, `${f}: tailwind wajib dari lockfile`);
  }
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.devDependencies.tailwindcss, '3.4.17');
  assert.doesNotMatch(pkg.scripts['build:css'], /npx/);
});

function loadBiolockCore() {
  const src = read('web/ui-feat-native-ux.js');
  const start = src.indexOf("const BIOLOCK_KEY = 'mk_biolock_v1';");
  const end = src.indexOf('async function biolockPrfKek(');
  assert.ok(start > 0 && end > start, 'blok biolock harus ada');
  const store = new Map();
  const sandbox = {
    crypto: require('node:crypto').webcrypto,
    TextEncoder, TextDecoder, Uint8Array, Number, Math, JSON, Object, String, Boolean,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    bytesToBase64Url: (b) => Buffer.from(b).toString('base64url'),
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  };
  vm.runInNewContext(`${src.slice(start, end)}
    globalThis.__api = { readBiolock, writeBiolock, wrapSecretWithPassword, unwrapSecretWithPassword, rotateBiolockPasswordWrap };`,
  sandbox);
  return sandbox.__api;
}

test('kunci aplikasi: ganti password -> wrap ulang (lama mati, baru hidup); recovery -> wrap password dibuang', async () => {
  const api = loadBiolockCore();
  const secret = 'rahasia-kunci-uji';
  const bio = { bioWrap: { format: 'dummy' } };
  api.writeBiolock(Object.assign({ format: 'mk-biolock-v1', passwordWrap: await api.wrapSecretWithPassword(secret, 'lama-123') }, bio));
  assert.equal(await api.rotateBiolockPasswordWrap('lama-123', 'baru-456'), 'rewrapped');
  let blob = api.readBiolock();
  assert.equal(await api.unwrapSecretWithPassword(blob, 'lama-123'), null, 'password lama tidak boleh membuka lagi');
  assert.equal(await api.unwrapSecretWithPassword(blob, 'baru-456'), secret);
  assert.deepEqual(blob.bioWrap, bio.bioWrap, 'wrap biometrik tidak disentuh');

  assert.equal(await api.rotateBiolockPasswordWrap(null, 'ketiga-789'), 'dropped');
  blob = api.readBiolock();
  assert.equal(blob.passwordWrap, undefined);
  assert.deepEqual(blob.bioWrap, bio.bioWrap);
  assert.equal(await api.rotateBiolockPasswordWrap(null, 'x'), 'none');

  // Wrap basi (dibuat dengan password yang bukan password lama) juga dibuang.
  api.writeBiolock(Object.assign({ format: 'mk-biolock-v1', passwordWrap: await api.wrapSecretWithPassword(secret, 'basi') }, bio));
  assert.equal(await api.rotateBiolockPasswordWrap('lama-123', 'baru-456'), 'dropped');
});

test('kedua jalur ganti password memanggil rotateBiolockPasswordWrap sesudah updateUser', () => {
  for (const [file, call] of [['web/supabase-admin.js', 'rotateBiolockPasswordWrap(oldPassword, newPassword)'],
    ['web/supabase-auth-ui.js', 'rotateBiolockPasswordWrap(null, pass)']]) {
    const src = read(file);
    const upd = src.indexOf('sb.auth.updateUser({ password:');
    const rot = src.indexOf(call);
    assert.ok(upd > 0 && rot > upd, `${file}: rotasi wrap harus sesudah updateUser berhasil`);
  }
});
