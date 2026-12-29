// Gelombang 4 v3.31 — perbaikan sisa review v3.29 (R2).
// Saat api_saveGoal dari antrean offline konflik dan diparkir, patch
// api_saveGoalGoldGrams untuk goal yang sama (target 'goal:<id>') dulu
// tetap terkirim di flush yang sama. Kini patch itu ditahan, ikut
// diparkir bersama konfliknya (followUps), dikirim bila pengguna memilih
// "Pakai versi saya"/"Gabungkan" dan dibuang bila "Pakai versi terbaru".
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const read = (p) => fs.readFileSync(p, 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));
const errorMessagesJs = read('web/error-messages.js');
const syncConflictJs = read('web/sync-conflict.js');
const offlineJs = read('web/ui-feat-offline.js');

const G1 = 'aaaaaaaa-1111-4111-8111-111111111111';
const G2 = 'bbbbbbbb-2222-4222-8222-222222222222';

function createStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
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

function loadI18n() {
  const html = read('src/i18n.html');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const sandbox = {
    localStorage: { getItem: () => 'id', setItem: () => {} },
    document: { addEventListener: () => {}, querySelectorAll: () => [] },
    window: {},
  };
  return vm.runInNewContext(`${script}\n({ id: I18N.id, en: I18N.en });`, sandbox);
}

function conflictError(kind, details) {
  const e = new Error('CONFLICT:' + kind);
  e.code = 'MK_CONFLICT';
  e.conflict = { kind, ...details };
  return e;
}

const goalRow = (id, extra = {}) => ({ id, name: 'Emas ' + id.slice(0, 4), targetAmount: 10000000, currentAmount: 0, targetDate: '', version: 1, ...extra });

