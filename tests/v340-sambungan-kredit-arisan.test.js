// Gelombang 4 (v3.40): sambungan backup/restore + antrean offline untuk
// dua setting baru agen A — creditWalletMeta (minimal bayar/bunga per
// dompet kredit) dan arisanGroups (pelacak arisan).
// - backup memuat kedua kunci;
// - restore memetakan ulang walletId lewat nama dompet hasil restore,
//   tidak menimpa pengaturan/grup yang sudah ada, melaporkan yang
//   dilewati, dan mengirim {patches} lewat API baru;
// - antrean offline menyimpan PATCH dengan target per entri, menolak
//   patch rusak sebelum masuk antrean, replay tidak menghapus entri
//   lain, hidrasi menerapkan patch di atas peta server.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const read = (p) => fs.readFileSync(p, 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));
const FP = require('../web/finance-pro.js');
const Restore = require('../web/finance-analysis-restore.js');

const group = (name, extra = {}) => ({
  name, contribution: 100000, schedule: 'monthly', dayOfMonth: 5, startMonth: '2026-12',
  members: [{ id: 'm1', name: 'Budi' }, { id: 'm2', name: 'Sari' }, { id: 'm3', name: 'Andi' }], ...extra,
});

/* ============================================================
   1. Backup memuat kedua kunci
   ============================================================ */

test('v3.40 backup: payload JSON memuat creditWalletMeta dan arisanGroups', () => {
  const src = read('web/ui-feat-backup.js');
  const snapshot = src.slice(src.indexOf('function personalSnapshot()'), src.indexOf('const choice = await Swal.fire({'));
  assert.match(snapshot, /creditWalletMeta: DB\.creditWalletMeta \|\| \{\},/);
  assert.match(snapshot, /arisanGroups: DB\.arisanGroups \|\| \{\},/);
  // G4-L2 (audit 094): restore kredit dikirim tambah-saja.
  assert.match(src, /callServer\('api_saveCreditWalletMeta', \{ patches: planned\.patches, addOnly: true \}\)/);
  assert.match(src, /callServer\('api_saveArisanGroups', \{ patches: planned\.patches \}\)/);
});

/* ============================================================
   2. Rencana restore (fungsi murni)
   ============================================================ */

test('v3.40 restore creditWalletMeta: walletId lama -> nama dompet; yang sudah ada tidak ditimpa; yang hilang dilaporkan', () => {
  const backup = {
    schemaVersion: 2,
    wallets: [
      { id: 'old-cc', name: 'Kartu BCA', kind: 'credit_card', currency: 'IDR', openingBalance: 0 },
      { id: 'old-pl', name: 'PayLater X', kind: 'paylater', currency: 'IDR', openingBalance: 0 },
    ],
    creditWalletMeta: {
      'old-cc': { minPayPct: 10, interestPctMonthly: 1.75 },
      'old-pl': { minPayAmount: 50000 },
      'old-hilang': { minPayPct: 5 },
      'old-rusak': { minPayPct: 500 },
    },
  };
  const existing = {
    wallets: [{ id: 'w-pl', name: 'paylater x', kind: 'paylater', currency: 'IDR' }],
    creditWalletMeta: { 'w-pl': { minPayPct: 3 } },
  };
  const plan = Restore.prepareBackupRestorePayload(backup, existing);
  assert.equal(plan.valid, true);
  assert.deepEqual(plain(plan.newCreditWalletMeta), [{ walletName: 'Kartu BCA', entry: { minPayPct: 10, interestPctMonthly: 1.75 } }]);
  assert.equal(plan.skippedCreditWalletMeta, 3, 'sudah punya pengaturan + dompet tidak ada + entri rusak');
  assert.equal(plan.unmappedCreditWalletMeta, 1);

  // Sesudah restore utama: dompet baru punya id baru.
  const walletsAfter = [{ id: 'w-pl', name: 'PayLater X' }, { id: 'w-cc-baru', name: 'kartu bca' }];
  const planned = plain(Restore.planCreditWalletMetaPatches(plan.newCreditWalletMeta, walletsAfter, existing.creditWalletMeta));
  assert.deepEqual(planned.patches, [{ walletId: 'w-cc-baru', entry: { minPayPct: 10, interestPctMonthly: 1.75 } }]);
  assert.equal(planned.skipped, 0);
  assert.deepEqual(planned.map, { 'w-pl': { minPayPct: 3 }, 'w-cc-baru': { minPayPct: 10, interestPctMonthly: 1.75 } });
  // Lolos validasi patch server (strict) apa adanya.
  assert.deepEqual(FP.normalizeCreditMetaPatch({ patches: planned.patches }).errors, []);

  // Perangkat lain sudah mengisi dompet itu di antara rencana dan apply: tidak ditimpa.
  const again = plain(Restore.planCreditWalletMetaPatches(plan.newCreditWalletMeta, walletsAfter, { 'w-cc-baru': { minPayPct: 7 } }));
  assert.deepEqual(again.patches, []);
  assert.equal(again.skipped, 1);
  // Dompet tidak ditemukan sesudah restore -> dilewati.
  assert.equal(Restore.planCreditWalletMetaPatches(plan.newCreditWalletMeta, [], {}).skipped, 1);
  // Batas 50 entri: peta penuh -> dilewati, bukan gagal seluruh restore.
  const full = {};
  for (let i = 0; i < 50; i += 1) full['w' + i] = { minPayPct: 5 };
  const capped = Restore.planCreditWalletMetaPatches(plan.newCreditWalletMeta, walletsAfter, full);
  assert.equal(capped.patches.length, 0);
  assert.equal(capped.skipped, 1);
});

