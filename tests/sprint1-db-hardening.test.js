// Sprint 1 Security Lockdown — Tim A (DB hardening, item 3/4/5/7/8)
// Migrasi: supabase/migrations/20261130120000_sprint1_db_hardening.sql
// Dasar: ~/workspace/sprint1-verify/VERIFIKASI-SPRINT1.md (30 Nov 2026).
//
// Tes ini penjaga STATIS (pola atas teks SQL/TS), bukan eksekusi SQL —
// mengikuti pola hotfix-p0-ambiguous-id.test.js. Bukti eksekusinya:
// demo probe scripts/probe-sprint1a-db-hardening.mjs (PostgREST +
// RPC sebagai demo) + probe konkurensi hash-chain via sb_mgmt.py.
//
// Aturan yang dikunci di sini:
//   §1 migrasi ada, timestamp unik (tidak tabrakan dengan Tim B /
//      migrasi lain), satu transaksi.
//   §2 item 4: 4 RPC penulis history EFEKTIF menjadi SECURITY
//      DEFINER — lewat ALTER FUNCTION, TANPA menyalin badan
//      (badan live hasil hotfix tidak boleh diregresi).
//   §3 item 4: policy INSERT history EFEKTIF hilang + REVOKE INSERT;
//      policy SELECT dipertahankan.
//   §4 item 7: hash-chain ter-serialisasi (advisory lock) + urutan
//      monotonik seq (bukan created_at + id UUID acak).
//   §5 item 8: admin_log_action cabang service_role memvalidasi
//      actor = admin aktif + email dari profiles.
//   §6 item 5: admin_revoke_user_sessions punya parameter actor +
//      validasi di badan; overload lama tanpa validasi di-DROP.
//   §7 item 5: grant dipersempit — handle_new_user /
//      admin_unlink_user_telegram tanpa PUBLIC; fungsi sensitif
//      (pepper/hash/purge/consume/revoke) tanpa EXECUTE untuk
//      anon/authenticated/PUBLIC di mana pun.
//   §8 item 2: deny-all eksplisit untuk 7 tabel tanpa policy.
//   §9 item 8: kebijakan kegagalan audit DISATUKAN (500) di
//      admin-user-ops; admin-password meneruskan actor ke revoke.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MIG_DIR = 'supabase/migrations';
const MIG = '20261130120000_sprint1_db_hardening.sql';
// Migrasi susulan integrasi (PR #37): menerapkan ulang ALTER yang sama
// sesudah migrasi Tim B (180000, CREATE OR REPLACE ... invoker) supaya
// deploy segar berakhir definer. Perubahan definer terakhir yang sah
// ada di salah satu dari kedua berkas ini.
const REAPPLY_MIG = '20261130200000_sprint1_security_definer_reapply.sql';
const MIG_PATH = path.join(MIG_DIR, MIG);

function read(p) { return fs.readFileSync(p, 'utf8'); }
function stripSqlComments(sql) {
  return sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}
function migrationFiles() {
  return fs.readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql')).sort();
}
function allMigrationsInOrder() {
  return migrationFiles().map((f) => ({ file: f, sql: read(path.join(MIG_DIR, f)) }));
}

const WRITER_RPCS = [
  { name: 'create_asset_with_expense', sig: 'text, text, text, numeric, numeric, numeric, uuid, date' },
  { name: 'top_up_asset', sig: 'uuid, numeric, numeric, numeric, uuid, date' },
  { name: 'liquidate_asset', sig: 'uuid, numeric, numeric, uuid, date' },
  { name: 'contribute_to_goal', sig: 'uuid, numeric, uuid, date' },
];

const NO_POLICY_TABLES = [
  'cron_job_runs', 'telegram_bots', 'telegram_otp_creation_attempts',
  'telegram_pairing_attempts', 'telegram_pairings', 'telegram_pending',
  'telegram_updates',
];

// Fungsi sensitif: EXECUTE hanya service_role (atau trigger-only).
// handle_new_user / admin_unlink dicek terpisah (§7) karena
// admin_unlink BOLEH authenticated.
const SERVICE_ROLE_ONLY_FNS = [
  'telegram_otp_pepper', 'telegram_otp_hash',
  'purge_expired_telegram_pairings', 'purge_expired_webauthn_challenges',
  'run_webauthn_purge_logged', 'consume_telegram_pairing_attempt',
  'admin_revoke_user_sessions',
];

/* ============================================================
   §1 Migrasi ada, timestamp unik, satu transaksi
   ============================================================ */

