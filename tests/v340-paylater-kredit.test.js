// v3.40 — PayLater & kartu kredit sebagai satu model (dompet ber-kind
// credit_card/paylater). Mengunci:
//  1. belanja pakai dompet kredit masuk pengeluaran + budget, menaikkan
//     tagihan, dan TIDAK menyentuh dompet kas;
//  2. tidak ada hitungan ganda: tagihan dipindah dari kas ke utang
//     (headlineTotals), kekayaan bersih sama dengan rumus mentah, bayar
//     tagihan memindah kas -> tagihan tanpa mengubah kekayaan bersih,
//     agregat mentah tetap paritas server;
//  3. pindah entitas "UtangApp - Nama" ke dompet PayLater: satu
//     transaksi non-arus, entitas jadi 0, tagihan = sisa, kas & total
//     utang & Lampiran SPT tidak bergeser;
//  4. siklus tagihan, minimal bayar, simulasi cicilan (murni);
//  5. setting creditWalletMeta: validasi ketat, patch, API server
//     baca-terkini-patch-tulis, demo;
//  6. wiring: modul lazy + proxy berpagar, form "Bayar pakai"
//     berkelompok + keterangan, halaman Utang, widget, PIN, i18n.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const core = require('../web/finance-analysis-core.js');
const FP = require('../web/finance-pro.js');
const K = require('../web/ui-kredit.js');
const SPT = require('../web/ui-lampiran-spt.js');

const read = (p) => fs.readFileSync(p, 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));

const WALLETS = [
  { id: 'w-bca', name: 'BCA', kind: 'bank', currency: 'IDR', openingBalance: 1000000 },
  { id: 'w-cash', name: 'Tunai', kind: 'cash', currency: 'IDR', openingBalance: 200000 },
  { id: 'w-spl', name: 'SPayLater', kind: 'paylater', currency: 'IDR', openingBalance: 0, creditLimit: 2000000, billingDay: 25, dueDay: 5 },
  { id: 'w-cc', name: 'Kartu Kredit', kind: 'credit_card', currency: 'IDR', openingBalance: 0, creditLimit: 10000000 },
  { id: 'w-ccusd', name: 'Card USD', kind: 'credit_card', currency: 'USD', openingBalance: 0 }
];
const flowsOf = (txs, transfers, wallets) => core.aggregateWalletAndPeriodFlows(txs, wallets || WALLETS, transfers || [], '2026-12', 1);
const payloadOf = (txs, transfers, assets, wallets) => core.buildAiCashflowPayload(
  { transactions: txs, wallets: wallets || WALLETS, transfers: transfers || [], assets: assets || [] }, '2026-12', 1);

test('v3.40 belanja PayLater: masuk pengeluaran + budget, tagihan naik, dompet kas tidak berubah', () => {
  const food = { tanggal: '2026-12-10', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 150000, walletId: 'w-spl' };
  const flows = flowsOf([food]);
  assert.equal(core.walletCashDelta(food), -150000);
  assert.equal(flows.walletBalances['w-bca'], 1000000, 'kas BCA tidak tersentuh');
  assert.equal(flows.walletBalances['w-cash'], 200000, 'kas tunai tidak tersentuh');
  assert.equal(flows.walletBalances['w-spl'], -150000, 'saldo dompet PayLater negatif = tagihan');
  assert.equal(flows.expenseTotal, 150000, 'masuk total belanja');
  assert.equal(flows.expenseByCat.get('Makanan'), 150000);
  const budget = core.summarizePeriod([{ kategori: 'Makanan', bulan: '2026-12', jumlah: 500000 }], [food], '2026-12', 1);
  assert.equal(budget.rows[0].actual, 150000, 'realisasi budget Makanan ikut');
  const summary = core.computeCreditWalletSummary(WALLETS[2], flows.walletBalances['w-spl'], '2026-12-28');
  assert.equal(summary.usedAmount, 150000);
  assert.equal(summary.availableLimit, 1850000);
  assert.equal(flows.creditBillTotal, 150000);
  assert.equal(flows.cashWalletsTotal, 1200000, 'uang aktif = kas saja');
  assert.equal(flows.utangTotalWithCredit, 150000, 'utang termasuk tagihan');
});

