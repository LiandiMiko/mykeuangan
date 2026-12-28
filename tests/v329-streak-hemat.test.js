// v3.29 — streak hemat (hari tanpa belanja) di kalender.
// Mengunci: fungsi murni (hari tanpa pengeluaran, streak berjalan,
// terbaik tahun ini, jumlah bulan ini), transfer/utang/penyesuaian
// bukan belanja, hari sebelum transaksi pertama tidak dihitung, hari
// ini = streak berjalan, batas tengah malam pakai tanggal LOKAL (suite
// dijalankan di TZ=UTC dan TZ=Asia/Jakarta), penanda sel tidak
// mengubah warna net (resolveDayBgClass), dan animasi hanya tanpa
// prefers-reduced-motion.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = (p) => fs.readFileSync(p, 'utf8');
const calendarSrc = read('web/ui-calendar.js');
const Core = require('../web/finance-analysis-core.js');

function fakeEl(tag) {
  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    id: '', className: '', title: '', textContent: '', _html: '', _attrs: {}, children: [],
    classList: { add() {}, toggle() {}, remove() {} },
    setAttribute(k, v) { this._attrs[k] = v; },
    addEventListener() {},
    appendChild(c) { this.children.push(c); c.parentElement = this; return c; },
    querySelector() { return null; }
  };
  return el;
}

function loadCalendar(opts = {}) {
  const grid = fakeEl('div');
  const created = [];
  const byId = { kalenderGrid: grid };
  const sandbox = {
    console,
    currentLang: 'id',
    t: (k) => (opts.dict && opts.dict[k]) || k,
    FinanceAnalysis: Core,
    DB: { currentPeriod: opts.period || '2027-01', payrollDay: 1, wallets: [], transactions: opts.transactions || [] },
    localToday: opts.today ? () => opts.today : undefined,
    formatRupiah: (n) => 'Rp' + Number(n).toLocaleString('id-ID'),
    escapeHtmlJS: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    renderHtml: (el, html) => { el._html = html; },
    getMonthName: () => 'Januari',
    matchMedia: opts.matchMedia,
    localStorage: opts.localStorage,
    document: {
      visibilityState: 'visible',
      createElement: (tag) => { const el = fakeEl(tag); created.push(el); return el; },
      getElementById: (id) => byId[id] || null
    }
  };
  if (!opts.today) delete sandbox.localToday;
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(calendarSrc, sandbox, { filename: 'ui-calendar.js' });
  return { sandbox, grid, byId, created, pure: sandbox.__mkNoSpendPure };
}

const pure = loadCalendar().pure;
const tx = (tanggal, tipe, kategori, nominal = 10000, extra = {}) => Object.assign({ tanggal, tipe, kategori, nominal }, extra);

test('v3.29 streak: hari tanpa belanja, streak berjalan, terbaik tahun ini, bulan ini', () => {
  const txs = [
    tx('2027-01-03', 'Pengeluaran', 'Makan'),        // transaksi pertama: hari belanja
    tx('2027-01-05', 'Pemasukan', 'Gaji', 5000000),  // pemasukan tidak memutus
    tx('2027-01-08', 'Pengeluaran', 'Transport'),
    tx('2027-01-12', 'Pengeluaran', 'Kopi')
  ];
  const s = pure.computeNoSpendStreak(txs, '2027-01-15');
  assert.equal(s.hasData, true);
  assert.equal(s.firstDate, '2027-01-03');
  // 4-7 (4 hari), 9-11 (3 hari), 13-15 (3 hari, termasuk hari ini).
  assert.equal(s.current, 3);
  assert.equal(s.todayRunning, true);
  assert.equal(s.todaySpent, false);
  assert.equal(s.best, 4);
  assert.equal(s.bestYear, 2027);
  assert.equal(s.monthCount, 10, '1-2 Jan tidak dihitung (sebelum transaksi pertama)');
  assert.ok(!pure.isNoSpendDate(s, '2027-01-02'), 'hari sebelum transaksi pertama bukan hari tanpa belanja');
  assert.ok(!pure.isNoSpendDate(s, '2027-01-03'));
  assert.ok(pure.isNoSpendDate(s, '2027-01-05'), 'hari pemasukan saja tetap tanpa belanja');
  assert.ok(pure.isNoSpendDate(s, '2027-01-15'));
  assert.ok(!pure.isNoSpendDate(s, '2027-01-16'), 'besok belum terjadi');
});

