// Gelombang 3 v3.29 — Lampiran SPT 1770 S: Daftar Harta & Utang per
// 31 Desember. Mengunci:
//  1. saldo dompet per tanggal (transaksi + transfer <= 31 Des, rumus
//     computeWalletBalances), kode dompet 011/012/019, dompet valas
//     dikeluarkan dengan catatan konversi manual, kartu kredit/PayLater
//     bersaldo minus jadi utang;
//  2. pemetaan kode aset (tipe asli form aset + pilah nama), nilai
//     harga perolehan vs nilai kini, tahun perolehan dari riwayat;
//  3. saldo utang/piutang per 31 Des dengan rumus ui-debts.js, kode
//     101/109, tahun pinjam dari transaksi tertua;
//  4. suntingan hanya di sesi (DB tidak berubah), CSV aman formula,
//     PDF lewat jsPDF malas;
//  5. wiring: tombol tab Aset + menu Ekspor Laporan, modul lazy, i18n.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const core = require('../web/finance-analysis-core.js');
const SPT = require('../web/ui-lampiran-spt.js');

const read = (p) => fs.readFileSync(p, 'utf8');

const WALLETS = [
  { id: 'w-cash', name: 'Dompet Tunai', kind: 'cash', currency: 'IDR', openingBalance: 100000 },
  { id: 'w-bca', name: 'BCA', kind: 'bank', currency: 'IDR', openingBalance: 1000000 },
  { id: 'w-gopay', name: 'GoPay', kind: 'ewallet', currency: 'IDR', openingBalance: 0 },
  { id: 'w-usd', name: 'Wise USD', kind: 'bank', currency: 'USD', openingBalance: 100 },
  { id: 'w-cc', name: 'Kartu Kredit BCA', kind: 'credit_card', currency: 'IDR', openingBalance: 0 },
  { id: 'w-pl', name: 'SPayLater', kind: 'paylater', currency: 'IDR', openingBalance: 0 }
];
const TXS = [
  { tanggal: '2025-03-01', tipe: 'Pemasukan', kategori: 'Gaji', nominal: 5000000, walletId: 'w-bca' },
  { tanggal: '2026-12-30', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 200000, walletId: 'w-bca' },
  { tanggal: '2027-01-02', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 300000, walletId: 'w-bca' },
  { tanggal: '2026-06-01', tipe: 'Pengeluaran', kategori: 'Belanja', nominal: 750000, walletId: 'w-cc' },
  { tanggal: '2026-05-01', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 20, walletId: 'w-usd', currency: 'USD' },
  { tanggal: '2024-02-10', tipe: 'Pemasukan', kategori: 'UtangApp - Kredivo', nominal: 3000000 },
  { tanggal: '2026-04-10', tipe: 'Pengeluaran', kategori: 'UtangApp - Kredivo', nominal: 1000000, walletId: 'w-bca' },
  { tanggal: '2027-01-05', tipe: 'Pengeluaran', kategori: 'UtangApp - Kredivo', nominal: 2000000, walletId: 'w-bca' },
  { tanggal: '2025-07-07', tipe: 'Pemasukan', kategori: 'UtangPerson - Budi', nominal: 500000, walletId: 'w-cash' },
  { tanggal: '2026-02-02', tipe: 'Pengeluaran', kategori: 'Piutang - Sari', nominal: 400000, walletId: 'w-bca' },
  { tanggal: '2026-03-03', tipe: 'Pemasukan', kategori: 'Utang Spinjam', nominal: 250000 }
];
const TRANSFERS = [
  { tanggal: '2026-01-15', kind: 'transfer', fromWallet: 'w-bca', toWallet: 'w-gopay', nominal: 300000, fee: 2500 },
  { tanggal: '2027-01-10', kind: 'transfer', fromWallet: 'w-bca', toWallet: 'w-cash', nominal: 100000, fee: 0 }
];
const ENTITIES = { UtangApp: ['Kredivo', 'Akulaku'], UtangPerson: ['Budi'], Piutang: ['Sari'] };
const ASSETS = [
  { id: 'a1', name: 'Emas Antam', type: 'Emas', symbol: 'XAU', quantity: 10, buyPrice: 1000000, value: 15000000 },
  { id: 'a2', name: 'Bitcoin', type: 'Crypto', symbol: 'BTC', quantity: 0.01, buyPrice: 900000000, value: 12000000 },
  { id: 'a3', name: 'Reksa Dana Pasar Uang', type: 'Saham', symbol: '', quantity: 0, buyPrice: 0, value: 5000000 },
  { id: 'a4', name: 'BBCA', type: 'Saham', symbol: 'BBCA', quantity: 100, buyPrice: 9000, value: 1000000 },
  { id: 'a5', name: 'ORI025', type: 'Other', symbol: '', quantity: 0, buyPrice: 0, value: 1000000 },
  { id: 'a6', name: 'Rumah Bekasi', type: 'Other', symbol: '', quantity: 0, buyPrice: 0, value: 500000000 },
  { id: 'a7', name: 'Deposito Mandiri', type: 'Cash', symbol: '', quantity: 0, buyPrice: 0, value: 20000000 },
  { id: 'a8', name: 'Mobil Avanza', type: 'Other', symbol: '', quantity: 0, buyPrice: 0, value: 150000000 },
  { id: 'a9', name: 'Laptop', type: 'Other', symbol: '', quantity: 0, buyPrice: 0, value: 15000000 },
  { id: 'a10', name: 'Tabungan USD', type: 'USD', symbol: 'USD', quantity: 100, buyPrice: 15500, value: 1600000 }
];
const ASSET_HISTORY = [
  { asset_id: 'a1', created_at: '2024-01-01T08:00:00Z' },
  { asset_id: 'a1', created_at: '2023-05-01T08:00:00Z' },
  { asset_id: 'a9', created_at: '2027-01-03T00:00:00Z' }
];

