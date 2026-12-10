// Tambal Lag Putaran 2 langkah 5 (v3.22.2): harga emas zakat
// OTOMATIS dari CoinGecko (PAX Gold, jalur existing
// supabase-portfolio). Mengunci: konversi per troy ounce ->
// per gram eksak, cache harian tidak fetch ulang, override
// manual menang, gagal fetch = cache terakhir/manual berlabel
// jujur (tidak dikarang), dan render berulang tidak fetch
// berulang (ambil sekali saat panel dibuka).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const FinancePro = require('../web/finance-pro.js');
const uiJs = fs.readFileSync('web/ui-zakat.js', 'utf8');

test('konversi PAXG (Rp/troy ounce) ke Rp/gram eksak', () => {
  assert.equal(FinancePro.ZAKAT_GRAMS_PER_TROY_OUNCE, 31.1034768);
  // 31,1034768 gram x Rp2.000.000 = Rp62.206.953,6 per ounce.
  assert.equal(FinancePro.zakatGoldPricePerGramFromPaxg(62206953.6), 2000000);
  assert.equal(FinancePro.zakatGoldPricePerGramFromPaxg(68000000), 2186251,
    '68 jt/oz -> 2.186.251/gram dibulatkan rupiah terdekat');
  for (const bad of [0, -1, NaN, Infinity, null, undefined, 'abc']) {
    assert.equal(FinancePro.zakatGoldPricePerGramFromPaxg(bad), null,
      'harga rusak tidak dikarang: ' + bad);
  }
  // Satuan sama dengan refresh aset emas existing.
  const portfolio = fs.readFileSync('web/supabase-portfolio.js', 'utf8');
  assert.match(portfolio, /goldOz \? goldOz \/ 31\.1034768 : 0/,
    'konversi zakat = konversi aset emas existing');
  assert.match(portfolio, /core\.fetchCoinGeckoIdrPrices = fetchCoinGeckoIdrPrices/,
    'jalur CoinGecko existing diekspor untuk panel zakat');
});

test('resolve harga efektif: manual menang, otomatis cadangan, kosong = null', () => {
  assert.deepEqual(
    FinancePro.resolveZakatGoldPrice({ manualPrice: 1500000, autoPrice: 2000000 }),
    { price: 1500000, source: 'manual' });
  assert.deepEqual(
    FinancePro.resolveZakatGoldPrice({ manualPrice: null, autoPrice: 2000000 }),
    { price: 2000000, source: 'auto' });
  assert.deepEqual(
    FinancePro.resolveZakatGoldPrice({ manualPrice: 0, autoPrice: null }),
    { price: null, source: 'none' });
  assert.deepEqual(FinancePro.resolveZakatGoldPrice(), { price: null, source: 'none' });
});

test('cache segar hanya hari kalender lokal yang sama', () => {
  const now = new Date(2026, 11, 10, 20, 0).getTime();
  assert.equal(FinancePro.zakatGoldCacheFresh(new Date(2026, 11, 10, 1, 0).getTime(), now), true);
  assert.equal(FinancePro.zakatGoldCacheFresh(new Date(2026, 11, 9, 23, 59).getTime(), now), false);
  assert.equal(FinancePro.zakatGoldCacheFresh(0, now), false);
  assert.equal(FinancePro.zakatGoldCacheFresh(NaN, now), false);
});

