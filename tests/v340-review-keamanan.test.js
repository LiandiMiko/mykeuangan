// v3.40 — perbaikan review keamanan @akatsuki (F1–F5; F7 di
// tests/pin-session-binding.test.js karena memakai harness PIN-nya).
//  F1: "Pakai untuk belanja" dari perangkat basi tidak memindah dua kali
//      (muat ulang + hitung ulang sesudah konfirmasi, kunci idempoten
//      deterministik untuk balapan dua perangkat).
//  F2: iuran arisan tercatat tapi tanda setor gagal -> pesan khusus,
//      tidak bisa tercatat dua kali.
//  F3: data setting dari versi lebih baru -> fail closed, tidak ditulis.
//  F4: centang setoran = delta per putaran digabung server; edit/hapus
//      grup = baseHash, ditolak bila grup sudah berubah.
//  F5: modal Bayar tagihan / impor CSV ditandai mk-sensitive-swal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const core = require('../web/finance-analysis-core.js');
const FP = require('../web/finance-pro.js');
const K = require('../web/ui-kredit.js');
const A = require('../web/ui-arisan.js');

const read = (p) => fs.readFileSync(p, 'utf8');
const clone = (v) => JSON.parse(JSON.stringify(v));

/* ------------------------------ F1 ------------------------------ */

function makeServer() {
  return {
    seq: 100,
    keys: new Map(),
    wallets: [{ id: 'w-bca', name: 'BCA', kind: 'bank', currency: 'IDR', openingBalance: 5000000 }],
    transactions: [
      { id: 't-pinjam', tanggal: '2026-12-01', tipe: 'Pemasukan', kategori: 'UtangApp - SPayLater', nominal: 1000000, keterangan: 'Pinjam', walletId: '', currency: 'IDR' }
    ]
  };
}

// Server palsu: getInitialData = keadaan server saat dibaca (atau
// snapshot basi bila staleRead diisi), api_addTransaction menghormati
// idempotencyKey seperti indeks unik (user_id, idempotency_key).
function serverCall(server, calls, staleRead) {
  return async (fn, payload) => {
    calls.push(fn);
    if (fn === 'getInitialData') return clone(staleRead || { transactions: server.transactions, wallets: server.wallets });
    if (fn === 'api_addWallet') {
      const w = Object.assign({ id: 'w-' + (++server.seq) }, payload);
      server.wallets.push(w);
      return { wallets: clone(server.wallets) };
    }
    if (fn === 'api_addTransaction') {
      const key = payload && payload.idempotencyKey;
      if (key && server.keys.has(key)) return { transaction: clone(server.keys.get(key)), replayed: true };
      const tx = Object.assign({ id: 't-' + (++server.seq), currency: 'IDR' }, payload);
      delete tx.idempotencyKey;
      server.transactions.push(tx);
      if (key) server.keys.set(key, tx);
      return { transaction: clone(tx) };
    }
    throw new Error('panggilan tak terduga ' + fn);
  };
}

function makeKreditDevice(server, snapshot, staleRead) {
  const calls = [];
  const swals = [];
  const sb = {
    console,
    DB: { wallets: clone(snapshot.wallets), transactions: clone(snapshot.transactions) },
    FinanceAnalysisCore: core,
    FinancePro: FP,
    localToday: () => '2026-12-29',
    t: (k) => k,
    escapeHtmlJS: (s) => String(s == null ? '' : s),
    formatRupiah: (n) => 'Rp ' + n,
    getSwalClass: () => '',
    bindNominalInputs: () => {},
    parseFormattedNominal: (s) => Number(String(s).replace(/\D/g, '')),
    showActionError: (e) => { sb.__error = e; },
    document: { getElementById: () => ({ value: '' }) },
    Swal: {
      showValidationMessage: () => {},
      fire: async (o) => {
        swals.push(o);
        if (typeof o.preConfirm === 'function') return { isConfirmed: true, value: o.preConfirm() };
        return { isConfirmed: true };
      }
    }
  };
  sb.callServer = serverCall(server, calls, staleRead);
  sb.refreshFromServer = async (p) => {
    if (!p) return;
    if (p.wallets) sb.DB.wallets = p.wallets;
    if (p.transactions) sb.DB.transactions = p.transactions;
    if (p.transaction) {
      const i = sb.DB.transactions.findIndex((x) => x.id === p.transaction.id);
      if (i === -1) sb.DB.transactions.push(p.transaction); else sb.DB.transactions[i] = p.transaction;
    }
  };
  sb.walletBalances = () => core.computeWalletBalances(sb.DB.wallets, sb.DB.transactions, []);
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(read('web/ui-kredit.js'), sb);
  return { sb, calls, swals };
}

const migrationTxs = (server) => server.transactions.filter((t) => t.keterangan === K.MIGRATION_NOTE);
const creditBills = (server) => core.creditBillsIdr(server.wallets, core.computeWalletBalances(server.wallets, server.transactions, [])).total;