test('v3.40 restore creditWalletMeta: dompet di akun dengan id sama (backup akun sendiri) tetap terpetakan', () => {
  const plan = Restore.prepareBackupRestorePayload(
    { schemaVersion: 2, wallets: [], creditWalletMeta: { 'w-1': { minPayPct: 10 } }, transactions: [] },
    { wallets: [{ id: 'w-1', name: 'Kartu Mandiri', kind: 'credit_card' }], creditWalletMeta: {} }
  );
  assert.deepEqual(plain(plan.newCreditWalletMeta), [{ walletName: 'Kartu Mandiri', entry: { minPayPct: 10 } }]);
  assert.equal(plan.unmappedCreditWalletMeta, 0);
});

test('v3.40 restore arisanGroups: hanya grup baru (beda id DAN nama), tidak menimpa, validasi strict + batas 20', () => {
  const existing = { arisanGroups: { g1: group('Arisan RT') } };
  const backup = {
    schemaVersion: 2,
    arisanGroups: {
      g1: group('Nama Lain Tapi Id Sama'),
      g2: group('arisan rt'),
      g3: group('Arisan Kantor', { meId: 'm2' }),
      g4: group('Rusak', { members: [{ id: 'm1', name: 'Sendiri' }] }),
    },
  };
  const plan = Restore.prepareBackupRestorePayload(backup, existing);
  assert.equal(plan.valid, true, 'backup berisi arisan saja tetap dikenali');
  assert.deepEqual(plain(plan.newArisanGroups).map((g) => g.groupId), ['g3']);
  assert.equal(plan.newArisanGroups[0].group.meId, 'm2');
  assert.equal(plan.skippedArisanGroups, 3);

  const planned = plain(Restore.planArisanGroupPatches(plan.newArisanGroups, existing.arisanGroups));
  assert.deepEqual(planned.patches.map((p) => p.groupId), ['g3']);
  assert.deepEqual(Object.keys(planned.map).sort(), ['g1', 'g3']);
  assert.equal(planned.map.g1.name, 'Arisan RT', 'grup lama utuh');
  assert.deepEqual(FP.normalizeArisanPatch({ patches: planned.patches }).errors, []);
  // Grup dengan nama sama muncul di server sesudah rencana -> dilewati.
  assert.equal(Restore.planArisanGroupPatches(plan.newArisanGroups, { gx: group('ARISAN KANTOR') }).skipped, 1);
  // Batas 20 grup.
  const twenty = {};
  for (let i = 0; i < 20; i += 1) twenty['a' + i] = group('Grup ' + i);
  const capped = Restore.planArisanGroupPatches(plan.newArisanGroups, twenty);
  assert.equal(capped.patches.length, 0);
  assert.equal(capped.skipped, 1);
});

