// Hotfix Bug #4 (2026-11-29) — hapus akun GAGAL untuk user yang punya
// >= 1 aset (dan, pola sama, >= 1 financial goal).
//
// Bukti live (A/B akun demo, tim tes 2026-11-29): user demo dengan
// 1 aset Emas -> hapus akun "Database error deleting user"; hapus
// aset via REST (204) -> percobaan hapus akun yang sama BERHASIL
// (0 baris di 7 tabel). Akar masalah (kode + pola FK/trigger):
//   DELETE FROM auth.users
//     -> ON DELETE CASCADE menghapus baris public.assets /
//        public.financial_goals
//     -> trigger AFTER DELETE trg_asset_value_history /
//        trg_financial_goal_history menyisipkan baris riwayat
//        dengan user_id = OLD.user_id
//     -> FK asset_value_history_user_id_fkey /
//        financial_goal_history_user_id_fkey (ON DELETE CASCADE)
//        tidak menemukan lagi baris auth.users itu (sudah dihapus
//        duluan dalam statement yang sama) -> FK violation ->
//        seluruh DELETE FROM auth.users di-rollback.
// Perbaikan (migrasi 20261129030000): guard di awal KEDUA fungsi
// trigger — bila TG_OP = 'DELETE' dan baris auth.users sudah tidak
// ada, langsung `return old` tanpa menyisipkan riwayat. Baris
// riwayat itu pun toh ikut terhapus via CASCADE bersama usernya,
// jadi tidak ada data yang hilang; hapus/ubah aset atau goal biasa
// (user masih ada) tetap mencatat riwayat seperti sebelumnya.
// Guard di trigger menutup SEMUA pemanggil auth.admin.deleteUser
// sekaligus (delete-account, account-cleanup, admin-user-ops).
//
// Catatan jujur: tes di bawah adalah penjaga statis (pola atas teks
// SQL + pemindaian skema repo), bukan eksekusi SQL — tidak ada
// Postgres live di lingkungan ini. Bukti eksekusi ada di skrip probe
// scripts/probe-hotfix-bug4-delete.sql (dijalankan terpusat melawan
// produksi: bukti rollback DELETE FROM auth.users atas user demo
// + aset + goal, lalu hapus sungguhan via delete-account).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MIG_DIR = 'supabase/migrations';
const NEW_MIG = 'supabase/migrations/20261129030000_hotfix_history_triggers_delete.sql';
const OLD_MIG = 'supabase/migrations/20261128040000_wave3_database.sql';
const PROBE = 'scripts/probe-hotfix-bug4-delete.sql';

const GUARD_RE =
  /if tg_op = 'DELETE'\s+and not exists \(select 1 from auth\.users where id = old\.user_id\) then\s+return old;\s+end if;/;

// Ambil SEMUA definisi `create or replace function public.<name>(`
// dari satu berkas, berurutan.
function fnBodies(sql, name) {
  const bodies = [];
  const headRe = new RegExp(
    `create\\s+or\\s+replace\\s+function\\s+public\\.${name}\\s*\\(`, 'gi');
  let m;
  while ((m = headRe.exec(sql))) {
    const open = sql.indexOf('$$', headRe.lastIndex);
    const close = sql.indexOf('$$;', open + 2);
    assert.ok(open !== -1 && close !== -1, `body delimiters for ${name} not found`);
    bodies.push(sql.slice(m.index, close + 3));
    headRe.lastIndex = close + 3;
  }
  return bodies;
}

// Definisi EFEKTIF satu fungsi: CREATE OR REPLACE terakhir di antara
// semua migrasi, diurutkan berdasarkan nama berkas (urutan penerapan).
function effectiveFnBody(name) {
  const files = fs.readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql')).sort();
  let last = null;
  let lastFile = null;
  for (const f of files) {
    const bodies = fnBodies(fs.readFileSync(path.join(MIG_DIR, f), 'utf8'), name);
    if (bodies.length > 0) {
      last = bodies[bodies.length - 1];
      lastFile = f;
    }
  }
  assert.ok(last, `function ${name} tidak ditemukan di migrasi mana pun`);
  return { body: last, file: lastFile };
}

