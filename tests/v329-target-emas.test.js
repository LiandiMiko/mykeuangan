// v3.29 — target keuangan dalam gram emas.
// Mengunci: validasi setting goalGoldGrams (strict/longgar, batas
// gram > 0 dan <= 100.000, ukuran), harga per gram dari aset emas
// (value ÷ gram) atau manual, konversi gram <-> rupiah, kartu goal
// (progres gram + estimasi harga kini, tanpa tulis saat render),
// hapus goal membersihkan entri, jalur simpan pola categoryIcons
// (server, demo, offline, cache, muat awal, backup/restore) tanpa
// migrasi, dan modul form dimuat malas.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = (p) => fs.readFileSync(p, 'utf8');
const FP = require('../web/finance-pro.js');
const Core = require('../web/finance-analysis-core.js');

function i18nId() {
  const html = read('src/i18n.html');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  return vm.runInNewContext(`${script}\n({ id: I18N.id, en: I18N.en });`, {
    localStorage: { getItem: () => 'id', setItem: () => {} },
    document: { addEventListener: () => {}, querySelectorAll: () => [] },
    window: {}
  });
}
const DICT = i18nId();

test('v3.29 emas: validasi ketat goalGoldGrams (gram > 0 dan <= 100.000, angka, tanggal, kolom, ukuran)', () => {
  const ok = FP.normalizeGoalGoldGrams({
    'g-1': { grams: 10 },
    '9f1c2d3e-aaaa-bbbb-cccc-0123456789ab': { grams: 2.12345, manualPricePerGram: 2450000.4, priceUpdatedAt: '2026-12-28' },
    max: { grams: 100000 }
  }, { strict: true });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(JSON.parse(JSON.stringify(ok.map)), {
    'g-1': { grams: 10 },
    '9f1c2d3e-aaaa-bbbb-cccc-0123456789ab': { grams: 2.123, manualPricePerGram: 2450000, priceUpdatedAt: '2026-12-28' },
    max: { grams: 100000 }
  });
  const bad = [
    [{ a: { grams: 0 } }, /lebih dari 0/],
    [{ a: { grams: -1 } }, /lebih dari 0/],
    [{ a: { grams: 100000.001 } }, /100\.000/],
    [{ a: { grams: '5' } }, /angka/],
    [{ a: { grams: NaN } }, /lebih dari 0/],
    [{ a: { grams: Infinity } }, /lebih dari 0/],
    [{ a: { grams: 1, manualPricePerGram: -5 } }, /Harga emas manual/],
    [{ a: { grams: 1, manualPricePerGram: '2000000' } }, /Harga emas manual/],
    [{ a: { grams: 1, manualPricePerGram: 1e12 } }, /Harga emas manual/],
    [{ a: { grams: 1, priceUpdatedAt: '2026-02-30' } }, /Tanggal/],
    [{ a: { grams: 1, catatan: '<img>' } }, /tidak dikenal/],
    [{ 'bad id': { grams: 1 } }, /ID target/],
    [{ ['x'.repeat(65)]: { grams: 1 } }, /ID target/],
    [{ a: [1] }, /tidak valid/],
    [[], /tidak valid/],
    ['rusak', /tidak valid/]
  ];
  for (const [input, re] of bad) {
    const res = FP.normalizeGoalGoldGrams(input, { strict: true });
    assert.ok(res.errors.length > 0, JSON.stringify(input).slice(0, 60));
    assert.match(res.errors.join(' '), re, JSON.stringify(input).slice(0, 60));
  }
  const many = {};
  for (let i = 0; i < 101; i += 1) many['g' + i] = { grams: 1 };
  assert.match(FP.normalizeGoalGoldGrams(many, { strict: true }).errors.join(' '), /maks 100/);
  assert.equal(Object.keys(FP.normalizeGoalGoldGrams(many).map).length, 100, 'baca longgar memotong ke 100 entri');
  // Baca longgar: entri rusak dibuang, sisanya dipakai, tanpa error.
  const lenient = FP.normalizeGoalGoldGrams({ a: { grams: 0 }, b: { grams: '3,5' }, c: { grams: '3.5', extra: 1 } });
  assert.deepEqual(lenient.errors, []);
  assert.deepEqual(JSON.parse(JSON.stringify(lenient.map)), { c: { grams: 3.5 } });
  assert.deepEqual(FP.normalizeGoalGoldGrams(null).map, {});
  assert.equal(FP.GOAL_GOLD_MAX_GRAMS, 100000);
});

