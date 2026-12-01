const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const FinanceAnalysis = require('../web/finance-analysis.js');

// v3.20.29 (PR #29) — URUTAN DASHBOARD GLOBAL, diminta Liandi 29 Nov 2026:
//   (1) Net worth → (2) Cashflow runway → (3) Dompet → (4) Due recurring
//   → (5) Kalender — SAMA di semua tema, desktop + HP, semua pengguna.
// Urutan khusus mobile Fase A (kalender order-1 di atas Dompet/Utang,
// tests/dash-a2-widget-konten.test.js A2/9) DICABUT dan diganti urutan
// global ini. Tes ini mengunci urutan dari DOM HASIL PARSE (pohon
// elemen dalam urutan dokumen — persis urutan yang dihasilkan browser
// saat mem-parse HTML), BUKAN dari string mentah, plus satu render
// nyata lewat vm: fungsi render runway + banner due recurring
// (web/ui-feat-recurring.js) harus mengisi wadahnya DI TEMPAT, tanpa
// memindah seksi. Aturan keras: urutan VISUAL harus sama dengan DOM
// di 360px maupun 1280px — karena itu tidak boleh ada class order-*
// (trik CSS order) di dashboard sama sekali.

const dashboardHtml = fs.readFileSync('src/dashboard.html', 'utf8');

/* ============================================================
   Parser HTML mini: membangun pohon elemen dalam urutan dokumen.
   Cukup untuk markup dashboard (tag, id, class, komentar, void).
   ============================================================ */

const VOID = new Set(['input', 'img', 'br', 'hr', 'meta', 'link', 'source']);

function parseHtml(html) {
  const root = { tag: '#root', id: null, cls: '', children: [], parent: null };
  const stack = [root];
  // komentar | tag buka/tutup | teks (teks diabaikan)
  const re = /<!--[\s\S]*?-->|<\/?[a-zA-Z][^>]*>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const tok = m[0];
    if (tok.startsWith('<!--')) continue;
    const closing = tok.startsWith('</');
    const nameMatch = tok.match(/^<\/?([a-zA-Z][a-zA-Z0-9-]*)/);
    if (!nameMatch) continue;
    const tag = nameMatch[1].toLowerCase();
    if (closing) {
      while (stack.length > 1 && stack[stack.length - 1].tag !== tag) stack.pop();
      if (stack.length > 1) stack.pop();
      continue;
    }
    const idMatch = tok.match(/\sid="([^"]*)"/);
    const clsMatch = tok.match(/\sclass="([^"]*)"/);
    const node = {
      tag,
      id: idMatch ? idMatch[1] : null,
      cls: clsMatch ? clsMatch[1] : '',
      children: [],
      parent: stack[stack.length - 1]
    };
    stack[stack.length - 1].children.push(node);
    const selfClosing = tok.endsWith('/>') || VOID.has(tag);
    if (!selfClosing) stack.push(node);
  }
  return root;
}

function walk(node, out) {
  out.push(node);
  for (const child of node.children) walk(child, out);
  return out;
}

const tree = parseHtml(dashboardHtml);
const docNodes = walk(tree, []);
const docPos = new Map(docNodes.map((n, i) => [n, i]));

function byId(id) {
  const found = docNodes.find((n) => n.id === id);
  assert.ok(found, `elemen #${id} harus ada di src/dashboard.html`);
  return found;
}

function ancestors(node) {
  const out = [];
  let cur = node.parent;
  while (cur && cur.tag !== '#root') { out.push(cur); cur = cur.parent; }
  return out;
}

// Jangkar kelima seksi (id elemen yang dibaca JS / snapshot widget).
const HERO_VALUE = byId('dash-total-aset'); // nilai di dalam hero net worth
const RUNWAY = byId('cashflowRunwayStrip');
const WALLET_PANEL = byId('wallet-panel');
const DUE = byId('recurringDueBanner');
const CALENDAR_GRID = byId('kalenderGrid');

