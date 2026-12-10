// Langkah 4 gelombang "Catat Cepat + Dipercaya" (10 Des 2026):
// pelacak langganan (F3). Mengunci: deteksi pola = usulan saja
// (>=3x interval teratur, nominal mirip), konfirmasi/tolak
// tersimpan per akun tanpa membuat jadwal/transaksi, total per
// bulan/tahun per mata uang (campuran tidak dijumlah), bukti
// naik/turun harga, penanda persisten demo/settings/backup,
// tandai/batalkan tanda recurring, i18n ID+EN, panel di section
// Tagihan tanpa tab/sidebar baru.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const FinancePro = require('../web/finance-pro.js');
const FinanceAnalysis = require('../web/finance-analysis.js');
const i18nHtml = fs.readFileSync('src/i18n.html', 'utf8');

const TODAY = '2026-12-10';
const WALLETS = [
  { id: 'w-bca', name: 'BCA', currency: 'IDR' },
  { id: 'w-wise', name: 'Wise', currency: 'USD' }
];
const tx = (tanggal, nominal, keterangan, extra) => Object.assign({
  tanggal, tipe: 'Pengeluaran', kategori: 'Hiburan', nominal, keterangan, walletId: 'w-bca'
}, extra || {});
const netflixTx = [
  tx('2026-09-12', 65000, 'Netflix'),
  tx('2026-10-12', 65000, 'Netflix'),
  tx('2026-11-12', 79000, 'Netflix')
];
const icloudTx = [
  tx('2026-09-05', 9.99, 'iCloud', { walletId: 'w-wise', currency: 'USD' }),
  tx('2026-10-05', 9.99, 'iCloud', { walletId: 'w-wise', currency: 'USD' }),
  tx('2026-11-05', 11.99, 'iCloud', { walletId: 'w-wise', currency: 'USD' })
];

test('deteksi pola: >=3x bulanan teratur jadi USULAN + bukti naik harga', () => {
  const props = FinancePro.detectSubscriptionPatterns(netflixTx.concat(icloudTx), {
    today: TODAY, wallets: WALLETS, recurring: [], tracker: { confirmed: [], dismissed: [] }
  });
  assert.equal(props.length, 2);
  const netflix = props.find((p) => p.name === 'Netflix');
  assert.equal(netflix.frequency, 'monthly');
  assert.equal(netflix.occurrences, 3);
  assert.equal(netflix.nominal, 79000, 'nominal usulan = harga terakhir');
  assert.equal(netflix.prevNominal, 65000);
  assert.equal(netflix.nextDate, '2026-12-12');
  assert.equal(netflix.priceChange.direction, 'up');
  assert.equal(netflix.priceChange.fromNominal, 65000);
  assert.equal(netflix.priceChange.toNominal, 79000);
  const icloud = props.find((p) => p.name === 'iCloud');
  assert.equal(icloud.currency, 'USD', 'mata uang asing terdeteksi, bukan dipaksa IDR');
  assert.equal(icloud.nextDate, '2026-12-05', 'perkiraan baru lewat ditampilkan apa adanya');
  assert.equal(icloud.walletId, 'w-wise');
});