test('v3.29 emas: harga per gram dari aset emas (value ÷ gram), manual bila tanpa aset, sumber + tanggal', () => {
  const assets = [
    { id: 'a1', type: 'Emas', name: 'Antam', quantity: 10, value: 25000000 },
    { id: 'a2', type: 'emas', name: 'UBS', quantity: 5, value: 12650000 },
    { id: 'a3', type: 'Crypto', name: 'BTC', quantity: 1, value: 1500000000 },
    { id: 'a4', type: 'emas', name: 'Kosong', quantity: 0, value: 0 }
  ];
  const history = [
    { asset_id: 'a1', created_at: '2026-12-20T01:00:00Z' },
    { asset_id: 'a2', created_at: '2026-12-27T23:30:00Z' },
    { asset_id: 'a3', created_at: '2026-12-28T05:00:00Z' }
  ];
  const p = FP.goalGoldAssetPrice(assets, history);
  assert.equal(p.price, Math.round(37650000 / 15), 'rata-rata tertimbang');
  assert.equal(p.source, 'asset');
  assert.equal(p.assetCount, 2);
  assert.equal(p.assetName, '');
  assert.equal(p.updatedAt, '2026-12-27T23:30:00Z', 'riwayat terbaru aset emas saja');
  assert.equal(FP.goalGoldAssetPrice([assets[0]], []).assetName, 'Antam');
  assert.equal(FP.goalGoldAssetPrice([assets[2], assets[3]], history), null);
  const entry = { grams: 10, manualPricePerGram: 2400000, priceUpdatedAt: '2026-12-01' };
  assert.equal(FP.resolveGoalGoldPrice(entry, assets, history).source, 'asset', 'aset emas menang');
  assert.deepEqual(FP.resolveGoalGoldPrice(entry, [], []), { price: 2400000, source: 'manual', assetCount: 0, assetName: '', updatedAt: '2026-12-01' });
  assert.equal(FP.resolveGoalGoldPrice({ grams: 1 }, [], []).price, null, 'tanpa harga: tidak dikarang');
});

test('v3.29 emas: konversi gram <-> rupiah, progres gram, tombol perbarui hanya bila bergeser berarti', () => {
  assert.equal(FP.goalGoldTargetAmount(10, 2500000), 25000000);
  assert.equal(FP.goalGoldTargetAmount(2.5, 2499999), 6249998, 'dibulatkan ke rupiah');
  assert.equal(FP.goalGoldTargetAmount(0, 2500000), null);
  assert.equal(FP.goalGoldTargetAmount(1, null), null);
  const goal = { id: 'g', currentAmount: 5875000, targetAmount: 25000000 };
  const prog = FP.goalGoldProgress(goal, { grams: 10 }, { price: 2500000 });
  assert.equal(prog.gramsSaved, 2.35);
  assert.equal(prog.percent, 23.5);
  assert.equal(prog.estimate, 25000000);
  assert.equal(prog.needsUpdate, false, 'harga sama dengan saat simpan');
  const moved = FP.goalGoldProgress(goal, { grams: 10 }, { price: 2560000 });
  assert.equal(moved.estimate, 25600000);
  assert.equal(moved.diff, 600000);
  assert.equal(moved.needsUpdate, true);
  assert.equal(FP.goalGoldProgress(goal, { grams: 10 }, { price: 2510000 }).needsUpdate, false, '+0,4%: riak harian diabaikan');
  assert.equal(FP.goalGoldProgress({ currentAmount: 0, targetAmount: 100000 }, { grams: 0.04 }, { price: 2524000 }).needsUpdate, false, 'selisih < Rp 1.000');
  const done = FP.goalGoldProgress({ currentAmount: 30000000, targetAmount: 25000000 }, { grams: 10 }, { price: 2500000 });
  assert.equal(done.percent, 100, 'persen dibatasi 100');
  const noPrice = FP.goalGoldProgress(goal, { grams: 10 }, { price: null });
  assert.equal(noPrice.gramsSaved, null);
  assert.equal(noPrice.needsUpdate, false);
  assert.equal(FP.goalGoldProgress(goal, null, { price: 1 }), null);
});

