const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  nextRecurringOccurrence,
  recurringOccurrencesBetween,
  lastRecurringOccurrence,
  detectRecurringCandidates,
  getDueRecurringBills,
  computeSubscriptionRadar
} = require('../web/finance-analysis.js');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('G4 interval 2 bulan lintas tahun (ganti oli)', () => {
  const rule = { frequency: 'monthly', intervalCount: 2, anchorDate: '2026-11-15', dayOfMonth: 15 };
  assert.equal(nextRecurringOccurrence(rule, '2026-11-15'), '2026-11-15');
  assert.equal(nextRecurringOccurrence(rule, '2026-11-16'), '2027-01-15');
  assert.equal(nextRecurringOccurrence(rule, '2026-12-01'), '2027-01-15');
  assert.deepEqual(
    recurringOccurrencesBetween(rule, '2026-11-01', '2027-06-30'),
    ['2026-11-15', '2027-01-15', '2027-03-15', '2027-05-15']);
});

test('G4 interval 3 dan 6 bulan, mingguan N', () => {
  assert.equal(nextRecurringOccurrence(
    { frequency: 'monthly', intervalCount: 3, anchorDate: '2026-10-31' }, '2026-11-01'), '2027-01-31');
  assert.equal(nextRecurringOccurrence(
    { frequency: 'monthly', intervalCount: 6, anchorDate: '2026-08-31' }, '2026-09-01'), '2027-02-28');
  assert.equal(nextRecurringOccurrence(
    { frequency: 'monthly', intervalCount: 6, anchorDate: '2026-08-31' }, '2027-03-01'), '2027-08-31');
  assert.equal(nextRecurringOccurrence(
    { frequency: 'weekly', intervalCount: 3, anchorDate: '2026-12-01' }, '2026-12-08'), '2026-12-22');
  // Jadwal lama biweekly = 14 hari, arti tidak berubah.
  assert.equal(nextRecurringOccurrence(
    { frequency: 'biweekly', anchorDate: '2026-12-01' }, '2026-12-08'), '2026-12-15');
});

