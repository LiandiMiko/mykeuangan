const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Fitur Reimburse (v3.20.57) — pengeluaran yang ditagihkan ke
// orang/kantor otomatis masuk Piutang orang tersebut, mencerminkan
// pola Split Bill. Contoh Liandi: kopi Rp97.300 ke Mas Hezron,
// bensin Rp50.000 / GoCar Rp17.000 ke kantor.

const formHtml = fs.readFileSync('src/form.html', 'utf8');
const i18nHtml = fs.readFileSync('src/i18n.html', 'utf8');
const hooksJs = fs.readFileSync('web/ui-feat-hooks.js', 'utf8');
const analyticsJs = fs.readFileSync('web/ui-feat-analytics.js', 'utf8');
const formJs = fs.readFileSync('web/ui-form.js', 'utf8');

function makeElement() {
  return {
    value: '',
    checked: false,
    disabled: false,
    dataset: {},
    childNodes: [],
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      toggle(c, force) {
        if (force === undefined) { this._set.has(c) ? this._set.delete(c) : this._set.add(c); }
        else if (force) this._set.add(c); else this._set.delete(c);
      },
      contains(c) { return this._set.has(c); }
    },
    setAttribute() {},
    removeAttribute() {},
    replaceChildren() {},
    addEventListener() {},
    focus() {}
  };
}