function makeContainer() {
  return { dataset: {}, _html: '', addEventListener(type, fn) { this._click = fn; } };
}
function loadDashboard(DB, extra = {}) {
  const calls = [];
  const container = makeContainer();
  const sandbox = Object.assign({
    console, DB, FinancePro: FP, FinanceAnalysis: Core, currentLang: 'id',
    document: { addEventListener() {}, querySelectorAll: () => [], getElementById: (id) => (id === 'financialGoals' ? container : null), documentElement: { classList: { contains: () => false } } },
    escapeHtmlJS: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    escapeAttrJS: (s) => String(s == null ? '' : s),
    formatRupiah: (n) => 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID') + ',00',
    t: (k) => DICT.id[k] || k,
    mkActionAttrs: (a, args) => `data-action="${a}"${args ? ` data-args='${JSON.stringify(args)}'` : ''}`,
    renderHtml: (el, html) => { el._html = html; },
    callServer: async (op, ...args) => { calls.push([op, args]); return extra.responses && extra.responses[op] ? extra.responses[op](...args) : {}; },
    refreshFromServer: async () => {},
    showActionError: (e) => { throw e; },
    getSwalClass: () => '',
    Swal: { fire: async () => ({ isConfirmed: true }) }
  }, extra.globals || {});
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-dashboard.js'), sandbox, { filename: 'ui-dashboard.js' });
  return { sandbox, container, calls };
}

test('v3.29 emas: kartu goal menampilkan "x,xx g dari y g" + estimasi harga kini, tanpa menulis saat render', () => {
  const DB = {
    wallets: [], transactions: [],
    assets: [{ id: 'a1', type: 'Emas', name: 'Antam <b>', quantity: 4, value: 10240000 }],
    assetHistory: [{ asset_id: 'a1', created_at: '2026-12-27T03:00:00Z' }],
    goals: [
      { id: 'g-emas', name: 'Emas Haji', targetAmount: 25000000, currentAmount: 5875000, targetDate: '' },
      { id: 'g-biasa', name: 'Dana Darurat', targetAmount: 10000000, currentAmount: 2500000, targetDate: '' }
    ],
    goalGoldGrams: { 'g-emas': { grams: 10 } }
  };
  const { sandbox, container, calls } = loadDashboard(DB);
  sandbox.renderFinancialGoals();
  const html = container._html;
  const cards = html.split('<article').slice(1);
  assert.equal(cards.length, 2, 'tidak ada <article> bersarang (badge goal dipasang per indeks)');
  // Harga kini 10.240.000 / 4 g = 2.560.000/g -> 5.875.000 / 2.560.000 = 2,29 g.
  assert.match(cards[0], /2,29 g dari 10 g/);
  assert.match(cards[0], /Target emas: 10 g · tersimpan Rp 25\.000\.000/);
  assert.match(cards[0], /≈ Rp 25\.600\.000 \(Rp 2\.560\.000\/g\)/);
  assert.match(cards[0], /Antam &lt;b&gt;/, 'nama aset di-escape');
  assert.match(cards[0], /data-action="refreshGoalGoldTarget" data-args='\["g-emas"\]'[^>]*min-h-11/, 'tombol perbarui (target sentuh 44px)');
  assert.match(cards[0], /aria-valuetext="2,29 g dari 10 g"/);
  assert.doesNotMatch(cards[1], /mk-goal-gold|refreshGoalGoldTarget/, 'goal rupiah biasa tidak berubah');
  assert.match(cards[1], /Rp 2\.500\.000/);
  assert.deepEqual(calls, [], 'render tidak pernah menulis');
  // Harga sama dengan target tersimpan: tombol tidak tampil.
  DB.assets[0].value = 10000000;
  sandbox.renderFinancialGoals();
  assert.doesNotMatch(container._html, /refreshGoalGoldTarget/);
  // Tanpa aset emas + tanpa harga manual: info jujur, persen rupiah.
  DB.assets = [];
  sandbox.renderFinancialGoals();
  assert.match(container._html, /Harga emas belum ada/);
  assert.deepEqual(calls, []);
});