test('G4 bulan pendek dan kabisat: hari kembali ke acuan', () => {
  const rule = { frequency: 'monthly', intervalCount: 1, anchorDate: '2027-01-31' };
  assert.deepEqual(recurringOccurrencesBetween(rule, '2027-01-01', '2027-04-30'),
    ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  const leap = { frequency: 'yearly', anchorDate: '2024-02-29' };
  assert.equal(nextRecurringOccurrence(leap, '2027-01-01'), '2027-02-28');
  assert.equal(nextRecurringOccurrence(leap, '2028-01-01'), '2028-02-29');
  // Klasik bulanan tanpa acuan (jadwal lama) tidak berubah.
  assert.equal(nextRecurringOccurrence({ frequency: 'monthly', dayOfMonth: 31 }, '2027-02-01'), '2027-02-28');
  assert.equal(nextRecurringOccurrence({ frequency: 'monthly', dayOfMonth: 31 }, '2027-03-01'), '2027-03-31');
  assert.equal(nextRecurringOccurrence({ frequency: 'monthly', dayOfMonth: 5 }, '2026-12-06'), '2027-01-05');
});

test('G4 interval >1 tanpa acuan tidak ditebak', () => {
  assert.equal(nextRecurringOccurrence({ frequency: 'monthly', intervalCount: 2 }, '2026-12-01'), null);
  assert.equal(nextRecurringOccurrence({ frequency: 'weekly' }, '2026-12-01'), null);
});

test('G4 tanggal berakhir: berhenti, kemunculan terakhir jelas', () => {
  const rule = { frequency: 'monthly', intervalCount: 2, anchorDate: '2026-10-31', endsOn: '2027-03-15' };
  assert.deepEqual(recurringOccurrencesBetween(rule, '2026-10-01', '2027-12-31'),
    ['2026-10-31', '2026-12-31', '2027-02-28']);
  assert.equal(lastRecurringOccurrence(rule), '2027-02-28');
  assert.equal(nextRecurringOccurrence(rule, '2027-03-01'), null);
  assert.equal(lastRecurringOccurrence({ frequency: 'monthly', dayOfMonth: 5 }), null);
});

test('G4 skip satu periode tanpa menghapus jadwal, bisa dibatalkan', () => {
  const base = { frequency: 'monthly', intervalCount: 2, anchorDate: '2026-10-10', dayOfMonth: 10 };
  const skipped = Object.assign({}, base, { skippedDates: ['2026-12-10'] });
  assert.equal(nextRecurringOccurrence(skipped, '2026-12-01'), '2027-02-10');
  assert.equal(nextRecurringOccurrence(base, '2026-12-01'), '2026-12-10');
  const due = getDueRecurringBills(
    [Object.assign({ id: 'r1', tipe: 'Pengeluaran', kategori: 'Transport', nominal: 150000, active: true }, skipped)],
    [], '2026-12-11', '2026-12', 1);
  assert.equal(due.count, 0);
  const dueAfterUndo = getDueRecurringBills(
    [Object.assign({ id: 'r1', tipe: 'Pengeluaran', kategori: 'Transport', nominal: 150000, active: true }, base)],
    [], '2026-12-11', '2026-12', 1);
  assert.equal(dueAfterUndo.count, 1);
  assert.equal(dueAfterUndo.dueBills[0].dueDate, '2026-12-10');
  assert.equal(dueAfterUndo.dueBills[0].intervalCount, 2);
});

test('G4 due bills: bulan selang tidak jatuh tempo, endsOn menghentikan', () => {
  const rec = {
    id: 'r1', tipe: 'Pengeluaran', kategori: 'Transport', nominal: 150000,
    dayOfMonth: 10, frequency: 'monthly', intervalCount: 2,
    anchorDate: '2026-10-10', active: true
  };
  assert.equal(getDueRecurringBills([rec], [], '2026-11-20', '2026-11', 1).count, 0);
  assert.equal(getDueRecurringBills([rec], [], '2026-12-11', '2026-12', 1).count, 1);
  assert.equal(getDueRecurringBills(
    [Object.assign({}, rec, { endsOn: '2026-11-30' })], [], '2026-12-11', '2026-12', 1).count, 0);
});

test('G4 radar langganan membagi interval', () => {
  const radar = computeSubscriptionRadar([{
    id: 's1', tipe: 'Pengeluaran', kategori: 'Servis', nominal: 600000,
    frequency: 'monthly', intervalCount: 6, isSubscription: true, active: true
  }]);
  assert.equal(radar.monthlyTotal, 100000);
  assert.equal(radar.annualTotal, 1200000);
});

const oliTx = [
  { tanggal: '2026-06-10', tipe: 'Pengeluaran', kategori: 'Transport', nominal: 150000, keterangan: 'Ganti oli motor' },
  { tanggal: '2026-08-09', tipe: 'Pengeluaran', kategori: 'Transport', nominal: 155000, keterangan: 'Ganti oli motor' },
  { tanggal: '2026-10-10', tipe: 'Pengeluaran', kategori: 'Transport', nominal: 150000, keterangan: 'Ganti oli motor' }
];

test('G4 deteksi pola positif ganti oli 2 bulanan', () => {
  const found = detectRecurringCandidates(oliTx, [], { today: '2026-12-08' });
  assert.equal(found.length, 1);
  assert.equal(found[0].name, 'Ganti oli motor');
  assert.equal(found[0].frequency, 'monthly');
  assert.equal(found[0].intervalCount, 2);
  assert.equal(found[0].occurrences, 3);
  assert.equal(found[0].nominal, 150000);
  assert.equal(found[0].lastDate, '2026-10-10');
  assert.equal(found[0].nextDate, '2026-12-10');
  assert.equal(found[0].anchorDate, '2026-12-10');
});

test('G4 deteksi negatif: acak, kurang dari 3, nominal liar, pola mati', () => {
  const acak = [
    { tanggal: '2026-09-03', tipe: 'Pengeluaran', kategori: 'Belanja', nominal: 80000, keterangan: 'Belanja acak' },
    { tanggal: '2026-09-20', tipe: 'Pengeluaran', kategori: 'Belanja', nominal: 240000, keterangan: 'Belanja acak' },
    { tanggal: '2026-11-25', tipe: 'Pengeluaran', kategori: 'Belanja', nominal: 45000, keterangan: 'Belanja acak' }
  ];
  assert.equal(detectRecurringCandidates(acak, [], { today: '2026-12-08' }).length, 0);
  assert.equal(detectRecurringCandidates(oliTx.slice(0, 2), [], { today: '2026-12-08' }).length, 0);
  const liar = oliTx.map((t, i) => Object.assign({}, t, { nominal: [150000, 900000, 150000][i] }));
  assert.equal(detectRecurringCandidates(liar, [], { today: '2026-12-08' }).length, 0);
  assert.equal(detectRecurringCandidates(oliTx, [], { today: '2027-09-01' }).length, 0);
});

test('G4 deteksi negatif: sudah recurring, transfer, split/reimburse, hasil rutin', () => {
  const existing = [{
    tipe: 'Pengeluaran', kategori: 'Transport', nominal: 150000,
    keterangan: 'Ganti oli motor', frequency: 'monthly', intervalCount: 2
  }];
  assert.equal(detectRecurringCandidates(oliTx, existing, { today: '2026-12-08' }).length, 0);
  const transfer = oliTx.map((t) => Object.assign({}, t, { kategori: 'Transfer Antar Dompet' }));
  assert.equal(detectRecurringCandidates(transfer, [], { today: '2026-12-08' }).length, 0);
  const split = oliTx.map((t) => Object.assign({}, t, { splitGroupId: 'x' }));
  assert.equal(detectRecurringCandidates(split, [], { today: '2026-12-08' }).length, 0);
  const reimburse = oliTx.map((t) => Object.assign({}, t, { keterangan: 'Ganti oli motor [Reimburse ke Kantor]' }));
  assert.equal(detectRecurringCandidates(reimburse, [], { today: '2026-12-08' }).length, 0);
  const rutin = oliTx.map((t) => Object.assign({}, t, { keterangan: 'Ganti oli motor (rutin)' }));
  assert.equal(detectRecurringCandidates(rutin, [], { today: '2026-12-08' }).length, 0);
  const piutang = oliTx.map((t) => Object.assign({}, t, { kategori: 'PiutangPerson - Budi' }));
  assert.equal(detectRecurringCandidates(piutang, [], { today: '2026-12-08' }).length, 0);
});

test('G4 penolakan rekomendasi: kunci ditolak tidak muncul lagi', () => {
  const first = detectRecurringCandidates(oliTx, [], { today: '2026-12-08' });
  assert.equal(first.length, 1);
  const after = detectRecurringCandidates(oliTx, [],
    { today: '2026-12-08', dismissedKeys: [first[0].key] });
  assert.equal(after.length, 0);
  const ui = read('web/ui-recurring.js');
  assert.match(ui, /mk_rec_reco_dismissed:/);
  assert.match(ui, /__mkAuthUserId/);
});

test('G4 migrasi: kolom, constraint, revoke, search_path kosong', () => {
  const sql = read('supabase/migrations/20261208020000_recurring_flexible.sql');
  assert.match(sql, /add column if not exists interval_count integer not null default 1/);
  assert.match(sql, /add column if not exists ends_on date/);
  assert.match(sql, /add column if not exists skipped_dates date\[\] not null default/);
  assert.match(sql, /recurring_interval_count_check/);
  assert.match(sql, /set search_path = ''/);
  assert.match(sql, /revoke all on function public\.next_recurring_occurrence_date\(text,date,integer,date,integer,date,date\[\],boolean\) from public, anon/);
  assert.match(sql, /revoke all on function public\.list_due_recurring_occurrences\(integer\) from public, anon, authenticated/);
  assert.match(sql, /'skipped'/);
  assert.match(sql, /'ended'/);
  // Timestamp unik terhadap migrasi lain.
  const files = fs.readdirSync(path.join(root, 'supabase/migrations'));
  assert.equal(files.filter((f) => f.startsWith('20261208020000')).length, 1);
});

test('G4 UI + i18n ID/EN + demo handler', () => {
  const ui = read('web/ui-recurring.js');
  for (const needle of ['rec-interval', 'rec-ends', 'skipNextRecurringOccurrence',
    'unskipRecurringOccurrence', 'acceptRecurringRecommendation',
    'renderRecurringRecommendations', 'detectRecurringCandidates']) {
    assert.ok(ui.includes(needle), needle);
  }
  const i18n = read('src/i18n.html');
  for (const key of ['rec.interval', 'rec.ends_on', 'rec.skip', 'rec.reco_title',
    'rec.reco_accept', 'rec.reco_dismiss']) {
    assert.equal(i18n.split("'" + key + "':").length - 1, 2, key + ' ID+EN');
  }
  const budgeting = read('src/budgeting.html');
  assert.ok(budgeting.includes('id="recurringRecommendations"'));
  const demo = read('web/supabase-api.js');
  for (const needle of ['api_saveRecurring', 'api_skipRecurringOccurrence', 'Ganti oli motor']) {
    assert.ok(demo.includes(needle), needle);
  }
  const planning = read('web/supabase-planning.js');
  assert.ok(planning.includes('api_skipRecurringOccurrence'));
  assert.ok(planning.includes('interval_count: intervalCount'));
});
