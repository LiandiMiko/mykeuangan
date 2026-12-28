// v3.29 — Amplop Ramadan & Lebaran (template anggaran musiman).
// Mengunci: tanggal 1 Ramadan / 1 Syawal (Intl islamic-umalqura +
// cadangan tabular, bebas zona waktu), periode budget sama dengan
// cycleFor server, kalkulasi zakat fitrah + usulan amplop + rencana
// tulis, progres musim (1 Ramadan s.d. Lebaran +7), gerbang proxy
// malas, dan bahwa modul tidak pernah mencatat transaksi.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = (p) => fs.readFileSync(p, 'utf8');
const A = require('../web/ui-amplop-ramadan.js');
const moduleSrc = read('web/ui-amplop-ramadan.js');
const lazySrc = read('web/lazy-modules.js');

// Pembacaan Hijriah independen dari modul (untuk verifikasi silang).
const hijriFmt = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' });
function hijriOf(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const parts = hijriFmt.formatToParts(new Date(Date.UTC(y, m - 1, d, 12)));
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  return { year: get('year'), month: get('month'), day: get('day') };
}

test('v3.29 amplop: tanggal 1 Ramadan dan 1 Syawal berikutnya via Intl islamic-umalqura (TZ=' + (process.env.TZ || 'default') + ')', () => {
  assert.equal(hijriFmt.resolvedOptions().calendar, 'islamic-umalqura', 'Node ini harus full-ICU');
  const s = A.computeRamadanSeason('2026-12-28');
  assert.equal(s.hijriYear, 1448);
  assert.equal(s.ramadanStart, '2027-02-08');
  assert.equal(s.syawalStart, '2027-03-09');
  assert.equal(s.windowEnd, '2027-03-16', 'Lebaran +7');
  assert.equal(s.source, 'umalqura');
  assert.equal(s.inSeason, false);
  // Verifikasi silang: hari ke-1 bulan 9 / 10, hari sebelumnya bukan.
  assert.deepEqual(hijriOf(s.ramadanStart), { year: 1448, month: 9, day: 1 });
  assert.equal(hijriOf(A.addDaysIso(s.ramadanStart, -1)).month, 8);
  assert.deepEqual(hijriOf(s.syawalStart), { year: 1448, month: 10, day: 1 });
  assert.equal(hijriOf(A.addDaysIso(s.syawalStart, -1)).month, 9);
  // Sedang berjalan + batas rentang (H+7 masih musim ini, H+8 musim depan).
  assert.equal(A.computeRamadanSeason('2027-02-20').inSeason, true);
  assert.equal(A.computeRamadanSeason('2027-03-16').hijriYear, 1448);
  const next = A.computeRamadanSeason('2027-03-17');
  assert.equal(next.hijriYear, 1449);
  assert.equal(next.ramadanStart, '2028-01-28');
  assert.equal(next.syawalStart, '2028-02-26');
  assert.equal(A.computeRamadanSeason('2026-02-01').ramadanStart, '2026-02-18', '1447 H');
  assert.equal(A.computeRamadanSeason('bukan-tanggal'), null);
});