test('v3.40 tidak ada hitungan ganda: kas, utang, kekayaan bersih, bayar tagihan, lebih bayar', () => {
  const txs = [
    { tanggal: '2026-12-01', tipe: 'Pemasukan', kategori: 'Gaji', nominal: 5000000, walletId: 'w-bca' },
    { tanggal: '2026-12-05', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 300000, walletId: 'w-spl' },
    { tanggal: '2026-12-06', tipe: 'Pengeluaran', kategori: 'Belanja', nominal: 700000, walletId: 'w-cc' },
    { tanggal: '2026-12-07', tipe: 'Pemasukan', kategori: 'UtangPerson - Budi', nominal: 400000 },
    { tanggal: '2026-12-08', tipe: 'Pengeluaran', kategori: 'Piutang - Sari', nominal: 100000, walletId: 'w-cash' },
    { tanggal: '2026-12-09', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 20, walletId: 'w-ccusd', currency: 'USD' }
  ];
  const assets = [{ value: 2500000 }];
  const flows = flowsOf(txs);
  // Agregat mentah tidak berubah (paritas get_financial_aggregates).
  assert.equal(flows.walletsTotal, 6000000 + 200000 - 100000 - 300000 - 700000);
  assert.equal(flows.utangTotal, 400000);
  assert.equal(flows.creditBillTotal, 1000000, 'hanya tagihan kredit IDR; kartu USD tidak dicampur');
  assert.equal(flows.cashWalletsTotal, flows.walletsTotal + 1000000);
  assert.equal(flows.utangTotalWithCredit, 1400000);
  const head = core.headlineTotals(flows, 2500000);
  const rawNetWorth = flows.walletsTotal + 2500000 + flows.piutangTotal - flows.utangTotal;
  assert.equal(head.netWorth, rawNetWorth, 'kekayaan bersih identik dengan rumus mentah');
  assert.equal(head.saldoKas, 6100000);
  assert.equal(head.utangTotal, 1400000);
  const payload = payloadOf(txs, [], assets);
  assert.equal(payload.walletsTotal, head.saldoKas);
  assert.equal(payload.utangTotal, head.utangTotal);
  assert.equal(payload.netWorth, rawNetWorth);
  assert.equal(payload.creditBillTotal, 1000000);

  // Bayar tagihan PayLater lewat transfer pay_credit: kas turun, tagihan
  // turun sama besar, kekayaan bersih tetap.
  const pay = [{ tanggal: '2026-12-20', kind: 'transfer', fromWallet: 'w-bca', toWallet: 'w-spl', nominal: 300000, fee: 0 }];
  const afterPay = core.headlineTotals(flowsOf(txs, pay), 2500000);
  assert.equal(afterPay.saldoKas, head.saldoKas - 300000);
  assert.equal(afterPay.utangTotal, head.utangTotal - 300000);
  assert.equal(afterPay.netWorth, head.netWorth, 'bayar tagihan tidak mengubah kekayaan bersih');
  assert.equal(flowsOf(txs, pay).expenseTotal, flows.expenseTotal, 'bayar tagihan bukan belanja kedua');

  // Lebih bayar: kelebihan kembali dihitung uang, bukan utang negatif.
  const over = [{ tanggal: '2026-12-20', kind: 'transfer', fromWallet: 'w-bca', toWallet: 'w-spl', nominal: 350000, fee: 0 }];
  const overFlows = flowsOf(txs, over);
  assert.equal(overFlows.creditBillByWallet['w-spl'], 0);
  const afterOver = core.headlineTotals(overFlows, 2500000);
  assert.equal(afterOver.utangTotal, 1100000, 'tagihan kartu kredit lain tetap');
  assert.equal(afterOver.netWorth, head.netWorth);

  // Server paritas: compareServerAggregates tetap membandingkan angka mentah.
  const server = { wallets_total: flows.walletsTotal, utang_total: flows.utangTotal, piutang_total: flows.piutangTotal, wallet_balances: flows.walletBalances };
  assert.deepEqual(core.compareServerAggregates(server, flows), { match: true, diffs: [] });

  // Tanpa dompet kredit, angka tampil identik dengan sebelum v3.40.
  const plainWallets = WALLETS.filter((w) => !core.isCreditWalletKind(w.kind));
  const plainFlows = flowsOf(txs.filter((x) => plainWallets.some((w) => w.id === x.walletId) || !x.walletId), [], plainWallets);
  assert.equal(plainFlows.cashWalletsTotal, plainFlows.walletsTotal);
  assert.equal(plainFlows.utangTotalWithCredit, plainFlows.utangTotal);
});

