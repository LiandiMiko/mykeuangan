/* tests/g8-ux-cepat.test.js — Gelombang 8 paket A "UX cepat".
   1 sisa budget di form + Catat Kilat (paritas ambang bot 80/100),
   2 Histori kosong -> "Cari di semua periode" ke Laporan,
   3 chip kurs basi di kartu Dompet (tombol Pakai, tanpa timpa otomatis),
   4 palet Ctrl+K lewat I18N + entri fitur baru dengan sinonim,
   5 onboarding: gajian selesai saat dialog disimpan + kartu Langkah berikutnya,
   6 kalkulator lunas utang: arsip disaring, tagihan kredit ikut, parameter
     per utang tersimpan, "Lunas <bulan>" berlabel estimasi.
   Semua fixture lokal; lolos di TZ=UTC dan TZ=Asia/Jakarta. */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = (p) => fs.readFileSync(p, 'utf8');
const FA = require('../web/finance-analysis.js');
const FP = require('../web/finance-pro.js');

function loadDict() {
  const m = read('src/i18n.html').match(/<script>([\s\S]*?)<\/script>/);
  return vm.runInNewContext(`${m[1]}\n({ id: I18N.id, en: I18N.en });`, {
    localStorage: { getItem: () => 'id', setItem: () => {} },
    document: { addEventListener: () => {}, querySelectorAll: () => [] },
    window: {}
  });
}
const dict = loadDict();
const tId = (k) => (dict.id[k] !== undefined ? dict.id[k] : k);
const tEn = (k) => (dict.en[k] !== undefined ? dict.en[k] : (dict.id[k] !== undefined ? dict.id[k] : k));