function stripSqlComments(sql) {
  return sql
    .replace(/--[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
}

/* ============================================================
   §1 Guard DELETE ada di definisi EFEKTIF kedua fungsi trigger
   ============================================================ */

test('§1 guard Bug #4: definisi efektif record_asset_value_change() melewati insert saat user sudah tidak ada (DELETE saja)', () => {
  const { body, file } = effectiveFnBody('record_asset_value_change');
  assert.equal(file, '20261129030000_hotfix_history_triggers_delete.sql',
    'definisi efektif harus berasal dari migrasi hotfix Bug #4, bukan migrasi lama');
  assert.match(body, GUARD_RE, 'guard DELETE + NOT EXISTS auth.users + RETURN OLD harus ada');
  assert.match(body, /security definer/);
  assert.match(body, /set search_path = public/);
  // Guard harus di AWAL fungsi (sebelum logika skip/insert), bukan
  // di akhir — kalau tidak, insert sudah terlanjur dieksekusi.
  const guardAt = body.search(GUARD_RE);
  const insertAt = body.search(/insert into public\.asset_value_history/);
  assert.ok(guardAt !== -1 && insertAt !== -1 && guardAt < insertAt,
    'guard harus muncul sebelum INSERT ke asset_value_history');
});

test('§1 guard Bug #4: definisi efektif record_financial_goal_change() punya guard yang sama', () => {
  const { body, file } = effectiveFnBody('record_financial_goal_change');
  assert.equal(file, '20261129030000_hotfix_history_triggers_delete.sql',
    'definisi efektif harus berasal dari migrasi hotfix Bug #4, bukan migrasi lama');
  assert.match(body, GUARD_RE, 'guard DELETE + NOT EXISTS auth.users + RETURN OLD harus ada');
  assert.match(body, /security definer/);
  assert.match(body, /set search_path = public/);
  const guardAt = body.search(GUARD_RE);
  const insertAt = body.search(/insert into public\.financial_goal_history/);
  assert.ok(guardAt !== -1 && insertAt !== -1 && guardAt < insertAt,
    'guard harus muncul sebelum INSERT ke financial_goal_history');
});

test('§1 guard Bug #4: migrasi LAMA 20261128040000 tidak boleh mengandung guard (perbaikan hanya di migrasi baru)', () => {
  const old = fs.readFileSync(OLD_MIG, 'utf8');
  assert.doesNotMatch(old, /not exists \(select 1 from auth\.users where id = old\.user_id\)/,
    'migrasi lama tidak boleh diedit — guard hanya di 20261129030000');
  // ...dan definisi lamanya memang masih rentan (insert tanpa guard):
  // inilah yang membuat bug ini nyata di produksi sebelum hotfix.
  const bodies = fnBodies(old, 'record_asset_value_change');
  assert.equal(bodies.length, 1);
  assert.match(bodies[0], /insert into public\.asset_value_history/);
});

/* ============================================================
   §2 Perilaku normal TIDAK berubah: hapus/ubah saat user masih
   ada tetap mencatat riwayat; trigger & skip-setting utuh
   ============================================================ */

test('§2 perilaku normal: hapus aset biasa (user masih ada) TETAP mencatat riwayat', () => {
  const { body } = effectiveFnBody('record_asset_value_change');
  // Guard hanya aktif bila user TIDAK ada (NOT EXISTS) — bila user
  // masih ada, alur jatuh ke INSERT di bawah seperti sebelumnya.
  assert.match(body, /insert into public\.asset_value_history \(/);
  assert.match(body, /coalesce\(new\.user_id, old\.user_id\)/);
  assert.match(body, /case when tg_op = 'DELETE' then null else new\.quantity end/);
  // Jalur skip RPC (§5 Wave 3) masih utuh setelah guard.
  assert.match(body, /app\.asset_history_skip/);
  // UPDATE tanpa perubahan nilai tetap tidak dicatat.
  assert.match(body, /is not distinct from new\.quantity/);
  assert.match(body, /is not distinct from new\.buy_price/);
  assert.match(body, /is not distinct from new\.value/);
  // Validasi sumber masih utuh.
  assert.match(body, /v_source not in \('purchase', 'top_up', 'liquidate', 'price_refresh', 'manual', 'goal'\)/);
});

test('§2 perilaku normal: ubah/hapus goal biasa (user masih ada) TETAP mencatat riwayat', () => {
  const { body } = effectiveFnBody('record_financial_goal_change');
  assert.match(body, /insert into public\.financial_goal_history \(/);
  assert.match(body, /coalesce\(new\.user_id, old\.user_id\)/);
  assert.match(body, /case when tg_op = 'DELETE' then null else new\.target_amount end/);
  assert.match(body, /app\.goal_history_skip/);
  assert.match(body, /is not distinct from new\.target_amount/);
  assert.match(body, /is not distinct from new\.current_amount/);
  assert.match(body, /v_source not in \('goal', 'manual'\)/);
});

test('§2 trigger riwayat tidak diubah: definisi trigger tetap AFTER INSERT/UPDATE/DELETE (aset) dan AFTER UPDATE/DELETE (goal)', () => {
  const newMig = fs.readFileSync(NEW_MIG, 'utf8');
  // Migrasi hotfix tidak menyentuh trigger sama sekali (CREATE OR
  // REPLACE FUNCTION saja) — trigger lama tetap terikat ke fungsi.
  assert.doesNotMatch(newMig, /create trigger/i, 'migrasi hotfix tidak boleh membuat ulang trigger');
  assert.doesNotMatch(newMig, /drop trigger/i, 'migrasi hotfix tidak boleh menghapus trigger');
  const old = fs.readFileSync(OLD_MIG, 'utf8');
  assert.match(old,
    /create trigger trg_asset_value_history\s+after insert or update or delete on public\.assets/);
  assert.match(old,
    /create trigger trg_financial_goal_history\s+after update or delete on public\.financial_goals/);
  // Grants fungsi tetap seperti semula.
  assert.match(newMig, /grant execute on function public\.record_asset_value_change\(\) to authenticated, service_role/);
  assert.match(newMig, /grant execute on function public\.record_financial_goal_change\(\) to authenticated, service_role/);
});

/* ============================================================
   §3 Verifikasi FK ke auth.users dari sumber repo: tidak ada FK
   pemblokir (NO ACTION / RESTRICT) — semua CASCADE atau SET NULL
   ============================================================ */

test('§3 FK ke auth.users: semua definisi di repo adalah CASCADE atau SET NULL (tidak ada yang memblokir DELETE)', () => {
  const files = fs.readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql')).sort();
  const sqlFiles = files.map((f) => path.join(MIG_DIR, f));
  sqlFiles.push('db/schema.sql', 'db/002_wallets.sql');
  const fkRe = /references\s+auth\.users\s*\(id\)\s*(on\s+delete\s+(?:no\s+action|set\s+default|set\s+null|cascade|restrict))?/gi;
  const found = [];
  for (const file of sqlFiles) {
    const sql = stripSqlComments(fs.readFileSync(file, 'utf8'));
    let m;
    while ((m = fkRe.exec(sql))) {
      const action = (m[1] || '').toLowerCase().replace(/\s+/g, ' ').trim();
      const preceding = sql.slice(Math.max(0, m.index - 150), m.index);
      const name = /add\s+constraint\s+(\w+)\s+foreign\s+key\s*\([^)]*\)\s*$/i.exec(preceding)?.[1]
        || /(\w+)\s+uuid\s*$/i.exec(preceding)?.[1];
      found.push({ file, action, name });
      assert.ok(
        action === 'on delete cascade' || action === 'on delete set null',
        `${file}: FK ke auth.users dengan aksi "${action}" akan MEMBLOKIR delete user (harus CASCADE atau SET NULL)`,
      );
      assert.doesNotMatch(action, /no action|restrict/,
        `${file}: FK ke auth.users tidak boleh NO ACTION/RESTRICT`);
    }
  }
  assert.ok(found.length > 0, 'harus menemukan FK ke auth.users di repo');
  // Hanya relasi atribusi audit dan ledger bersama yang sengaja
  // dipertahankan tanpa tautan akun. Jangan izinkan SET NULL di tabel lain.
  const setNull = found.filter((f) => f.action.startsWith('on delete set null'));
  assert.deepEqual(
    setNull.map((f) => [f.file.replace(/\\/g, '/').split('/').at(-1), f.name]),
    [
      ['20261125120000_admin_audit_and_telegram_unlink.sql', 'actor_user_id'],
      ['20261205160400_workspace_ledger_lifecycle.sql', 'workspaces_owner_id_fkey'],
      ['20261205160400_workspace_ledger_lifecycle.sql', 'workspace_transactions_created_by_fkey'],
      ['20261205160400_workspace_ledger_lifecycle.sql', 'workspace_invites_used_by_fkey']
    ],
    'SET NULL dibatasi pada kolom atribusi yang diizinkan',
  );
  // Batasan jujur: hitungan live tim tes adalah 31 FK dengan 2 SET
  // NULL — angka itu berasal dari katalog produksi (pg_constraint),
  // BUKAN dari berkas repo: sebagian FK live tidak didefinisikan
  // di migrasi repo (mis. dibuat di luar migrasi / skema auth).
  // Dari repo hanya bisa dibuktikan: TIDAK ADA FK pemblokir di
  // semua definisi yang ada di repo. Hitungan live 31/2 diverifikasi
  // ulang oleh skrip probe (§5) melawan katalog produksi.
});

test('§3 FK pemblokir lain: semua FK ke public.profiles melepas referensi saat penghapusan (profiles ikut terhapus via auth.users)', () => {
  const files = fs.readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql')).sort();
  let refs = 0;
  for (const f of files) {
    const sql = stripSqlComments(fs.readFileSync(path.join(MIG_DIR, f), 'utf8'));
    const hits = sql.match(/references\s+public\.profiles\s*\([^)]*\)[^,;\n]*/gi) || [];
    refs += hits.length;
    for (const h of hits) {
      assert.doesNotMatch(h.toLowerCase(), /no action|restrict/,
        `${f}: FK ke profiles "${h}" akan memblokir cascade dari auth.users`);
    }
  }
  assert.equal(refs, 2, 'dua FK permintaan aktivasi, tanpa FK pemblokir');
  const requests = fs.readFileSync(path.join(MIG_DIR,'20261228160000_dormancy.sql'),'utf8');
  assert.match(requests,/user_id uuid not null references public\.profiles\(id\) on delete cascade/i);
  assert.match(requests,/decided_by uuid references public\.profiles\(id\) on delete set null/i);
});

/* ============================================================
   §4 Tidak ada trigger DELETE lain yang menyisipkan baris
   ber-FK ke auth.users (satu-satunya jalur gagal adalah dua
   fungsi riwayat di atas — keduanya sudah diperbaiki)
   ============================================================ */

test('§4 trigger DELETE hanya menulis riwayat atau antrean struk tanpa FK pengguna', () => {
  const files = fs.readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql')).sort();
  const all = files.map((f) => fs.readFileSync(path.join(MIG_DIR, f), 'utf8')).join('\n');
  // Semua CREATE TRIGGER literal di repo (BEFORE + AFTER; trigger
  // bump_version_trigger dibuat dinamis via format() di migrasi
  // optimistic locking dan hanya BEFORE UPDATE, jadi di luar
  // jangkauan pola ini — dicatat, bukan diabaikan).
  const triggers = [...all.matchAll(/create trigger\s+(\w+)\s+(before|after)\s+([a-z\s]+?)\s+on\s+(?:public\.)?(\w+)/gi)]
    .map((m) => ({ name: m[1], timing: m[2].toLowerCase(), ops: m[3].trim(), table: m[4] }));
  const deleteTriggers = [...new Set(triggers
    .filter((t) => t.timing === 'after' && /\bdelete\b/.test(t.ops))
    .map((t) => t.name))].sort();
  assert.deepEqual(
    deleteTriggers,
    // Audit 10 Des 2026 Kritis 1: dua trigger sentuh-aktivitas ikut
    // AFTER DELETE di transactions/transfers, tapi fungsinya hanya
    // UPDATE profiles.last_activity_at (tanpa INSERT baris ber-FK
    // user_id), jadi bukan jalur gagal cascade yang dijaga tes ini.
    ['transaction_attachments_queue_purge', 'trg_asset_value_history', 'trg_financial_goal_history', 'trg_transactions_touch_activity', 'trg_transfers_touch_activity'],
    'trigger AFTER DELETE di repo harus tepat 5 (2 riwayat, 2 sentuh-aktivitas, 1 antrean struk)',
  );
  // Antrean harus tetap bisa diisi saat akun induk dihapus lewat cascade.
  const queue = all.match(/create table if not exists public\.receipt_purge_queue\s*\(([\s\S]*?)\);/i);
  assert.ok(queue);
  assert.doesNotMatch(queue[1], /references|foreign key/i);
  assert.doesNotMatch(all, /alter table (?:public\.)?receipt_purge_queue\b[^;]*(?:references|foreign key)/i);
  const purge = effectiveFnBody('queue_receipt_purge').body;
  assert.deepEqual([...purge.matchAll(/insert into\s+([\w.]+)/gi)].map((m) => m[1]), ['public.receipt_purge_queue']);
  // trg_prevent_admin_lockout (BEFORE DELETE di profiles) hanya
  // melempar bila menghapus admin aktif TERAKHIR — bukan pemblokir
  // hapus akun biasa (bukti A/B: setelah aset dihapus, hapus akun
  // demo yang sama BERHASIL, padahal trigger ini tetap aktif).
  const lockout = effectiveFnBody('prevent_admin_lockout').body;
  assert.match(lockout, /if old\.role = 'admin' and old\.status = 'active' then/);
  assert.doesNotMatch(lockout, /insert into/i, 'prevent_admin_lockout tidak menyisipkan baris apa pun');
  // BEFORE DELETE lainnya: trg_admin_audit_logs_append_only hanya
  // MENOLAK update/delete di tabel audit itu sendiri (bukan
  // menyisipkan baris ber-FK ke auth.users). (trg_prevent_admin_
  // lockout didefinisikan 2x di repo — 18000000 lalu 040000 —
  // jadi dedupe nama.)
  const beforeDelete = [...new Set(triggers
    .filter((t) => t.timing === 'before' && /\bdelete\b/.test(t.ops))
    .map((t) => t.name))].sort();
  assert.deepEqual(beforeDelete,
    ['trg_admin_audit_logs_append_only', 'trg_prevent_admin_lockout'],
    'trigger BEFORE DELETE di repo harus tepat 2 (audit append-only + lockout admin)');
  const auditGuard = effectiveFnBody('prevent_admin_audit_logs_mutation').body;
  assert.doesNotMatch(auditGuard, /insert into/i, 'audit append-only guard tidak menyisipkan baris apa pun');
  // Trigger BEFORE INSERT audit (hash chain) hanya berjalan saat
  // baris audit dibuat, bukan saat user dihapus.
  assert.ok(triggers.some((t) => t.name === 'trg_admin_audit_logs_hash_chain' && t.timing === 'before'));
  assert.ok(triggers.some((t) => t.name === 'trg_admin_audit_logs_append_only' && t.timing === 'before'));
});

/* ============================================================
   §5 Higiene migrasi + skrip probe live
   ============================================================ */

test('§5 higiene migrasi hotfix: satu transaksi, idempotent, tidak menyentuh migrasi lama', () => {
  const sql = fs.readFileSync(NEW_MIG, 'utf8');
  assert.match(sql, /^begin;/m, 'migrasi harus dibuka begin;');
  assert.match(sql, /commit;\s*$/, 'migrasi harus ditutup commit;');
  assert.doesNotMatch(sql, /create table/i, 'migrasi hotfix tidak membuat tabel baru');
  assert.doesNotMatch(sql, /alter table/i, 'migrasi hotfix tidak mengubah tabel');
  // Verifikasi fail-closed di dalam migrasi (§3): definisi efektif
  // harus memuat guard, trigger harus ada — bila tidak, rollback.
  assert.match(sql, /pg_get_functiondef\('public\.record_asset_value_change\(\)'::regprocedure\)/);
  assert.match(sql, /pg_get_functiondef\('public\.record_financial_goal_change\(\)'::regprocedure\)/);
  assert.match(sql, /raise exception 'hotfix-bug4: guard DELETE hilang dari record_asset_value_change\(\)'/);
  assert.match(sql, /raise exception 'hotfix-bug4: guard DELETE hilang dari record_financial_goal_change\(\)'/);
  assert.match(sql, /raise exception 'hotfix-bug4: trigger trg_asset_value_history hilang'/);
  assert.match(sql, /raise exception 'hotfix-bug4: trigger trg_financial_goal_history hilang'/);
  // Nama berkas mengikuti urutan migrasi (tidak bertabrakan dengan
  // yang ada di origin/main: terakhir 20261201020000 sejak hardening
  // RPC kategori (sebelumnya 20261130200000 sejak Sprint 1 integrasi,
  // sebelumnya 20261130180000 sejak Sprint 1 item 6);
  // hotfix ini tetap file sebelum yang terakhir).
  const files = fs.readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql')).sort();
  assert.ok(files.includes('20261201020000_sprint1_rpc_notfound_hardening.sql'));
  assert.ok(files.indexOf('20261129030000_hotfix_history_triggers_delete.sql') < files.indexOf('20261201020000_sprint1_rpc_notfound_hardening.sql'));
  assert.equal(new Set(files.map(f => f.slice(0, 14))).size, files.length, 'duplicate migration timestamp');
  assert.ok(files.includes('20261129030000_hotfix_history_triggers_delete.sql'));
  assert.ok(!files.includes('20261129030000_hotfix_history_triggers_delete.sql~'));
});

test('§5 skrip probe live ada dan memuat langkah verifikasi yang benar', () => {
  assert.ok(fs.existsSync(PROBE), 'scripts/probe-hotfix-bug4-delete.sql harus ada');
  const probe = fs.readFileSync(PROBE, 'utf8');
  // §0 katalog FK live (angka 31 + 2 SET NULL tim tes dicek ulang).
  assert.match(probe, /confrelid = 'auth\.users'::regclass/);
  assert.match(probe, /confdeltype in \('a', 'r'\)/);
  // §1 guard efektif di definisi fungsi live.
  assert.match(probe, /pg_get_functiondef\('public\.record_asset_value_change\(\)'::regprocedure\)/);
  assert.match(probe, /pg_get_functiondef\('public\.record_financial_goal_change\(\)'::regprocedure\)/);
  // §2 bukti rollback: DELETE user demo + aset + goal, hitung 0 baris.
  assert.match(probe, /DELETE FROM auth\.users/);
  assert.match(probe, /asset_value_history/);
  assert.match(probe, /financial_goal_history/);
  // Fail-closed: probe menolak user yang emailnya bukan demo/test.
  assert.match(probe, /demo|test/i);
  assert.match(probe, /raise exception/i);
});