test('v3.29 amplop: cadangan aman bila kalender islamic-umalqura tidak didukung', () => {
  const tabular = A.computeRamadanSeason('2026-12-28', { reader: null });
  assert.equal(tabular.source, 'tabular');
  assert.equal(tabular.ramadanStart, '2027-02-08');
  assert.equal(tabular.syawalStart, '2027-03-10', 'tabular meleset sehari dari Umm al-Qura — tetap perkiraan');
  // Intl tanpa DateTimeFormat / kalender jatuh ke gregory / Intl melempar.
  assert.equal(A.createUmmAlQuraReader({}), null);
  const gregoryOnly = { DateTimeFormat: function () { return { resolvedOptions: () => ({ calendar: 'gregory' }), formatToParts: () => [] }; } };
  assert.equal(A.createUmmAlQuraReader(gregoryOnly), null);
  const throwing = { DateTimeFormat: function () { throw new RangeError('Invalid calendar'); } };
  assert.equal(A.createUmmAlQuraReader(throwing), null);
  assert.equal(A.computeRamadanSeason('2026-12-28', { intl: throwing }).source, 'tabular');
  const garbage = { DateTimeFormat: function () { return { resolvedOptions: () => ({ calendar: 'islamic-umalqura' }), formatToParts: () => [{ type: 'year', value: 'x' }] }; } };
  assert.equal(A.createUmmAlQuraReader(garbage), null, 'keluaran tidak masuk akal = cadangan');
  // Tabular vs Umm al-Qura: selisih paling banyak 1 hari 1440–1460 H.
  const reader = A.createUmmAlQuraReader();
  for (let y = 1440; y <= 1460; y += 1) {
    const u = A.seasonForHijriYear(y, reader);
    const tb = A.seasonForHijriYear(y, null);
    assert.equal(u.source, 'umalqura', String(y));
    assert.ok(Math.abs(A.isoToDayNum(u.ramadanStart) - A.isoToDayNum(tb.ramadanStart)) <= 1, y + ' Ramadan');
    assert.ok(Math.abs(A.isoToDayNum(u.syawalStart) - A.isoToDayNum(tb.syawalStart)) <= 1, y + ' Syawal');
    const len = A.isoToDayNum(u.syawalStart) - A.isoToDayNum(u.ramadanStart);
    assert.ok(len === 29 || len === 30, y + ' Ramadan 29/30 hari');
  }
  assert.deepEqual(A.tabularHijriFromDayNum(A.isoToDayNum('2027-02-08')), { year: 1448, month: 9, day: 1 });
});

test('v3.29 amplop: tanggal bisa diedit (override tahun Hijriah yang sama saja)', () => {
  const s = A.computeRamadanSeason('2026-12-28');
  const edited = A.applySeasonOverride(s, { hijriYear: 1448, ramadanStart: '2027-02-09', syawalStart: '2027-03-10' });
  assert.equal(edited.source, 'user');
  assert.equal(edited.ramadanStart, '2027-02-09');
  assert.equal(edited.windowEnd, '2027-03-17');
  assert.equal(A.applySeasonOverride(s, { hijriYear: 1447, ramadanStart: '2027-02-09', syawalStart: '2027-03-10' }), s, 'tahun lain diabaikan');
  assert.equal(A.applySeasonOverride(s, { hijriYear: 1448, ramadanStart: '2027-02-09', syawalStart: '2027-02-20' }), s, 'rentang mustahil diabaikan');
  assert.equal(A.validSeasonDates('2027-02-08', '2027-03-09'), true);
  assert.equal(A.validSeasonDates('2027-02-08', '2027-02-30'), false);
});

test('v3.29 amplop: periode budget = cycleFor server (payrollDay), bawaan periode H-1 Lebaran', () => {
  const core = read('web/supabase-core.js');
  const src = core.match(/function cycleFor\(tanggal, payrollDay\) \{[\s\S]*?\n  \}/)[0];
  const sb = { pad: (n) => String(n).padStart(2, '0') };
  vm.createContext(sb);
  vm.runInContext(src, sb);
  for (const pd of [1, 5, 25, 28]) {
    for (const d of ['2027-01-31', '2027-02-08', '2027-02-24', '2027-02-25', '2027-03-08', '2027-12-28', '2027-12-31']) {
      assert.equal(A.periodForDate(d, pd), sb.cycleFor(d, pd), `${d} pd=${pd}`);
    }
  }
  const s = A.computeRamadanSeason('2026-12-28');
  assert.deepEqual(A.seasonPeriods(s, 1), ['2027-02', '2027-03']);
  assert.deepEqual(A.seasonPeriods(s, 25), ['2027-02', '2027-03']);
  assert.equal(A.defaultSeasonPeriod(s, 1), '2027-03', 'malam takbiran 8 Mar');
  assert.equal(A.defaultSeasonPeriod(s, 5), '2027-04', 'gajian tgl 5: 8 Mar masuk siklus April');
});