test('v3.40 dashboard, halaman Utang, dan widget memakai aturan yang sama', () => {
  const dash = read('web/ui-dashboard.js');
  assert.match(dash, /FinanceAnalysisCore\.headlineTotals\(flows, 0\)/);
  assert.match(dash, /saldoKas = head \? head\.saldoKas : flows\.walletsTotal;/);
  assert.match(dash, /utangTotal = head \? head\.utangTotal : flows\.utangTotal;/);

  // Halaman Utang: total = entitas + kategori lain + tagihan kredit IDR.
  const txs = [
    { tanggal: '2026-12-02', tipe: 'Pemasukan', kategori: 'UtangApp - Kredivo', nominal: 800000 },
    { tanggal: '2026-12-03', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 250000, walletId: 'w-spl' }
  ];
  const nodes = {};
  const el = (id) => (nodes[id] = nodes[id] || { id, html: '', classList: { add() {}, remove() {} }, querySelectorAll: () => [] });
  const sandbox = {
    console,
    DB: { wallets: WALLETS, transactions: txs, entities: { UtangApp: ['Kredivo'], UtangPerson: [], Piutang: [] } },
    FinanceAnalysisCore: core,
    walletBalances: () => core.computeWalletBalances(WALLETS, txs, []),
    formatRupiah: (n) => 'Rp ' + Math.round(n).toLocaleString('id-ID'),
    escapeHtmlJS: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';'),
    renderHtml: (target, html) => { target.html = html; },
    mkActionAttrs: (a, args) => 'data-action="' + a + '" data-args=\'' + JSON.stringify(args) + '\'',
    t: (k) => (k === 'kredit.summary_note' ? 'Termasuk tagihan {amount}.' : k),
    document: { getElementById: (id) => el(id) }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-debts.js'), sandbox);
  sandbox.renderDebtLists();
  const head = core.headlineTotals(flowsOf(txs), 0);
  assert.equal(head.utangTotal, 1050000);
  assert.match(nodes.debtSummary.html, /Total utang \(sama dengan Dashboard\)<\/p><p class="text-lg font-black tabular-nums">Rp 1\.050\.000</);
  assert.match(nodes.debtSummary.html, /Termasuk tagihan Rp 250\.000\./);
  assert.match(nodes['list-utang-app'].html, /data-action="useDebtEntityForShopping" data-args="\[&#34;Kredivo&#34;\]"/, 'kartu UtangApp punya tombol Pakai untuk belanja');

  // Widget: saldo = uang aktif (tagihan kredit negatif tidak memotong).
  const wsrc = read('web/widget-snapshot.js');
  const wsb = {
    console, setTimeout: () => 0, isDataReady: true,
    document: { addEventListener: () => {}, getElementById: () => null, visibilityState: 'visible' },
    DB: { currentPeriod: '2026-12', payrollDay: 1, wallets: WALLETS, transactions: [] },
    walletBalances: () => ({ 'w-bca': 1000000, 'w-cash': 200000, 'w-spl': -250000, 'w-cc': 50000, 'w-ccusd': -5 }),
    localToday: () => '2026-12-28',
    FinanceAnalysis: { computeCashflowRunway: () => null },
    localStorage: { getItem: (k) => (k === 'mk_widget_show_balance' ? '1' : null), setItem() {} },
    sessionStorage: { getItem: () => '1', setItem() {} }
  };
  wsb.window = wsb;
  vm.runInNewContext(wsrc, wsb);
  assert.equal(wsb.__mkWidgetSnapshot.collectWidgetSnapshotData().saldo, 1250000, 'kas + lebih bayar kartu, tanpa tagihan');
});

test('v3.40 pindah entitas UtangApp -> dompet PayLater: satu transaksi non-arus, total tidak bergeser', () => {
  const wallets = WALLETS.slice(0, 2);
  const txs = [
    { tanggal: '2026-10-01', tipe: 'Pemasukan', kategori: 'UtangApp - SPayLater', nominal: 900000 },
    { tanggal: '2026-11-01', tipe: 'Pengeluaran', kategori: 'UtangApp - SPayLater', nominal: 300000, walletId: 'w-bca' },
    { tanggal: '2026-12-01', tipe: 'Pemasukan', kategori: 'Gaji', nominal: 4000000, walletId: 'w-bca' }
  ];
  const sisa = K.entityDebtBalance(txs, wallets, 'UtangApp', 'SPayLater');
  assert.equal(sisa, 600000);
  const plan = K.planEntityToPaylater({ name: 'SPayLater', balance: sisa, wallets, today: '2026-12-28', limits: { creditLimit: 3000000, dueDay: 5 } });
  assert.equal(plan.ok, true);
  assert.deepEqual(plain(plan.createWallet), { name: 'SPayLater', kind: 'paylater', currency: 'IDR', openingBalance: 0, creditLimit: 3000000, billingDay: null, dueDay: 5 });
  assert.deepEqual(plain(plan.transaction), {
    tanggal: '2026-12-28', tipe: 'Pengeluaran', kategori: 'UtangApp - SPayLater', nominal: 600000,
    keterangan: 'Dipindah ke dompet PayLater', walletId: ''
  });
  assert.equal(K.MIGRATION_NOTE, 'Dipindah ke dompet PayLater');

  const before = flowsOf(txs, [], wallets);
  const newWallet = Object.assign({ id: 'w-new' }, plan.createWallet);
  const walletsAfter = wallets.concat([newWallet]);
  const moveTx = Object.assign({}, plan.transaction, { walletId: 'w-new' });
  const txsAfter = txs.concat([moveTx]);
  const after = flowsOf(txsAfter, [], walletsAfter);

  assert.equal(core.walletCashDelta(moveTx), -600000);
  assert.equal(core.isNonFlowCategory(moveTx.kategori), true, 'pemindahan bukan arus belanja');
  assert.equal(K.entityDebtBalance(txsAfter, walletsAfter, 'UtangApp', 'SPayLater'), 0, 'utang entitas jadi 0');
  assert.equal(after.walletBalances['w-new'], -600000, 'tagihan dompet = sisa');
  assert.equal(after.walletBalances['w-bca'], before.walletBalances['w-bca'], 'kas BCA tidak berubah');
  assert.equal(after.walletBalances['w-cash'], before.walletBalances['w-cash']);
  assert.equal(after.expenseTotal, before.expenseTotal, 'bukan belanja');
  assert.equal(after.cashWalletsTotal, before.cashWalletsTotal, 'uang aktif tetap');
  assert.equal(after.utangTotalWithCredit, before.utangTotalWithCredit, 'total utang tetap (pindah tempat)');
  assert.equal(after.utangTotal, before.utangTotal - 600000);
  assert.equal(after.creditBillTotal, 600000);
  assert.equal(core.headlineTotals(after, 0).netWorth, core.headlineTotals(before, 0).netWorth);

  // Lampiran SPT: baris entitas hilang, baris tagihan PayLater muncul,
  // total utang sama.
  const sptBefore = SPT.buildSptRows({ year: '2026', wallets, transactions: txs, transfers: [], entities: { UtangApp: ['SPayLater'] }, core });
  const sptAfter = SPT.buildSptRows({ year: '2026', wallets: walletsAfter, transactions: txsAfter, transfers: [], entities: { UtangApp: ['SPayLater'] }, core });
  assert.equal(SPT.sptTotals(sptAfter).utang, SPT.sptTotals(sptBefore).utang);
  assert.ok(sptBefore.utang.some((r) => r.source === 'debt' && r.value === 600000));
  assert.ok(!sptAfter.utang.some((r) => r.source === 'debt'), 'entitas lunas tidak dilaporkan lagi');
  assert.ok(sptAfter.utang.some((r) => r.source === 'credit' && r.code === '101' && r.value === 600000));

  // Sisa 0: cukup dompet; dompet bernama sama dipakai ulang; tanpa
  // dompet sama sekali ditolak (dompet baru akan jadi dompet pertama).
  const zero = K.planEntityToPaylater({ name: 'Akulaku', balance: 0, wallets, today: '2026-12-28' });
  assert.equal(zero.transaction, null);
  assert.ok(zero.createWallet);
  const reuse = K.planEntityToPaylater({ name: 'spaylater', balance: 100, wallets: walletsAfter, today: '2026-12-28' });
  assert.equal(reuse.reuseWalletId, 'w-new');
  assert.equal(reuse.createWallet, null);
  assert.equal(reuse.transaction.walletId, 'w-new');
  assert.equal(K.planEntityToPaylater({ name: 'X', balance: 5, wallets: [], today: '2026-12-28' }).reason, 'no_wallet');
  assert.equal(K.planEntityToPaylater({ name: 'x'.repeat(81), balance: 5, wallets, today: '2026-12-28' }).reason, 'name');
  assert.equal(K.planEntityToPaylater({ name: 'Lebih', balance: -5000, wallets, today: '2026-12-28' }).transaction, null, 'lebih bayar tidak dipindah');
});

