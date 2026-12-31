// v3.40 Gelombang 4 — pola tagihan → jadwal → pengingat H-3.
// Mengunci: deteksi tagihan bulanan dari riwayat pengeluaran (>= 3
// bulan berturut-turut, tanggal ±3 hari, nominal ±10%), batas bulan,
// akhir bulan 28–31, hasil identik di beberapa zona waktu, pola yang
// sudah terjadwal/diabaikan tidak diusulkan, H-3 (kartu Dashboard +
// notifikasi lokal), dan wiring lazy/build tanpa penulisan otomatis.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const core = require('../web/finance-analysis-core.js');
const PT = require('../web/ui-pola-tagihan.js');
const JT = require('../web/ui-jatuh-tempo.js');

const read = (p) => fs.readFileSync(p, 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));
const WALLETS = [
  { id: 'w-bca', name: 'BCA', kind: 'bank', currency: 'IDR' },
  { id: 'w-usd', name: 'Wise', kind: 'bank', currency: 'USD' }
];
let seq = 0;
const out = (tanggal, nominal, keterangan, kategori, extra) => Object.assign({
  id: 'x' + (++seq), tanggal, tipe: 'Pengeluaran', kategori: kategori || 'Tagihan',
  nominal, keterangan: keterangan || '', walletId: 'w-bca'
}, extra || {});
const detect = (txs, recurring, opts) => plain(PT.detectBillPatterns(txs, recurring || [], Object.assign({ core, wallets: WALLETS }, opts)));

test('catatan dinormalkan: angka, tanda baca, nama bulan dibuang; terlalu pendek = kosong', () => {
  assert.equal(PT.normalizeBillNote('Listrik PLN Jan 2026!'), 'listrik pln');
  assert.equal(PT.normalizeBillNote('Tagihan Indihome bulan November'), 'tagihan indihome');
  assert.equal(PT.normalizeBillNote('Iuran BPJS (rutin)'), 'iuran bpjs');
  assert.equal(PT.normalizeBillNote('ab'), '');
  assert.equal(PT.normalizeBillNote('Iuran bulanan'), 'iuran bulanan', 'kata "bulanan" bukan nama bulan');
});

test('pola dasar: 4 bulan berturut-turut, tanggal ±3, nominal ±10% → satu usulan "~5"', () => {
  const res = detect([
    out('2026-09-05', 350000, 'Listrik PLN'),
    out('2026-10-07', 360000, 'Listrik PLN'),
    out('2026-11-04', 345000, 'Listrik PLN'),
    out('2026-12-06', 355000, 'Listrik PLN')
  ], [], { today: '2026-12-20' });
  assert.equal(res.length, 1, 'pola kategori "Tagihan" yang sama tidak diusulkan dua kali');
  const c = res[0];
  assert.equal(c.key, 'bill|n:listrik pln');
  assert.equal(c.name, 'Listrik PLN');
  assert.equal(c.kategori, 'Tagihan');
  assert.equal(c.dayOfMonth, 5);
  assert.equal(c.endOfMonth, false);
  assert.equal(c.nominal, 352500, 'median');
  assert.equal(c.months, 4);
  assert.equal(c.firstMonth, '2026-09');
  assert.equal(c.lastMonth, '2026-12');
  assert.equal(c.nextDate, '2027-01-05');
  assert.equal(c.walletId, 'w-bca');
});

test('urutan usulan: tagihan bernominal tetap di atas belanja bulanan yang kebetulan stabil (±9,9%)', () => {
  const res = detect([
    out('2026-09-10', 1990000, 'Makan & Belanja Harian', 'Makanan'),
    out('2026-10-10', 1810000, 'Makan & Belanja Harian', 'Makanan'),
    out('2026-11-10', 1630000, 'Makan & Belanja Harian', 'Makanan'),
    out('2026-09-05', 150000, 'Iuran BPJS Kesehatan'),
    out('2026-10-06', 150000, 'Iuran BPJS Kesehatan'),
    out('2026-11-05', 150000, 'Iuran BPJS Kesehatan')
  ], [], { today: '2026-11-20' });
  assert.deepEqual(res.map((c) => c.name), ['Iuran BPJS Kesehatan', 'Makan & Belanja Harian']);
  assert.equal(res[0].deviation, 0);
  assert.ok(res[1].deviation > 0.09 && res[1].deviation <= 0.1);
});

