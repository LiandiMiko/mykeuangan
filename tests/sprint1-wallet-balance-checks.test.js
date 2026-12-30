// Sprint 1 — item 6: cek saldo dompet di RPC pengeluaran aset/goal.
//
// LUBANG (VERIFIKASI-SPRINT1.md §6): create_asset_with_expense,
// top_up_asset, dan contribute_to_goal hanya memeriksa dompet dengan
// `FOR KEY SHARE` dan TIDAK PERNAH memeriksa saldo — dua operasi
// paralel atas dompet yang sama bisa sama-sama lolos dan membuat saldo
// turunan NEGATIF. restore_backup memeriksa saldo tanpa lock.
// Perbaikan di migrasi 20261130180000_sprint1_wallet_balance_checks.sql:
// helper wallet_balance_locked() (lock FOR UPDATE + saldo turunan
// rumus transfer) dipakai ketiga RPC sebelum mutasi; liquidate naik
// ke FOR UPDATE; restore mengunci semua dompet di depan.
//
// Tes ini adalah penjaga STATIS (pola atas teks SQL definisi EFEKTIF —
// CREATE OR REPLACE terakhir per nama fungsi, sesuai urutan migrasi),
// mengikuti pola tests/hotfix-p0-ambiguous-id.test.js. Bukti eksekusi
// (dua RPC paralel, hanya satu lolos, saldo tidak pernah negatif)
// ada di scripts/probe-sprint1-balance-checks.mjs yang dijalankan
// melawan produksi sesudah migrasi diterapkan (lihat PR body).
//
// Catatan: komentar SQL ikut dihapus dulu sebelum pemeriksaan, karena
// komentar migrasi baru menyebut "FOR KEY SHARE" / nama fungsi lain
// dalam prosa — yang dilarang adalah KODE-nya, bukan komentarnya.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MIG_DIR = 'supabase/migrations';
const NEW_MIG = '20261130180000_sprint1_wallet_balance_checks.sql';

