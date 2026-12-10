// Langkah 2 gelombang "Catat Cepat + Dipercaya" (10 Des 2026):
// template transaksi + catat 1-ketuk + duplikat.
// Mengunci: simpan/pin/urut/hapus template, 1-ketuk mencatat +
// Urungkan menghapus, nominal kosong membuka form terisi, saran
// dari pola pengguna sendiri (nominal terakhir), isolasi antar
// pengguna (settings server RLS + demo sesi + migrasi legacy
// tidak bocor), backup/restore template, i18n ID+EN.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const FinancePro = require('../web/finance-pro.js');
const FinanceAnalysis = require('../web/finance-analysis.js');
const quickJs = fs.readFileSync('web/ui-pro-quick.js', 'utf8');
const apiJs = fs.readFileSync('web/supabase-api.js', 'utf8');
const formJs = fs.readFileSync('web/ui-form.js', 'utf8');
const i18nHtml = fs.readFileSync('src/i18n.html', 'utf8');

function fakeEl() {
  return {
    innerHTML: '', value: '', checked: false, open: false, dataset: {},
    options: [], style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {}, addEventListener() {}, removeEventListener() {},
    appendChild() {}, remove() {}, focus() {}, dispatchEvent() { return true; }
  };
}

function loadQuick(overrides = {}) {
  const calls = [];
  const els = { quickTemplateChips: fakeEl() };
  const storage = new Map(Object.entries(overrides.storage || {}));
  const sandbox = {
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    requestAnimationFrame: (cb) => cb(),
    Event: class { constructor(type) { this.type = type; } },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    },
    document: {
      hidden: false,
      body: { appendChild(el) { els.__toast = el; } },
      createElement: () => fakeEl(),
      getElementById: (id) => els[id] || (els[id] = fakeEl()),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {}, removeEventListener() {}
    },
    DB: overrides.DB || {
      transactions: [], wallets: [{ id: 'w1', name: 'BCA' }],
      categories: { pemasukan: ['Gaji'], pengeluaran: ['Makanan', 'Transport', 'Lainnya'] },
      quickTemplates: [], currentPeriod: '2026-12', primaryBankWalletId: 'w1'
    },
    FinancePro,
    Swal: {
      fire: async () => ({ isConfirmed: false }),
      close() {},
      showValidationMessage() {}
    },
    callServer: overrides.callServer || (async (fn, ...args) => {
      calls.push([fn, ...args]);
      if (fn === 'api_addTransaction') return { transaction: { id: 'tx-baru', ...args[0] } };
      if (fn === 'api_saveQuickTemplates') return { quickTemplates: args[0] };
      if (fn === 'api_deleteTransaction') return { deletedTransactionId: args[0] };
      return {};
    }),
    refreshFromServer: async () => {},
    formatRupiah: (n) => 'Rp' + Number(n).toLocaleString('id-ID'),
    formatShortIDR: (n) => String(n),
    escapeHtmlJS: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'),
    renderHtml: (el, html) => { el.innerHTML = html; },
    renderSelectOptions: (el, list, _x, sel) => {
      el.options = list.map((v) => ({ value: v }));
      el.value = sel || list[0] || '';
    },
    walletOptions: () => '',
    formatNominalInputValue: (n) => String(n),
    parseFormattedNominal: (v) => Number(String(v).replace(/\D/g, '')) || 0,
    bindNominalInputs: () => {},
    getSwalClass: () => '',
    showActionError: (e) => { sandbox.__actionError = e; },
    cycleOfDate: () => '2026-12',
    localToday: () => '2026-12-10',
    t: (k) => k,
    mkActionAttrs: (action, args) => `data-action="${action}" data-args='${JSON.stringify(args)}'`,
    isDataReady: true,
    __mkAuthUserId: overrides.uid || 'user-1'
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(quickJs, sandbox);
  return { sandbox, calls, els, storage };
}