function escapeHtml(v) {
  return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function formatRupiahPlain(n) {
  const v = Math.round(Number(n) || 0);
  return 'Rp ' + Math.abs(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',00';
}

/* ---------- DOM tiruan kecil ---------- */
function makeEl(id, extra) {
  const cls = new Set();
  const attrs = {};
  const el = {
    id,
    value: '',
    textContent: '',
    innerHTML: '',
    dataset: {},
    style: {},
    children: [],
    listeners: {},
    isConnected: true,
    classList: {
      add: (...c) => c.forEach((x) => cls.add(x)),
      remove: (...c) => c.forEach((x) => cls.delete(x)),
      contains: (c) => cls.has(c),
      toggle: (c, on) => { const want = on === undefined ? !cls.has(c) : Boolean(on); if (want) cls.add(c); else cls.delete(c); return want; }
    },
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
    removeAttribute: (k) => { delete attrs[k]; },
    addEventListener: (type, fn) => { (el.listeners[type] = el.listeners[type] || []).push(fn); },
    removeEventListener: () => {},
    dispatch: (type, ev) => (el.listeners[type] || []).forEach((fn) => fn(ev || { target: el })),
    appendChild: (c) => { el.children.push(c); c.parentNode = el; return c; },
    insertAdjacentElement: (_pos, c) => { (el.after = el.after || []).push(c); c.parentNode = el.parentNode || el; return c; },
    insertAdjacentHTML: (_pos, html) => { el.innerHTML += html; },
    remove: () => { el.removed = true; el.isConnected = false; },
    querySelector: () => null,
    querySelectorAll: () => [],
    scrollIntoView: () => { el._scrolledIntoView = true; },
    focus: () => {},
    closest: () => null,
    _cls: cls
  };
  return Object.assign(el, extra || {});
}
function makeDoc(ids) {
  const els = {};
  (ids || []).forEach((id) => { els[id] = makeEl(id); });
  const created = [];
  const doc = {
    els,
    created,
    body: makeEl('body'),
    hidden: false,
    getElementById: (id) => els[id] || null,
    createElement: (tag) => {
      const e = makeEl('');
      e.tagName = String(tag).toUpperCase();
      created.push(e);
      const origSet = e.setAttribute;
      e.setAttribute = (k, v) => { origSet(k, v); if (k === 'id') { e.id = v; els[v] = e; } };
      return e;
    },
    querySelectorAll: () => [],
    querySelector: () => null,
    addEventListener: () => {},
    removeEventListener: () => {}
  };
  doc.body.appendChild = (c) => { doc.body.children.push(c); if (c.id) els[c.id] = c; return c; };
  return doc;
}
function memStorage(seed) {
  const m = new Map(Object.entries(seed || {}));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    _map: m
  };
}

/* ============================================================
   1. SISA BUDGET — form transaksi + Catat Kilat
   ============================================================ */
const formJs = read('web/ui-form.js');
const quickJs = read('web/ui-pro-quick.js');
const planningTs = read('supabase/functions/telegram-bot/planning.ts');

function cycleOfDateFor(pd) {
  return (tanggal) => {
    const parts = String(tanggal).slice(0, 10).split('-').map(Number);
    let y = parts[0];
    let m = parts[1];
    if (pd > 1 && parts[2] >= pd) { m += 1; if (m > 12) { m = 1; y += 1; } }
    return y + '-' + String(m).padStart(2, '0');
  };
}

function loadForm(opts) {
  const o = opts || {};
  const doc = makeDoc(['tr_kategori', 'tr_kategori_chips', 'tr_tipe', 'tr_tanggal', 'tr_wallet', 'tr_nominal']);
  doc.els.tr_tipe.value = o.tipe || 'Pengeluaran';
  doc.els.tr_kategori.value = o.kategori || 'Makan';
  doc.els.tr_tanggal.value = o.tanggal || '2026-12-15';
  doc.els.tr_wallet.value = o.walletId || 'w1';
  doc.els.tr_kategori.options = [];
  const DB = Object.assign({
    payrollDay: 1,
    currentPeriod: '2026-12',
    wallets: [{ id: 'w1', name: 'BCA', currency: 'IDR' }, { id: 'w2', name: 'USD', currency: 'USD' }],
    budgets: [{ id: 'b1', kategori: 'Makan', bulan: '2026-12', jumlah: 1000000 }],
    transactions: [],
    categories: { pengeluaran: ['Makan', 'Transport'], pemasukan: ['Gaji'] }
  }, o.DB || {});
  const sandbox = {
    console, Math, Date, JSON, Number, String, Object, Array, Set, Map, Promise, Intl,
    document: doc,
    localStorage: memStorage(),
    DB,
    FinanceAnalysis: FA,
    FinanceAnalysisCore: FA,
    hideNominal: Boolean(o.hideNominal),
    t: o.lang === 'en' ? tEn : tId,
    escapeHtmlJS: escapeHtml,
    escapeAttrJS: escapeHtml,
    renderHtml: (el, html) => { el.innerHTML = html; },
    renderSelectOptions: () => {},
    mkActionAttrs: (a, args) => 'data-action="' + a + '"' + (args ? ' data-args="' + escapeHtml(JSON.stringify(args)) + '"' : ''),
    cycleOfDate: cycleOfDateFor(DB.payrollDay),
    localToday: () => '2026-12-15',
    walletCurrencyOf: (w) => String((w && w.currency) || 'IDR').toUpperCase(),
    setTimeout: (fn) => { fn(); return 1; },
    clearTimeout: () => {},
    requestAnimationFrame: (fn) => fn()
  };
  sandbox.formatRupiah = (n) => (sandbox.hideNominal ? 'Rp ••••••' : formatRupiahPlain(n));
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(formJs, sandbox, { filename: 'web/ui-form.js' });
  return { sandbox, doc, DB };
}
const tx = (id, tanggal, tipe, kategori, nominal, extra) => Object.assign({ id, tanggal, tipe, kategori, nominal, walletId: 'w1' }, extra || {});

test('G8-1 sisa budget: angka sama dengan summarizePeriod (sumber halaman Budgeting)', () => {
  const { sandbox, DB } = loadForm({ DB: { transactions: [tx('t1', '2026-12-03', 'Pengeluaran', 'Makan', 850000), tx('t2', '2026-11-20', 'Pengeluaran', 'Makan', 900000)] } });
  const info = sandbox.mkBudgetLeft.info('Makan', '2026-12-15', 'Pengeluaran', 'IDR');
  const row = FA.summarizePeriod(DB.budgets, DB.transactions, '2026-12', 1).rows.find((r) => r.category === 'Makan');
  assert.equal(info.plan, row.plan);
  assert.equal(info.actual, row.actual);
  assert.equal(info.remaining, 150000);
  assert.equal(info.period, '2026-12');
  assert.equal(info.level, 'warning');
});

test('G8-1 sisa budget: rollover/sinking fund ikut plan seperti halaman Budgeting', () => {
  const budgets = [
    { id: 'b0', kategori: 'Makan', bulan: '2026-11', jumlah: 1000000 },
    { id: 'b1', kategori: 'Makan', bulan: '2026-12', jumlah: 1000000, rolloverEnabled: true }
  ];
  const transactions = [tx('t0', '2026-11-10', 'Pengeluaran', 'Makan', 600000), tx('t1', '2026-12-03', 'Pengeluaran', 'Makan', 900000)];
  const { sandbox, DB } = loadForm({ DB: { budgets, transactions } });
  const info = sandbox.mkBudgetLeft.info('Makan', '2026-12-15', 'Pengeluaran', 'IDR');
  const roll = FA.computeBudgetRollovers(DB.budgets, DB.transactions, '2026-12', 1).byCategoryKey.get('makan');
  assert.equal(roll.rolloverAmount, 400000);
  assert.equal(info.plan, 1400000, 'plan = budget + rollover (buildBudgetItemHtml)');
  assert.equal(info.remaining, 500000);
  assert.equal(info.level, 'ok', '900rb dari 1,4 jt = 64%, bukan peringatan 90%');
});

test('G8-1 ambang paritas bot: <80 aman, 80..100 peringatan, >100 over', () => {
  assert.match(planningTs, /if \(pct < 80\) return;/, 'bot: di bawah 80% diam');
  assert.match(planningTs, /const isOver = pct > 100;/, 'bot: over hanya di atas 100%');
  const at = (spent) => {
    const { sandbox } = loadForm({ DB: { transactions: [tx('t1', '2026-12-03', 'Pengeluaran', 'Makan', spent)] } });
    return sandbox.mkBudgetLeft.info('Makan', '2026-12-15', 'Pengeluaran', 'IDR').level;
  };
  assert.equal(at(799999), 'ok');
  assert.equal(at(800000), 'warning');
  assert.equal(at(1000000), 'warning');
  assert.equal(at(1000001), 'over');
});

test('G8-1 sisa budget: tanpa budget, pemasukan, kategori utang dan valas tidak memunculkan chip', () => {
  const { sandbox } = loadForm({ DB: { budgets: [{ id: 'b1', kategori: 'Makan', bulan: '2026-12', jumlah: 1000000 }, { id: 'b2', kategori: 'UtangApp - Kredivo', bulan: '2026-12', jumlah: 500000 }] } });
  const L = sandbox.mkBudgetLeft;
  assert.equal(L.info('Transport', '2026-12-15', 'Pengeluaran', 'IDR'), null);
  assert.equal(L.info('Makan', '2026-12-15', 'Pemasukan', 'IDR'), null);
  assert.equal(L.info('UtangApp - Kredivo', '2026-12-15', 'Pengeluaran', 'IDR'), null);
  assert.equal(L.info('Makan', '2026-12-15', 'Pengeluaran', 'USD'), null);
  assert.ok(L.info('makan ', '2026-12-15', 'Pengeluaran', 'IDR'), 'kunci kategori dinormalkan seperti Budgeting');
});

test('G8-1 periode mengikuti tanggal + hari gajian (cycleOfDate)', () => {
  const { sandbox } = loadForm({
    DB: { payrollDay: 25, budgets: [{ id: 'b1', kategori: 'Makan', bulan: '2027-01', jumlah: 400000 }],
      transactions: [tx('t1', '2026-12-26', 'Pengeluaran', 'Makan', 100000), tx('t2', '2026-12-20', 'Pengeluaran', 'Makan', 300000)] }
  });
  const info = sandbox.mkBudgetLeft.info('Makan', '2026-12-28', 'Pengeluaran', 'IDR');
  assert.equal(info.period, '2027-01');
  assert.equal(info.actual, 100000, 'transaksi sebelum tanggal gajian masuk siklus sebelumnya');
});

test('G8-1 teks chip + toast lewat kamus ID/EN dan ikut mode sembunyikan nominal', () => {
  const base = { DB: { transactions: [tx('t1', '2026-12-03', 'Pengeluaran', 'Makan', 1200000)] } };
  const id = loadForm(base).sandbox.mkBudgetLeft;
  const over = id.info('Makan', '2026-12-15', 'Pengeluaran', 'IDR');
  assert.equal(over.level, 'over');
  assert.equal(id.chipText(over), tId('form.budget_over').replace('{over}', 'Rp 200.000').replace('{plan}', 'Rp 1.000.000'));
  assert.match(id.alertText(over), /120%/);
  assert.ok(id.alertText(over).includes('Makan'));
  const en = loadForm(Object.assign({ lang: 'en' }, base)).sandbox.mkBudgetLeft;
  assert.ok(en.chipText(en.info('Makan', '2026-12-15', 'Pengeluaran', 'IDR')).startsWith('Rp 200.000 over'));
  const ok = loadForm({ DB: { transactions: [tx('t1', '2026-12-03', 'Pengeluaran', 'Makan', 100000)] } }).sandbox.mkBudgetLeft;
  const okInfo = ok.info('Makan', '2026-12-15', 'Pengeluaran', 'IDR');
  assert.equal(ok.alertText(okInfo), '', 'di bawah 80% tidak ada toast');
  assert.equal(ok.chipText(okInfo), 'Sisa Rp 900.000 dari Rp 1.000.000');
  const hidden = loadForm(Object.assign({ hideNominal: true }, base)).sandbox.mkBudgetLeft;
  const hInfo = hidden.info('Makan', '2026-12-15', 'Pengeluaran', 'IDR');
  assert.doesNotMatch(hidden.chipText(hInfo), /\d/, 'chip tanpa angka saat nominal disembunyikan');
  assert.doesNotMatch(hidden.alertText(hInfo).replace(/\d+%/, ''), /\d/, 'toast hanya persen saat nominal disembunyikan');
  for (const k of ['form.budget_left', 'form.budget_over', 'form.budget_alert_warn', 'form.budget_alert_over', 'form.budget_chip_label']) {
    assert.ok(dict.id[k] && dict.en[k], 'kunci ' + k + ' ada di ID dan EN');
  }
});

test('G8-1 chip form: dibuat di bawah chip kategori, mengikuti kategori/dompet, hilang tanpa budget', () => {
  const { sandbox, doc } = loadForm({ DB: { transactions: [tx('t1', '2026-12-03', 'Pengeluaran', 'Makan', 300000)] } });
  sandbox.mkBudgetLeft.syncChip();
  const chip = doc.els.tr_budget_left;
  assert.ok(chip, 'elemen chip dibuat');
  assert.ok(!chip.classList.contains('hide'));
  assert.ok(chip.innerHTML.includes('Sisa Rp 700.000 dari Rp 1.000.000'));
  assert.equal(chip.getAttribute('aria-live'), 'polite');
  doc.els.tr_kategori.value = 'Transport';
  sandbox.mkBudgetLeft.syncChip();
  assert.ok(chip.classList.contains('hide'), 'kategori tanpa budget: chip disembunyikan');
  doc.els.tr_kategori.value = 'Makan';
  doc.els.tr_wallet.value = 'w2';
  sandbox.mkBudgetLeft.syncChip();
  assert.ok(chip.classList.contains('hide'), 'dompet valas: budget rupiah tidak berlaku');
  assert.match(formJs, /function renderCategoryChips\(\)[\s\S]*?syncFormBudgetChip\(\);/, 'chip diperbarui setiap chip kategori digambar');
});

test('G8-1 toast sesudah simpan: hanya >=80%, form dan Catat Kilat memakai helper yang sama', () => {
  const { sandbox, doc } = loadForm({ DB: { transactions: [tx('t1', '2026-12-03', 'Pengeluaran', 'Makan', 850000)] } });
  const shown = sandbox.mkBudgetLeft.notifyAfterSave('Makan', '2026-12-15', 'Pengeluaran', 'IDR');
  assert.equal(shown, true);
  const toast = doc.els.mkBudgetToast;
  assert.ok(toast, 'toast budget dibuat');
  assert.equal(toast.getAttribute('role'), 'status');
  assert.ok(toast.className.includes('mk-toast-budget'));
  assert.ok(toast.innerHTML.includes('85%'));
  const quiet = loadForm({ DB: { transactions: [tx('t1', '2026-12-03', 'Pengeluaran', 'Makan', 10000)] } });
  assert.equal(quiet.sandbox.mkBudgetLeft.notifyAfterSave('Makan', '2026-12-15', 'Pengeluaran', 'IDR'), false);
  assert.equal(quiet.doc.els.mkBudgetToast, undefined);
  assert.match(formJs, /await refreshFromServer\(data\);[\s\S]*?notifyBudgetAfterSave\(p\.kategori, p\.tanggal, p\.tipe, p\.currency\)/, 'form memanggil toast sesudah data segar');
  assert.match(quickJs, /mkBudgetLeft\.notifyAfterSave\(parsed\.kategori, parsed\.tanggal, parsed\.tipe/, 'Catat Kilat memanggil helper yang sama');
  assert.match(quickJs, /mkBudgetLeft\.chipText/, 'pratinjau Catat Kilat menampilkan sisa budget');
});

/* ============================================================
   2. HISTORI KOSONG -> "Cari di semua periode"
   ============================================================ */
const analyticsJs = read('web/ui-feat-analytics.js');

function loadAnalytics(opts) {
  const o = opts || {};
  const doc = makeDoc(['historiSearch', 'historiWalletFilter', 'lapSearch', 'lapStart', 'lapEnd', 'lapWallet', 'lapFilterDetails', 'nextStepsCard']);
  doc.els.historiSearch.value = o.q || '';
  doc.els.historiWalletFilter.value = o.wallet || '';
  const calls = { switchView: [], loadReportPage: 0, ensure: [] };
  const sandbox = {
    console, Math, Date, JSON, Number, String, Object, Array, Set, Map, Promise,
    document: doc,
    localStorage: memStorage(o.storage),
    DB: Object.assign({ transactions: [tx('a', '2025-03-04', 'Pengeluaran', 'Makan', 1), tx('b', '2026-12-01', 'Pengeluaran', 'Makan', 1)], wallets: [], payrollDay: 1, currentPeriod: '2026-12' }, o.DB || {}),
    t: tId,
    escapeHtmlJS: escapeHtml,
    renderHtml: (el, html) => { el.innerHTML = html; },
    localToday: () => '2026-12-31',
    switchView: (id) => calls.switchView.push(id),
    loadReportPage: () => { calls.loadReportPage += 1; },
    bindReportControls: () => {},
    setTimeout: (fn) => { fn(); return 1; },
    clearTimeout: () => {},
    isDataReady: o.isDataReady !== false,
    mkLazy: {
      ensureView: (id) => { calls.ensure.push(['view', id]); return Promise.resolve(); },
      ensureModules: (files) => { calls.ensure.push(['mod', files.join(',')]); return Promise.resolve(); },
      __gates: { startCardMayShow: () => Boolean(o.startCardShows) }
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(analyticsJs, sandbox, { filename: 'web/ui-feat-analytics.js' });
  return { sandbox, doc, calls };
}

test('G8-2 rentang semua periode: transaksi tertua s.d. maks(hari ini, transaksi terbaru)', () => {
  const { sandbox } = loadAnalytics();
  const r = sandbox.historiAllPeriodsRange([tx('a', '2024-05-06', 'Pengeluaran', 'X', 1), tx('b', '2027-02-01', 'Pengeluaran', 'X', 1)], '2026-12-31');
  assert.deepEqual({ ...r }, { start: '2024-05-06', end: '2027-02-01' });
  const empty = sandbox.historiAllPeriodsRange([], '2026-12-31');
  assert.equal(empty.end, '2026-12-31');
  assert.ok(empty.start <= '2026-12-31');
});

test('G8-2 tombol membuka Laporan dengan kata kunci + dompet + rentang semua periode', async () => {
  const { sandbox, doc, calls } = loadAnalytics({ q: 'kopi', wallet: 'w9' });
  await sandbox.openHistoriQueryInLaporan();
  assert.deepEqual(calls.switchView, ['laporan']);
  assert.equal(doc.els.lapSearch.value, 'kopi');
  assert.equal(doc.els.lapStart.value, '2025-03-04');
  assert.equal(doc.els.lapEnd.value, '2026-12-31');
  assert.equal(doc.els.lapWallet.value, 'w9');
  assert.ok(calls.loadReportPage >= 1, 'Laporan memuat ulang dengan filter baru');
  assert.match(analyticsJs, /const emptyFor = \(tipe\) => \{[\s\S]*?data-action="openHistoriQueryInLaporan"[\s\S]*?t\('histori\.search_all_periods'\)/, 'keadaan kosong hasil filter menawarkan tombolnya');
  assert.ok(dict.id['histori.search_all_periods'] && dict.en['histori.search_all_periods']);
});

/* ============================================================
   3. CHIP KURS BASI
   ============================================================ */
const kursJs = read('web/ui-kurs-usulan.js');
const walletsJs = read('web/ui-wallets.js');
const dashboardHtml = read('src/dashboard.html');

function loadKurs(opts) {
  const o = opts || {};
  const doc = makeDoc(['walletFxStaleChip', 'fxSuggestPanel']);
  const calls = { server: [] };
  const sandbox = {
    console, Math, Date, JSON, Number, String, Object, Array, Set, Map, Promise, Intl,
    document: doc,
    DB: Object.assign({ wallets: [{ id: 'w1', currency: 'USD' }], currencyRates: { USD: { rate: 15000, updatedAt: '2026-12-01', source: 'manual' } } }, o.DB || {}),
    FinanceAnalysisCore: FA,
    t: tId,
    currentLang: 'id',
    escapeHtmlJS: escapeHtml,
    renderHtml: (el, html) => { el.innerHTML = html; },
    callServer: (name) => { calls.server.push(name); return Promise.resolve({ available: true, rows: o.rows || [] }); },
    refreshFromServer: () => Promise.resolve(),
    getSwalClass: () => '',
    showActionError: () => {},
    Swal: { fire: () => Promise.resolve({ isConfirmed: false }) }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(kursJs, sandbox, { filename: 'web/ui-kurs-usulan.js' });
  return { sandbox, doc, calls };
}
const fxRow = (currency, rate, date) => ({ currency, rate_idr: rate, rate_date: date, source: 'server', fetched_at: date + 'T01:00:00Z' });

test('G8-3 staleFxRows: hanya kurs tersimpan yang lebih tua dan berbeda dari usulan', () => {
  const { sandbox } = loadKurs();
  const K = sandbox.mkKursUsulan;
  const rows = K.buildFxSuggestionRows({
    wallets: [{ currency: 'USD' }, { currency: 'SGD' }, { currency: 'JPY' }, { currency: 'EUR' }],
    savedRates: { USD: { rate: 15000, updatedAt: '2026-12-01' }, SGD: { rate: 12000, updatedAt: '2026-12-30' }, JPY: { rate: 100, updatedAt: '2026-12-01' } },
    rows: [fxRow('USD', 15500, '2026-12-30'), fxRow('SGD', 12100, '2026-12-30'), fxRow('JPY', 100, '2026-12-30'), fxRow('EUR', 17000, '2026-12-30')]
  });
  const stale = K.staleFxRows(rows);
  assert.deepEqual(Array.from(stale, (r) => r.code), ['USD'], 'SGD tanggal sama, JPY kurs sama, EUR belum tersimpan: bukan basi');
  assert.ok(Math.abs(stale[0].changePct - 3.3333) < 0.01);
});

test('G8-3 chip: tanggal tersimpan + selisih % + tombol Pakai lewat useFxSuggestion, tanpa simpan otomatis', async () => {
  const { sandbox, doc, calls } = loadKurs({ rows: [fxRow('USD', 15500, '2026-12-30')] });
  await sandbox.mkKursUsulan.renderStaleChip();
  const chip = doc.els.walletFxStaleChip;
  assert.ok(!chip.classList.contains('hide'));
  assert.ok(chip.innerHTML.includes('1 Des 2026'), 'tanggal kurs tersimpan');
  assert.ok(chip.innerHTML.includes('+3,3%'), 'selisih persen');
  assert.ok(chip.innerHTML.includes('data-action="useFxSuggestion"') && chip.innerHTML.includes('data-arg="USD"'));
  assert.deepEqual(calls.server, ['api_getFxRateSuggestions'], 'hanya membaca usulan; tidak ada api_saveCurrencyRates');
  const fresh = loadKurs({ rows: [fxRow('USD', 15000, '2026-12-01')] });
  await fresh.sandbox.mkKursUsulan.renderStaleChip();
  assert.ok(fresh.doc.els.walletFxStaleChip.classList.contains('hide'), 'kurs sudah sama: chip tersembunyi');
  assert.ok(dict.id['fx.stale_line'] && dict.en['fx.stale_line'] && dict.id['fx.stale_title'] && dict.en['fx.stale_title']);
});

test('G8-3 gerbang eager di ui-wallets: tanpa dompet valas tidak memuat modul kurs', () => {
  const run = (wallets) => {
    const doc = makeDoc(['walletFxStaleChip']);
    const loaded = [];
    const sandbox = { console, Promise, JSON, Object, Array, String, Number, document: doc, DB: { wallets }, isDataReady: true,
      FinanceAnalysisCore: FA, mkLazy: { ensureModules: (f) => { loaded.push(...f); return Promise.resolve(); } } };
    sandbox.window = sandbox;
    const fnSrc = walletsJs.match(/function renderWalletFxStaleChip\(\) \{[\s\S]*?\n  \}\n/);
    assert.ok(fnSrc, 'renderWalletFxStaleChip ada di ui-wallets.js');
    vm.createContext(sandbox);
    vm.runInContext('const root = window;\n' + fnSrc[0] + '\nwindow.__fn = renderWalletFxStaleChip;', sandbox);
    sandbox.__fn();
    return { loaded, doc };
  };
  const idr = run([{ id: 'w1', currency: 'IDR' }]);
  assert.deepEqual(idr.loaded, []);
  assert.ok(idr.doc.els.walletFxStaleChip.classList.contains('hide'));
  assert.deepEqual(run([{ id: 'w2', currency: 'USD' }]).loaded, ['ui-kurs-usulan.js']);
  assert.match(walletsJs, /mkLazyRender\.register\('dashboard', 'renderWalletFxStaleChip'/);
  assert.match(dashboardHtml, /id="walletFxStaleChip"[^>]*class="[^"]*\bhide\b/);
});

/* ============================================================
   4. PALET PERINTAH Ctrl+K
   ============================================================ */
const paletteJs = read('web/ui-pro-palette.js');

function loadPalette(lang) {
  const sandbox = { console, JSON, Object, Array, String, document: makeDoc([]), t: lang === 'en' ? tEn : tId,
    escapeHtmlJS: escapeHtml, renderHtml: () => {}, switchView: () => {}, sessionRole: 'user' };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(paletteJs, sandbox, { filename: 'web/ui-pro-palette.js' });
  return sandbox;
}

test('G8-4 palet: label/hint dari kamus ID+EN, nama AI mengikuti menu', () => {
  for (const lang of ['id', 'en']) {
    const sb = loadPalette(lang);
    const items = sb.__mkPalette.buildCommandItems();
    const d = dict[lang];
    const values = new Set(Object.values(d).concat(Object.values(dict.id)));
    items.forEach((it) => {
      assert.ok(values.has(it.label), `label "${it.label}" dari kamus (${lang})`);
      assert.ok(values.has(it.hint), `hint "${it.hint}" dari kamus (${lang})`);
    });
    assert.ok(!items.some((it) => /Gemini/.test(it.label)), 'tidak ada lagi "Analisis AI Gemini"');
    assert.ok(items.some((it) => it.label === d['nav.ai']), 'label AI sama dengan menu');
  }
  assert.doesNotMatch(paletteJs, /'Halaman utama'|'Tidak ditemukan perintah|'Ketik halaman|Analisis AI Gemini|'Perintah Cepat'/);
});

test('G8-4 palet: entri fitur baru dengan sinonim pencarian', () => {
  const sb = loadPalette('id');
  const P = sb.__mkPalette;
  const items = P.buildCommandItems();
  const find = (q) => items.filter((it) => P.matchCommand(it, q)).map((it) => it.id);
  const cases = { zakat: 'zakat', arisan: 'arisan', paylater: 'kredit', 'kartu kredit': 'kredit', pajak: 'spt', spt: 'spt', thr: 'amplop',
    lebaran: 'amplop', wrapped: 'kilas', transfer: 'transfer', pindah: 'transfer', backup: 'cadangan', cadangan: 'cadangan',
    langganan: 'pola', tagihan: 'pola' };
  for (const [q, id] of Object.entries(cases)) {
    assert.ok(find(q).includes(id), `cari "${q}" menemukan ${id}`);
  }
  const en = loadPalette('en');
  const enItems = en.__mkPalette.buildCommandItems();
  assert.ok(enItems.filter((it) => en.__mkPalette.matchCommand(it, 'backup')).some((it) => it.id === 'cadangan'));
});

/* ============================================================
   5. ONBOARDING
   ============================================================ */
const onboardingJs = read('web/ui-feat-onboarding.js');

function loadOnboarding(opts) {
  const o = opts || {};
  const doc = makeDoc(['startHereCard', 'startHereProgress', 'startBadgeTx', 'startBadgeWallets', 'startBadgePayroll', 'nextStepsCard', 'wallet-panel']);
  const storage = memStorage(o.storage);
  const calls = { settingPayrollDay: 0, server: [] };
  const DB = Object.assign({ transactions: [], budgets: [], goals: [], wallets: [{ id: 'w1' }], payrollDay: 28 }, o.DB || {});
  const swalState = { title: '' };
  const sandbox = {
    console, Math, Date, JSON, Number, String, Object, Array, Set, Map, Promise,
    document: doc, localStorage: storage, DB, t: tId,
    escapeHtmlJS: escapeHtml,
    renderHtml: (el, html) => { el.innerHTML = html; },
    mkActionAttrs: (a, args) => 'data-action="' + a + '"' + (args ? ' data-args="' + escapeHtml(JSON.stringify(args)) + '"' : ''),
    settingPayrollDay: () => {
      calls.settingPayrollDay += 1;
      if (o.payrollSaves) { DB.payrollDay = Number(o.payrollSaves); swalState.title = tId('payroll.saved'); }
      return Promise.resolve();
    },
    Swal: {
      isVisible: () => Boolean(swalState.title),
      getTitle: () => ({ textContent: swalState.title }),
      fire: () => Promise.resolve({ isConfirmed: true, value: o.wizardDay || 28 })
    },
    getSwalClass: () => '',
    callServer: (name) => { calls.server.push(name); return Promise.resolve(o.telegram || { connected: false }); },
    switchView: () => {},
    openForm: () => {},
    __mkAuthUserId: 'u1',
    isDataReady: true,
    indexedDB: o.indexedDB,
    setTimeout: (fn) => { fn(); return 1; }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(onboardingJs, sandbox, { filename: 'web/ui-feat-onboarding.js' });
  return { sandbox, doc, storage, calls, DB };
}

test('G8-5 gajian: selesai saat dialog disimpan walau tetap tanggal 28; batal tidak menandai', async () => {
  const saved = loadOnboarding({ payrollSaves: 28 });
  saved.sandbox.renderStartHereCard();
  const btn = { dataset: { startStep: 'payroll' }, closest: (sel) => (sel === '[data-start-step]' ? btn : null) };
  saved.doc.els.startHereCard.dispatch('click', { target: btn });
  await new Promise((r) => setImmediate(r));
  assert.equal(saved.calls.settingPayrollDay, 1);
  assert.equal(JSON.parse(saved.storage.getItem('mk_start_card_v1')).done.payroll, true, 'flag gajian tersimpan');
  assert.equal(saved.sandbox.computeStartCardSteps().steps.find((s) => s.id === 'payroll').done, true);

  const cancel = loadOnboarding({});
  cancel.sandbox.renderStartHereCard();
  const btn2 = { dataset: { startStep: 'payroll' }, closest: (sel) => (sel === '[data-start-step]' ? btn2 : null) };
  cancel.doc.els.startHereCard.dispatch('click', { target: btn2 });
  await new Promise((r) => setImmediate(r));
  assert.notEqual((JSON.parse(cancel.storage.getItem('mk_start_card_v1')).done || {}).payroll, true, 'batal: tidak selesai');
  assert.equal(cancel.sandbox.payrollDialogSaved(28, 28, '', 'Disimpan'), false);
  assert.equal(cancel.sandbox.payrollDialogSaved(28, 25, '', 'Disimpan'), true);
  assert.equal(cancel.sandbox.payrollDialogSaved(28, 28, 'Disimpan', 'Disimpan'), true);
});

test('G8-5 wizard: simpan tanggal gajian ikut menandai langkah gajian', () => {
  assert.match(onboardingJs, /async function runStepTwoPayrollDay\(\) \{[\s\S]*?await callServer\('api_savePayrollDay', res\.value\);[\s\S]*?markStartStepDone\('payroll'\)/);
});

test('G8-5 kartu Mulai: aturan hilang 2-dari-3 tetap paritas gerbang lazy, langkah sisa pindah ke Langkah berikutnya', () => {
  const { sandbox } = loadOnboarding({ DB: { transactions: [{ id: 1 }], wallets: [{ id: 'w1' }, { id: 'w2' }] }, storage: { mk_start_card_v1: '{"seen":true}' } });
  assert.equal(sandbox.shouldShowStartCard(), false, '2 langkah selesai: kartu Mulai hilang');
  const steps = sandbox.computeNextSteps({ telegramConnected: null, backupCopies: null });
  assert.equal(steps[0].id, 'payroll', 'gajian yang belum selesai pindah ke kartu berikutnya');
});

test('G8-5 Langkah berikutnya: status dari data (budget, PIN/biometrik, Telegram, cadangan)', () => {
  const none = loadOnboarding({ storage: { mk_start_card_v1: '{"seen":true,"done":{"payroll":true}}' } });
  let steps = none.sandbox.computeNextSteps({ telegramConnected: false, backupCopies: 0 });
  assert.deepEqual(Array.from(steps, (s) => [s.id, s.done]), [['budget', false], ['security', false], ['telegram', false], ['backup', false]]);
  const all = loadOnboarding({
    DB: { budgets: [{ id: 'b' }] },
    storage: { mk_start_card_v1: '{"seen":true,"done":{"payroll":true}}', mk_app_pin_hash: 'h' }
  });
  steps = all.sandbox.computeNextSteps({ telegramConnected: true, backupCopies: 2 });
  assert.ok(steps.every((s) => s.done));
  const bio = loadOnboarding({ storage: { mk_biolock_v1: '{"on":true}' } });
  assert.equal(bio.sandbox.computeNextSteps({}).find((s) => s.id === 'security').done, true, 'biometrik dihitung');
  for (const k of ['next.title_lead', 'next.title_rest', 'next.sub', 'next.step_budget', 'next.step_security', 'next.step_telegram', 'next.step_backup', 'next.step_payroll', 'next.progress']) {
    assert.ok(dict.id[k] && dict.en[k], 'kunci ' + k);
  }
});

test('G8-5 Langkah berikutnya: tampil sesudah kartu Mulai, bisa ditutup, hilang bila semua selesai', async () => {
  const s = loadOnboarding({ DB: { transactions: [{ id: 1 }], wallets: [{ id: 'w1' }, { id: 'w2' }] }, storage: { mk_start_card_v1: '{"seen":true}' } });
  await s.sandbox.renderNextStepsCard();
  const card = s.doc.els.nextStepsCard;
  assert.ok(!card.classList.contains('hide'));
  assert.ok(card.innerHTML.includes(tId('next.step_budget')));
  assert.ok(card.innerHTML.includes('data-action="dismissNextStepsCard"'));
  assert.deepEqual(s.calls.server, ['api_getTelegramBotStatus'], 'status Telegram dibaca sekali');
  await s.sandbox.renderNextStepsCard();
  assert.deepEqual(s.calls.server, ['api_getTelegramBotStatus'], 'tidak dibaca ulang tiap render');
  s.sandbox.dismissNextStepsCard();
  assert.ok(card.classList.contains('hide'));
  assert.equal(JSON.parse(s.storage.getItem('mk_start_card_v1')).nextDismissed, true);

  const fresh = loadOnboarding({});
  await fresh.sandbox.renderNextStepsCard();
  assert.ok(fresh.doc.els.nextStepsCard.classList.contains('hide'), 'kartu Mulai masih tampil: Langkah berikutnya menunggu');

  const done = loadOnboarding({ DB: { transactions: [{ id: 1 }], wallets: [{ id: 'w1' }, { id: 'w2' }], budgets: [{ id: 'b' }] },
    storage: { mk_start_card_v1: '{"seen":true,"done":{"payroll":true}}', mk_app_pin_hash: 'h' }, telegram: { connected: true } });
  done.sandbox.__mkNextStepsSetBackupCopies(1);
  await done.sandbox.renderNextStepsCard();
  assert.ok(done.doc.els.nextStepsCard.classList.contains('hide'));
  assert.equal(JSON.parse(done.storage.getItem('mk_start_card_v1')).nextComplete, true, 'selesai semua: gerbang eager berhenti memuat modul');
});

test('G8-5 gerbang eager Langkah berikutnya (ui-feat-analytics): hanya pengguna yang pernah melihat kartu Mulai', () => {
  const never = loadAnalytics({ storage: {} });
  never.sandbox.renderNextStepsCardEntry();
  assert.deepEqual(never.calls.ensure, []);
  assert.ok(never.doc.els.nextStepsCard.classList.contains('hide'));
  const startShowing = loadAnalytics({ storage: { mk_start_card_v1: '{"seen":true}' }, startCardShows: true });
  startShowing.sandbox.renderNextStepsCardEntry();
  assert.deepEqual(startShowing.calls.ensure, []);
  const dismissed = loadAnalytics({ storage: { mk_start_card_v1: '{"seen":true,"nextDismissed":true}' } });
  dismissed.sandbox.renderNextStepsCardEntry();
  assert.deepEqual(dismissed.calls.ensure, []);
  const ready = loadAnalytics({ storage: { mk_start_card_v1: '{"seen":true}' } });
  ready.sandbox.renderNextStepsCardEntry();
  assert.deepEqual(ready.calls.ensure, [['mod', 'ui-feat-onboarding.js']]);
  assert.match(analyticsJs, /mkLazyRender\.register\('dashboard', 'renderNextStepsCard'/);
  assert.match(dashboardHtml, /id="nextStepsCard"[^>]*class="hide /);
});

/* ============================================================
   6. KALKULATOR LUNAS UTANG
   ============================================================ */
const insightsJs = read('web/ui-pro-insights.js');

function loadInsights(opts) {
  const o = opts || {};
  const storage = memStorage(o.storage);
  const sandbox = {
    console, Math, Date, JSON, Number, String, Object, Array, Set, Map, Promise, Intl,
    document: makeDoc([]), localStorage: storage,
    DB: Object.assign({ wallets: [{ id: 'w1', currency: 'IDR' }], transactions: [], creditWalletMeta: {} }, o.DB || {}),
    FinanceAnalysis: FA, FinanceAnalysisCore: FA, FinancePro: FP,
    walletBalances: () => o.balances || {},
    t: o.lang === 'en' ? tEn : tId,
    currentLang: o.lang || 'id',
    __mkAuthUserId: o.uid === undefined ? 'u1' : o.uid,
    formatRupiah: formatRupiahPlain,
    escapeHtmlJS: escapeHtml,
    renderHtml: () => {},
    localToday: () => '2026-12-15'
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(insightsJs, sandbox, { filename: 'web/ui-pro-insights.js' });
  return { sandbox, storage };
}

test('G8-6 daftar utang: arsip + valas disaring, tagihan kartu kredit/PayLater ikut dengan minimal bayar dari creditWalletMeta', () => {
  const { sandbox } = loadInsights({
    DB: {
      wallets: [{ id: 'w1', currency: 'IDR' }, { id: 'cc', name: 'BCA CC', kind: 'credit_card', currency: 'IDR' },
        { id: 'pl', name: 'Kredivo', kind: 'paylater', currency: 'IDR' }, { id: 'usd', name: 'Amex', kind: 'credit_card', currency: 'USD' }],
      transactions: [
        tx('1', '2026-10-01', 'Pemasukan', 'UtangApp - Akulaku', 3000000),
        tx('2', '2026-11-01', 'Pengeluaran', 'UtangApp - Akulaku', 500000),
        tx('3', '2026-10-01', 'Pemasukan', 'Utang#A: Lama', 900000),
        tx('4', '2026-10-01', 'Pemasukan', 'UtangPerson - Budi', 1000000),
        tx('5', '2026-10-01', 'Pemasukan', 'UtangPerson - Valas', 50, { walletId: 'usd' })
      ],
      creditWalletMeta: { cc: { minPayPct: 10, minPayAmount: 50000, interestPctMonthly: 1.75 } }
    },
    balances: { w1: 0, cc: -2000000, pl: -100000, usd: -300 }
  });
  const items = sandbox.mkDebtCalc.buildItems();
  const byKey = Object.fromEntries(items.map((d) => [d.key, d]));
  assert.deepEqual(Object.keys(byKey).sort(), ['cat:UtangApp - Akulaku', 'cat:UtangPerson - Budi', 'wallet:cc', 'wallet:pl']);
  assert.equal(byKey['cat:UtangApp - Akulaku'].balance, 2500000);
  assert.equal(byKey['wallet:cc'].balance, 2000000);
  assert.equal(byKey['wallet:cc'].minPayment, 200000, 'maks(10% x tagihan, Rp50.000)');
  assert.equal(byKey['wallet:cc'].annualRatePct, 21, 'bunga 1,75%/bulan = 21%/tahun');
  assert.equal(byKey['wallet:pl'].minPayment, 0, 'tanpa setelan: minimal bayar bawaan simulasi');
  assert.match(insightsJs, /isArchivedDebtCategory/);
});

test('G8-6 parameter per utang: ubah lalu simpan per akun, terpakai di daftar berikutnya', () => {
  const { sandbox, storage } = loadInsights({ DB: { transactions: [tx('1', '2026-10-01', 'Pemasukan', 'UtangApp - Akulaku', 3000000)] } });
  const C = sandbox.mkDebtCalc;
  C.saveParams({ extra: 250000, debts: { 'cat:UtangApp - Akulaku': { annualRatePct: 30, minPayment: 400000 } } });
  const raw = storage.getItem('mk_debt_calc_params_v1:u1');
  assert.ok(raw, 'kunci per akun');
  const item = C.buildItems()[0];
  assert.equal(item.annualRatePct, 30);
  assert.equal(item.minPayment, 400000);
  assert.equal(C.readParams().extra, 250000);
  const other = loadInsights({ uid: 'u2', storage: Object.fromEntries(storage._map) });
  assert.equal(other.sandbox.mkDebtCalc.readParams().extra, undefined, 'akun lain tidak mewarisi');
  assert.equal(C.sanitizeParams({ extra: -5, debts: { x: { annualRatePct: 999, minPayment: 'abc' } } }).debts.x.annualRatePct, 100);
});

test('G8-6 "Lunas bulan X" snowball/avalanche berlabel estimasi + teks lewat I18N', () => {
  const { sandbox } = loadInsights({});
  const C = sandbox.mkDebtCalc;
  assert.equal(C.payoffMonthLabel('2026-12-15', 3), 'Mar 2027');
  assert.equal(loadInsights({ lang: 'en' }).sandbox.mkDebtCalc.payoffMonthLabel('2026-12-15', 14), 'Feb 2028');
  const res = C.simulate([{ name: 'A', balance: 1000000, annualRatePct: 12, minPayment: 300000 }], 0);
  assert.equal(res.snowball.months, res.avalanche.months);
  assert.ok(res.snowball.months >= 3 && res.snowball.months <= 4);
  for (const k of ['calc.title', 'calc.tab_debt', 'calc.debt_detected', 'calc.extra_label', 'calc.snowball', 'calc.avalanche', 'calc.paid_off', 'calc.estimate_note', 'calc.save_params', 'calc.rate_label', 'calc.min_label', 'calc.cap_warn', 'calc.total_paid']) {
    assert.ok(dict.id[k] && dict.en[k], 'kunci ' + k);
  }
  const debtTab = insightsJs.slice(insightsJs.indexOf('function renderDebtCalcTab'), insightsJs.indexOf('function renderCompoundCalcTab'));
  assert.doesNotMatch(debtTab, /Ekstra bayar bulanan|Hitung Ulang|Snowball \(Terkecil|Total bayar:|Terdeteksi/, 'teks tab utang lewat kamus');
  assert.ok(((insightsJs.match(/\.onclick\s*=/g) || []).length) <= 1, 'ratchet .onclick turun');
});

test('G8 baseline: berkas tes ini dikunci di guardrail-baseline.json', () => {
  const base = JSON.parse(read('tests/guardrail-baseline.json'));
  const entry = base.berkas['tests/g8-ux-cepat.test.js'];
  assert.ok(entry && entry.tests >= 20 && entry.asserts >= 100);
});