test('bukan pola: bulan bolong, tanggal lewat ±3, nominal di luar ±10%, sudah lama berhenti', () => {
  assert.deepEqual(detect([out('2026-09-05', 100000, 'Air PDAM'), out('2026-11-05', 100000, 'Air PDAM'), out('2026-12-05', 100000, 'Air PDAM')], [], { today: '2026-12-20' }), [], 'Oktober bolong');
  assert.deepEqual(detect([out('2026-09-05', 100000, 'Air PDAM'), out('2026-10-10', 100000, 'Air PDAM'), out('2026-11-05', 100000, 'Air PDAM')], [], { today: '2026-11-20' }), [], 'Oktober geser 5 hari');
  assert.deepEqual(detect([out('2026-09-05', 100000, 'Air PDAM'), out('2026-10-05', 112000, 'Air PDAM'), out('2026-11-05', 100000, 'Air PDAM')], [], { today: '2026-11-20' }), [], '+12% dari median');
  assert.equal(detect([out('2026-09-05', 100000, 'Air PDAM'), out('2026-10-05', 109000, 'Air PDAM'), out('2026-11-05', 100000, 'Air PDAM')], [], { today: '2026-11-20' }).length, 1, '+9% masih stabil');
  assert.deepEqual(detect([out('2026-01-05', 100000, 'Air PDAM'), out('2026-02-05', 100000, 'Air PDAM'), out('2026-03-05', 100000, 'Air PDAM')], [], { today: '2026-08-01' }), [], 'berhenti sejak Maret');
  assert.deepEqual(detect([out('2026-10-05', 100000, 'Air PDAM'), out('2026-11-05', 100000, 'Air PDAM')], [], { today: '2026-11-20' }), [], 'baru 2 bulan');
});

test('kenaikan harga lama tidak menggagalkan pola yang stabil sesudahnya', () => {
  const res = detect([
    out('2026-08-10', 100000, 'Internet Rumah', 'Internet'),
    out('2026-09-10', 150000, 'Internet Rumah', 'Internet'),
    out('2026-10-11', 150000, 'Internet Rumah', 'Internet'),
    out('2026-11-09', 152000, 'Internet Rumah', 'Internet')
  ], [], { today: '2026-12-02' });
  assert.equal(res.length, 1);
  assert.equal(res[0].months, 3);
  assert.equal(res[0].nominal, 150000);
  assert.equal(res[0].firstMonth, '2026-09');
  assert.equal(res[0].nextDate, '2026-12-10');
});

test('batas bulan: bayar 30 Des untuk tagihan ~tgl 1 dihitung milik Januari', () => {
  const res = detect([
    out('2025-12-30', 1500000, 'Kos Bu Ani', 'Rumah'),
    out('2026-02-01', 1500000, 'Kos Bu Ani', 'Rumah'),
    out('2026-03-02', 1500000, 'Kos Bu Ani', 'Rumah')
  ], [], { today: '2026-03-10' });
  assert.equal(res.length, 1);
  assert.equal(res[0].dayOfMonth, 1);
  assert.equal(res[0].months, 3);
  assert.equal(res[0].firstMonth, '2026-01', 'Desember 30 ditambatkan ke Januari');
  assert.equal(res[0].lastMonth, '2026-03');
  assert.equal(res[0].nextDate, '2026-04-01');
});

test('akhir bulan 28–31: tgl 31/28/31/30 = "akhir bulan" (jadwal tgl 31, di-clamp), termasuk kabisat', () => {
  const eom = detect([
    out('2026-01-31', 2000000, 'Sewa Gudang', 'Rumah'),
    out('2026-02-28', 2000000, 'Sewa Gudang', 'Rumah'),
    out('2026-03-31', 2000000, 'Sewa Gudang', 'Rumah'),
    out('2026-04-30', 2000000, 'Sewa Gudang', 'Rumah')
  ], [], { today: '2026-05-10' });
  assert.equal(eom.length, 1);
  assert.equal(eom[0].endOfMonth, true);
  assert.equal(eom[0].dayOfMonth, 31);
  assert.equal(eom[0].months, 4);
  assert.equal(eom[0].nextDate, '2026-05-31');
  const leap = detect([
    out('2028-01-31', 500000, 'Cicilan Motor', 'Kendaraan'),
    out('2028-02-29', 500000, 'Cicilan Motor', 'Kendaraan'),
    out('2028-03-31', 500000, 'Cicilan Motor', 'Kendaraan')
  ], [], { today: '2028-04-15' });
  assert.equal(leap.length, 1);
  assert.equal(leap[0].endOfMonth, true);
  assert.equal(leap[0].nextDate, '2028-04-30');
  const thirty = detect([
    out('2026-01-30', 750000, 'Asuransi', 'Kesehatan'),
    out('2026-02-28', 750000, 'Asuransi', 'Kesehatan'),
    out('2026-03-30', 750000, 'Asuransi', 'Kesehatan')
  ], [], { today: '2026-04-05' });
  assert.equal(thirty.length, 1);
  assert.equal(thirty[0].dayOfMonth, 30, 'tgl 30 rutin (Februari 28) tetap ~30, bukan akhir bulan');
  assert.equal(thirty[0].endOfMonth, false);
  assert.equal(thirty[0].nextDate, '2026-04-30');
});