test('v3.29 emas: hapus goal membersihkan entri goalGoldGrams-nya lewat patch satu entri', async () => {
  // Peta server sudah berisi gram g-2 terbaru dari perangkat lain (7 g);
  // DB perangkat ini masih basi (1 g). Patch null tidak boleh
  // mengembalikan g-2 ke nilai basi.
  const server = { 'g-1': { grams: 5 }, 'g-2': { grams: 7 } };
  const DB = {
    wallets: [], transactions: [], assets: [],
    goals: [{ id: 'g-1', name: 'A', targetAmount: 1, currentAmount: 0, version: 2 }, { id: 'g-2', name: 'B', targetAmount: 1, currentAmount: 0 }],
    goalGoldGrams: { 'g-1': { grams: 5 }, 'g-2': { grams: 1 } }
  };
  const { sandbox, calls } = loadDashboard(DB, {
    responses: {
      api_deleteGoal: (id) => ({ deletedGoalId: id }),
      api_saveGoalGoldGrams: (patch) => ({ goalGoldGrams: FP.applyGoalGoldPatches(server, FP.normalizeGoalGoldPatch(patch).patches) })
    }
  });
  await sandbox.deleteGoal('g-1');
  assert.deepEqual(calls.map((c) => c[0]), ['api_deleteGoal', 'api_saveGoalGoldGrams']);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1][1][0])), { goalId: 'g-1', entry: null }, 'patch, bukan peta utuh');
  assert.deepEqual(JSON.parse(JSON.stringify(DB.goalGoldGrams)), { 'g-2': { grams: 7 } }, 'peta dari server: g-2 tidak kembali basi');
  calls.length = 0;
  await sandbox.deleteGoal('g-2-tanpa-emas');
  assert.deepEqual(calls.map((c) => c[0]), ['api_deleteGoal'], 'goal tanpa entri emas: tidak ada tulis tambahan');
  // Antrean offline (respons tanpa peta): patch diterapkan lokal.
  const offline = loadDashboard({ wallets: [], transactions: [], assets: [], goals: [{ id: 'g-1' }], goalGoldGrams: { 'g-1': { grams: 5 }, 'g-9': { grams: 2 } } },
    { responses: { api_deleteGoal: (id) => ({ deletedGoalId: id }), api_saveGoalGoldGrams: () => ({ _offlineQueued: true }) } });
  await offline.sandbox.deleteGoal('g-1');
  assert.deepEqual(JSON.parse(JSON.stringify(offline.sandbox.DB.goalGoldGrams)), { 'g-9': { grams: 2 } });
});