test('v3.40 siklus tagihan dari tanggal cetak + jatuh tempo (murni, lintas bulan pendek)', () => {
  assert.deepEqual(plain(K.creditCycle(20, 5, '2026-12-28')), {
    periodStart: '2026-12-21', periodEnd: '2027-01-20', statementDate: '2027-01-20', dueDate: '2027-02-05',
    lastStatementDate: '2026-12-20', lastDueDate: '2027-01-05'
  });
  const mid = K.creditCycle(20, 5, '2026-12-15');
  assert.equal(mid.periodStart, '2026-11-21');
  assert.equal(mid.periodEnd, '2026-12-20');
  assert.equal(mid.dueDate, '2027-01-05');
  assert.equal(K.creditCycle(20, 5, '2026-12-20').periodEnd, '2026-12-20', 'hari cetak masih periode berjalan');
  const feb = K.creditCycle(31, 10, '2027-02-10');
  assert.equal(feb.periodEnd, '2027-02-28', 'cetak 31 di Februari = 28');
  assert.equal(feb.periodStart, '2027-02-01');
  assert.equal(feb.dueDate, '2027-03-10');
  const sameMonth = K.creditCycle(5, 25, '2026-12-03');
  assert.equal(sameMonth.periodEnd, '2026-12-05');
  assert.equal(sameMonth.dueDate, '2026-12-25', 'tempo sesudah cetak di bulan yang sama');
  assert.equal(K.creditCycle(null, 5, '2026-12-03'), null);
  assert.equal(K.creditCycle(20, null, '2026-12-03').dueDate, '');
  assert.equal(K.creditCycle(20, 5, 'kemarin'), null);
  const txs = [
    { tanggal: '2026-12-21', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 100, walletId: 'w-spl' },
    { tanggal: '2026-12-20', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 999, walletId: 'w-spl' },
    { tanggal: '2026-12-22', tipe: 'Pengeluaran', kategori: 'UtangApp - X', nominal: 999, walletId: 'w-spl' },
    { tanggal: '2026-12-23', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 50, walletId: 'w-bca' }
  ];
  assert.equal(K.spendInRange(txs, 'w-spl', '2026-12-21', '2027-01-20'), 100, 'hanya belanja periode ini di dompet ini');
});

