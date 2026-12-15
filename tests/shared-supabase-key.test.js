/* tests/shared-supabase-key.test.js — B3 pasca-rotasi (15 Des 2026)
   Helper supabaseKeyFromEnv pindah dari 8 salinan identik di tiap
   Edge Function ke supabase/functions/_shared/. Tes ini mengunci
   perilaku fail-closed-nya persis seperti salinan lama: kunci
   "default" saja, prefix tertukar ditolak tanpa fallback legacy,
   JSON rusak tanpa default ditolak, JWT legacy salah role ditolak.
   Semua nilai dummy pendek, bukan kunci asli. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

let stripTypeScriptTypes = null;
try { ({ stripTypeScriptTypes } = require('node:module')); } catch (_) { /* di bawah */ }
if (typeof stripTypeScriptTypes !== 'function') {
  throw new Error('Tes ini butuh Node >= 22.13 (stripTypeScriptTypes).');
}
const read = (p) => fs.readFileSync(p, 'utf8');
const SHARED = 'supabase/functions/_shared/supabase-key-from-env.ts';

function loadShared(envMap) {
  let js = stripTypeScriptTypes(read(SHARED), { mode: 'strip' });
  const exported = [...js.matchAll(/export\s+(?:const|let|var|async function|function)\s+([A-Za-z_$][\w$]*)/g)]
    .map((m) => m[1]);
  js = js.replace(/export\s+(const|let|var|async function|function)\s/g, '$1 ');
  const sandbox = {
    console, JSON, Object, RegExp,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    Deno: { env: { get: (k) => envMap[k] } },
    __out: {},
  };
  js += `\n__out = { ${exported.join(', ')} };`;
  vm.runInNewContext(js, sandbox, { filename: SHARED });
  return sandbox.__out;
}

const dummyJwt = (role) => {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ role })}.tandatangan-dummy`;
};

test('B3: JSON "default" diutamakan atas legacy, untuk publishable dan secret', () => {
  const h = loadShared({
    SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'sb_publishable_contoh', muse: 'sb_publishable_lain' }),
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_contoh' }),
    SUPABASE_ANON_KEY: 'anon-legacy',
    SUPABASE_SERVICE_ROLE_KEY: 'service-legacy',
  });
  assert.equal(h.supabasePublishableKey(), 'sb_publishable_contoh');
  assert.equal(h.supabaseSecretKey(), 'sb_secret_contoh');
});

test('B3: JSON tanpa "default" gagal tertutup, tidak memilih nama lain, tidak fallback legacy', () => {
  const h = loadShared({
    SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ muse: 'sb_publishable_contoh' }),
    SUPABASE_SECRET_KEYS: JSON.stringify({ lain: 'sb_secret_contoh' }),
    SUPABASE_ANON_KEY: 'anon-legacy',
    SUPABASE_SERVICE_ROLE_KEY: 'service-legacy',
  });
  assert.equal(h.supabasePublishableKey(), undefined);
  assert.equal(h.supabaseSecretKey(), undefined);
});

test('B3: prefix tertukar (publishable di tempat secret dan sebaliknya) ditolak tanpa fallback', () => {
  const h = loadShared({
    SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'sb_secret_contoh' }),
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_publishable_contoh' }),
    SUPABASE_ANON_KEY: 'anon-legacy',
    SUPABASE_SERVICE_ROLE_KEY: 'service-legacy',
  });
  assert.equal(h.supabasePublishableKey(), undefined);
  assert.equal(h.supabaseSecretKey(), undefined);
});

test('B3: env bukan JSON — string sb_ polos hanya diterima bila prefix cocok', () => {
  const ok = loadShared({ SUPABASE_SECRET_KEYS: 'sb_secret_contoh' });
  assert.equal(ok.supabaseSecretKey(), 'sb_secret_contoh');
  const swapped = loadShared({
    SUPABASE_SECRET_KEYS: 'sb_publishable_contoh',
    SUPABASE_SERVICE_ROLE_KEY: 'service-legacy',
  });
  assert.equal(swapped.supabaseSecretKey(), undefined);
  const garbage = loadShared({
    SUPABASE_SECRET_KEYS: 'bukan-json-bukan-kunci',
    SUPABASE_SERVICE_ROLE_KEY: 'service-legacy',
  });
  assert.equal(garbage.supabaseSecretKey(), undefined);
});

test('B3: tanpa env kunci baru, legacy sb_ prefix cocok dipakai, tertukar ditolak', () => {
  const h = loadShared({
    SUPABASE_ANON_KEY: 'sb_publishable_contoh',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_publishable_contoh',
  });
  assert.equal(h.supabasePublishableKey(), 'sb_publishable_contoh');
  assert.equal(h.supabaseSecretKey(), undefined);
});

test('B3: JWT legacy role cocok dipakai, role tertukar ditolak', () => {
  const anon = dummyJwt('anon');
  const sr = dummyJwt('service_role');
  const ok = loadShared({ SUPABASE_ANON_KEY: anon, SUPABASE_SERVICE_ROLE_KEY: sr });
  assert.equal(ok.supabasePublishableKey(), anon);
  assert.equal(ok.supabaseSecretKey(), sr);
  const swapped = loadShared({ SUPABASE_ANON_KEY: sr, SUPABASE_SERVICE_ROLE_KEY: anon });
  assert.equal(swapped.supabasePublishableKey(), undefined);
  assert.equal(swapped.supabaseSecretKey(), undefined);
});

test('B3: legacy bukan JWT terbaca diteruskan (platform yang menolak), env kosong = undefined', () => {
  const h = loadShared({ SUPABASE_ANON_KEY: 'anon-key', SUPABASE_SERVICE_ROLE_KEY: 'service-key' });
  assert.equal(h.supabasePublishableKey(), 'anon-key');
  assert.equal(h.supabaseSecretKey(), 'service-key');
  const empty = loadShared({});
  assert.equal(empty.supabasePublishableKey(), undefined);
  assert.equal(empty.supabaseSecretKey(), undefined);
});

test('B3 struktur: satu definisi di _shared, 8 fungsi mengimpor, tidak ada salinan tersisa', () => {
  const files = [
    'supabase/functions/account-cleanup/index.ts',
    'supabase/functions/admin-password/index.ts',
    'supabase/functions/admin-reauth/index.ts',
    'supabase/functions/admin-user-ops/index.ts',
    'supabase/functions/delete-account/index.ts',
    'supabase/functions/telegram-bot/core.ts',
    'supabase/functions/telegram-setup/index.ts',
    'supabase/functions/webauthn/index.ts',
  ];
  for (const f of files) {
    const src = read(f);
    assert.match(src, /from '\.\.\/_shared\/supabase-key-from-env\.ts'/, f);
    assert.doesNotMatch(src, /function supabaseKeyFromEnv/, f);
    assert.doesNotMatch(src, /const supabasePublishableKey =/, f);
    assert.doesNotMatch(src, /Deno\.env\.get\('SUPABASE_(ANON_KEY|SERVICE_ROLE_KEY)'\)/, f);
  }
  const shared = read(SHARED);
  assert.match(shared, /export function supabaseKeyFromEnv/);
  assert.match(shared, /SUPABASE_PUBLISHABLE_KEYS/);
  assert.match(shared, /SUPABASE_SECRET_KEYS/);
  assert.doesNotMatch(shared, /Object\.values\(parsed\)/);
});