test('v3.29 amplop: zakat fitrah = jiwa × tarif, input divalidasi', () => {
  assert.equal(A.FITRAH_DEFAULT_PER_JIWA, 50000);
  assert.deepEqual(A.computeZakatFitrah(4, 50000), { ok: true, jiwa: 4, tarif: 50000, total: 200000 });
  assert.equal(A.computeZakatFitrah(3, 47500.4).total, 142500);
  for (const [j, r] of [[0, 50000], [51, 50000], [2.5, 50000], [NaN, 50000], [2, 0], [2, -5], [2, 2000000], [2, NaN]]) {
    assert.equal(A.computeZakatFitrah(j, r).ok, false, `${j} × ${r}`);
  }
  assert.ok(read('src/i18n.html').includes('Sesuaikan dengan ketetapan BAZNAS daerahmu'), 'label tarif bawaan');
});

test('v3.29 amplop: usulan = budget periode > belanja Ramadan lalu > bawaan; THR musim lalu sebagai info', () => {
  const prev = A.seasonForHijriYear(1447, A.createUmmAlQuraReader());
  const rows = A.buildAmplopSuggestions({
    period: '2027-03',
    categories: { pengeluaran: ['Makan', 'mudik', 'Hampers/Parcel'] },
    budgets: [{ kategori: 'Hampers/Parcel', bulan: '2027-03', jumlah: 800000 }, { kategori: 'Baju Lebaran', bulan: '2027-02', jumlah: 999 }],
    wallets: [{ id: 'usd', currency: 'USD' }],
    previousSeason: prev,
    transactions: [
      { tanggal: '2026-03-10', tipe: 'Pengeluaran', kategori: 'Mudik', nominal: 1234000 },
      { tanggal: '2026-03-15', tipe: 'Pengeluaran', kategori: 'Takjil & Bukber', nominal: 90000, walletId: 'usd' },
      { tanggal: '2026-01-10', tipe: 'Pengeluaran', kategori: 'Baju Lebaran', nominal: 400000 },
      { tanggal: '2026-03-18', tipe: 'Pemasukan', kategori: 'Gaji', keterangan: 'THR 2026', nominal: 7000000 }
    ]
  });
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.deepEqual(rows.map((r) => r.key), A.AMPLOP_DEFS.map((d) => d.key));
  assert.equal(by.mudik.category, 'mudik', 'kategori yang sudah ada dipakai apa adanya');
  assert.equal(by.mudik.categoryExists, true);
  assert.equal(by.mudik.source, 'last_year');
  assert.equal(by.mudik.amount, 1250000, 'dibulatkan ke atas Rp 50.000');
  assert.equal(by.hampers.source, 'budget');
  assert.equal(by.hampers.amount, 800000);
  assert.equal(by.takjil.source, 'default', 'belanja valas tidak masuk usulan rupiah');
  assert.equal(by.baju.source, 'default', 'belanja di luar musim / budget periode lain tidak dipakai');
  assert.equal(by.baju.categoryExists, false);
  assert.equal(A.lastThrIncome([{ tanggal: '2026-03-18', tipe: 'Pemasukan', kategori: 'Gaji', keterangan: 'THR 2026', nominal: 7000000 }, { tanggal: '2026-03-18', tipe: 'Pemasukan', kategori: 'Gaji', nominal: 9000000 }], [], prev), 7000000);
});