// Akar kartu tiap seksi (untuk cek "di luar grid" / "anak langsung").
function heroCard() {
  return ancestors(HERO_VALUE).find((n) => n.cls.includes('brand-gradient'));
}
function walletCard() {
  // kartu Dompet = leluhur #wallet-panel yang anak langsung #view-dashboard
  return ancestors(WALLET_PANEL).find((n) => n.parent && n.parent.id === 'view-dashboard');
}
function calendarCard() {
  return ancestors(CALENDAR_GRID).find((n) => n.cls.includes('mk-card-surface'));
}

/* ============================================================
   1 — Urutan DOM kelima seksi (dari pohon hasil parse)
   ============================================================ */

test('urutan global: net worth → runway → dompet → due recurring → kalender (DOM hasil parse)', () => {
  assert.ok(heroCard(), 'hero net worth (brand-gradient, berisi #dash-total-aset) harus ada');
  assert.ok(walletCard(), 'kartu Dompet harus anak langsung #view-dashboard (alur utama, bukan di grid)');
  const order = [HERO_VALUE, RUNWAY, WALLET_PANEL, DUE, CALENDAR_GRID];
  const names = ['net worth (#dash-total-aset)', 'runway (#cashflowRunwayStrip)',
    'dompet (#wallet-panel)', 'due recurring (#recurringDueBanner)', 'kalender (#kalenderGrid)'];
  for (let i = 0; i < order.length - 1; i++) {
    assert.ok(docPos.get(order[i]) < docPos.get(order[i + 1]),
      `${names[i]} harus SEBELUM ${names[i + 1]} di DOM (posisi ${docPos.get(order[i])} vs ${docPos.get(order[i + 1])})`);
  }
});

test('net worth = hero: label Kekayaan Bersih + rumus Saldo Aktif + Aset + Piutang − Utang', () => {
  const hero = heroCard();
  assert.match(dashboardHtml, /data-i18n="dash\.networth">KEKAYAAN BERSIH</,
    'hero memakai label kamus dash.networth (Kekayaan Bersih / Net Worth), bukan "Total Aset"');
  assert.match(dashboardHtml, /Total Kekayaan = Saldo Aktif \+ Aset \+ Piutang - Utang/,
    'rumus net worth harus tertulis di hero');
  assert.ok(docPos.get(hero) < docPos.get(byId('quickAddCard')), 'hero harus di atas Catat Kilat');
});

/* ============================================================
   2 — Seksi non-target: posisi relatif dipertahankan
   ============================================================ */

test('non-target: quickAdd tepat di bawah hero; tren di dalam hero dan budget/startHere di antara runway dan dompet', () => {
  const pos = (id) => docPos.get(byId(id));
  assert.ok(pos('dash-total-aset') < pos('quickAddCard') && pos('quickAddCard') < pos('cashflowRunwayStrip'),
    'Catat Kilat tetap tepat di bawah hero, sebelum runway');
  for (const id of ['budgetStrip', 'startHereCard']) {
    assert.ok(pos('cashflowRunwayStrip') < pos(id) && pos(id) < pos('wallet-panel'),
      `#${id} harus tetap di antara runway dan dompet`);
  }
  assert.ok(pos('budgetStrip') < pos('startHereCard'));
  assert.ok(pos('dash-total-aset') < pos('dashTrendCard') && pos('dashTrendCard') < pos('quickAddCard'));
});

test('non-target: Transaksi Terakhir di bawah kalender; Utang & Piutang sesudah kalender', () => {
  const pos = (id) => docPos.get(byId(id));
  assert.ok(pos('kalenderGrid') < pos('dashRecentList'), 'Transaksi Terakhir tetap di bawah kalender');
  assert.ok(pos('kalenderGrid') < pos('dash-hutang') && pos('kalenderGrid') < pos('dash-piutang'),
    'Utang & Piutang tetap sesudah kalender');
});

/* ============================================================
   3 — Tanpa trik CSS order: visual = DOM di 360px DAN 1280px
   ============================================================ */

test('tanpa class order-*: tidak ada order-1/2/first/last di class mana pun (visual = DOM)', () => {
  // \b agar "border-2" pada spinner tren tidak ikut tercocok.
  for (const node of docNodes) {
    assert.doesNotMatch(node.cls, /\border-(first|last|none|\d+)\b/,
      `class order-* terlarang di <${node.tag}${node.id ? ` id="${node.id}"` : ''}>: "${node.cls}"`);
  }
  assert.doesNotMatch(dashboardHtml, /class="[^"]*\border-[12]\b/,
    'class order-1/order-2 Fase A tidak boleh tersisa');
});

