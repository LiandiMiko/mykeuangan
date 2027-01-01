// Gelombang 2 update besar — guard lampiran foto struk.
// Mengunci: migrasi bucket privat + RLS/policy ketat, validasi berkas
// klien, batas jumlah/ukuran, antrean offline, hapus membersihkan
// berkas, dan backup yang tidak rusak.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MIGRATION = 'supabase/migrations/20261208010000_receipt_attachments.sql';

test('migrasi: bucket privat, hanya JPEG, batas 1,5 MiB', () => {
  const sql = read(MIGRATION);
  assert.match(sql, /insert into storage\.buckets/);
  assert.match(sql, /'receipt-attachments', 'receipt-attachments', false, 1572864, array\['image\/jpeg'\]/);
  assert.match(sql, /public = false/);
});

test('migrasi: tabel metadata RLS own-rows, tanpa update, revoke public/anon', () => {
  const sql = read(MIGRATION);
  assert.match(sql, /create table if not exists public\.transaction_attachments/);
  assert.match(sql, /references public\.transactions\(id\) on delete cascade/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on table public\.transaction_attachments from public, anon/);
  assert.match(sql, /grant select, insert, delete on table public\.transaction_attachments to authenticated/);
  assert.doesNotMatch(sql, /grant[^;]*update[^;]*transaction_attachments/);
  for (const verb of ['select', 'insert', 'delete']) {
    assert.match(sql, new RegExp(`for ${verb} to authenticated[\\s\\S]{0,120}user_id = auth\\.uid\\(\\) and public\\.is_active_user\\(\\)`));
  }
});

test('migrasi: path wajib uid/tx/attachment.jpg (anti traversal)', () => {
  const sql = read(MIGRATION);
  assert.match(sql, /split_part\(storage_path, '\/', 1\) = user_id::text/);
  assert.match(sql, /split_part\(storage_path, '\/', 2\) = transaction_id::text/);
  assert.match(sql, /split_part\(storage_path, '\/', 3\) = id::text \|\| '\.jpg'/);
  assert.match(sql, /storage\.foldername\(name\)\)\[1\] = auth\.uid\(\)::text/);
});

test('migrasi: trigger kepemilikan transaksi + maks 3 + kuota, search_path kosong', () => {
  const sql = read(MIGRATION);
  assert.match(sql, /set search_path = ''/);
  assert.match(sql, /t\.id = new\.transaction_id and t\.user_id = new\.user_id/);
  assert.match(sql, /v_tx_count >= 3/);
  assert.match(sql, /v_count >= 1000 or v_total_bytes \+ new\.size_bytes > 314572800/);
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /revoke all on function public\.guard_transaction_attachment\(\) from public, anon/);
});

test('migrasi: policy storage insert hanya bila baris metadata ada (kuota tak bisa dilewati)', () => {
  const sql = read(MIGRATION);
  const insertPolicy = sql.slice(sql.indexOf('receipt attachments insert own'));
  assert.match(insertPolicy, /exists \(\s*select 1 from public\.transaction_attachments a\s*where a\.storage_path = name and a\.user_id = auth\.uid\(\)/);
  assert.doesNotMatch(sql, /for update to authenticated[\s\S]{0,80}storage\.objects/);
});

test('migrasi timestamp tidak tabrakan dengan migrasi lain', () => {
  const files = fs.readdirSync(path.join(ROOT, 'supabase/migrations'));
  const stamps = files.map((f) => f.slice(0, 14));
  assert.equal(new Set(stamps).size, stamps.length);
  assert.ok(files.includes('20261208010000_receipt_attachments.sql'));
});

function loadReceiptModule() {
  const sandbox = {
    console,
    document: { getElementById: () => null, querySelectorAll: () => [] },
    localStorage: { getItem: () => null },
    DB: { receiptAttachments: [] },
    t: (k) => k,
    mkActionAttrs: () => '',
    escapeHtmlJS: (s) => String(s),
    escapeAttrJS: (s) => String(s),
    renderHtml: () => {},
    crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000001' }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-feat-receipt.js'), sandbox);
  return sandbox.mkReceipt;
}

test('klien: validasi tipe/ukuran berkas ramah awam', () => {
  const r = loadReceiptModule();
  assert.equal(r.validateReceiptFileMeta({ type: 'image/jpeg', size: 1000 }), '');
  assert.equal(r.validateReceiptFileMeta({ type: 'image/png', size: 1000 }), '');
  assert.match(r.validateReceiptFileMeta({ type: 'image/svg+xml', size: 1000 }), /SVG/);
  assert.match(r.validateReceiptFileMeta({ type: 'application/pdf', size: 1000 }), /bukan foto/);
  assert.match(r.validateReceiptFileMeta({ type: 'image/jpeg', size: 16 * 1024 * 1024 }), /15 MB/);
  assert.match(r.validateReceiptFileMeta({ type: 'image/jpeg', size: 0 }), /kosong/);
});