const tplKopi = {
  id: 'tpl-kopi', label: 'Kopi pagi', tipe: 'Pengeluaran', kategori: 'Makanan',
  nominal: 25000, keterangan: 'Kopi pagi', walletId: 'w1', pinned: true
};
const tplBensin = {
  id: 'tpl-bensin', label: 'Bensin', tipe: 'Pengeluaran', kategori: 'Transport',
  nominal: null, keterangan: 'Bensin motor', walletId: 'w1', pinned: false
};

test('normalize: nominal kosong = null, entri rusak ditolak strict, batas 24', () => {
  const ok = FinancePro.normalizeQuickTemplates([tplBensin], { strict: true });
  assert.equal(ok.errors.length, 0);
  assert.equal(ok.templates[0].nominal, null);
  const bad = FinancePro.normalizeQuickTemplates([
    { label: '', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 1000 },
    { label: 'X', tipe: 'Lain', kategori: 'Makanan', nominal: 1000 },
    { label: 'Y', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: -5 }
  ], { strict: true });
  assert.equal(bad.templates.length, 0);
  assert.equal(bad.errors.length, 3);
  const many = FinancePro.normalizeQuickTemplates(
    Array.from({ length: 25 }, (_, i) => ({ label: 'T' + i, tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 1000 })),
    { strict: true });
  assert.ok(many.errors.some((e) => e.includes('24')));
  const sorted = FinancePro.sortQuickTemplates([tplBensin, tplKopi]);
  assert.deepEqual(sorted.map((x) => x.id), ['tpl-kopi', 'tpl-bensin'], 'pin di depan');
});

test('saran pola sendiri: grup kategori+keterangan+dompet, nominal terakhir, utang/piutang dikecualikan', () => {
  const txs = [
    { tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 20000, keterangan: 'Kopi', walletId: 'w1', tanggal: '2026-12-01' },
    { tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 25000, keterangan: 'Kopi', walletId: 'w1', tanggal: '2026-12-09' },
    { tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 30000, keterangan: 'Kopi', walletId: 'w2', tanggal: '2026-12-09' },
    { tipe: 'Pengeluaran', kategori: 'Piutang - Budi', nominal: 50000, keterangan: 'Pinjam', walletId: 'w1', tanggal: '2026-12-09' },
    { tipe: 'Pengeluaran', kategori: 'Piutang - Budi', nominal: 50000, keterangan: 'Pinjam', walletId: 'w1', tanggal: '2026-12-10' }
  ];
  const mined = FinancePro.buildFrequentTemplates(txs, 6);
  assert.equal(mined.length, 2);
  assert.equal(mined[0].count, 2);
  assert.equal(mined[0].nominal, 25000, 'nominal terakhir, bukan yang lama/rata-rata');
  assert.equal(mined[0].walletId, 'w1');
});

test('chip: template tersimpan (pin dulu) + saran count>=2 dengan tombol simpan; kosong = teks bantuan', () => {
  const { sandbox, els } = loadQuick({
    DB: {
      transactions: [
        { tipe: 'Pengeluaran', kategori: 'Transport', nominal: 50000, keterangan: 'Parkir', walletId: 'w1', tanggal: '2026-12-08' },
        { tipe: 'Pengeluaran', kategori: 'Transport', nominal: 50000, keterangan: 'Parkir', walletId: 'w1', tanggal: '2026-12-09' },
        { tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 25000, keterangan: 'Kopi pagi', walletId: 'w1', tanggal: '2026-12-09' }
      ],
      wallets: [{ id: 'w1', name: 'BCA' }],
      categories: { pemasukan: [], pengeluaran: ['Makanan', 'Transport'] },
      quickTemplates: [tplBensin, tplKopi], currentPeriod: '2026-12', primaryBankWalletId: 'w1'
    }
  });
  sandbox.renderQuickTemplates();
  const html = els.quickTemplateChips.innerHTML;
  assert.ok(html.indexOf('Kopi pagi') < html.indexOf('Bensin'), 'pin tampil dulu');
  assert.ok(html.includes('Parkir'), 'saran pola sendiri tampil');
  assert.ok(html.includes('saveSuggestionAsTemplate'), 'saran bisa disimpan atas klik');
  assert.ok(html.includes('isi nominal'), 'nominal kosong berlabel jelas');

  const empty = loadQuick();
  empty.sandbox.renderQuickTemplates();
  assert.ok(empty.els.quickTemplateChips.innerHTML.includes('Belum ada template'));
});

