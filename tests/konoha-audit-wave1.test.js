const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const offlineJs = fs.readFileSync('web/ui-feat-offline.js', 'utf8');
const cacheJs = fs.readFileSync('web/ui-feat-cache.js', 'utf8');
const portfolioJs = fs.readFileSync('web/supabase-portfolio.js', 'utf8');
const stateJs = fs.readFileSync('web/ui-state.js', 'utf8');
const walletsJs = fs.readFileSync('web/ui-wallets.js', 'utf8');

function createStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    get length() { return map.size; },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

function createFakeIndexedDB() {
  const databases = new Map();
  const later = (fn) => setTimeout(fn, 0);
  class Req {
    constructor() { this.result = undefined; this.onsuccess = null; this.onerror = null; this.onupgradeneeded = null; }
  }
  function makeStore(map, keyPath) {
    return {
      put(value) { const req = new Req(); map.set(value[keyPath], value); later(() => req.onsuccess && req.onsuccess({ target: req })); return req; },
      get(key) { const req = new Req(); req.result = map.has(key) ? map.get(key) : undefined; later(() => req.onsuccess && req.onsuccess({ target: req })); return req; },
      getAll() { const req = new Req(); req.result = [...map.values()]; later(() => req.onsuccess && req.onsuccess({ target: req })); return req; },
      delete(key) { const req = new Req(); map.delete(key); later(() => req.onsuccess && req.onsuccess({ target: req })); return req; }
    };
  }
  function makeDb(rec) {
    return {
      get objectStoreNames() { return { contains: (n) => rec.stores.has(n) }; },
      createObjectStore(name, opts) {
        if (!rec.stores.has(name)) rec.stores.set(name, new Map());
        rec.keyPaths.set(name, (opts && opts.keyPath) || 'key');
        return makeStore(rec.stores.get(name), rec.keyPaths.get(name));
      },
      transaction() {
        const tx = { objectStore: (n) => makeStore(rec.stores.get(n), rec.keyPaths.get(n)), oncomplete: null, onerror: null };
        later(() => tx.oncomplete && tx.oncomplete());
        return tx;
      },
      close() {}
    };
  }
  return {
    open(name, version) {
      const req = new Req();
      later(() => {
        let rec = databases.get(name);
        if (!rec) { rec = { version: 0, stores: new Map(), keyPaths: new Map() }; databases.set(name, rec); }
        req.result = makeDb(rec);
        if (version > rec.version) { if (req.onupgradeneeded) req.onupgradeneeded({ target: req }); rec.version = version; }
        if (req.onsuccess) req.onsuccess({ target: req });
      });
      return req;
    }
  };
}