/* ============================================================
   3. Restore end-to-end lewat handleRestoreJsonFile (vm)
   ============================================================ */

function loadBackupUi({ db, initialAfterRestore }) {
  const calls = [];
  const swalCalls = [];
  const sandbox = {
    console, Intl, Date, JSON, Math, Promise, Object, Array, Number, String, Set, Map, RegExp, Error,
    DB: db,
    FinanceAnalysis: Restore,
    FinanceAnalysisRestore: Restore,
    FinancePro: FP,
    escapeHtmlJS: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    getSwalClass: () => '',
    t: (k) => k,
    toUserErrorMessage: (e) => String(e && e.message),
    showActionError: (e) => { throw e; },
    Swal: {
      fire: async (o) => { swalCalls.push(o); return { isConfirmed: true }; },
      showLoading: () => {},
    },
    callServer: async (fn, ...args) => {
      calls.push(plain({ fn, args }));
      if (fn === 'api_restoreBackup') return { restored: true };
      if (fn === 'getInitialData') return initialAfterRestore;
      if (fn === 'api_saveCreditWalletMeta') {
        return { creditWalletMeta: FP.applyCreditMetaPatches(sandbox.DB.creditWalletMeta, FP.normalizeCreditMetaPatch(args[0]).patches) };
      }
      if (fn === 'api_saveArisanGroups') {
        return { arisanGroups: FP.applyArisanPatches(sandbox.DB.arisanGroups, FP.normalizeArisanPatch(args[0]).patches) };
      }
      return {};
    },
    refreshFromServer: async (payload) => { Object.assign(sandbox.DB, payload || {}); },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(read('web/ui-feat-backup.js'), sandbox, { filename: 'ui-feat-backup.js' });
  return { sandbox, calls, swalCalls };
}

test('v3.40 restore end-to-end: patch gabungan dikirim lewat API baru dengan id dompet BARU; ringkasan + hasil jujur', async () => {
  const db = {
    wallets: [{ id: 'w-pl', name: 'PayLater X', kind: 'paylater', currency: 'IDR' }],
    transactions: [], budgets: [], goals: [], recurring: [], assets: [], transfers: [], entities: {},
    categories: { pemasukan: [], pengeluaran: [] },
    creditWalletMeta: { 'w-pl': { minPayPct: 3 } },
    arisanGroups: { g1: group('Arisan RT') },
  };
  const backup = {
    schemaVersion: 2,
    wallets: [
      { id: 'old-cc', name: 'Kartu BCA', kind: 'credit_card', currency: 'IDR', openingBalance: 0 },
      { id: 'old-pl', name: 'PayLater X', kind: 'paylater', currency: 'IDR', openingBalance: 0 },
    ],
    creditWalletMeta: { 'old-cc': { minPayPct: 10 }, 'old-pl': { minPayPct: 9 }, 'old-hilang': { minPayPct: 5 } },
    arisanGroups: { g1: group('Ditimpa?'), g3: group('Arisan Kantor') },
  };
  const ctx = loadBackupUi({
    db,
    initialAfterRestore: { wallets: [...db.wallets, { id: 'w-cc-baru', name: 'Kartu BCA', kind: 'credit_card', currency: 'IDR' }] },
  });
  await ctx.sandbox.handleRestoreJsonFile({ target: { value: 'x', files: [{ text: async () => JSON.stringify(backup) }] } });
  const summary = ctx.swalCalls.find((c) => c.title === 'Konfirmasi Restore & Merge JSON');
  assert.match(summary.html, /Minimal bayar dompet kredit:<\/strong> 1 <span[^>]*>\(2 dilewati\)/);
  assert.match(summary.html, /Grup arisan baru:<\/strong> 1 <span[^>]*>\(1 dilewati\)/);
  assert.match(summary.html, /1 pengaturan minimal bayar dompet kredit<\/strong> tidak dipulihkan karena dompetnya tidak ada/);
  const credit = ctx.calls.find((c) => c.fn === 'api_saveCreditWalletMeta');
  assert.deepEqual(credit.args[0], { patches: [{ walletId: 'w-cc-baru', entry: { minPayPct: 10 } }], addOnly: true });
  const arisan = ctx.calls.find((c) => c.fn === 'api_saveArisanGroups');
  assert.deepEqual(arisan.args[0].patches.map((p) => p.groupId), ['g3']);
  assert.deepEqual(plain(ctx.sandbox.DB.creditWalletMeta), { 'w-pl': { minPayPct: 3 }, 'w-cc-baru': { minPayPct: 10 } }, 'pengaturan lama tidak ditimpa');
  assert.equal(ctx.sandbox.DB.arisanGroups.g1.name, 'Arisan RT');
  const order = ctx.calls.map((c) => c.fn);
  assert.ok(order.indexOf('getInitialData') < order.indexOf('api_saveCreditWalletMeta'), 'pemetaan id sesudah restore utama');
  const done = ctx.swalCalls.find((c) => c.title === 'Restore Selesai!');
  assert.ok(done, 'restore selesai');
});

/* ============================================================
   4. Antrean offline
   ============================================================ */

function createStorage() {
  const map = new Map();
  const storage = {
    _map: map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    key: (i) => [...map.keys()][i] ?? null,
  };
  Object.defineProperty(storage, 'length', { get: () => map.size });
  return storage;
}

function loadOffline() {
  const storage = createStorage();
  const server = {
    creditWalletMeta: { 'w-lain': { minPayPct: 4 } },
    arisanGroups: { 'g-lain': group('Arisan Lain') },
    calls: [],
  };
  const refreshes = [];
  const sandbox = {
    console: { ...console, warn: () => {} },
    crypto: webcrypto, TextEncoder, TextDecoder,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (b) => Buffer.from(b, 'base64').toString('binary'),
    localStorage: storage,
    sessionStorage: createStorage(),
    document: { getElementById: () => null, addEventListener: () => {} },
    addEventListener: () => {},
    setTimeout, clearTimeout,
    navigator: { onLine: false },
    FinancePro: FP,
    DB: {
      transactions: [], transfers: [], budgets: [], goals: [], recurring: [], wallets: [],
      creditWalletMeta: { 'w-lain': { minPayPct: 4 } },
      arisanGroups: { 'g-lain': group('Arisan Lain') },
    },
    refreshFromServer: async (payload) => { refreshes.push(plain(payload)); Object.assign(sandbox.DB, payload); },
    refreshNotificationBell: () => {},
    getSwalClass: () => '',
    __mkFeat: {},
    t: (k) => k,
    Swal: { fire: async () => ({ isConfirmed: false }) },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(read('web/error-messages.js'), sandbox);
  sandbox.__mkAuthUserId = 'fixture-owner';
  vm.runInNewContext(read('web/sync-conflict.js'), sandbox);
  vm.runInNewContext(read('web/ui-feat-offline.js'), sandbox);
  sandbox.callServer = async () => { throw new Error('must not reach server while offline'); };
  sandbox.__mkFeat.waitAndWrapCallServer();
  sandbox._rawCallServer = async (fn, ...args) => {
    server.calls.push(plain({ fn, args }));
    if (fn === 'api_saveCreditWalletMeta') {
      const { patches, errors } = FP.normalizeCreditMetaPatch(args[0]);
      if (errors.length) throw new Error(errors.join(' '));
      server.creditWalletMeta = FP.applyCreditMetaPatches(server.creditWalletMeta, patches);
      return { creditWalletMeta: plain(server.creditWalletMeta) };
    }
    if (fn === 'api_saveArisanGroups') {
      const { patches, errors } = FP.normalizeArisanPatch(args[0]);
      if (errors.length) throw new Error(errors.join(' '));
      server.arisanGroups = FP.applyArisanPatches(server.arisanGroups, patches);
      return { arisanGroups: plain(server.arisanGroups) };
    }
    if (fn === 'getInitialData') {
      return { transactions: [], transfers: [], creditWalletMeta: plain(server.creditWalletMeta), arisanGroups: plain(server.arisanGroups) };
    }
    return {};
  };
  return { sandbox, storage, server, refreshes };
}

function readQueue(storage) {
  return [...storage._map.entries()].filter(([k]) => k.startsWith('mk_offline_owned_v2:fixture-owner:'))
    .map(([, v]) => JSON.parse(v)).filter((r) => !r.deleted).map((r) => r.item).sort((a, b) => (a.seq || 0) - (b.seq || 0));
}

test('v3.40 offline: kedua simpan masuk antrean sebagai PATCH dengan target per entri; layar langsung memakai peta terpatch', async () => {
  const { sandbox, storage } = loadOffline();
  const res = plain(await sandbox.callServer('api_saveCreditWalletMeta', { walletId: 'w-cc', entry: { minPayPct: 10 } }));
  assert.equal(res._offlineQueued, true);
  assert.deepEqual(res.creditWalletMeta, { 'w-lain': { minPayPct: 4 }, 'w-cc': { minPayPct: 10 } });
  const g = group('Arisan Kantor');
  const res2 = plain(await sandbox.callServer('api_saveArisanGroups', { groupId: 'g-baru', group: g }));
  assert.deepEqual(Object.keys(res2.arisanGroups).sort(), ['g-baru', 'g-lain']);
  await sandbox.callServer('api_saveArisanGroups', { groupId: 'g-lain', group: null, baseHash: FP.arisanGroupHash(FP.normalizeArisanGroups({ g: group('Arisan Lain') }).map.g) });
  await sandbox.callServer('api_saveCreditWalletMeta', { patches: [{ walletId: 'w-a', entry: { minPayPct: 5 } }] });
  const q = readQueue(storage);
  assert.deepEqual(q.map((i) => [i.op, i.targetId]), [
    ['api_saveCreditWalletMeta', 'creditMeta:w-cc'],
    ['api_saveArisanGroups', 'arisan:g-baru'],
    ['api_saveArisanGroups', 'arisan:g-lain'],
    ['api_saveCreditWalletMeta', 'creditWalletMeta'],
  ]);
  assert.deepEqual(plain(q[0].payload.args), [{ walletId: 'w-cc', entry: { minPayPct: 10 } }], 'yang diantrekan PATCH, bukan peta utuh');
  // Derive target juga bisa dipanggil langsung.
  const d = sandbox.__mkFeat.deriveGenericTargetId || null;
  if (d) assert.equal(d('api_saveCreditWalletMeta', [{ walletId: 'x', entry: null }]), 'creditMeta:x');
});

test('v3.40 offline: patch rusak ditolak SEBELUM masuk antrean (tidak jadi gagal permanen saat flush)', async () => {
  const { sandbox, storage } = loadOffline();
  await assert.rejects(sandbox.callServer('api_saveCreditWalletMeta', { walletId: 'w-cc', entry: { minPayPct: 500 } }), /minimal bayar/);
  await assert.rejects(sandbox.callServer('api_saveArisanGroups', { groupId: 'g', group: group('X', { members: [] }) }), /Anggota arisan/);
  assert.equal(readQueue(storage).length, 0);
});

test('v3.40 offline: replay di atas peta server terkini — entri lain (termasuk dari perangkat lain) tidak terhapus', async () => {
  const { sandbox, storage, server, refreshes } = loadOffline();
  await sandbox.callServer('api_saveCreditWalletMeta', { walletId: 'w-cc', entry: { minPayPct: 10 } });
  await sandbox.callServer('api_saveArisanGroups', { groupId: 'g-baru', group: group('Arisan Kantor') });
  // Perangkat lain menambah entri selama offline.
  server.creditWalletMeta['w-hp'] = { minPayAmount: 75000 };
  server.arisanGroups['g-hp'] = group('Arisan HP');
  sandbox.navigator.onLine = true;
  const synced = await sandbox.flushOfflineQueue(true);
  assert.equal(synced, 2);
  assert.deepEqual(server.calls.map((c) => c.fn), ['api_saveCreditWalletMeta', 'api_saveArisanGroups']);
  assert.deepEqual(plain(server.creditWalletMeta), { 'w-lain': { minPayPct: 4 }, 'w-hp': { minPayAmount: 75000 }, 'w-cc': { minPayPct: 10 } });
  assert.deepEqual(Object.keys(server.arisanGroups).sort(), ['g-baru', 'g-hp', 'g-lain']);
  assert.equal(readQueue(storage).length, 0);
  const last = refreshes[refreshes.length - 1];
  assert.deepEqual(Object.keys(last.creditWalletMeta).sort(), ['w-cc', 'w-hp', 'w-lain'], 'DB ikut peta server sesudah flush');
  assert.deepEqual(Object.keys(last.arisanGroups).sort(), ['g-baru', 'g-hp', 'g-lain']);
});

test('v3.40 offline: hidrasi getInitialData menerapkan patch antrean di atas peta server (entri server lain utuh)', async () => {
  const { sandbox, server } = loadOffline();
  await sandbox.callServer('api_saveCreditWalletMeta', { walletId: 'w-cc', entry: { minPayPct: 10 } });
  await sandbox.callServer('api_saveArisanGroups', { groupId: 'g-lain', group: null, baseHash: FP.arisanGroupHash(FP.normalizeArisanGroups({ g: group('Arisan Lain') }).map.g) });
  server.creditWalletMeta['w-hp'] = { minPayAmount: 75000 };
  // Online tapi antrean belum di-flush: muat awal menampilkan server + patch.
  sandbox.navigator.onLine = true;
  const res = plain(await sandbox.callServer('getInitialData'));
  assert.deepEqual(res.creditWalletMeta, { 'w-lain': { minPayPct: 4 }, 'w-hp': { minPayAmount: 75000 }, 'w-cc': { minPayPct: 10 } });
  assert.deepEqual(res.arisanGroups, {}, 'hapus grup yang mengantre ikut tampil');
});

test('v3.40 offline: wiring statis — OFFLINE_MUTATIONS, target, kunci muat ulang, hidrasi', () => {
  const src = read('web/ui-feat-offline.js');
  const set = src.slice(src.indexOf('const OFFLINE_MUTATIONS = new Set(['), src.indexOf(']);', src.indexOf('const OFFLINE_MUTATIONS')));
  assert.match(set, /'api_saveCreditWalletMeta', 'api_saveArisanGroups'/);
  assert.match(src, /'creditMeta:' \+ p\.walletId/);
  assert.match(src, /'arisan:' \+ p\.groupId/);
  assert.match(src, /'goalGoldGrams', 'creditWalletMeta', 'arisanGroups', 'subscriptionTracker'/);
  assert.match(src, /res\.creditWalletMeta = root\.FinancePro\.applyCreditMetaPatches\(res\.creditWalletMeta \|\| \{\}, patches\)/);
  assert.match(src, /res\.arisanGroups = root\.FinancePro\.applyArisanPatches\(res\.arisanGroups \|\| \{\}, patches\)/);
});

test('Arisan offline menolak hapus basi sebelum antre dan menyimpan delta putaran', async () => {
  const { sandbox, storage } = loadOffline();
  await assert.rejects(sandbox.callServer('api_saveArisanGroups', {groupId:'g-lain',group:null}), e => e.code === 'MK_ARISAN_CONFLICT');
  assert.equal(readQueue(storage).length, 0);
  const patch = {groupId:'g-lain',round:{index:1,addPaid:['m1']}};
  await sandbox.callServer('api_saveArisanGroups',patch);
  assert.deepEqual(readQueue(storage)[0].payload.args[0],patch);
});

/* ============================================================
   5. Audit 094 G4-L2: restore kredit tambah-saja
   ============================================================ */

test('G4-L2 restore: dompet yang diatur perangkat lain sesudah rencana tidak ditimpa, yang dilewati dilaporkan', async () => {
  const db = {
    wallets: [{ id: 'w-pl', name: 'PayLater X', kind: 'paylater', currency: 'IDR' }],
    transactions: [], budgets: [], goals: [], recurring: [], assets: [], transfers: [], entities: {},
    categories: { pemasukan: [], pengeluaran: [] },
    creditWalletMeta: {},
    arisanGroups: {},
  };
  const backup = {
    schemaVersion: 2,
    wallets: [{ id: 'old-pl', name: 'PayLater X', kind: 'paylater', currency: 'IDR', openingBalance: 0 }],
    creditWalletMeta: { 'old-pl': { minPayPct: 5 } },
  };
  const ctx = loadBackupUi({ db, initialAfterRestore: { wallets: db.wallets } });
  // Server: perangkat lain menyimpan {minPayPct:10} sesudah rencana dibuat.
  const serverMeta = { 'w-pl': { minPayPct: 10 } };
  const base = ctx.sandbox.callServer;
  ctx.sandbox.callServer = async (fn, ...args) => {
    if (fn !== 'api_saveCreditWalletMeta') return base(fn, ...args);
    ctx.calls.push(plain({ fn, args }));
    const { patches, errors } = FP.normalizeCreditMetaPatch(args[0]);
    assert.deepEqual(errors, []);
    return { creditWalletMeta: FP.applyCreditMetaPatches(serverMeta, patches), skippedWalletIds: FP.skippedCreditMetaPatches(serverMeta, patches) };
  };
  await ctx.sandbox.handleRestoreJsonFile({ target: { value: 'x', files: [{ text: async () => JSON.stringify(backup) }] } });
  const credit = ctx.calls.find((c) => c.fn === 'api_saveCreditWalletMeta');
  assert.deepEqual(credit.args[0], { patches: [{ walletId: 'w-pl', entry: { minPayPct: 5 } }], addOnly: true });
  assert.deepEqual(plain(ctx.sandbox.DB.creditWalletMeta), { 'w-pl': { minPayPct: 10 } }, 'minPayPct 10 tidak jadi 5');
  const done = ctx.swalCalls.find((c) => c.title === 'Restore Selesai!');
  assert.match(done.text, /1 pengaturan minimal bayar dompet kredit tidak dipulihkan karena dompetnya sudah diatur di perangkat lain\./);
});

test('G4-L2 offline: patch restore addOnly mengantre utuh; proyeksi, hidrasi, dan replay tidak menimpa entri yang ada', async () => {
  const { sandbox, storage, server } = loadOffline();
  const restore = { patches: [{ walletId: 'w-lain', entry: { minPayPct: 9 } }, { walletId: 'w-cc', entry: { minPayPct: 5 } }], addOnly: true };
  const queued = plain(await sandbox.callServer('api_saveCreditWalletMeta', restore));
  assert.equal(queued._offlineQueued, true);
  assert.deepEqual(queued.creditWalletMeta, { 'w-lain': { minPayPct: 4 }, 'w-cc': { minPayPct: 5 } }, 'proyeksi lokal tambah-saja');
  const q = readQueue(storage);
  assert.deepEqual(q.map((i) => [i.op, i.targetId]), [['api_saveCreditWalletMeta', 'creditWalletMeta']]);
  assert.deepEqual(plain(q[0].payload.args), [restore], 'penanda addOnly ikut tersimpan di antrean');
  // Perangkat lain mengatur w-cc selama offline.
  server.creditWalletMeta['w-cc'] = { minPayPct: 10 };
  sandbox.navigator.onLine = true;
  const hydrated = plain(await sandbox.callServer('getInitialData'));
  assert.deepEqual(hydrated.creditWalletMeta, { 'w-lain': { minPayPct: 4 }, 'w-cc': { minPayPct: 10 } }, 'hidrasi tidak menimpa');
  const synced = await sandbox.flushOfflineQueue(true);
  assert.equal(synced, 1);
  const replay = server.calls.find((c) => c.fn === 'api_saveCreditWalletMeta');
  assert.deepEqual(replay.args[0], restore, 'replay mengirim addOnly');
  assert.deepEqual(plain(server.creditWalletMeta), { 'w-lain': { minPayPct: 4 }, 'w-cc': { minPayPct: 10 } }, 'minPayPct 10 tidak jadi 5');
  assert.equal(readQueue(storage).length, 0);
});