test('dua zona waktu (dan lebih): hasil deteksi + H-3 identik', () => {
  const txs = [
    out('2025-12-30', 1500000, 'Kos Bu Ani', 'Rumah'),
    out('2026-02-01', 1500000, 'Kos Bu Ani', 'Rumah'),
    out('2026-03-02', 1500000, 'Kos Bu Ani', 'Rumah'),
    out('2026-01-31', 99000, 'Domain', 'Internet'),
    out('2026-02-28', 99000, 'Domain', 'Internet'),
    out('2026-03-31', 99000, 'Domain', 'Internet')
  ];
  const recurring = [{ id: 'r', tipe: 'Pengeluaran', kategori: 'Sewa', nominal: 1, dayOfMonth: 31, frequency: 'monthly', active: 'true' }];
  const prev = process.env.TZ;
  const results = [];
  try {
    for (const tz of ['UTC', 'Asia/Jakarta', 'America/Los_Angeles', 'Pacific/Kiritimati']) {
      process.env.TZ = tz;
      const items = JT.computeDueItems({ core, recurring, today: '2026-03-28', horizonDays: 40 });
      results.push(JSON.stringify([detect(txs, [], { today: '2026-03-31' }), items, JT.h3Notifications(items, '2026-03-28')]));
    }
  } finally {
    if (prev === undefined) delete process.env.TZ; else process.env.TZ = prev;
  }
  assert.equal(new Set(results).size, 1, 'zona waktu tidak mengubah hasil');
  const parsed = JSON.parse(results[0]);
  assert.equal(parsed[0].length, 2);
  assert.deepEqual(parsed[1].map((it) => it.dueDate), ['2026-03-31', '2026-04-30']);
});

test('pola yang sudah terjadwal (aktif/dijeda) atau ditandai langganan tidak diusulkan; diabaikan tetap hilang', () => {
  const txs = [out('2026-09-05', 350000, 'Listrik PLN'), out('2026-10-05', 350000, 'Listrik PLN'), out('2026-11-05', 350000, 'Listrik PLN')];
  const base = { today: '2026-11-20' };
  assert.equal(detect(txs, [], base).length, 1);
  assert.deepEqual(detect(txs, [{ tipe: 'Pengeluaran', kategori: 'Tagihan', keterangan: 'Listrik PLN', nominal: 1, active: 'false' }], base), [], 'catatan sama, walau dijeda');
  assert.deepEqual(detect(txs, [{ tipe: 'Pengeluaran', kategori: 'tagihan', keterangan: 'Lain', nominal: 330000, active: true }], base), [], 'kategori sama + nominal ±10%');
  assert.equal(detect(txs, [{ tipe: 'Pengeluaran', kategori: 'Tagihan', keterangan: 'Lain', nominal: 900000 }], base).length, 1, 'kategori sama tapi nominal jauh = jadwal lain');
  assert.equal(detect(txs, [{ tipe: 'Pemasukan', kategori: 'Tagihan', keterangan: 'Listrik PLN', nominal: 350000 }], base).length, 1, 'jadwal pemasukan tidak menutup');
  assert.deepEqual(detect(txs, [], Object.assign({ dismissedKeys: ['bill|n:listrik pln'] }, base)), []);
  assert.deepEqual(detect(txs, [], Object.assign({ subscriptions: [{ name: 'Listrik PLN', kategori: 'Tagihan', nominal: 350000 }] }, base)), []);
});

test('bukan tagihan: belanja harian, pemasukan, valas, posting rutin, split/reimburse, transfer', () => {
  const daily = [];
  for (let m = 9; m <= 11; m += 1) {
    for (let d = 1; d <= 28; d += 1) daily.push(out('2026-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'), 25000, 'Kopi', 'Makanan'));
  }
  assert.deepEqual(detect(daily, [], { today: '2026-11-29' }), [], 'kopi harian harga sama bukan tagihan');
  const mk = (extra, kategori) => [9, 10, 11].map((m) => out('2026-' + m.toString().padStart(2, '0') + '-05', 200000, 'Netflix', kategori || 'Hiburan', extra));
  assert.deepEqual(detect(mk({ tipe: 'Pemasukan' }), [], { today: '2026-11-20' }), []);
  assert.deepEqual(detect(mk({ walletId: 'w-usd' }), [], { today: '2026-11-20' }), [], 'valas');
  assert.deepEqual(detect(mk({ source: 'recurring' }), [], { today: '2026-11-20' }), [], 'hasil posting jadwal');
  assert.deepEqual(detect(mk({ splitGroupId: 'g' }), [], { today: '2026-11-20' }), []);
  assert.deepEqual(detect(mk({}, 'Transfer Keluar'), [], { today: '2026-11-20' }), []);
  assert.deepEqual(detect(mk({}, 'Utang - Budi'), [], { today: '2026-11-20' }), [], 'utang bukan arus');
  assert.deepEqual(detect(mk({ tanggal: '2027-01-05' }), [], { today: '2026-11-20' }), [], 'tanggal masa depan diabaikan');
});

