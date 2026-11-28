const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// HOTFIX DARURAT Bug #1 — trigger prevent_admin_lockout menolak
// touch_own_activity untuk SEMUA user non-admin.
// Gaya tes mengikuti repo: asersi statis atas SQL untuk hal yang
// tidak bisa dieksekusi tanpa Postgres, cermin JS dari kondisi
// trigger (dieksekusi nyata), plus eksekusi nyata logika JS murni
// lewat vm untuk heartbeat. Semua fixture ada di dalam repo.
//
// BATASAN JUJUR (baca sebelum menilai tes ini): node --test TIDAK
// bisa menjalankan trigger Postgres dengan auth.uid() asli —
// di lingkungan tes auth.uid() NULL sehingga bug ini TIDAK
// tertangkap (itu persis bukti audit #4). Yang dibuktikan di sini:
//   (1) badan fungsi hotfix IDENTIK dengan Wave 3 kecuali satu
//       baris kondisi pertama (tes kesetaraan string);
//   (2) cermin JS dari kondisi lama vs baru: kondisi lama MENOLAK
//       update last_activity_at user biasa, kondisi baru
//       MENGIZINKAN, sementara penjaga admin tetap menolak
//       penurunan/deaktivasi diri sendiri;
//   (3) heartbeat klien (checkActiveSession) memanggil touch
//       hanya bila sesi hidup + profil aktif, throttle 1x/jam,
//       fail-soft.
// Bukti perilaku dengan JWT asli HANYA bisa diperoleh dari
// tests/hotfix-darurat-bug1-probe.sql yang dijalankan terpusat
// sesudah migrasi diterapkan di produksi (set_config JWT palsu
// di SQL Editor) — lihat file itu.

const HOTFIX = 'supabase/migrations/20261129010000_hotfix_prevent_admin_lockout.sql';
const WAVE3 = 'supabase/migrations/20261128040000_wave3_database.sql';
const AUTH_JS = 'web/supabase-auth.js';
const hotfix = fs.readFileSync(HOTFIX, 'utf8');
const wave3 = fs.readFileSync(WAVE3, 'utf8');
const authJs = fs.readFileSync(AUTH_JS, 'utf8');

const BUGGY_LINE = "if old.id = auth.uid() and (new.role <> 'admin' or new.status <> 'active') then";
const FIXED_LINE = "if old.role = 'admin' and old.id = auth.uid() and (new.role <> 'admin' or new.status <> 'active') then";

function functionBody(sql) {
  const start = sql.indexOf('create or replace function public.prevent_admin_lockout()');
  assert.ok(start >= 0, 'definisi prevent_admin_lockout() tidak ditemukan');
  const end = sql.indexOf('$$;', start);
  assert.ok(end >= 0, 'penutup $$; prevent_admin_lockout() tidak ditemukan');
  return sql.slice(start, end + 3);
}

/* ============================================================
   1. Bentuk migrasi — timestamp baru, satu transaksi,
      idempotent, hanya menyentuh trigger ini
   ============================================================ */

test('1. hotfix Bug #1: migrasi baru 20261129010000, satu transaksi, idempotent', () => {
  // Timestamp lebih baru dari maksimum origin/main saat branch
  // dibuat (20261128140000_hotfix_ambiguous_id.sql) dan unik.
  const others = fs.readdirSync('supabase/migrations')
    .filter((f) => f.startsWith('20261129010000'));
  assert.deepEqual(others, ['20261129010000_hotfix_prevent_admin_lockout.sql']);
  assert.match(hotfix, /^\s*begin;/m, 'migrasi harus dibuka begin;');
  assert.match(hotfix, /commit;\s*$/m, 'migrasi harus ditutup commit;');
  // Idempotent: CREATE OR REPLACE + DROP TRIGGER IF EXISTS.
  assert.match(hotfix, /create or replace function public\.prevent_admin_lockout\(\)/);
  assert.match(hotfix, /drop trigger if exists trg_prevent_admin_lockout on public\.profiles;/);
  assert.match(hotfix, /create trigger trg_prevent_admin_lockout\s+before update or delete on public\.profiles\s+for each row execute function public\.prevent_admin_lockout\(\);/);
  // Hak eksekusi dipertahankan seperti Wave 3 (revoke dari
  // PUBLIC saja TIDAK menghapus grant eksplisit anon — pelajaran
  // Gelombang 4).
  assert.match(hotfix, /revoke all on function public\.prevent_admin_lockout\(\) from public, anon;/);
  assert.match(hotfix, /grant execute on function public\.prevent_admin_lockout\(\) to authenticated, service_role;/);
});

