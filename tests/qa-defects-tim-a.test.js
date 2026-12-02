const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// tests/qa-defects-tim-a.test.js — Tim A, defect QA dashboard v3.20.34
// (temuan visual 30 Nov 22:00 WIB, bukti PDF dashboard-1919px-light/dark).
// Defect 1: kontras hero tema terang (styles.html: .brand-gradient).
// Defect 2: teks template mentah "set-primary" dompet (ui-wallets.js).
// Defect 4: label "Pembaruan" terpotong di footer sidebar (Index.html).
// Defect 5: form budget reset ke 0 (ui-budget.js).
// Defect 3, 6, 7, 8 BUKAN bagian tes ini (tim lain / keputusan Liandi).

const read = (p) => fs.readFileSync(p, 'utf8');
const styles = read('src/styles.html');
const indexHtml = read('src/Index.html');
const dashHtml = read('src/dashboard.html');
const uiWalletsJs = read('web/ui-wallets.js');
const uiBudgetJs = read('web/ui-budget.js');
const uiStateJs = read('web/ui-state.js');
const i18nHtml = read('src/i18n.html');
const pkg = JSON.parse(read('package.json'));

/* ---------- WCAG: luminansi + rasio (metode yang sama dengan
   tests/dash-a1-header-kontras.test.js) ---------- */