test('cadangan kategori: catatan berbeda tiap bulan, kategori sama → nama = kategori, catatan form kosong', () => {
  const res = detect([
    out('2026-09-12', 385000, 'Indihome Sep', 'Internet'),
    out('2026-10-12', 385000, 'bayar wifi', 'Internet'),
    out('2026-11-13', 385000, 'tagihan indihome bulan nov', 'Internet')
  ], [], { today: '2026-11-20' });
  assert.equal(res.length, 1);
  assert.equal(res[0].key, 'bill|c:internet');
  assert.equal(res[0].name, 'Internet');
  assert.equal(res[0].keterangan, '');
  assert.equal(res[0].dayOfMonth, 12);
});

/* ---------------- H-3 jatuh tempo ---------------- */

function dueInput(extra) {
  return Object.assign({
    core,
    today: '2026-12-28',
    recurring: [
      { id: 'r-sewa', tipe: 'Pengeluaran', kategori: 'Rumah', keterangan: 'Sewa', nominal: 2000000, dayOfMonth: 31, frequency: 'monthly', active: 'true' },
      { id: 'r-net', tipe: 'Pengeluaran', kategori: 'Internet', keterangan: '', nominal: 385000, dayOfMonth: 28, frequency: 'monthly', active: true },
      { id: 'r-pause', tipe: 'Pengeluaran', kategori: 'Gym', nominal: 1, dayOfMonth: 29, frequency: 'monthly', active: 'false' },
      { id: 'r-gaji', tipe: 'Pemasukan', kategori: 'Gaji', nominal: 9, dayOfMonth: 30, frequency: 'monthly', active: true },
      { id: 'r-laundry', tipe: 'Pengeluaran', kategori: 'Rumah', keterangan: 'Laundry', nominal: 60000, frequency: 'weekly', intervalCount: 1, anchorDate: '2026-12-30', active: true }
    ],
    wallets: [
      { id: 'w-cc', name: 'Kartu BCA', kind: 'credit_card', dueDay: 30, currency: 'IDR' },
      { id: 'w-pl', name: 'PayLater Kosong', kind: 'paylater', dueDay: 29, currency: 'IDR' }
    ],
    balances: { 'w-cc': -1250000, 'w-pl': 0 },
    debtDueDates: { 'UtangApp::Kredivo': '2026-12-29', 'UtangPerson::Sari': '2027-01-02', 'UtangPerson::Jauh': '2027-03-01', 'X::Rusak': 'kapan-kapan' },
    horizonDays: 40
  }, extra || {});
}

test('H-3: sumber jatuh tempo (rutin, kartu terpakai, tempo utang) terurut; dijeda/pemasukan/kartu kosong tidak ikut', () => {
  const items = plain(JT.computeDueItems(dueInput()));
  const near = items.filter((it) => it.daysLeft <= 5).map((it) => [it.dueDate, it.source, it.label, it.daysLeft]);
  assert.deepEqual(near, [
    ['2026-12-28', 'recurring', 'Internet', 0],
    ['2026-12-29', 'debt', 'Kredivo', 1],
    ['2026-12-30', 'recurring', 'Laundry', 2],
    ['2026-12-30', 'credit', 'Kartu BCA', 2],
    ['2026-12-31', 'recurring', 'Sewa', 3],
    ['2027-01-02', 'debt', 'Sari', 5]
  ]);
  assert.ok(!items.some((it) => /Gym|Gaji|PayLater|Jauh|Rusak/.test(it.label)));
  assert.equal(items.find((it) => it.source === 'credit').nominal, 1250000, 'nominal kartu = terpakai');
  assert.equal(items.find((it) => it.label === 'Kredivo').nominal, null, 'utang tanpa angka karangan');
});

test('H-3 kartu Dashboard: 0–3 hari, rutin hari-H dilewati (sudah di banner Siap Catat), bisa disembunyikan', () => {
  const items = JT.computeDueItems(dueInput());
  const card = JT.dueSoonForCard(items, {}).map((it) => it.label);
  assert.deepEqual(card, ['Kredivo', 'Laundry', 'Kartu BCA', 'Sewa']);
  const hidden = JT.dueSoonForCard(items, { 'debt:UtangApp::Kredivo|2026-12-29': '2026-12-29' }).map((it) => it.label);
  assert.deepEqual(hidden, ['Laundry', 'Kartu BCA', 'Sewa']);
});

