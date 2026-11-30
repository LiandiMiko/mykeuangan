// Sprint 1 — Hardening 2 RPC kategori (probe isolasi run 8, 1 Des 2026)
// Migrasi: supabase/migrations/20261201020000_sprint1_rpc_notfound_hardening.sql
// Dasar: ~/workspace/sprint1-c-evidence/probe-run8/matrix.md — akun B
// memanggil delete_category / rename_category_with_transactions dengan
// kategori milik akun A dan mendapat HTTP 204, padahal diharapkan error.
// Data A tidak berubah: bukan kebocoran, tapi sinyal API menyesatkan.
//
// Tes ini penjaga STATIS (pola atas teks SQL), bukan eksekusi SQL —
// mengikuti pola sprint1-db-hardening.test.js. Bukti eksekusi: deploy
// migrasi ke produksi + verifikasi live via pg_get_functiondef
// (dilakukan terpisah, lihat laporan tim ke parent).
//
// Aturan yang dikunci di sini:
//   §1 migrasi ada, timestamp unik dan lebih baru dari 20261130200000,
//      satu transaksi.
//   §2 delete_category EFEKTIF memeriksa keberadaan kategori milik caller
//      (perform ... for update) SEBELUM delete, dan me-raise
//      'Kategori tidak ditemukan.'; tetap SECURITY INVOKER; grant tetap.
//   §3 rename_category_with_transactions EFEKTIF memeriksa kategori lama
//      milik caller (dinormalisasi, seperti DML-nya) SEBELUM DML apa pun,
//      dan me-raise 'Kategori lama tidak ditemukan.'; tetap INVOKER.
//   §4 migrasi lama tidak diedit: definisi lama kedua fungsi tetap tanpa
//      pemeriksaan (perbaikan hanya di migrasi baru).
//   §5 RPC penulis lain dalam daftar probe run 8 SUDAH me-raise bila
//      target bukan milik caller (audit pola silent-204) —
//      transfer_between_wallets, create_asset_with_expense, top_up_asset,
//      liquidate_asset, contribute_to_goal, delete_wallet,
//      delete_wallet_checked (mendelegasikan ke delete_wallet),
//      rename_entity_with_transactions, restore_backup.
//   §6 penjaga gagal-keras (DO block) ada di migrasi.
//   §7 pemanggil aplikasi meneruskan error RPC ke UI (fail(error)).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MIG_DIR = 'supabase/migrations';
const MIG = '20261201020000_sprint1_rpc_notfound_hardening.sql';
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

// Badan EFEKTIF sebuah fungsi = definisi CREATE OR REPLACE terakhir di
// seluruh migrasi berurutan (dari `create or replace function` sampai
// penutup `$$;` pertama sesudahnya).
function lastFunctionBody(name) {
  let found = null;
  for (const { file, sql } of allMigrationsInOrder()) {
    const clean = stripSqlComments(sql);
    const re = new RegExp(
      `create\\s+or\\s+replace\\s+function\\s+public\\.${name}\\s*\\(`,
      'gi',
    );
    let m;
    while ((m = re.exec(clean))) {
      const end = clean.indexOf('$$;', m.index);
      assert.ok(end !== -1, `${file}: penutup $$; ${name} tidak ditemukan`);
      found = { file, body: clean.slice(m.index, end + 3) };
    }
  }
  assert.ok(found, `definisi ${name} tidak ditemukan di migrasi mana pun`);
  return found;
}

/* ============================================================
   §1 Migrasi ada, timestamp unik dan terbaru, satu transaksi
   ============================================================ */

test('§1 migrasi hardening RPC kategori ada dan timestamp-nya unik + terbaru', () => {
  assert.ok(fs.existsSync(MIG_PATH), `file migrasi ${MIG} tidak ada`);
  const files = migrationFiles();
  const stamps = files.map((f) => f.slice(0, 14));
  assert.equal(new Set(stamps).size, stamps.length, 'timestamp migrasi bertabrakan');
  assert.ok(stamps.includes('20261201020000'), 'timestamp 20261201020000 tidak ditemukan');
  assert.ok('20261201020000' > '20261130200000', 'timestamp harus lebih baru dari migrasi terakhir (20261130200000)');
  const sql = read(MIG_PATH);
  assert.match(sql, /^\s*--/m, 'migrasi harus diawali komentar konteks');
  assert.match(sql, /^\s*begin\s*;/im, 'migrasi harus diawali begin;');
  assert.match(sql, /commit\s*;\s*$/im, 'migrasi harus diakhiri commit;');
});

/* ============================================================
   §2 delete_category — cek keberadaan sebelum delete
   ============================================================ */

