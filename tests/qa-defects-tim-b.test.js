/* ============================================================
   QA DEFECTS v3.20.34 — Tim B (defect 3, 6, 7)
   Temuan QA visual 30 Nov 22:00 WIB, terverifikasi di live v3.20.34.

   Defect 3 — Redirect konfirmasi email RUSAK (path /mykeuangan hilang
     -> GitHub 404). Akar: signUp() di web/supabase-auth.js tidak
     mengirim emailRedirectTo, sehingga Supabase memakai Site URL
     dashboard; begitu Site URL kehilangan subpath, pengguna baru
     mendarat di 404. Perbaikan: kirim redirect eksplisit
     (authRedirectUrl) bila aplikasi berjalan di bawah subpath.
     Konfigurasi Supabase live SUDAH benar (site_url +
     uri_allow_list memuat /mykeuangan/) — tidak ada perubahan config.
   Defect 6 — Render Runway lambat. Akar: isInPeriod() membangun ulang
     rentang periode (regex + 2 objek Date + format) untuk SETIAP
     transaksi di 7 lintasan agregasi per render strip. Perbaikan:
     memoize getPeriodRange() di web/finance-analysis-core.js —
     fungsi murni, hasil IDENTIK, biaya sekali hitung.
   Defect 7 — FAB "Catat" butuh 5 ketukan (tanggal kosong) vs target 3.
     Akar: sejak Wave 7d flatpickr dimuat malas — root.fpTanggal baru
     ada SETELAH pengguna menyentuh kolom tanggal — sehingga
     `if (root.fpTanggal) setDate('today')` di openForm() menjadi no-op
     saat form dibuka pertama kali dari FAB. Perbaikan: isi nilai
     input #tr_tanggal langsung dengan hari ini (lokal) di openForm().
     Hitungan ketukan sesudah perbaikan: FAB (1) -> kartu (2) ->
     Simpan (3); mengetik nominal bukan ketukan.
   ============================================================ */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const authJs = fs.readFileSync('web/supabase-auth.js', 'utf8');
const formJs = fs.readFileSync('web/ui-form.js', 'utf8');
const errorMessagesJs = fs.readFileSync('web/error-messages.js', 'utf8');
const core = require('../web/finance-analysis-core.js');
const portfolio = require('../web/finance-analysis-portfolio.js');

/* ============================================================
   Defect 3 — redirect konfirmasi email signup
   ============================================================ */

function createStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    key: (i) => [...map.keys()][i] ?? null
  };
  Object.defineProperty(storage, 'length', { get: () => map.size });
  return storage;
}