test('1. hotfix Bug #1: migrasi TIDAK menyentuh objek lain', () => {
  // Yang dilarang: definisi ulang fungsi lain, hapus/update data,
  // dan pola berbahaya pelajaran Gelombang 3/4.
  assert.doesNotMatch(hotfix, /create or replace function public\.(touch_own_activity|get_admin_user_activity|webauthn)/);
  assert.doesNotMatch(hotfix, /drop (table|function)/i);
  assert.doesNotMatch(hotfix, /delete from public\.profiles/i);
  assert.doesNotMatch(hotfix, /update public\.profiles/i);
  assert.doesNotMatch(hotfix, /webauthn_credentials|webauthn_challenges/i);
  const code = hotfix.replace(/--[^\n]*/g, '');
  assert.doesNotMatch(code, /(?<!extensions\.)\bhmac\s*\(/);
  assert.doesNotMatch(code, /(?<!extensions\.)\bdigest\s*\(/);
  for (const m of code.matchAll(/to_regproc\('([^']*)'\)/g)) {
    assert.ok(!m[1].includes(','), `to_regproc berargumen (${m[1]}) — selalu NULL; pakai to_regprocedure`);
  }
});

/* ============================================================
   2. Perbaikan kondisi pertama — SATU baris berubah,
      blok kedua + DELETE byte-per-byte sama dengan Wave 3
   ============================================================ */

test('2. hotfix Bug #1: kondisi pertama diperbaiki (old.role = \'admin\' ditambahkan)', () => {
  assert.ok(hotfix.includes(FIXED_LINE), 'baris kondisi yang diperbaiki tidak ditemukan di migrasi hotfix');
  assert.ok(!hotfix.includes(BUGGY_LINE), 'baris kondisi lama (cacat) masih ada di migrasi hotfix');
  // Bentuk negatif yang tajam: tidak boleh ada kondisi UPDATE
  // yang diawali `if old.id = auth.uid()` tanpa old.role.
  // Komentar header mengutip baris lama sebagai dokumentasi,
  // jadi asersi berjalan atas kode tanpa komentar.
  const codeOnly = hotfix.replace(/--[^\n]*/g, '');
  assert.doesNotMatch(codeOnly, /if old\.id = auth\.uid\(\) and \(new\.role/);
});

test('2. hotfix Bug #1: badan fungsi IDENTIK dengan Wave 3 kecuali baris kondisi pertama', () => {
  const hotfixBody = functionBody(hotfix);
  const wave3Body = functionBody(wave3);
  const expected = wave3Body.replace(BUGGY_LINE, FIXED_LINE);
  assert.ok(wave3Body.includes(BUGGY_LINE), 'prasyarat: badan Wave 3 harus memuat baris cacat');
  assert.equal(hotfixBody, expected,
    'badan fungsi hotfix harus IDENTIK dengan Wave 3 kecuali baris kondisi pertama — ' +
    'blok penjaga admin-terakhir dan cabang DELETE tidak boleh berubah');
});

test('2. hotfix Bug #1: penjaga admin-terakhir + cabang DELETE tetap ada dan benar', () => {
  const body = functionBody(hotfix);
  // Blok kedua: hanya admin aktif yang menurunkan/menonaktifkan
  // diri yang dicek terhadap admin lain (advisory lock dipertahankan).
  assert.match(body, /if old\.role = 'admin' and old\.status = 'active'\s*\n\s*and \(new\.role <> 'admin' or new\.status <> 'active'\) then/);
  assert.match(body, /perform pg_advisory_xact_lock\(20261118, 1\);/);
  assert.match(body, /raise exception 'Harus ada minimal satu administrator aktif di sistem\.';/);
  // Cabang DELETE: TANPA pembungkus `auth.uid() is not null`
  // (perbaikan S11 Wave 3 — cek berlaku untuk service_role juga).
  // Komentar S11 menyebut frasa itu, jadi asersi berjalan atas
  // kode tanpa komentar.
  const delBranch = body.slice(body.indexOf("elsif tg_op = 'DELETE'"));
  const delCode = delBranch.replace(/--[^\n]*/g, '');
  assert.match(delCode, /if old\.role = 'admin' and old\.status = 'active' then/);
  assert.doesNotMatch(delCode, /auth\.uid\(\) is not null/);
  // Sifat fungsi dipertahankan.
  assert.match(body, /security definer/);
  assert.match(body, /set search_path = public/);
});

/* ============================================================
   3. Cermin JS dari kondisi trigger — reproduksi bug +
      bukti perbaikan (logika tiga-nilai SQL)
   ============================================================ */

// SQL: `old.id = auth.uid()` menghasilkan NULL bila auth.uid()
// NULL (tanpa JWT); NULL AND ... -> NULL/false; IF menganggap
// NULL sebagai false (tidak raise). Cermin ini memakai null
// untuk NULL SQL dan hanya `true` yang berarti "trigger RAISE".
function sqlAnd(...vs) {
  if (vs.includes(false)) return false;
  if (vs.includes(null)) return null;
  return true;
}
function raises(cond) { return cond === true; }

// Kondisi pertama — versi lama (cacat) dan baru (hotfix).
function oldFirstCondition({ oldRole, oldId, uid, newRole, newStatus }) {
  const eq = uid === null ? null : oldId === uid;
  return sqlAnd(eq, newRole !== 'admin' || newStatus !== 'active');
}
function newFirstCondition({ oldRole, oldId, uid, newRole, newStatus }) {
  const eq = uid === null ? null : oldId === uid;
  return sqlAnd(oldRole === 'admin', eq, newRole !== 'admin' || newStatus !== 'active');
}
// Blok kedua — penjaga admin-terakhir (tidak berubah).
function lastAdminGuard({ oldRole, oldStatus, newRole, newStatus, hasOtherAdmin }) {
  return oldRole === 'admin' && oldStatus === 'active'
    && (newRole !== 'admin' || newStatus !== 'active') && !hasOtherAdmin;
}

test('3. cermin trigger: REPRODUKSI — user biasa yang hanya menyentuh last_activity_at DITOLAK kondisi lama, DIIZINKAN kondisi baru', () => {
  const touchByUser = {
    oldRole: 'user', oldId: 'u-biasa', uid: 'u-biasa',
    newRole: 'user', newStatus: 'active' // hanya last_activity_at berubah; role/status tetap
  };
  assert.equal(raises(oldFirstCondition(touchByUser)), true,
    'REPRODUKSI BUG: kondisi lama MENOLAK update last_activity_at user biasa (inilah P0001 live)');
  assert.equal(raises(newFirstCondition(touchByUser)), false,
    'kondisi baru MENGIZINKAN update last_activity_at user biasa');
});

test('3. cermin trigger: admin yang menurunkan/menonaktifkan diri sendiri TETAP ditolak', () => {
  const demoteSelf = {
    oldRole: 'admin', oldId: 'u-admin', uid: 'u-admin',
    newRole: 'user', newStatus: 'active'
  };
  assert.equal(raises(oldFirstCondition(demoteSelf)), true);
  assert.equal(raises(newFirstCondition(demoteSelf)), true,
    'admin yang menurunkan role sendiri harus TETAP ditolak');
  const deactivateSelf = {
    oldRole: 'admin', oldId: 'u-admin', uid: 'u-admin',
    newRole: 'admin', newStatus: 'suspended'
  };
  assert.equal(raises(newFirstCondition(deactivateSelf)), true,
    'admin yang menonaktifkan diri sendiri harus TETAP ditolak');
  // Penjaga admin-terakhir (blok 2): admin satu-satunya yang
  // didemosikan tetap ditolak walau kondisi pertama lolos
  // (mis. demosi oleh admin lain — kondisi pertama false karena
  // old.id <> auth.uid(), blok kedua yang menangkap).
  assert.equal(lastAdminGuard({
    oldRole: 'admin', oldStatus: 'active', newRole: 'user',
    newStatus: 'active', hasOtherAdmin: false
  }), true);
  assert.equal(lastAdminGuard({
    oldRole: 'admin', oldStatus: 'active', newRole: 'user',
    newStatus: 'active', hasOtherAdmin: true
  }), false, 'bila ada admin aktif lain, demosi boleh jalan');
});

test('3. cermin trigger: kasus yang tidak boleh berubah perilaku', () => {
  // Admin menyentuh last_activity_at sendiri (touch_own_activity
  // sebagai admin — yang selama ini "kebetulan" bekerja).
  const touchByAdmin = {
    oldRole: 'admin', oldId: 'u-admin', uid: 'u-admin',
    newRole: 'admin', newStatus: 'active'
  };
  assert.equal(raises(oldFirstCondition(touchByAdmin)), false);
  assert.equal(raises(newFirstCondition(touchByAdmin)), false);
  // User lain diubah orang lain (admin mengubah profil user):
  // kondisi pertama tidak pernah menyangkut mereka.
  const otherRow = {
    oldRole: 'user', oldId: 'u-biasa', uid: 'u-admin',
    newRole: 'user', newStatus: 'suspended'
  };
  assert.equal(raises(oldFirstCondition(otherRow)), false);
  assert.equal(raises(newFirstCondition(otherRow)), false);
  // Non-admin yang diubah service_role (auth.uid() NULL):
  // kondisi pertama false di kedua versi (blok kedua yang berjaga).
  const serviceRole = {
    oldRole: 'user', oldId: 'u-biasa', uid: null,
    newRole: 'user', newStatus: 'active'
  };
  assert.equal(raises(oldFirstCondition(serviceRole)), false);
  assert.equal(raises(newFirstCondition(serviceRole)), false);
});

test('3. cermin trigger: MENGAPA tes PR #11 tidak menangkap bug ini (auth.uid() NULL)', () => {
  // Di lingkungan tes tanpa JWT, auth.uid() NULL -> `old.id =
  // auth.uid()` NULL -> kondisi pertama TIDAK PERNAH terpicu,
  // untuk user biasa maupun admin. Inilah bukti audit #4.
  const noJwt = {
    oldRole: 'user', oldId: 'u-biasa', uid: null,
    newRole: 'user', newStatus: 'active'
  };
  assert.equal(oldFirstCondition(noJwt), null, 'tanpa JWT, kondisi lama bernilai NULL (IF = false)');
  assert.equal(raises(oldFirstCondition(noJwt)), false,
    'tanpa JWT, trigger lama meloloskan update — bug tidak terlihat di tes');
  // Karena itu tes regresi perilaku DENGAN JWT asli hanya bisa
  // dijalankan lewat probe SQL terpusat (lihat
  // tests/hotfix-darurat-bug1-probe.sql), bukan node --test.
});

/* ============================================================
   4. Heartbeat — checkActiveSession menyentuh aktivitas
      hanya bila sesi hidup + profil aktif
   ============================================================ */

function sliceFunction(src, startMarker, endMarker) {
  const start = src.indexOf(startMarker);
  assert.ok(start >= 0, `tidak ditemukan: ${startMarker}`);
  const end = src.indexOf(endMarker, start);
  assert.ok(end >= 0, `tidak ditemukan: ${endMarker}`);
  return src.slice(start, end);
}

test('4. heartbeat: touchOwnActivity dipanggil di checkActiveSession SETELAH profil aktif terkonfirmasi', () => {
  const fn = sliceFunction(authJs,
    'async function checkActiveSession()',
    '\n  function refreshActiveSession()');
  // Setelah blok penolakan profil non-aktif (signOut + reload).
  const rejectAt = fn.indexOf("if (!profile || profile.status !== 'active')");
  const touchAt = fn.indexOf('touchOwnActivity()');
  assert.ok(rejectAt >= 0, 'blok penolakan profil non-aktif tidak ditemukan');
  assert.ok(touchAt > rejectAt, 'touch harus SETELAH pengecekan status profil (hanya profil aktif yang disentuh)');
  assert.match(fn, /try \{ touchOwnActivity\(\); \} catch \(_\) \{ \/\* abaikan \*\/ \}/,
    'touch harus best-effort (try/catch, fire-and-forget seperti di finishLogin)');
});

test('4. heartbeat: refreshActiveSession TIDAK memanggil touch langsung (hanya lewat checkActiveSession)', () => {
  // Menjamin heartbeat tidak jalan saat belum login: jalurnya
  // refreshActiveSession -> checkActiveSession -> getUser ada ->
  // profil aktif -> touch. Tanpa sesi, getUser mengembalikan
  // null dan touch tidak pernah terpanggil (tidak membakar
  // stempel throttle 1 jam dengan RPC yang pasti gagal).
  const fn = sliceFunction(authJs,
    'function refreshActiveSession()',
    "\n  document.addEventListener('visibilitychange'");
  assert.doesNotMatch(fn, /touchOwnActivity/);
  // checkActiveSession tetap dipanggil tiap 60 detik saat tab
  // terlihat (+ saat tab kembali terlihat / online) — irama
  // heartbeat tidak berubah.
  assert.match(authJs, /window\.setInterval\(\(\) => \{\s*if \(document\.visibilityState === 'visible'\) refreshActiveSession\(\);\s*\}, 60000\);/);
});

// Loader vm — supabase-auth.js dengan sb palsu (pola
// admin-last-activity.test.js, ditambah stub from() untuk
// checkActiveSession).
function createStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    _map: map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

function loadAuthModule({ user = { id: 'u1' }, profile = { status: 'active' }, rpcImpl } = {}) {
  const rpcCalls = [];
  const localStorage = createStorage({});
  let signOutCalls = 0;
  let reloadCalls = 0;
  const core = {
    sb: {
      auth: {
        getUser: async () => ({ data: { user }, error: null }),
        getSession: async () => ({ data: { session: null }, error: null }),
        signInWithPassword: async () => ({ data: {}, error: null }),
        signUp: async () => ({ data: {}, error: null }),
        signOut: async () => { signOutCalls += 1; return { error: null }; },
        onAuthStateChange: () => {}
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: profile, error: null })
          })
        })
      }),
      rpc: async (name, args) => {
        rpcCalls.push({ name, args });
        return rpcImpl ? rpcImpl(name, args) : { data: null, error: null };
      }
    },
    fail: (error) => { if (error) throw new Error(error.message || String(error)); },
    resolveReady: () => {},
    showCoreNotice: async () => {}
  };
  const sandbox = {
    localStorage,
    document: { addEventListener: () => {}, readyState: 'complete', visibilityState: 'visible' },
    navigator: { onLine: true },
    console,
    setTimeout: (fn) => 0,
    setInterval: () => 0,
    clearInterval: () => {},
    location: { reload: () => { reloadCalls += 1; } }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.__mkSb = core;
  vm.createContext(sandbox);
  vm.runInContext(authJs, sandbox, { filename: 'supabase-auth.js' });
  assert.equal(typeof sandbox.__mkFeat.touchOwnActivity, 'function', 'supabase-auth.js harus mengekspos __mkFeat.touchOwnActivity');
  assert.equal(typeof sandbox.__mkAuthTest.checkActiveSession, 'function', 'supabase-auth.js harus mengekspos __mkAuthTest.checkActiveSession');
  return {
    sandbox,
    checkActiveSession: sandbox.__mkAuthTest.checkActiveSession,
    rpcCalls, localStorage,
    signOutCalls: () => signOutCalls,
    reloadCalls: () => reloadCalls
  };
}