test('§2 delete_category efektif raise bila kategori bukan milik caller', () => {
  const { file, body } = lastFunctionBody('delete_category');
  assert.equal(file, MIG, `definisi terakhir delete_category harus di ${MIG}, bukan ${file}`);
  assert.match(body, /security\s+invoker/i, 'delete_category harus tetap SECURITY INVOKER');
  // Pemeriksaan keberadaan: perform ... for update atas categories milik
  // caller dengan predikat yang SAMA dengan DELETE-nya.
  const checkIdx = body.search(/perform\s+1\s+from\s+public\.categories/i);
  assert.ok(checkIdx !== -1, 'perform 1 from public.categories tidak ditemukan');
  const checkBlock = body.slice(checkIdx, body.indexOf('if not found', checkIdx));
  assert.match(checkBlock, /user_id\s*=\s*auth\.uid\(\)/i, 'cek harus membatasi user_id = auth.uid()');
  assert.match(checkBlock, /tipe\s*=\s*p_tipe/i, 'cek harus membatasi tipe = p_tipe');
  assert.match(checkBlock, /name\s*=\s*p_name/i, 'cek harus membatasi name = p_name');
  assert.match(checkBlock, /for\s+update/i, 'cek harus mengunci baris (for update)');
  // Raise tepat sesudah cek, SEBELUM delete.
  const raiseIdx = body.search(/raise\s+exception\s+'Kategori tidak ditemukan\.'/i);
  assert.ok(raiseIdx !== -1, "raise 'Kategori tidak ditemukan.' tidak ditemukan");
  assert.ok(raiseIdx > checkIdx, 'raise harus sesudah pemeriksaan');
  const deleteIdx = body.search(/delete\s+from\s+public\.categories/i);
  assert.ok(deleteIdx !== -1, 'DELETE categories tidak ditemukan');
  assert.ok(raiseIdx < deleteIdx, 'raise harus SEBELUM delete (bukan sesudah)');
  // Grant tetap: tanpa public/anon, authenticated boleh.
  const sql = stripSqlComments(read(MIG_PATH));
  assert.match(sql, /revoke\s+all\s+on\s+function\s+public\.delete_category\(text,\s*text\)\s+from\s+public,\s*anon/i);
  assert.match(sql, /grant\s+execute\s+on\s+function\s+public\.delete_category\(text,\s*text\)\s+to\s+authenticated/i);
});

/* ============================================================
   §3 rename_category_with_transactions — cek kategori lama
   ============================================================ */

test('§3 rename_category_with_transactions efektif raise bila kategori lama bukan milik caller', () => {
  const { file, body } = lastFunctionBody('rename_category_with_transactions');
  assert.equal(file, MIG, `definisi terakhir rename_category_with_transactions harus di ${MIG}, bukan ${file}`);
  assert.match(body, /security\s+invoker/i, 'rename_category_with_transactions harus tetap SECURITY INVOKER');
  // Pemeriksaan memakai normalisasi yang SAMA dengan DML-nya
  // (lower(btrim(name)) = lower(v_old)) — bukan perbandingan eksak.
  const checkIdx = body.search(/perform\s+1\s+from\s+public\.categories/i);
  assert.ok(checkIdx !== -1, 'perform 1 from public.categories tidak ditemukan');
  const checkBlock = body.slice(checkIdx, body.indexOf('if not found', checkIdx));
  assert.match(checkBlock, /user_id\s*=\s*auth\.uid\(\)/i, 'cek harus membatasi user_id = auth.uid()');
  assert.match(checkBlock, /tipe\s*=\s*p_tipe/i, 'cek harus membatasi tipe = p_tipe');
  assert.match(checkBlock, /lower\(btrim\(name\)\)\s*=\s*lower\(v_old\)/i, 'cek harus memakai lower(btrim(name)) = lower(v_old)');
  assert.match(checkBlock, /for\s+update/i, 'cek harus mengunci baris (for update)');
  // Raise tepat sesudah cek, SEBELUM DML pertama (insert kategori baru).
  const raiseIdx = body.search(/raise\s+exception\s+'Kategori lama tidak ditemukan\.'/i);
  assert.ok(raiseIdx !== -1, "raise 'Kategori lama tidak ditemukan.' tidak ditemukan");
  assert.ok(raiseIdx > checkIdx, 'raise harus sesudah pemeriksaan');
  const insertIdx = body.search(/insert\s+into\s+public\.categories/i);
  assert.ok(insertIdx !== -1, 'INSERT categories tidak ditemukan');
  assert.ok(raiseIdx < insertIdx, 'raise harus SEBELUM DML pertama');
  // Validasi lama tetap ada (nama wajib isi, maks 80 karakter).
  assert.match(body, /Nama kategori wajib diisi\./);
  assert.match(body, /Nama kategori maksimal 80 karakter\./);
  // Grant tetap.
  const sql = stripSqlComments(read(MIG_PATH));
  assert.match(sql, /revoke\s+all\s+on\s+function\s+public\.rename_category_with_transactions\(text,\s*text,\s*text\)\s+from\s+public,\s*anon/i);
  assert.match(sql, /grant\s+execute\s+on\s+function\s+public\.rename_category_with_transactions\(text,\s*text,\s*text\)\s+to\s+authenticated/i);
});

/* ============================================================
   §4 Migrasi lama tidak diedit
   ============================================================ */