test('v3.40 minimal bayar dan simulasi cicilan (perkiraan flat)', () => {
  assert.equal(K.minimumPayment(1000000, { minPayPct: 10 }).amount, 100000);
  assert.equal(K.minimumPayment(1000000, { minPayPct: 10, minPayAmount: 150000 }).amount, 150000, 'ambil yang terbesar');
  assert.equal(K.minimumPayment(40000, { minPayPct: 10, minPayAmount: 50000 }).amount, 40000, 'tidak melebihi tagihan');
  assert.equal(K.minimumPayment(333333, { minPayPct: 5 }).amount, 16667, 'persen dibulatkan ke atas');
  assert.equal(K.minimumPayment(500000, {}).amount, null, 'tanpa pengaturan tidak dikarang');
  assert.equal(K.minimumPayment(0, { minPayPct: 10 }).amount, 0);

  assert.deepEqual(plain(K.simulateInstallment(1200000, 6, 2.5)), {
    ok: true, principal: 1200000, tenor: 6, ratePctMonthly: 2.5, monthly: 230000, totalInterest: 180000, totalPay: 1380000
  });
  const zero = K.simulateInstallment(1000000, 3, 0);
  assert.equal(zero.monthly, 333334, 'dibulatkan ke atas supaya total tidak kurang');
  assert.equal(zero.totalInterest, 0);
  assert.equal(K.simulateInstallment(1000000, 12, 1.75).totalInterest, 210000);
  assert.equal(K.simulateInstallment(1000000, 5, 1).reason, 'tenor');
  assert.equal(K.simulateInstallment(0, 3, 1).reason, 'principal');
  assert.equal(K.simulateInstallment(1000, 3, 21).reason, 'rate');
  assert.equal(K.simulateInstallment(1000, 3, -1).reason, 'rate');
  assert.deepEqual([...K.SIM_TENORS], [3, 6, 12]);
});

test('v3.40 setting creditWalletMeta: validasi ketat, baca longgar, patch per dompet', () => {
  const ok = FP.normalizeCreditWalletMeta({ 'w-spl': { minPayPct: 10, minPayAmount: 50000, interestPctMonthly: 2.95 } }, { strict: true });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(plain(ok.map), { 'w-spl': { minPayPct: 10, minPayAmount: 50000, interestPctMonthly: 2.95 } });
  for (const [entry, re] of [
    [{ minPayPct: '10' }, /Persen/],
    [{ minPayPct: 0 }, /Persen/],
    [{ minPayPct: 101 }, /Persen/],
    [{ minPayAmount: -1 }, /Nominal/],
    [{ interestPctMonthly: 21 }, /Bunga/],
    [{ interestPctMonthly: -0.5 }, /Bunga/],
    [{ minPayPct: 5, extra: 1 }, /tidak dikenal/],
    [{}, /minimal satu/],
    [[], /tidak valid/],
    ['x', /tidak valid/]
  ]) {
    const res = FP.normalizeCreditWalletMeta({ 'w-1': entry }, { strict: true });
    assert.match(res.errors.join(' '), re, JSON.stringify(entry));
  }
  assert.match(FP.normalizeCreditWalletMeta({ 'bad id': { minPayPct: 1 } }, { strict: true }).errors.join(' '), /ID dompet/);
  const many = {};
  for (let i = 0; i < 51; i += 1) many['w' + i] = { minPayPct: 1 };
  assert.match(FP.normalizeCreditWalletMeta(many, { strict: true }).errors.join(' '), /maks 50/);
  const lenient = FP.normalizeCreditWalletMeta({ a: { minPayPct: '7' }, b: { minPayPct: 0 }, c: 5 });
  assert.deepEqual(plain(lenient.map), { a: { minPayPct: 7 } }, 'baca longgar: string angka lama diterima, entri rusak dibuang');
  assert.deepEqual(lenient.errors, []);
  assert.deepEqual(plain(FP.normalizeCreditWalletMeta('{rusak').map), {});

  const base = { a: { minPayPct: 10 }, b: { minPayAmount: 1000 } };
  const set = FP.normalizeCreditMetaPatch({ walletId: 'c', entry: { interestPctMonthly: 2 } });
  assert.deepEqual(set.errors, []);
  assert.deepEqual(plain(FP.applyCreditMetaPatches(base, set.patches)), Object.assign({}, base, { c: { interestPctMonthly: 2 } }));
  assert.deepEqual(plain(FP.applyCreditMetaPatches(base, FP.normalizeCreditMetaPatch({ walletId: 'a', entry: null }).patches)), { b: base.b });
  const batch = FP.normalizeCreditMetaPatch({ patches: [{ walletId: 'a', entry: { minPayPct: 20 } }, { walletId: 'b', entry: null }] });
  assert.deepEqual(plain(FP.applyCreditMetaPatches(base, batch.patches)), { a: { minPayPct: 20 } });
  for (const bad of [null, [], { walletId: 'a' }, { entry: null }, { walletId: 'a b', entry: null },
    { walletId: 'a', entry: { minPayPct: '5' } }, { walletId: 'a', entry: null, x: 1 }, { patches: [] },
    { patches: [{ walletId: 'a', entry: null }], walletId: 'b' }]) {
    const res = FP.normalizeCreditMetaPatch(bad);
    assert.ok(res.errors.length > 0, JSON.stringify(bad));
    assert.deepEqual(res.patches, []);
  }
});