test('H-3 notifikasi: tanggal = jatuh tempo − 3 (lintas tahun/akhir bulan), yang lewat dibuang, id berurutan, maks 20', () => {
  const items = JT.computeDueItems(dueInput());
  const notes = plain(JT.h3Notifications(items, '2026-12-28'));
  assert.ok(notes.length > 0 && notes.length <= JT.NOTIF_MAX);
  assert.deepEqual(notes.map((n) => n.id), notes.map((_, i) => JT.NOTIF_BASE_ID + i));
  assert.ok(notes.every((n) => n.notifyDate >= '2026-12-28'), 'H-3 yang sudah lewat tidak dijadwalkan');
  assert.deepEqual(notes.slice(0, 2).map((n) => [n.label, n.dueDate, n.notifyDate]), [
    ['Sewa', '2026-12-31', '2026-12-28'],
    ['Sari', '2027-01-02', '2026-12-30']
  ], 'tahun baru: H-3 jatuh di Desember');
  const feb = plain(JT.h3Notifications(JT.computeDueItems(dueInput({ today: '2027-02-20', debtDueDates: {}, wallets: [] })), '2027-02-20'));
  const sewa = feb.find((n) => n.label === 'Sewa');
  assert.deepEqual([sewa.dueDate, sewa.notifyDate], ['2027-02-28', '2027-02-25'], 'tgl 31 di-clamp ke 28 Feb');
  const many = { core, today: '2026-01-01', horizonDays: 200, recurring: [{ id: 'w', tipe: 'Pengeluaran', kategori: 'X', nominal: 1, frequency: 'weekly', intervalCount: 1, anchorDate: '2026-01-05', active: true }] };
  assert.equal(JT.h3Notifications(JT.computeDueItems(many), '2026-01-01').length, JT.NOTIF_MAX);
});

/* ---------------- UI (vm) ---------------- */