test('v3.29 amplop: rencana tulis hanya dari amplop tercentang bernominal; nilai lama dari periode yang DITULIS', () => {
  const ctx = {
    budgets: [
      { id: 'b1', kategori: 'Mudik', bulan: '2027-03', jumlah: 500000, version: 4 },
      { id: 'b2', kategori: 'Mudik', bulan: '2027-02', jumlah: 300000, version: 1 }
    ],
    categories: { pengeluaran: ['mudik'] },
    periods: ['2027-02', '2027-03']
  };
  const plan = A.buildAmplopPlan([
    // budgetAmount basi di baris (999) tidak dipercaya.
    { key: 'zakat_fitrah', category: 'Zakat Fitrah', checked: true, amount: 200000, categoryExists: false, budgetAmount: 999 },
    { key: 'mudik', category: 'mudik', checked: true, amount: 1500000, categoryExists: true, budgetAmount: null },
    { key: 'baju', category: 'Baju Lebaran', checked: false, amount: 750000, categoryExists: false },
    { key: 'angpao', category: 'Angpao/Salam Tempel', checked: true, amount: 0, categoryExists: false },
    { key: 'takjil', category: 'Takjil & Bukber', checked: true, amount: -5, categoryExists: false }
  ], '2027-03', ctx);
  assert.equal(plan.period, '2027-03');
  assert.deepEqual(plan.items.map((it) => [it.category, it.amount, it.createCategory, it.previousAmount, it.previousVersion]), [
    ['Zakat Fitrah', 200000, true, null, null],
    ['mudik', 1500000, false, 500000, 4]
  ]);
  assert.deepEqual(plan.items[1].otherPeriods, [{ period: '2027-02', amount: 300000 }], 'amplop kategori sama di periode musim lain dilaporkan');
  assert.equal(plan.items[1].base.id, 'b1');
  assert.equal(plan.total, 1700000);
  // Penjaga sesaat sebelum tulis.
  assert.equal(A.planItemStillMatches(plan.items[1], ctx.budgets, '2027-03'), true);
  assert.equal(A.planItemStillMatches(plan.items[1], [{ kategori: 'Mudik', bulan: '2027-03', jumlah: 700000 }], '2027-03'), false, 'nominal berubah sesudah tinjau');
  assert.equal(A.planItemStillMatches(plan.items[0], [{ kategori: 'Zakat Fitrah', bulan: '2027-03', jumlah: 1 }], '2027-03'), false, 'tadinya baru, kini sudah ada');
});

test('v3.29 amplop: ganti periode menghitung ulang usulan (budget lama, sumber, nominal) ke dua arah', () => {
  const budgets = [{ kategori: 'Mudik', bulan: '2027-02', jumlah: 3000000, version: 4 }];
  const base = { categories: { pengeluaran: ['Mudik'] }, budgets, transactions: [], wallets: [] };
  const march = A.buildAmplopSuggestions(Object.assign({ period: '2027-03' }, base)).map((r) => Object.assign(r, { checked: true }));
  const mudikMarch = march.find((r) => r.key === 'mudik');
  assert.deepEqual([mudikMarch.budgetAmount, mudikMarch.source, mudikMarch.amount], [null, 'default', 1500000]);
  // Maret -> Februari: budget Rp 3 jt terdeteksi, nominal usulan ikut.
  const feb = A.rebaseAmplopRows(march, A.buildAmplopSuggestions(Object.assign({ period: '2027-02' }, base)));
  const mudikFeb = feb.find((r) => r.key === 'mudik');
  assert.deepEqual([mudikFeb.budgetAmount, mudikFeb.source, mudikFeb.amount, mudikFeb.period], [3000000, 'budget', 3000000, '2027-02']);
  // Februari -> Maret: kembali "baru" dengan usulan bawaan.
  const back = A.rebaseAmplopRows(feb, A.buildAmplopSuggestions(Object.assign({ period: '2027-03' }, base)));
  const mudikBack = back.find((r) => r.key === 'mudik');
  assert.deepEqual([mudikBack.budgetAmount, mudikBack.source, mudikBack.amount], [null, 'default', 1500000]);
  // Nominal yang diketik pengguna + centang dipertahankan.
  const typed = march.map((r) => (r.key === 'mudik' ? Object.assign({}, r, { amount: 2000000, checked: false }) : r));
  const kept = A.rebaseAmplopRows(typed, A.buildAmplopSuggestions(Object.assign({ period: '2027-02' }, base))).find((r) => r.key === 'mudik');
  assert.deepEqual([kept.amount, kept.edited, kept.checked, kept.budgetAmount], [2000000, true, false, 3000000]);
});

function i18nDict() {
  const html = read('src/i18n.html');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  return vm.runInNewContext(`${script}\n({ id: I18N.id });`, {
    localStorage: { getItem: () => 'id', setItem: () => {} },
    document: { addEventListener: () => {}, querySelectorAll: () => [] },
    window: {}
  }).id;
}
const DICT_ID = i18nDict();