function loadHooks({ entities = ['Kantor'], elements = {} } = {}) {
  const calls = [];
  const sandbox = {
    console,
    navigator: { userAgent: '' },
    DB: { entities: { Piutang: [...entities] }, currentPeriod: '2026-12' },
    document: {
      getElementById: (id) => elements[id] || null,
      addEventListener: () => {},
      querySelectorAll: () => []
    },
    addEventListener: () => {},
    callServer: async (action, ...args) => {
      calls.push([action, ...args]);
      if (action === 'api_addEntity') {
        return { entities: { Piutang: [...entities, args[1]] } };
      }
      if (action === 'api_addTransaction') {
        return { transaction: { id: 'tx-' + calls.length, ...args[0] } };
      }
      return {};
    },
    refreshFromServer: async () => {},
    cycleOfDate: (d) => String(d).slice(0, 7),
    switchView: () => {},
    checkAndRenderDueRecurringBanner: () => {},
    filterHistoriView: () => {},
    renderFinancialRatios: () => {},
    renderAssetAllocation: () => {},
    renderNetWorthChart: () => {},
    refreshNotificationBell: () => {},
    renderBudgetCharts: () => {},
    renderBudgetAnomalyBanner: () => {},
    Swal: { fire: () => {}, isVisible: () => false },
    formatRupiah: (n) => 'Rp ' + Number(n || 0).toLocaleString('id-ID'),
    formatNominalInputValue: (n) => Number(n).toLocaleString('id-ID'),
    parseFormattedNominal: (v) => Number(String(v || '').replace(/\./g, '').replace(',', '.')) || 0,
    escapeHtmlJS: (s) => String(s),
    renderHtml: () => {},
    renderSelectOptions: () => {},
    getSwalClass: () => '',
    showActionError: (e) => { throw e; }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(hooksJs, sandbox);
  return { sandbox, calls };
}

const KOPI = {
  tanggal: '2026-12-07', totalNominal: 97300, person: 'Mas Hezron',
  amount: 97300, amountManual: true, kategori: 'Kopi',
  note: 'Kopi reimburse ke mas hezron', walletId: 'gopay'
};

test('Reimburse penuh (kopi 97.300 ke Mas Hezron): satu transaksi Piutang, dompet berkurang sekali', () => {
  const { sandbox } = loadHooks();
  const txs = sandbox.buildReimburseTransactions(KOPI);
  assert.equal(txs.length, 1);
  assert.deepEqual({ ...txs[0] }, {
    tanggal: '2026-12-07', tipe: 'Pengeluaran', kategori: 'Piutang - Mas Hezron',
    nominal: 97300, keterangan: 'Reimburse Kopi: Kopi reimburse ke mas hezron', walletId: 'gopay'
  });
});

test('Reimburse penuh tanpa catatan (GoCar 17.000 ke Kantor): keterangan Reimburse <Kategori>', () => {
  const { sandbox } = loadHooks();
  const txs = sandbox.buildReimburseTransactions({
    tanggal: '2026-12-07', totalNominal: 17000, person: 'Kantor',
    amount: 17000, amountManual: true, kategori: 'Transportation', note: '', walletId: 'gopay'
  });
  assert.equal(txs.length, 1);
  assert.equal(txs[0].kategori, 'Piutang - Kantor');
  assert.equal(txs[0].keterangan, 'Reimburse Transportation');
  assert.equal(txs[0].nominal, 17000);
});

test('Jumlah default (belum diedit manual) = nominal penuh', () => {
  const { sandbox } = loadHooks();
  const f = { ...KOPI, amount: 0, amountManual: false };
  assert.equal(sandbox.effectiveReimburseAmount(f), 97300);
  assert.equal(sandbox.buildReimburseTransactions(f).length, 1);
  assert.equal(sandbox.validateReimburseForm(f), null);
});

test('Reimburse sebagian (bensin 50.000, ditagih 30.000): dua transaksi, total = nominal', () => {
  const { sandbox } = loadHooks();
  const txs = sandbox.buildReimburseTransactions({
    tanggal: '2026-12-07', totalNominal: 50000, person: 'Kantor',
    amount: 30000, amountManual: true, kategori: 'Transportation',
    note: 'Bensin', walletId: 'tunai'
  });
  assert.equal(txs.length, 2);
  assert.equal(txs[0].kategori, 'Transportation');
  assert.equal(txs[0].nominal, 20000);
  assert.match(txs[0].keterangan, /\[Reimburse ke Kantor\]/);
  assert.equal(txs[1].kategori, 'Piutang - Kantor');
  assert.equal(txs[1].nominal, 30000);
  assert.equal(txs[1].keterangan, 'Reimburse Transportation: Bensin');
  assert.equal(txs[0].nominal + txs[1].nominal, 50000);
});

test('Validasi: nama kosong dan jumlah > total / nol ditolak', () => {
  const { sandbox } = loadHooks();
  const noName = sandbox.validateReimburseForm({ ...KOPI, person: '  ' });
  assert.equal(noName.inputId, 'tr_reimburse_person');
  assert.equal(noName.errorId, 'tr_reimburse_error');

  const tooBig = sandbox.validateReimburseForm({ ...KOPI, amount: 100000 });
  assert.equal(tooBig.inputId, 'tr_reimburse_amount');

  const zero = sandbox.validateReimburseForm({ ...KOPI, amount: 0 });
  assert.equal(zero.inputId, 'tr_reimburse_amount');

  assert.equal(sandbox.validateReimburseForm(KOPI), null);
});

test('Nama penagih dinormalkan ke ejaan entity yang sudah ada (kantor -> Kantor)', () => {
  const { sandbox } = loadHooks();
  assert.equal(sandbox.resolveReimbursePayerName('kantor', ['Kantor']), 'Kantor');
  assert.equal(sandbox.resolveReimbursePayerName(' Mas Hezron ', ['Kantor']), 'Mas Hezron');
  assert.equal(sandbox.resolveReimbursePayerName('', ['Kantor']), '');
});

test('Entity Piutang baru di-auto-add sebelum transaksi disimpan', async () => {
  const elements = { btnSubmitTrans: makeElement() };
  const { sandbox, calls } = loadHooks({ entities: ['Kantor'], elements });
  await sandbox.executeReimburseSubmit(KOPI);
  assert.deepEqual(calls[0], ['api_addEntity', 'Piutang', 'Mas Hezron']);
  const txCalls = calls.filter((c) => c[0] === 'api_addTransaction');
  assert.equal(txCalls.length, 1);
  assert.equal(txCalls[0][1].kategori, 'Piutang - Mas Hezron');
  assert.equal(txCalls[0][1].nominal, 97300);
});

test('Entity yang sudah ada tidak di-auto-add lagi', async () => {
  const elements = { btnSubmitTrans: makeElement() };
  const { sandbox, calls } = loadHooks({ entities: ['Kantor'], elements });
  await sandbox.executeReimburseSubmit({
    tanggal: '2026-12-07', totalNominal: 17000, person: 'Kantor',
    amount: 17000, amountManual: true, kategori: 'Transportation', note: '', walletId: 'gopay'
  });
  assert.equal(calls.filter((c) => c[0] === 'api_addEntity').length, 0);
  assert.equal(calls.filter((c) => c[0] === 'api_addTransaction').length, 1);
});

test('UI: box Reimburse di Lanjutan, chip Kantor, i18n id/en, mutual-exclusion', () => {
  assert.match(formHtml, /id="reimburseBox"/);
  assert.match(formHtml, /id="tr_reimburse_enable" data-action="toggleReimburseFields" data-action-on="change"/);
  assert.match(formHtml, /data-i18n="form\.reimburse"/);
  assert.match(formHtml, /id="tr_reimburse_person" list="tr_reimburse_person_list"/);
  assert.match(formHtml, /data-action="pickReimbursePayer" data-args='\["Kantor"\]'/);
  assert.match(formHtml, /id="tr_reimburse_amount"/);
  assert.match(formHtml, /id="tr_reimburse_error" role="alert"/);

  assert.match(i18nHtml, /'form\.reimburse': 'Reimburse \(ditagihkan ke orang\/kantor, otomatis ke Piutang\)'/);
  assert.match(i18nHtml, /'form\.reimburse': 'Reimburse \(billed to a person\/office, automatically a receivable\)'/);

  // Mencentang satu mematikan yang lain (kedua arah) + Split Category.
  assert.match(hooksJs, /function toggleReimburseFields\(\)/);
  assert.match(hooksJs, /tr_split_cat_enable/);
  assert.match(analyticsJs, /tr_reimburse_enable/);

  // Nominal reimburse ikut formatter + pembersihan error form.
  assert.match(formJs, /'tr_reimburse_amount'/);
  assert.match(formJs, /tr_reimburse_error/);

  // Submit hanya untuk transaksi baru Pengeluaran; box disembunyikan
  // saat edit (pola splitBillBox).
  assert.match(hooksJs, /!rowId && tipe === 'Pengeluaran' && reimburseChk && reimburseChk\.checked/);
  assert.match(hooksJs, /getElementById\('reimburseBox'\)\?\.classList\.add\('hide'\)/);
});