test('v3.29 streak: transfer antardompet, utang/piutang, penyesuaian saldo bukan belanja; valas tetap belanja', () => {
  const base = [tx('2027-01-01', 'Pemasukan', 'Gaji')];
  const notSpend = [
    tx('2027-01-02', 'Pengeluaran', 'Transfer ke BCA'),
    tx('2027-01-02', 'Pengeluaran', 'Mutasi'),
    tx('2027-01-02', 'Pengeluaran', 'Makan', 1, { isTransfer: true }),
    tx('2027-01-02', 'Pengeluaran', 'Utang Bank'),
    tx('2027-01-02', 'Pengeluaran', 'Piutang Andi'),
    tx('2027-01-02', 'Pengeluaran', 'Penyesuaian Saldo')
  ];
  for (const t of notSpend) assert.equal(pure.isSpendingTx(t), false, JSON.stringify(t));
  const s = pure.computeNoSpendStreak(base.concat(notSpend), '2027-01-03');
  assert.equal(s.current, 3, 'transfer/utang/penyesuaian tidak memutus streak');
  assert.equal(pure.isSpendingTx(tx('2027-01-02', 'Pengeluaran', 'Belanja', 10, { currency: 'USD' })), true, 'valas tetap belanja');
  assert.equal(pure.isSpendingTx(tx('2027-01-02', 'Pemasukan', 'Gaji')), false);
});

test('v3.29 streak: hari ini sudah belanja = streak 0; transaksi masa depan diabaikan', () => {
  const spentToday = pure.computeNoSpendStreak([tx('2027-01-01', 'Pemasukan', 'Gaji'), tx('2027-01-04', 'Pengeluaran', 'Makan')], '2027-01-04');
  assert.equal(spentToday.current, 0);
  assert.equal(spentToday.todaySpent, true);
  assert.equal(spentToday.todayRunning, false);
  assert.equal(spentToday.best, 3, 'streak 1-3 Jan tetap tercatat sebagai terbaik');
  const future = pure.computeNoSpendStreak([tx('2027-02-01', 'Pengeluaran', 'Makan')], '2027-01-10');
  assert.equal(future.hasData, false, 'hanya transaksi terjadwal di masa depan: belum ada yang dihitung');
  const withFuture = pure.computeNoSpendStreak([tx('2027-01-08', 'Pemasukan', 'Gaji'), tx('2027-01-11', 'Pengeluaran', 'Makan')], '2027-01-10');
  assert.equal(withFuture.current, 3, 'belanja besok tidak memutus streak hari ini');
  const empty = pure.computeNoSpendStreak([], '2027-01-10');
  assert.equal(empty.hasData, false);
  assert.equal(empty.current, 0);
});

test('v3.29 streak: terbaik tahun ini menghitung penuh streak yang menyeberang tahun baru', () => {
  const txs = [
    tx('2026-11-01', 'Pengeluaran', 'Makan'),
    // 2 Nov – 9 Des 2026: 38 hari, seluruhnya tahun lalu.
    tx('2026-12-10', 'Pengeluaran', 'Makan'),
    // 11 Des 2026 – 5 Jan 2027: 26 hari menyeberang tahun baru.
    tx('2027-01-06', 'Pengeluaran', 'Makan')
  ];
  const s = pure.computeNoSpendStreak(txs, '2027-01-09');
  assert.equal(s.best, 26, 'streak 38 hari murni tahun lalu tidak dihitung; 26 hari yang masuk 2027 dihitung penuh');
  assert.equal(s.current, 3);
  const running = pure.computeNoSpendStreak([tx('2026-12-20', 'Pengeluaran', 'Makan')], '2027-01-02');
  assert.equal(running.current, 13);
  assert.ok(running.best >= running.current, 'terbaik tidak pernah kurang dari berjalan');
});