// Jalankan sheet sungguhan (vm + DOM palsu): Swal.fire pertama =
// sheet (langkah pengguna dijalankan), kedua = layar tinjau (dikonfirmasi).
async function runSheetFlow({ budgets, payrollDay, steps }) {
  const calls = [];
  const els = new Map();
  const el = (id) => {
    if (!els.has(id)) els.set(id, { id, value: '', checked: false, textContent: '', classList: { add() {}, remove() {}, toggle() {} } });
    return els.get(id);
  };
  const fires = [];
  const DB = { payrollDay, budgets: budgets.map((b) => Object.assign({}, b)), categories: { pengeluaran: ['Makan', 'Mudik'] }, transactions: [], wallets: [] };
  const sandbox = {
    console, DB,
    t: (k) => DICT_ID[k] || k,
    formatRupiah: (n) => 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID') + ',00',
    escapeHtmlJS: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    mkActionAttrs: () => '',
    formatNominalInputValue: (v) => (v === '' || v == null ? '' : Math.round(Number(v)).toLocaleString('id-ID')),
    parseFormattedNominal: (v) => Number(String(v).replace(/\./g, '')),
    bindNominalInputs() {},
    renderSelectOptions: (sel, items, _label, selected) => { sel.options = items.map((i) => i.value); sel.value = selected; },
    getPeriodLabel: (p) => p,
    localToday: () => '2026-12-28',
    getSwalClass: () => '',
    localStorage: { getItem: () => null, setItem() {} },
    callServer: async (op, ...args) => {
      calls.push([op, args.map((a) => (a && typeof a === 'object' ? JSON.parse(JSON.stringify(a)) : a))]);
      if (op === 'api_saveBudget') return { budgets: DB.budgets };
      if (op === 'api_addCategory') return { categories: DB.categories };
      return {};
    },
    refreshFromServer: async () => {},
    showActionError: (e) => { throw e; },
    document: { getElementById: el },
    Swal: {
      fire: async (opts) => {
        fires.push(opts);
        if (fires.length === 1) {
          for (const m of opts.html.matchAll(/id="(amplop[^"]+)"([^>]*)>/g)) {
            const e = el(m[1]);
            const v = /value="([^"]*)"/.exec(m[2]);
            if (v) e.value = v[1];
            e.checked = /\schecked(\s|$)/.test(m[2]);
          }
          opts.didOpen();
          steps(el, () => sandbox.amplopSheetSync());
          return { isConfirmed: true, value: opts.preConfirm() };
        }
        if (fires.length === 2) return { isConfirmed: true, isDenied: false };
        return {};
      },
      showLoading() {},
      showValidationMessage(m) { throw new Error('validasi: ' + m); }
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(moduleSrc, sandbox, { filename: 'ui-amplop-ramadan.js' });
  await sandbox.openAmplopRamadan();
  const saves = calls.filter((c) => c[0] === 'api_saveBudget').map((c) => c[1]);
  return { review: fires[1].html, saves, el };
}
const reviewRow = (html, name) => {
  const li = html.split('<li').find((part) => part.includes('>' + name + '<'));
  return li ? li.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '';
};

test('v3.29 amplop: layar tinjau + simpan mengikuti periode yang dipilih (Maret -> Februari, budget Rp 3 jt tidak tertimpa diam-diam)', async () => {
  const budgets = [{ id: 'b-mudik', kategori: 'Mudik', bulan: '2027-02', jumlah: 3000000, version: 4 }];
  // Tanpa mengetik: usulan ikut budget periode baru.
  const plain = await runSheetFlow({ budgets, payrollDay: 25, steps: (el, sync) => { el('amplopPeriod').value = '2027-02'; sync(); } });
  assert.match(reviewRow(plain.review, 'Mudik'), /ubah Rp 3\.000\.000 → Rp 3\.000\.000/);
  assert.equal(plain.el('amplopAmt-mudik').value, '3.000.000', 'kolom nominal ikut diperbarui');
  assert.match(plain.el('amplopHint-mudik').textContent, /Budget periode ini: Rp 3\.000\.000/);
  const mudikSave = plain.saves.find((a) => a[0] === 'Mudik');
  assert.deepEqual(mudikSave.slice(0, 4), ['Mudik', '2027-02', 3000000, 4], 'versi dari layar tinjau dikirim');
  assert.equal(mudikSave[4].id, 'b-mudik');
  assert.ok(plain.saves.every((a) => a[1] === '2027-02'));
  // Nominal diketik pengguna sebelum ganti periode: dipertahankan, tinjau jujur menyebut nilai lama.
  const typed = await runSheetFlow({ budgets, payrollDay: 25, steps: (el, sync) => {
    el('amplopAmt-mudik').value = '2.000.000'; sync();
    el('amplopPeriod').value = '2027-02'; sync();
  } });
  assert.match(reviewRow(typed.review, 'Mudik'), /ubah Rp 3\.000\.000 → Rp 2\.000\.000/);
  assert.deepEqual(typed.saves.find((a) => a[0] === 'Mudik').slice(0, 4), ['Mudik', '2027-02', 2000000, 4]);
});