function makeOfflineSandbox() {
  const storage = createStorage();
  let nextOnline = false;
  const sandbox = {
    console,
    crypto: webcrypto,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    localStorage: storage,
    indexedDB: createFakeIndexedDB(),
    navigator: { get onLine() { return nextOnline; } },
    addEventListener: () => {},
    document: { addEventListener: () => {}, getElementById: () => null },
    __mkAuthUserId: 'u1',
    sessionUser: 'u1',
    DB: {
      wallets: [{ id: 'w1', name: 'BCA', kind: 'bank', openingBalance: 1000000, version: 1 }, { id: 'w2', name: 'Cash', kind: 'cash', openingBalance: 0, version: 1 }],
      transactions: [{ id: 'tx-1', tanggal: '2026-12-01', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 25000, keterangan: 'Asli', walletId: 'w1', version: 4 }],
      transfers: [],
      budgets: [],
      goals: [],
      recurring: []
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.__setOnline = (v) => { nextOnline = Boolean(v); };
  sandbox.callServer = async () => ({});
  vm.runInNewContext(offlineJs, sandbox);
  vm.runInNewContext(cacheJs, sandbox);
  return sandbox;
}

test('Konoha Wave 1 P0: mergeQueuedOfflineTx menangani delete tanpa crash, memfilter op non-tx, dan memperbarui update in-place', async () => {
  const sandbox = makeOfflineSandbox();
  for (const it of [
    { localId: 'offline-del-tx-del', op: 'api_deleteTransaction', targetId: 'tx-del', ownerId: 'u1', createdAt: '2026-12-02T01:00:00Z' },
    { localId: 'offline-upd-tx-1', op: 'api_updateTransaction', targetId: 'tx-1', ownerId: 'u1', createdAt: '2026-12-02T02:00:00Z', payload: { tanggal: '2026-12-02', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 50000, keterangan: 'Edit Offline', walletId: 'w1' } },
    { localId: 'offline-tr-1', op: 'api_addTransfer', ownerId: 'u1', createdAt: '2026-12-02T03:00:00Z', payload: { tanggal: '2026-12-02', fromWallet: 'w1', toWallet: 'w2', nominal: 200000 } },
    { localId: 'offline-b-1', op: 'api_saveBudget', ownerId: 'u1', createdAt: '2026-12-02T04:00:00Z', payload: { args: ['Makan', '2026-12', 500000] } },
    { localId: 'offline-add-1', op: 'api_addTransaction', ownerId: 'u1', createdAt: '2026-12-02T05:00:00Z', payload: { tanggal: '2026-12-02', tipe: 'Pemasukan', kategori: 'Gaji', nominal: 100000, keterangan: 'Baru', walletId: 'w1' } }
  ]) {
    await sandbox.__mkFeat.saveOfflineQueueItem(it, 'u1');
  }

  const merged = await sandbox.mergeQueuedOfflineTx({
    transactions: [
      { id: 'tx-del', tanggal: '2026-12-01', tipe: 'Pengeluaran', kategori: 'Jajan', nominal: 10000, keterangan: '', walletId: 'w1' },
      { id: 'tx-1', tanggal: '2026-12-01', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 25000, keterangan: 'Asli', walletId: 'w1', version: 4 }
    ]
  });

  assert.equal(merged.transactions.length, 2, 'hanya tx-1 (ter-update) dan offline-add-1 yang boleh ada di transactions');
  assert.equal(merged.transactions.some((tx) => tx.id === 'tx-del'), false, 'tx terhapus di antrean harus hilang');
  assert.equal(merged.transactions[0].nominal, 50000);
  assert.equal(merged.transactions[0].version, 4);
  assert.equal(merged.transactions[1].id, 'offline-add-1');
});

test('Konoha Wave 1 P1: edit offline kedua atas transaksi server mempertahankan baseVersion dan base asli', async () => {
  const sandbox = makeOfflineSandbox();
  sandbox.__mkFeat.waitAndWrapCallServer();

  const first = await sandbox.callServer('api_updateTransaction', 'tx-1', {
    tanggal: '2026-12-01', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 30000, keterangan: 'Edit 1', walletId: 'w1'
  });
  sandbox.DB.transactions[0] = first.transaction;
  assert.equal(first.transaction.version, 4, 'respons optimistik edit offline pertama harus mempertahankan version 4');

  const second = await sandbox.callServer('api_updateTransaction', 'tx-1', {
    tanggal: '2026-12-01', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 45000, keterangan: 'Edit 2', walletId: 'w1'
  });
  const q = sandbox.__mkFeat.readLocalQueue();
  assert.equal(q.length, 1);
  assert.equal(q[0].baseVersion, 4, 'edit offline kedua harus mempertahankan baseVersion asli server (4)');
  assert.equal(q[0].base.nominal, 25000, 'edit offline kedua harus mempertahankan snapshot base asli (25000)');
  assert.equal(second.transaction.version, 4);
});

test('Konoha Wave 1 P1: transfer offline > 50% saldo tidak ditolak pre-check saat flush & transfer optimistik dibersihkan setelah sukses', async () => {
  const sandbox = makeOfflineSandbox();
  sandbox.__setOnline(false);

  // Muat portfolio handler untuk menguji checkTransferBalancePrecondition + api_addTransfer nyata.
  const rpcCalls = [];
  sandbox.__mkSb = {
    sb: {
      auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } }, error: null }) },
      rpc: async (name, args) => {
        rpcCalls.push({ name, args });
        return { data: [{ transfers: [], wallets: sandbox.DB.wallets }], error: null };
      }
    },
    handlers: {},
    fail: (e) => { if (e) throw e; },
    num: (v) => Number(v) || 0,
    ymd: () => '2026-12-02',
    MAX_NOMINAL: 999999999999.99,
    fetchAll: async () => [],
    fetchWalletsAndTransfers: async () => ({ wallets: sandbox.DB.wallets, transfers: [] }),
    trxFromRow: (r) => r,
    loadVersionedRow: async () => ({ version: 1 }),
    createConflictError: (_k, d) => Object.assign(new Error('conflict'), { conflict: d }),
    resolveMarketPrices: async () => ({}),
    markIdempotentReplay: (r) => r
  };
  sandbox.callServer = (fn, ...args) => sandbox.__mkSb.handlers[fn](...args);
  vm.runInNewContext(portfolioJs, sandbox);
  sandbox.__mkFeat.waitAndWrapCallServer();

  const enqueued = await sandbox.callServer('api_addTransfer', {
    fromWallet: 'w1', toWallet: 'w2', nominal: 700000, fee: 0, tanggal: '2026-12-02', keterangan: 'Tarik 70%'
  });
  sandbox.DB.transfers = enqueued.transfers;
  assert.equal(sandbox.DB.transfers.length, 1);

  sandbox.__setOnline(true);
  const synced = await sandbox.flushOfflineQueue({ silent: true });
  assert.equal(synced, 1, 'transfer offline > 50% saldo harus berhasil di-flush tanpa self-rejection');
  assert.equal(sandbox.__mkFeat.readLocalQueue().length, 0);
  assert.equal(rpcCalls.length, 1);
  assert.equal(sandbox.DB.transfers.length, 0, 'transfer optimistik lokal harus dibersihkan setelah sync sukses');
});