test('v3.29 streak: batas tengah malam memakai tanggal lokal (TZ=' + (process.env.TZ || 'default') + ')', () => {
  // Komponen lokal: sama di zona mana pun.
  assert.equal(pure.noSpendLocalIso(new Date(2027, 0, 15, 23, 59, 59)), '2027-01-15');
  assert.equal(pure.noSpendLocalIso(new Date(2027, 0, 16, 0, 0, 0)), '2027-01-16');
  // Instan yang sama: 17.30 UTC = 00.30 WIB keesokan harinya.
  const instant = new Date(Date.UTC(2027, 0, 15, 17, 30, 0));
  const offsetMin = -instant.getTimezoneOffset();
  const expected = offsetMin >= 7 * 60 ? '2027-01-16' : '2027-01-15';
  assert.equal(pure.noSpendLocalIso(instant), expected, 'tanggal lokal, bukan toISOString (UTC)');
  if (process.env.TZ === 'Asia/Jakarta') assert.equal(pure.noSpendLocalIso(instant), '2027-01-16');
  if (process.env.TZ === 'UTC') assert.equal(pure.noSpendLocalIso(instant), '2027-01-15');

  const txs = [tx('2027-01-10', 'Pengeluaran', 'Makan')];
  const before = pure.computeNoSpendStreak(txs, pure.noSpendLocalIso(new Date(2027, 0, 15, 23, 59, 59)));
  const after = pure.computeNoSpendStreak(txs, pure.noSpendLocalIso(new Date(2027, 0, 16, 0, 0, 0)));
  assert.equal(before.current, 5, '11-15 Jan');
  assert.equal(after.current, 6, 'lewat tengah malam lokal streak naik satu');
  assert.equal(after.monthCount, 6);

  // Tanggal transaksi 'YYYY-MM-DD' tidak bergeser oleh zona waktu.
  const s = pure.computeNoSpendStreak([tx('2027-03-01', 'Pengeluaran', 'Makan'), tx('2027-03-31', 'Pengeluaran', 'Makan')], '2027-04-01');
  assert.equal(s.monthCount, 1, 'hanya 1 April');
  const days = [];
  for (let d = 1; d <= 31; d += 1) days.push('2027-03-' + String(d).padStart(2, '0'));
  days.push('2027-04-01', '2027-04-02');
  assert.equal(days.filter((iso) => pure.isNoSpendDate(s, iso)).length, 30, '2-30 Maret + 1 April');
});

test('v3.29 streak: transaksi bertahun 0202 (salah ketik/restore) tidak membekukan render — perulangan dibatasi', () => {
  const txs = [
    tx('0202-03-15', 'Pengeluaran', 'Makan'),
    tx('2026-12-20', 'Pengeluaran', 'Makan'),
    tx('2027-01-06', 'Pengeluaran', 'Makan')
  ];
  for (let i = 0; i < 2000; i += 1) txs.push(tx('2026-0' + (1 + (i % 9)) + '-1' + (i % 9), 'Pemasukan', 'Gaji'));
  pure.computeNoSpendStreak(txs, '2027-01-09');
  const t0 = process.hrtime.bigint();
  const s = pure.computeNoSpendStreak(txs, '2027-01-09');
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 50, `harus < 50 ms, ketemu ${ms.toFixed(1)} ms`);
  assert.equal(s.firstDate, '0202-03-15', 'transaksi pertama tetap dilaporkan apa adanya');
  assert.equal(s.current, 3, '7-9 Jan');
  assert.equal(s.best, 16, 'terbaik 2027: 21 Des 2026 – 5 Jan 2027, dihitung penuh');
  assert.equal(s.monthCount, 8, '1-5 + 7-9 Jan, tanpa 6 Jan');
  assert.ok(pure.isNoSpendDate(s, '2027-01-08'));
  assert.ok(!pure.isNoSpendDate(s, '2027-01-06'));
  assert.ok(pure.NOSPEND_MAX_LOOKBACK_DAYS >= 3650 && pure.NOSPEND_MAX_LOOKBACK_DAYS <= 3700);
  // Tidak ada daftar hari tanpa belanja yang tumbuh sejak tahun 0202.
  assert.equal(s.noSpendDates, undefined);
  assert.ok(s.spentDayNums.size <= 3);
});