function rows(year = '2026') {
  return SPT.buildSptRows({
    wallets: WALLETS, transactions: TXS, transfers: TRANSFERS, assets: ASSETS,
    assetHistory: ASSET_HISTORY, entities: ENTITIES, year, core
  });
}
const byId = (list, id) => list.find((r) => r.id === id);

test('v3.29 SPT: tahun pajak bawaan Desember = tahun ini, selain itu tahun lalu', () => {
  assert.equal(SPT.defaultTaxYear('2026-12-28'), '2026');
  assert.equal(SPT.defaultTaxYear('2027-01-10'), '2026');
  assert.equal(SPT.defaultTaxYear('2027-03-31'), '2026');
  assert.equal(SPT.defaultTaxYear('2026-11-30'), '2025');
  assert.equal(SPT.defaultTaxYear('x'), '');
  assert.equal(SPT.buildSptRows({ today: '2027-02-01', core }).year, '2026');
});

test('v3.29 SPT: saldo dompet per tanggal memotong transaksi + transfer sesudah 31 Des', () => {
  const at2026 = SPT.walletBalancesAsOf(WALLETS, TXS, TRANSFERS, '2026-12-31', core);
  assert.equal(at2026['w-bca'], 4097500, '1jt + 5jt - 200rb - 1jt utang - 400rb piutang - (300rb + 2.500 biaya)');
  assert.equal(at2026['w-cash'], 100000, 'utang masuk bukan kas');
  assert.equal(at2026['w-gopay'], 300000);
  assert.equal(at2026['w-usd'], 80);
  assert.equal(at2026['w-cc'], -750000);
  const at2027 = SPT.walletBalancesAsOf(WALLETS, TXS, TRANSFERS, '2027-12-31', core);
  assert.equal(at2027['w-bca'], 1697500);
  assert.equal(at2027['w-cash'], 200000);
  // Paritas dengan saldo dompet hari ini bila semua tanggal tercakup.
  assert.deepEqual(SPT.walletBalancesAsOf(WALLETS, TXS, TRANSFERS, '2099-12-31', core), core.computeWalletBalances(WALLETS, TXS, TRANSFERS));
});