test('klien: resize proporsional maks dimensi', () => {
  const r = loadReceiptModule();
  assert.deepEqual({ ...r.computeTargetSize(4000, 3000, 1600) }, { width: 1600, height: 1200 });
  assert.deepEqual({ ...r.computeTargetSize(800, 600, 1600) }, { width: 800, height: 600 });
  assert.deepEqual({ ...r.computeTargetSize(3000, 4000, 1600) }, { width: 1200, height: 1600 });
  assert.equal(r.MAX_PER_TX, 3);
  assert.equal(r.MAX_OUTPUT_BYTES, 1572864);
});

test('handler server: magic bytes JPEG + baris dulu baru berkas + signed URL 600 dtk', () => {
  const src = read('web/supabase-receipts.js');
  assert.match(src, /charCodeAt\(0\) !== 0xff/);
  assert.ok(src.indexOf("from('transaction_attachments').insert") < src.indexOf('storage.from(BUCKET).upload'));
  assert.match(src, /createSignedUrl\(path, 600\)/);
  assert.match(src, /parts\[0\] !== uid/);
});

test('hapus transaksi + hapus akun membersihkan berkas storage', () => {
  const records = read('web/supabase-records.js');
  assert.match(records, /receiptPaths/);
  assert.match(records, /storage\.from\(core\.receiptBucket/);
  for (const fn of ['delete-account', 'account-cleanup']) {
    const src = read(`supabase/functions/${fn}/index.ts`);
    assert.match(src, /removeReceiptFiles/);
    // Gelombang 8: bucket + daftar berkas per prefix uid di helper bersama.
    assert.match(src, /import \{[^}]*removeReceiptFiles[^}]*\} from '\.\.\/_shared\/receipt-storage\.ts';/);
  }
  const shared = read('supabase/functions/_shared/receipt-storage.ts');
  assert.match(shared, /export const RECEIPT_BUCKET = 'receipt-attachments';/);
  assert.match(shared, /client\.storage\.from\(RECEIPT_BUCKET\)/);
});

test('offline: unggah/hapus foto masuk antrean + target = transaksi + rewrite localId', () => {
  const src = read('web/ui-feat-offline.js');
  assert.match(src, /'api_uploadReceiptAttachment', 'api_deleteReceiptAttachment'/);
  assert.match(src, /op === 'api_uploadReceiptAttachment'\) return String\(\(a\[0\] && a\[0\]\.transactionId\)/);
  assert.match(src, /queued\.targetId = String\(realTxId\)/);
  assert.match(src, /pending: true, dataUrl: String\(a\.dataUrl/);
});

test('UI: kotak foto di form, thumbnail histori, viewer, i18n ID+EN', () => {
  const form = read('src/form.html');
  assert.match(form, /id="tr_receipt_box"/);
  assert.match(form, /data-action="pickReceipt" data-args='\["camera"\]'/);
  assert.match(form, /accept="image\/jpeg,image\/png,image\/webp" capture="environment"/);
  const dash = read('web/ui-dashboard.js');
  assert.match(dash, /mkReceipt\.thumbHtml\(tx\)/);
  // Gelombang 2 v3.28: daftar Histori digambar filterHistoriView saja.
  assert.match(read('web/ui-feat-analytics.js'), /hydrateThumbs\(listIn\)/);
  const i18n = read('src/i18n.html');
  assert.equal((i18n.match(/'receipt\.title'/g) || []).length, 2);
  assert.match(i18n, /'receipt\.title': 'Foto Struk'/);
  assert.match(i18n, /'receipt\.title': 'Receipt Photo'/);
});

test('modul terdaftar di build (eager, bukan lazy)', () => {
  const build = read('build.mjs');
  assert.match(build, /'ui-feat-receipt\.js'/);
  assert.match(build, /'supabase-receipts\.js'/);
});

test('backup JSON: metadata saja, berkas tidak ikut, restore tidak rusak', () => {
  const src = read('web/ui-feat-backup.js');
  assert.match(src, /receiptAttachments: \(DB\.receiptAttachments \|\| \[\]\)/);
  assert.match(src, /filter\(\(a\) => a && !a\.pending\)/);
  assert.doesNotMatch(src, /dataUrl: a\.dataUrl/);
});

test('demo: lampiran hidup di memori, batas 3 ditegakkan', () => {
  const src = read('web/supabase-api.js');
  assert.match(src, /api_uploadReceiptAttachment: \(d\) =>/);
  assert.match(src, /Maksimal 3 foto struk per transaksi/);
});

test('tema resmi tetap 5, tidak ada Indigo/Mission di modul baru', () => {
  const src = read('web/ui-feat-receipt.js') + read('web/supabase-receipts.js');
  assert.doesNotMatch(src, /indigo|mission/i);
});
