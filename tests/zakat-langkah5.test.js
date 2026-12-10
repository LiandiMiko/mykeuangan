// Langkah 5 gelombang "Catat Cepat + Dipercaya" (10 Des 2026):
// zakat penghasilan + maal (F4). Mengunci: rumus terbuka eksak
// (nisab 85 gram emas, kadar 2,5%, bruto/neto, maal dengan
// utang, di bawah/tepat/di atas nisab), harga emas SELALU input
// manual (kosong/0 = minta isi, tidak dikarang), basis dari
// data siklus + harta yang benar-benar ada, catat hanya atas
// klik + Simpan form + toast Urungkan, pengaturan per akun
// tanpa migrasi, demo, backup/restore, disclaimer bukan fatwa
// ID+EN, panel di Budgeting sesudah Target tanpa tab baru.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const FinancePro = require('../web/finance-pro.js');
const FinanceAnalysis = require('../web/finance-analysis.js');
const i18nHtml = fs.readFileSync('src/i18n.html', 'utf8');

test('zakat penghasilan bruto: di bawah, tepat, dan di atas nisab eksak', () => {
  // Harga emas Rp1.200.000/gram -> nisab tahunan 85 x 1,2 jt =
  // Rp102 jt, nisab bulanan tepat Rp8,5 jt.
  const below = FinancePro.computeZakatIncome({ income: 8000000, goldPricePerGram: 1200000 });
  assert.equal(below.ok, true);
  assert.equal(below.nisabAnnual, 102000000);
  assert.equal(below.nisabMonthly, 8500000);
  assert.equal(below.reachesNisab, false);
  assert.equal(below.zakat, 0, 'di bawah nisab zakatnya 0');
  assert.equal(below.shortfall, 500000, 'selisih ke nisab ditampilkan');

  const exact = FinancePro.computeZakatIncome({ income: 8500000, goldPricePerGram: 1200000 });
  assert.equal(exact.reachesNisab, true, 'tepat nisab = mencapai nisab');
  assert.equal(exact.zakat, 212500, '2,5% x 8,5 jt');
  assert.equal(exact.shortfall, 0);

  const above = FinancePro.computeZakatIncome({ income: 10500000, goldPricePerGram: 1400000 });
  assert.equal(above.nisabAnnual, 119000000);
  assert.equal(above.nisabMonthly, 9916667, '119 jt / 12 dibulatkan rupiah terdekat');
  assert.equal(above.zakat, 262500, '2,5% x 10,5 jt');
});

test('zakat penghasilan neto: kebutuhan pokok mengurangi basis, tidak di bawah 0', () => {
  const net = FinancePro.computeZakatIncome({
    income: 12000000, mode: 'net', basicNeeds: 3000000, goldPricePerGram: 1200000
  });
  assert.equal(net.base, 9000000);
  assert.equal(net.reachesNisab, true);
  assert.equal(net.zakat, 225000, '2,5% x basis neto 9 jt');

  const netBelow = FinancePro.computeZakatIncome({
    income: 12000000, mode: 'net', basicNeeds: 4000000, goldPricePerGram: 1200000
  });
  assert.equal(netBelow.base, 8000000);
  assert.equal(netBelow.zakat, 0);
  assert.equal(netBelow.shortfall, 500000);

  const needsOverIncome = FinancePro.computeZakatIncome({
    income: 3000000, mode: 'net', basicNeeds: 5000000, goldPricePerGram: 1200000
  });
  assert.equal(needsOverIncome.base, 0, 'basis tidak negatif');
  assert.equal(needsOverIncome.zakat, 0);

  // Bruto mengabaikan kebutuhan pokok sepenuhnya.
  const gross = FinancePro.computeZakatIncome({
    income: 12000000, mode: 'gross', basicNeeds: 4000000, goldPricePerGram: 1200000
  });
  assert.equal(gross.base, 12000000);
  assert.equal(gross.basicNeeds, 0);
});

test('harga emas kosong/0/rusak: tidak dihitung, minta isi (tidak dikarang)', () => {
  for (const goldPricePerGram of [null, undefined, 0, -1000, 'abc', NaN]) {
    const res = FinancePro.computeZakatIncome({ income: 20000000, goldPricePerGram });
    assert.equal(res.ok, false, String(goldPricePerGram));
    assert.equal(res.reason, 'gold_price_missing');
    assert.equal(res.zakat, null, 'hasil tidak dikarang');
    assert.equal(res.nisabMonthly, null);
  }
  const maal = FinancePro.computeZakatMaal({ walletBalance: 500000000, goldPricePerGram: 0 });
  assert.equal(maal.ok, false);
  assert.equal(maal.reason, 'gold_price_missing');
  assert.equal(maal.zakat, null);
});