test('v3.29 SPT: kode dompet tunai 011, bank 012, e-wallet 019; valas manual; kartu kredit jadi utang', () => {
  assert.equal(SPT.walletHartaCode('cash'), '011');
  assert.equal(SPT.walletHartaCode('bank'), '012');
  assert.equal(SPT.walletHartaCode('ewallet'), '019');
  assert.equal(SPT.walletHartaCode('credit_card'), '');
  assert.equal(SPT.walletHartaCode('paylater'), '');
  assert.equal(SPT.walletHartaCode(undefined), '012', 'jenis tak dikenal = bank (sama dengan label dompet)');

  const r = rows();
  assert.equal(r.asOf, '2026-12-31');
  assert.deepEqual(byId(r.harta, 'w:w-cash'), { id: 'w:w-cash', source: 'wallet', code: '011', name: 'Dompet Tunai', year: '2025', value: 100000, note: '', included: true });
  assert.deepEqual(byId(r.harta, 'w:w-bca'), { id: 'w:w-bca', source: 'wallet', code: '012', name: 'BCA', year: '2025', value: 4097500, note: '', included: true });
  assert.equal(byId(r.harta, 'w:w-gopay').code, '019');
  assert.equal(byId(r.harta, 'w:w-gopay').year, '2026', 'tahun dari transfer masuk pertama');
  const usd = byId(r.harta, 'w:w-usd');
  assert.equal(usd.included, false);
  assert.equal(usd.value, 0);
  assert.match(usd.note, /^dompet USD: saldo .*80.* per 31 Des, konversi manual ke rupiah$/);
  assert.deepEqual(byId(r.utang, 'c:w-cc'), { id: 'c:w-cc', source: 'credit', code: '102', name: 'Kartu Kredit BCA', address: '', year: '2026', value: 750000, note: 'tagihan kartu kredit per 31 Des', included: true });
  assert.equal(byId(r.utang, 'c:w-pl'), undefined, 'PayLater tanpa tagihan tidak jadi baris');
  assert.equal(r.harta.some((x) => x.id.startsWith('c:')), false, 'kartu kredit bukan harta');
});