test('v3.29 emas: patch { goalId, entry | null } — tidak menghapus entri goal lain, null menghapus satu, validasi strict', () => {
  const base = { a: { grams: 1 }, b: { grams: 2, manualPricePerGram: 2400000, priceUpdatedAt: '2026-12-01' } };
  const set = FP.normalizeGoalGoldPatch({ goalId: 'c', entry: { grams: 3 } });
  assert.deepEqual(set.errors, []);
  assert.deepEqual(JSON.parse(JSON.stringify(FP.applyGoalGoldPatches(base, set.patches))), Object.assign({}, base, { c: { grams: 3 } }));
  const del = FP.normalizeGoalGoldPatch({ goalId: 'a', entry: null });
  assert.deepEqual(JSON.parse(JSON.stringify(FP.applyGoalGoldPatches(base, del.patches))), { b: base.b }, 'null menghapus satu entri saja');
  const many = FP.normalizeGoalGoldPatch({ patches: [{ goalId: 'a', entry: { grams: 9 } }, { goalId: 'b', entry: null }] });
  assert.deepEqual(JSON.parse(JSON.stringify(FP.applyGoalGoldPatches(base, many.patches))), { a: { grams: 9 } });
  for (const bad of [
    null, [], 'x', { goalId: 'a' }, { entry: null }, { goalId: 'a b', entry: null }, { goalId: 5, entry: null },
    { goalId: 'a', entry: { grams: 0 } }, { goalId: 'a', entry: { grams: '3' } }, { goalId: 'a', entry: null, extra: 1 },
    { patches: [] }, { patches: [{ goalId: 'a', entry: null }], goalId: 'b' }, { patches: new Array(101).fill({ goalId: 'a', entry: null }) }
  ]) {
    const res = FP.normalizeGoalGoldPatch(bad);
    assert.ok(res.errors.length > 0, JSON.stringify(bad).slice(0, 60));
    assert.deepEqual(res.patches, []);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(FP.pruneGoalGoldMap(base, ['b']))), { b: base.b });
  assert.deepEqual(FP.pruneGoalGoldMap(base, null), base, 'daftar goal tidak diketahui: tidak dipangkas');
});

function loadAdminHandlers(server) {
  const writes = [];
  const fakeSb = {
    from(table) {
      if (table === 'settings') {
        return { select: () => ({ eq: (_k, key) => ({ maybeSingle: async () => ({ data: server.settings[key] !== undefined ? { value: server.settings[key] } : null, error: null }) }) }) };
      }
      if (table === 'financial_goals') return { select: async () => ({ data: server.goals.map((id) => ({ id })), error: null }) };
      throw new Error('tabel tak terduga ' + table);
    }
  };
  const sandbox = {
    console, FinancePro: FP,
    __mkSb: {
      sb: fakeSb, handlers: {},
      fail: (e) => { if (e) throw e; },
      fetchAll: async () => [],
      setSetting: async (key, value) => { writes.push([key, value]); server.settings[key] = value; }
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/supabase-admin.js'), sandbox, { filename: 'supabase-admin.js' });
  return { handlers: sandbox.__mkSb.handlers, writes };
}

test('v3.29 emas: api_saveGoalGoldGrams membaca peta TERKINI dari server, menerapkan patch, memangkas goal yang hilang', async () => {
  const server = {
    settings: { goalGoldGrams: JSON.stringify({ 'g-a': { grams: 4 }, 'g-b': { grams: 7 }, 'g-hilang': { grams: 1 } }) },
    goals: ['g-a', 'g-b', 'g-c']
  };
  const { handlers, writes } = loadAdminHandlers(server);
  const res = await handlers.api_saveGoalGoldGrams({ goalId: 'g-c', entry: { grams: 2.5 } });
  assert.deepEqual(JSON.parse(JSON.stringify(res.goalGoldGrams)), { 'g-a': { grams: 4 }, 'g-b': { grams: 7 }, 'g-c': { grams: 2.5 } },
    'entri goal lain dari server tetap; goal yang sudah dihapus dipangkas');
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0], 'goalGoldGrams');
  const del = await handlers.api_saveGoalGoldGrams({ goalId: 'g-a', entry: null });
  assert.deepEqual(JSON.parse(JSON.stringify(del.goalGoldGrams)), { 'g-b': { grams: 7 }, 'g-c': { grams: 2.5 } });
  await assert.rejects(handlers.api_saveGoalGoldGrams({ goalId: 'g-b', entry: { grams: 0 } }), /lebih dari 0/);
  await assert.rejects(handlers.api_saveGoalGoldGrams({ 'g-b': { grams: 1 } }), /tidak valid/, 'peta utuh gaya lama ditolak');
  assert.equal(writes.length, 2, 'patch tidak valid tidak menulis');
  const merged = await handlers.api_saveGoalGoldGrams({ patches: [{ goalId: 'g-a', entry: { grams: 1 } }, { goalId: 'g-b', entry: null }] });
  assert.deepEqual(JSON.parse(JSON.stringify(merged.goalGoldGrams)), { 'g-a': { grams: 1 }, 'g-c': { grams: 2.5 } });
  // Data server rusak dibaca longgar, tidak memblokir simpan.
  server.settings.goalGoldGrams = '{rusak';
  const fresh = await handlers.api_saveGoalGoldGrams({ goalId: 'g-b', entry: { grams: 3 } });
  assert.deepEqual(JSON.parse(JSON.stringify(fresh.goalGoldGrams)), { 'g-b': { grams: 3 } });
});