test('v3.29 streak: sel kalender diberi penanda tanpa mengubah warna net (resolveDayBgClass)', () => {
  const today = pure.noSpendLocalIso(new Date());
  const [y, m] = today.split('-');
  const period = y + '-' + m;
  const first = period + '-01';
  const dict = { 'cal.aria_nospend': 'hari tanpa belanja', 'cal.aria_nospend_today': 'belum ada belanja hari ini', 'cal.aria_no_tx': 'belum ada transaksi', 'cal.aria_tx_count': '{count} transaksi', 'cal.aria_in': 'masuk {amount}', 'cal.aria_net': 'net {amount}', 'cal.aria_open': 'Lihat atau tambah transaksi {date}' };
  const txs = [tx(first, 'Pengeluaran', 'Makan'), tx(today === first ? first : today, 'Pemasukan', 'Gaji', 250000)];
  const { sandbox, grid } = loadCalendar({ today, transactions: txs, dict, period });
  sandbox.kalenderYear = Number(y);
  sandbox.kalenderMonth = Number(m);
  sandbox.renderKalender();
  const cells = grid.children.filter((c) => c._attrs && c._attrs['aria-label']);
  const firstCell = cells[0];
  assert.doesNotMatch(firstCell._html, /mk-nospend-dot/, 'hari belanja tanpa penanda');
  const todayCell = cells[Number(today.slice(8, 10)) - 1];
  if (today !== first) {
    assert.match(todayCell._html, /mk-nospend-dot[^"]*ring-1 ring-emerald-700/, 'hari ini: cincin (belum selesai)');
    assert.match(todayCell._attrs['aria-label'], /belum ada belanja hari ini/);
    // Latar tetap dari resolveDayBgClass (net pemasukan = emerald).
    assert.ok(todayCell.className.includes(pure.resolveDayBgClass(true, 'all', 250000)), 'latar net tidak berubah');
  }
  assert.equal(pure.resolveDayBgClass(false, 'all', 0), 'bg-white dark:bg-slate-900');
  assert.equal(pure.resolveDayBgClass(true, 'all', 1), 'bg-emerald-50/70 dark:bg-emerald-500/10');
  assert.equal(pure.resolveDayBgClass(true, 'all', -1), 'bg-rose-50/70 dark:bg-rose-500/10');
  assert.equal(pure.resolveDayBgClass(true, 'out', 5), 'bg-rose-50/70 dark:bg-rose-500/10');
  for (const c of cells) {
    if (/mk-nospend-dot/.test(c._html)) assert.match(c._attrs['aria-label'], /hari tanpa belanja|belum ada belanja hari ini/);
  }
});

function chipHarness(opts) {
  const today = '2027-01-15';
  const animateCalls = [];
  const flame = { animate: (k, o) => { animateCalls.push([k, o]); return {}; } };
  const store = new Map(Object.entries(opts.storage || {}));
  const h = loadCalendar({
    today,
    period: '2027-01',
    dict: { 'streak.chip': '{count} hari tanpa belanja', 'streak.best': 'Terbaik {year}: {count} hari', 'streak.month': 'Bulan ini: {count} hari', 'streak.today_running': 'Termasuk hari ini (hari ini belum selesai).', 'streak.today_spent': 'Hari ini sudah ada pengeluaran.' },
    transactions: opts.transactions,
    matchMedia: (q) => ({ matches: Boolean(opts.reduce) && /reduce/.test(q) }),
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) }
  });
  const weekdayRow = fakeEl('div');
  const host = { insertBefore: (el, ref) => { h.byId[el.id] = el; el.querySelector = () => flame; el._ref = ref; } };
  h.grid.parentElement = host;
  h.grid.previousElementSibling = weekdayRow;
  h.sandbox.kalenderYear = 2027;
  h.sandbox.kalenderMonth = 1;
  h.sandbox.renderKalender();
  return { box: h.byId.kalenderStreak, animateCalls, store, weekdayRow };
}