test('v3.29 SPT: pemetaan kode aset sesuai tipe nyata form aset + pilah nama', () => {
  const code = (a) => SPT.assetTaxCode(a).code;
  assert.equal(code({ type: 'Emas' }), '051');
  assert.equal(code({ type: 'Saham', name: 'BBCA' }), '032');
  assert.equal(code({ type: 'Reksadana' }), '036');
  assert.equal(code({ type: 'Obligasi' }), '034');
  assert.equal(code({ type: 'SBN' }), '034');
  assert.equal(code({ type: 'Crypto', name: 'Bitcoin' }), '039');
  assert.equal(code({ type: 'Properti' }), '061');
  assert.equal(code({ type: 'Kendaraan' }), '043');
  assert.equal(code({ type: 'Other', name: 'Laptop' }), '059');
  assert.equal(code({ type: 'Lainnya' }), '059');
  assert.equal(code({ type: 'USD' }), '019');
  assert.equal(code({ type: 'Cash', name: 'Tabungan BCA' }), '012');
  assert.equal(code({ type: 'Cash', name: 'Uang tunai darurat' }), '011');
  assert.equal(code({ type: 'Cash', name: 'Rumah tangga' }), '012', 'tipe Cash tidak bisa jadi properti');
  assert.deepEqual(SPT.assetTaxCode({ type: 'Saham', name: 'Reksa Dana Saham X' }), { code: '036', guessed: true });
  assert.deepEqual(SPT.assetTaxCode({ type: 'Saham', name: 'SBR013' }), { code: '034', guessed: true });
  assert.deepEqual(SPT.assetTaxCode({ type: 'Other', name: 'Sepeda Motor Vario' }), { code: '042', guessed: true });
  assert.deepEqual(SPT.assetTaxCode({ type: 'Other', name: 'Logam mulia 5g' }), { code: '051', guessed: true });
  assert.deepEqual(SPT.assetTaxCode({ type: 'misteri', name: 'Mobil' }), { code: '043', guessed: true });
  assert.deepEqual(SPT.assetTaxCode({ type: 'Emas', name: 'Rumah emas' }), { code: '051', guessed: false }, 'tipe pasti tidak ditebak ulang');

  // Semua tipe di form Tambah Aset punya kode.
  const modal = read('web/ui-feat-modals.js');
  const select = modal.slice(modal.indexOf('<select id="asset-type"'), modal.indexOf('</select>', modal.indexOf('<select id="asset-type"')));
  const types = [...select.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(types, ['Crypto', 'Emas', 'USD', 'Saham', 'Cash', 'Other']);
  for (const type of types) assert.match(code({ type }), /^0\d\d$/, `tipe ${type}`);
});

test('v3.29 SPT: nilai aset = harga perolehan bila ada, selain itu nilai kini bercatatan; tahun dari riwayat', () => {
  const r = rows();
  assert.deepEqual(byId(r.harta, 'a:a1'), { id: 'a:a1', source: 'asset', code: '051', name: 'Emas Antam', year: '2023', value: 10000000, note: '10 gram', included: true });
  assert.equal(byId(r.harta, 'a:a2').value, 9000000, '0,01 x 900jt, bukan nilai pasar 12jt');
  assert.equal(byId(r.harta, 'a:a2').note, '0,01 BTC');
  assert.deepEqual(byId(r.harta, 'a:a3'), { id: 'a:a3', source: 'asset', code: '036', name: 'Reksa Dana Pasar Uang', year: '', value: 5000000, note: 'nilai kini, ganti dengan harga perolehan; kode ditebak dari nama, periksa', included: true });
  assert.equal(byId(r.harta, 'a:a4').note, 'BBCA 100 unit');
  assert.equal(byId(r.harta, 'a:a5').code, '034');
  assert.equal(byId(r.harta, 'a:a6').code, '061');
  assert.equal(byId(r.harta, 'a:a7').code, '014');
  assert.equal(byId(r.harta, 'a:a8').code, '043');
  const late = byId(r.harta, 'a:a9');
  assert.equal(late.year, '2027');
  assert.equal(late.included, false, 'aset tercatat sesudah 31 Des tidak disertakan');
  assert.match(late.note, /tercatat pertama setelah 31 Des 2026/);
  assert.equal(byId(r.harta, 'a:a10').value, 1550000);
  assert.match(byId(r.harta, 'a:a10').note, /valas, cek kurs pajak 31 Des/);
  assert.equal(SPT.assetAcquisitionYear({ id: 'a1' }, ASSET_HISTORY), '2023');
  assert.equal(SPT.assetAcquisitionYear({ id: 'zz' }, ASSET_HISTORY), '');
  assert.deepEqual(SPT.assetReportedValue({ quantity: 2, buyPrice: 1500.4, value: 9 }), { value: 3001, basis: 'cost' });
  assert.deepEqual(SPT.assetReportedValue({ quantity: 0, buyPrice: 0, value: 7 }), { value: 7, basis: 'current' });
});

test('v3.29 SPT: utang/piutang per 31 Des memakai rumus ui-debts.js, kode 101/109, tahun dari transaksi tertua', () => {
  assert.match(read('web/ui-debts.js'), /\/\^\(UtangApp\|UtangPerson\|Piutang\) - \(\.\+\)\$\/i/);
  assert.match(read('web/ui-lampiran-spt.js'), /\/\^\(UtangApp\|UtangPerson\|Piutang\) - \(\.\+\)\$\/i/);
  const debts = SPT.debtBalancesAsOf(TXS, ENTITIES, WALLETS, '2026-12-31', core);
  assert.deepEqual(debts.UtangApp, [
    { name: 'Kredivo', balance: 2000000, firstDate: '2024-02-10' },
    { name: 'Akulaku', balance: 0, firstDate: '' }
  ]);
  assert.deepEqual(debts.UtangPerson, [{ name: 'Budi', balance: 500000, firstDate: '2025-07-07' }]);
  assert.deepEqual(debts.Piutang, [{ name: 'Sari', balance: 400000, firstDate: '2026-02-02' }]);
  assert.deepEqual(debts.other, [{ name: 'Utang Spinjam', balance: 250000, firstDate: '2026-03-03', piutang: false }]);
  assert.equal(SPT.debtBalancesAsOf(TXS, ENTITIES, WALLETS, '2027-12-31', core).UtangApp[0].balance, 0, 'lunas 2027');

  const r = rows();
  assert.deepEqual(r.utang.map((u) => [u.code, u.name, u.year, u.value, u.included]), [
    ['102', 'Kartu Kredit BCA', '2026', 750000, true],
    ['109', 'Utang Spinjam', '2026', 250000, true],
    ['101', 'Kredivo', '2024', 2000000, true],
    ['109', 'Budi', '2025', 500000, true]
  ]);
  assert.deepEqual(byId(r.harta, 'p:Sari'), { id: 'p:Sari', source: 'piutang', code: '021', name: 'Piutang Sari', year: '2026', value: 400000, note: '', included: true });
  assert.deepEqual(SPT.sptTotals(r), { harta: 702347500, utang: 3500000 });
});

test('v3.29 SPT: CSV aman formula + hanya baris disertakan + total; input nominal', () => {
  const state = {
    year: '2026',
    harta: [
      { code: '059', name: '=HYPERLINK("x")', year: '2020', value: 1000, note: 'a, b', included: true },
      { code: '012', name: 'Tidak ikut', year: '', value: 5, note: '', included: false }
    ],
    utang: [{ code: '101', name: 'Bank', address: 'Jl. A, No. 1', year: '2024', value: 2000, note: '', included: true }]
  };
  const csv = SPT.buildSptCsv(state);
  assert.ok(csv.startsWith('\ufeff'), 'BOM untuk Excel');
  assert.deepEqual(csv.slice(1).split('\r\n'), [
    'bagian,no,kode,nama,tahun,nilai_rupiah,keterangan,alamat_pemberi_pinjaman',
    'HARTA,1,059,"\'=HYPERLINK(""x"")",2020,1000,"a, b",',
    'UTANG,1,101,Bank,2024,2000,,"Jl. A, No. 1"',
    'TOTAL_HARTA,,,,,1000,,',
    'TOTAL_UTANG,,,,,2000,,'
  ]);
  assert.equal(SPT.csvEscapeCell(' -1'), "' -1");
  assert.equal(SPT.parseRupiahInput('12.500.000'), 12500000);
  assert.equal(SPT.parseRupiahInput('12.500.000,75'), 12500000);
  assert.equal(SPT.parseRupiahInput('Rp 1.000'), 1000);
  assert.equal(SPT.parseRupiahInput(''), 0);
  assert.equal(SPT.parseRupiahInput('abc'), 0);
});

// Excel locale id-ID memakai ';' sebagai pemisah daftar: segmen
// sesudah ';' bisa jadi sel sendiri dan dievaluasi sebagai formula.
const SEMICOLON_CASES = [
  ['x;=1+1', '"x;\'=1+1"'],
  ['Tabungan;=HYPERLINK("http://evil.example","klik")', '"Tabungan;\'=HYPERLINK(""http://evil.example"",""klik"")"'],
  ['a; @SUM(A1)', '"a;\' @SUM(A1)"'],
  ['a;;+1', '"a;;\'+1"'],
  [';-2', '";\'-2"'],
  ['\tdata', "'\tdata"],
  ['\r=1', '"\'\r=1"'],
  ['kopi; susu', '"kopi; susu"'],
  ['=1', "'=1"],
  [' =2+2', "' =2+2"],
  ['a =2+2', 'a =2+2'],
  ['Gaji, bonus', '"Gaji, bonus"'],
  ['biasa', 'biasa']
];

function loadUiExport() {
  const sandbox = { console, localStorage: { getItem: () => null } };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-export.js'), sandbox);
  return sandbox;
}

test('v3.29 SPT CSV: formula sesudah ; (Excel id-ID) dan tab/CR dinetralkan, paritas dengan ui-export.js', () => {
  const exportCell = loadUiExport().csvEscapeCell;
  for (const [input, expected] of SEMICOLON_CASES) {
    assert.equal(SPT.csvEscapeCell(input), expected, `SPT: ${JSON.stringify(input)}`);
    assert.equal(exportCell(input), SPT.csvEscapeCell(input), `paritas ui-export: ${JSON.stringify(input)}`);
  }
  const csv = SPT.buildSptCsv({
    year: '2026',
    harta: [{ code: '012', name: 'Tabungan;=HYPERLINK("http://evil.example","klik")', year: '2024', value: 1, note: 'x;=1+1', included: true }],
    utang: []
  });
  const row = csv.slice(1).split('\r\n')[1];
  assert.equal(row, 'HARTA,1,012,"Tabungan;\'=HYPERLINK(""http://evil.example"",""klik"")",2024,1,"x;\'=1+1",');
  assert.doesNotMatch(csv, /;=|;\s*[+\-@|%]\d/, 'tidak ada segmen sesudah ; yang diawali pemicu formula');
});

test('v3.29 SPT: PDF memuat dua tabel (harta, utang) dengan total dan disclaimer', () => {
  class FakeDoc {
    constructor() {
      this.tables = [];
      this.texts = [];
      this.internal = { pageSize: { getWidth: () => 210, getHeight: () => 297 }, getNumberOfPages: () => 1 };
      this.lastAutoTable = { finalY: 120 };
    }
    setFont() {} setFontSize() {} setTextColor() {} setFillColor() {} setDrawColor() {}
    roundedRect() {} addPage() {} setPage() {}
    text(t) { this.texts.push(Array.isArray(t) ? t.join(' ') : String(t)); }
    splitTextToSize(t) { return [t]; }
    autoTable(o) { this.tables.push(o); }
  }
  const r = rows();
  const doc = SPT.buildSptPdf(FakeDoc, r, '28 Desember 2026');
  assert.equal(doc.tables.length, 2);
  assert.equal(doc.tables[0].body.length, r.harta.filter((x) => x.included).length);
  assert.deepEqual(doc.tables[0].foot, [['', '', 'Jumlah', '', { content: '702.347.500', styles: { halign: 'right' } }, '']]);
  assert.ok(doc.tables[1].head[0].includes('Alamat'));
  assert.deepEqual(doc.tables[1].foot, [['', '', 'Jumlah', '', '', { content: '3.500.000', styles: { halign: 'right' } }, '']]);
  const text = doc.texts.join('\n');
  assert.match(text, /Daftar Harta dan Utang/);
  assert.match(text, /Per 31 Desember 2026/);
  assert.match(text, /bukan nasihat pajak/);
  assert.match(text, /bukan dokumen resmi DJP/);
});

/* ---------------- Pratinjau: suntingan hanya di sesi ---------------- */

function loadPreview(DB) {
  const els = {};
  const saved = [];
  const rendered = [];
  const el = (id) => (els[id] = els[id] || { id, textContent: '', querySelectorAll: () => [], classList: { toggle() {} } });
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    Intl, Promise, Date, Math, JSON, Object, Array, Number, String, Set, Map,
    DB,
    localToday: () => '2026-12-28',
    t: (k) => k,
    escapeHtmlJS: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    mkActionAttrs: (a) => 'data-action="' + a + '"',
    renderHtml: (target, html) => { rendered.push(html); },
    getSwalClass: () => '',
    Swal: { fire: async (opts) => { rendered.push(opts.html); if (opts.didOpen) opts.didOpen(); return {}; } },
    saveOrShareFile: async (data, name, mime) => { saved.push({ data, name, mime }); },
    document: { body: {}, head: { appendChild() {} }, createElement: () => ({}), getElementById: el, querySelector: () => null }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/finance-analysis-core.js'), sandbox);
  vm.runInContext(read('web/ui-lampiran-spt.js'), sandbox);
  return { sandbox, els, saved, rendered };
}

test('v3.29 SPT pratinjau: suntingan sesi tidak menulis DB, CSV mengikuti suntingan, reset kembali ke data', async () => {
  const DB = { wallets: WALLETS, transactions: TXS, transfers: TRANSFERS, assets: ASSETS, assetHistory: ASSET_HISTORY, entities: ENTITIES };
  const before = JSON.stringify(DB);
  const p = loadPreview(DB);
  await p.sandbox.openLampiranSpt();
  assert.equal(p.els['mkSpt-harta-total'].textContent, 'Rp 702.347.500');
  assert.equal(p.els['mkSpt-utang-total'].textContent, 'Rp 3.500.000');

  p.sandbox.sptEditRow('harta', 0, 'value', '1.234.567');
  p.sandbox.sptEditRow('harta', 1, 'included', false);
  p.sandbox.sptEditRow('utang', 2, 'address', 'Jl. Sudirman 1, Jakarta');
  p.sandbox.sptEditRow('harta', 0, 'year', '20x19');
  assert.equal(p.els['mkSpt-harta-total'].textContent, 'Rp 699.384.567');
  await p.sandbox.sptDownloadCsv();
  assert.equal(p.saved.length, 1);
  assert.equal(p.saved[0].name, 'Lampiran_SPT_Harta_Utang_2026.csv');
  assert.equal(p.saved[0].mime, 'text/csv;charset=utf-8');
  assert.match(p.saved[0].data, /HARTA,1,011,Dompet Tunai,2019,1234567,,/);
  assert.doesNotMatch(p.saved[0].data, /,012,BCA,/, 'baris yang dikeluarkan tidak ikut');
  assert.match(p.saved[0].data, /UTANG,3,101,Kredivo,2024,2000000,,"Jl\. Sudirman 1, Jakarta"/);

  await p.sandbox.openLampiranSpt('2026');
  assert.equal(p.els['mkSpt-harta-total'].textContent, 'Rp 699.384.567', 'suntingan bertahan selama sesi');
  p.sandbox.sptReset();
  assert.equal(p.els['mkSpt-harta-total'].textContent, 'Rp 702.347.500', 'reset kembali ke data');
  p.sandbox.sptSetYear('2025');
  assert.notEqual(p.els['mkSpt-harta-total'].textContent, 'Rp 702.347.500');
  assert.equal(JSON.stringify(DB), before, 'DB tidak pernah diubah');
  assert.ok(p.rendered.join('\n').includes('spt.disclaimer'), 'disclaimer tampil');
});

test('v3.29 SPT pratinjau: nama dompet/aset ter-escape di markup', async () => {
  const DB = { wallets: [{ id: 'x', name: '"><img src=x onerror=alert(1)>', kind: 'bank', currency: 'IDR', openingBalance: 10 }], transactions: [], transfers: [], assets: [], entities: {} };
  const p = loadPreview(DB);
  await p.sandbox.openLampiranSpt('2026');
  const html = p.rendered.join('\n');
  assert.ok(!html.includes('<img src=x'), 'nama mentah tidak boleh masuk markup');
  assert.match(html, /value="&quot;&gt;&lt;img src=x onerror=alert\(1\)&gt;"/);
});

/* ---------------- Wiring ---------------- */

function parseArray(src, name) {
  const m = new RegExp(`(?:const|var) ${name} = \\[([\\s\\S]*?)\\];`).exec(src);
  assert.ok(m, name);
  return [...m[1].replace(/\/\/[^\n]*/g, '').matchAll(/'([^']+\.js)'/g)].map((x) => x[1]);
}

test('v3.29 SPT wiring: tombol Aset + menu Ekspor Laporan, modul lazy, jsPDF malas, hanya membaca', () => {
  const aset = read('src/aset.html');
  const laporan = read('src/laporan.html');
  assert.match(aset, /data-action="openLampiranSpt"[^>]*data-i18n-title="aset\.spt_title"/);
  assert.match(aset, /data-i18n="aset\.spt"/);
  const exportMenu = laporan.slice(laporan.indexOf('id="lapExportMenu"'), laporan.indexOf('</details>', laporan.indexOf('id="lapExportMenu"')));
  assert.match(exportMenu, /data-action="openLampiranSpt"/);
  assert.match(exportMenu, /data-i18n="lap\.spt"/);

  const build = read('build.mjs');
  const lazySrc = read('web/lazy-modules.js');
  assert.ok(parseArray(build, 'LAZY_MODULES').includes('ui-lampiran-spt.js'));
  assert.deepEqual(parseArray(build, 'LAZY_MODULES'), parseArray(lazySrc, 'LAZY_MODULE_FILES'));
  assert.match(lazySrc, /openLampiranSpt: 'ui-lampiran-spt\.js',/);
  for (const group of ['WEB_MODULES', 'UI_CORE_MODULES', 'UI_FEATURES_MODULES', 'UI_PRO_MODULES']) {
    assert.ok(!parseArray(build, group).includes('ui-lampiran-spt.js'), `tidak eager di ${group}`);
  }

  const src = read('web/ui-lampiran-spt.js');
  assert.match(src, /root\.ensureJsPdf\(\)/, 'jsPDF + autotable lewat lazy-vendors');
  assert.match(src, /saveOrShareFile\(doc\.output\('blob'\)/);
  assert.match(src, /saveOrShareFile\(buildSptCsv\(spt\)/);
  assert.doesNotMatch(src, /callServer|refreshFromServer|localStorage\.setItem|sessionStorage|\.innerHTML\s*=|insertAdjacentHTML/,
    'Lampiran SPT hanya membaca: tanpa tulis server/storage');
  assert.doesNotMatch(src, /\son(click|change|input|keydown)=/);
});

test('v3.29 SPT i18n: semua kunci spt.* yang dipakai ada di ID dan EN', () => {
  const html = read('src/i18n.html');
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  const dict = vm.runInNewContext(`${m[1]}\n({ id: I18N.id, en: I18N.en });`, {
    localStorage: { getItem: () => 'id', setItem() {} }, document: { addEventListener() {}, querySelectorAll: () => [] }, window: {}
  });
  const used = new Set(['lap.spt', 'aset.spt', 'aset.spt_title']);
  for (const k of read('web/ui-lampiran-spt.js').matchAll(/['"](spt\.[a-z_]+)['"]/g)) used.add(k[1]);
  assert.ok(used.size >= 25, `kunci spt.* terkumpul ${used.size}`);
  for (const key of used) {
    assert.ok(Object.prototype.hasOwnProperty.call(dict.id, key), `ID: ${key}`);
    assert.ok(Object.prototype.hasOwnProperty.call(dict.en, key), `EN: ${key}`);
  }
});