test('v3.29 emas: antrean offline menyimpan patch dengan target goal:<id> dan memutarnya ulang di atas peta server', () => {
  const offline = read('web/ui-feat-offline.js');
  const src = offline.match(/function deriveGenericTargetId\(op, args\) \{[\s\S]*?\n  \}/)[0];
  const sb = {};
  vm.createContext(sb);
  vm.runInContext(src, sb);
  assert.equal(sb.deriveGenericTargetId('api_saveGoalGoldGrams', [{ goalId: 'g-7', entry: null }]), 'goal:g-7');
  assert.equal(sb.deriveGenericTargetId('api_saveGoal', [{ id: 'g-7', name: 'X' }]), 'goal:g-7', 'sama dengan target simpan goal-nya');
  assert.equal(sb.deriveGenericTargetId('api_saveGoalGoldGrams', [{ patches: [{ goalId: 'g-1', entry: null }] }]), 'goalGoldGrams');
  assert.match(offline, /'api_saveGoalGoldGrams',/);
  assert.match(offline, /const \{ patches \} = root\.FinancePro\.normalizeGoalGoldPatch\(payload\.args\[0\]\);\s*res\.goalGoldGrams = root\.FinancePro\.applyGoalGoldPatches\(res\.goalGoldGrams \|\| \{\}, patches\);/);
  assert.doesNotMatch(offline, /res\.goalGoldGrams = payload\.args\[0\]/, 'bukan snapshot');
});

function loadGoldModule(DB, responses = {}) {
  const calls = [];
  const sandbox = {
    console, DB, FinancePro: FP,
    t: (k) => DICT.id[k] || k,
    formatRupiah: (n) => 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID') + ',00',
    escapeHtmlJS: (s) => String(s == null ? '' : s),
    formatNominalInputValue: (v) => Math.round(Number(v) || 0).toLocaleString('id-ID'),
    parseFormattedNominal: (v) => Number(String(v).replace(/\./g, '')),
    mkActionAttrs: (a) => `data-action="${a}"`,
    localToday: () => '2026-12-28',
    callServer: async (op, ...args) => { calls.push([op, args]); return responses[op] ? responses[op](...args) : {}; },
    document: { getElementById: () => null }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-goal-gold.js'), sandbox, { filename: 'ui-goal-gold.js' });
  return { sandbox, calls };
}

test('v3.29 emas: form — gram koma/titik, simpan patch sesudah goal tersimpan', async () => {
  const DB = { goals: [{ id: 'g-1' }, { id: 'g-new' }], goalGoldGrams: { 'g-1': { grams: 1 }, lain: { grams: 2 } } };
  const { sandbox, calls } = loadGoldModule(DB,
    { api_saveGoalGoldGrams: (patch) => ({ goalGoldGrams: FP.applyGoalGoldPatches(DB.goalGoldGrams, FP.normalizeGoalGoldPatch(patch).patches) }) });
  const G = sandbox.mkGoalGold;
  assert.equal(G.parseGramInput('2,5'), 2.5);
  assert.equal(G.parseGramInput('2.5'), 2.5);
  assert.equal(G.parseGramInput('1.000,25'), 1000.25);
  assert.equal(G.parseGramInput('10 g'), 10);
  assert.ok(Number.isNaN(G.parseGramInput('')));
  assert.ok(Number.isNaN(G.parseGramInput('abc')));
  assert.ok(Number.isNaN(G.parseGramInput('-3')));
  assert.equal(G.formatGramInput(2.125), '2,125');
  const note = await G.persistAfterSave('g-new', { enabled: true, grams: 10, targetAmount: 25000000, entry: { grams: 10, manualPricePerGram: 2500000, priceUpdatedAt: '2026-12-28' } });
  assert.equal(note, '');
  assert.deepEqual(calls.map((c) => c[0]), ['api_saveGoalGoldGrams']);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0][1][0])), {
    goalId: 'g-new', entry: { grams: 10, manualPricePerGram: 2500000, priceUpdatedAt: '2026-12-28' }
  }, 'patch satu goal, bukan peta utuh');
  assert.deepEqual(Object.keys(sandbox.DB.goalGoldGrams).sort(), ['g-1', 'g-new', 'lain'], 'entri lain tidak tersentuh di klien');
  // Mode gram dimatikan = patch null; goal tanpa entri = tidak ada tulis.
  calls.length = 0;
  await G.persistAfterSave('g-1', { enabled: false });
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0][1][0])), { goalId: 'g-1', entry: null });
  calls.length = 0;
  await G.persistAfterSave('g-1', { enabled: false });
  assert.deepEqual(calls, []);
  // Goal baru yang masih di antrean offline belum punya id.
  assert.match(await G.persistAfterSave('', { enabled: true, entry: { grams: 1 } }), /antrean offline/);
});