function stripSqlComments(sql) {
  return sql
    .replace(/--[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
}

// Ambil definisi EFEKTIF setiap fungsi: migrasi diterapkan berurutan
// berdasarkan nama file; CREATE OR REPLACE terakhir untuk satu nama
// fungsi adalah yang berjalan di produksi.
function effectiveDefinitions() {
  const files = fs.readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql')).sort();
  const defs = new Map(); // name -> { file, body }
  const re = /create or replace function public\.([a-z_0-9]+)\s*\(/gi;
  for (const file of files) {
    const sql = fs.readFileSync(path.join(MIG_DIR, file), 'utf8');
    let m;
    while ((m = re.exec(sql)) !== null) {
      const name = m[1];
      const opening = /\bas\s+(\$[a-z_0-9]*\$)/gi;
      opening.lastIndex = re.lastIndex;
      const start = opening.exec(sql);
      assert.ok(start, `${file}: pembuka badan ${name} tidak ditemukan`);
      // Penutup dapat sebaris dengan END atau berada di baris berikutnya.
      const end = sql.indexOf(start[1], opening.lastIndex);
      assert.ok(end >= opening.lastIndex, `${file}: penutup badan ${name} tidak ditemukan`);
      const tail = /^\s*;/.exec(sql.slice(end + start[1].length));
      assert.ok(tail, `${file}: titik koma setelah badan ${name} tidak ditemukan`);
      re.lastIndex = end + start[1].length + tail[0].length;
      defs.set(name, { file, body: sql.slice(m.index, re.lastIndex) });
    }
  }
  return defs;
}

const defs = effectiveDefinitions();
const newMigSql = fs.readFileSync(path.join(MIG_DIR, NEW_MIG), 'utf8');
const newMigCode = stripSqlComments(newMigSql);

function eff(name) {
  const d = defs.get(name);
  assert.ok(d, `fungsi ${name} tidak ditemukan di migrasi mana pun`);
  return d;
}

function codeOf(name) {
  return stripSqlComments(eff(name).body);
}

// Posisi kemunculan pertama pola di kode (tanpa komentar); -1 bila tidak ada.
function pos(code, pattern) {
  return code.search(pattern);
}

/* ============================================================
   §0 Migrasi baru: penomoran + struktur
   ============================================================ */

test('§0 migrasi baru: timestamp sesudah 20261130010000, unik, satu transaksi', () => {
  const files = fs.readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql')).sort();
  const stamps = files.map((f) => f.slice(0, 14));
  assert.ok(newMigSql.length > 1000, 'migrasi baru kosong / terlalu pendek');
  assert.ok(stamps.filter((s) => s === '20261130180000').length === 1, 'timestamp 20261130180000 tabrakan dengan migrasi lain');
  assert.ok('20261130180000' > '20261130010000', 'timestamp harus sesudah migrasi terakhir origin/main (20261130010000_cron_health_admin)');
  assert.strictEqual((newMigCode.match(/^begin;$/gm) || []).length, 1, 'harus tepat satu begin;');
  assert.strictEqual((newMigCode.match(/^commit;$/gm) || []).length, 1, 'harus tepat satu commit;');
  assert.ok((newMigCode.match(/\$\$/g) || []).length % 2 === 0, 'delimiter $$ tidak berpasangan');
});

/* ============================================================
   §1 Helper wallet_balance_locked()
   ============================================================ */

test('§1 helper: ada di migrasi baru, kunci FOR UPDATE + cek milik + rumus saldo transfer', () => {
  assert.ok(newMigCode.includes('create or replace function public.wallet_balance_locked(p_wallet_id uuid)'),
    'helper wallet_balance_locked tidak ada di migrasi baru');
  assert.ok(/from public\.wallets as w\s+where w\.id = p_wallet_id and w\.user_id = v_uid\s+for update/i.test(newMigCode),
    'helper harus mengunci baris dompet FOR UPDATE + cek kepemilikan (user_id = auth.uid())');
  assert.ok(newMigCode.includes('raise exception \'Wallet not found\''), 'helper harus me-raise bila dompet tidak ada / bukan milik pemanggil');
  // Rumus saldo turunan: opening_balance + transaksi (Piutang/Utang) + transfer.
  for (const frag of [
    'coalesce(w.opening_balance, 0)',
    "t.kategori ilike 'piutang%'",
    "t.kategori ilike 'utang%'",
    'coalesce(t.wallet_id, v_default_wallet_id) = p_wallet_id',
    'when x.to_wallet = p_wallet_id then x.nominal',
    'when x.from_wallet = p_wallet_id then -(x.nominal + x.fee)',
  ]) {
    assert.ok(newMigCode.includes(frag), `helper kehilangan fragmen rumus saldo: ${frag}`);
  }
  // Grant: hanya authenticated (bukan public/anon).
  assert.ok(/revoke all on function public\.wallet_balance_locked\(uuid\) from public, anon/i.test(newMigCode), 'helper harus revoke public, anon');
  assert.ok(/grant execute on function public\.wallet_balance_locked\(uuid\) to authenticated/i.test(newMigCode), 'helper harus grant authenticated');
});

test('§1 helper: all effective wallet writers delegate to the same balance formula', () => {
  const common = codeOf('wallet_balance_amount');
  for (const fragment of ["t.kategori ilike 'piutang%'", "t.kategori ilike 'utang%'", 'x.nominal+x.fee', 'w.opening_balance']) assert.ok(common.includes(fragment));
  assert.match(codeOf('wallet_balance_locked'), /wallet_balance_amount\(v_uid,p_wallet_id\)/i);
  assert.match(codeOf('transfer_between_wallets'), /wallet_balance_amount\(v_uid,p_from\)/i);
  assert.match(codeOf('validate_new_transfer_balance'), /wallet_balance_amount\(new.user_id,new.from_wallet\)/i);
  assert.match(codeOf('wallet_balance_locked'), /for update/i);
});

/* ============================================================
   §2 create_asset_with_expense — kunci + cek saldo sebelum mutasi
   ============================================================ */

test('§2 beli aset: kunci + cek saldo SEBELUM insert aset/transaksi; tanpa FOR KEY SHARE', () => {
  assert.strictEqual(eff('create_asset_with_expense').file, '20261201070000_financial_rpc_active_account.sql', 'definisi efektif beli aset harus dari migrasi baru');
  const code = codeOf('create_asset_with_expense');
  assert.ok(code.includes('select public.wallet_balance_locked(p_wallet_id) into v_balance'),
    'beli aset harus memanggil helper lock+saldo');
  assert.ok(code.includes("raise exception 'Saldo dompet tidak mencukupi untuk pembelian aset ini.'"),
    'beli aset harus menolak bila saldo < purchase_amount');
  assert.ok(pos(code, /wallet_balance_locked/) < pos(code, /insert into public\.assets/),
    'cek saldo harus SEBELUM insert aset');
  assert.ok(pos(code, /wallet_balance_locked/) < pos(code, /insert into public\.transactions/),
    'cek saldo harus SEBELUM insert transaksi pengeluaran');
  assert.ok(!/for key share/i.test(code), 'beli aset masih memakai FOR KEY SHARE pada dompet');
  assert.ok(code.includes('on conflict on constraint categories_user_id_tipe_name_uniq'),
    'regresi hotfix #2: ON CONFLICT ON CONSTRAINT wajib dipertahankan');
  assert.ok(code.includes('Quantity dan harga beli aset tidak boleh negatif.'),
    'guard negatif S13 wajib dipertahankan');
});

/* ============================================================
   §3 top_up_asset — kunci + cek saldo di depan
   ============================================================ */

test('§3 top-up: kunci + cek saldo SEBELUM update aset; tanpa FOR KEY SHARE', () => {
  assert.strictEqual(eff('top_up_asset').file, '20261201130000_financial_balance_precision.sql', 'definisi efektif top-up harus dari migrasi baru');
  const code = codeOf('top_up_asset');
  assert.ok(code.includes('select public.wallet_balance_locked(p_wallet_id) into v_balance'),
    'top-up harus memanggil helper lock+saldo');
  assert.ok(code.includes("raise exception 'Saldo dompet tidak mencukupi untuk top-up aset ini.'"),
    'top-up harus menolak bila saldo < p_amount');
  assert.ok(pos(code, /wallet_balance_locked/) < pos(code, /update public\.assets/),
    'cek saldo harus SEBELUM update aset');
  assert.ok(pos(code, /wallet_balance_locked/) < pos(code, /insert into public\.transfers/),
    'cek saldo harus SEBELUM insert transfers');
  assert.ok(!/for key share/i.test(code), 'top-up masih memakai FOR KEY SHARE pada dompet');
  // Cek hanya bila dompet ada (p_wallet_id boleh NULL = top-up tanpa dompet).
  assert.ok(/if p_wallet_id is not null then\s+select public\.wallet_balance_locked/i.test(code),
    'cek saldo top-up harus di dalam `if p_wallet_id is not null`');
});

/* ============================================================
   §4 liquidate_asset — uang masuk: tanpa cek saldo, lock FOR UPDATE
   ============================================================ */

test('§4 cair aset: dompet tujuan FOR UPDATE (bukan KEY SHARE), tanpa cek saldo', () => {
  assert.strictEqual(eff('liquidate_asset').file, '20261201130000_financial_balance_precision.sql', 'definisi efektif pencairan harus dari migrasi baru');
  const code = codeOf('liquidate_asset');
  assert.ok(!/for key share/i.test(code), 'pencairan masih memakai FOR KEY SHARE pada dompet');
  assert.ok(/where public\.wallets\.id = p_wallet_id and user_id = auth\.uid\(\)\s+for update/i.test(code),
    'pencairan harus mengunci dompet tujuan FOR UPDATE');
  assert.ok(!/Saldo dompet tidak mencukupi/i.test(code),
    'pencairan adalah uang MASUK — tidak boleh ada cek saldo keluar');
  assert.ok(code.includes('on conflict on constraint categories_user_id_tipe_name_uniq'),
    'regresi hotfix #2: ON CONFLICT ON CONSTRAINT wajib dipertahankan');
  assert.ok(code.includes("Nominal pencairan melebihi nilai aset saat ini."),
    'guard nilai aset wajib dipertahankan');
});

/* ============================================================
   §5 contribute_to_goal — kunci + cek saldo di depan
   ============================================================ */

test('§5 alokasi goal: kunci + cek saldo SEBELUM update goal; tanpa FOR KEY SHARE', () => {
  assert.strictEqual(eff('contribute_to_goal').file, '20261201070000_financial_rpc_active_account.sql', 'definisi efektif alokasi goal harus dari migrasi baru');
  const code = codeOf('contribute_to_goal');
  assert.ok(code.includes('select public.wallet_balance_locked(p_wallet_id) into v_balance'),
    'alokasi goal harus memanggil helper lock+saldo');
  assert.ok(code.includes("raise exception 'Saldo dompet tidak mencukupi untuk alokasi target ini.'"),
    'alokasi goal harus menolak bila saldo < contrib_amount');
  assert.ok(pos(code, /wallet_balance_locked/) < pos(code, /update public\.financial_goals/),
    'cek saldo harus SEBELUM update goal');
  assert.ok(pos(code, /wallet_balance_locked/) < pos(code, /insert into public\.transactions/),
    'cek saldo harus SEBELUM insert transaksi pengeluaran');
  assert.ok(!/for key share/i.test(code), 'alokasi goal masih memakai FOR KEY SHARE pada dompet');
  assert.ok(/if p_wallet_id is not null then\s+select public\.wallet_balance_locked/i.test(code),
    'cek saldo goal harus di dalam `if p_wallet_id is not null`');
});

/* ============================================================
   §6 restore_backup — kunci semua dompet di depan, cek saldo tetap ada
   ============================================================ */

test('§6 restore: kunci semua dompet (urutan id) SEBELUM insert; cek saldo per-transfer tetap ada', () => {
  assert.strictEqual(eff('restore_backup').file, '20261201140000_restore_integrity.sql', 'definisi efektif restore harus dari migrasi baru');
  const code = codeOf('restore_backup');
  const lockPos = pos(code, /from public\.wallets as w\s+where w\.user_id = v_uid\s+and w\.id in \(select m\.wallet_id from _restore_wallet_map m\)\s+order by w\.id\s+for update/i);
  assert.ok(lockPos > 0, 'restore harus mengunci semua dompet di peta (order by id, for update)');
  assert.ok(lockPos < pos(code, /-- ---- Kategori ----/) || pos(code, /insert into public\.categories/) > lockPos,
    'lock dompet restore harus SEBELUM insert kategori/transaksi');
  assert.ok(lockPos < pos(code, /insert into public\.transactions/),
    'lock dompet restore harus SEBELUM insert transaksi');
  assert.ok(code.includes("raise exception 'Saldo dompet asal tidak mencukupi untuk transfer pada backup.'"),
    'cek saldo per-transfer restore wajib dipertahankan');
  assert.ok(!/for key share/i.test(code), 'restore masih memakai FOR KEY SHARE');
});

/* ============================================================
   §7 transfer_between_wallets TIDAK DIUBAH (sudah aman)
   ============================================================ */

test('§7 transfer: tidak didefinisikan ulang di migrasi baru; lock + cek saldo tetap ada', () => {
  assert.ok(!/create or replace function public\.transfer_between_wallets/i.test(newMigCode),
    'migrasi baru tidak boleh mendefinisikan ulang transfer_between_wallets');
  const code = codeOf('transfer_between_wallets');
  assert.ok(/for update/i.test(code), 'transfer kehilangan lock FOR UPDATE');
  assert.ok(code.includes("raise exception 'Saldo dompet asal tidak mencukupi untuk transfer ini.'"),
    'transfer kehilangan cek saldo');
});

/* ============================================================
   §8 Urutan lock: aset/goal dulu, dompet kemudian (tanpa deadlock)
   ============================================================ */

test('§8 urutan lock konsisten: aset/goal FOR UPDATE selalu SEBELUM lock dompet', () => {
  for (const [fn, anchor] of [
    ['top_up_asset', /from public\.assets\s+where id = p_asset_id and user_id = auth\.uid\(\)\s+for update/i],
    ['liquidate_asset', /from public\.assets\s+where public\.assets\.id = p_asset_id and user_id = auth\.uid\(\)\s+for update/i],
    ['contribute_to_goal', /from public\.financial_goals\s+where id = p_goal_id and user_id = auth\.uid\(\)\s+for update/i],
  ]) {
    const code = codeOf(fn);
    const assetPos = pos(code, anchor);
    assert.ok(assetPos > 0, `${fn}: lock aset/goal tidak ditemukan`);
    const walletPos = Math.min(
      pos(code, /wallet_balance_locked/) === -1 ? Infinity : pos(code, /wallet_balance_locked/),
      pos(code, /where public\.wallets\.id = p_wallet_id and user_id = auth\.uid\(\)\s+for update/i) === -1
        ? Infinity
        : pos(code, /where public\.wallets\.id = p_wallet_id and user_id = auth\.uid\(\)\s+for update/i),
    );
    assert.ok(walletPos > assetPos, `${fn}: lock dompet harus SESUDAH lock aset/goal (urutan konsisten anti-deadlock)`);
  }
});

/* ============================================================
   §9 Tidak ada lagi FOR KEY SHARE pada dompet di 5 fungsi yang diubah
   ============================================================ */

test('§9 sapu bersih: tidak ada `for key share` di 5 definisi efektif yang diubah', () => {
  for (const fn of ['create_asset_with_expense', 'top_up_asset', 'liquidate_asset', 'contribute_to_goal', 'restore_backup']) {
    assert.ok(!/for key share/i.test(codeOf(fn)), `${fn}: masih ada FOR KEY SHARE`);
  }
});