test('1-ketuk mencatat hari ini + toast Urungkan menghapus transaksi baru', async () => {
  const { sandbox, calls, els } = loadQuick({
    DB: {
      transactions: [], wallets: [{ id: 'w1', name: 'BCA' }],
      categories: { pemasukan: [], pengeluaran: ['Makanan'] },
      quickTemplates: [tplKopi], currentPeriod: '2026-12', primaryBankWalletId: 'w1'
    }
  });
  sandbox.renderQuickTemplates();
  await sandbox.applyQuickTemplate(0);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), ['api_addTransaction', {
    tanggal: '2026-12-10', tipe: 'Pengeluaran', kategori: 'Makanan',
    nominal: 25000, keterangan: 'Kopi pagi', walletId: 'w1'
  }]);
  assert.ok(els.__toast, 'toast tampil');
  assert.ok(els.__toast.innerHTML.includes('Urungkan'), 'toast berisi tombol Urungkan');
  await els.btnUndoQuickTx.onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1].slice(0, 2))), ['api_deleteTransaction', 'tx-baru'],
    'Urungkan menghapus transaksi yang baru dibuat');
});

test('nominal kosong: ketuk membuka form terisi, tidak mencatat apa pun', async () => {
  const { sandbox, calls, els } = loadQuick({
    DB: {
      transactions: [], wallets: [{ id: 'w1', name: 'BCA' }],
      categories: { pemasukan: [], pengeluaran: ['Transport'] },
      quickTemplates: [tplBensin], currentPeriod: '2026-12', primaryBankWalletId: 'w1'
    }
  });
  let opened = null;
  sandbox.openForm = (tipe) => { opened = tipe; };
  els.tr_kategori = Object.assign(fakeEl(), { options: [{ value: 'Transport' }] });
  els.tr_wallet = fakeEl();
  els.tr_keterangan = fakeEl();
  els.tr_nominal = Object.assign(fakeEl(), { value: '999' });
  sandbox.renderQuickTemplates();
  await sandbox.applyQuickTemplate(0);
  assert.equal(opened, 'Pengeluaran');
  assert.equal(els.tr_kategori.value, 'Transport');
  assert.equal(els.tr_wallet.value, 'w1');
  assert.equal(els.tr_keterangan.value, 'Bensin motor');
  assert.equal(els.tr_nominal.value, '', 'nominal dikosongkan untuk diisi pengguna');
  assert.equal(sandbox.__mkUndoAfterSave, true, 'simpan form ini nanti ber-toast Urungkan');
  assert.equal(calls.length, 0, 'tidak ada pencatatan tanpa Simpan pengguna');
});

test('gagal catat 1-ketuk: pesan jelas, tanpa toast sukses/transaksi setengah', async () => {
  const { sandbox, els } = loadQuick({
    DB: {
      transactions: [], wallets: [{ id: 'w1', name: 'BCA' }],
      categories: { pemasukan: [], pengeluaran: ['Makanan'] },
      quickTemplates: [tplKopi], currentPeriod: '2026-12', primaryBankWalletId: 'w1'
    },
    callServer: async () => { throw new Error('server menolak'); }
  });
  sandbox.renderQuickTemplates();
  await sandbox.applyQuickTemplate(0);
  assert.equal(sandbox.__actionError.message, 'server menolak');
  assert.equal(els.__toast, undefined);
});