test('v3.29 emas: jalur simpan pola categoryIcons — server, demo, offline, cache, muat awal, tanpa migrasi', () => {
  const core = read('web/supabase-core.js');
  assert.match(core, /function parseGoalGoldGramsSetting\(rawValue\) \{[\s\S]*?fp\.normalizeGoalGoldGrams\(parsed\)\.map/);
  assert.match(core, /goalGoldGrams: parseGoalGoldGramsSetting\(settings\.goalGoldGrams\),/);
  const admin = read('web/supabase-admin.js');
  assert.match(admin, /async api_saveGoalGoldGrams\(patch\) \{[\s\S]*?normalizeGoalGoldPatch\(patch\)[\s\S]*?from\('settings'\)\.select\('value'\)\.eq\('key', 'goalGoldGrams'\)[\s\S]*?normalizeGoalGoldGrams\(next, \{ strict: true \}\)[\s\S]*?await setSetting\('goalGoldGrams', JSON\.stringify\(clean\)\);/);
  const api = read('web/supabase-api.js');
  assert.match(api, /api_saveGoalGoldGrams: \(patch\) => \{[\s\S]*?normalizeGoalGoldPatch\(patch\)[\s\S]*?applyGoalGoldPatches\(s\.goalGoldGrams \|\| \{\}, patches\)[\s\S]*?s\.goalGoldGrams = clean;/, 'demo: patch di atas state sesi');
  assert.match(api, /goalGoldGrams: s\.goalGoldGrams \|\| \{\},/);
  const offline = read('web/ui-feat-offline.js');
  assert.match(offline, /'api_saveGoalGoldGrams',/);
  assert.match(offline, /'categoryIcons', 'goalGoldGrams',/);
  assert.match(read('web/ui-feat-cache.js'), /'goalGoldGrams'\n  \];/);
  assert.match(read('web/ui-state.js'), /if \(has\('goalGoldGrams'\)\) root\.DB\.goalGoldGrams =/);
  assert.match(read('web/ui-shell.js'), /DB\.goalGoldGrams = data\.goalGoldGrams && typeof data\.goalGoldGrams === 'object'/);
  for (const f of fs.readdirSync('supabase/migrations')) {
    assert.doesNotMatch(f, /gold_?grams|goalgold/i, 'tanpa migrasi DB');
  }
  // Goal tetap lewat api_saveGoal; kolom DB tidak bertambah.
  assert.match(read('web/supabase-planning.js'), /return \{ name, target_amount: targetAmount, current_amount: currentAmount, target_date: targetDate \|\| null \};/);
});

test('v3.29 emas: backup ikut ekspor; restore memetakan gram ke goal BARU lewat nama + nominal', () => {
  assert.match(read('web/ui-feat-backup.js'), /goalGoldGrams: DB\.goalGoldGrams \|\| \{\},/);
  assert.match(read('web/ui-feat-backup.js'), /callServer\('api_saveGoalGoldGrams', \{ patches \}\)/, 'restore = patch gabungan, server membaca peta terkini');
  const Backup = require('../web/finance-analysis-backup.js');
  const backup = {
    schemaVersion: 2,
    goals: [
      { id: 'old-1', name: 'Emas Haji', targetAmount: 25000000, currentAmount: 1000000 },
      { id: 'old-2', name: 'Sudah Ada', targetAmount: 5000000, currentAmount: 0 },
      { id: 'old-3', name: 'Rusak', targetAmount: 1000000, currentAmount: 0 }
    ],
    goalGoldGrams: {
      'old-1': { grams: 10, manualPricePerGram: 2500000, priceUpdatedAt: '2026-11-01' },
      'old-2': { grams: 2 },
      'old-3': { grams: 0 },
      'tanpa-goal': { grams: 1 }
    }
  };
  const plan = Backup.prepareBackupRestorePayload(backup, { goals: [{ id: 'x', name: 'sudah ada', targetAmount: 5000000 }] });
  assert.equal(plan.valid, true);
  assert.deepEqual(JSON.parse(JSON.stringify(plan.newGoalGoldGrams)), [
    { name: 'Emas Haji', targetAmount: 25000000, entry: { grams: 10, manualPricePerGram: 2500000, priceUpdatedAt: '2026-11-01' } }
  ]);
  assert.equal(plan.skippedGoalGoldGrams, 3, 'goal yang sudah ada, entri rusak, dan entri tanpa goal dilewati');
  assert.deepEqual(Backup.filterNewBackupGoalGoldGrams('rusak', [], []), { added: [], skipped: 0 });
});

test('v3.29 emas: form dan aksi dimuat malas; i18n ID/EN lengkap', () => {
  const lazy = read('web/lazy-modules.js');
  assert.match(lazy, /goalGoldFormSync: 'ui-goal-gold\.js',/);
  assert.match(lazy, /refreshGoalGoldTarget: 'ui-goal-gold\.js',/);
  const parse = (src, name) => [...new RegExp(`(?:const|var) ${name} = \\[([\\s\\S]*?)\\];`).exec(src)[1].replace(/\/\/[^\n]*/g, '').matchAll(/'([^']+\.js)'/g)].map((x) => x[1]);
  assert.ok(parse(read('build.mjs'), 'LAZY_MODULES').includes('ui-goal-gold.js'));
  assert.ok(parse(lazy, 'LAZY_MODULE_FILES').includes('ui-goal-gold.js'));
  const dash = read('web/ui-dashboard.js');
  assert.match(dash, /await root\.mkLazy\.ensureModules\(\['ui-goal-gold\.js'\]\)/);
  const renderFn = dash.slice(dash.indexOf('function renderFinancialGoals()'), dash.indexOf('function buildGoalFormHtml'));
  assert.doesNotMatch(renderFn, /callServer/, 'render kartu tidak menulis');
  const goldSrc = read('web/ui-goal-gold.js');
  const goldOps = [...goldSrc.matchAll(/callServer\('([a-zA-Z_]+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(goldOps)].sort(), ['api_saveGoal', 'api_saveGoalGoldGrams'], 'hanya API yang sudah ada + setting baru');
  const i18n = read('src/i18n.html');
  const keys = new Set([...(dash + goldSrc).matchAll(/t\('(goal\.gold_[a-z_]+)'\)/g)].map((m) => m[1]));
  assert.ok(keys.size >= 20);
  for (const key of keys) {
    assert.equal((i18n.match(new RegExp(`'${key.replace('.', '\\.')}':`, 'g')) || []).length, 2, key + ' ada di ID dan EN');
  }
});
