// Tambal lemot v3.22.1 langkah 4 — cache deteksi pola langganan
// per versi data. Mengunci: panggilan kedua tanpa perubahan tidak
// menjalankan deteksi/ringkasan/rekomendasi lagi, perubahan
// transaksi (termasuk edit di tempat), tracker, recurring, dompet,
// hari, dan ganti akun semuanya menginvalidasi, hasil cache sama
// dengan hitung segar.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const FinanceProReal = require('../web/finance-pro.js');

function loadRecurring() {
  const counts = { detect: 0, summary: 0, reco: 0 };
  const els = {};
  const mkEl = () => ({
    html: '', classList: { add() {}, remove() {} }
  });
  ['subscriptionPanel', 'recurringRecommendations', 'recurringList'].forEach((id) => { els[id] = mkEl(); });
  let today = '2026-12-10';
  const tx = (tanggal, nominal) => ({
    tanggal, tipe: 'Pengeluaran', kategori: 'Hiburan', nominal,
    keterangan: 'Netflix', walletId: 'w-bca'
  });
  const sandbox = {
    console,
    __mkAuthUserId: 'user-a',
    isDataReady: true,
    DB: {
      currentPeriod: '2026-12', payrollDay: 1,
      transactions: [tx('2026-09-12', 65000), tx('2026-10-12', 65000), tx('2026-11-12', 79000)],
      recurring: [],
      wallets: [{ id: 'w-bca', name: 'BCA', currency: 'IDR' }],
      subscriptionTracker: { confirmed: [], dismissed: [] }
    },
    FinancePro: Object.assign({}, FinanceProReal, {
      detectSubscriptionPatterns: (...a) => { counts.detect++; return FinanceProReal.detectSubscriptionPatterns(...a); },
      buildSubscriptionSummary: (...a) => { counts.summary++; return FinanceProReal.buildSubscriptionSummary(...a); }
    }),
    FinanceAnalysis: {
      detectRecurringCandidates: () => { counts.reco++; return []; },
      nextRecurringOccurrence: () => null,
      lastRecurringOccurrence: () => null
    },
    document: { getElementById: (id) => els[id] || null },
    localStorage: { getItem: () => null, setItem() {} },
    localToday: () => today,
    escapeHtmlJS: (s) => String(s),
    escapeAttrJS: (s) => String(s),
    renderHtml: (el, html) => { el.html = html; },
    formatRupiah: (n) => 'Rp' + n,
    formatMoney: (n, c) => c + ' ' + n,
    t: (k) => k,
    mkActionAttrs: (a, args) => `data-action="${a}" data-args='${JSON.stringify(args)}'`,
    Swal: { fire: async () => ({}) },
    callServer: async () => ({}),
    refreshFromServer: async () => {},
    renderAll() {},
    renderSelectOptions() {},
    formatNominalInputValue: (n) => String(n),
    parseFormattedNominal: (s) => Number(s) || 0,
    bindNominalInputs() {},
    getSwalClass: () => '',
    showActionError() {},
    getPeriodLabel: () => ''
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/ui-recurring.js', 'utf8'), sandbox);
  return { sandbox, counts, els, setToday: (d) => { today = d; } };
}

test('cache langganan: render kedua tanpa perubahan tidak mendeteksi lagi, hasil identik', () => {
  const { sandbox, counts, els } = loadRecurring();
  sandbox.renderRecurring();
  assert.deepEqual(counts, { detect: 1, summary: 1, reco: 1 });
  const html1 = els.subscriptionPanel.html;
  assert.match(html1, /Netflix/);
  assert.match(html1, /sub\.proposal_title/);
  sandbox.renderRecurring();
  sandbox.renderSubscriptionPanel();
  assert.deepEqual(counts, { detect: 1, summary: 1, reco: 1 }, 'cache dipakai, deteksi tidak jalan lagi');
  assert.equal(els.subscriptionPanel.html, html1, 'hasil cache identik');
});

test('cache langganan: edit transaksi di tempat + tambah transaksi menginvalidasi, hasil = hitung segar', () => {
  const { sandbox, counts, els } = loadRecurring();
  sandbox.renderRecurring();
  sandbox.DB.transactions[2].nominal = 75000; // edit di tempat, jumlah sama
  sandbox.renderRecurring();
  assert.equal(counts.detect, 2, 'edit nominal terdeteksi sidik jari');
  const fresh = FinanceProReal.detectSubscriptionPatterns(sandbox.DB.transactions, {
    today: '2026-12-10', wallets: sandbox.DB.wallets, recurring: [],
    tracker: sandbox.DB.subscriptionTracker, limit: 5
  });
  assert.equal(fresh[0].nominal, 75000);
  assert.match(els.subscriptionPanel.html, /Netflix/, 'panel menampilkan usulan segar');
  sandbox.DB.transactions.push({
    tanggal: '2026-12-12', tipe: 'Pengeluaran', kategori: 'Hiburan',
    nominal: 75000, keterangan: 'Netflix', walletId: 'w-bca'
  });
  sandbox.renderRecurring();
  assert.equal(counts.detect, 3, 'transaksi baru menginvalidasi');
  sandbox.DB.transactions[0].kategori = 'Tagihan'; // rename kategori di tempat
  sandbox.renderRecurring();
  assert.equal(counts.detect, 4, 'rename kategori menginvalidasi');
});

test('cache langganan: tracker/recurring/dompet/hari berubah menginvalidasi', () => {
  const { sandbox, counts, els, setToday } = loadRecurring();
  sandbox.renderRecurring();
  const key = FinanceProReal.detectSubscriptionPatterns(sandbox.DB.transactions, {
    today: '2026-12-10', wallets: sandbox.DB.wallets, recurring: [],
    tracker: { confirmed: [], dismissed: [] }, limit: 5
  })[0].key;
  sandbox.DB.subscriptionTracker = { confirmed: [], dismissed: [key] };
  sandbox.renderRecurring();
  assert.equal(counts.detect, 2, 'tracker berubah');
  assert.doesNotMatch(els.subscriptionPanel.html, /sub\.proposal_title/, 'usulan ditolak hilang');
  sandbox.DB.wallets[0].name = 'BCA Baru';
  sandbox.renderRecurring();
  assert.equal(counts.detect, 3, 'dompet berubah');
  sandbox.DB.recurring = [{
    id: 'r1', tipe: 'Pengeluaran', kategori: 'Hiburan', keterangan: 'Netflix',
    nominal: 79000, frequency: 'monthly', intervalCount: 1, active: true, isSubscription: true
  }];
  sandbox.renderRecurring();
  assert.equal(counts.detect, 4, 'recurring berubah');
  setToday('2026-12-11');
  sandbox.renderRecurring();
  assert.equal(counts.detect, 5, 'hari berganti');
});

test('cache langganan: ganti akun tidak memakai cache akun lain', () => {
  const { sandbox, counts } = loadRecurring();
  sandbox.renderRecurring();
  sandbox.renderRecurring();
  assert.equal(counts.detect, 1);
  sandbox.__mkAuthUserId = 'user-b'; // data kebetulan identik
  sandbox.renderRecurring();
  assert.equal(counts.detect, 2, 'akun lain = hitung ulang, bukan cache akun A');
  sandbox.__mkAuthUserId = 'user-a';
  sandbox.renderRecurring();
  assert.equal(counts.detect, 3, 'balik akun pun hitung ulang (cache satu slot)');
});