test('§1 migrasi Sprint 1 Tim A ada dan timestamp-nya unik', () => {
  assert.ok(fs.existsSync(MIG_PATH), `file migrasi ${MIG} tidak ada`);
  const files = migrationFiles();
  const stamps = files.map((f) => f.slice(0, 14));
  assert.equal(new Set(stamps).size, stamps.length, 'timestamp migrasi bertabrakan');
  assert.ok(stamps.includes('20261130120000'), 'timestamp 20261130120000 tidak ditemukan');
  const sql = read(MIG_PATH);
  assert.match(sql, /^\s*begin\s*;/im, 'migrasi harus diawali begin;');
  assert.match(sql, /commit\s*;\s*$/im, 'migrasi harus diakhiri commit;');
});

/* ============================================================
   §2 Item 4 — 4 RPC penulis history EFEKTIF SECURITY DEFINER
   lewat ALTER (tanpa salinan badan)
   ============================================================ */

test('§2 empat RPC penulis history efektif SECURITY DEFINER via ALTER', () => {
  // Lacak atribut security efektif per fungsi di seluruh migrasi
  // berurutan (CREATE ... SECURITY x / ALTER ... SECURITY x).
  const effective = new Map();
  for (const { file, sql } of allMigrationsInOrder()) {
    const clean = stripSqlComments(sql);
    const re = /(?:create\s+or\s+replace\s+function|alter\s+function)\s+public\.([a-z_][a-z0-9_]*)\s*\([^;]*?\)\s*(?:[^;]*?security\s+(definer|invoker))?/gi;
    let m;
    while ((m = re.exec(clean))) {
      const fn = m[1];
      if (!WRITER_RPCS.some((r) => r.name === fn)) continue;
      // Hanya catat bila pernyataan ini menyebut security secara eksplisit.
      if (m[2]) effective.set(fn, { security: m[2].toLowerCase(), file });
    }
  }
  for (const rpc of WRITER_RPCS) {
    const eff = effective.get(rpc.name);
    assert.ok(eff, `${rpc.name}: tidak ada pernyataan security di migrasi mana pun`);
    assert.equal(eff.security, 'definer', `${rpc.name}: efektif ${eff.security} (di ${eff.file}), harus definer`);
    assert.ok([MIG, REAPPLY_MIG, '20261201070000_financial_rpc_active_account.sql', '20261201130000_financial_balance_precision.sql'].includes(eff.file),
      `${rpc.name}: perubahan definer terakhir harus di migrasi yang telah direview, bukan ${eff.file}`);
  }
});

test('§2b migrasi baru TIDAK menyalin badan 4 RPC (tanpa CREATE OR REPLACE)', () => {
  const sql = stripSqlComments(read(MIG_PATH));
  for (const rpc of WRITER_RPCS) {
    const createRe = new RegExp(`create\\s+or\\s+replace\\s+function\\s+public\\.${rpc.name}\\s*\\(`, 'i');
    assert.ok(!createRe.test(sql), `${rpc.name}: migrasi baru tidak boleh CREATE OR REPLACE badan (risiko regresi hotfix)`);
    const alterRe = new RegExp(
      `alter\\s+function\\s+public\\.${rpc.name}\\s*\\(\\s*${rpc.sig.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*')}\\s*\\)\\s*security\\s+definer`,
      'i',
    );
    assert.ok(alterRe.test(sql), `${rpc.name}: ALTER FUNCTION ... SECURITY DEFINER tidak ditemukan`);
  }
});

test('§2c migrasi lama tidak diedit: Wave 3 + hotfix tetap SECURITY INVOKER', () => {
  // Bukti bahwa perbaikan dilakukan HANYA lewat ALTER di migrasi baru,
  // bukan dengan mengedit berkas migrasi lama (yang sudah ter-deploy).
  // Peta yang dicek = yang benar-benar didefinisikan tiap berkas:
  // Wave 3: keempat RPC; hotfix ambiguous-id: create saja;
  // hotfix on-conflict: create + liquidate.
  const expected = {
    '20261128040000_wave3_database.sql': ['create_asset_with_expense', 'top_up_asset', 'liquidate_asset', 'contribute_to_goal'],
    '20261128140000_hotfix_ambiguous_id.sql': ['create_asset_with_expense'],
    '20261129020000_hotfix_asset_on_conflict.sql': ['create_asset_with_expense', 'liquidate_asset'],
  };
  for (const [file, fns] of Object.entries(expected)) {
    const sql = stripSqlComments(read(path.join(MIG_DIR, file)));
    for (const name of fns) {
      const createRe = new RegExp(`create\\s+or\\s+replace\\s+function\\s+public\\.${name}\\s*\\([^;]*?\\)\\s*[^;]*?security\\s+invoker`, 'is');
      assert.ok(createRe.test(sql), `${file}: definisi ${name} harus tetap SECURITY INVOKER (riwayat, jangan diedit)`);
    }
  }
});