test('v3.29 amplop: arah sebaliknya — budget di periode bawaan, pindah ke periode kosong = "baru" + peringatan amplop ganda', async () => {
  const budgets = [{ id: 'b-mar', kategori: 'Mudik', bulan: '2027-03', jumlah: 2000000, version: 7 }];
  const flow = await runSheetFlow({ budgets, payrollDay: 25, steps: (el, sync) => { el('amplopPeriod').value = '2027-02'; sync(); } });
  const row = reviewRow(flow.review, 'Mudik');
  assert.match(row, /baru Rp 1\.500\.000/, 'bukan "ubah": tidak ada budget Mudik di Februari');
  assert.match(row, /Sudah ada amplop di 2027-03 \(Rp 2\.000\.000\); ringkasan musim menjumlahkan keduanya/);
  const save = flow.saves.find((a) => a[0] === 'Mudik');
  assert.deepEqual(save.slice(0, 3), ['Mudik', '2027-02', 1500000]);
  assert.equal(save[3], 0, 'budget baru: versi 0 (insert bila kosong, konflik bila perangkat lain sudah membuat), bukan versi periode lain');
  assert.equal(save[4], undefined);
});

test('v3.29 amplop: reset periode karena tanggal diubah ikut menghitung ulang usulan', async () => {
  const budgets = [{ id: 'b-apr', kategori: 'Mudik', bulan: '2027-04', jumlah: 1200000, version: 2 }];
  const flow = await runSheetFlow({ budgets, payrollDay: 25, steps: (el, sync) => {
    el('amplopPeriod').value = '2027-02'; sync();
    // Tanggal digeser: Februari tidak lagi masuk rentang musim ->
    // periode kembali ke bawaan (H-1 Lebaran = 26 Mar -> siklus April).
    el('amplopRamadanStart').value = '2027-02-26';
    el('amplopSyawalStart').value = '2027-03-27';
    sync();
  } });
  assert.match(reviewRow(flow.review, 'Mudik'), /ubah Rp 1\.200\.000 → Rp 1\.200\.000/);
  assert.deepEqual(flow.saves.find((a) => a[0] === 'Mudik').slice(0, 4), ['Mudik', '2027-04', 1200000, 2]);
  assert.ok(flow.saves.every((a) => a[1] === '2027-04'));
});