test('struktur visual: dompet + due di luar grid (baris penuh); grid hanya kalender + utang', () => {
  const grid = docNodes.find((n) => n.cls.includes('xl:grid-cols-12'));
  assert.ok(grid, 'grid xl:grid-cols-12 harus ada');
  const inGrid = new Set(walk(grid, []).map((n) => n.id).filter(Boolean));
  assert.ok(inGrid.has('kalenderGrid') && inGrid.has('dash-hutang'),
    'grid berisi kalender + Utang & Piutang');
  assert.ok(!inGrid.has('wallet-panel') && !inGrid.has('recurringDueBanner'),
    'dompet dan due recurring TIDAK boleh di dalam grid (keduanya baris penuh di atas grid)');
  assert.equal(DUE.parent.id, 'view-dashboard', 'banner due harus anak langsung #view-dashboard');
  assert.equal(walletCard().parent.id, 'view-dashboard', 'kartu Dompet harus anak langsung #view-dashboard');
  // Desktop 1280px (xl): kolom kiri 7/12 = kalender (+ Transaksi
  // Terakhir), kolom kanan 5/12 = Utang; kiri mendahului kanan di DOM,
  // jadi urutan baca kiri→kanan sama dengan DOM. Mobile 360px:
  // grid-cols-1 (satu kolom) → urutan visual = urutan DOM. Karena
  // dompet + due sudah di luar grid sebagai baris penuh, urutan visual
  // kelima seksi = urutan DOM di KEDUA viewport — tanpa class order.
  const leftCol = docNodes.find((n) => n.cls.includes('xl:col-span-7'));
  const rightCol = docNodes.find((n) => n.cls.includes('xl:col-span-5'));
  assert.ok(leftCol && rightCol, 'kolom grid 7/12 + 5/12 harus ada');
  assert.ok(docPos.get(leftCol) < docPos.get(rightCol), 'kolom kalender (kiri) harus sebelum kolom utang (kanan)');
  assert.ok(walk(leftCol, []).some((n) => n.id === 'kalenderGrid'), 'kalender harus di kolom kiri');
  assert.ok(walk(rightCol, []).some((n) => n.id === 'dash-hutang'), 'utang harus di kolom kanan');
  assert.ok(!walk(rightCol, []).some((n) => n.id === 'wallet-panel'), 'dompet TIDAK boleh di kolom kanan');
});

/* ============================================================
   4 — Render nyata (vm): runway + banner mengisi wadah DI TEMPAT
   ============================================================ */

function fakeEl() {
  const classes = new Set();
  return {
    innerHTML: '', textContent: '', style: {}, dataset: {},
    classList: {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c)
    },
    _classes: classes
  };
}