// --- Perilaku panel (vm): fetch dihitung, HTML diperiksa ---
function loadPanel({ fetchImpl, cache }) {
  const store = new Map();
  if (cache) store.set('mk_zakat_gold_price_v1', JSON.stringify(cache));
  const els = {};
  const mkEl = () => ({
    innerHTML: '', textContent: '',
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); }
    }
  });
  const templates = {
    'zakat.step_nisab_annual': 'Nisab setahun {price} {amount}',
    'zakat.step_nisab_monthly': 'Nisab sebulan {amount}',
    'zakat.gold_auto_source': 'Otomatis CoinGecko {amount}/gram {time}',
    'zakat.gold_manual_wins': 'Manual menang, otomatis {amount}/gram {time}',
    'zakat.gold_auto_stale': 'Cache terakhir {amount}/gram {time}',
    'zakat.gold_auto_failed': 'Gagal ambil otomatis',
    'zakat.need_gold_price': 'Belum ada harga emas'
  };
  const sandbox = {
    console, setTimeout, Date, JSON, Math, Number, String, Boolean, Array, Object,
    FinancePro,
    isDataReady: true,
    DB: {
      zakatSettings: null, transactions: [], wallets: [], assets: [],
      categories: { pengeluaran: ['Zakat/Sedekah'] },
      currentPeriod: '2026-12', payrollDay: 1
    },
    document: { getElementById: (id) => (els[id] = els[id] || mkEl()) },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v))
    },
    t: (k) => templates[k] || k,
    formatRupiah: (n) => 'Rp' + Math.round(Number(n) || 0),
    formatNominalInputValue: (n) => String(Math.round(Number(n) || 0)),
    parseFormattedNominal: (v) => Number(String(v || '').replace(/[^\d]/g, '')) || 0,
    escapeHtmlJS: (v) => String(v),
    escapeAttrJS: (v) => String(v),
    renderHtml: (el, html) => { el.innerHTML = html; },
    bindNominalInputs: () => {},
    mkActionAttrs: (name) => 'data-action="' + name + '"',
    getPeriodRange: () => ({ start: '2026-12-01', end: '2026-12-31' }),
    getPeriodLabel: () => 'Des 2026',
    walletBalances: () => ({}),
    localToday: () => '2026-12-10',
    __mkSb: { fetchCoinGeckoIdrPrices: fetchImpl }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(uiJs, sandbox);
  return { sandbox, els, store };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('panel dibuka: fetch sekali, render berulang tidak fetch lagi, label sumber tampil', async () => {
  let calls = 0;
  const { sandbox, els, store } = loadPanel({
    fetchImpl: async (symbols, needGold) => {
      calls += 1;
      assert.equal(symbols.length, 0);
      assert.equal(needGold, true);
      return { PAXG: 62206953.6 }; // = Rp2.000.000/gram
    }
  });
  sandbox.renderZakatPanel();
  await tick(); await tick();
  sandbox.renderZakatPanel();
  sandbox.renderZakatPanel();
  sandbox.zakatDraftInput('basicNeeds', '1000000'); // render hasil saja
  assert.equal(calls, 1, 'satu fetch untuk banyak render');
  const html = els.zakatPanel.innerHTML;
  assert.match(html, /Otomatis CoinGecko Rp2000000\/gram/, 'label sumber + harga per gram');
  assert.match(html, /placeholder="2000000"/, 'kolom manual kosong, placeholder harga otomatis');
  assert.match(html, /Nisab setahun Rp2000000 Rp170000000/, 'nisab 85 gram x harga otomatis');
  const cached = JSON.parse(store.get('mk_zakat_gold_price_v1'));
  assert.equal(cached.price, 2000000, 'harga otomatis masuk cache harian');
  assert.ok(cached.fetchedAt > 0, 'waktu ambil tercatat');
});

test('cache hari ini: panel dibuka tanpa fetch sama sekali', async () => {
  let calls = 0;
  const { sandbox, els } = loadPanel({
    fetchImpl: async () => { calls += 1; return { PAXG: 1 }; },
    cache: { price: 2100000, fetchedAt: Date.now() }
  });
  sandbox.renderZakatPanel();
  await tick();
  assert.equal(calls, 0, 'cache segar = tidak fetch');
  assert.match(els.zakatPanel.innerHTML, /Otomatis CoinGecko Rp2100000\/gram/);
});

