// Gelombang 5 update besar: multi-mata-uang per dompet.
// Guard utama: data lama (semua IDR) tidak bergeser satu angka
// pun; saldo valas tidak pernah dicampur ke total Rupiah;
// konversi hanya kurs manual berlabel; transfer beda mata uang
// mencatat dua nominal + kurs tersirat.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../web/finance-analysis-core.js');
const backup = require('../web/finance-analysis-backup.js');
const portfolio = require('../web/finance-analysis-portfolio.js');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const idrWallet = { id: 'w-idr', name: 'BCA', kind: 'bank', currency: 'IDR', openingBalance: 1000000 };
const usdWallet = { id: 'w-usd', name: 'Wise USD', kind: 'bank', currency: 'USD', openingBalance: 100 };
const sgdWallet = { id: 'w-sgd', name: 'DBS', kind: 'bank', currency: 'SGD', openingBalance: 50 };

test('G5 dompet IDR lama tidak geser: agregat identik tanpa field currency', () => {
  const wallets = [
    { id: 'a', name: 'BCA', kind: 'bank', openingBalance: 8500000 },
    { id: 'b', name: 'Tunai', kind: 'cash', openingBalance: 450000 }
  ];
  const tx = [
    { tanggal: '2026-12-01', tipe: 'Pemasukan', kategori: 'Gaji', nominal: 10500000, walletId: 'a' },
    { tanggal: '2026-12-02', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 680000, walletId: 'b' },
    { tanggal: '2026-12-03', tipe: 'Pengeluaran', kategori: 'Piutang - Budi', nominal: 200000, walletId: 'a' }
  ];
  const tr = [{ fromWallet: 'a', toWallet: 'b', nominal: 500000, fee: 2500 }];
  const flows = core.aggregateWalletAndPeriodFlows(tx, wallets, tr, '2026-12', 1);
  assert.equal(flows.walletsTotal, 8500000 + 450000 + 10500000 - 680000 - 200000 - 2500);
  assert.equal(flows.incomeTotal, 10500000);
  assert.equal(flows.expenseTotal, 680000);
  assert.equal(flows.piutangTotal, 200000);
  assert.deepEqual(flows.walletTotalsByCurrency, [{ currency: 'IDR', total: flows.walletsTotal }]);
  assert.equal(flows.hasForeignWallets, false);
});

test('G5 saldo valas terpisah, tidak masuk total IDR/budget/runway', () => {
  const wallets = [idrWallet, usdWallet];
  const tx = [
    { tanggal: '2026-12-01', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 50000, walletId: 'w-idr', currency: 'IDR' },
    { tanggal: '2026-12-01', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 10, walletId: 'w-usd', currency: 'USD' },
    { tanggal: '2026-12-01', tipe: 'Pemasukan', kategori: 'Gaji', nominal: 200, walletId: 'w-usd', currency: 'USD' }
  ];
  const flows = core.aggregateWalletAndPeriodFlows(tx, wallets, [], '2026-12', 1);
  assert.equal(flows.walletsTotal, 950000);
  assert.deepEqual(flows.walletTotalsByCurrency, [
    { currency: 'IDR', total: 950000 },
    { currency: 'USD', total: 290 }
  ]);
  assert.equal(flows.expenseTotal, 50000);
  assert.equal(flows.incomeTotal, 0);
  const budget = core.summarizePeriod(
    [{ kategori: 'Makanan', bulan: '2026-12', jumlah: 100000 }], tx, '2026-12', 1);
  assert.equal(budget.actualTotal, 50000);
  const runway = portfolio.computeCashflowRunway(
    { transactions: tx, wallets, transfers: [], recurring: [], primaryBankWalletId: 'w-usd' },
    '2026-12', 1, '2026-12-02');
  // Dompet utama valas bukan acuan runway IDR.
  assert.equal(runway.referenceWalletId, '');
  assert.equal(runway.liquidCash, 950000);
});