test('zakat maal: komponen, utang mengurangi, tepat/di bawah nisab eksak', () => {
  // Nisab = 85 x Rp1,4 jt = Rp119 jt.
  const below = FinancePro.computeZakatMaal({
    walletBalance: 100000000, assetsValue: 0, goldGrams: 10,
    goldPricePerGram: 1400000, receivables: 2000000, dueDebts: 1000000
  });
  assert.equal(below.goldValue, 14000000, '10 gram x harga manual');
  assert.equal(below.grossWealth, 116000000);
  assert.equal(below.netWealth, 115000000, 'utang jatuh tempo dikurangkan');
  assert.equal(below.nisab, 119000000);
  assert.equal(below.reachesNisab, false);
  assert.equal(below.zakat, 0);
  assert.equal(below.shortfall, 4000000);

  const exact = FinancePro.computeZakatMaal({
    walletBalance: 119000000, goldPricePerGram: 1400000
  });
  assert.equal(exact.reachesNisab, true, 'tepat nisab maal = mencapai');
  assert.equal(exact.zakat, 2975000, '2,5% x 119 jt');

  const debtsOver = FinancePro.computeZakatMaal({
    walletBalance: 10000000, dueDebts: 30000000, goldPricePerGram: 1400000
  });
  assert.equal(debtsOver.netWealth, -20000000, 'harta bersih negatif ditampilkan apa adanya');
  assert.equal(debtsOver.zakat, 0);
  assert.equal(debtsOver.shortfall, 139000000);
});

test('zakat maal perak: gram x harga manual; tanpa harga perak minta isi', () => {
  const withSilver = FinancePro.computeZakatMaal({
    walletBalance: 100000000, silverGrams: 1000, silverPricePerGram: 15000,
    goldPricePerGram: 1400000
  });
  assert.equal(withSilver.silverValue, 15000000);
  assert.equal(withSilver.netWealth, 115000000);

  const noPrice = FinancePro.computeZakatMaal({
    walletBalance: 100000000, silverGrams: 100, goldPricePerGram: 1400000
  });
  assert.equal(noPrice.ok, false);
  assert.equal(noPrice.reason, 'silver_price_missing');
  assert.equal(noPrice.zakat, null, 'nilai perak tidak ditebak');
});

test('pembulatan rupiah jelas: nisab dan zakat ke rupiah terdekat', () => {
  const res = FinancePro.computeZakatIncome({ income: 10000001, goldPricePerGram: 1234567 });
  assert.equal(res.nisabAnnual, Math.round(85 * 1234567));
  assert.equal(res.nisabMonthly, Math.round(Math.round(85 * 1234567) / 12));
  assert.equal(res.zakat, Math.round(10000001 * 0.025));
  assert.ok(Number.isInteger(res.zakat) && Number.isInteger(res.nisabMonthly));
});

test('basis penghasilan dari data: siklus, IDR saja, tanpa utang/piutang/penyesuaian', () => {
  const wallets = [
    { id: 'w-bca', currency: 'IDR' }, { id: 'w-wise', currency: 'USD' }
  ];
  const txs = [
    { tanggal: '2026-12-01', tipe: 'Pemasukan', kategori: 'Gaji', nominal: 10500000, walletId: 'w-bca' },
    { tanggal: '2026-12-05', tipe: 'Pemasukan', kategori: 'Bonus', nominal: 1000000, walletId: 'w-bca' },
    { tanggal: '2026-11-30', tipe: 'Pemasukan', kategori: 'Gaji', nominal: 9000000, walletId: 'w-bca' },
    { tanggal: '2026-12-06', tipe: 'Pemasukan', kategori: 'Utang - Bank', nominal: 5000000, walletId: 'w-bca' },
    { tanggal: '2026-12-07', tipe: 'Pemasukan', kategori: 'Piutang - Budi', nominal: 2000000, walletId: 'w-bca' },
    { tanggal: '2026-12-08', tipe: 'Pemasukan', kategori: 'Penyesuaian Saldo', nominal: 700000, walletId: 'w-bca' },
    { tanggal: '2026-12-09', tipe: 'Pemasukan', kategori: 'Usaha', nominal: 500, walletId: 'w-wise' },
    { tanggal: '2026-12-10', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 100000, walletId: 'w-bca' }
  ];
  const res = FinancePro.zakatIncomeFromTransactions(txs, wallets,
    { start: '2026-12-01', end: '2026-12-31' });
  assert.equal(res.total, 11500000, 'hanya gaji + bonus Rupiah dalam siklus');
  assert.equal(res.count, 2);
});