test('F1: perangkat basi menekan "Pakai untuk belanja" sesudah HP memindah -> batal, tidak ada yang dicatat', async () => {
  const server = makeServer();
  const before = clone({ transactions: server.transactions, wallets: server.wallets });
  const phone = makeKreditDevice(server, before);
  await phone.sb.useDebtEntityForShopping('SPayLater');
  assert.equal(migrationTxs(server).length, 1);
  assert.equal(K.entityDebtBalance(server.transactions, server.wallets, 'UtangApp', 'SPayLater'), 0);
  assert.equal(creditBills(server), 1000000);

  // Laptop masih memegang data sebelum pemindahan.
  const laptop = makeKreditDevice(server, before);
  const walletsBefore = server.wallets.length;
  const txBefore = server.transactions.length;
  await laptop.sb.useDebtEntityForShopping('SPayLater');
  assert.ok(laptop.calls.includes('getInitialData'), 'data server dimuat ulang sesudah konfirmasi');
  assert.ok(!laptop.calls.includes('api_addTransaction'), 'tidak ada transaksi pemindahan kedua');
  assert.ok(!laptop.calls.includes('api_addWallet'), 'tidak ada dompet kedua');
  assert.equal(server.transactions.length, txBefore);
  assert.equal(server.wallets.length, walletsBefore);
  assert.equal(K.entityDebtBalance(server.transactions, server.wallets, 'UtangApp', 'SPayLater'), 0, 'entitas tidak jadi -1 jt');
  assert.equal(creditBills(server), 1000000, 'tagihan tidak jadi 2 jt');
  const last = laptop.swals[laptop.swals.length - 1];
  assert.equal(last.title, 'kredit.migrate_settled_title');
  assert.equal(last.icon, 'warning');
  assert.equal(laptop.sb.__error, undefined, 'bukan error umum');
  // Total utang tetap sama dengan sebelum pemindahan.
  const flows = core.aggregateWalletAndPeriodFlows(server.transactions, server.wallets, [], '2026-12', 1);
  assert.equal(flows.utangTotalWithCredit, 1000000);
});

test('F1: sisa utang berubah di perangkat lain (bayar sebagian) -> batal dengan angka segar', async () => {
  const server = makeServer();
  const stale = clone({ transactions: server.transactions, wallets: server.wallets });
  server.transactions.push({ id: 't-bayar', tanggal: '2026-12-20', tipe: 'Pengeluaran', kategori: 'UtangApp - SPayLater', nominal: 200000, keterangan: 'Bayar', walletId: 'w-bca', currency: 'IDR' });
  const laptop = makeKreditDevice(server, stale);
  await laptop.sb.useDebtEntityForShopping('SPayLater');
  assert.equal(migrationTxs(server).length, 0);
  assert.ok(!laptop.calls.includes('api_addWallet'));
  const last = laptop.swals[laptop.swals.length - 1];
  assert.equal(last.title, 'kredit.migrate_changed_title');
  assert.equal(last.text, 'kredit.migrate_changed_text', 'kamus kosong di tes: kunci yang dipakai');
  // Sesudah muat ulang, tombol berikutnya memakai angka segar 800 rb.
  await laptop.sb.useDebtEntityForShopping('SPayLater');
  assert.equal(migrationTxs(server).length, 1);
  assert.equal(migrationTxs(server)[0].nominal, 800000);
});

test('F1: dua perangkat membaca keadaan yang sama lalu sama-sama memindah -> satu transaksi (kunci idempoten sama)', async () => {
  const server = makeServer();
  const snapshot = clone({ transactions: server.transactions, wallets: server.wallets });
  const phone = makeKreditDevice(server, snapshot);
  // Laptop membaca server SEBELUM HP menulis (jendela balapan).
  const laptop = makeKreditDevice(server, snapshot, snapshot);
  await phone.sb.useDebtEntityForShopping('SPayLater');
  await laptop.sb.useDebtEntityForShopping('SPayLater');
  assert.equal(migrationTxs(server).length, 1, 'server menyimpan satu baris pemindahan');
  assert.equal(K.entityDebtBalance(server.transactions, server.wallets, 'UtangApp', 'SPayLater'), 0);
  assert.equal(creditBills(server), 1000000);
  assert.equal(server.keys.size, 1);

  const key1 = K.migrationIdempotencyKey('SPayLater', snapshot.transactions, snapshot.wallets, 1000000);
  assert.equal(key1, K.migrationIdempotencyKey('SPayLater', clone(snapshot.transactions).reverse(), snapshot.wallets, 1000000), 'urutan baris tidak berpengaruh');
  const moreTx = snapshot.transactions.concat([{ id: 't-x', tanggal: '2026-12-21', tipe: 'Pemasukan', kategori: 'UtangApp - SPayLater', nominal: 5, walletId: '' }]);
  assert.notEqual(key1, K.migrationIdempotencyKey('SPayLater', moreTx, snapshot.wallets, 1000005), 'keadaan baru = kunci baru');
  assert.notEqual(key1, K.migrationIdempotencyKey('Kredivo', snapshot.transactions, snapshot.wallets, 1000000));
  assert.match(read('web/ui-kredit.js'), /Object\.assign\(\{\}, plan\.transaction, \{ walletId: String\(walletId\), tanggal: todayNow\(\), idempotencyKey \}\)/);
});