test('v3.29 amplop: progres musim — aktif 1 Ramadan s.d. Lebaran +7, terpakai vs amplop per kategori', () => {
  const season = A.computeRamadanSeason('2026-12-28');
  const base = {
    season, payrollDay: 1, wallets: [],
    budgets: [
      { kategori: 'Mudik', bulan: '2027-03', jumlah: 1500000 },
      { kategori: 'Takjil & Bukber', bulan: '2027-02', jumlah: 300000 },
      { kategori: 'Takjil & Bukber', bulan: '2027-03', jumlah: 300000 },
      { kategori: 'Makan', bulan: '2027-03', jumlah: 3000000 },
      { kategori: 'Hampers/Parcel', bulan: '2026-12', jumlah: 900000 }
    ],
    transactions: [
      { tanggal: '2027-03-02', tipe: 'Pengeluaran', kategori: 'mudik', nominal: 1700000 },
      { tanggal: '2027-02-10', tipe: 'Pengeluaran', kategori: 'Takjil & Bukber', nominal: 120000 },
      { tanggal: '2027-03-20', tipe: 'Pengeluaran', kategori: 'Takjil & Bukber', nominal: 999999 },
      { tanggal: '2027-03-05', tipe: 'Pengeluaran', kategori: 'Utang Mudik', nominal: 999999 }
    ]
  };
  assert.equal(A.computeAmplopProgress(Object.assign({ todayIso: '2027-02-07' }, base)).active, false, 'sehari sebelum 1 Ramadan');
  assert.equal(A.computeAmplopProgress(Object.assign({ todayIso: '2027-03-17' }, base)).active, false, 'Lebaran +8');
  const p = A.computeAmplopProgress(Object.assign({ todayIso: '2027-03-16' }, base));
  assert.equal(p.active, true, 'Lebaran +7 masih tampil');
  assert.equal(p.lebaranDay, 7);
  const by = Object.fromEntries(p.rows.map((r) => [r.key, r]));
  assert.deepEqual(Object.keys(by).sort(), ['mudik', 'takjil'], 'hanya kategori amplop di periode musim');
  assert.equal(by.mudik.amplop, 1500000);
  assert.equal(by.mudik.used, 1700000);
  assert.equal(by.mudik.over, true);
  assert.equal(by.mudik.from, '2027-02-08', 'budget periode Maret: terpakai dihitung sejak 1 Ramadan (lebih awal)');
  assert.equal(by.takjil.amplop, 600000, 'budget dua periode musim dijumlah');
  assert.equal(by.takjil.used, 120000, 'belanja sesudah Lebaran +7 tidak dihitung');
  assert.equal(by.takjil.from, '2027-02-01', 'budget periode Februari: sejak awal periode (lebih awal dari 1 Ramadan)');
  assert.equal(p.totalAmplop, 2100000);
  const mid = A.computeAmplopProgress(Object.assign({ todayIso: '2027-02-17' }, base));
  assert.equal(mid.ramadanDay, 10);
  assert.ok(mid.lebaranDay < 0);
});