test('maal dari data sejujurnya: dompet IDR bersih, kartu kredit/valas tidak ikut, emas gram x harga manual', () => {
  const wallets = [
    { id: 'w-bca', kind: 'bank', currency: 'IDR' },
    { id: 'w-gopay', kind: 'ewallet', currency: 'IDR' },
    { id: 'w-cc', kind: 'credit_card', currency: 'IDR' },
    { id: 'w-wise', kind: 'bank', currency: 'USD' }
  ];
  const balances = { 'w-bca': 100000000, 'w-gopay': -5000000, 'w-cc': -3000000, 'w-wise': 10000 };
  const assets = [
    { type: 'emas', quantity: 10, value: 999999999 },
    { type: 'saham', quantity: 100, value: 20000000 },
    { type: 'crypto', quantity: 1, value: 5000000 }
  ];
  const settings = {
    goldPricePerGram: 1400000, incomeMode: 'gross', basicNeeds: 0,
    haulDate: '', haulReminder: false,
    maal: { includeWallets: true, includeAssets: true, extraGoldGrams: 5, silverGrams: 0, receivables: 2000000, dueDebts: 1000000 }
  };
  const res = FinancePro.zakatMaalFromData({ wallets, walletBalances: balances, assets, settings });
  assert.equal(res.walletBalanceAll, 95000000, 'saldo IDR bersih termasuk dompet negatif');
  assert.equal(res.foreignWalletCount, 1);
  assert.equal(res.creditWalletCount, 1);
  assert.equal(res.assetsValueAll, 25000000, 'aset selain emas pada nilai tercatat');
  assert.equal(res.assetGoldGrams, 10);
  assert.equal(res.goldGrams, 15, 'emas aset + emas manual');
  assert.equal(res.goldValue, 21000000, 'gram x harga manual, BUKAN nilai pasar aset');
  assert.equal(res.netWealth, 95000000 + 25000000 + 21000000 + 2000000 - 1000000);

  const excluded = FinancePro.zakatMaalFromData({
    wallets, walletBalances: balances, assets,
    settings: Object.assign({}, settings, {
      maal: Object.assign({}, settings.maal, { includeWallets: false, includeAssets: false })
    })
  });
  assert.equal(excluded.walletBalance, 0, 'pengguna bisa tidak mengikutkan dompet');
  assert.equal(excluded.assetsValue, 0, 'pengguna bisa tidak mengikutkan aset');
  assert.equal(excluded.walletBalanceAll, 95000000, 'angka data tetap ditampilkan jujur');
});

test('riwayat zakat tahun berjalan dari kategori zakat, IDR saja', () => {
  const wallets = [{ id: 'w-bca', currency: 'IDR' }, { id: 'w-wise', currency: 'USD' }];
  const txs = [
    { id: '1', tanggal: '2026-01-15', tipe: 'Pengeluaran', kategori: 'Zakat/Sedekah', nominal: 250000, keterangan: 'Zakat penghasilan', walletId: 'w-bca' },
    { id: '2', tanggal: '2026-06-15', tipe: 'Pengeluaran', kategori: 'Zakat Maal', nominal: 3000000, keterangan: '', walletId: 'w-bca' },
    { id: '3', tanggal: '2025-12-15', tipe: 'Pengeluaran', kategori: 'Zakat/Sedekah', nominal: 999000, walletId: 'w-bca' },
    { id: '4', tanggal: '2026-07-01', tipe: 'Pengeluaran', kategori: 'Sedekah', nominal: 100000, walletId: 'w-bca' },
    { id: '5', tanggal: '2026-07-02', tipe: 'Pengeluaran', kategori: 'Zakat/Sedekah', nominal: 50, walletId: 'w-wise' },
    { id: '6', tanggal: '2026-07-03', tipe: 'Pemasukan', kategori: 'Zakat/Sedekah', nominal: 100000, walletId: 'w-bca' }
  ];
  const res = FinancePro.zakatHistorySummary(txs, wallets, 2026);
  assert.equal(res.count, 2);
  assert.equal(res.total, 3250000);
  assert.equal(res.items[0].id, '2', 'terbaru dulu');
  assert.equal(FinancePro.resolveZakatCategory(['Makanan', 'Zakat Maal']), 'Zakat Maal',
    'kategori zakat existing dipakai');
  assert.equal(FinancePro.resolveZakatCategory(['Makanan']), 'Zakat/Sedekah');
});