test('F1: compareFreshMigration — beda sisa / dompet = batal', () => {
  const draft = { ok: true, remaining: 500, createWallet: {}, reuseWalletId: null };
  assert.deepEqual(K.compareFreshMigration(draft, { ok: true, remaining: 500, createWallet: {}, reuseWalletId: null }), { ok: true });
  assert.equal(K.compareFreshMigration(draft, { ok: true, remaining: 0, createWallet: {}, reuseWalletId: null }).reason, 'settled');
  assert.equal(K.compareFreshMigration(draft, { ok: true, remaining: 400, createWallet: {}, reuseWalletId: null }).reason, 'changed');
  assert.equal(K.compareFreshMigration(draft, { ok: true, remaining: 500, createWallet: null, reuseWalletId: 'w-x' }).reason, 'changed', 'dompet dibuat perangkat lain');
  assert.equal(K.compareFreshMigration({ ok: true, remaining: 0, createWallet: {}, reuseWalletId: null }, { ok: true, remaining: 300, createWallet: {}, reuseWalletId: null }).reason, 'changed');
  assert.equal(K.compareFreshMigration(draft, { ok: false, reason: 'no_wallet' }).ok, false);
});

/* ------------------------------ F3 ------------------------------ */

const MEMBERS = [{ id: 'm1', name: 'Budi' }, { id: 'm2', name: 'Siti' }, { id: 'm3', name: 'Saya' }];
const group = (extra) => Object.assign({ name: 'Arisan RT', contribution: 100000, schedule: 'monthly', dayOfMonth: 10, startMonth: '2027-01', members: MEMBERS.slice() }, extra || {});

test('F3: normalisasi longgar yang membuang data terdeteksi; kanonik saja tidak', () => {
  const known = (raw) => FP.normalizeArisanGroups(raw).map;
  const ok = { g: group({ rounds: { 1: { paidIds: ['m2', 'm1'] } } }) };
  assert.equal(FP.settingDataDropped(ok, known(ok)), false, 'urutan paidIds dikanonikkan, bukan dibuang');
  assert.equal(FP.settingDataDropped({ g: group({ name: '  Arisan   RT ' }) }, known({ g: group({ name: '  Arisan   RT ' }) })), false);
  const newer = { g: group(), h: group({ warna: 'hijau' }) };
  assert.equal(FP.settingDataDropped(newer, known(newer)), true, 'field tak dikenal -> grup dibuang -> terdeteksi');
  const many = {};
  for (let i = 0; i < 21; i += 1) many['g' + i] = group();
  assert.equal(FP.settingDataDropped(many, known(many)), true, 'grup ke-21 dari versi lain');
  const metaKnown = (raw) => FP.normalizeCreditWalletMeta(raw).map;
  assert.equal(FP.settingDataDropped({ w: { minPayPct: '7' } }, metaKnown({ w: { minPayPct: '7' } })), false, '"7" -> 7 bukan kehilangan');
  assert.equal(FP.settingDataDropped({ w: { minPayPct: 7, autopay: true } }, metaKnown({ w: { minPayPct: 7, autopay: true } })), true);
  assert.equal(FP.settingDataDropped({ w: { minPayPct: null } }, {}), false, 'nilai kosong bukan data');
  assert.equal(FP.settingDataDropped([1], {}), true);
  assert.deepEqual(FP.readSettingMapForWrite('{rusak', FP.normalizeArisanGroups), {}, 'JSON rusak = pemulihan');
  assert.throws(() => FP.readSettingMapForWrite(JSON.stringify(newer), FP.normalizeArisanGroups), (e) => e.code === 'MK_SETTING_NEWER' && e.userMessage === FP.SETTING_NEWER_VERSION_MSG);
  assert.equal(FP.SETTING_NEWER_VERSION_MSG, 'Perbarui aplikasi dulu: data ini dibuat versi yang lebih baru.');
});

