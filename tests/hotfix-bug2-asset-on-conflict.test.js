// Hotfix Bug #2 (2026-11-29) — `create_asset_with_expense` gagal TOTAL
// untuk pembelian aset DENGAN dompet: HTTP 400, Postgres 42702
//   column reference "tipe" is ambiguous
// Aset TANPA dompet (tanpa expense) tidak kena.
//
// Akar masalah (reproduksi dari kode, bukan tebakan): definisi efektif
// fungsi ini — migrasi P0 20261128140000_hotfix_ambiguous_id.sql:420 —
// masih memuat
//   insert into public.categories (user_id, tipe, name)
//   values (auth.uid(), 'pengeluaran', 'Investasi')
//   on conflict (user_id, tipe, name) do nothing;
// sementara RETURNS TABLE-nya mendeklarasikan parameter OUT `tipe`
// (P0:315-323). Nama `tipe` di daftar ON CONFLICT bertabrakan dengan
// OUT param itu -> #variable_conflict -> 42702 saat fungsi dipanggil.
// Hotfix P0 memperbaiki referensi telanjang lain (w.id / b.id /
// assets.id) tapi MELEWATKAN daftar ON CONFLICT — persis pola yang
// sama yang lolos di audit pertama P0 (situs keempat
// save_budget_checked). Pelajaran yang dipetik: penjaga statis P0
// (§1 tests/hotfix-p0-ambiguous-id.test.js) memeriksa WHERE /
// RETURNING / ORDER BY / GROUP BY / SELECT, tapi TIDAK memeriksa
// daftar ON CONFLICT. Tes ini menutup celah itu.
//
// Perbaikan (migrasi 20261129020000_hotfix_asset_on_conflict.sql):
//   * §0 mem-pin nama constraint unik categories(user_id, tipe, name)
//     secara deterministik — dicari di pg_constraint lalu di-rename
//     ke `categories_user_id_tipe_name_uniq` (atau dibuat bila belum
//     ada). Nama constraint ASLI tidak ada di repo (tabel predates
//     riwayat migrasi; db/schema.sql:52 hanya `unique (...)` tanpa
//     nama), jadi nama otomatis Postgres TIDAK boleh ditebak.
//   * §1 create_asset_with_expense + §2 liquidate_asset memakai
//     `ON CONFLICT ON CONSTRAINT categories_user_id_tipe_name_uniq`.
//     liquidate_asset adalah temuan sweep yang sama parahnya:
//     pencairan aset DENGAN dompet (040000:1143) memakai pola
//     ON CONFLICT yang sama dengan OUT param `tipe` yang sama.
//   * Kedua fungsi diambil UTUH dari definisi terakhirnya, hanya
//     baris ON CONFLICT yang berubah; grants tidak berubah.
//
// Catatan jujur: tes ini penjaga statis (pola atas teks SQL), bukan
// eksekusi SQL — harness repo tidak punya Postgres live. Bukti
// eksekusinya adalah scripts/probe-bug2-asset-rpc.mjs, yang dijalankan
// terpusat sesudah migrasi diterapkan (probe RPC live melawan
// produksi; JANGAN jalankan dengan akun sungguhan tanpa membaca
// header skrip itu dulu).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const MIG_DIR = 'supabase/migrations';
const NEW_MIG = '20261129020000_hotfix_asset_on_conflict.sql';
// Sprint 1 item 6 (2026-11-30): kedua fungsi didefinisikan ulang lagi di
// migrasi ini (kunci dompet FOR UPDATE + cek saldo) dengan ON CONFLICT
// ON CONSTRAINT yang dipertahankan. §2 mem-pin definisi EFEKTIF ke
// migrasi ini; §3–§5 tetap mem-pin NEW_MIG (tempat §0 pin-constraint
// dan bentuk migrasi Bug #2 itu sendiri diperiksa).
const LATEST_MIG = '20261130180000_sprint1_wallet_balance_checks.sql';
const CONSTRAINT = 'categories_user_id_tipe_name_uniq';