function loadAdminHandlers(server) {
  const writes = [];
  const values = server.settings;
  const tokens = {};
  const fakeSb = {
    from(table) {
      if (table === 'wallets') return { select: async () => ({ data: server.wallets.map((id) => ({ id })), error: null }) };
      assert.equal(table, 'settings');
      const filters = {};
      let write;
      const q = {
        select() { return q; },
        eq(k,v) { filters[k]=v; return q; },
        is(k,v) { return q.eq(k,v); },
        insert(row) { Object.assign(filters,row); write=row; return q; },
        update(row) { write=row; return q; },
        async maybeSingle() {
          assert.equal(filters.user_id,'owner');
          const key=filters.key;
          const token=tokens[key] || null;
          if (!write) return { data: values[key] === undefined ? null : {value:values[key],write_token:token} };
          if (write.key ? values[key] !== undefined : filters.write_token !== token) return { data:null };
          writes.push([key,write.value]);
          values[key]=write.value;
          tokens[key]='token-'+writes.length;
          return {data:{key}};
        }
      };
      return q;
    }
  };
  const sandbox = {
    __mkAuthUserId: "owner",
    console, FinancePro: FP,
    __mkSb: {
      sb: fakeSb, handlers: {},
      fail: (e) => { if (e) throw e; },
      fetchAll: async () => [],
      setSetting: async (key, value) => { writes.push([key, value]); server.settings[key] = value; }
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/supabase-admin.js'), sandbox, { filename: 'supabase-admin.js' });
  return { handlers: sandbox.__mkSb.handlers, writes, sandbox };
}

test('v3.40 api_saveCreditWalletMeta: baca peta terkini, patch satu dompet, pangkas dompet terhapus, tulis strict', async () => {
  const server = {
    settings: { creditWalletMeta: JSON.stringify({ 'w-a': { minPayPct: 10 }, 'w-hilang': { minPayPct: 5 } }) },
    wallets: ['w-a', 'w-b']
  };
  const { handlers, writes } = loadAdminHandlers(server);
  const res = await handlers.api_saveCreditWalletMeta({ walletId: 'w-b', entry: { minPayAmount: 50000, interestPctMonthly: 1.75 } });
  assert.deepEqual(plain(res.creditWalletMeta), { 'w-a': { minPayPct: 10 }, 'w-b': { minPayAmount: 50000, interestPctMonthly: 1.75 } });
  assert.deepEqual(writes.map((w) => w[0]), ['creditWalletMeta']);
  await assert.rejects(handlers.api_saveCreditWalletMeta({ walletId: 'w-b', entry: { minPayPct: 300 } }), /Persen/);
  await assert.rejects(handlers.api_saveCreditWalletMeta({ 'w-b': { minPayPct: 3 } }), /tidak valid/, 'peta utuh ditolak');
  assert.equal(writes.length, 1, 'patch tidak valid tidak menulis');
  server.settings.creditWalletMeta = '{rusak';
  const fresh = await handlers.api_saveCreditWalletMeta({ walletId: 'w-a', entry: { minPayPct: 3 } });
  assert.deepEqual(plain(fresh.creditWalletMeta), { 'w-a': { minPayPct: 3 } });
});

test('v3.40 jalur setting creditWalletMeta: parser muat awal, demo, cache, DB, hidrasi', () => {
  const coreSrc = read('web/supabase-core.js');
  assert.match(coreSrc, /function parseCreditWalletMetaSetting\(rawValue\) \{[\s\S]*?fp\.normalizeCreditWalletMeta\(parsed\)\.map/);
  assert.match(coreSrc, /creditWalletMeta: parseCreditWalletMetaSetting\(settings\.creditWalletMeta\),/);
  const api = read('web/supabase-api.js');
  assert.match(api, /api_saveCreditWalletMeta: \(patch\) => \{[\s\S]*?normalizeCreditMetaPatch\(patch\)[\s\S]*?readSettingMapForWrite\(JSON\.stringify\(s\.creditWalletMeta \|\| \{\}\), fp\.normalizeCreditWalletMeta\)[\s\S]*?applyCreditMetaPatches\(current, patches\)[\s\S]*?s\.creditWalletMeta = clean;/);
  assert.match(api, /creditWalletMeta: s\.creditWalletMeta \|\| \{\},/);
  assert.match(read('web/ui-feat-cache.js'), /'creditWalletMeta', 'arisanGroups',/);
  assert.match(read('web/ui-state.js'), /if \(has\('creditWalletMeta'\)\) root\.DB\.creditWalletMeta =/);
  assert.match(read('web/ui-state.js'), /creditWalletMeta: \{\},/);
  assert.match(read('web/ui-shell.js'), /DB\.creditWalletMeta = data\.creditWalletMeta && typeof data\.creditWalletMeta === 'object'/);
  assert.doesNotMatch(read('web/ui-kredit.js'), /api_addTransaction[^\n]*\n[^\n]*api_addTransaction/, 'satu jalur tulis transaksi saja');
});

function lazySandbox(db) {
  const appended = [];
  const els = {};
  const sandbox = {
    console, Promise,
    isDataReady: true,
    DB: db,
    document: {
      createElement: () => ({}),
      head: { appendChild: (s) => { appended.push(s.src); queueMicrotask(() => s.onload && s.onload()); } },
      getElementById: (id) => (els[id] = els[id] || { id, textContent: 'x', classList: { removed: [], remove(c) { this.removed.push(c); }, add() {} } }),
      addEventListener: () => {}
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/lazy-modules.js'), sandbox);
  return { sandbox, appended, els };
}

test('v3.40 modul lazy: daftar, aksi, proxy berpagar tidak mengunduh tanpa data', async () => {
  const build = read('build.mjs');
  const lazy = read('web/lazy-modules.js');
  const list = (src, name) => [...src.match(new RegExp(`(?:const|var) ${name} = \\[([\\s\\S]*?)\\];`))[1].replace(/\/\/[^\n]*/g, '').matchAll(/'([^']+\.js)'/g)].map((m) => m[1]);
  const fromBuild = list(build, 'LAZY_MODULES');
  assert.deepEqual(fromBuild, list(lazy, 'LAZY_MODULE_FILES'));
  assert.equal(fromBuild[fromBuild.length - 1], 'ui-category-icons.js', 'ui-category-icons.js tetap terakhir');
  assert.ok(fromBuild.indexOf('ui-kredit.js') !== -1 && fromBuild.indexOf('ui-kredit.js') < fromBuild.indexOf('ui-category-icons.js'));

  const empty = lazySandbox({ wallets: [{ id: 'b', kind: 'bank' }], arisanGroups: {} });
  for (const a of ['openCreditWalletSheet', 'payCreditWalletBill', 'openFormPayWith', 'useDebtEntityForShopping']) {
    assert.deepEqual([...empty.sandbox.mkLazy.modulesForAction(a)], ['ui-kredit.js'], a);
  }
  assert.deepEqual([...empty.sandbox.mkLazy.modulesForAction('openArisanEditor')], ['ui-arisan.js']);
  assert.equal(empty.sandbox.renderCreditDebtSection(), undefined);
  assert.equal(empty.sandbox.renderArisanPanel(), undefined);
  assert.deepEqual(empty.appended, [], 'tanpa dompet kredit / grup arisan modul tidak diunduh');
  assert.deepEqual(empty.els.creditDebtEmpty.classList.removed, ['hide'], 'keadaan kosong statis tampil');
  assert.equal(empty.els['list-kredit'].textContent, '');

  const withCredit = lazySandbox({ wallets: [{ id: 'p', kind: 'paylater' }], arisanGroups: { g: {} } });
  assert.equal(withCredit.sandbox.mkLazy.__gates.creditSectionMayShow(), true);
  assert.equal(withCredit.sandbox.mkLazy.__gates.arisanPanelMayShow(), true);
  await withCredit.sandbox.renderCreditDebtSection();
  assert.deepEqual(withCredit.appended, ['./app/ui-kredit.js']);

  // Kedua bagian digambar bersama daftar utang (pemilik view Utang),
  // lewat proxy: kegagalan satu bagian tidak menggagalkan daftar utang.
  assert.match(read('web/ui-debts.js'), /\['renderCreditDebtSection', 'renderArisanPanel'\]\.forEach\(\(name\) => \{\n      if \(typeof root\[name\] !== 'function'\) return;\n      try \{ root\[name\]\(\); \}/);
});

test('v3.40 form Catat: "Bayar pakai" mengelompokkan dompet kredit + keterangan tagihan', () => {
  const made = [];
  const mkNode = (tag) => {
    const n = { tag, children: [], appendChild(c) { this.children.push(c); } };
    made.push(n);
    return n;
  };
  const select = { replaced: null, replaceChildren(...nodes) { this.replaced = nodes; } };
  const sandbox = {
    console,
    DB: { wallets: WALLETS.slice(0, 3) },
    t: (k) => ({ 'form.wallet_group_cash': 'Dompet kas', 'form.wallet_group_credit': 'PayLater & Kartu Kredit', 'wallet.kind_bank': 'Bank', 'wallet.kind_cash': 'Tunai' }[k] || k),
    escapeHtmlJS: (s) => String(s),
    renderSelectOptions: () => { throw new Error('harus pakai optgroup'); },
    document: { getElementById: (id) => (id === 'tr_wallet' ? select : null), createElement: mkNode }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-wallets.js'), sandbox);
  sandbox.fillWalletSelect('tr_wallet', 'w-spl');
  assert.deepEqual(select.replaced.map((g) => g.label), ['Dompet kas', 'PayLater & Kartu Kredit']);
  assert.deepEqual(select.replaced[0].children.map((o) => o.value), ['w-bca', 'w-cash']);
  assert.deepEqual(select.replaced[1].children.map((o) => o.value), ['w-spl']);
  assert.equal(select.replaced[1].children[0].selected, true);

  const form = read('web/ui-form.js');
  assert.match(form, /function syncWalletCreditHint\(\) \{[\s\S]*?kind !== 'credit_card' && kind !== 'paylater'[\s\S]*?'form\.credit_hint_in' : 'form\.credit_hint_out'/);
  assert.match(form, /walletSel\.dataset\.currency = cur;\n    syncWalletCreditHint\(\);/);
  const html = read('src/form.html');
  assert.match(html, /<p id="tr_wallet_credit_hint" role="status" class="hide [^"]*"><i class="ph ph-hand-coins[^"]*" aria-hidden="true"><\/i><span id="tr_wallet_credit_hint_text"><\/span><\/p>/);

  // Keterangan nyata dijalankan di vm dengan elemen tiruan.
  const els = {
    tr_wallet: { value: 'w-spl' }, tr_tipe: { value: 'Pengeluaran' },
    tr_wallet_credit_hint: { classList: { hidden: true, add() { this.hidden = true; }, remove() { this.hidden = false; } } },
    tr_wallet_credit_hint_text: { textContent: '' }
  };
  const fsb = {
    console, DB: { wallets: WALLETS }, document: { getElementById: (id) => els[id] || null, addEventListener: () => {} },
    t: (k) => ({ 'form.credit_hint_out': 'Tidak mengurangi saldo kas. Menambah tagihan {name}.', 'form.credit_hint_in': 'Tidak menambah saldo kas. Mengurangi tagihan {name}.' }[k] || k)
  };
  fsb.window = fsb;
  vm.createContext(fsb);
  vm.runInContext(form, fsb);
  fsb.syncWalletCreditHint();
  assert.equal(els.tr_wallet_credit_hint_text.textContent, 'Tidak mengurangi saldo kas. Menambah tagihan SPayLater.');
  assert.equal(els.tr_wallet_credit_hint.classList.hidden, false);
  els.tr_wallet.value = 'w-bca';
  fsb.syncWalletCreditHint();
  assert.equal(els.tr_wallet_credit_hint.classList.hidden, true, 'dompet kas: keterangan disembunyikan');
});

test('v3.40 halaman Utang + detail dompet + kunci PIN + i18n', () => {
  const utang = read('src/utang.html');
  assert.match(utang, /<section id="creditDebtSection"[\s\S]*?id="creditDebtEmpty"[\s\S]*?id="list-kredit"/);
  assert.match(utang, /data-action="addWallet" data-args='\["paylater"\]'/);
  const wallets = read('web/ui-wallets.js');
  assert.match(wallets, /async function addWallet\(presetKind\) \{\n    const preset = isCreditWalletKind\(presetKind\) \? presetKind : '';/);
  const kredit = read('web/ui-kredit.js');
  assert.match(kredit, /mkActionAttrs\('payCreditWalletBill', \[w\.id\]\)/);
  assert.match(kredit, /mkActionAttrs\('openFormPayWith', \[w\.id\]\)/);
  assert.match(kredit, /openTransferModal\('pay_credit', w\.id, bill\)/, 'bayar tagihan memakai pay_credit yang sudah ada');
  assert.match(kredit, /callServer\('api_saveCreditWalletMeta', res\.value\)/);
  assert.match(read('web/ui-feat-modals.js'), /data-action="swalClose\|openCreditWalletSheet"/);
  // Modal berangka ditandai dan ditutup saat aplikasi terkunci.
  assert.match(kredit, /' mk-sensitive-swal'/);
  const account = read('web/ui-feat-account.js');
  assert.match(account, /function closeSensitiveSheets\(\) \{[\s\S]*?classList\.contains\('mk-sensitive-swal'\)\) S\.close\(\);/);
  // Tidak ada inline handler / innerHTML di modul baru. Placeholder kamus
  // diisi split/join (semua kemunculan, nama "$&" tidak jadi pola replace):
  // teks pindah entitas memuat {amount} dua kali.
  assert.equal((read('src/i18n.html').match(/'kredit\.migrate_effect_move': '[^']*'/)[0].match(/\{amount\}/g) || []).length, 2);
  for (const f of ['web/ui-kredit.js', 'web/ui-arisan.js']) {
    const src = read(f);
    assert.doesNotMatch(src, /\.replace\('\{/, f + ' mengisi placeholder lewat fill()');
    assert.match(src, /s\.split\('\{' \+ k \+ '\}'\)\.join\(String\(vars\[k\]\)\)/);
    assert.doesNotMatch(src, /\son[a-z]+\s*=\s*["']/i, f + ' tanpa inline handler');
    assert.doesNotMatch(src, /\.innerHTML\s*=/, f + ' tanpa innerHTML');
    assert.doesNotMatch(src, /\b(?:bg|text|border|ring|from|to)-\$\{/, f + ' tanpa kelas Tailwind dinamis');
  }
  const html = read('src/i18n.html');
  const dict = vm.runInNewContext(`${html.match(/<script>([\s\S]*?)<\/script>/)[1]}\n({ id: I18N.id, en: I18N.en });`, {
    localStorage: { getItem: () => 'id', setItem: () => {} },
    document: { addEventListener: () => {}, querySelectorAll: () => [] },
    window: {}
  });
  const used = new Set();
  for (const f of ['web/ui-kredit.js', 'web/ui-debts.js', 'web/ui-form.js', 'web/ui-wallets.js', 'web/ui-feat-modals.js']) {
    for (const m of read(f).matchAll(/'((?:kredit|form)\.[a-z_]+)'/g)) used.add(m[1]);
  }
  for (const m of utang.matchAll(/data-i18n[a-z-]*="(kredit\.[a-z_]+)"/g)) used.add(m[1]);
  for (const key of used) {
    assert.ok(dict.id[key], 'ID ' + key);
    assert.ok(dict.en[key], 'EN ' + key);
  }
  assert.equal(dict.id['form.wallet_out'], 'Bayar pakai');
  assert.equal(dict.id['form.credit_hint_out'], 'Tidak mengurangi saldo kas. Menambah tagihan {name}.');
});