test('deteksi pola: mingguan + tahunan, dan yang bukan pola ditolak', () => {
  const weekly = [
    tx('2026-11-16', 25000, 'Kelas yoga'), tx('2026-11-23', 25000, 'Kelas yoga'),
    tx('2026-11-30', 25000, 'Kelas yoga'), tx('2026-12-07', 25000, 'Kelas yoga')
  ];
  const yearly = [
    tx('2024-11-15', 600000, 'Domain website'), tx('2025-11-15', 600000, 'Domain website'),
    tx('2026-11-15', 650000, 'Domain website')
  ];
  const props = FinancePro.detectSubscriptionPatterns(weekly.concat(yearly), {
    today: TODAY, wallets: WALLETS, recurring: [], tracker: null
  });
  assert.equal(props.find((p) => p.name === 'Kelas yoga').frequency, 'weekly');
  assert.equal(props.find((p) => p.name === 'Domain website').frequency, 'yearly');

  const bukanPola = [
    // hanya 2x
    tx('2026-10-12', 65000, 'Netflix'), tx('2026-11-12', 65000, 'Netflix'),
    // interval acak
    tx('2026-09-01', 50000, 'Gym'), tx('2026-09-20', 50000, 'Gym'), tx('2026-11-25', 50000, 'Gym'),
    // nominal liar
    tx('2026-09-10', 10000, 'Steam'), tx('2026-10-10', 200000, 'Steam'), tx('2026-11-10', 15000, 'Steam'),
    // pengeluaran bervariasi bulanan bukan langganan
    tx('2026-09-10', 1450000, 'Makan & Belanja Harian', { kategori: 'Makanan' }),
    tx('2026-10-10', 1990000, 'Makan & Belanja Harian', { kategori: 'Makanan' }),
    tx('2026-11-10', 1630000, 'Makan & Belanja Harian', { kategori: 'Makanan' }),
    // pola lama berhenti
    tx('2026-01-10', 59000, 'Spotify'), tx('2026-02-10', 59000, 'Spotify'), tx('2026-03-10', 59000, 'Spotify'),
    // tanpa keterangan pembeda
    tx('2026-09-10', 100000, ''), tx('2026-10-10', 100000, ''), tx('2026-11-10', 100000, ''),
    // hasil posting recurring bukan bukti pola baru
    tx('2026-09-10', 350000, 'Internet (rutin)', { kategori: 'Tagihan', source: 'recurring' }),
    tx('2026-10-10', 350000, 'Internet (rutin)', { kategori: 'Tagihan', source: 'recurring' }),
    tx('2026-11-10', 350000, 'Internet (rutin)', { kategori: 'Tagihan', source: 'recurring' })
  ];
  assert.equal(FinancePro.detectSubscriptionPatterns(bukanPola, {
    today: TODAY, wallets: WALLETS, recurring: [], tracker: null
  }).length, 0);
});

test('usulan tidak ditawarkan lagi bila sudah recurring / dikonfirmasi / ditolak', () => {
  const recurring = [{
    id: 'r1', tipe: 'Pengeluaran', kategori: 'Hiburan', keterangan: 'Netflix',
    nominal: 79000, frequency: 'monthly', intervalCount: 1, isSubscription: false, active: true
  }];
  assert.equal(FinancePro.detectSubscriptionPatterns(netflixTx, {
    today: TODAY, wallets: WALLETS, recurring, tracker: null
  }).length, 0, 'sudah jadi jadwal rutin (belum ditandai pun) = bukan usulan');

  const [proposal] = FinancePro.detectSubscriptionPatterns(netflixTx, {
    today: TODAY, wallets: WALLETS, recurring: [], tracker: null
  });
  const confirmed = FinancePro.confirmSubscriptionProposal(null, proposal);
  assert.equal(FinancePro.detectSubscriptionPatterns(netflixTx, {
    today: TODAY, wallets: WALLETS, recurring: [], tracker: confirmed
  }).length, 0, 'sudah dikonfirmasi');
  const dismissed = FinancePro.dismissSubscriptionProposal(null, proposal.key);
  assert.equal(FinancePro.detectSubscriptionPatterns(netflixTx, {
    today: TODAY, wallets: WALLETS, recurring: [], tracker: dismissed
  }).length, 0, 'sudah ditolak "Bukan langganan"');
});