function loadSandbox({ swalResponses = [], failGold = false, failGramRead = false } = {}) {
  const i18n = loadI18n();
  const storage = createStorage();
  const swalCalls = [];
  const goals = { [G1]: goalRow(G1), [G2]: goalRow(G2) };
  const grams = {};
  const calls = [];
  const sandbox = {
    console: { ...console, warn: () => {} },
    crypto: webcrypto,
    TextEncoder,
    TextDecoder,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (b) => Buffer.from(b, 'base64').toString('binary'),
    localStorage: storage,
    sessionStorage: createStorage(),
    document: { getElementById: () => null, addEventListener: () => {} },
    addEventListener: () => {},
    setTimeout,
    clearTimeout,
    navigator: { onLine: false },
    DB: { transactions: [], transfers: [], budgets: [], recurring: [], wallets: [], goals: [goalRow(G1), goalRow(G2)], goalGoldGrams: {} },
    refreshFromServer: async (payload) => {
      if (payload && Array.isArray(payload.goals)) sandbox.DB.goals = payload.goals;
      if (payload && payload.goalGoldGrams) sandbox.DB.goalGoldGrams = payload.goalGoldGrams;
    },
    refreshNotificationBell: () => {},
    getSwalClass: () => '',
    __mkFeat: {},
    t: (key) => i18n.id[key] || key,
    Swal: {
      fire: async (opts) => {
        swalCalls.push(opts);
        const next = swalResponses.shift();
        if (typeof next === 'function') return next(opts);
        return next || { isConfirmed: false };
      },
    },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(errorMessagesJs, sandbox);
  sandbox.__mkAuthUserId = 'fixture-owner';
  vm.runInNewContext(syncConflictJs, sandbox);
  vm.runInNewContext(offlineJs, sandbox);
  sandbox.callServer = async () => { throw new Error('must not reach server while offline'); };
  sandbox.__mkFeat.waitAndWrapCallServer();
  const server = {
    goals, grams, calls, failGramRead,
    async raw(fn, ...args) {
      calls.push(plain({ fn, args }));
      if (fn === 'getInitialData') return { goals: Object.values(goals).map((g) => ({ ...g })), goalGoldGrams: { ...grams }, transactions: [], budgets: [], recurring: [], wallets: [] };
      if (fn === 'api_saveGoal') {
        const [goal, expected] = args;
        const cur = goals[goal.id];
        if (expected !== 'force' && expected !== cur.version) {
          throw conflictError('goal', {
            operation: 'update', id: goal.id,
            mine: { id: goal.id, name: goal.name, targetAmount: goal.targetAmount, currentAmount: goal.currentAmount, targetDate: goal.targetDate || '' },
            current: { ...cur }, base: goal.__base || null, deletedByOther: false,
            op: 'api_saveGoal', args: [Object.assign({}, goal)],
          });
        }
        const next = { ...cur, name: goal.name, targetAmount: goal.targetAmount, currentAmount: goal.currentAmount, targetDate: goal.targetDate || '', version: cur.version + 1 };
        goals[goal.id] = next;
        return { goal: { ...next } };
      }
      if (fn === 'api_getGoalGoldGrams') {
        if (server.failGramRead) throw new Error('gram read down');
        return { goalGoldGrams: plain(grams) };
      }
      if (fn === 'api_saveGoalGoldGrams') {
        if (failGold) throw new Error('gram server down');
        const p = args[0];
        if (p.entry === null) delete grams[p.goalId]; else grams[p.goalId] = p.entry;
        return { goalGoldGrams: { ...grams } };
      }
      return {};
    },
  };
  sandbox._rawCallServer = (...a) => server.raw(...a);
  return { sandbox, storage, swalCalls, server };
}

function readQueue(storage) {
  return [...storage._map.entries()].filter(([k]) => k.startsWith('mk_offline_owned_v2:fixture-owner:'))
    .map(([, v]) => JSON.parse(v)).filter((r) => !r.deleted).map((r) => r.item).sort((a, b) => (a.seq || 0) - (b.seq || 0));
}
function readParked(storage) {
  const raw = storage.getItem('mk_sync_conflicts_v2:fixture-owner');
  return raw ? JSON.parse(raw) : [];
}
const goalEdit = (id, targetAmount) => ({ id, name: 'Emas ' + id.slice(0, 4), targetAmount, currentAmount: 0, targetDate: '' });
const gramPatch = (goalId, grams) => ({ goalId, entry: { grams, pricePerGram: 1500000, priceUpdatedAt: '2026-12-28' } });
const fnNames = (calls) => calls.map((c) => c.fn);

test('R2: konflik api_saveGoal menahan patch gram goal yang sama (tidak terkirim di flush itu); "Pakai versi saya" mengirim keduanya', async () => {
  let ctx;
  ctx = loadSandbox({
    swalResponses: [
      () => {
        // Titik ini: flush selesai, konflik terparkir, dialog belum diputuskan.
        assert.ok(!fnNames(ctx.server.calls).includes('api_saveGoalGoldGrams'), 'patch gram TIDAK terkirim di flush yang sama');
        const parked = readParked(ctx.storage);
        assert.equal(parked.length, 1);
        // L2: base = entri gram server saat ditahan (belum ada = null).
        assert.deepEqual(parked[0].followUps, [{ op: 'api_saveGoalGoldGrams', args: [gramPatch(G1, 10)], base: null }]);
        assert.equal(readQueue(ctx.storage).length, 0, 'item gram keluar dari antrean bersama konfliknya');
        return { isConfirmed: true };
      },
      (opts) => {
        assert.match(opts.html, /Perubahan gram emas untuk target ini ikut versi yang kamu pilih/);
        assert.match(opts.html, /Gram emas: belum ada → 10 g/, 'nilai gram lama -> baru tampil');
        return { isConfirmed: true, value: 'mine' };
      },
    ],
  });
  await ctx.sandbox.callServer('api_saveGoal', goalEdit(G1, 15000000));
  await ctx.sandbox.callServer('api_saveGoalGoldGrams', gramPatch(G1, 10));
  const queued = readQueue(ctx.storage);
  assert.deepEqual(queued.map((i) => [i.op, i.targetId]), [['api_saveGoal', 'goal:' + G1], ['api_saveGoalGoldGrams', 'goal:' + G1]]);
  ctx.server.goals[G1] = { ...ctx.server.goals[G1], targetAmount: 20000000, version: 2 }; // perangkat lain
  ctx.sandbox.navigator.onLine = true;
  const synced = await ctx.sandbox.flushOfflineQueue(false);
  assert.equal(synced, 0);
  const after = fnNames(ctx.server.calls);
  assert.deepEqual(after.filter((f) => f !== 'getInitialData'),
    ['api_saveGoal', 'api_getGoalGoldGrams', 'api_getGoalGoldGrams', 'api_saveGoal', 'api_saveGoalGoldGrams'],
    'urutan: simpan goal (konflik) -> catat base gram -> baca gram terkini -> force goal -> patch gram');
  const force = ctx.server.calls.filter((c) => c.fn === 'api_saveGoal')[1];
  assert.equal(force.args[1], 'force');
  assert.equal(ctx.server.goals[G1].targetAmount, 15000000);
  assert.deepEqual(plain(ctx.server.grams[G1]), gramPatch(G1, 10).entry);
  assert.equal(readParked(ctx.storage).length, 0);
  assert.equal(readQueue(ctx.storage).length, 0);
});

test('R2: "Pakai versi terbaru" membuang patch gram goal yang konflik', async () => {
  const ctx = loadSandbox({ swalResponses: [{ isConfirmed: true }, { isConfirmed: true, value: 'theirs' }] });
  await ctx.sandbox.callServer('api_saveGoal', goalEdit(G1, 15000000));
  await ctx.sandbox.callServer('api_saveGoalGoldGrams', gramPatch(G1, 10));
  ctx.server.goals[G1] = { ...ctx.server.goals[G1], version: 2, targetAmount: 20000000 };
  ctx.sandbox.navigator.onLine = true;
  await ctx.sandbox.flushOfflineQueue(false);
  assert.ok(!fnNames(ctx.server.calls).includes('api_saveGoalGoldGrams'), 'gram tidak pernah dikirim');
  assert.deepEqual(ctx.server.grams, {});
  assert.equal(ctx.server.goals[G1].targetAmount, 20000000);
  assert.equal(readParked(ctx.storage).length, 0);
  assert.equal(readQueue(ctx.storage).length, 0);
});

test('R2: patch gram goal LAIN tetap terkirim normal; tanpa konflik semuanya lolos seperti biasa', async () => {
  const ctx = loadSandbox({ swalResponses: [{ isConfirmed: false }] }); // "Nanti Saja"
  await ctx.sandbox.callServer('api_saveGoal', goalEdit(G1, 15000000));
  await ctx.sandbox.callServer('api_saveGoalGoldGrams', gramPatch(G1, 10));
  await ctx.sandbox.callServer('api_saveGoalGoldGrams', gramPatch(G2, 3));
  ctx.server.goals[G1] = { ...ctx.server.goals[G1], version: 2 };
  ctx.sandbox.navigator.onLine = true;
  const synced = await ctx.sandbox.flushOfflineQueue(false);
  assert.equal(synced, 1, 'hanya patch goal G2 yang tersinkronisasi');
  const goldCalls = ctx.server.calls.filter((c) => c.fn === 'api_saveGoalGoldGrams');
  assert.deepEqual(goldCalls.map((c) => c.args[0].goalId), [G2]);
  // "Nanti Saja": konflik + patch G1 tetap terparkir (tidak hilang, tidak di antrean).
  const parked = readParked(ctx.storage);
  assert.equal(parked.length, 1);
  assert.deepEqual(parked[0].followUps.map((f) => f.args[0].goalId), [G1]);
  assert.equal(readQueue(ctx.storage).length, 0);

  const clean = loadSandbox();
  await clean.sandbox.callServer('api_saveGoal', goalEdit(G1, 15000000));
  await clean.sandbox.callServer('api_saveGoalGoldGrams', gramPatch(G1, 10));
  clean.sandbox.navigator.onLine = true;
  assert.equal(await clean.sandbox.flushOfflineQueue(true), 2);
  assert.deepEqual(fnNames(clean.server.calls), ['api_saveGoal', 'api_saveGoalGoldGrams']);
  assert.equal(readParked(clean.storage).length, 0);
  assert.equal(clean.swalCalls.length, 0);
});

test('R2: dua simpanan goal yang sama-sama konflik -> satu konflik, patch gram keduanya ikut berurutan', async () => {
  const ctx = loadSandbox({ swalResponses: [{ isConfirmed: true }, { isConfirmed: true, value: 'mine' }] });
  await ctx.sandbox.callServer('api_saveGoal', goalEdit(G1, 15000000));
  await ctx.sandbox.callServer('api_saveGoalGoldGrams', gramPatch(G1, 10));
  await ctx.sandbox.callServer('api_saveGoal', goalEdit(G1, 16000000));
  await ctx.sandbox.callServer('api_saveGoalGoldGrams', gramPatch(G1, 12));
  ctx.server.goals[G1] = { ...ctx.server.goals[G1], version: 2 };
  ctx.sandbox.navigator.onLine = true;
  await ctx.sandbox.flushOfflineQueue(false);
  const goldCalls = ctx.server.calls.filter((c) => c.fn === 'api_saveGoalGoldGrams');
  assert.deepEqual(goldCalls.map((c) => c.args[0].entry.grams), [10, 12], 'urutan waktu dipertahankan');
  assert.equal(ctx.server.grams[G1].grams, 12);
  assert.equal(ctx.server.goals[G1].targetAmount, 16000000, 'versi goal terakhir yang dipaksa');
  const saveGoalBeforeDialog = ctx.server.calls.filter((c) => c.fn === 'api_saveGoal' && c.args[1] !== 'force').length;
  assert.equal(saveGoalBeforeDialog, 2);
  assert.ok(ctx.server.calls.findIndex((c) => c.fn === 'api_saveGoalGoldGrams') > ctx.server.calls.findIndex((c) => c.args[1] === 'force'));
});

test('R2: patch gram gagal dikirim sesudah goal dipaksa -> konflik tetap terparkir untuk diputuskan lagi', async () => {
  const ctx = loadSandbox({ failGold: true, swalResponses: [{ isConfirmed: true }, { isConfirmed: true, value: 'mine' }] });
  await ctx.sandbox.callServer('api_saveGoal', goalEdit(G1, 15000000));
  await ctx.sandbox.callServer('api_saveGoalGoldGrams', gramPatch(G1, 10));
  ctx.server.goals[G1] = { ...ctx.server.goals[G1], version: 2 };
  ctx.sandbox.navigator.onLine = true;
  await ctx.sandbox.flushOfflineQueue(false);
  const parked = readParked(ctx.storage);
  assert.equal(parked.length, 1, 'tidak hilang diam-diam');
  assert.equal(parked[0].followUps.length, 1);
});

test('R2 L2: gram server berubah sesudah patch ditahan -> "Pakai versi saya" TIDAK menimpa gram yang lebih baru', async () => {
  const ctx = loadSandbox({ swalResponses: [{ isConfirmed: false }] }); // "Nanti Saja"
  ctx.server.grams[G1] = { grams: 8, pricePerGram: 1500000, priceUpdatedAt: '2026-12-01' };
  await ctx.sandbox.callServer('api_saveGoal', goalEdit(G1, 15000000));
  await ctx.sandbox.callServer('api_saveGoalGoldGrams', gramPatch(G1, 10));
  ctx.server.goals[G1] = { ...ctx.server.goals[G1], version: 2 };
  ctx.sandbox.navigator.onLine = true;
  await ctx.sandbox.flushOfflineQueue(false);
  const parked = readParked(ctx.storage);
  assert.deepEqual(parked[0].followUps[0].base, { grams: 8, pricePerGram: 1500000, priceUpdatedAt: '2026-12-01' });

  // Perangkat lain menyimpan gram lebih baru sebelum konflik diputuskan.
  ctx.server.grams[G1] = { grams: 12, pricePerGram: 1600000, priceUpdatedAt: '2026-12-28' };
  let dialogHtml = '';
  ctx.sandbox.Swal.fire = async (opts) => {
    ctx.swalCalls.push(opts);
    if (opts.title === 'Beberapa perubahan bentrok') return { isConfirmed: true };
    dialogHtml = opts.html;
    return { isConfirmed: true, value: 'mine' };
  };
  // Pengguna membuka lagi konflik yang ditunda (resolver antrean yang sama).
  const sc = ctx.sandbox.__mkFeat.syncConflict;
  await sc.promptParkedSyncConflicts(sc.getResolver());
  assert.match(dialogHtml, /Gram emas: 8 g → 10 g/);
  assert.equal(ctx.server.goals[G1].targetAmount, 15000000, 'goal tetap dipaksa sesuai pilihan');
  assert.equal(ctx.server.grams[G1].grams, 12, 'gram yang lebih baru tidak tertimpa patch basi');
  assert.ok(!ctx.server.calls.some((c) => c.fn === 'api_saveGoalGoldGrams'), 'patch gram dilewati');
  assert.equal(readParked(ctx.storage).length, 0, 'konflik selesai');
});

test('R2 L2: gram server sama dengan base -> patch dikirim; base tidak terbaca saat ditahan -> patch dilewati', async () => {
  const same = loadSandbox({ swalResponses: [{ isConfirmed: true }, { isConfirmed: true, value: 'mine' }] });
  same.server.grams[G1] = { grams: 8, pricePerGram: 1500000, priceUpdatedAt: '2026-12-01' };
  await same.sandbox.callServer('api_saveGoal', goalEdit(G1, 15000000));
  await same.sandbox.callServer('api_saveGoalGoldGrams', gramPatch(G1, 10));
  same.server.goals[G1] = { ...same.server.goals[G1], version: 2 };
  same.sandbox.navigator.onLine = true;
  await same.sandbox.flushOfflineQueue(false);
  assert.equal(same.server.grams[G1].grams, 10);

  const blind = loadSandbox({ failGramRead: true, swalResponses: [{ isConfirmed: true }, { isConfirmed: true, value: 'mine' }] });
  await blind.sandbox.callServer('api_saveGoal', goalEdit(G1, 15000000));
  await blind.sandbox.callServer('api_saveGoalGoldGrams', gramPatch(G1, 10));
  blind.server.goals[G1] = { ...blind.server.goals[G1], version: 2 };
  blind.sandbox.navigator.onLine = true;
  // Baca gram gagal hanya saat menahan; saat memutuskan sudah pulih.
  const origRaw = blind.sandbox._rawCallServer;
  let reads = 0;
  blind.sandbox._rawCallServer = (fn, ...a) => {
    if (fn === 'api_getGoalGoldGrams' && reads++ > 0) blind.server.failGramRead = false;
    return origRaw(fn, ...a);
  };
  await blind.sandbox.flushOfflineQueue(false);
  const swalDialog = blind.swalCalls.find((c) => c.title === 'Ada perubahan yang bentrok');
  assert.match(swalDialog.html, /Gram emas: tidak diketahui → 10 g/);
  assert.equal(blind.server.goals[G1].targetAmount, 15000000);
  assert.ok(!blind.server.calls.some((c) => c.fn === 'api_saveGoalGoldGrams'), 'tanpa base: tidak menimpa buta');
});

test('R2 murni: buildFollowUpCalls hanya untuk mine/merge, hanya op yang diizinkan; parkir ulang menggabung followUps', () => {
  const storage = createStorage();
  const sandbox = { console, localStorage: storage, __mkAuthUserId: 'fixture-owner' };
  sandbox.window = sandbox;
  vm.runInNewContext(errorMessagesJs, sandbox);
  vm.runInNewContext(syncConflictJs, sandbox);
  const sc = sandbox.__mkFeat.syncConflict;
  const conflict = {
    kind: 'goal', id: G1, operation: 'update', op: 'api_saveGoal', args: [goalEdit(G1, 1)],
    followUps: [
      { op: 'api_saveGoalGoldGrams', args: [gramPatch(G1, 1)], base: null },
      { op: 'api_deleteTransaction', args: ['tx-1'] },
      { op: 'api_saveGoalGoldGrams' },
    ],
  };
  assert.deepEqual(plain(sc.buildFollowUpCalls(conflict, 'mine', {})), [{ callOp: 'api_saveGoalGoldGrams', callArgs: [gramPatch(G1, 1)] }]);
  assert.equal(sc.buildFollowUpCalls(conflict, 'merge', {}).length, 1);
  for (const choice of ['theirs', 'cancel', 'restore']) assert.deepEqual(plain(sc.buildFollowUpCalls(conflict, choice, {})), [], choice);
  assert.deepEqual(plain(sc.buildFollowUpCalls({ kind: 'goal' }, 'mine', {})), []);
  // L2: server kini berbeda dari base -> dilewati; tanpa peta terkini / tanpa base -> dilewati.
  assert.deepEqual(plain(sc.planFollowUpCalls(conflict, 'mine', { [G1]: { grams: 12 } })), { calls: [], skipped: 1 });
  assert.equal(sc.buildFollowUpCalls(conflict, 'mine').length, 0, 'tanpa peta terkini tidak mengirim buta');
  const noBase = { followUps: [{ op: 'api_saveGoalGoldGrams', args: [gramPatch(G1, 1)] }] };
  assert.equal(sc.buildFollowUpCalls(noBase, 'mine', {}).length, 0, 'base tidak tercatat = tidak dikirim');
  const withBase = { followUps: [
    { op: 'api_saveGoalGoldGrams', args: [gramPatch(G1, 10)], base: { grams: 8, pricePerGram: 1500000, priceUpdatedAt: '2026-12-01' } },
    { op: 'api_saveGoalGoldGrams', args: [{ goalId: G1, entry: null }] },
  ] };
  assert.equal(sc.buildFollowUpCalls(withBase, 'mine', { [G1]: { grams: 8, pricePerGram: 1500000, priceUpdatedAt: '2026-12-01' } }).length, 2,
    'base pertama berlaku untuk semua patch goal itu');
  assert.deepEqual(plain(sc.followUpGoldValueLines(withBase)), ['Gram emas: 8 g → dihapus']);
  assert.deepEqual(plain(sc.followUpGoldValueLines(noBase)), ['Gram emas: tidak diketahui → 1 g']);

  sc.parkSyncConflict({ kind: 'goal', id: G1, operation: 'update', followUps: [{ op: 'api_saveGoalGoldGrams', args: [gramPatch(G1, 1)] }] });
  sc.parkSyncConflict({ kind: 'goal', id: G1, operation: 'update', followUps: [{ op: 'api_saveGoalGoldGrams', args: [gramPatch(G1, 2)] }] });
  sc.parkSyncConflict({ kind: 'goal', id: G1, operation: 'update' });
  const parked = sc.getParkedSyncConflicts();
  assert.equal(parked.length, 1);
  assert.deepEqual(plain(parked[0].followUps.map((f) => f.args[0].entry.grams)), [1, 2]);
  sc.parkSyncConflict({ kind: 'transaction', id: 'tx-9', operation: 'update' });
  assert.equal(sc.getParkedSyncConflicts().find((c) => c.kind === 'transaction').followUps, undefined, 'konflik lain tanpa followUps');
});

test('R2 i18n: sync.followup_gold berpasangan ID/EN', () => {
  const { id, en } = loadI18n();
  assert.ok(id['sync.followup_gold'] && en['sync.followup_gold']);
  assert.notEqual(id['sync.followup_gold'], en['sync.followup_gold']);
  assert.match(syncConflictJs, /'sync\.followup_gold': '/);
});