test('G5 transfer beda mata uang: dua nominal + kurs tersirat', () => {
  const wallets = [idrWallet, usdWallet];
  const tr = [{
    fromWallet: 'w-idr', toWallet: 'w-usd', nominal: 162500, fee: 2500,
    toNominal: 10, fromCurrency: 'IDR', toCurrency: 'USD', exchangeRate: 10 / 162500
  }];
  const bal = core.computeWalletBalances(wallets, [], tr);
  assert.equal(bal['w-idr'], 1000000 - 162500 - 2500);
  assert.equal(bal['w-usd'], 110);
  assert.equal(core.impliedTransferRate(162500, 10), 10 / 162500);
  assert.equal(core.impliedTransferRate(0, 10), null);
  // Transfer lama tanpa toNominal tetap nominal penuh.
  const legacy = core.computeWalletBalances(
    [idrWallet, { ...idrWallet, id: 'w2', openingBalance: 0 }], [],
    [{ fromWallet: 'w-idr', toWallet: 'w2', nominal: 100000, fee: 0 }]);
  assert.equal(legacy.w2, 100000);
});

test('G5 kurs manual: hanya yang ada yang dikonversi, sisanya missing', () => {
  const totals = [
    { currency: 'IDR', total: 950000 },
    { currency: 'USD', total: 100 },
    { currency: 'SGD', total: 50 }
  ];
  const none = core.convertTotalsToIdr(totals, {});
  assert.equal(none.convertedIdr, 0);
  assert.deepEqual(none.missing, ['USD', 'SGD']);
  const some = core.convertTotalsToIdr(totals, {
    USD: { rate: 16250, updatedAt: '2026-12-08', source: 'manual' },
    SGD: { rate: -1 },
    XXX: { rate: 1 },
    IDR: { rate: 999 }
  });
  assert.equal(some.convertedIdr, 1625000);
  assert.deepEqual(some.missing, ['SGD']);
  assert.equal(some.converted[0].updatedAt, '2026-12-08');
  assert.deepEqual(core.normalizeManualRates('bukan json'), {});
  assert.deepEqual(core.normalizeManualRates({ USD: 16000 }).USD.rate, 16000);
});

test('G5 format per mata uang: simbol + desimal benar', () => {
  assert.match(core.formatMoney(1500000, 'IDR'), /Rp\s?1\.500\.000/);
  assert.match(core.formatMoney(1250.5, 'USD'), /US\$1\.250,50/);
  assert.match(core.formatMoney(1250.5, 'SGD'), /SGD\s?1\.250,50/);
  assert.match(core.formatMoney(1250.5, 'EUR'), /€\s?1\.250,50/);
  assert.equal(core.formatMoney(12.5, 'USDT'), 'USDT 12,50');
  assert.equal(core.currencyDecimals('JPY'), 0);
  assert.equal(core.normalizeCurrency('usd'), 'USD');
  assert.equal(core.normalizeCurrency('XXX'), 'IDR');
  assert.equal(core.isSupportedCurrency('USDT'), true);
});

test('G5 parse nominal valas tidak menebak ribuan/desimal', () => {
  assert.equal(core.parseMoneyInput('1.250,50', 'USD'), 1250.5);
  assert.equal(core.parseMoneyInput('1,250.50', 'USD'), 1250.5);
  assert.equal(core.parseMoneyInput('1250.50', 'USD'), 1250.5);
  assert.equal(core.parseMoneyInput('1.250.000', 'IDR'), 1250000);
  assert.equal(core.parseMoneyInput('16.250', 'IDR'), 16250);
  assert.ok(Number.isNaN(core.parseMoneyInput('abc', 'USD')));
});

test('G5 utang/piutang valas tidak masuk total IDR', () => {
  const tx = [
    { tanggal: '2026-12-01', tipe: 'Pengeluaran', kategori: 'Piutang - Budi', nominal: 100000, walletId: 'w-idr', currency: 'IDR' },
    { tanggal: '2026-12-01', tipe: 'Pengeluaran', kategori: 'Piutang - Budi', nominal: 20, walletId: 'w-usd', currency: 'USD' }
  ];
  const flows = core.aggregateWalletAndPeriodFlows(tx, [idrWallet, usdWallet], [], '2026-12', 1);
  assert.equal(flows.piutangTotal, 100000);
  assert.equal(flows.debtByCurrency.USD.piutang, 20);
  assert.equal(flows.debtByCurrency.IDR.piutang, 100000);
});