test('kelola: pin/urut/hapus + simpan saran semua lewat api_saveQuickTemplates', async () => {
  const db = {
    transactions: [
      { tipe: 'Pengeluaran', kategori: 'Transport', nominal: 50000, keterangan: 'Parkir', walletId: 'w1', tanggal: '2026-12-08' },
      { tipe: 'Pengeluaran', kategori: 'Transport', nominal: 50000, keterangan: 'Parkir', walletId: 'w1', tanggal: '2026-12-09' }
    ],
    wallets: [{ id: 'w1', name: 'BCA' }],
    categories: { pemasukan: [], pengeluaran: ['Makanan', 'Transport'] },
    quickTemplates: [tplKopi, tplBensin], currentPeriod: '2026-12', primaryBankWalletId: 'w1'
  };
  const { sandbox, calls } = loadQuick({ DB: db });
  sandbox.renderQuickTemplates();
  // chip: [kopi(pin), bensin, saran Parkir]
  await sandbox.saveSuggestionAsTemplate(2);
  let savedList = calls.at(-1)[1];
  assert.equal(calls.at(-1)[0], 'api_saveQuickTemplates');
  assert.equal(savedList.length, 3);
  assert.equal(savedList[2].label, 'Parkir');
  db.quickTemplates = savedList;

  await sandbox.tplTogglePin('tpl-bensin');
  savedList = calls.at(-1)[1];
  assert.equal(savedList.find((x) => x.id === 'tpl-bensin').pinned, true);
  db.quickTemplates = savedList;

  await sandbox.tplMove('tpl-bensin', -1);
  savedList = calls.at(-1)[1];
  assert.equal(savedList[0].id, 'tpl-bensin', 'naik urutan tampil');
  db.quickTemplates = savedList;

  await sandbox.tplDelete('tpl-kopi');
  savedList = calls.at(-1)[1];
  assert.ok(!savedList.some((x) => x.id === 'tpl-kopi'), 'terhapus');
});

test('migrasi legacy: akun sama dimigrasi ke settings; akun beda dihapus tanpa bocor', async () => {
  const legacy = JSON.stringify([{ label: 'Kopi lama', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 20000, walletId: 'w1' }]);
  const same = loadQuick({
    uid: 'user-1',
    storage: { mk_quick_templates_v1: legacy, mk_last_user_id: 'user-1' }
  });
  same.sandbox.renderQuickTemplates();
  await new Promise((r) => setImmediate(r));
  assert.equal(same.calls[0][0], 'api_saveQuickTemplates');
  assert.equal(same.calls[0][1][0].label, 'Kopi lama');
  assert.equal(same.storage.has('mk_quick_templates_v1'), false, 'kunci lama dibersihkan');

  const other = loadQuick({
    uid: 'user-2',
    storage: { mk_quick_templates_v1: legacy, mk_last_user_id: 'user-1' }
  });
  other.sandbox.renderQuickTemplates();
  await new Promise((r) => setImmediate(r));
  assert.equal(other.calls.length, 0, 'template akun lain tidak dimigrasi ke akun ini');
  assert.equal(other.storage.has('mk_quick_templates_v1'), false, 'kunci lama dihapus agar tidak bocor');
});