test('4. heartbeat (vm): checkActiveSession dengan sesi hidup + profil aktif memanggil touch 1x, lalu throttle 1 jam', async () => {
  const mod = loadAuthModule();
  const key = 'mk_last_activity_touch_v1';
  await mod.checkActiveSession();
  assert.equal(mod.rpcCalls.length, 1, 'cek pertama harus menyentuh aktivitas');
  assert.equal(mod.rpcCalls[0].name, 'touch_own_activity');
  assert.ok(mod.localStorage.getItem(key), 'stempel throttle harus tercatat');
  // Panggilan kedua langsung: di-throttle, tidak ada RPC baru.
  await mod.checkActiveSession();
  assert.equal(mod.rpcCalls.length, 1, 'cek kedua dalam 1 jam harus di-throttle (helper yang sama dengan login)');
  // Majukan stempel 61 menit: boleh jalan lagi.
  mod.localStorage.setItem(key, String(Date.now() - 61 * 60 * 1000));
  await mod.checkActiveSession();
  assert.equal(mod.rpcCalls.length, 2);
});

test('4. heartbeat (vm): tanpa sesi, checkActiveSession TIDAK menyentuh aktivitas', async () => {
  const mod = loadAuthModule({ user: null, profile: null });
  await mod.checkActiveSession();
  assert.equal(mod.rpcCalls.length, 0, 'tanpa sesi tidak boleh ada RPC touch (tidak membakar throttle)');
});