/* ============================================================
   §3 Item 4 — policy INSERT history EFEKTIF hilang
   ============================================================ */

test('§3 policy INSERT history efektif hilang; SELECT dipertahankan', () => {
  const events = [];
  for (const { file, sql } of allMigrationsInOrder()) {
    const clean = stripSqlComments(sql);
    for (const pol of ['users_insert_own_asset_history', 'users_insert_own_goal_history']) {
      if (new RegExp(`create\\s+policy\\s+"${pol}"`, 'i').test(clean)) events.push({ pol, file, kind: 'create' });
      if (new RegExp(`drop\\s+policy\\s+if\\s+exists\\s+"${pol}"`, 'i').test(clean)) events.push({ pol, file, kind: 'drop' });
    }
  }
  for (const pol of ['users_insert_own_asset_history', 'users_insert_own_goal_history']) {
    const evs = events.filter((e) => e.pol === pol);
    assert.ok(evs.length >= 2, `${pol}: harus ada create lalu drop`);
    assert.equal(evs[evs.length - 1].kind, 'drop', `${pol}: peristiwa terakhir harus DROP, bukan CREATE`);
    assert.equal(evs[evs.length - 1].file, MIG, `${pol}: DROP terakhir harus di ${MIG}`);
  }
  const sql = stripSqlComments(read(MIG_PATH));
  assert.match(sql, /revoke\s+insert\s+on\s+public\.asset_value_history\s+from\s+authenticated/i);
  assert.match(sql, /revoke\s+insert\s+on\s+public\.financial_goal_history\s+from\s+authenticated/i);
  // SELECT policy tidak boleh dicabut.
  assert.ok(!/drop\s+policy[^;]*users_read_own_asset_history/i.test(sql), 'policy SELECT asset history tidak boleh dicabut');
  assert.ok(!/drop\s+policy[^;]*users_read_own_goal_history/i.test(sql), 'policy SELECT goal history tidak boleh dicabut');
});

/* ============================================================
   §4 Item 7 — hash-chain ter-serialisasi + urutan seq
   ============================================================ */

test('§4 chain memakai advisory lock + ORDER BY seq; verify memakai seq', () => {
  const sql = stripSqlComments(read(MIG_PATH));
  assert.match(sql, /pg_advisory_xact_lock\s*\(\s*20261128\s*,\s*7\s*\)/i, 'advisory lock (20261128, 7) tidak ditemukan');
  assert.match(sql, /alter\s+table\s+public\.admin_audit_logs\s+add\s+column\s+if\s+not\s+exists\s+seq\s+bigint/i);
  assert.match(sql, /row_number\(\)\s+over\s*\(\s*order\s+by\s+created_at\s+asc\s*,\s*id\s+asc\s*\)/i, 'backfill seq harus mengikuti urutan rantai lama');
  assert.match(sql, /alter\s+column\s+seq\s+add\s+generated\s+always\s+as\s+identity/i);
  // Backfill UPDATE atas admin_audit_logs ditolak trigger append-only
  // — migrasi harus menonaktifkan trigger itu SEMENTARA (transaksional)
  // sebelum UPDATE dan mengaktifkannya lagi sesudahnya. Tanpa ini,
  // migrasi gagal P0001 dan rollback utuh (terjadi 30 Nov 2026).
  const disableIdx = sql.search(/disable\s+trigger\s+trg_admin_audit_logs_append_only/i);
  const updateIdx = sql.search(/update\s+public\.admin_audit_logs\s+a\s+set\s+seq/i);
  const enableIdx = sql.search(/enable\s+trigger\s+trg_admin_audit_logs_append_only/i);
  assert.ok(disableIdx !== -1, 'DISABLE TRIGGER trg_admin_audit_logs_append_only tidak ditemukan');
  assert.ok(updateIdx !== -1, 'UPDATE backfill seq tidak ditemukan');
  assert.ok(enableIdx !== -1, 'ENABLE TRIGGER trg_admin_audit_logs_append_only tidak ditemukan');
  assert.ok(disableIdx < updateIdx && updateIdx < enableIdx, 'urutan harus: DISABLE -> UPDATE backfill -> ENABLE');
  // chain: ORDER BY seq desc (bukan created_at desc, id desc).
  const chainBody = sql.slice(sql.search(/create\s+or\s+replace\s+function\s+public\.chain_admin_audit_log_entry/i));
  assert.match(chainBody, /order\s+by\s+seq\s+desc/i, 'chain harus ORDER BY seq DESC');
  assert.ok(!/order\s+by\s+created_at\s+desc\s*,\s*id\s+desc/i.test(chainBody), 'chain tidak boleh lagi ORDER BY created_at, id');
  // verify: ORDER BY seq asc.
  const verifyBody = sql.slice(sql.search(/create\s+or\s+replace\s+function\s+public\.verify_admin_audit_log_chain/i));
  assert.match(verifyBody, /order\s+by\s+seq\s+asc/i, 'verify harus ORDER BY seq ASC');
  // Penjaga rantai di akhir migrasi.
  assert.match(sql, /verify_admin_audit_log_chain\(\)/i, 'penjaga verify_admin_audit_log_chain() tidak ditemukan');
});