test('Konoha Wave 1 P1: api_deleteWallet menyertakan version & legacy_id saat refetch transactions', async () => {
  const selectArgs = [];
  const sandbox = {
    console,
    DB: { wallets: [], transactions: [], transfers: [] },
    __mkSb: {
      sb: { rpc: async () => ({ data: [{ conflict: false }], error: null }) },
      handlers: {},
      fail: (e) => { if (e) throw e; },
      num: (v) => Number(v) || 0,
      ymd: () => '2026-12-02',
      MAX_NOMINAL: 999999999999.99,
      fetchAll: async (table, cols) => { selectArgs.push({ table, cols }); return []; },
      fetchWalletsAndTransfers: async () => ({ wallets: [], transfers: [] }),
      trxFromRow: (r) => r,
      loadVersionedRow: async () => ({ version: 1 }),
      createConflictError: (_k, d) => Object.assign(new Error('conflict'), { conflict: d }),
      resolveMarketPrices: async () => ({}),
      markIdempotentReplay: (r) => r
    }
  };
  sandbox.window = sandbox;
  vm.runInNewContext(portfolioJs, sandbox);
  await sandbox.__mkSb.handlers.api_deleteWallet('w1', 1);
  assert.equal(selectArgs.length, 1);
  assert.match(selectArgs[0].cols, /\bversion\b/);
  assert.match(selectArgs[0].cols, /\blegacy_id\b/);
});

test('Konoha Wave 1 P1: editWallet dompet bersaldo negatif mempertahankan tanda minus dan tidak menggandakan openingBalance', async () => {
  const inputs = {};
  const makeEl = (id, initVal = '') => ({
    id,
    value: initVal,
    dataset: {},
    _listeners: {},
    addEventListener(ev, fn) { (this._listeners[ev] = this._listeners[ev] || []).push(fn); },
    focus() {}
  });
  let callArgs = null;
  const sandbox = {
    console,
    Intl,
    localStorage: createStorage(),
    t: (k) => k,
    FinanceAnalysisCore: {
      computeWalletBalances: () => ({ w1: -50000 })
    },
    document: {
      documentElement: { classList: { contains: () => false } },
      getElementById: (id) => inputs[id] || null,
      querySelectorAll: () => []
    },
    Swal: {
      showValidationMessage: (m) => { sandbox._validationMsg = m; },
      fire: async (opts) => {
        sandbox._swalHtml = opts.html;
        const valMatch = opts.html.match(/id="wl-bal"[^>]*value="([^"]*)"/);
        inputs['wl-name'] = makeEl('wl-name', 'BCA Minus');
        inputs['wl-kind'] = makeEl('wl-kind', 'bank');
        inputs['wl-bal'] = makeEl('wl-bal', valMatch ? valMatch[1] : '');
        opts.didOpen();
        const confirmed = opts.preConfirm();
        assert.ok(confirmed, 'preConfirm harus menerima saldo negatif yang valid');
        return { isConfirmed: true, value: confirmed };
      }
    },
    getSwalClass: () => '',
    callServer: async (...args) => { callArgs = args; return { wallets: [] }; },
    refreshFromServer: async () => {},
    showActionError: (e) => { throw e; }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(stateJs, sandbox);
  sandbox.callServer = async (...args) => { callArgs = args; return { wallets: [] }; };
  sandbox.refreshFromServer = async () => {};
  sandbox.showActionError = (e) => { throw e; };
  sandbox.renderAll = () => {};
  sandbox.DB.wallets = [{ id: 'w1', name: 'BCA', kind: 'bank', openingBalance: 0, version: 2 }];
  sandbox.DB.transactions = [{ id: 'tx-out', walletId: 'w1', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 50000 }];
  sandbox.DB.transfers = [];
  vm.runInNewContext(walletsJs, sandbox);

  await sandbox.editWallet('w1');
  assert.match(sandbox._swalHtml, /value="-50\.000"/, 'kolom saldo harus terisi -50.000');
  assert.ok(callArgs && callArgs[0] === 'api_updateWallet');
  // Perbaikan bug 7 Des 2026: edit nama saja TIDAK mengirim
  // openingBalance sama sekali (dulu mengirim 0 di kasus ini, dan
  // nilai negatif yang ditolak API pada dompet legacy bersaldo awal
  // negatif sehingga rename selalu gagal).
  assert.ok(!('openingBalance' in callArgs[2]), 'openingBalance tidak boleh dikirim saat hanya mengganti nama');
  assert.equal(callArgs[2].name, 'BCA Minus');
});