test('konfirmasi hanya menandai: tidak ada jadwal/transaksi lahir tanpa klik Simpan', () => {
  const recurring = [];
  const transactions = netflixTx.slice();
  const [proposal] = FinancePro.detectSubscriptionPatterns(transactions, {
    today: TODAY, wallets: WALLETS, recurring, tracker: null
  });
  const tracker = FinancePro.confirmSubscriptionProposal(null, proposal);
  assert.equal(tracker.confirmed.length, 1);
  assert.equal(tracker.confirmed[0].name, 'Netflix');
  assert.equal(recurring.length, 0, 'konfirmasi tidak membuat jadwal rutin');
  assert.equal(transactions.length, 3, 'konfirmasi tidak mencatat transaksi');
  // UI: tombol buat jadwal hanya membuka form existing terisi
  // (openRecurringForm), simpan tetap lewat api_saveRecurring form.
  const ui = fs.readFileSync('web/ui-recurring.js', 'utf8');
  const confirmFn = ui.slice(ui.indexOf('async function confirmSubscriptionProposal'),
    ui.indexOf('async function dismissSubscriptionProposal'));
  assert.match(confirmFn, /api_saveSubscriptionTracker|saveSubscriptionTracker/);
  assert.ok(!confirmFn.includes('api_saveRecurring'), 'konfirmasi tidak menyimpan jadwal');
  assert.ok(!confirmFn.includes('api_addTransaction'), 'konfirmasi tidak mencatat transaksi');
  const makeFn = ui.slice(ui.indexOf('function makeScheduleFromSubscription'),
    ui.indexOf('async function toggleSubscriptionMark'));
  assert.match(makeFn, /openRecurringForm\(null,/, 'tawaran jadwal = form existing terisi');
  assert.match(makeFn, /isSubscription: true/);
  assert.ok(!makeFn.includes('callServer'), 'membuka form tidak menyimpan apa pun');
});

test('total per bulan/tahun: setara siklus benar, mata uang campuran tidak dijumlah', () => {
  assert.deepEqual(FinancePro.subscriptionMonthlyEquivalent(79000, 'monthly', 1, 'IDR'),
    { monthly: 79000, annual: 948000 });
  assert.deepEqual(FinancePro.subscriptionMonthlyEquivalent(25000, 'weekly', 1, 'IDR'),
    { monthly: Math.round(25000 * 52 / 12), annual: 1300000 });
  assert.deepEqual(FinancePro.subscriptionMonthlyEquivalent(600000, 'yearly', 1, 'IDR'),
    { monthly: 50000, annual: 600000 });
  assert.deepEqual(FinancePro.subscriptionMonthlyEquivalent(150000, 'monthly', 3, 'IDR'),
    { monthly: 50000, annual: 600000 });

  let tracker = FinancePro.confirmSubscriptionProposal(null,
    FinancePro.detectSubscriptionPatterns(netflixTx, { today: TODAY, wallets: WALLETS, recurring: [], tracker: null })[0]);
  tracker = FinancePro.confirmSubscriptionProposal(tracker,
    FinancePro.detectSubscriptionPatterns(icloudTx, { today: TODAY, wallets: WALLETS, recurring: [], tracker: null })[0]);
  const summary = FinancePro.buildSubscriptionSummary({
    recurring: [{
      id: 'r-net', tipe: 'Pengeluaran', kategori: 'Tagihan', keterangan: 'Internet rumah',
      nominal: 350000, frequency: 'monthly', intervalCount: 1, isSubscription: true, active: 'true'
    }, {
      id: 'r-paused', tipe: 'Pengeluaran', kategori: 'Hiburan', keterangan: 'Gym',
      nominal: 200000, frequency: 'monthly', intervalCount: 1, isSubscription: true, active: 'false'
    }],
    tracker, transactions: netflixTx.concat(icloudTx), wallets: WALLETS, today: TODAY,
    nextDateForRecurring: () => '2026-12-20'
  });
  assert.equal(summary.totalsByCurrency.IDR.monthly, 350000 + 79000, 'dijeda tidak ikut total');
  assert.equal(summary.totalsByCurrency.IDR.annual, (350000 + 79000) * 12);
  assert.equal(summary.totalsByCurrency.USD.monthly, 11.99, 'USD terpisah, tidak dicampur ke IDR');
  assert.equal(summary.totalsByCurrency.USD.annual, 143.88);
  assert.equal(summary.activeCount, 3);
  const netflix = summary.items.find((it) => it.name === 'Netflix');
  assert.equal(netflix.walletName, 'BCA');
  assert.equal(netflix.nextEstimated, true);
  assert.equal(netflix.priceChange.direction, 'up');
  const internet = summary.items.find((it) => it.name === 'Internet rumah');
  assert.equal(internet.nextDate, '2026-12-20');
  assert.equal(internet.walletName, '', 'jadwal rutin jujur tidak terikat dompet');
});

test('naik/turun harga: bukti nominal lama->baru, goyangan <1% bukan badge', () => {
  const down = FinancePro.subscriptionPriceChange([
    { tanggal: '2026-09-01', nominal: 100000 },
    { tanggal: '2026-10-01', nominal: 100000 },
    { tanggal: '2026-11-01', nominal: 80000 }
  ]);
  assert.equal(down.direction, 'down');
  assert.equal(down.fromNominal, 100000);
  assert.equal(down.toNominal, 80000);
  assert.equal(FinancePro.subscriptionPriceChange([
    { tanggal: '2026-09-01', nominal: 100000 },
    { tanggal: '2026-10-01', nominal: 100500 }
  ]), null);
  // Jadwal bertanda: bukti harga dari riwayat transaksi sepadan.
  const summary = FinancePro.buildSubscriptionSummary({
    recurring: [{
      id: 'r1', tipe: 'Pengeluaran', kategori: 'Hiburan', keterangan: 'Netflix',
      nominal: 79000, frequency: 'monthly', intervalCount: 1, isSubscription: true, active: true
    }],
    tracker: null, transactions: netflixTx, wallets: WALLETS, today: TODAY,
    nextDateForRecurring: () => '2026-12-12'
  });
  assert.equal(summary.items[0].priceChange.fromNominal, 65000);
  assert.equal(summary.items[0].priceChange.toNominal, 79000);
});

test('pola terkonfirmasi yang jadi jadwal bertanda tidak dihitung ganda', () => {
  const [proposal] = FinancePro.detectSubscriptionPatterns(netflixTx, {
    today: TODAY, wallets: WALLETS, recurring: [], tracker: null
  });
  const tracker = FinancePro.confirmSubscriptionProposal(null, proposal);
  const summary = FinancePro.buildSubscriptionSummary({
    recurring: [{
      id: 'r1', tipe: 'Pengeluaran', kategori: 'Hiburan', keterangan: 'Netflix',
      nominal: 79000, frequency: 'monthly', intervalCount: 1, isSubscription: true, active: true
    }],
    tracker, transactions: netflixTx, wallets: WALLETS, today: TODAY,
    nextDateForRecurring: () => '2026-12-12'
  });
  assert.equal(summary.items.length, 1, 'diwakili jadwalnya saja');
  assert.equal(summary.totalsByCurrency.IDR.monthly, 79000);
  // Jadwal belum ditandai tampil untuk ditandai dari panel.
  const unmarked = FinancePro.buildSubscriptionSummary({
    recurring: [{
      id: 'r2', tipe: 'Pengeluaran', kategori: 'Tagihan', keterangan: 'Listrik',
      nominal: 420000, frequency: 'monthly', intervalCount: 1, isSubscription: false, active: true
    }],
    tracker: null, transactions: [], wallets: WALLETS, today: TODAY
  });
  assert.equal(unmarked.unmarkedRecurring.length, 1);
  assert.equal(unmarked.items.length, 0);
});

test('normalisasi penanda: ketat menolak rusak, longgar membersihkan, dedup kunci', () => {
  const bad = FinancePro.normalizeSubscriptionTracker({
    confirmed: [
      { name: '', kategori: 'Hiburan', nominal: 1000, currency: 'IDR', frequency: 'monthly' },
      { name: 'X', kategori: 'Hiburan', nominal: -5, currency: 'IDR', frequency: 'monthly' },
      { name: 'Y', kategori: 'Hiburan', nominal: 1000, currency: 'XXX', frequency: 'monthly' },
      { name: 'Z', kategori: 'Hiburan', nominal: 1000, currency: 'IDR', frequency: 'daily' },
      'bukan objek'
    ],
    dismissed: []
  }, { strict: true });
  assert.equal(bad.tracker.confirmed.length, 0);
  assert.equal(bad.errors.length, 5);
  const loose = FinancePro.normalizeSubscriptionTracker({
    confirmed: [
      { name: 'Netflix', kategori: 'Hiburan', nominal: 79000, currency: 'IDR', frequency: 'monthly' },
      { name: 'Netflix', kategori: 'Hiburan', nominal: 79000, currency: 'IDR', frequency: 'monthly' }
    ],
    dismissed: ['pengeluaran|hiburan|netflix|IDR', 'kunci-lain', 'kunci-lain']
  });
  assert.equal(loose.tracker.confirmed.length, 1, 'duplikat kunci dibuang');
  assert.deepEqual(loose.tracker.dismissed, ['kunci-lain'],
    'yang terkonfirmasi tidak sekaligus ditolak; duplikat ditolak dibuang');
  assert.deepEqual(FinancePro.normalizeSubscriptionTracker('rusak').tracker,
    { confirmed: [], dismissed: [] });
});

test('demo: seed tiga keadaan, konfirmasi/tolak persisten di sesi, reset bersih', async () => {
  const apiJs = fs.readFileSync('web/supabase-api.js', 'utf8');
  const sandbox = { console, localStorage: { getItem: () => null }, FinancePro, __mkSb: {} };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(apiJs, sandbox);
  const demo = sandbox.__mkDemo;
  const initial = await demo.handleCall('getInitialData', []);
  const marked = initial.recurring.filter((r) => r.isSubscription);
  assert.equal(marked.length, 1, 'seed: Netflix jadwal bertanda langganan');
  assert.equal(initial.subscriptionTracker.confirmed.length, 1, 'seed: Spotify terkonfirmasi');
  assert.equal(initial.subscriptionTracker.confirmed[0].name, 'Spotify');
  const proposals = FinancePro.detectSubscriptionPatterns(initial.transactions, {
    today: new Date().toISOString().slice(0, 10),
    wallets: initial.wallets, recurring: initial.recurring,
    tracker: initial.subscriptionTracker
  });
  assert.ok(proposals.some((p) => p.name === 'YouTube Premium'),
    'seed: YouTube Premium tampil sebagai usulan, belum langganan');
  assert.ok(!proposals.some((p) => p.name === 'Netflix' || p.name === 'Spotify'));
  const youtube = proposals.find((p) => p.name === 'YouTube Premium');
  const recurringBefore = initial.recurring.length;
  const saved = await demo.handleCall('api_saveSubscriptionTracker',
    [FinancePro.confirmSubscriptionProposal(initial.subscriptionTracker, youtube)]);
  assert.equal(saved.subscriptionTracker.confirmed.length, 2);
  const after = await demo.handleCall('getInitialData', []);
  assert.equal(after.subscriptionTracker.confirmed.length, 2, 'konfirmasi persisten di sesi demo');
  assert.equal(after.recurring.length, recurringBefore, 'konfirmasi demo tidak membuat jadwal');
  await assert.rejects(
    demo.handleCall('api_saveSubscriptionTracker',
      [{ confirmed: [{ name: 'X', kategori: 'Hiburan', nominal: -1, currency: 'IDR', frequency: 'monthly' }], dismissed: [] }]),
    /nominalnya tidak valid/);
  demo.resetState();
  const fresh = await demo.handleCall('getInitialData', []);
  assert.equal(fresh.subscriptionTracker.confirmed.length, 1, 'reset demo kembali ke seed');
});

test('isolasi server: settings RLS own-rows, tanpa migrasi, offline+cache ikut', () => {
  const admin = fs.readFileSync('web/supabase-admin.js', 'utf8');
  assert.match(admin, /api_saveSubscriptionTracker[\s\S]{0,600}setSetting\('subscriptionTracker'/);
  const core = fs.readFileSync('web/supabase-core.js', 'utf8');
  assert.match(core, /subscriptionTracker: parseSubscriptionTrackerSetting\(settings\.subscriptionTracker\)/);
  for (const f of fs.readdirSync('supabase/migrations')) {
    assert.ok(!fs.readFileSync('supabase/migrations/' + f, 'utf8').includes('subscriptionTracker'),
      f + ' tidak menyentuh penanda langganan (tanpa migrasi)');
  }
  const offline = fs.readFileSync('web/ui-feat-offline.js', 'utf8');
  assert.match(offline, /api_saveSubscriptionTracker'\) return 'subscriptionTracker'/);
  const cache = fs.readFileSync('web/ui-feat-cache.js', 'utf8');
  assert.match(cache, /'subscriptionTracker'/);
  const state = fs.readFileSync('web/ui-state.js', 'utf8');
  assert.match(state, /has\('subscriptionTracker'\)/);
});

test('backup/restore: penanda + penolakan ikut, dedup kunci, dompet by name', () => {
  const backup = {
    schemaVersion: 2, transactions: [], wallets: [{ id: 'old-w', name: 'BCA' }],
    subscriptionTracker: {
      confirmed: [
        { id: 'a', key: 'pengeluaran|hiburan|netflix|IDR', name: 'Netflix', keterangan: 'Netflix', kategori: 'Hiburan', nominal: 79000, prevNominal: 65000, currency: 'IDR', frequency: 'monthly', intervalCount: 1, walletName: 'BCA', lastDate: '2026-11-12', occurrences: 3 },
        { id: 'b', key: 'pengeluaran|hiburan|netflix|IDR', name: 'Netflix', kategori: 'Hiburan', nominal: 79000, currency: 'IDR', frequency: 'monthly' },
        { id: 'c', key: 'rusak', name: '', kategori: 'Hiburan', nominal: 1000, currency: 'IDR', frequency: 'monthly' }
      ],
      dismissed: ['pengeluaran|hiburan|gym|IDR']
    }
  };
  const plan = FinanceAnalysis.prepareBackupRestorePayload(backup, {
    transactions: [], wallets: [{ id: 'w-bca', name: 'BCA' }],
    subscriptionTracker: { confirmed: [], dismissed: [] }
  });
  assert.equal(plan.valid, true);
  assert.equal(plan.newSubscriptionConfirmed.length, 1, 'duplikat + rusak dilewati');
  assert.equal(plan.skippedSubscriptionConfirmed, 2);
  assert.equal(plan.newSubscriptionConfirmed[0].walletName, 'BCA');
  assert.deepEqual(plan.newSubscriptionDismissed, ['pengeluaran|hiburan|gym|IDR']);
  const backupUi = fs.readFileSync('web/ui-feat-backup.js', 'utf8');
  assert.match(backupUi, /subscriptionTracker: \{/);
  assert.match(backupUi, /api_saveSubscriptionTracker', merged\)/);
  assert.match(backupUi, /penanda langganan gagal disimpan/, 'gagal restore dilaporkan jujur');
});

test('panel UI: di section Tagihan, tanpa tab baru, arahan batal jujur, target 44px', () => {
  const budgeting = fs.readFileSync('src/budgeting.html', 'utf8');
  assert.match(budgeting, /id="subscriptionPanel"/);
  assert.ok(budgeting.indexOf('subscriptionPanel') > budgeting.indexOf('recurringSection'),
    'panel di dalam section Tagihan & Transaksi Rutin');
  assert.ok(!budgeting.includes('subscriptionRadarCard'), 'radar lama diganti panel');
  const ui = fs.readFileSync('web/ui-recurring.js', 'utf8');
  assert.match(ui, /function renderSubscriptionPanel/);
  assert.match(ui, /sub\.empty_body/, 'empty state menjelaskan cara kerja');
  assert.match(ui, /sub\.cancel_guidance/, 'batal = arahan ke layanan, bukan janji otomatis');
  assert.match(ui, /sub\.mixed_note/, 'mata uang campuran dijelaskan');
  assert.match(ui, /toggleSubscriptionMark/, 'tandai/batalkan tanda recurring dari panel');
  assert.match(ui, /min-h-11/, 'target sentuh 44px');
  assert.ok(!ui.includes('Radar Langganan Aktif'), 'copy hardcoded lama hilang');
  // Sidebar mobile tidak menduplikasi: tidak ada entri langganan baru.
  const shell = fs.readFileSync('web/ui-shell.js', 'utf8');
  assert.ok(!/data-view="subscriptions"|view-subscriptions/.test(shell + budgeting),
    'tidak ada view/tab langganan baru');
});

test('i18n ID + EN untuk semua label langganan', () => {
  for (const key of ['sub.title', 'sub.subtitle', 'sub.active_count',
    'sub.total_month', 'sub.total_year', 'sub.mixed_note',
    'sub.empty_title', 'sub.empty_body', 'sub.proposal_title',
    'sub.proposal_body', 'sub.proposal_note', 'sub.confirm',
    'sub.not_subscription', 'sub.confirmed', 'sub.dismissed',
    'sub.make_schedule', 'sub.make_schedule_hint', 'sub.schedule_idr_only',
    'sub.mark', 'sub.unmark', 'sub.remove_marker', 'sub.unmarked_title',
    'sub.source_recurring', 'sub.source_pattern', 'sub.per_month_equiv',
    'sub.next_bill', 'sub.next_estimated', 'sub.wallet', 'sub.wallet_none',
    'sub.price_up', 'sub.price_down', 'sub.cancel_guidance', 'sub.how_note']) {
    assert.equal(i18nHtml.split(`'${key}':`).length - 1, 2, key + ' ada di ID dan EN');
  }
});