/* ============================================================
   §5 Item 8 — admin_log_action validasi actor service_role
   ============================================================ */

test('§5 admin_log_action cabang service_role validasi admin aktif', () => {
  const sql = stripSqlComments(read(MIG_PATH));
  const start = sql.search(/create\s+or\s+replace\s+function\s+public\.admin_log_action/i);
  assert.ok(start !== -1, 'definisi baru admin_log_action tidak ditemukan');
  const body = sql.slice(start, start + 4000);
  assert.match(body, /where\s+id\s*=\s*p_actor_user_id\s+and\s+role\s*=\s*'admin'\s+and\s+status\s*=\s*'active'/i,
    'cabang service_role harus mengecek profiles role=admin AND status=active');
  assert.match(body, /select\s+email\s+into\s+v_actor_email\s+from\s+public\.profiles/i,
    'email actor harus diambil dari profiles, bukan parameter mentah');
  assert.match(body, /actor bukan admin aktif/i, 'pesan raise untuk actor bukan admin aktif tidak ditemukan');
  // Cabang authenticated tidak berubah (is_admin + auth.uid).
  assert.match(body, /if\s+not\s+public\.is_admin\(\)\s+then/i);
  assert.match(body, /v_actor_id\s*:=\s*auth\.uid\(\)/i);
});

/* ============================================================
   §6 Item 5 — admin_revoke_user_sessions: parameter actor +
   validasi; overload lama di-DROP
   ============================================================ */

test('§6 admin_revoke_user_sessions punya actor wajib + overload lama di-drop', () => {
  const sql = stripSqlComments(read(MIG_PATH));
  assert.match(sql, /drop\s+function\s+if\s+exists\s+public\.admin_revoke_user_sessions\s*\(\s*uuid\s*\)/i,
    'overload lama (uuid) harus di-DROP sebelum definisi baru');
  const start = sql.search(/create\s+or\s+replace\s+function\s+public\.admin_revoke_user_sessions/i);
  assert.ok(start !== -1, 'definisi baru admin_revoke_user_sessions tidak ditemukan');
  const body = sql.slice(start, start + 4000);
  assert.match(body, /p_target_user_id\s+uuid\s*,\s*p_actor_user_id\s+uuid\s+default\s+null/i,
    'tanda tangan baru harus (p_target_user_id uuid, p_actor_user_id uuid default null)');
  assert.match(body, /where\s+id\s*=\s*p_actor_user_id\s+and\s+role\s*=\s*'admin'\s+and\s+status\s*=\s*'active'/i,
    'cabang service_role harus memvalidasi actor admin aktif');
  assert.match(body, /revoke all on function public\.admin_revoke_user_sessions\(uuid, uuid\) from public, anon, authenticated/i);
  assert.match(body, /grant execute on function public\.admin_revoke_user_sessions\(uuid, uuid\) to service_role/i);
  assert.match(body, /to_regprocedure\('public\.admin_revoke_user_sessions\(uuid, uuid\)'\)/i);
  assert.match(body, /to_regprocedure\('public\.admin_revoke_user_sessions\(uuid\)'\)\s+is\s+not\s+null/i,
    'penjaga harus memastikan overload lama hilang');
  // Pemanggil resmi meneruskan actor.
  const pw = read('supabase/functions/admin-password/index.ts');
  assert.match(pw, /p_actor_user_id:\s*actorUserId/i, 'admin-password harus meneruskan p_actor_user_id');
  assert.match(pw, /revokeUserSessions\(adminClient,\s*userId,\s*authData\.user\.id\)/i);
});