test('haul: pengingat hanya opt-in dan dalam 30 hari / sudah lewat', () => {
  assert.deepEqual(FinancePro.zakatHaulStatus('2027-01-09', '2026-12-10', true),
    { haulDate: '2027-01-09', daysLeft: 30, due: false, showReminder: true });
  assert.equal(FinancePro.zakatHaulStatus('2027-01-10', '2026-12-10', true).showReminder, false,
    '31 hari lagi belum diingatkan');
  assert.equal(FinancePro.zakatHaulStatus('2026-12-01', '2026-12-10', true).due, true);
  assert.equal(FinancePro.zakatHaulStatus('2026-12-01', '2026-12-10', true).showReminder, true);
  assert.equal(FinancePro.zakatHaulStatus('2026-12-01', '2026-12-10', false).showReminder, false,
    'tanpa opt-in tidak ada pengingat');
  assert.equal(FinancePro.zakatHaulStatus('', '2026-12-10', true).showReminder, false);
  assert.equal(FinancePro.zakatHaulStatus('2026-02-30', '2026-12-10', true).showReminder, false);
});

test('normalisasi pengaturan: ketat menolak rusak, longgar ke bawaan aman', () => {
  const bad = FinancePro.normalizeZakatSettings({
    goldPricePerGram: -5, silverPricePerGram: 'abc', incomeMode: 'campuran',
    basicNeeds: -1, haulDate: '2026-02-30',
    maal: { extraGoldGrams: -1, receivables: -100 }
  }, { strict: true });
  assert.ok(bad.errors.length >= 6, bad.errors.join(' | '));
  assert.equal(bad.settings.goldPricePerGram, null);
  assert.equal(bad.settings.incomeMode, 'gross');

  const loose = FinancePro.normalizeZakatSettings('rusak');
  assert.deepEqual(loose.settings, FinancePro.zakatDefaultSettings());
  assert.deepEqual(loose.errors, []);

  const good = FinancePro.normalizeZakatSettings({
    goldPricePerGram: 1400000.6, incomeMode: 'net', basicNeeds: 4000000,
    haulDate: '2027-03-01', haulReminder: true,
    maal: { extraGoldGrams: 2.5, silverGrams: 100, receivables: 1000000, dueDebts: 500000 }
  }, { strict: true });
  assert.deepEqual(good.errors, []);
  assert.equal(good.settings.goldPricePerGram, 1400001, 'harga dibulatkan rupiah');
  assert.equal(good.settings.maal.extraGoldGrams, 2.5);
});

test('demo: seed zakat masuk akal, simpan persisten di sesi, reset bersih', async () => {
  const apiJs = fs.readFileSync('web/supabase-api.js', 'utf8');
  const sandbox = { console, localStorage: { getItem: () => null }, FinancePro, __mkSb: {} };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(apiJs, sandbox);
  const demo = sandbox.__mkDemo;
  const initial = await demo.handleCall('getInitialData', []);
  assert.equal(initial.zakatSettings.goldPricePerGram, null, 'demo tanpa harga manual: otomatis CoinGecko yang mengisi');
  assert.equal(initial.zakatSettings.haulReminder, true);
  assert.ok(initial.categories.pengeluaran.includes('Zakat/Sedekah'));
  assert.ok(initial.assets.some((a) => a.type === 'emas' && a.quantity === 10),
    'emas tercatat demo untuk komponen maal');
  const history = FinancePro.zakatHistorySummary(initial.transactions, initial.wallets,
    Number(new Date().getFullYear()));
  assert.ok(history.count >= 1 && history.total >= 250000, 'riwayat zakat demo terisi');
  const haul = FinancePro.zakatHaulStatus(initial.zakatSettings.haulDate,
    new Date().toISOString().slice(0, 10), true);
  assert.equal(haul.showReminder, true, 'haul demo dalam jendela pengingat');

  const changed = Object.assign({}, initial.zakatSettings, { goldPricePerGram: 1500000, incomeMode: 'net' });
  const saved = await demo.handleCall('api_saveZakatSettings', [changed]);
  assert.equal(saved.zakatSettings.goldPricePerGram, 1500000);
  const after = await demo.handleCall('getInitialData', []);
  assert.equal(after.zakatSettings.incomeMode, 'net', 'pengaturan persisten di sesi demo');
  await assert.rejects(
    demo.handleCall('api_saveZakatSettings', [{ goldPricePerGram: -1 }]),
    /Harga emas per gram/);
  demo.resetState();
  const fresh = await demo.handleCall('getInitialData', []);
  assert.equal(fresh.zakatSettings.goldPricePerGram, null, 'reset demo kembali ke seed tanpa harga manual');
});