test('§4 definisi lama kedua fungsi tetap tanpa pemeriksaan (perbaikan hanya di migrasi baru)', () => {
  const oldDelete = stripSqlComments(read(path.join(MIG_DIR, '20261118000000_comprehensive_upgrade.sql')));
  assert.ok(!/Kategori tidak ditemukan\./.test(oldDelete),
    '20261118000000 tidak boleh diedit: delete_category lama harus tetap tanpa raise');
  const oldRename = stripSqlComments(read(path.join(MIG_DIR, '20261125000000_normalize_categories_and_search.sql')));
  assert.ok(!/Kategori lama tidak ditemukan\./.test(oldRename),
    '20261125000000 tidak boleh diedit: rename lama harus tetap tanpa raise');
});

/* ============================================================
   §5 Audit pola silent-204: RPC penulis lain SUDAH me-raise
   ============================================================ */

// Pesan not-found tiap RPC (badan EFEKTIF terakhir). delete_wallet_checked
// tidak punya raise sendiri — ia mendelegasikan ke delete_wallet.
// create_asset_with_expense tidak me-raise langsung: ia memanggil helper
// wallet_balance_locked() yang me-raise 'Wallet not found' bila dompet
// bukan milik caller (bukti live: matriks run 8 -> HTTP 400 Wallet not found).
const ALREADY_RAISES = [
  { name: 'transfer_between_wallets', msg: 'tidak ditemukan atau bukan milik Anda' },
  { name: 'create_asset_with_expense', msg: 'Wallet not found', via: 'wallet_balance_locked' },
  { name: 'top_up_asset', msg: 'Asset not found' },
  { name: 'liquidate_asset', msg: 'Aset tidak ditemukan' },
  { name: 'contribute_to_goal', msg: 'Target keuangan tidak ditemukan' },
  { name: 'delete_wallet', msg: 'Dompet tidak ditemukan' },
  { name: 'rename_entity_with_transactions', msg: 'Entity not found' },
  { name: 'restore_backup', msg: 'Dompet tidak ditemukan' },
];

test('§5 RPC penulis lain dalam daftar probe run 8 sudah me-raise bila target bukan milik caller', () => {
  for (const { name, msg, via } of ALREADY_RAISES) {
    const { file, body } = lastFunctionBody(name);
    if (via) {
      assert.ok(body.includes(via),
        `${name} (terakhir di ${file}): harus memanggil helper ${via} — bila tidak, pola silent-204 juga ada di sini`);
      const helper = lastFunctionBody(via);
      assert.ok(helper.body.includes(msg),
        `${via} (terakhir di ${helper.file}): helper harus me-raise '${msg}'`);
      continue;
    }
    assert.ok(body.includes(msg),
      `${name} (terakhir di ${file}): badan efektif harus me-raise '${msg}' — bila tidak, pola silent-204 juga ada di sini`);
  }
});

test('§5b delete_wallet_checked mendelegasikan ke delete_wallet (yang me-raise)', () => {
  const { body } = lastFunctionBody('delete_wallet_checked');
  assert.match(body, /perform\s+public\.delete_wallet\s*\(\s*p_wallet_id\s*\)/i,
    'delete_wallet_checked harus mendelegasikan hapus ke delete_wallet');
});

/* ============================================================
   §6 Penjaga gagal-keras di migrasi
   ============================================================ */

test('§6 migrasi punya penjaga: kedua fungsi mengandung raise + tetap invoker', () => {
  const sql = stripSqlComments(read(MIG_PATH));
  assert.match(sql, /to_regprocedure\('public\.delete_category\(text,\s*text\)'\)/i,
    'penjaga harus memakai to_regprocedure untuk delete_category (bukan to_regproc)');
  assert.match(sql, /to_regprocedure\('public\.rename_category_with_transactions\(text,\s*text,\s*text\)'\)/i,
    'penjaga harus memakai to_regprocedure untuk rename_category_with_transactions');
  assert.match(sql, /v_body\s+not\s+like\s+'%Kategori tidak ditemukan\.%'/i);
  assert.match(sql, /v_body\s+not\s+like\s+'%Kategori lama tidak ditemukan\.%'/i);
  assert.match(sql, /prosecdef/i, 'penjaga harus memeriksa prosecdef (tetap invoker)');
});

/* ============================================================
   §7 Pemanggil aplikasi meneruskan error RPC ke UI
   ============================================================ */

test('§7 api_renameCategory / api_deleteCategory meneruskan error RPC (fail(error))', () => {
  const js = read('web/supabase-records.js');
  const renameCall = js.slice(js.indexOf("sb.rpc('rename_category_with_transactions'"));
  assert.match(renameCall.slice(0, 200), /fail\(error\)/, 'rename harus fail(error) sesudah rpc');
  const deleteCall = js.slice(js.indexOf("sb.rpc('delete_category'"));
  assert.match(deleteCall.slice(0, 200), /fail\(error\)/, 'delete harus fail(error) sesudah rpc');
});
