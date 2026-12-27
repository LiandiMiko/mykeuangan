// Gelombang 3 update besar — duplikat transaksi satu ketuk.
// Mengunci: planner murni (plain/split kategori/split bill/reimburse/
// piutang), pasangan ambigu tidak ditebak, foto struk tidak ikut,
// tombol 44px di histori/terakhir/laporan/kalender/transfer, i18n ID+EN.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const formJs = fs.readFileSync('web/ui-form.js', 'utf8');
const formHtml = fs.readFileSync('src/form.html', 'utf8');
const i18nHtml = fs.readFileSync('src/i18n.html', 'utf8');
const dashJs = fs.readFileSync('web/ui-dashboard.js', 'utf8');
const reportsJs = fs.readFileSync('web/ui-reports.js', 'utf8');
const calendarJs = fs.readFileSync('web/ui-calendar.js', 'utf8');
const walletsJs = fs.readFileSync('web/ui-wallets.js', 'utf8');
const analyticsJs = fs.readFileSync('web/ui-feat-analytics.js', 'utf8');

function loadForm() {
  const sandbox = {
    console,
    document: { getElementById: () => null, addEventListener: () => {} },
    DB: { transactions: [], categories: { pemasukan: [], pengeluaran: [] }, wallets: [] },
    t: (k) => k,
    localStorage: { getItem: () => null, setItem: () => {} }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(formJs, sandbox);
  return sandbox;
}

const { planDuplicateTransaction: plan } = loadForm();
const base = { tanggal: '2026-12-01', walletId: 'w1', version: 3 };

test('plain: jenis/kategori/nominal/catatan/dompet disalin, tanpa id/versi', () => {
  const tx = { ...base, id: 'a', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 25000, keterangan: 'kopi #kerja' };
  const p = plan(tx, [tx], []);
  assert.equal(p.kind, 'plain');
  assert.deepEqual(
    { tipe: p.tipe, kategori: p.kategori, nominal: p.nominal, keterangan: p.keterangan, walletId: p.walletId },
    { tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 25000, keterangan: 'kopi #kerja', walletId: 'w1' });
  assert.equal(p.id, undefined);
});

test('split kategori: semua baris se-grup disalin, total = jumlah baris', () => {
  const rows = [
    { ...base, id: 's1', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 60000, keterangan: 'Belanja · beras', splitGroupId: 'g1' },
    { ...base, id: 's2', tipe: 'Pengeluaran', kategori: 'Transport', nominal: 40000, keterangan: 'Belanja · bensin', splitGroupId: 'g1' },
    { ...base, id: 'x', tipe: 'Pengeluaran', kategori: 'Lainnya', nominal: 1, keterangan: '', splitGroupId: 'g2' }
  ];
  const p = plan(rows[1], rows, []);
  assert.equal(p.kind, 'split_category');
  assert.equal(p.nominal, 100000);
  assert.equal(p.keterangan, 'Belanja');
  assert.deepEqual(p.splitRows.map((r) => [r.kategori, r.nominal, r.keterangan]),
    [['Makanan', 60000, 'beras'], ['Transport', 40000, 'bensin']]);
});

test('split kategori yatim (grup tinggal 1 baris): plain + peringatan', () => {
  const tx = { ...base, id: 's1', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 60000, keterangan: 'beras', splitGroupId: 'g1' };
  const p = plan(tx, [tx], []);
  assert.equal(p.kind, 'plain');
  assert.deepEqual([...p.notices], ['pair_missing']);
});

test('split bill dari porsi pribadi maupun baris piutang: total + porsi teman utuh', () => {
  const personal = { ...base, id: 'p1', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 50000, keterangan: 'Makan siang [Split Bill dengan Budi]' };
  const piutang = { ...base, id: 'p2', tipe: 'Pengeluaran', kategori: 'Piutang - Budi', nominal: 50000, keterangan: 'Patungan: Makan siang' };
  for (const src of [personal, piutang]) {
    const p = plan(src, [personal, piutang], []);
    assert.equal(p.kind, 'split_bill');
    assert.equal(p.nominal, 100000);
    assert.equal(p.share, 50000);
    assert.equal(p.person, 'Budi');
    assert.equal(p.kategori, 'Makanan');
    assert.equal(p.keterangan, 'Makan siang');
  }
});

test('split bill pasangan ambigu/hilang: tidak menebak, plain tanpa piutang + peringatan', () => {
  const personal = { ...base, id: 'p1', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 50000, keterangan: 'Makan [Split Bill dengan Budi]' };
  const mk = (id) => ({ ...base, id, tipe: 'Pengeluaran', kategori: 'Piutang - Budi', nominal: 50000, keterangan: 'Patungan: Makan' });
  const ambiguous = plan(personal, [personal, mk('a'), mk('b')], []);
  assert.equal(ambiguous.kind, 'plain');
  assert.equal(ambiguous.keterangan, 'Makan');
  assert.deepEqual([...ambiguous.notices], ['pair_ambiguous']);
  const missing = plan(personal, [personal], []);
  assert.equal(missing.kind, 'plain');
  assert.deepEqual([...missing.notices], ['pair_missing']);
});

test('reimburse sebagian dari kedua sisi; reimburse penuh satu baris piutang', () => {
  const personal = { ...base, id: 'r1', tipe: 'Pengeluaran', kategori: 'Transport', nominal: 30000, keterangan: 'GoCar [Reimburse ke Kantor]' };
  const piutang = { ...base, id: 'r2', tipe: 'Pengeluaran', kategori: 'Piutang - Kantor', nominal: 70000, keterangan: 'Reimburse Transport: GoCar' };
  for (const src of [personal, piutang]) {
    const p = plan(src, [personal, piutang], ['Transport']);
    assert.equal(p.kind, 'reimburse');
    assert.equal(p.nominal, 100000);
    assert.equal(p.share, 70000);
    assert.equal(p.person, 'Kantor');
    assert.equal(p.kategori, 'Transport');
  }
  const full = plan(piutang, [piutang], ['Transport']);
  assert.equal(full.kind, 'reimburse');
  assert.equal(full.nominal, 70000);
  assert.equal(full.share, 70000);
  assert.equal(full.keterangan, 'GoCar');
});

test('piutang/utang biasa dan pemasukan: plain (bukan jadwal, bukan piutang baru diam-diam)', () => {
  const loan = { ...base, id: 'l1', tipe: 'Pengeluaran', kategori: 'Piutang - Budi', nominal: 200000, keterangan: 'Pinjaman' };
  assert.equal(plan(loan, [loan], []).kind, 'plain');
  const salary = { ...base, id: 'g1', tipe: 'Pemasukan', kategori: 'Gaji', nominal: 9000000, keterangan: 'Gaji' };
  assert.equal(plan(salary, [salary], []).kind, 'plain');
});

test('form duplikat: form baru (openForm), tanggal hari ini, foto tidak ikut + diberi tahu', () => {
  const dup = formJs.slice(formJs.indexOf('function duplicateTransaction'));
  assert.match(dup, /openForm\(plan\.tipe\)/, 'form baru: tr_row kosong, simpan = transaksi baru');
  assert.match(dup, /localToday\(\)/);
  assert.match(dup, /attachmentsFor\(tx\.id\)/);
  assert.match(dup, /duplicate_receipt_notice/);
  assert.doesNotMatch(dup, /attachPending|resetFormReceipts\(tx\.id\)/, 'foto asal tidak disalin/ditempel');
  assert.match(formJs, /resetFormReceipts\(''\)/, 'openForm mengosongkan lampiran form');
  assert.match(formHtml, /id="tr_duplicate_notice"/);
});

test('tombol duplikat 44px di histori/terakhir, laporan, kalender, transfer', () => {
  // Gelombang 2 v3.28: Histori/Terakhir memakai laci aksi bersama;
  // tombolnya minimal 44px (min-width/min-height 2.75rem).
  assert.match(dashJs, /\{ action: 'duplicateTransaction', icon: 'ph-copy'/);
  assert.match(fs.readFileSync('src/styles.html', 'utf8'), /#mkTxActions \.mk-txa-btn \{ min-width: 2\.75rem; min-height: 2\.75rem; \}/);
  // Gelombang 1 v3.27: Histori tersaring memakai pembangun baris bersama.
  // Gelombang 2 v3.28: lewat grup tanggal bersama (historiGroupedHtml).
  assert.match(analyticsJs, /root\.historiGroupedHtml\(rows, colClass, allRows\)/, 'histori (filterHistoriView) juga');
  assert.match(reportsJs, /duplicateTransaction', \[r\.id\][\s\S]{0,220}w-11 h-11/);
  assert.match(calendarJs, /swalClose\|duplicateTransaction', \[tx\.id\][\s\S]{0,220}w-11 h-11/);
  assert.match(walletsJs, /duplicateTransfer', \[x\.id\][\s\S]{0,220}min-w-11 min-h-11/);
});

test('transfer: kedua sisi + biaya + catatan terisi, top-up aset tidak ditebak', () => {
  assert.match(walletsJs, /function duplicateTransfer\(id\)/);
  assert.match(walletsJs, /fromWallet: x\.fromWallet, toWallet: x\.toWallet/);
  assert.match(walletsJs, /fee: x\.fee/);
  assert.match(walletsJs, /duplicate_transfer_asset/);
  assert.match(walletsJs, /value="\$\{escapeHtmlJS\(initFee\)\}"/);
});

test('i18n ID + EN untuk semua label duplikat', () => {
  for (const key of ['tx.duplicate', 'form.title_duplicate_lead', 'form.duplicate_notice',
    'form.duplicate_receipt_notice', 'form.duplicate_pair_missing', 'form.duplicate_pair_ambiguous',
    'wallet.duplicate_transfer', 'wallet.duplicate_transfer_notice']) {
    assert.equal(i18nHtml.split(`'${key}':`).length - 1, 2, key + ' ada di ID dan EN');
  }
});