test('isolasi server: settings RLS own-rows, tanpa migrasi, offline+cache ikut', () => {
  const admin = fs.readFileSync('web/supabase-admin.js', 'utf8');
  assert.match(admin, /api_saveZakatSettings[\s\S]{0,600}setSetting\('zakatSettings'/);
  const core = fs.readFileSync('web/supabase-core.js', 'utf8');
  assert.match(core, /zakatSettings: parseZakatSettingsSetting\(settings\.zakatSettings\)/);
  for (const f of fs.readdirSync('supabase/migrations')) {
    assert.ok(!fs.readFileSync('supabase/migrations/' + f, 'utf8').includes('zakatSettings'),
      f + ' tidak menyentuh pengaturan zakat (tanpa migrasi)');
  }
  const offline = fs.readFileSync('web/ui-feat-offline.js', 'utf8');
  assert.match(offline, /'api_saveZakatSettings',/, 'simpan zakat masuk antrean offline');
  assert.match(offline, /api_saveZakatSettings'\) return 'zakatSettings'/);
  assert.match(offline, /'api_saveSubscriptionTracker', 'api_saveZakatSettings'/,
    'penanda langganan langkah 4 juga benar-benar mengantre offline');
  const cache = fs.readFileSync('web/ui-feat-cache.js', 'utf8');
  assert.match(cache, /'zakatSettings'/);
  const state = fs.readFileSync('web/ui-state.js', 'utf8');
  assert.match(state, /has\('zakatSettings'\)/);
  const build = fs.readFileSync('build.mjs', 'utf8');
  assert.match(build, /'ui-zakat\.js'/, 'modul panel ikut bundle');
});

test('backup/restore: pengaturan zakat ikut, tidak menimpa yang sudah ada', () => {
  const backupSettings = {
    goldPricePerGram: 1400000, silverPricePerGram: null, incomeMode: 'net',
    basicNeeds: 4000000, haulDate: '2027-03-01', haulReminder: true,
    maal: { includeWallets: true, includeAssets: false, extraGoldGrams: 2.5, silverGrams: 0, receivables: 1000000, dueDebts: 0 }
  };
  const plan = FinanceAnalysis.prepareBackupRestorePayload(
    { schemaVersion: 2, transactions: [], zakatSettings: backupSettings },
    { transactions: [], zakatSettings: null });
  assert.equal(plan.valid, true);
  assert.deepEqual(plan.newZakatSettings, backupSettings);

  const keepMine = FinanceAnalysis.prepareBackupRestorePayload(
    { schemaVersion: 2, transactions: [], zakatSettings: backupSettings },
    { transactions: [], zakatSettings: { goldPricePerGram: 1500000 } });
  assert.equal(keepMine.newZakatSettings, null, 'pengaturan pengguna saat ini tidak ditimpa');
  assert.equal(keepMine.skippedZakatSettings, 1);

  const broken = FinanceAnalysis.prepareBackupRestorePayload(
    { schemaVersion: 2, transactions: [], zakatSettings: { goldPricePerGram: -5, haulDate: '2027-01-01' } },
    { transactions: [], zakatSettings: null });
  assert.equal(broken.newZakatSettings, null, 'nilai rusak dilewati');
  assert.equal(broken.skippedZakatSettings, 1);

  const backupUi = fs.readFileSync('web/ui-feat-backup.js', 'utf8');
  assert.match(backupUi, /zakatSettings: DB\.zakatSettings/);
  assert.match(backupUi, /api_saveZakatSettings', plan\.newZakatSettings\)/);
  assert.match(backupUi, /pengaturan zakat gagal disimpan/, 'gagal restore dilaporkan jujur');
});

test('panel UI: sesudah Target, rumus+disclaimer terlihat, catat lewat form + Urungkan', () => {
  const budgeting = fs.readFileSync('src/budgeting.html', 'utf8');
  assert.match(budgeting, /id="zakatSection"/);
  assert.match(budgeting, /id="zakatPanel"/);
  assert.ok(budgeting.indexOf('zakatSection') > budgeting.indexOf('financialGoals'),
    'panel sesudah Target Keuangan');
  assert.ok(budgeting.indexOf('zakatSection') < budgeting.indexOf('recurringSection'),
    'panel sebelum Tagihan & Transaksi Rutin');
  const dashboard = fs.readFileSync('src/dashboard.html', 'utf8');
  assert.match(dashboard, /id="zakatHaulBanner"/, 'banner haul opt-in di dashboard');

  const ui = fs.readFileSync('web/ui-zakat.js', 'utf8');
  assert.match(ui, /function renderZakatPanel/);
  assert.match(ui, /zakat\.how_body/, 'cara pakai terlihat sejak awal');
  assert.match(ui, /zakat\.disclaimer/, 'disclaimer bukan fatwa tampil di panel');
  assert.match(ui, /zakat\.step_nisab_monthly/, 'langkah nisab bulanan ditampilkan');
  assert.match(ui, /zakat\.step_nisab_maal/, 'langkah nisab maal ditampilkan');
  assert.match(ui, /zakat\.below_nisab/, 'keadaan belum mencapai nisab ditampilkan');
  assert.match(ui, /resolveZakatCategory/, 'kategori zakat existing dipakai bila ada');
  assert.match(ui, /api_addCategory', 'pengeluaran', category/,
    'kategori Zakat/Sedekah dibuat atas klik Catat bila belum ada');
  assert.match(ui, /root\.openForm\('Pengeluaran'\)/, 'catat membuka form existing');
  assert.match(ui, /root\.__mkUndoAfterSave = true/, 'sesudah Simpan toast Urungkan pola langkah 2');
  assert.ok(!/api_addTransaction/.test(ui),
    'panel tidak mencatat transaksi sendiri (hanya form + Simpan pengguna)');
  assert.match(ui, /min-h-11/, 'target sentuh 44px');
  assert.ok(!/fetch\(|XMLHttpRequest|https?:\/\//.test(ui),
    'panel tidak fetch sendiri: lewat jalur CoinGecko existing supabase-portfolio');
  assert.match(ui, /fetchCoinGeckoIdrPrices/,
    'harga emas otomatis dari CoinGecko PAXG existing');
  assert.match(ui, /zakat\.gold_auto_source/, 'label sumber CoinGecko + waktu ambil');
  assert.match(ui, /zakat\.disclaimer/, 'disclaimer bukan fatwa tetap tampil');
  const shell = fs.readFileSync('web/ui-shell.js', 'utf8');
  assert.ok(!/data-view="zakat"|view-zakat/.test(shell + budgeting),
    'tidak ada view/tab zakat baru (sidebar mobile tidak diduplikasi)');
});

test('i18n ID + EN untuk semua label zakat, disclaimer bukan fatwa dua bahasa', () => {
  const keys = [...i18nHtml.matchAll(/'(zakat\.[a-z_]+)':/g)].map((m) => m[1]);
  const unique = [...new Set(keys)];
  assert.ok(unique.length >= 55, 'kamus zakat lengkap: ' + unique.length + ' kunci');
  for (const key of unique) {
    assert.equal(i18nHtml.split(`'${key}':`).length - 1, 2, key + ' ada di ID dan EN');
  }
  assert.match(i18nHtml, /bukan fatwa — sesuaikan dengan keyakinan\/lembaga zakatmu/);
  assert.match(i18nHtml, /not a fatwa — adjust it to your own conviction or zakat institution/);
  assert.match(i18nHtml, /Otomatis dari CoinGecko \(PAX Gold\)/);
  assert.match(i18nHtml, /Automatic from CoinGecko \(PAX Gold\)/);
});
