// Langkah 9 gelombang Catat Cepat + Dipercaya: aksesibilitas.
// (a) kalender tanda +/− + aria nominal ID/EN, (b) grafik canvas
// tabel sr-only via aria-describedby, (c) hero nominal ekstrem
// tidak terpotong / salah skala / kehilangan minus.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const i18n = fs.readFileSync('src/i18n.html', 'utf8');
const chartsJs = fs.readFileSync('web/ui-feat-charts.js', 'utf8');
const assetsJs = fs.readFileSync('web/ui-assets.js', 'utf8');
const dashJs = fs.readFileSync('web/ui-dashboard.js', 'utf8');
const styles = fs.readFileSync('src/styles.html', 'utf8');

/** Nilai kunci i18n [id, en] dari kamus (urutan kemunculan). */
function i18nPair(key) {
  const re = new RegExp("'" + key.replaceAll('.', '\\.') + "': '([^']*)'", 'g');
  return [...i18n.matchAll(re)].map((m) => m[1]);
}

test('a11y: kunci aria kalender + grafik ada di ID dan EN', () => {
  const keys = [
    'cal.aria_tx_count', 'cal.aria_in', 'cal.aria_out', 'cal.aria_net',
    'cal.aria_no_tx', 'cal.aria_open',
    'chart.category_title', 'chart.category_empty', 'chart.category_top',
    'chart.cashflow_title', 'chart.cashflow_empty', 'chart.cashflow_last',
    'chart.networth_title', 'chart.networth_empty', 'chart.networth_summary',
    'chart.portfolio_title', 'chart.portfolio_empty', 'chart.portfolio_summary',
    'chart.up', 'chart.down', 'chart.flat', 'chart.others',
    'chart.income', 'chart.expense', 'chart.col_period', 'chart.col_category',
    'chart.col_amount', 'chart.col_share', 'chart.col_value', 'chart.col_net',
    'chart.first', 'chart.last', 'chart.highest', 'chart.lowest',
  ];
  for (const key of keys) {
    const pair = i18nPair(key);
    assert.equal(pair.length, 2, key + ' harus ada tepat 2x (id+en), dapat ' + pair.length);
    assert.ok(pair[0] && pair[1], key + ' tidak boleh kosong');
  }
  assert.match(i18nPair('cal.aria_in')[0], /masuk/);
  assert.match(i18nPair('cal.aria_in')[1], /^in /);
  assert.match(i18nPair('chart.category_title')[1], /chart/i);
});

// --- Kalender: render nyata dengan DOM palsu minimal -------------------------
function fakeEl() {
  return {
    className: '', title: '', _html: '', _attrs: {}, children: [],
    classList: { add() {}, toggle() {} },
    setAttribute(k, v) { this._attrs[k] = v; },
    addEventListener() {},
    appendChild(c) { this.children.push(c); return c; },
  };
}