function mkEl(id) {
  const classes = new Set(['hide']);
  return {
    id, innerHTML: '', textContent: '',
    classList: { add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, toggle(c, on) { if (on) classes.add(c); else classes.delete(c); }, contains(c) { return classes.has(c); } },
    _classes: classes
  };
}
function uiSandbox(db, extra) {
  const els = {};
  const store = new Map();
  const sandbox = Object.assign({
    console, Promise, Map, Set, Date, JSON,
    DB: db,
    isDataReady: true,
    localToday: () => '2026-12-28',
    MK_LOCAL_NOTIFICATIONS: require('../web/error-messages.js').MK_LOCAL_NOTIFICATIONS,
    escapeHtmlJS: (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    renderHtml: (el, html) => { el.innerHTML = html; },
    mkActionAttrs: (a, args) => 'data-action="' + a + '" data-args=\'' + JSON.stringify(args || []) + '\'',
    formatRupiah: (n) => 'Rp ' + Number(n || 0).toLocaleString('id-ID'),
    formatTanggalLokal: (d) => d,
    getMonthShort: (i) => ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'][i],
    t: (k) => ({
      'bill.reco_lead': 'Sepertinya kamu bayar {name} tiap tanggal ~{day}',
      'bill.reco_lead_eom': 'Sepertinya kamu bayar {name} tiap akhir bulan',
      'bill.reco_months': '{n} bulan berturut-turut ({range})',
      'due.in_days': '{n} hari lagi', 'due.used': 'terpakai {amount}', 'due.notif_due': 'jatuh tempo {date}'
    }[k] || k),
    document: { getElementById: (id) => (els[id] = els[id] || mkEl(id)) },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
  }, extra || {});
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/finance-analysis-core.js'), sandbox);
  return { sandbox, els, store };
}

test('UI pola tagihan: kalimat "Sepertinya kamu bayar … tiap tanggal ~N", escape, Jadikan jadwal hanya membuka form terisi', () => {
  const db = {
    wallets: WALLETS, recurring: [], subscriptionTracker: { confirmed: [] },
    transactions: [
      out('2026-09-05', 150000, 'Iuran <b>BPJS</b>'), out('2026-10-04', 150000, 'Iuran <b>BPJS</b>'),
      out('2026-11-06', 150000, 'Iuran <b>BPJS</b>'), out('2026-12-05', 150000, 'Iuran <b>BPJS</b>')
    ]
  };
  const calls = { form: [], reco: 0, server: 0 };
  const { sandbox, els, store } = uiSandbox(db, {
    openRecurringForm: (id, prefill) => calls.form.push([id, prefill]),
    renderRecurringRecommendations: () => { calls.reco += 1; },
    callServer: () => { calls.server += 1; }
  });
  vm.runInContext(read('web/ui-pola-tagihan.js'), sandbox);
  sandbox.renderBillPatternSuggestions();
  const html = els.billPatternSuggestions.innerHTML;
  assert.equal(els.billPatternSuggestions._classes.has('hide'), false);
  assert.match(html, /Sepertinya kamu bayar Iuran &lt;b&gt;BPJS&lt;\/b&gt; tiap tanggal ~5/);
  assert.doesNotMatch(html, /<b>BPJS/);
  assert.match(html, /4 bulan berturut-turut \(Sep 2026 – Des 2026\)/);
  assert.match(html, /data-action="acceptBillPattern" data-args='\[0\]'/);
  assert.match(html, /data-action="dismissBillPattern"/);
  assert.equal(calls.reco, 1, 'kartu rekomendasi umum digambar ulang sekali agar tidak kembar');
  assert.equal(sandbox.mkBillPatternCovers({ tipe: 'Pengeluaran', kategori: 'Tagihan', keterangan: 'Iuran BPJS', nominal: 150000 }), true);
  assert.equal(sandbox.mkBillPatternCovers({ tipe: 'Pengeluaran', kategori: 'Transport', keterangan: 'Ganti oli', nominal: 150000 }), false);
  sandbox.acceptBillPattern(0);
  assert.equal(calls.form.length, 1);
  assert.equal(calls.form[0][0], null, 'jadwal baru, bukan edit');
  assert.deepEqual(plain(calls.form[0][1]), {
    tipe: 'Pengeluaran', kategori: 'Tagihan', nominal: 150000, dayOfMonth: 5, frequency: 'monthly',
    intervalCount: 1, anchorDate: '', endsOn: '', skippedDates: [], keterangan: 'Iuran <b>BPJS</b>',
    isSubscription: false, active: true
  });
  assert.equal(calls.server, 0, 'tidak ada penulisan tanpa Simpan di form');
  const key = JSON.parse(html.match(/data-action="dismissBillPattern" data-args='([^']+)'/)[1])[0];
  assert.match(key, /^bill\|n:iuran /);
  sandbox.dismissBillPattern(key);
  assert.equal(els.billPatternSuggestions._classes.has('hide'), true);
  assert.ok(JSON.parse(store.get('mk_bill_pattern_dismissed:anon')).includes(key));
  assert.equal(sandbox.mkBillPatternCovers({ tipe: 'Pengeluaran', kategori: 'Tagihan', keterangan: 'Iuran BPJS', nominal: 150000 }), true,
    'diabaikan di sini tetap menutup kartu umum (tidak muncul kembar)');
  assert.equal(calls.reco, 1, 'abaikan tidak memicu gambar ulang kartu umum');
});

test('UI H-3: kartu Dashboard hanya baca, aksi lewat alur yang ada, sembunyikan per jatuh tempo', () => {
  const input = dueInput();
  const db = { recurring: input.recurring, wallets: input.wallets, debtDueDates: input.debtDueDates };
  const calls = { server: 0 };
  const { sandbox, els, store } = uiSandbox(db, {
    walletBalances: () => input.balances,
    callServer: () => { calls.server += 1; }
  });
  vm.runInContext(read('web/ui-jatuh-tempo.js'), sandbox);
  sandbox.renderDueSoonCard();
  const html = els.dueSoonCard.innerHTML;
  assert.equal(els.dueSoonCard._classes.has('hide'), false);
  assert.equal((html.match(/<li /g) || []).length, 4);
  assert.match(html, /data-action="openTransferModal" data-args='\["pay_credit","w-cc",1250000\]'/, 'bayar kartu = modal transfer yang ada');
  assert.match(html, /data-action="switchView" data-args='\["utang"\]'/);
  assert.match(html, /data-action="openBudgetingSection" data-args='\["recurringTitle"\]'/);
  assert.match(html, /terpakai Rp 1\.250\.000/);
  assert.match(html, /due\.tomorrow/);
  assert.match(html, /3 hari lagi/);
  assert.doesNotMatch(html, /Internet/, 'rutin hari-H tidak diulang');
  for (const m of html.matchAll(/<button[^>]*class="([^"]+)"/g)) assert.match(m[1], /min-h-11|w-11 h-11/, 'target sentuh 44px');
  sandbox.dismissDueSoonItem('debt:UtangApp::Kredivo|2026-12-29', '2026-12-29');
  assert.equal((els.dueSoonCard.innerHTML.match(/<li /g) || []).length, 3);
  assert.match(store.get('mk_due_soon_dismissed:anon'), /Kredivo/);
  assert.equal(calls.server, 0);
});

test('UI H-3: notifikasi lokal Android opt-in — izin diminta, dijadwalkan 08.00 lokal, tidak dijadwal ulang tanpa perubahan, mati = dibatalkan', async () => {
  const input = dueInput();
  const db = { recurring: input.recurring, wallets: input.wallets, debtDueDates: input.debtDueDates };
  const log = { requested: 0, scheduled: [], cancelled: 0 };
  const plugin = {
    requestPermissions: async () => { log.requested += 1; return { display: 'granted' }; },
    checkPermissions: async () => ({ display: 'granted' }),
    schedule: async (o) => { log.scheduled.push(o.notifications); },
    cancel: async (o) => { log.cancelled += 1; assert.equal(o.notifications.length, JT.NOTIF_MAX); }
  };
  const { sandbox, els, store } = uiSandbox(db, {
    __mkAuthUserId: 'owner',
    walletBalances: () => input.balances,
    isNativeApp: () => true,
    Capacitor: { Plugins: { LocalNotifications: plugin } }
  });
  vm.runInContext(read('web/ui-jatuh-tempo.js'), sandbox);
  sandbox.renderDueSoonSettings();
  assert.match(els.dueSoonSettingsPanel.innerHTML, /role="switch"[^>]*aria-checked="false"/, 'bawaan mati');
  await sandbox.toggleDueSoonReminder();
  assert.equal(log.requested, 1);
  assert.equal(store.get('mk_due_soon_notif_v1:owner'), '1');
  assert.equal(log.scheduled.length, 1);
  const first = log.scheduled[0];
  assert.ok(first.length > 0);
  assert.ok(first.every((n) => n.schedule.at.getHours() === 8 && n.schedule.at.getMinutes() === 0), 'pukul 08.00 waktu perangkat');
  assert.ok(first.every((n) => n.id >= JT.NOTIF_BASE_ID && n.id < JT.NOTIF_BASE_ID + JT.NOTIF_MAX), 'rentang id sendiri (bukan 2001/2101-2105)');
  assert.match(els.dueSoonSettingsPanel.innerHTML, /aria-checked="true"/);
  await sandbox.syncDueSoonNotifications(false);
  assert.equal(log.scheduled.length, 1, 'daftar sama = tidak dijadwal ulang');
  assert.ok(first.every(n => !/Kredivo|Rp/.test(n.body)));
  sandbox.__mkAuthUserId = 'other';
  assert.equal((await sandbox.syncDueSoonNotifications(true)).ok, false);
  assert.equal(log.scheduled.length, 1);
  sandbox.__mkAuthUserId = 'owner';
  await sandbox.toggleDueSoonReminder();
  assert.equal(store.get('mk_due_soon_notif_v1:owner'), '0');
  assert.ok(log.cancelled >= 2, 'mematikan membatalkan semua notifikasi H-3');
});

test('UI H-3: di web sakelar nonaktif + penjelasan; tanpa plugin tidak ada yang dijadwalkan', async () => {
  const { sandbox, els } = uiSandbox({ recurring: [], wallets: [], debtDueDates: {} }, { walletBalances: () => ({}) });
  vm.runInContext(read('web/ui-jatuh-tempo.js'), sandbox);
  sandbox.renderDueSoonSettings();
  assert.match(els.dueSoonSettingsPanel.innerHTML, /disabled/);
  assert.match(els.dueSoonSettingsPanel.innerHTML, /due\.setting_android_only/);
  assert.deepEqual(plain(await sandbox.syncDueSoonNotifications(true)), { ok: false });
  sandbox.renderDueSoonCard();
  assert.equal(els.dueSoonCard._classes.has('hide'), true);
});

/* ---------------- Wiring ---------------- */

function loadLazy(db) {
  const appended = [];
  const els = {};
  const sandbox = {
    console, Promise, isDataReady: true, DB: db,
    localToday: () => '2026-12-28',
    localStorage: { getItem: () => null, setItem() {} },
    document: {
      createElement: () => ({}),
      getElementById: (id) => (els[id] = els[id] || { id, textContent: 'x', cls: new Set(), classList: { add(c) { els[id].cls.add(c); }, remove(c) { els[id].cls.delete(c); } } }),
      head: { appendChild: (s) => appended.push(s.src) }
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/lazy-modules.js'), sandbox);
  return { sandbox, appended, els };
}

test('wiring lazy: proxy berpagar — tanpa sumber jatuh tempo / riwayat, modul tidak diunduh', () => {
  const empty = loadLazy({ recurring: [], wallets: [{ id: 'w', kind: 'bank' }], debtDueDates: {}, transactions: [] });
  empty.sandbox.renderDueSoonCard();
  empty.sandbox.renderBillPatternSuggestions();
  assert.deepEqual(empty.appended, []);
  assert.ok(empty.els.dueSoonCard.cls.has('hide'));
  assert.equal(empty.els.dueSoonCard.textContent, '');
  assert.ok(empty.els.billPatternSuggestions.cls.has('hide'));
  const paused = loadLazy({ recurring: [{ tipe: 'Pengeluaran', active: 'false' }], wallets: [], debtDueDates: {} });
  paused.sandbox.renderDueSoonCard();
  assert.deepEqual(paused.appended, [], 'jadwal dijeda saja = tidak dimuat');
  const withRec = loadLazy({ recurring: [{ tipe: 'Pengeluaran', active: 'true' }], wallets: [], debtDueDates: {}, transactions: [{}, {}, {}] });
  withRec.sandbox.renderDueSoonCard();
  withRec.sandbox.renderBillPatternSuggestions();
  assert.deepEqual(withRec.appended, ['./app/ui-jatuh-tempo.js', './app/ui-pola-tagihan.js']);
  const credit = loadLazy({ recurring: [], wallets: [{ kind: 'paylater', dueDay: 5 }], debtDueDates: {} });
  assert.equal(credit.sandbox.mkLazy.__gates.dueSoonMayShow(), true);
  const debt = loadLazy({ recurring: [], wallets: [], debtDueDates: { 'A::B': '2027-01-01' } });
  assert.equal(debt.sandbox.mkLazy.__gates.dueSoonMayShow(), true);
  const L = withRec.sandbox.mkLazy;
  for (const [action, file] of [['acceptBillPattern', 'ui-pola-tagihan.js'], ['dismissBillPattern', 'ui-pola-tagihan.js'],
    ['dismissDueSoonItem', 'ui-jatuh-tempo.js'], ['toggleDueSoonReminder', 'ui-jatuh-tempo.js'], ['openTransferDetail', 'ui-riwayat-mutasi.js']]) {
    assert.deepEqual([...L.modulesForAction(action)], [file], action);
  }
});

test('wiring: panel terdaftar ke view pemilik, wadah ada, kartu umum memakai penutup pola, tanpa penulisan otomatis', () => {
  const lazy = read('web/lazy-modules.js');
  assert.match(lazy, /register\('dashboard', 'renderDueSoonCard'/);
  assert.match(lazy, /register\('settings', 'renderDueSoonSettings'/);
  assert.match(lazy, /register\('budgeting', 'renderBillPatternSuggestions'/);
  const budgeting = read('src/budgeting.html');
  assert.ok(budgeting.indexOf('id="billPatternSuggestions"') < budgeting.indexOf('id="recurringRecommendations"'), 'usulan dekat Tagihan & Transaksi Rutin');
  assert.match(read('src/dashboard.html'), /id="dueSoonCard" class="hide/);
  assert.match(read('src/settings.html'), /id="dueSoonSettingsPanel"/);
  assert.match(read('web/ui-recurring.js'), /root\.mkBillPatternCovers[\s\S]*?cache\.reco\.filter\(\(c\) => !covers\(c\)\)/);
  for (const f of ['web/ui-pola-tagihan.js', 'web/ui-jatuh-tempo.js']) {
    const code = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    assert.doesNotMatch(code, /callServer|api_save|api_add|api_post/, f + ' tidak menulis ke server');
    assert.doesNotMatch(code, /on(click|change|input)=/, f + ' tanpa inline handler');
  }
  assert.doesNotMatch(read('web/ui-pola-tagihan.js'), /\binnerHTML\s*=/, 'render lewat renderHtml');
  const i18n = read('src/i18n.html');
  for (const k of ['bill.reco_title', 'bill.reco_subtitle', 'bill.reco_lead', 'bill.reco_lead_eom', 'bill.reco_months', 'bill.reco_accept', 'bill.reco_dismiss',
    'due.title', 'due.subtitle', 'due.today', 'due.tomorrow', 'due.in_days', 'due.src_recurring', 'due.src_credit', 'due.used', 'due.src_debt',
    'due.pay', 'due.view', 'due.dismiss', 'due.notif_title', 'due.notif_due', 'due.setting_title', 'due.setting_sub', 'due.setting_android_only',
    'due.perm_denied', 'due.perm_denied_text']) {
    assert.equal(i18n.split("'" + k + "':").length - 1, 2, k + ' ID + EN');
  }
  assert.match(i18n, /'bill\.reco_lead': 'Sepertinya kamu bayar \{name\} tiap tanggal ~\{day\}'/);
});