test('4. heartbeat (vm): profil non-aktif TIDAK disentuh — sesi ditutup seperti semula', async () => {
  const mod = loadAuthModule({ profile: { status: 'suspended' } });
  await mod.checkActiveSession();
  assert.equal(mod.rpcCalls.length, 0, 'profil suspended tidak boleh disentuh');
  assert.equal(mod.signOutCalls(), 1, 'sesi profil suspended tetap ditutup');
  assert.equal(mod.reloadCalls(), 1);
});

test('4. heartbeat (vm): RPC touch gagal TIDAK mengganggu pengecekan status (fail-soft)', async () => {
  const failing = loadAuthModule({ rpcImpl: () => ({ data: null, error: new Error('jaringan putus') }) });
  await failing.checkActiveSession(); // tidak boleh melempar
  assert.equal(failing.rpcCalls.length, 1);
  assert.equal(failing.signOutCalls(), 0);
  const throwing = loadAuthModule({ rpcImpl: () => { throw new Error('boom'); } });
  await throwing.checkActiveSession(); // tidak boleh melempar
  assert.equal(throwing.rpcCalls.length, 1);
  assert.equal(throwing.signOutCalls(), 0);
  // Beri kesempatan microtask RPC yang gagal selesai tanpa
  // unhandled rejection.
  await new Promise((resolve) => setImmediate(resolve));
});