test('G5 backup/restore membawa mata uang, toNominal, dan kurs', () => {
  const plan = backup.prepareBackupRestorePayload({
    schemaVersion: 2,
    wallets: [
      { id: 'old-idr', name: 'BCA', kind: 'bank', currency: 'IDR', openingBalance: 1000 },
      { id: 'old-usd', name: 'Wise USD', kind: 'bank', currency: 'USD', openingBalance: 100 }
    ],
    transactions: [
      { id: 't1', tanggal: '2026-12-01', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 10, walletId: 'old-usd', currency: 'USD' }
    ],
    transfers: [
      { id: 'x1', tanggal: '2026-12-01', kind: 'transfer', fromWallet: 'old-idr', toWallet: 'old-usd', nominal: 162500, fee: 0, toNominal: 10, fromCurrency: 'IDR', toCurrency: 'USD' }
    ],
    currencyRates: { USD: { rate: 16250, updatedAt: '2026-12-08', source: 'manual' } }
  }, { wallets: [], transactions: [], transfers: [], currencyRates: {} });
  assert.equal(plan.valid, true, plan.error || '');
  assert.equal(plan.newWallets.find((w) => w.name === 'Wise USD').currency, 'USD');
  assert.equal(plan.newTransactions[0].currency, 'USD');
  assert.equal(plan.newTransfers[0].toNominal, 10);
  assert.equal(plan.newTransfers[0].exchangeRate, 10 / 162500);
  assert.equal(plan.newCurrencyRates.USD.rate, 16250);
  // Kurs existing tidak ditimpa restore.
  const plan2 = backup.prepareBackupRestorePayload({
    schemaVersion: 2,
    currencyRates: { USD: { rate: 1, updatedAt: '2026-01-01' } }
  }, { currencyRates: { USD: { rate: 16000, updatedAt: '2026-12-01' } } });
  assert.deepEqual(plan2.newCurrencyRates, {});
  // Transfer beda mata uang tanpa nominal masuk = backup ditolak.
  const bad = backup.prepareBackupRestorePayload({
    schemaVersion: 2,
    wallets: [
      { id: 'a', name: 'BCA', kind: 'bank', currency: 'IDR', openingBalance: 0 },
      { id: 'b', name: 'Wise', kind: 'bank', currency: 'USD', openingBalance: 0 }
    ],
    transfers: [{ id: 'x', tanggal: '2026-12-01', kind: 'transfer', fromWallet: 'a', toWallet: 'b', nominal: 1000, fee: 0, fromCurrency: 'IDR', toCurrency: 'USD' }]
  }, { wallets: [], transfers: [] });
  assert.equal(bad.valid, false);
});

test('G5 migrasi: kolom, trigger kunci, RPC dua nominal, agregat per mata uang', () => {
  const mig = read('supabase/migrations/20261208030000_multi_currency_wallets.sql');
  assert.match(mig, /add column if not exists currency text not null default 'IDR'/);
  assert.match(mig, /wallets_currency_immutable/);
  assert.match(mig, /transactions_sync_currency/);
  assert.match(mig, /p_to_nominal numeric default null/);
  assert.match(mig, /Transfer beda mata uang wajib mengisi nominal yang masuk/);
  assert.match(mig, /coalesce\(x\.to_nominal, x\.nominal\)/);
  assert.match(mig, /wallet_totals_by_currency/);
  assert.match(mig, /w\.currency = 'IDR'/);
  assert.match(mig, /revoke all on function public\.transfer_between_wallets\(uuid, uuid, numeric, numeric, date, text, text, numeric\) from public, anon/);
  assert.match(mig, /revoke all on function public\.get_financial_aggregates\(\) from public, anon/);
  assert.match(mig, /currencyRatesManual/);
  // Tidak ada kurs eksternal/API key baru di migrasi.
  assert.doesNotMatch(mig, /http|api[_-]?key/i);
});

test('G5 UI: pemilih mata uang, panel terpisah, kurs manual berlabel, copy ID+EN', () => {
  const wallets = read('web/ui-wallets.js');
  assert.match(wallets, /wl-new-currency/);
  assert.match(wallets, /currencyOptionsHtml\('IDR'\)/);
  assert.match(wallets, /openCurrencyRatesModal/);
  assert.match(wallets, /tf-to-nom/);
  const dash = read('web/ui-dashboard.js');
  assert.match(dash, /renderCurrencyPanel/);
  assert.match(dash, /currency\.panel_note/);
  const i18n = read('src/i18n.html');
  for (const key of ['wallet.currency', 'wallet.currency_locked', 'currency.edit_rates', 'currency.no_rate', 'currency.budget_note']) {
    assert.equal(i18n.split("'" + key + "':").length - 1, 2, key + ' harus ada ID+EN');
  }
  // Widget hanya saldo IDR.
  assert.match(read('web/widget-snapshot.js'), /idrIds/);
  // Ekspor CSV membawa mata uang.
  assert.match(read('web/ui-export.js'), /mata_uang/);
});