function stripSqlComments(sql) {
  return sql
    .replace(/--[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
}

// Parser yang sama dengan tests/hotfix-p0-ambiguous-id.test.js §1:
// { name, cols: [nama kolom OUT], body } per fungsi RETURNS TABLE.
function parseReturnsTableFunctions(sql) {
  const fns = [];
  const headRe = /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/gi;
  let m;
  while ((m = headRe.exec(sql))) {
    const name = m[1];
    const window = sql.slice(headRe.lastIndex, headRe.lastIndex + 2000);
    const nextFn = window.search(/create\s+(?:or\s+replace\s+)?function\s/i);
    const rt = /returns\s+table\s*\(/i.exec(window);
    if (!rt || (nextFn !== -1 && nextFn < rt.index)) continue;
    const colsStart = headRe.lastIndex + rt.index + rt[0].length;
    let depth = 1;
    let i = colsStart;
    while (i < sql.length && depth > 0) {
      if (sql[i] === '(') depth++;
      else if (sql[i] === ')') depth--;
      i++;
    }
    const colsText = sql.slice(colsStart, i - 1);
    const cols = colsText
      .split(',')
      .map((s) => s.trim().split(/\s+/)[0])
      .filter(Boolean);
    const bodyStart = sql.indexOf('$$', i);
    if (bodyStart === -1) continue;
    const bodyEnd = sql.indexOf('$$', bodyStart + 2);
    if (bodyEnd === -1) continue;
    fns.push({ name, cols, body: sql.slice(bodyStart + 2, bodyEnd) });
    headRe.lastIndex = bodyEnd + 2;
  }
  return fns;
}

function effectiveReturnsTableFunctions() {
  const files = fs
    .readdirSync(MIG_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  assert.ok(files.length > 0, 'tidak ada berkas migrasi ditemukan');
  const effective = new Map();
  for (const file of files) {
    const sql = stripSqlComments(fs.readFileSync(`${MIG_DIR}/${file}`, 'utf8'));
    for (const fn of parseReturnsTableFunctions(sql)) {
      effective.set(fn.name, { file, cols: fn.cols, body: fn.body });
    }
  }
  return effective;
}

// Daftar ON CONFLICT berbentuk kolom — `on conflict (a, b, ...)` —
// yang menyebut kolom OUT tanpa kualifikasi. `ON CONFLICT
// ON CONSTRAINT <nama>` TIDAK ditangkap (sengaja: nama constraint
// bukan kolom, jadi tidak bisa bertabrakan dengan OUT param).
function onConflictOutRefs(body, cols) {
  const hits = [];
  const listRe = /on\s+conflict\s*\(([^)]*)\)/gi;
  let m;
  while ((m = listRe.exec(body))) {
    const listed = m[1].split(',').map((s) => s.trim());
    for (const col of cols) {
      if (listed.includes(col)) {
        hits.push(`ON CONFLICT (${m[1].trim()}) menyebut OUT <${col}>`);
      }
    }
  }
  return hits;
}

/* ============================================================
   §1 Penjaga ON CONFLICT — tidak ada daftar ON CONFLICT di
   definisi EFEKTIF fungsi RETURNS TABLE yang menyebut kolom OUT
   ============================================================ */

test('§1 guard ON CONFLICT: definisi EFEKTIF fungsi RETURNS TABLE bebas daftar ON CONFLICT yang menyebut kolom OUT', () => {
  const effective = effectiveReturnsTableFunctions();
  assert.ok(effective.size >= 8, `diharapkan >= 8 fungsi RETURNS TABLE, dapat ${effective.size}`);
  const problems = [];
  for (const [name, fn] of effective) {
    const hits = onConflictOutRefs(fn.body, fn.cols);
    if (hits.length > 0) {
      problems.push(`${name} (efektif dari ${fn.file}): ${hits.join('; ')}`);
    }
  }
  assert.deepEqual(
    problems,
    [],
    'Daftar ON CONFLICT (kolom) yang menyebut kolom OUT = 42702 saat fungsi dipanggil. ' +
      'Pakai `ON CONFLICT ON CONSTRAINT <nama constraint>`:\n' +
      problems.join('\n')
  );
});

test('§1 guard ON CONFLICT tidak vakum: definisi LAMA yang buggy masih mengandung pola itu', () => {
  // Penjaga di atas harus GAGAL pada definisi pra-perbaikan — bila
  // tidak, penjaganya yang rusak, bukan kodenya yang bersih.
  const p0 = stripSqlComments(
    fs.readFileSync(`${MIG_DIR}/20261128140000_hotfix_ambiguous_id.sql`, 'utf8')
  );
  const oldCae = parseReturnsTableFunctions(p0).find((f) => f.name === 'create_asset_with_expense');
  assert.ok(oldCae, 'create_asset_with_expense harus ada di migrasi P0');
  assert.deepEqual(
    onConflictOutRefs(oldCae.body, oldCae.cols),
    ['ON CONFLICT (user_id, tipe, name) menyebut OUT <tipe>'],
    'penjaga harus menangkap pola buggy di definisi P0 (Bug #2)'
  );

  const w32 = stripSqlComments(
    fs.readFileSync(`${MIG_DIR}/20261128040000_wave3_database.sql`, 'utf8')
  );
  const oldLiq = parseReturnsTableFunctions(w32).find((f) => f.name === 'liquidate_asset');
  assert.ok(oldLiq, 'liquidate_asset harus ada di migrasi 040000');
  assert.deepEqual(
    onConflictOutRefs(oldLiq.body, oldLiq.cols),
    ['ON CONFLICT (user_id, tipe, name) menyebut OUT <tipe>'],
    'penjaga harus menangkap pola buggy di definisi 040000 (temuan sweep)'
  );
});

/* ============================================================
   §2 Perbaikan — kedua fungsi efektif dari migrasi baru dan
   memakai ON CONFLICT ON CONSTRAINT
   ============================================================ */

test('§2 perbaikan: create_asset_with_expense + liquidate_asset efektif dari migrasi baru, ON CONFLICT ON CONSTRAINT', () => {
  const effective = effectiveReturnsTableFunctions();
  for (const name of ['create_asset_with_expense', 'liquidate_asset']) {
    const fn = effective.get(name);
    assert.ok(fn, `${name} tidak ditemukan di migrasi`);
    assert.equal(
      fn.file,
      name === 'liquidate_asset' ? '20261201130000_financial_balance_precision.sql' : '20261201070000_financial_rpc_active_account.sql',
      `${name}: definisi efektif harus mempertahankan hotfix serta active-account guard`
    );
    assert.match(
      fn.body,
      new RegExp(`on\\s+conflict\\s+on\\s+constraint\\s+${CONSTRAINT}\\s+do\\s+nothing`),
      `${name}: harus memakai ON CONFLICT ON CONSTRAINT ${CONSTRAINT}`
    );
    assert.doesNotMatch(
      fn.body,
      /on\s+conflict\s*\(/,
      `${name}: tidak boleh ada lagi ON CONFLICT berbentuk daftar kolom`
    );
    // Tiap fungsi tepat satu situs ON CONFLICT (bukan nol, bukan dua).
    const count = (fn.body.match(/on\s+conflict/g) || []).length;
    assert.equal(count, 1, `${name}: diharapkan tepat 1 ON CONFLICT, dapat ${count}`);
  }
});

/* ============================================================
   §3 Pin nama constraint — §0 mencari di pg_constraint dan
   me-rename/membuat, SEBELUM fungsi didefinisikan ulang
   ============================================================ */

test('§3 pin constraint: migrasi mencari constraint di pg_constraint lalu me-rename/membuat ke nama yang dipin', () => {
  const mig = fs.readFileSync(`${MIG_DIR}/${NEW_MIG}`, 'utf8');
  const code = stripSqlComments(mig);
  // §0 adalah DO-block yang memeriksa pg_constraint untuk
  // categories(user_id, tipe, name) — bukan tebakan nama otomatis.
  assert.match(code, /from\s+pg_constraint\s+c/i, '§0 harus membaca pg_constraint');
  assert.match(code, /relname\s*=\s*'categories'/, '§0 harus menarget tabel categories');
  assert.match(code, /contype\s*=\s*'u'/, '§0 harus mencari constraint UNIQUE (contype u)');
  assert.match(
    code,
    /rename\s+constraint\s+%I\s+to\s+%I/,
    '§0 harus me-rename constraint yang bernama lain ke nama yang dipin'
  );
  assert.match(
    code,
    new RegExp(`add\\s+constraint\\s+${CONSTRAINT}\\s+unique\\s*\\(user_id,\\s*tipe,\\s*name\\)`, 'i'),
    '§0 harus membuat constraint bila belum ada'
  );
  // Nama otomatis Postgres TIDAK dipakai sebagai jalan pintas.
  assert.doesNotMatch(
    code,
    /on\s+conflict\s+on\s+constraint\s+categories_user_id_tipe_name_key\b/,
    'jangan pakai nama otomatis categories_user_id_tipe_name_key (itu tebakan, bukan fakta produksi)'
  );
  // Urutan: §0 (DO-block) SEBELUM definisi ulang fungsi pertama.
  const doAt = code.search(/do\s+\$\$/i);
  const fnAt = code.search(/create\s+or\s+replace\s+function\s+public\.create_asset_with_expense/i);
  assert.ok(doAt !== -1 && fnAt !== -1 && doAt < fnAt, '§0 harus berjalan sebelum definisi ulang fungsi');
});

/* ============================================================
   §4 Badan fungsi UTUH — hanya baris ON CONFLICT yang berubah
   dari definisi terakhirnya; grants tidak berubah
   ============================================================ */

function bodyOf(file, name) {
  const sql = stripSqlComments(fs.readFileSync(`${MIG_DIR}/${file}`, 'utf8'));
  const fn = parseReturnsTableFunctions(sql).find((f) => f.name === name);
  assert.ok(fn, `${name} tidak ditemukan di ${file}`);
  return fn.body;
}

test('§4 badan utuh: hanya baris ON CONFLICT yang berubah; grants sama persis dengan aslinya', () => {
  const newMig = fs.readFileSync(`${MIG_DIR}/${NEW_MIG}`, 'utf8');

  // create_asset_with_expense: P0 -> baru = tepat 1 baris berubah.
  const oldCae = bodyOf('20261128140000_hotfix_ambiguous_id.sql', 'create_asset_with_expense');
  const newCae = bodyOf(NEW_MIG, 'create_asset_with_expense');
  assert.equal(
    newCae,
    oldCae.replace(
      'on conflict (user_id, tipe, name) do nothing;',
      `on conflict on constraint ${CONSTRAINT} do nothing;`
    ),
    'create_asset_with_expense baru harus identik dengan P0 kecuali baris ON CONFLICT'
  );

  // liquidate_asset: 040000 -> baru = tepat 1 baris berubah.
  const oldLiq = bodyOf('20261128040000_wave3_database.sql', 'liquidate_asset');
  const newLiq = bodyOf(NEW_MIG, 'liquidate_asset');
  assert.equal(
    newLiq,
    oldLiq.replace(
      'on conflict (user_id, tipe, name) do nothing;',
      `on conflict on constraint ${CONSTRAINT} do nothing;`
    ),
    'liquidate_asset baru harus identik dengan 040000 kecuali baris ON CONFLICT'
  );

  // Grants: bandingkan teks persis dengan sumbernya.
  for (const [sig, srcFile] of [
    ['create_asset_with_expense(text, text, text, numeric, numeric, numeric, uuid, date)', '20261128140000_hotfix_ambiguous_id.sql'],
    ['liquidate_asset(uuid, numeric, numeric, uuid, date)', '20261128040000_wave3_database.sql']
  ]) {
    const src = fs.readFileSync(`${MIG_DIR}/${srcFile}`, 'utf8');
    for (const verb of ['revoke all on function public.', 'grant execute on function public.']) {
      const re = new RegExp(
        verb.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') +
          sig.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') +
          '[\\s\\S]*?;',
        'i'
      );
      const inSrc = src.match(re);
      const inNew = newMig.match(re);
      assert.ok(inSrc, `${verb}${sig} harus ada di ${srcFile}`);
      assert.ok(inNew, `${verb}${sig} harus ada di ${NEW_MIG}`);
      assert.equal(
        inNew[0].replace(/\s+/g, ' ').trim(),
        inSrc[0].replace(/\s+/g, ' ').trim(),
        `grant/revoke ${sig} di migrasi baru harus sama persis dengan ${srcFile}`
      );
    }
  }
});

/* ============================================================
   §5 Bentuk migrasi — satu transaksi, idempotent, tanpa
   tabrakan timestamp dengan migrasi lain
   ============================================================ */

test('§5 bentuk migrasi: satu transaksi, CREATE OR REPLACE, timestamp unik dan terakhir', () => {
  const mig = fs.readFileSync(`${MIG_DIR}/${NEW_MIG}`, 'utf8');
  const code = stripSqlComments(mig);
  assert.equal((code.match(/^\s*begin;/gim) || []).length, 1, 'tepat satu begin;');
  assert.equal((code.match(/^\s*commit;/gim) || []).length, 1, 'tepat satu commit;');
  assert.equal(
    (code.match(/create\s+or\s+replace\s+function/g) || []).length,
    2,
    'tepat dua CREATE OR REPLACE FUNCTION (idempotent, aman di-rerun)'
  );
  assert.doesNotMatch(code, /create\s+function\s+public\./, 'jangan pakai CREATE FUNCTION tanpa OR REPLACE');
  assert.doesNotMatch(code, /drop\s+function/i, 'jangan DROP FUNCTION');

  const files = fs.readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql')).sort();
  const sameDay = files.filter((f) => f.startsWith('20261129'));
  // Hotfix darurat 2026-11-29 punya TIGA migrasi di hari yang sama
  // (010000 trigger, 020000 ON CONFLICT, 030000 history) — yang
  // dilarang adalah TABRAKAN timestamp (dua berkas dengan stempel
  // yang sama), bukan jumlah migrasi. Versi awal tes ini mengasumsikan
  // hanya ada satu migrasi 20261129; asumsi itu salah sejak Bug #1
  // dan Bug #4 mendarat di branch yang sama.
  assert.ok(sameDay.includes(NEW_MIG), 'migrasi baru harus ada di hari 20261129');
  assert.equal(
    new Set(sameDay.map((f) => f.slice(0, 14))).size,
    sameDay.length,
    'tidak ada tabrakan timestamp di antara migrasi 20261129 (stempel 14 digit harus unik)'
  );
  assert.ok(
    NEW_MIG > '20261128140000_hotfix_ambiguous_id.sql',
    'migrasi baru harus sesudah migrasi terakhir pra-hotfix (20261128140000)'
  );
});