test('render: runway + due banner terisi di wadah yang sama, urutan DOM tidak berubah', () => {
  // Wadah dalam urutan dokumen (dari pohon hasil parse).
  const ids = ['dash-total-aset', 'cashflowRunwayStrip', 'wallet-panel', 'recurringDueBanner', 'kalenderGrid'];
  const elements = {};
  for (const id of ids) elements[id] = fakeEl();
  const orderBefore = ids.map((id) => docPos.get(byId(id)));

  const recurringJs = fs.readFileSync('web/ui-feat-recurring.js', 'utf8');
  const sandbox = {
    document: { getElementById: (id) => elements[id] || null },
    // maybeAutoPostDueRecurring (async, dipanggil tanpa await dari
    // checkAndRenderDueRecurringBanner) membaca navigator.onLine —
    // tanpa ini ia melempar ReferenceError sesudah tes selesai.
    navigator: { onLine: true },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    FinanceAnalysis,
    isDataReady: true,
    console: { warn: () => {}, error: () => {}, log: () => {} },
    setTimeout, clearTimeout,
    formatRupiah: (n) => `Rp ${Number(n || 0).toLocaleString('id-ID')}`,
    escapeHtmlJS: (v) => String(v == null ? '' : v),
    renderHtml: (el, html) => { if (el) el.innerHTML = html == null ? '' : String(html); },
    localToday: () => '2026-11-18',
    t: (k) => k,
    DB: {
      transactions: [],
      wallets: [{ id: 'w1', name: 'BCA', kind: 'bank', openingBalance: 10000000 }],
      assets: [], goals: [],
      currentPeriod: '2026-11', payrollDay: 1, primaryBankWalletId: '',
      recurring: [
        { id: 'r1', tipe: 'Pengeluaran', kategori: 'Listrik', nominal: 350000, dayOfMonth: 5, active: true },
        // r2 jatuh tempo 15 Nov, belum tercatat -> banner HARUS tampil
        { id: 'r2', tipe: 'Pengeluaran', kategori: 'Internet', nominal: 400000, dayOfMonth: 15, active: true }
      ],
      transfers: [], snapshots: []
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(recurringJs, sandbox, { filename: 'ui-feat-recurring.js' });

  // Render nyata: runway (strip) + banner due (kedua fungsi diekspor
  // ke root oleh ui-feat-recurring.js; checkAndRenderDueRecurringBanner
  // juga memanggil renderCashflowRunwayStrip di dalamnya).
  sandbox.checkAndRenderDueRecurringBanner();

  assert.match(elements.cashflowRunwayStrip.innerHTML, /Cashflow Runway/,
    'strip runway harus terisi oleh render nyata');
  assert.equal(elements.cashflowRunwayStrip.classList.contains('hide'), false,
    'strip runway tidak boleh tersembunyi sesudah render');
  assert.match(elements.recurringDueBanner.innerHTML, /Internet/,
    'banner due harus menampilkan tagihan jatuh tempo (Internet) sesudah render nyata');
  assert.equal(elements.recurringDueBanner.classList.contains('hide'), false,
    'banner due tidak boleh tersembunyi bila ada tagihan jatuh tempo');

  // Render hanya mengisi innerHTML wadah — tidak memindah/mengganti
  // node: urutan dokumen kelima jangkar tetap sama.
  const orderAfter = ids.map((id) => docPos.get(byId(id)));
  assert.deepEqual(orderAfter, orderBefore, 'urutan DOM kelima seksi tidak boleh berubah oleh render JS');
  for (let i = 0; i < orderAfter.length - 1; i++) {
    assert.ok(orderAfter[i] < orderAfter[i + 1], `sesudah render: ${ids[i]} tetap sebelum ${ids[i + 1]}`);
  }
});

/* ============================================================
   5 — Tidak ada JS yang memindah kelima seksi saat runtime
   ============================================================ */

test('tidak ada JS yang memindah seksi dashboard (append/insert/replace pada id seksi)', () => {
  const sectionIds = ['dash-total-aset', 'cashflowRunwayStrip', 'wallet-panel', 'recurringDueBanner', 'kalenderGrid'];
  const moveRe = /\b(appendChild|insertBefore|insertAdjacentElement|prepend|replaceChildren)\b|\.(append|before|after)\(/;
  const webDir = 'web';
  for (const file of fs.readdirSync(webDir).filter((f) => f.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(webDir, file), 'utf8');
    for (const line of src.split('\n')) {
      for (const id of sectionIds) {
        if (line.includes(id) && moveRe.test(line)) {
          assert.fail(`${file}: baris memindah #${id}: ${line.trim()}`);
        }
      }
    }
  }
});

test('tidak ada pengaturan urutan per-pengguna: tidak ada kunci localStorage/setting urutan dashboard', () => {
  // Bila suatu hari ada, DEFAULT-nya harus urutan global v3.20.29.
  // Hari ini: tidak ada — grep seluruh web/ + src/ untuk kunci urutan.
  const allSrc = fs.readdirSync('web').filter((f) => f.endsWith('.js'))
    .map((f) => fs.readFileSync(path.join('web', f), 'utf8')).join('\n')
    + fs.readFileSync('src/dashboard.html', 'utf8');
  assert.doesNotMatch(allSrc, /mk_dash_order|dashOrder|dashboardOrder|dashboard_order|sectionOrder/i,
    'tidak boleh ada kunci pengaturan urutan dashboard (bila ada, default-nya wajib urutan global)');
});