function lum(hex) {
  const c = hex.replace('#', '');
  const f = (i) => {
    const v = parseInt(c.substr(i, 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(0) + 0.7152 * f(2) + 0.0722 * f(4);
}
function ratio(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

function themeBrands() {
  // :root = Forest (default baru v3.20.34); .theme-<nama> = sisanya.
  // Blok ".dark .theme-x" tidak mendefinisikan ulang --color-brand,
  // jadi dilewati (tidak ada brand/hover di badannya).
  const out = {};
  const re = /(?:\:root|\.theme-([a-z]+))\s*\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(styles))) {
    const name = m[1] || 'forest';
    const brand = /--color-brand:\s*(#[0-9a-f]{6})/i.exec(m[2]);
    const hover = /--color-brand-hover:\s*(#[0-9a-f]{6})/i.exec(m[2]);
    if (brand && hover) out[name] = { brand: brand[1].toLowerCase(), hover: hover[1].toLowerCase() };
  }
  return out;
}

// Aturan .brand-gradient DASAR (selektif: yang selektornya persis
// ".brand-gradient" di awal baris — bukan override .theme-mission /
// .theme-pixel yang selektornya lebih panjang).
function baseBrandGradientRule() {
  const m = /^\s*\.brand-gradient\s*\{([^}]*)\}/m.exec(styles);
  assert.ok(m, 'aturan dasar .brand-gradient tidak ditemukan di src/styles.html');
  return m[1];
}

/* ============================================================
   DEFECT 1 — hero tema terang tidak terbaca
   Akar: .brand-gradient hanya punya SATU deklarasi shorthand
   `background: linear-gradient(...var(--color-brand)...)` tanpa
   background-color. Di live v3.20.34 gradien itu tidak ter-render
   (piksel PDF: hero = putih di light / warna kanvas di dark; tombol
   Catat Kilat = warna kartu; FAB = warna nav) sehingga tidak ada
   alas berwarna di balik teks putih — "Rp1000M" hanya terlihat
   dari drop-shadow di light. Kontras statis putih-vs-token memang
   lolos; yang hilang adalah alasnya.
   ============================================================ */
test('QA-1 alas .brand-gradient selalu mengecat (bukan hanya gradien)', () => {
  const rule = baseBrandGradientRule();
  // Alas darurat hex Forest (bila var() tak ter-resolve) HARUS ada
  // dan HARUS mendahului var() — pola fallback CSS yang benar.
  const hexAt = rule.indexOf('background-color: #176B4D');
  const varAt = rule.indexOf('background-color: var(--color-brand)');
  const imgAt = rule.indexOf('background-image: linear-gradient(135deg, var(--color-brand) 0%, var(--color-brand-hover) 100%)');
  assert.ok(hexAt >= 0, '.brand-gradient harus punya background-color hex darurat #176B4D');
  assert.ok(varAt > hexAt, '.brand-gradient harus punya background-color: var(--color-brand) setelah hex darurat');
  assert.ok(imgAt > varAt, 'gradien harus di background-image (terpisah dari background-color), bukan shorthand background:');
  // Pola bug-nya (shorthand background: linear-gradient(...)) tidak
  // boleh muncul lagi di aturan dasar ini.
  assert.doesNotMatch(rule, /background\s*:\s*linear-gradient/, 'aturan dasar .brand-gradient tidak boleh memakai shorthand background: linear-gradient(...) tanpa alas warna');
});

test('QA-1 kontras teks putih vs alas brand >= 4,5:1 di semua tema', () => {
  const brands = themeBrands();
  const expected = ['forest', 'indigo', 'pink', 'violet', 'blue', 'emerald', 'pixel', 'mission'];
  for (const name of expected) {
    assert.ok(brands[name], `tema ${name} harus punya --color-brand + --color-brand-hover`);
    const rBrand = ratio('#ffffff', brands[name].brand);
    const rHover = ratio('#ffffff', brands[name].hover);
    assert.ok(rBrand >= 4.5, `putih vs brand ${name} ${brands[name].brand} = ${rBrand.toFixed(2)}:1 (harus >= 4,5:1)`);
    assert.ok(rHover >= 4.5, `putih vs hover ${name} ${brands[name].hover} = ${rHover.toFixed(2)}:1 (harus >= 4,5:1)`);
  }
});

test('QA-1 hero tetap memakai teks putih di atas .brand-gradient', () => {
  // Premis perbaikan: teks hero putih; yang diperbaiki adalah alasnya.
  assert.match(dashHtml, /<div class="brand-gradient brand-border-glow[^>]*text-white/);
  assert.match(dashHtml, /id="dash-total-aset"[^>]*>/);
});

/* ============================================================
   DEFECT 2 — teks template mentah di tombol "set-primary" dompet
   Akar: web/ui-wallets.js buildWalletRowHtml — di dalam template
   literal bersarang, label ditulis sebagai teks literal
   `' + escapeHtmlJS(t('wallet.set_primary')) + '` (sintaks
   konkatenasi yang HANYA bermakna di dalam ${...}), sehingga yang
   ter-render persis string itu (terlihat di PDF light+dark pada
   baris dompet BCA). Kunci i18n-nya ADA ('Jadikan Utama' /
   'Set as Primary') — yang rusak hanya interpolasinya.
   ============================================================ */
test('QA-2 tombol set-primary memakai interpolasi ${...} (bukan teks literal)', () => {
  assert.doesNotMatch(
    uiWalletsJs,
    /' \+ escapeHtmlJS\(t\('wallet\.set_primary'\)\) \+ '/,
    "ui-wallets.js masih berisi teks literal '+ escapeHtmlJS(t('wallet.set_primary')) +'"
  );
  assert.match(uiWalletsJs, /escapeAttrJS\(t\('wallet\.set_primary'\)\)/);
  assert.match(uiWalletsJs, /aria-pressed="\$\{isPrimary\}" aria-label="\$\{starLabel\}/);
  // Kunci i18n sumbernya ada di kedua bahasa.
  assert.match(i18nHtml, /'wallet\.set_primary': 'Jadikan Utama'/);
  assert.match(i18nHtml, /'wallet\.set_primary': 'Set as Primary'/);
});

function loadWalletsSandbox(wallets, primaryBankWalletId) {
  const panel = { innerHTML: '' };
  const box = { innerHTML: '' };
  const dict = {
    'wallet.kind_bank': 'Bank', 'wallet.kind_cash': 'Tunai', 'wallet.kind_ewallet': 'E-Wallet',
    'wallet.set_primary': 'Jadikan Utama', 'wallet.primary_badge': 'Dompet Utama',
    'wallet.empty': 'Belum ada dompet.', 'wallet.empty_transfers': 'Belum ada riwayat transfer antar dompet.'
  };
  const sandbox = {
    DB: { wallets, primaryBankWalletId, transactions: [], transfers: [], payrollDay: 28 },
    localToday: () => '2026-11-30',
    formatRupiah: (n) => 'Rp ' + Number(n || 0).toLocaleString('id-ID'),
    escapeHtmlJS: (s) => String(s),
    escapeAttrJS: (s) => String(s),
    renderHtml: (el, html) => { el.innerHTML = html; },
    renderSelectOptions: () => {},
    formatNominalInputValue: (v) => String(v),
    parseFormattedNominal: (v) => Number(v) || 0,
    bindNominalInputs: () => {},
    getSwalClass: () => '',
    showActionError: () => {},
    t: (k) => (dict[k] !== undefined ? dict[k] : k),
    mkActionAttrs: (action, args) => 'data-action="' + action + '"' + (args !== undefined ? ' data-args=\'' + JSON.stringify(args) + '\'' : ''),
    document: { getElementById: (id) => (id === 'wallet-panel' ? panel : id === 'wallet-transfers' ? box : null) },
    console
  };
  vm.createContext(sandbox);
  vm.runInContext(uiWalletsJs, sandbox);
  return { sandbox, panel, box };
}

test('QA-2 baris dompet bank non-utama me-render "Jadikan Utama" (bukan kode mentah)', () => {
  const { sandbox, panel } = loadWalletsSandbox([
    { id: 'bca', name: 'BCA (m-banking)', kind: 'bank', openingBalance: 999999499999 },
    { id: 'cash', name: 'Cash', kind: 'cash', openingBalance: 0 }
  ], '');
  sandbox.renderWallets();
  assert.match(panel.innerHTML, /Jadikan Utama/, 'tombol set-primary harus menampilkan label i18n');
  assert.match(panel.innerHTML, /setPrimaryBankWallet/, 'tombol harus memanggil setPrimaryBankWallet');
  assert.doesNotMatch(panel.innerHTML, /escapeHtmlJS/, 'tidak boleh ada sisa nama fungsi di HTML hasil render');
  assert.doesNotMatch(panel.innerHTML, /wallet\.set_primary/, 'tidak boleh ada sisa kunci i18n mentah di HTML hasil render');
  assert.doesNotMatch(panel.innerHTML, /JS\.t\(/, 'tidak boleh ada sisa JS.t( di HTML hasil render');
  assert.doesNotMatch(panel.innerHTML, /\+ escapeHtml/, 'tidak boleh ada sisa operator konkatenasi di HTML hasil render');
});

test('QA-2 dompet utama menampilkan bintang, bukan tombol set-primary', () => {
  const { sandbox, panel } = loadWalletsSandbox([
    { id: 'bca', name: 'BCA (m-banking)', kind: 'bank', openingBalance: 999999499999 },
    { id: 'cash', name: 'Cash', kind: 'cash', openingBalance: 0 }
  ], 'bca');
  sandbox.renderWallets();
  assert.match(panel.innerHTML, /ph-fill ph-star/, 'dompet utama harus menampilkan ikon bintang');
  assert.match(panel.innerHTML, /text-amber-400/, 'bintang dompet utama harus berwarna kuning');
  assert.doesNotMatch(panel.innerHTML, /Jadikan Utama/, 'dompet utama tidak boleh menampilkan tombol set-primary');
});

/* ============================================================
   DEFECT 4 — label "Pembaruan" terpotong di footer sidebar
   Akar: tombol #nav-updates satu baris di sidebar 240px
   (lg:w-60). Lebar isi tombol = 240 - 32 (footer p-4) - 16
   (wrapper px-2) - 24 (button px-3) = 168px; label hanya
   kebagian 168 - 8 (gap-2) - 32 (ikon 20 + gap-3) - 67 (pil
   versi) - 14 (dot + gap, saat dot tampil) = 47px, padahal
   "Pembaruan" butuh ~80px (Plus Jakarta Sans semibold 14px,
   diukur dari woff2 yang di-ship) — jadi class `truncate`
   memenggalnya jadi "Pembaru…". Perbaikan: tombol dua baris
   (baris 1: ikon + label utuh tanpa truncate; baris 2: pil
   versi + dot), semua info tetap ada.
   ============================================================ */
// Lebar teks diukur dari woff2 Plus Jakarta Sans yang di-ship
// (web/plus-jakarta/*-wght-normal.woff2, fontTools: advance pada
// wght 400 dikali ~1,04 untuk semibold 600 / ~1,08 untuk
// extrabold 800). Dipakai sebagai konstanta geometri, bukan
// tebakan: "Pembaruan" 14px ≈ 79,5px; "What's New" ≈ 81,4px;
// pil "v3.20.34" 12px extrabold ≈ 51,2px + px-2 (16px) ≈ 67px.
const LABEL_W_ID = 79.5;
const LABEL_W_EN = 81.4;
const PILL_W = 67;

test('QA-4 label Pembaruan tidak lagi truncate; pil versi + dot tetap ada', () => {
  const start = indexHtml.indexOf('id="nav-updates"');
  assert.ok(start >= 0, '#nav-updates harus ada');
  const btnStart = indexHtml.lastIndexOf('<button', start);
  const btnEnd = indexHtml.indexOf('</button>', start);
  const btn = indexHtml.slice(btnStart, btnEnd);
  assert.doesNotMatch(btn, /truncate/, 'tombol Pembaruan tidak boleh lagi memakai class truncate');
  assert.match(btn, /whitespace-nowrap/, 'label Pembaruan harus whitespace-nowrap (satu baris utuh)');
  assert.match(btn, /flex-col/, 'tombol Pembaruan harus dua baris (flex-col) supaya label tidak berebut lebar dengan pil versi');
  assert.match(btn, new RegExp('id="navUpdatesVersion"[^>]*>v' + pkg.version.replace(/\./g, '\\.')), 'pil versi harus tetap ada dengan teks versi (sama dengan package.json)');
  assert.match(btn, /<span id="navUpdatesDot" role="img"/, 'dot Pembaruan harus tetap ada dengan role="img"');
  assert.match(btn, /data-i18n="nav\.updates">Pembaruan</, 'label harus tetap memakai kunci i18n nav.updates');
  // Pil versi harus sama dengan package.json (aturan wave5) — versi dibaca
  // dinamis supaya tes tidak pecah tiap bump (3.20.34 -> 3.20.35 -> ...).
});

test('QA-4 geometri: label muat di baris barunya di sidebar 240px', () => {
  // Baris 1 (baru): 240 - 32 (footer p-4) - 16 (wrapper px-2)
  //   - 24 (button px-3) - 20 (ikon) - 12 (gap-3) = 136px.
  const line1Available = 240 - 32 - 16 - 24 - 20 - 12;
  assert.equal(line1Available, 136);
  assert.ok(line1Available > LABEL_W_ID, `baris label baru ${line1Available}px harus muat "Pembaruan" (${LABEL_W_ID}px)`);
  assert.ok(line1Available > LABEL_W_EN, `baris label baru ${line1Available}px harus muat "What's New" (${LABEL_W_EN}px)`);
  // Bukti mekanisme bug lama (satu baris, dot tampil):
  // 168 - 8 - 32 - 67 (pil) - 6 - 8 (dot) = 47px < 79,5px.
  const oldAvailableDotVisible = 168 - 8 - 32 - PILL_W - 6 - 8;
  assert.ok(oldAvailableDotVisible < LABEL_W_ID, `tata letak lama hanya menyisakan ${oldAvailableDotVisible}px untuk label — di bawah ${LABEL_W_ID}px, jadi terpotong`);
});

/* ============================================================
   DEFECT 5 — form budget reset ke 0
   Akar (direproduksi dari source): (a) renderBudgeting() mengisi
   ulang select kategori tapi TIDAK PERNAH mengisi #budgetJumlah
   dari budget tersimpan — pilih kategori yang sudah ada budget
   tetap menunjukkan placeholder "0"; tidak ada listener change
   pada #budgetKategori sama sekali. (b) saveBudget() sukses lalu
   mengosongkan kolom (value = ''), sehingga nilai yang baru
   disimpan hilang dari form tepat setelah simpan.
   Perbaikan: fillBudgetAmountForCategory() — isi dari budget
   tersimpan saat kategori berubah + saat render bila kolom masih
   kosong (JANGAN menimpa angka yang sedang diketik); setelah
   simpan sukses, kolom menampilkan nilai yang baru disimpan.
   ============================================================ */
// Ambil helper ASLI dari web/ui-state.js (bukan tiruan) dengan
// mengiris berdasarkan batas fungsi berikutnya — tanpa hitung
// kurung (badan fungsi mengandung regex berkutung).
function sliceFn(src, name, nextMarker) {
  const start = src.indexOf('function ' + name + '(');
  assert.ok(start >= 0, name + ' tidak ditemukan di web/ui-state.js');
  const end = nextMarker ? src.indexOf(nextMarker, start) : src.length;
  assert.ok(end > start, 'batas akhir ' + name + ' tidak ditemukan');
  return src.slice(start, end);
}

class FakeEl {
  constructor(tag) {
    this.tagName = tag;
    this.id = '';
    this.value = '';
    this.textContent = '';
    this.innerHTML = '';
    this.innerText = '';
    this.children = [];
    this.dataset = {};
    this.selected = false;
    this.style = {};
    this._handlers = {};
    this._class = new Set();
    this.classList = {
      add: (c) => this._class.add(c),
      remove: (c) => this._class.delete(c),
      toggle: (c, force) => { if (force === undefined) { this._class.has(c) ? this._class.delete(c) : this._class.add(c); } else if (force) this._class.add(c); else this._class.delete(c); },
      contains: (c) => this._class.has(c)
    };
  }
  addEventListener(type, fn) { (this._handlers[type] = this._handlers[type] || []).push(fn); }
  dispatch(type) { (this._handlers[type] || []).forEach((fn) => fn({ target: this })); }
  replaceChildren(...nodes) {
    this.children = nodes;
    const sel = nodes.find((n) => n.selected);
    this.value = sel ? sel.value : (nodes.length ? nodes[0].value : '');
  }
  querySelectorAll() { return []; }
  setAttribute() {}
  getAttribute() { return null; }
}

function loadBudgetSandbox(budgets) {
  const els = {};
  const documentStub = {
    getElementById: (id) => {
      if (!els[id]) { els[id] = new FakeEl('div'); els[id].id = id; }
      return els[id];
    },
    createElement: (tag) => new FakeEl(tag),
    querySelectorAll: () => [],
    addEventListener: () => {}
  };
  const calls = [];
  const sandbox = {
    DB: {
      budgets: budgets.map((b) => ({ ...b })),
      transactions: [],
      categories: { pengeluaran: ['Belanja & Kebutuhan', 'Transport', 'Makan'] },
      currentPeriod: '2026-11',
      payrollDay: 28
    },
    FinanceAnalysis: {
      periodInsights: () => ({
        period: { budgetTotal: 500000, actualTotal: 0, remaining: 500000 },
        spendingChangePercent: null, spendingChange: 0,
        overBudget: [], highestSpending: null, previousPeriod: { period: '2026-10' }
      })
    },
    Swal: { fire: async () => ({}), showValidationMessage: () => {} },
    callServer: async (fn, ...args) => {
      calls.push({ fn, args });
      if (fn === 'api_saveBudget') {
        const [kategori, bulan, jumlah] = args;
        const row = sandbox.DB.budgets.find((b) => b.kategori === kategori && b.bulan === bulan);
        if (row) row.jumlah = jumlah;
        else sandbox.DB.budgets.push({ id: 'b-' + kategori, kategori, bulan, jumlah });
        return { budgets: sandbox.DB.budgets };
      }
      return {};
    },
    refreshFromServer: async (data) => {
      if (data && data.budgets) sandbox.DB.budgets = data.budgets;
      sandbox.renderBudgeting();
    },
    formatRupiah: (n) => 'Rp ' + Number(n || 0).toLocaleString('id-ID'),
    escapeHtmlJS: (s) => String(s),
    renderHtml: (el, html) => { el.innerHTML = html; },
    getSwalClass: () => '',
    showActionError: (e) => { sandbox.__errors.push(e); },
    isInPeriod: () => true,
    getPeriodLabel: () => '28 Nov – 27 Des 2026',
    editTransaction: () => {},
    bindNominalInputs: () => {},
    localToday: () => '2026-11-30',
    t: (k) => k,
    document: documentStub,
    console
  };
  sandbox.__errors = [];
  sandbox.__calls = calls;
  sandbox.__els = els;
  vm.createContext(sandbox);
  // Helper nominal + select ASLI dari ui-state.js.
  const helpers = [
    sliceFn(uiStateJs, 'mkActionAttrs', 'function renderSelectOptions'),
    sliceFn(uiStateJs, 'renderSelectOptions', 'function formatNominalInputValue'),
    sliceFn(uiStateJs, 'formatNominalInputValue', 'const CALC_OP_PATTERN'),
    'const CALC_OP_PATTERN = /[+\\-*×÷/]|(?<=\\d)\\s*[xX]\\s*(?=\\d)/;',
    sliceFn(uiStateJs, 'evaluateNominalExpression', 'function parseFormattedNominal'),
    sliceFn(uiStateJs, 'parseFormattedNominal', 'function updateCalcPreviewForInput')
  ].join('\n');
  vm.runInContext(helpers, sandbox);
  vm.runInContext(uiBudgetJs, sandbox);
  return sandbox;
}

test('QA-5 pilih kategori yang sudah ada budget mengisi jumlah tersimpan', () => {
  const sb = loadBudgetSandbox([
    { id: 'b1', kategori: 'Belanja & Kebutuhan', bulan: '2026-11', jumlah: 500000 }
  ]);
  const kat = sb.__els.budgetKategori || sb.document.getElementById('budgetKategori');
  const jml = sb.document.getElementById('budgetJumlah');
  kat.value = 'Belanja & Kebutuhan';
  jml.value = '';
  sb.renderBudgeting();
  // Render mengisi karena kolom masih kosong.
  assert.equal(jml.value, '500.000', 'render harus mengisi jumlah tersimpan bila kolom kosong');
  // Ganti kategori lewat change event -> terisi nilai kategori baru.
  jml.value = '';
  kat.value = 'Belanja & Kebutuhan';
  kat.dispatch('change');
  assert.equal(jml.value, '500.000', 'change kategori harus mengisi jumlah tersimpan');
});

test('QA-5 ganti ke kategori tanpa budget mengosongkan kolom', () => {
  const sb = loadBudgetSandbox([
    { id: 'b1', kategori: 'Belanja & Kebutuhan', bulan: '2026-11', jumlah: 500000 }
  ]);
  const kat = sb.document.getElementById('budgetKategori');
  const jml = sb.document.getElementById('budgetJumlah');
  kat.value = 'Belanja & Kebutuhan';
  jml.value = '';
  sb.renderBudgeting();
  assert.equal(jml.value, '500.000');
  kat.value = 'Transport';
  kat.dispatch('change');
  assert.equal(jml.value, '', 'kategori tanpa budget tersimpan harus menampilkan kolom kosong, bukan nilai kategori sebelumnya');
});

test('QA-5 render ulang TIDAK menimpa angka yang sedang diketik', () => {
  const sb = loadBudgetSandbox([
    { id: 'b1', kategori: 'Belanja & Kebutuhan', bulan: '2026-11', jumlah: 500000 }
  ]);
  const kat = sb.document.getElementById('budgetKategori');
  const jml = sb.document.getElementById('budgetJumlah');
  kat.value = 'Belanja & Kebutuhan';
  jml.value = '750.000'; // sedang diketik, belum disimpan
  sb.renderBudgeting();
  assert.equal(jml.value, '750.000', 'render ulang (mis. setelah sinkronisasi) tidak boleh menghapus input yang belum disimpan');
});

test('QA-5 simpan budget mempertahankan nilai di form (tidak reset ke 0)', async () => {
  const sb = loadBudgetSandbox([]);
  const kat = sb.document.getElementById('budgetKategori');
  const jml = sb.document.getElementById('budgetJumlah');
  sb.renderBudgeting();
  kat.value = 'Transport';
  jml.value = '250.000';
  await sb.saveBudget();
  assert.equal(sb.__errors.length, 0, 'tidak boleh ada error saat simpan');
  const saveCall = sb.__calls.find((c) => c.fn === 'api_saveBudget');
  assert.ok(saveCall, 'api_saveBudget harus dipanggil');
  assert.equal(saveCall.args[0], 'Transport');
  assert.equal(saveCall.args[1], '2026-11');
  assert.equal(saveCall.args[2], 250000);
  assert.equal(jml.value, '250.000', 'setelah simpan sukses, form harus tetap menampilkan nilai yang baru disimpan (bukan kosong/0)');
  // Nilai tersimpan juga harus bisa dibaca kembali lewat prefill.
  jml.value = '';
  kat.dispatch('change');
  assert.equal(jml.value, '250.000', 'nilai yang baru disimpan harus muncul lagi saat kategori dipilih ulang');
});

test('QA-5 sumber: saveBudget tidak lagi mengosongkan kolom; prefill terikat change', () => {
  assert.doesNotMatch(uiBudgetJs, /getElementById\('budgetJumlah'\)\.value = '';/, 'saveBudget tidak boleh lagi mengosongkan budgetJumlah');
  assert.match(uiBudgetJs, /function fillBudgetAmountForCategory\(\)/, 'helper fillBudgetAmountForCategory harus ada');
  assert.match(uiBudgetJs, /addEventListener\('change', fillBudgetAmountForCategory\)/, 'perubahan kategori harus memicu prefill');
  assert.match(uiBudgetJs, /document\.getElementById\('budgetJumlah'\)\.value = formatNominalInputValue\(jumlah\)/, 'setelah simpan, kolom diisi nilai yang baru disimpan');
});