function loadAuthSandbox(pathname) {
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    addEventListener: () => {},
    location: { origin: 'https://liandimiko.github.io', pathname },
    localStorage: createStorage(),
    document: {
      visibilityState: 'visible',
      createElement: () => { throw new Error('unexpected createElement in auth test'); },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      body: { appendChild: () => {} },
      documentElement: { classList: { add: () => {}, remove: () => {}, contains: () => false, toggle: () => {} } },
      addEventListener: () => {}
    },
    navigator: { onLine: true },
    Swal: { fire: async () => ({}) },
    __mkSb: {
      sb: {
        auth: {
          signUp: async () => ({ data: {}, error: null }),
          signInWithPassword: async () => ({ data: {}, error: null }),
          resetPasswordForEmail: async () => ({ error: null }),
          signInWithOAuth: async () => ({ error: null }),
          onAuthStateChange: () => {},
          getSession: async () => ({ data: {} }),
          signOut: async () => ({})
        },
        rpc: async () => ({})
      },
      fail: () => {},
      resolveReady: () => {},
      showCoreNotice: () => {}
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(authJs, sandbox);
  return sandbox;
}

test('defect 3: signupEmailRedirectTo() mengembalikan URL subpath PWA di GitHub Pages', () => {
  const sandbox = loadAuthSandbox('/mykeuangan/');
  assert.equal(typeof sandbox.__mkAuthTest.signupEmailRedirectTo, 'function');
  assert.equal(
    sandbox.__mkAuthTest.signupEmailRedirectTo(),
    'https://liandimiko.github.io/mykeuangan/'
  );
});

test('defect 3: signupEmailRedirectTo() mempertahankan /mykeuangan/index.html bila itu path halaman', () => {
  const sandbox = loadAuthSandbox('/mykeuangan/index.html');
  assert.equal(
    sandbox.__mkAuthTest.signupEmailRedirectTo(),
    'https://liandimiko.github.io/mykeuangan/index.html'
  );
});

test('defect 3: signupEmailRedirectTo() kosong di origin root (native/dev) — biarkan default Site URL', () => {
  const sandbox = loadAuthSandbox('/');
  assert.equal(sandbox.__mkAuthTest.signupEmailRedirectTo(), '');
  sandbox.location.pathname = '';
  assert.equal(sandbox.__mkAuthTest.signupEmailRedirectTo(), '');
});

test('defect 3: call-site signUp() benar-benar mengirim emailRedirectTo dari helper', () => {
  assert.match(authJs, /function signupEmailRedirectTo\(\)/);
  const signUpAt = authJs.indexOf('sb.auth.signUp(');
  assert.ok(signUpAt > 0, 'signUp call site harus ada');
  const callSite = authJs.slice(signUpAt, signUpAt + 400);
  assert.match(callSite, /emailRedirectTo: signupRedirectTo/,
    'signUp harus memakai emailRedirectTo: signupRedirectTo — tanpa ini redirect konfirmasi jatuh ke Site URL dashboard');
  assert.match(callSite, /signupRedirectTo \? \{ options: \{ emailRedirectTo: signupRedirectTo \} \} : \{\}/,
    'redirect hanya dikirim bila non-empty (root origin tetap memakai default Site URL)');
});

/* ============================================================
   Defect 6 — runway lambat: getPeriodRange di-memoize,
   angka runway IDENTIK sebelum/sesudah
   ============================================================ */

// Generator data sintetis — SAMA PERSIS dengan bench defect 6
// (/tmp/qa-evidence/bench-runway.js) yang dipakai mengukur sebelum
// perbaikan, supaya nilai golden di bawah adalah nilai pra-perbaikan.
function buildRunwayDb(nTx) {
  const wallets = [
    { id: 'w-bank', kind: 'bank', name: 'BCA', openingBalance: 5000000 },
    { id: 'w-cash', kind: 'cash', name: 'Cash', openingBalance: 500000 }
  ];
  const cats = ['Belanja & Kebutuhan', 'Makan & Minum', 'Transportasi', 'Bonus & Hadiah', 'Gaji'];
  const txs = [];
  for (let i = 0; i < nTx; i += 1) {
    const day = String((i % 28) + 1).padStart(2, '0');
    const month = i % 3 === 0 ? '10' : '11';
    const tipe = i % 5 === 0 ? 'Pemasukan' : 'Pengeluaran';
    txs.push({
      tanggal: `2026-${month}-${day}`,
      tipe,
      kategori: cats[i % cats.length],
      nominal: 10000 + ((i * 7919) % 490000),
      keterangan: `tx-${i}`,
      walletId: i % 2 === 0 ? 'w-bank' : 'w-cash'
    });
  }
  return {
    wallets,
    transactions: txs,
    transfers: [{ fromWallet: 'w-bank', toWallet: 'w-cash', nominal: 100000, fee: 0 }],
    recurring: [
      { id: 'r1', dayOfMonth: 5, nominal: 250000, tipe: 'Pengeluaran', kategori: 'Listrik', active: true, lastRun: '2026-10-05' },
      { id: 'r2', dayOfMonth: 25, nominal: 5000000, tipe: 'Pemasukan', kategori: 'Gaji', active: true, lastRun: '2026-10-25' }
    ],
    budgets: [{ bulan: '2026-11', kategori: 'Belanja & Kebutuhan', jumlah: 3000000 }],
    goals: [],
    assets: [],
    primaryBankWalletId: 'w-bank',
    currentPeriod: '2026-11',
    payrollDay: 1
  };
}

// Nilai GOLDEN = output pra-perbaikan (bench 30 Nov, sebelum memoize).
// Bila memoize mengubah satu angka pun, tes ini gagal.
const GOLDEN_RUNWAY_5000 = {
  period: '2026-11',
  range: { start: '2026-11-01', end: '2026-11-30' },
  liquidCash: -375147500,
  daysLeftInCycle: 10,
  referenceWalletId: 'w-bank',
  referenceWalletName: 'BCA',
  upcomingRecurringIncome: 5000000,
  upcomingRecurringExpense: 0,
  upcomingRecurringNet: 5000000,
  upcomingCount: 1,
  projectedEndCash: -370147500,
  safeDailyBudget: 0,
  status: 'deficit'
};
const GOLDEN_RATIOS_5000 = {
  liquidCash: 0,
  avgMonthlyExpense: 508100000,
  emergencyRunwayMonths: 0,
  runwayStatus: 'warning',
  savingsRatePct: -300.7,
  savingsStatus: 'warning',
  grossAssets: 0,
  utangTotal: 0,
  debtToAssetPct: 0,
  debtStatus: 'excellent'
};

test('defect 6: computeCashflowRunway IDENTIK dengan pra-perbaikan (golden 5000 tx)', () => {
  const db = buildRunwayDb(5000);
  assert.deepEqual(
    portfolio.computeCashflowRunway(db, '2026-11', 1, '2026-11-21'),
    GOLDEN_RUNWAY_5000
  );
});

test('defect 6: computeFinancialHealthRatios IDENTIK dengan pra-perbaikan (golden 5000 tx)', () => {
  const db = buildRunwayDb(5000);
  assert.deepEqual(
    portfolio.computeFinancialHealthRatios(db, '2026-11', 1),
    GOLDEN_RATIOS_5000
  );
});

test('defect 6: getPeriodRange di-memoize — nilai sama, objek baru, cache tidak bisa dirusak pemanggil', () => {
  const first = core.getPeriodRange('2026-11', 1);
  assert.deepEqual(first, { start: '2026-11-01', end: '2026-11-30' });
  const second = core.getPeriodRange('2026-11', 1);
  assert.deepEqual(second, { start: '2026-11-01', end: '2026-11-30' });
  assert.notStrictEqual(second, first, 'setiap panggilan mengembalikan objek baru (bukan referensi cache)');
  first.start = 'RUSAK';
  assert.equal(core.getPeriodRange('2026-11', 1).start, '2026-11-01',
    'mutasi objek hasil tidak boleh merusak cache');
  assert.deepEqual(core.getPeriodRange('2026-11', 15), { start: '2026-10-15', end: '2026-11-14' });
  assert.deepEqual(core.getPeriodRange('2026-02', 1), { start: '2026-02-01', end: '2026-02-28' });
  assert.deepEqual(core.getPeriodRange('2026-11', 0), core.getPeriodRange('2026-11', 1),
    'payrollDay 0 dinormalisasi ke 1 seperti sebelumnya');
  assert.deepEqual(core.getPeriodRange('2026-11', '15'), core.getPeriodRange('2026-11', 15));
  assert.throws(() => core.getPeriodRange('2026-13', 1), /Bulan periode tidak valid/);
  assert.throws(() => core.getPeriodRange('bukan-periode', 1), /YYYY-MM/);
});

test('defect 6: isInPeriod deterministik diulang-ulang (cache tidak mengubah arti)', () => {
  assert.equal(core.isInPeriod('2026-11-15', '2026-11', 1), true);
  assert.equal(core.isInPeriod('2026-10-31', '2026-11', 1), false);
  assert.equal(core.isInPeriod('2026-11-30', '2026-11', 1), true);
  assert.equal(core.isInPeriod('2026-10-15', '2026-11', 15), true);
  assert.equal(core.isInPeriod('2026-11-14', '2026-11', 15), true);
  assert.equal(core.isInPeriod('2026-11-15', '2026-11', 15), false);
  for (let i = 0; i < 100; i += 1) {
    assert.equal(core.isInPeriod('2026-11-15', '2026-11', 1), true);
    assert.equal(core.isInPeriod('2026-10-31', '2026-11', 1), false);
  }
});

test('defect 6 (smoke): render strip Runway (runway + ratios) 20rb tx jauh di bawah batas wajar', () => {
  // Batas longgar (100x lipat dari hasil ukur pasca-perbaikan di VM
  // ini, ~40ms) — penjaga regresi, bukan benchmark presisi.
  // Pra-perbaikan: ~140ms di VM ini; tanpa memoize + data lebih besar
  // / HP lambat, strip terasa menggantung.
  const db = buildRunwayDb(20000);
  const t0 = Date.now();
  const rw = portfolio.computeCashflowRunway(db, '2026-11', 1, '2026-11-21');
  const ratios = portfolio.computeFinancialHealthRatios(db, '2026-11', 1);
  const elapsed = Date.now() - t0;
  assert.equal(rw.status, 'deficit');
  assert.equal(ratios.runwayStatus, 'warning');
  assert.ok(elapsed < 5000, `strip 20rb tx butuh ${elapsed}ms (batas 5000ms)`);
  const t1 = Date.now();
  for (let i = 0; i < 20000; i += 1) core.isInPeriod('2026-11-15', '2026-11', 1);
  assert.ok(Date.now() - t1 < 2000, 'isInPeriod 20rb x tidak boleh lambat lagi');
});

/* ============================================================
   Defect 7 — FAB "Catat": tanggal default hari ini walau
   flatpickr belum diinisialisasi (lazy Wave 7d)
   ============================================================ */

function makeFormEl(id) {
  const el = {
    id, value: '', className: '', innerText: '', textContent: '', innerHTML: '',
    style: {}, dataset: {}, options: [], children: [], scrollHeight: 0, open: false,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, removeAttribute() {}, addEventListener() {}, focus() {}, remove() {},
    appendChild(child) { el.options.push(child); el.children.push(child); return child; },
    reset() { el.value = ''; },
    querySelector: () => null,
    querySelectorAll: () => []
  };
  return el;
}

function loadFormSandbox() {
  const els = new Map();
  const sandbox = {
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    localStorage: createStorage(),
    document: {
      getElementById: (id) => {
        if (!els.has(id)) els.set(id, makeFormEl(id));
        return els.get(id);
      },
      createElement: (tag) => makeFormEl(tag),
      createTextNode: (text) => ({ nodeType: 3, textContent: text }),
      querySelector: () => null,
      querySelectorAll: () => [],
      body: { appendChild: () => {} },
      documentElement: { classList: { add() {}, remove() {}, contains: () => false, toggle: () => {} } },
      addEventListener: () => {},
      readyState: 'complete'
    },
    navigator: { onLine: true },
    DB: {
      categories: {
        pemasukan: ['Gaji', 'Bonus & Hadiah'],
        pengeluaran: ['Belanja & Kebutuhan', 'Makan & Minum']
      },
      transactions: [
        { id: 'tx-1', tanggal: '2026-11-05', tipe: 'Pengeluaran', kategori: 'Belanja & Kebutuhan', nominal: 50000, keterangan: 'kopi', walletId: 'w-bank' }
      ],
      wallets: [{ id: 'w-bank', name: 'BCA' }],
      primaryBankWalletId: 'w-bank'
    },
    switchView: () => {},
    bindNominalInputs: () => {},
    renderSelectOptions: () => {},
    fillWalletSelect: () => {},
    t: (k) => k,
    // Dua-nada Ramp (revisi PR #64): ui-form.js memanggil helper
    // global setTwoToneHeading() (didefinisikan di src/i18n.html).
    // Stub ini meniru perilakunya: dua span + spasi, rest kosong =
    // satu span; el null = diam.
    setTwoToneHeading: (el, lead, rest) => {
      if (!el) return;
      el.textContent = '';
      const leadEl = sandbox.document.createElement('span');
      leadEl.className = 'mk-tt-lead';
      leadEl.textContent = lead || '';
      el.appendChild(leadEl);
      if (rest) {
        el.appendChild(sandbox.document.createTextNode(' '));
        const restEl = sandbox.document.createElement('span');
        restEl.className = 'mk-tt-rest';
        restEl.textContent = rest;
        el.appendChild(restEl);
      }
    },
    formatNominalInputValue: (n) => String(n),
    parseFormattedNominal: (v) => {
      const n = Number(String(v || '').replace(/[^\d]/g, ''));
      return Number.isFinite(n) ? n : 0;
    },
    mkActionAttrs: () => '',
    escapeHtmlJS: (s) => String(s),
    renderHtml: (el, html) => { if (el) el.innerHTML = html; },
    getSwalClass: () => ({}),
    Swal: { fire: async () => ({ isConfirmed: false }) },
    callServer: async () => ({}),
    refreshFromServer: async () => ({}),
    showActionError: () => {},
    formatRupiah: (n) => 'Rp' + n,
    toUserErrorMessage: (e) => String((e && e.message) || e || ''),
    fpTanggal: null
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(errorMessagesJs, sandbox);
  vm.runInNewContext(formJs, sandbox);
  return { sandbox, els };
}

function localTodayStr() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

test('defect 7: openForm() mengisi tanggal = hari ini walau flatpickr BELUM diinisialisasi (fpTanggal null)', () => {
  const { sandbox, els } = loadFormSandbox();
  assert.equal(sandbox.fpTanggal, null, 'pre-kondisi: lazy picker Wave 7d belum init');
  sandbox.openForm('Pengeluaran');
  const value = els.get('tr_tanggal').value;
  assert.match(value, /^\d{4}-\d{2}-\d{2}$/, 'tanggal harus terisi format YYYY-MM-DD, bukan kosong');
  assert.equal(value, localTodayStr(),
    'tanggal default harus hari ini (lokal) — inilah yang menghilangkan 2 ketukan kalender');
});

test('defect 7: openForm() tetap memanggil fpTanggal.setDate("today") bila picker SUDAH init', () => {
  const { sandbox, els } = loadFormSandbox();
  const setDateCalls = [];
  sandbox.fpTanggal = { setDate: (...args) => { setDateCalls.push(args); } };
  sandbox.openForm('Pemasukan');
  assert.deepEqual(setDateCalls, [['today']]);
  assert.equal(els.get('tr_tanggal').value, localTodayStr());
});

test('defect 7: editTransaction() tetap menimpa default hari ini dengan tanggal transaksi', () => {
  const { sandbox, els } = loadFormSandbox();
  sandbox.openForm('Pengeluaran');
  assert.equal(els.get('tr_tanggal').value, localTodayStr());
  sandbox.editTransaction('tx-1');
  assert.equal(els.get('tr_tanggal').value, '2026-11-05',
    'mode edit harus memakai tanggal transaksi, bukan hari ini');
});