function renderCalendar(lang) {
  const dict = {};
  for (const key of ['cal.aria_tx_count', 'cal.aria_in', 'cal.aria_out', 'cal.aria_net', 'cal.aria_no_tx', 'cal.aria_open', 'cal.siklus']) {
    dict[key] = i18nPair(key)[lang === 'en' ? 1 : 0];
  }
  const grid = fakeEl();
  const sandbox = {
    console,
    currentLang: lang,
    t: (k) => dict[k] || k,
    DB: {
      currentPeriod: '2026-12', payrollDay: 1, wallets: [],
      transactions: [
        { tanggal: '2026-12-10', tipe: 'Pemasukan', nominal: 250000, kategori: 'Gaji' },
        { tanggal: '2026-12-10', tipe: 'Pengeluaran', nominal: 100000, kategori: 'Makan' },
      ],
    },
    formatRupiah: (n) => 'Rp' + Number(n).toLocaleString('id-ID'),
    escapeHtmlJS: (s) => String(s),
    renderHtml: (el, html) => { el._html = html; },
    getMonthName: () => 'Desember',
    document: {
      createElement: () => fakeEl(),
      getElementById: (id) => (id === 'kalenderGrid' ? grid : null),
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/ui-calendar.js', 'utf8'), sandbox);
  sandbox.kalenderYear = 2026;
  sandbox.kalenderMonth = 12;
  sandbox.renderKalender();
  return { sandbox, cells: grid.children };
}

test('a11y kalender: tanda +/− tampil dan aria memuat nominal (ID)', () => {
  const { cells } = renderCalendar('id');
  const day10 = cells.find((c) => (c._attrs['aria-label'] || '').includes('10 Desember 2026'));
  assert.ok(day10, 'sel 10 Des harus ada');
  assert.match(day10._html, />\+250rb</, 'masuk bertanda +');
  assert.match(day10._html, />−100rb</, 'keluar bertanda −');
  assert.match(day10._html, />\+150rb</, 'net bertanda +');
  const aria = day10._attrs['aria-label'];
  assert.match(aria, /2 transaksi/);
  assert.match(aria, /masuk Rp250\.000/);
  assert.match(aria, /keluar Rp100\.000/);
  assert.match(aria, /net \+Rp150\.000/);
  assert.equal(day10.title, aria);
  // Hari kosong: aria menjelaskan + cara menambah, bahasa aktif.
  const empty = cells.find((c) => (c._attrs['aria-label'] || '').includes('belum ada transaksi'));
  assert.ok(empty);
  assert.match(empty._attrs['aria-label'], /Lihat atau tambah transaksi/);
});

test('a11y kalender: aria nominal bahasa Inggris saat lang=en', () => {
  const { cells } = renderCalendar('en');
  const day10 = cells.find((c) => (c._attrs['aria-label'] || '').includes('December 10, 2026'));
  assert.ok(day10, 'sel 10 Dec harus ada');
  assert.match(day10._attrs['aria-label'], /2 transactions/);
  assert.match(day10._attrs['aria-label'], /in Rp250\.000/);
  assert.match(day10._attrs['aria-label'], /out Rp100\.000/);
});

test('a11y hero: formatShortIDR skala ekstrem benar, keluaran lama utuh', () => {
  const { sandbox } = renderCalendar('id');
  const f = sandbox.formatShortIDR;
  assert.equal(f(250000), '250rb');
  assert.equal(f(1500000), '1.5jt');
  assert.equal(f(2500000000), '2.5M');
  assert.equal(f(999999999999), '1T'); // dulu "1000M"
  assert.equal(f(1500000000000), '1.5T');
  assert.equal(f(999999999999999), '1KT');
  assert.equal(f(999950000), '1M'); // promosi pembulatan, bukan 1000jt
  assert.ok(f(123456789012345).length <= 6, 'bentuk singkat tetap pendek: ' + f(123456789012345));
});

test('a11y hero: minus bentuk singkat + kelas anti-terpotong terpasang', () => {
  assert.match(dashJs, /\(sign \|\| \(Number\(n\) < 0 \? '-' : ''\)\) \+ 'Rp' \+ formatShortIDR\(n\)/);
  assert.match(dashJs, /\(lastNetWorth < 0 \? '-' : ''\) \+ 'Rp' \+ formatShortIDR\(lastNetWorth\)/);
  assert.match(dashJs, /classList\.toggle\('mk-hero-value-long', text\.length > 16\)/);
  assert.match(styles, /#dash-total-aset\.mk-hero-value\.mk-hero-value-long \{[^}]*white-space: normal;[^}]*overflow-wrap: anywhere;/s);
});

// --- Grafik: helper tabel sr-only -------------------------------------------
class FakeNode {
  constructor(tag) {
    this.tagName = tag; this.children = []; this._text = ''; this.attrs = {};
    this.parentNode = null; this.nextSibling = null; this.id = ''; this.className = '';
  }
  set textContent(v) { this._text = String(v); if (v === '') this.children = []; }
  get textContent() {
    return this._text + this.children.map((c) => c.textContent).join(' ');
  }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  insertBefore(node, _ref) { node.parentNode = this; this.children.push(node); return node; }
  setAttribute(k, v) { this.attrs[k] = v; }
}

test('a11y grafik: tabel sr-only terhubung aria-describedby, isi nilai kunci', () => {
  const registry = new Map();
  const sandbox = {
    console,
    t: (k) => k,
    formatRupiah: (n) => 'Rp' + n,
    formatShortIDR: (n) => String(n),
    getMonthShort: () => 'Des',
    setTwoToneHeading() {},
    document: {
      createElement: (tag) => new FakeNode(tag),
      getElementById: (id) => registry.get(id) || null,
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(chartsJs, sandbox);
  assert.equal(typeof sandbox.setChartA11yTable, 'function');

  const parent = new FakeNode('div');
  const canvas = new FakeNode('canvas');
  canvas.id = 'budgetCashflowChart';
  parent.appendChild(canvas);
  const table = sandbox.setChartA11yTable(canvas, 'Grafik arus kas 6 bulan',
    ['Periode', 'Pemasukan', 'Pengeluaran', 'Net'],
    [['Des 26', 'Rp5.000.000', 'Rp3.000.000', '+Rp2.000.000']]);
  registry.set(table.id, table);
  assert.equal(canvas.attrs['aria-describedby'], 'budgetCashflowChart-a11y-table');
  assert.equal(table.className, 'sr-only');
  assert.match(table.textContent, /Grafik arus kas 6 bulan/);
  assert.match(table.textContent, /Des 26/);
  assert.match(table.textContent, /\+Rp2\.000\.000/);
  // Render ulang memakai tabel yang sama (tidak menumpuk).
  const again = sandbox.setChartA11yTable(canvas, 'Baru', ['A'], [['B']]);
  assert.equal(again, table);
  assert.match(table.textContent, /Baru/);
  assert.doesNotMatch(table.textContent, /Des 26/);
});

test('a11y grafik: kelima canvas memasang tabel + aria i18n', () => {
  const calls = [...chartsJs.matchAll(/setChartA11yTable\(/g)].length;
  assert.ok(calls >= 9, 'donut+arus kas+kekayaan bersih+sparkline (data+kosong), dapat ' + calls);
  assert.match(assetsJs, /root\.setChartA11yTable\(canvas, t\('chart\.portfolio_title'\)/);
  // Tidak ada lagi aria grafik hardcode Bahasa Indonesia.
  assert.doesNotMatch(chartsJs, /setAttribute\('aria-label', 'Grafik/);
  assert.doesNotMatch(assetsJs, /setAttribute\('aria-label', 'Grafik/);
});