function loadLazy(DB, today) {
  const appended = [];
  const els = {};
  const el = (id) => (els[id] = els[id] || { id, textContent: 'x', cls: new Set(), classList: { add(c) { els[id].cls.add(c); }, remove(c) { els[id].cls.delete(c); } } });
  const sandbox = {
    console, Promise, isDataReady: true, DB,
    localToday: () => today,
    localStorage: { getItem: () => null, setItem() {} },
    document: { createElement: () => ({}), getElementById: el, head: { appendChild: (s) => appended.push(s.src) } }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(lazySrc, sandbox);
  return { sandbox, appended, els };
}

test('v3.29 amplop: modul malas — ringkasan hanya memuat modul bila ada budget amplop dekat hari ini', () => {
  const none = loadLazy({ budgets: [{ kategori: 'Makan', bulan: '2027-02', jumlah: 1 }] }, '2027-02-10');
  none.sandbox.renderAmplopRamadanSummary();
  assert.deepEqual(none.appended, [], 'tanpa budget amplop: modul tidak diunduh');
  assert.ok(none.els.amplopRamadanSummary.cls.has('hide'));
  const far = loadLazy({ budgets: [{ kategori: 'Mudik', bulan: '2026-03', jumlah: 1 }] }, '2027-02-10');
  far.sandbox.renderAmplopRamadanSummary();
  assert.deepEqual(far.appended, [], 'budget amplop tahun lalu: tidak diunduh');
  const near = loadLazy({ budgets: [{ kategori: ' mudik ', bulan: '2027-03', jumlah: 1 }] }, '2027-02-10');
  near.sandbox.renderAmplopRamadanSummary();
  assert.deepEqual(near.appended, ['./app/ui-amplop-ramadan.js']);
  // Paritas kunci gerbang dengan AMPLOP_DEFS modul.
  assert.deepEqual([...near.sandbox.mkLazy.__amplopCategoryKeys], A.AMPLOP_DEFS.map((d) => d.category.trim().toLocaleLowerCase()));
  assert.deepEqual([...near.sandbox.mkLazy.modulesForAction('openAmplopRamadan')], ['ui-amplop-ramadan.js']);
  assert.deepEqual([...near.sandbox.mkLazy.modulesForAction('amplopSheetSync')], ['ui-amplop-ramadan.js']);
  const parse = (src, name) => [...new RegExp(`(?:const|var) ${name} = \\[([\\s\\S]*?)\\];`).exec(src)[1].replace(/\/\/[^\n]*/g, '').matchAll(/'([^']+\.js)'/g)].map((x) => x[1]);
  assert.ok(parse(read('build.mjs'), 'LAZY_MODULES').includes('ui-amplop-ramadan.js'));
  for (const g of ['WEB_MODULES', 'UI_CORE_MODULES', 'UI_FEATURES_MODULES', 'UI_PRO_MODULES', 'SUPABASE_MODULES']) {
    assert.ok(!parse(read('build.mjs'), g).includes('ui-amplop-ramadan.js'), 'bukan modul eager: ' + g);
  }
  assert.deepEqual([...near.sandbox.mkLazy.viewModules.budgeting], ['ui-zakat.js'], 'Budgeting tidak memuat amplop di muka');
});

test('v3.29 amplop: tidak ada transaksi otomatis — tulis hanya kategori + budget sesudah konfirmasi', () => {
  const code = moduleSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const ops = [...code.matchAll(/callServer\(\s*'([a-zA-Z_]+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(ops)].sort(), ['api_addCategory', 'api_saveBudget']);
  assert.doesNotMatch(code, /api_addTransaction|api_addSplitTransaction|api_contributeGoal|openForm\(/);
  // applyAmplopPlan hanya dipanggil sesudah review.isConfirmed.
  const open = code.slice(code.indexOf('async function openAmplopRamadan'));
  assert.ok(open.indexOf('if (!review.isConfirmed)') !== -1 && open.indexOf('if (!review.isConfirmed)') < open.indexOf('await applyAmplopPlan('),
    'tulis hanya sesudah konfirmasi');
  assert.equal((code.match(/applyAmplopPlan\(/g) || []).length, 2, 'definisi + satu pemanggil');
  // Render ringkasan tidak menulis apa pun.
  const summary = code.slice(code.indexOf('function renderAmplopRamadanSummary'), code.indexOf('const pureApi'));
  assert.doesNotMatch(summary, /callServer|localStorage\.setItem|writeSavedSeason/);
  assert.doesNotMatch(code, /\.innerHTML\s*=/, 'tanpa innerHTML langsung (renderHtml/Swal html ter-escape)');
  assert.doesNotMatch(code, /on(click|change|input)=/);
});

test('v3.29 amplop: wiring UI — tombol data-action, wadah ringkasan, i18n ID/EN', () => {
  const html = read('src/budgeting.html');
  assert.match(html, /<button type="button" id="budgetAmplopBtn" data-action="openAmplopRamadan"[^>]*min-h-11/);
  assert.match(html, /data-i18n="amplop\.btn"/);
  assert.match(html, /<div id="amplopRamadanSummary" class="hide/);
  assert.match(read('web/ui-budget.js'), /root\.renderAmplopRamadanSummary\(\)/);
  const i18n = read('src/i18n.html');
  const keys = [...new Set([...moduleSrc.matchAll(/t\('(amplop\.[a-z_]+)'\)/g)].map((m) => m[1]))];
  assert.ok(keys.length >= 40, 'kunci amplop dipakai modul');
  for (const key of keys.concat(['amplop.btn'])) {
    assert.equal((i18n.match(new RegExp(`'${key.replace('.', '\\.')}':`, 'g')) || []).length, 2, key + ' ada di ID dan EN');
  }
  assert.match(i18n, /'amplop\.estimate_label': 'Perkiraan, bisa berbeda dengan sidang isbat'/);
  assert.match(i18n, /'amplop\.thr_title': 'THR \(pemasukan yang diharapkan\)'/);
  // Ikon amplop dinamis terdaftar di subset Phosphor.
  const subset = read('web/phosphor-subset/regular/style.css');
  for (const d of A.AMPLOP_DEFS) assert.ok(subset.includes(`.ph.ph-${d.icon}:before`), d.icon);
});