function loadAdmin(server) {
  const writes = [];
  const values = server;
  const tokens = {};
  const fakeSb = {
    from(table) {
      if (table === 'wallets') return { select: async () => ({ data: (server.walletIds || []).map((id) => ({ id })), error: null }) };
      assert.equal(table, 'settings');
      const filters = {};
      let write;
      const q = {
        select() { return q; },
        eq(k,v) { filters[k]=v; return q; },
        is(k,v) { return q.eq(k,v); },
        insert(row) { Object.assign(filters,row); write=row; return q; },
        update(row) { write=row; return q; },
        async maybeSingle() {
          assert.equal(filters.user_id,'owner');
          const key=filters.key;
          const token=tokens[key] || null;
          if (!write) return { data: values[key] === undefined ? null : {value:values[key],write_token:token} };
          if (write.key ? values[key] !== undefined : filters.write_token !== token) return { data:null };
          writes.push([key,write.value]);
          values[key]=write.value;
          tokens[key]='token-'+writes.length;
          return {data:{key}};
        }
      };
      return q;
    }
  };
  const sandbox = {
    __mkAuthUserId: "owner",
    console, FinancePro: FP,
    __mkSb: {
      sb: fakeSb, handlers: {}, fail: (e) => { if (e) throw e; }, fetchAll: async () => [],
      setSetting: async (key, value) => { writes.push([key, value]); server[key] = value; }
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/supabase-admin.js'), sandbox);
  return { handlers: sandbox.__mkSb.handlers, writes, sandbox };
}

test('F3: server berisi data versi lebih baru -> simpan ditolak, tidak ada yang ditulis', async () => {
  const stored = JSON.stringify({ lama: group(), baru: group({ warna: 'hijau' }) });
  const server = { arisanGroups: stored, creditWalletMeta: JSON.stringify({ w1: { minPayPct: 10, autopay: true } }), walletIds: ['w1', 'w2'] };
  const { handlers, writes } = loadAdmin(server);
  await assert.rejects(handlers.api_saveArisanGroups({ groupId: 'x', group: group() }), (e) => /Perbarui aplikasi dulu/.test(e.message) && e.code === 'MK_SETTING_NEWER');
  await assert.rejects(handlers.api_saveArisanGroups({ groupId: 'lama', round: { index: 1, addPaid: ['m1'] } }), /Perbarui aplikasi dulu/);
  await assert.rejects(handlers.api_saveCreditWalletMeta({ walletId: 'w2', entry: { minPayPct: 5 } }), /Perbarui aplikasi dulu/);
  assert.deepEqual(writes, [], 'tidak ada penulisan sama sekali');
  assert.equal(server.arisanGroups, stored, 'grup versi baru tetap utuh');

  // Demo memakai aturan yang sama.
  const api = read('web/supabase-api.js');
  assert.match(api, /api_saveCreditWalletMeta: \(patch\) => \{[\s\S]*?readSettingMapForWrite\(/);
  assert.match(api, /api_saveArisanGroups: \(patch\) => \{[\s\S]*?readSettingMapForWrite\(/);
});

/* ------------------------------ F4 ------------------------------ */

test('F4: centang setoran dari dua perangkat basi = delta digabung, tidak saling menimpa', async () => {
  const server = { arisanGroups: JSON.stringify(FP.normalizeArisanGroups({ g: group({ meId: 'm3' }) }).map) };
  const { handlers } = loadAdmin(server);
  // HP dan laptop sama-sama membuka putaran 1 dari data yang sama.
  await handlers.api_saveArisanGroups({ groupId: 'g', round: { index: 1, addPaid: ['m1'] } });
  const res = await handlers.api_saveArisanGroups({ groupId: 'g', round: { index: 1, addPaid: ['m2'] } });
  assert.deepEqual(clone(res.arisanGroups.g.rounds), { 1: { paidIds: ['m1', 'm2'] } }, 'centang m1 dari HP tidak hilang');
  const un = await handlers.api_saveArisanGroups({ patches: [{ groupId: 'g', round: { index: 1, removePaid: ['m1'], recipientId: 'm3' } }, { groupId: 'g', round: { index: 2, addPaid: ['m3'] } }] });
  assert.deepEqual(clone(un.arisanGroups.g.rounds), { 1: { recipientId: 'm3', paidIds: ['m2'] }, 2: { paidIds: ['m3'] } });
  const back = await handlers.api_saveArisanGroups({ groupId: 'g', round: { index: 1, recipientId: 'm1' } });
  assert.deepEqual(clone(back.arisanGroups.g.rounds[1]), { paidIds: ['m2'] }, 'penerima kembali ke urutan giliran = tidak disimpan');
  // Putaran/anggota yang sudah tidak ada = konflik, bukan ditebak.
  await assert.rejects(handlers.api_saveArisanGroups({ groupId: 'g', round: { index: 4, addPaid: ['m1'] } }), (e) => e.code === 'MK_ARISAN_CONFLICT');
  await assert.rejects(handlers.api_saveArisanGroups({ groupId: 'g', round: { index: 1, addPaid: ['m9'] } }), (e) => e.code === 'MK_ARISAN_CONFLICT');
  await assert.rejects(handlers.api_saveArisanGroups({ groupId: 'hilang', round: { index: 1, addPaid: ['m1'] } }), (e) => e.code === 'MK_ARISAN_CONFLICT');
});

test('F4: edit/hapus grup dari data basi ditolak (baseHash), konflik membawa peta terkini', async () => {
  const initial = FP.normalizeArisanGroups({ g: group() }).map;
  const server = { arisanGroups: JSON.stringify(initial) };
  const { handlers, writes } = loadAdmin(server);
  const staleHash = FP.arisanGroupHash(initial.g);
  await handlers.api_saveArisanGroups({ groupId: 'g', round: { index: 1, addPaid: ['m1'] } });
  const writesBefore = writes.length;
  const err = await handlers.api_saveArisanGroups({ groupId: 'g', group: group({ name: 'Ganti nama' }), baseHash: staleHash }).catch((e) => e);
  assert.equal(err.code, 'MK_ARISAN_CONFLICT');
  assert.equal(err.message, 'Data arisan berubah di perangkat lain, muat ulang lalu coba lagi.');
  assert.deepEqual(clone(err.arisanGroups.g.rounds), { 1: { paidIds: ['m1'] } }, 'peta terkini ikut dikirim');
  assert.equal((await handlers.api_saveArisanGroups({ groupId: 'g', group: null, baseHash: staleHash }).catch((e) => e)).code, 'MK_ARISAN_CONFLICT');
  assert.equal((await handlers.api_saveArisanGroups({ groupId: 'g', group: group() }).catch((e) => e)).code, 'MK_ARISAN_CONFLICT', 'tanpa baseHash untuk grup yang ada');
  assert.equal((await handlers.api_saveArisanGroups({ groupId: 'baru', group: group(), baseHash: staleHash }).catch((e) => e)).code, 'MK_ARISAN_CONFLICT', 'grup dihapus di perangkat lain');
  assert.equal(writes.length, writesBefore, 'konflik tidak menulis');
  const fresh = JSON.parse(server.arisanGroups);
  const ok = await handlers.api_saveArisanGroups({ groupId: 'g', group: Object.assign({}, fresh.g, { name: 'Ganti nama' }), baseHash: FP.arisanGroupHash(FP.normalizeArisanGroups(fresh).map.g) });
  assert.equal(ok.arisanGroups.g.name, 'Ganti nama');
  // Hash stabil terhadap urutan kunci.
  assert.equal(FP.arisanGroupHash({ b: 1, a: [1, { y: 2, x: 1 }] }), FP.arisanGroupHash({ a: [1, { x: 1, y: 2 }], b: 1 }));
});

test('F4: modal Putaran mengirim delta, Edit/Hapus mengirim baseHash', () => {
  const g = FP.normalizeArisanGroups({ g: group({ rounds: { 1: { paidIds: ['m1'] } } }) }).map.g;
  let draft = A.withPaid(g, 1, 'm2', true);
  draft = A.withPaid(draft, 1, 'm1', false);
  draft = A.withPaid(draft, 2, 'm3', true);
  draft.rounds['3'] = { recipientId: 'm1' };
  assert.deepEqual(clone(A.roundDeltas(g, draft)), [
    { index: 1, addPaid: ['m2'], removePaid: ['m1'] },
    { index: 2, addPaid: ['m3'] },
    { index: 3, recipientId: 'm1' }
  ]);
  assert.deepEqual(A.roundDeltas(g, clone(g)), []);
  const src = read('web/ui-arisan.js');
  assert.match(src, /const patch = \{ patches: deltas\.map\(\(round\) => \(\{ groupId, round \}\)\) \};/);
  assert.match(src, /const patch = \{ groupId: gid, group, baseHash: existingId \? groupBaseHash\(g\) : null \};/);
  assert.match(src, /saveGroupPatchUi\(\{ groupId, group: null, baseHash: groupBaseHash\(g\) \}\)/);
  assert.doesNotMatch(src, /saveGroupPatch\(\{ groupId, group: withPaid/, 'tanda setor tidak lagi menimpa grup utuh');
});

function makeArisanDevice(db, responses) {
  const calls = [];
  const swals = [];
  const els = {
    'ar-tx-wallet': { value: 'w-bca' }, 'ar-tx-nom': { value: '100.000' }, 'ar-tx-date': { value: '2027-01-10' }, 'ar-tx-mark': { checked: true },
    arisanList: { html: '', textContent: '', classList: { add() {}, remove() {} } },
    arisanEmpty: { classList: { add() {}, remove() {} } }
  };
  const sb = {
    console, DB: db, FinancePro: FP,
    localToday: () => '2027-01-10',
    t: (k) => k,
    escapeHtmlJS: (s) => String(s == null ? '' : s),
    formatRupiah: (n) => 'Rp ' + n,
    getSwalClass: () => '',
    bindNominalInputs: () => {},
    walletOptions: () => '',
    formatNominalInputValue: (n) => String(n),
    parseFormattedNominal: (s) => Number(String(s).replace(/\D/g, '')),
    mkActionAttrs: (a, args) => 'data-action="' + a + '" data-args=\'' + JSON.stringify(args) + '\'',
    renderHtml: (el, html) => { el.html = html; },
    showActionError: (e) => { sb.__error = e; },
    localStorage: { getItem: () => 'id' },
    document: { getElementById: (id) => els[id] || null },
    Swal: {
      showValidationMessage: () => {},
      fire: async (o) => {
        swals.push(o);
        if (typeof o.preConfirm === 'function') return { isConfirmed: true, value: o.preConfirm() };
        return { isConfirmed: true };
      }
    }
  };
  sb.callServer = async (fn, payload) => {
    calls.push([fn, payload]);
    const h = responses[fn];
    if (!h) throw new Error('panggilan tak terduga ' + fn);
    return h(payload);
  };
  sb.refreshFromServer = async (p) => { if (p && p.transaction) sb.DB.transactions.push(p.transaction); };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(read('web/ui-arisan.js'), sb);
  return { sb, calls, swals, els };
}

test('F4 UI: hapus grup dari data basi -> pesan konflik, tampilan disegarkan dari peta server', async () => {
  const stale = FP.normalizeArisanGroups({ g: group() }).map;
  const fresh = FP.normalizeArisanGroups({ g: group({ name: 'Diganti HP' }) }).map;
  const dev = makeArisanDevice({ wallets: [], transactions: [], arisanGroups: clone(stale) }, {
    api_saveArisanGroups: () => {
      const e = new Error(FP.ARISAN_CONFLICT_MSG);
      e.code = 'MK_ARISAN_CONFLICT';
      e.arisanGroups = clone(fresh);
      throw e;
    }
  });
  await dev.sb.deleteArisanGroup('g');
  assert.equal(dev.calls[0][1].baseHash, FP.arisanGroupHash(stale.g));
  assert.equal(dev.sb.DB.arisanGroups.g.name, 'Diganti HP', 'DB memakai peta terkini dari server');
  assert.equal(dev.swals[dev.swals.length - 1].title, 'arisan.conflict_title');
  assert.equal(dev.sb.__error, undefined);
  assert.match(dev.els.arisanList.html, /Diganti HP/);
});

/* ------------------------------ F2 ------------------------------ */

test('F2: iuran tercatat tapi tanda setor gagal -> pesan khusus, tidak bisa tercatat dua kali', async () => {
  const g = FP.normalizeArisanGroups({ g: group({ meId: 'm3' }) }).map;
  const serverTx = [];
  let failMark = true;
  const dev = makeArisanDevice({ wallets: [{ id: 'w-bca', currency: 'IDR' }], transactions: [], arisanGroups: clone(g) }, {
    api_addTransaction: (p) => { const tx = Object.assign({ id: 't' + (serverTx.length + 1) }, p); serverTx.push(tx); return { transaction: tx }; },
    api_saveArisanGroups: (patch) => {
      if (failMark) { const e = new Error('Failed to fetch'); e.name = 'TypeError'; throw e; }
      return { arisanGroups: FP.applyArisanPatches(g, FP.normalizeArisanPatch(patch).patches) };
    }
  });
  await dev.sb.arisanRecordContribution('g');
  assert.equal(serverTx.length, 1);
  const markCall = dev.calls.find((c) => c[0] === 'api_saveArisanGroups');
  assert.deepEqual(clone(markCall[1]), { groupId: 'g', round: { index: 1, addPaid: ['m3'] } }, 'tanda setor = delta putaran');
  const last = dev.swals[dev.swals.length - 1];
  assert.equal(last.title, 'arisan.mark_failed_title');
  assert.equal(last.icon, 'warning');
  assert.equal(dev.sb.__error, undefined, 'bukan error umum');
  // Kartu menawarkan "tandai setor", bukan "catat iuranku" lagi.
  dev.sb.renderArisanPanel();
  assert.match(dev.els.arisanList.html, /data-action="arisanMarkMePaid"/);
  assert.doesNotMatch(dev.els.arisanList.html, /data-action="arisanRecordContribution"/);
  // Tombol lama (mis. kartu basi) ditekan lagi: tidak mencatat ulang.
  await dev.sb.arisanRecordContribution('g');
  assert.equal(serverTx.length, 1, 'tetap satu transaksi iuran');
  assert.equal(dev.swals[dev.swals.length - 1].title, 'arisan.already_recorded_title');
  // Tandai setor saja (tanpa transaksi) berhasil saat jaringan kembali.
  failMark = false;
  await dev.sb.arisanMarkMePaid('g');
  assert.equal(serverTx.length, 1);
  assert.deepEqual(clone(dev.sb.DB.arisanGroups.g.rounds), { 1: { paidIds: ['m3'] } });

  const found = A.findRecordedArisanTx(serverTx, g.g, 1, 'contribution');
  assert.equal(found.keterangan, 'Iuran arisan Arisan RT putaran 1');
  assert.equal(A.findRecordedArisanTx(serverTx, g.g, 2, 'contribution'), null);
  assert.equal(A.findRecordedArisanTx(serverTx, g.g, 1, 'payout'), null);
});

/* ------------------------------ F5 ------------------------------ */

test('F5: modal Bayar tagihan dan impor CSV ditandai mk-sensitive-swal dan ditutup saat terkunci', () => {
  const wallets = read('web/ui-wallets.js');
  const transfer = wallets.match(/async function openTransferModal\([\s\S]*?\n  \}\n/)[0];
  assert.match(transfer, /customClass: \{ popup: \(getSwalClass\(\) \+ ' mk-sensitive-swal'\)\.trim\(\) \}/);
  const reports = read('web/ui-reports.js');
  const importFn = reports.match(/async function promptImportWallet\(\) \{[\s\S]*?\n  \}\n/)[0];
  assert.match(importFn, /customClass: \{ popup: \(getSwalClass\(\) \+ ' mk-sensitive-swal'\)\.trim\(\) \}/);

  const fn = read('web/ui-feat-account.js').match(/function closeSensitiveSheets\(\) \{[\s\S]*?\n  \}/)[0];
  for (const [cls, expectClose] of [['swal2-popup mk-sensitive-swal', true], ['swal2-popup', false]]) {
    let closed = false;
    const sb = {
      Swal: {
        isVisible: () => true,
        getPopup: () => ({ classList: { contains: (c) => cls.split(' ').includes(c) } }),
        close: () => { closed = true; }
      }
    };
    sb.root = sb;
    vm.createContext(sb);
    vm.runInContext(fn + '\ncloseSensitiveSheets();', sb);
    assert.equal(closed, expectClose, cls);
  }
});

test('Dua penulis bersamaan tidak menimpa arisan dan perubahan akun membatalkan simpan', async () => {
  const {handlers,writes,sandbox}=loadAdmin({arisanGroups:JSON.stringify({g:group()})});
  const pay=id=>handlers.api_saveArisanGroups({groupId:'g',round:{index:1,addPaid:[id]}});
  const results=await Promise.allSettled([pay('m1'),pay('m2')]);
  assert.equal(writes.length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.code,'MK_ARISAN_CONFLICT');
  const pending=pay('m3');
  sandbox.__mkAuthUserId='other';
  await assert.rejects(pending,/Sesi berubah/);
  assert.equal(writes.length,1);
});

/* ---------------------- Audit 094 G4-L1 ---------------------- */

// Jalankan closeSensitiveSheets() asli terhadap popup Swal berkelas cls.
function closesOnLock(cls) {
  const fn = read('web/ui-feat-account.js').match(/function closeSensitiveSheets\(\) \{[\s\S]*?\n  \}/)[0];
  let closed = false;
  const sb = {
    Swal: {
      isVisible: () => true,
      getPopup: () => ({ classList: { contains: (c) => String(cls).split(/\s+/).includes(c) } }),
      close: () => { closed = true; }
    }
  };
  sb.root = sb;
  vm.createContext(sb);
  vm.runInContext(fn + '\ncloseSensitiveSheets();', sb);
  return closed;
}

test('G4-L1: dialog sisa utang PayLater berubah/lunas ditandai mk-sensitive-swal dan ditutup saat terkunci', async () => {
  for (const settled of [false, true]) {
    const server = makeServer();
    const stale = clone({ transactions: server.transactions, wallets: server.wallets });
    server.transactions.push({ id: 't-bayar', tanggal: '2026-12-20', tipe: 'Pengeluaran', kategori: 'UtangApp - SPayLater',
      nominal: settled ? 1000000 : 200000, keterangan: 'Bayar', walletId: 'w-bca', currency: 'IDR' });
    const laptop = makeKreditDevice(server, stale);
    await laptop.sb.useDebtEntityForShopping('SPayLater');
    const last = laptop.swals[laptop.swals.length - 1];
    assert.equal(last.title, settled ? 'kredit.migrate_settled_title' : 'kredit.migrate_changed_title');
    assert.ok(String(last.customClass.popup).split(/\s+/).includes('mk-sensitive-swal'), 'popup ditandai sensitif');
    assert.equal(closesOnLock(last.customClass.popup), true, 'ditutup saat aplikasi terkunci');
  }
  assert.equal(closesOnLock('swal2-popup'), false, 'kontrol: popup biasa tidak ditutup');
});

test('G4-L1: detail transfer (Riwayat Mutasi) ditandai mk-sensitive-swal dan ditutup saat terkunci', async () => {
  const fired = [];
  const sb = {
    console,
    DB: {
      wallets: [{ id: 'w1', name: 'BCA', currency: 'IDR' }, { id: 'w2', name: 'GoPay', currency: 'IDR' }],
      transfers: [{ id: 'tf1', tanggal: '2026-12-20', fromWallet: 'w1', toWallet: 'w2', nominal: 250000, fee: 0, keterangan: 'Isi saldo' }]
    },
    t: (k) => k,
    escapeHtmlJS: (s) => String(s == null ? '' : s),
    getSwalClass: () => 'mk-swal',
    Swal: { fire: async (o) => { fired.push(o); return { isConfirmed: false, isDenied: false }; } }
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(read('web/ui-riwayat-mutasi.js'), sb);
  await sb.openTransferDetail('tf1');
  assert.equal(fired.length, 1);
  assert.match(fired[0].html, /250/);
  assert.deepEqual(String(fired[0].customClass.popup).split(/\s+/), ['mk-swal', 'mk-sensitive-swal']);
  assert.equal(closesOnLock(fired[0].customClass.popup), true);
});

/* ---------------------- Audit 094 G4-L2 ---------------------- */

test('G4-L2: patch restore kredit addOnly tidak menimpa entri yang muncul di server sesudah rencana dibuat', async () => {
  // Rencana restore melihat w1 belum diatur; perangkat lain lalu menyimpan
  // {minPayPct:10}. Restore membawa {minPayPct:5} dari backup.
  const server = { creditWalletMeta: JSON.stringify({ w1: { minPayPct: 10 } }), walletIds: ['w1', 'w2'] };
  const { handlers, writes } = loadAdmin(server);
  const res = clone(await handlers.api_saveCreditWalletMeta({
    patches: [{ walletId: 'w1', entry: { minPayPct: 5 } }, { walletId: 'w2', entry: { minPayAmount: 50000 } }], addOnly: true
  }));
  assert.deepEqual(res.creditWalletMeta, { w1: { minPayPct: 10 }, w2: { minPayAmount: 50000 } }, 'minPayPct 10 tidak jadi 5');
  assert.deepEqual(res.skippedWalletIds, ['w1'], 'yang dilewati dilaporkan');
  assert.equal(writes.length, 1);
  assert.deepEqual(JSON.parse(server.creditWalletMeta), { w1: { minPayPct: 10 }, w2: { minPayAmount: 50000 } });

  // Semua dilewati: tidak ada penulisan (write_token tidak berganti).
  const again = clone(await handlers.api_saveCreditWalletMeta({ patches: [{ walletId: 'w1', entry: { minPayPct: 5 } }], addOnly: true }));
  assert.deepEqual(again.skippedWalletIds, ['w1']);
  assert.deepEqual(again.creditWalletMeta.w1, { minPayPct: 10 });
  assert.equal(writes.length, 1, 'tanpa perubahan, tanpa tulis');

  // Simpan biasa dari layar kredit tetap boleh mengubah entri yang ada.
  const edit = clone(await handlers.api_saveCreditWalletMeta({ walletId: 'w1', entry: { minPayPct: 7 } }));
  assert.deepEqual(edit.creditWalletMeta.w1, { minPayPct: 7 });
  assert.deepEqual(edit.skippedWalletIds, []);

  // Bentuk addOnly yang tidak sah ditolak sebelum membaca server.
  for (const bad of [
    { walletId: 'w2', entry: { minPayPct: 3 }, addOnly: true },
    { patches: [{ walletId: 'w2', entry: null }], addOnly: true },
    { patches: [{ walletId: 'w2', entry: { minPayPct: 3 } }], addOnly: 'ya' },
    { patches: [{ walletId: 'w2', entry: { minPayPct: 3 }, addOnly: true }] }
  ]) {
    await assert.rejects(handlers.api_saveCreditWalletMeta(bad), /tidak valid/, JSON.stringify(bad));
  }
  assert.equal(writes.length, 2);
  assert.equal(FP.normalizeCreditMetaPatch({ patches: [{ walletId: 'w9', entry: { minPayPct: 3 } }], addOnly: true }).patches[0].addOnly, true);
  // addOnly hanya untuk kredit. Arisan (restore memakai baseHash null) dan
  // gram emas tetap menolak kunci itu.
  assert.ok(FP.normalizeArisanPatch({ patches: [{ groupId: 'g', group: group() }], addOnly: true }).errors.length);
  assert.ok(FP.normalizeGoalGoldPatch({ patches: [{ goalId: 'x', entry: null }], addOnly: true }).errors.length);
});

test('G4-L2: demo memakai aturan tambah-saja yang sama', async () => {
  const sandbox = { console, localStorage: { getItem: () => null }, FinancePro: FP, __mkSb: {} };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/supabase-api.js'), sandbox);
  const demo = sandbox.__mkDemo;
  await demo.handleCall('api_saveCreditWalletMeta', [{ walletId: 'demo-w-cc', entry: { minPayPct: 10 } }]);
  const res = clone(await demo.handleCall('api_saveCreditWalletMeta', [{
    patches: [{ walletId: 'demo-w-cc', entry: { minPayPct: 5 } }, { walletId: 'demo-w-bca', entry: { minPayAmount: 50000 } }], addOnly: true
  }]));
  assert.deepEqual(res.creditWalletMeta['demo-w-cc'], { minPayPct: 10 });
  assert.deepEqual(res.creditWalletMeta['demo-w-bca'], { minPayAmount: 50000 });
  assert.deepEqual(res.skippedWalletIds, ['demo-w-cc']);
  const after = clone(await demo.handleCall('getInitialData', []));
  assert.deepEqual(after.creditWalletMeta['demo-w-cc'], { minPayPct: 10 });
});