/* ============================================================
   §7 Item 5 — grant dipersempit
   ============================================================ */

test('§7a handle_new_user tanpa PUBLIC; admin_unlink tanpa anon/PUBLIC', () => {
  const sql = stripSqlComments(read(MIG_PATH));
  assert.match(sql, /revoke\s+all\s+on\s+function\s+public\.handle_new_user\(\)\s+from\s+public,\s*anon,\s*authenticated/i);
  assert.match(sql, /revoke\s+all\s+on\s+function\s+public\.admin_unlink_user_telegram\(uuid\)\s+from\s+public,\s*anon/i);
  assert.match(sql, /grant\s+execute\s+on\s+function\s+public\.admin_unlink_user_telegram\(uuid\)\s+to\s+authenticated,\s*service_role/i);
});

test('§7b fungsi sensitif tanpa EXECUTE untuk anon/authenticated/PUBLIC di semua migrasi', () => {
  // Pindai SEMUA pernyataan GRANT EXECUTE di semua migrasi; untuk
  // fungsi sensitif, daftar penerima tidak boleh memuat anon,
  // authenticated, atau public.
  const grantRe = /grant\s+execute\s+on\s+function\s+public\.([a-z_][a-z0-9_]*)\s*\([^;]*?\)\s*to\s+([^;]+?);/gi;
  for (const { file, sql } of allMigrationsInOrder()) {
    const clean = stripSqlComments(sql);
    let m;
    while ((m = grantRe.exec(clean))) {
      const fn = m[1];
      if (!SERVICE_ROLE_ONLY_FNS.includes(fn)) continue;
      const grantees = m[2].toLowerCase().split(',').map((g) => g.trim());
      for (const bad of ['anon', 'authenticated', 'public']) {
        assert.ok(!grantees.includes(bad),
          `${file}: GRANT EXECUTE ${fn} ke ${bad} — fungsi sensitif hanya service_role`);
      }
    }
  }
  // Dan REVOKE dari public, anon, authenticated ada untuk pepper
  // (penjaga terhadap pelebaran grant di masa depan).
  const all = allMigrationsInOrder().map((x) => stripSqlComments(x.sql)).join('\n');
  assert.match(all, /revoke\s+all\s+on\s+function\s+public\.telegram_otp_pepper\(\)\s+from\s+public,\s*anon,\s*authenticated/i);
  assert.match(all, /revoke\s+all\s+on\s+function\s+public\.telegram_otp_hash\(text\)\s+from\s+public,\s*anon,\s*authenticated/i);
});

/* ============================================================
   §8 Item 2 — deny-all eksplisit 7 tabel tanpa policy
   ============================================================ */

test('§8 tujuh tabel tanpa policy mendapat policy deny-all eksplisit', () => {
  const sql = stripSqlComments(read(MIG_PATH));
  for (const tbl of NO_POLICY_TABLES) {
    const re = new RegExp(
      `create\\s+policy\\s+"deny_all_${tbl}"\\s+on\\s+public\\.${tbl}\\s+for\\s+all\\s+to\\s+public\\s+using\\s*\\(\\s*false\\s*\\)\\s+with\\s+check\\s*\\(\\s*false\\s*\\)`,
      'i',
    );
    assert.ok(re.test(sql), `policy deny_all_${tbl} tidak ditemukan`);
  }
});

/* ============================================================
   §9 Item 8 — kebijakan kegagalan audit disatukan (500)
   ============================================================ */

test('§9 admin-user-ops: audit gagal = 500 di semua aksi', () => {
  const ts = read('supabase/functions/admin-user-ops/index.ts');
  assert.match(ts, /KEBIJAKAN KEGAGALAN AUDIT/i, 'kebijakan audit harus didokumentasikan di admin-user-ops');
  assert.match(ts, /Promise<string \| null>/, 'logAdminAction harus mengembalikan error (string | null)');
  // Ketiga call site mengembalikan 500 bila audit gagal.
  const sites = (ts.match(/if \(auditError\) \{/g) || []).length;
  assert.equal(sites, 3, `harus ada 3 call site yang menangani auditError, ketemu ${sites}`);
  assert.match(ts, /Perubahan berhasil disimpan, tetapi pencatatan audit gagal/);
  assert.match(ts, /Tautan Telegram berhasil diputus, tetapi pencatatan audit gagal/);
  assert.match(ts, /Pencatatan audit gagal\. Akun belum dihapus\./);
});