test('demo: template state sesi (seed + simpan + reset), validasi ketat', async () => {
  const sandbox = {
    console, localStorage: { getItem: () => null },
    FinancePro, __mkSb: {}
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(apiJs, sandbox);
  const demo = sandbox.__mkDemo;
  const initial = await demo.handleCall('getInitialData', []);
  assert.equal(initial.quickTemplates.length, 2, 'seed demo: nominal tetap + kosong');
  assert.equal(initial.quickTemplates[1].nominal, null);
  const saved = await demo.handleCall('api_saveQuickTemplates', [[tplKopi]]);
  assert.equal(saved.quickTemplates[0].id, 'tpl-kopi');
  const after = await demo.handleCall('getInitialData', []);
  assert.equal(after.quickTemplates.length, 1);
  await assert.rejects(
    demo.handleCall('api_saveQuickTemplates', [[{ label: '', tipe: 'Pengeluaran' }]]),
    /belum punya nama/);
  demo.resetState();
  const fresh = await demo.handleCall('getInitialData', []);
  assert.equal(fresh.quickTemplates.length, 2, 'reset demo mengembalikan seed, bukan data sesi lalu');
});

test('isolasi server: settings RLS own-rows, tanpa migrasi baru untuk template', () => {
  const schema = fs.readFileSync('db/schema.sql', 'utf8');
  assert.match(schema, /create table if not exists public\.settings/);
  assert.match(schema, /'settings', 'categories'/, 'settings ikut daftar tabel RLS own-rows');
  assert.match(schema, /using \(user_id = auth\.uid\(\)\) with check \(user_id = auth\.uid\(\)\)/);
  const admin = fs.readFileSync('web/supabase-admin.js', 'utf8');
  assert.match(admin, /api_saveQuickTemplates[\s\S]{0,600}setSetting\('quickTemplates'/);
  const core = fs.readFileSync('web/supabase-core.js', 'utf8');
  assert.match(core, /quickTemplates: parseQuickTemplatesSetting\(settings\.quickTemplates\)/);
  const migrations = fs.readdirSync('supabase/migrations');
  for (const f of migrations) {
    assert.ok(!fs.readFileSync('supabase/migrations/' + f, 'utf8').includes('quickTemplates'),
      f + ' tidak menyentuh template (tanpa migrasi)');
  }
});

test('backup/restore: template ikut, dedup per isi, dompet by name, cap 24', () => {
  const backup = {
    schemaVersion: 2, transactions: [], wallets: [{ id: 'old-w', name: 'GoPay' }],
    quickTemplates: [
      { id: 'a', label: 'Kopi', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 25000, keterangan: 'Kopi', walletName: 'GoPay', pinned: true },
      { id: 'b', label: 'Kopi', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 25000, keterangan: 'Kopi', walletName: 'GoPay' },
      { id: 'c', label: 'Bensin', tipe: 'Pengeluaran', kategori: 'Transport', nominal: null, keterangan: '', walletName: '' },
      { id: 'd', label: '', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 1000 }
    ]
  };
  const plan = FinanceAnalysis.prepareBackupRestorePayload(backup, {
    transactions: [], wallets: [{ id: 'w-gopay', name: 'GoPay' }], quickTemplates: []
  });
  assert.equal(plan.valid, true);
  assert.equal(plan.newQuickTemplates.length, 2, 'duplikat + rusak dilewati');
  assert.equal(plan.skippedQuickTemplates, 2);
  assert.equal(plan.newQuickTemplates[0].walletName, 'GoPay');
  assert.equal(plan.newQuickTemplates[1].nominal, null);
  const backupUi = fs.readFileSync('web/ui-feat-backup.js', 'utf8');
  assert.match(backupUi, /quickTemplates: \(DB\.quickTemplates \|\| \[\]\)\.map/);
  assert.match(backupUi, /api_saveQuickTemplates', merged\)/);
});

test('duplikat histori: form terisi hari ini + simpan ber-toast Urungkan', () => {
  const dup = formJs.slice(formJs.indexOf('function duplicateTransaction'));
  assert.match(dup, /openForm\(plan\.tipe\)/);
  assert.match(dup, /__mkUndoAfterSave = true/);
  assert.match(formJs, /undoTxId && typeof root\.showQuickUndoToast === 'function'/);
});

test('i18n ID + EN untuk semua label template', () => {
  for (const key of ['tpl.title', 'tpl.hint', 'tpl.empty_chips', 'tpl.suggestion',
    'tpl.suggestion_chip', 'tpl.suggestion_review',
    'tpl.save_suggestion', 'tpl.saved', 'tpl.recorded', 'tpl.undo', 'tpl.undone',
    'tpl.undo_failed', 'tpl.fill_amount', 'tpl.name', 'tpl.amount', 'tpl.wallet',
    'tpl.note', 'tpl.pin', 'tpl.add', 'tpl.save_changes', 'tpl.edit', 'tpl.delete',
    'tpl.move_up', 'tpl.move_down', 'tpl.none_saved', 'tpl.need_name',
    'tpl.amount_invalid', 'tpl.no_wallet', 'tpl.wallet_gone']) {
    assert.equal(i18nHtml.split(`'${key}':`).length - 1, 2, key + ' ada di ID dan EN');
  }
});