test('v3.29 streak: kartu ringkas di atas kalender (🔥 N hari, terbaik, bulan ini, hari ini belum selesai)', () => {
  const { box, weekdayRow } = chipHarness({ transactions: [tx('2027-01-10', 'Pengeluaran', 'Makan')] });
  assert.ok(box, 'kartu dibuat');
  assert.equal(box._ref, weekdayRow, 'disisipkan sebelum baris nama hari (di atas grid)');
  assert.match(box._html, /🔥/);
  assert.match(box._html, /5 hari tanpa belanja/);
  assert.match(box._html, /Terbaik 2027: 5 hari/);
  assert.match(box._html, /Bulan ini: 5 hari/);
  assert.match(box._html, /hari ini belum selesai/);
  const spent = chipHarness({ transactions: [tx('2027-01-10', 'Pengeluaran', 'Makan'), tx('2027-01-15', 'Pengeluaran', 'Makan')] });
  assert.match(spent.box._html, /0 hari tanpa belanja/);
  assert.match(spent.box._html, /sudah ada pengeluaran/);
  const none = chipHarness({ transactions: [] });
  assert.equal(none.box.className, 'hide', 'tanpa transaksi kartu disembunyikan');
});

test('v3.29 streak: animasi naik hanya tanpa prefers-reduced-motion dan hanya saat streak bertambah', () => {
  const txs = [tx('2027-01-10', 'Pengeluaran', 'Makan')];
  const grew = chipHarness({ transactions: txs, storage: { mk_nospend_seen_v1: JSON.stringify({ current: 4, today: '2027-01-14' }) } });
  assert.equal(grew.animateCalls.length, 1, 'streak 4 -> 5: animasi sekali');
  assert.match(JSON.stringify(grew.animateCalls[0][0]), /scale/);
  assert.equal(JSON.parse(grew.store.get('mk_nospend_seen_v1')).current, 5);
  const reduced = chipHarness({ reduce: true, transactions: txs, storage: { mk_nospend_seen_v1: JSON.stringify({ current: 4 }) } });
  assert.equal(reduced.animateCalls.length, 0, 'prefers-reduced-motion: tanpa animasi');
  const same = chipHarness({ transactions: txs, storage: { mk_nospend_seen_v1: JSON.stringify({ current: 5 }) } });
  assert.equal(same.animateCalls.length, 0, 'tidak naik: tidak beranimasi');
  const firstSeen = chipHarness({ transactions: txs });
  assert.equal(firstSeen.animateCalls.length, 0, 'tampilan pertama tidak beranimasi');
});

test('v3.29 streak: wiring — logika ringan tetap di ui-calendar.js, i18n ID/EN lengkap', () => {
  assert.match(calendarSrc, /function computeNoSpendStreak\(transactions, todayIso\)/);
  assert.match(calendarSrc, /typeof localToday === 'function' \? localToday\(\) : noSpendLocalIso\(new Date\(\)\)/);
  const streakCode = calendarSrc.slice(calendarSrc.indexOf('STREAK HEMAT'), calendarSrc.indexOf('function aggregateCalendarTransactions'))
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(streakCode.slice(streakCode.indexOf('const NOSPEND_DAY_MS')), /toISOString/, 'streak tidak memakai toISOString (UTC)');
  assert.match(calendarSrc, /prefers-reduced-motion: reduce/);
  const i18n = read('src/i18n.html');
  for (const key of ['streak.chip', 'streak.best', 'streak.month', 'streak.today_running', 'streak.today_spent', 'cal.aria_nospend', 'cal.aria_nospend_today']) {
    assert.equal((i18n.match(new RegExp(`'${key.replace('.', '\\.')}':`, 'g')) || []).length, 2, key + ' ada di ID dan EN');
  }
  assert.match(i18n, /'streak\.today_running': 'Termasuk hari ini \(hari ini belum selesai\)\.'/);
});