test('override manual menang atas otomatis; dikosongkan kembali otomatis', async () => {
  const { sandbox, els } = loadPanel({
    fetchImpl: async () => ({ PAXG: 62206953.6 })
  });
  sandbox.renderZakatPanel();
  await tick(); await tick();
  sandbox.zakatDraftInput('goldPricePerGram', '1500000');
  sandbox.renderZakatPanel();
  let html = els.zakatPanel.innerHTML;
  assert.match(html, /Manual menang, otomatis Rp2000000\/gram/, 'label jujur manual vs otomatis');
  assert.match(html, /Nisab setahun Rp1500000 Rp127500000/, 'nisab memakai harga manual');
  assert.match(html, /data-action="useAutoZakatGoldPrice"/, 'tombol pakai otomatis tersedia');
  sandbox.useAutoZakatGoldPrice();
  html = els.zakatPanel.innerHTML;
  assert.match(html, /Nisab setahun Rp2000000 Rp170000000/, 'kembali ke harga otomatis');
});

test('gagal fetch tanpa cache: label jujur, hasil tidak dikarang, tidak retry tiap render', async () => {
  let calls = 0;
  const { sandbox, els } = loadPanel({
    fetchImpl: async () => { calls += 1; throw new Error('offline'); }
  });
  sandbox.renderZakatPanel();
  await tick(); await tick();
  sandbox.renderZakatPanel();
  sandbox.renderZakatPanel();
  assert.equal(calls, 1, 'gagal pun tidak fetch tiap render');
  const html = els.zakatPanel.innerHTML;
  assert.match(html, /Gagal ambil otomatis/, 'label gagal tampil');
  assert.match(html, /Belum ada harga emas/, 'hasil minta harga, tidak dikarang');
  assert.match(html, /data-action="retryZakatGoldPrice"/, 'tombol coba lagi tersedia');
  // Isi manual sesudah gagal: hitungan jalan dengan harga manual.
  sandbox.zakatDraftInput('goldPricePerGram', '1400000');
  assert.match(els.zakatIncomeResult.innerHTML, /Nisab setahun Rp1400000 Rp119000000/);
});

test('gagal fetch dengan cache kemarin: harga terakhir dipakai berlabel basi', async () => {
  const yesterday = Date.now() - 24 * 60 * 60 * 1000;
  const { sandbox, els } = loadPanel({
    fetchImpl: async () => { throw new Error('offline'); },
    cache: { price: 1900000, fetchedAt: yesterday }
  });
  sandbox.renderZakatPanel();
  await tick(); await tick();
  const html = els.zakatPanel.innerHTML;
  assert.match(html, /Cache terakhir Rp1900000\/gram/, 'label harga terakhir + waktu');
  assert.match(html, /Nisab setahun Rp1900000 Rp161500000/, 'nisab dari harga cache terakhir');
});

test('fetch hanya dari jalur panel dibuka, bukan compute/render hasil', () => {
  const ensureBody = uiJs.slice(uiJs.indexOf('function ensureAutoGoldPrice'),
    uiJs.indexOf('function retryZakatGoldPrice'));
  assert.match(ensureBody, /root\.__mkSb && root\.__mkSb\.fetchCoinGeckoIdrPrices/);
  assert.match(ensureBody, /autoGoldAttempted/, 'penjaga sekali per sesi');
  const computeBody = uiJs.slice(uiJs.indexOf('function computeAll'),
    uiJs.indexOf('function stepRow'));
  assert.ok(!/fetchCoinGecko|ensureAutoGoldPrice/.test(computeBody),
    'computeAll tidak fetch');
  const refreshBody = uiJs.slice(uiJs.indexOf('function refreshResults'),
    uiJs.indexOf('function parseGramsInput'));
  assert.ok(!/fetchCoinGecko|ensureAutoGoldPrice/.test(refreshBody),
    'refresh hasil (tiap ketik) tidak fetch');
  assert.match(uiJs, /zakat\.disclaimer/, 'disclaimer bukan fatwa tetap');
});
