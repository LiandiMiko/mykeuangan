const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Bug 7 Des 2026 (laporan Liandi): edit dompet hanya ganti nama
// ("BCA (m-banking)" -> "BCA", saldo tampil 1.483.400) gagal dengan
// "Saldo awal dompet tidak valid."
//
// Akar masalah: editWallet() selalu mengirim openingBalance hasil
// hitung ulang ke api_updateWallet, bahkan saat field saldo tidak
// disentuh. Dompet legacy bersaldo awal negatif (keadaan nyata yang
// diakui sistem) selalu ditolak API (opening < 0), jadi tidak bisa
// di-rename sama sekali. Kasus tepi lain: pembulatan tampilan saldo
// bisa membuat saldo awal baru sedikit negatif.
//
// Perbaikan: openingBalance hanya dikirim bila user benar-benar
// mengubah field saldo dari nilai tampil awal; bila perubahan itu
// membuat saldo awal negatif, validasi preConfirm menolak dengan
// pesan jelas dan mengarahkan ke fitur Sesuaikan Saldo.

const stateJs = fs.readFileSync('web/ui-state.js', 'utf8');
const walletsJs = fs.readFileSync('web/ui-wallets.js', 'utf8');
const i18nHtml = fs.readFileSync('src/i18n.html', 'utf8');

function createStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

// Jalankan editWallet() di sandbox vm meniru pola
// tests/konoha-audit-wave1.test.js. `edit` mensimulasikan isian
// user: { name, kind, balanceText } — balanceText null berarti
// field saldo tidak disentuh (nilai tampil awal dipertahankan).
async function runEditWallet({ wallet, balance, edit }) {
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
      computeWalletBalances: () => ({ [wallet.id]: balance })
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
        inputs['wl-name'] = makeEl('wl-name', edit.name !== undefined ? edit.name : wallet.name);
        inputs['wl-kind'] = makeEl('wl-kind', edit.kind !== undefined ? edit.kind : wallet.kind);
        inputs['wl-bal'] = makeEl('wl-bal', edit.balanceText !== undefined && edit.balanceText !== null
          ? edit.balanceText
          : (valMatch ? valMatch[1] : ''));
        opts.didOpen();
        const confirmed = opts.preConfirm();
        sandbox._preConfirm = confirmed;
        if (!confirmed) return { isConfirmed: false };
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
  sandbox.DB.wallets = [wallet];
  sandbox.DB.transactions = [];
  sandbox.DB.transfers = [];
  vm.runInNewContext(walletsJs, sandbox);

  await sandbox.editWallet(wallet.id);
  return { callArgs, validationMsg: sandbox._validationMsg, preConfirm: sandbox._preConfirm };
}

test('rename saja pada dompet legacy saldo awal negatif: payload tanpa openingBalance, sukses', async () => {
  // Persis laporan Liandi: saldo tampil 1.483.400, hanya nama diganti.
  const { callArgs } = await runEditWallet({
    wallet: { id: 'w1', name: 'BCA (m-banking)', kind: 'bank', openingBalance: -500000, version: 3 },
    balance: 1483400,
    edit: { name: 'BCA' }
  });
  assert.ok(callArgs && callArgs[0] === 'api_updateWallet', 'api_updateWallet harus dipanggil');
  assert.equal(callArgs[2].name, 'BCA');
  assert.ok(!('openingBalance' in callArgs[2]),
    'openingBalance tidak boleh dikirim saat saldo tidak diubah (nilai negatifnya ditolak API)');
});

test('rename saja dengan saldo pecahan (pembulatan tampilan): tetap tanpa openingBalance', async () => {
  const { callArgs } = await runEditWallet({
    wallet: { id: 'w1', name: 'Tunai', kind: 'cash', openingBalance: 0, version: 1 },
    balance: 100.4,
    edit: { name: 'Tunai Baru' }
  });
  assert.ok(callArgs && callArgs[0] === 'api_updateWallet');
  assert.equal(callArgs[2].name, 'Tunai Baru');
  assert.ok(!('openingBalance' in callArgs[2]),
    'selisih pembulatan tampilan tidak boleh dianggap perubahan saldo');
});

test('ubah saldo normal: openingBalance terhitung dari selisih saldo', async () => {
  const { callArgs } = await runEditWallet({
    wallet: { id: 'w1', name: 'BCA', kind: 'bank', openingBalance: 1000000, version: 3 },
    balance: 1483400,
    edit: { balanceText: '1.500.000' }
  });
  assert.ok(callArgs && callArgs[0] === 'api_updateWallet');
  // 1.000.000 + (1.500.000 - 1.483.400) = 1.016.600
  assert.equal(callArgs[2].openingBalance, 1016600);
});

test('ubah saldo hingga saldo awal negatif: validasi menolak, api tidak dipanggil', async () => {
  const { callArgs, validationMsg, preConfirm } = await runEditWallet({
    wallet: { id: 'w1', name: 'BCA', kind: 'bank', openingBalance: 100000, version: 3 },
    balance: 1483400,
    edit: { balanceText: '1.000.000' }
  });
  assert.equal(preConfirm, false, 'preConfirm harus menolak');
  assert.equal(validationMsg, 'wallet.balance_opening_negative');
  assert.equal(callArgs, null, 'api_updateWallet tidak boleh dipanggil');
});

test('rename + ganti jenis dompet legacy saldo awal negatif: payload tanpa openingBalance', async () => {
  const { callArgs } = await runEditWallet({
    wallet: { id: 'w1', name: 'BCA (m-banking)', kind: 'bank', openingBalance: -500000, version: 3 },
    balance: 1483400,
    edit: { name: 'BCA', kind: 'bank' }
  });
  assert.ok(callArgs && callArgs[0] === 'api_updateWallet');
  assert.equal(callArgs[2].name, 'BCA');
  assert.ok(!('openingBalance' in callArgs[2]));
});

test('migrasi penjaga saldo awal: rename baris legacy negatif tidak lagi ditolak constraint', () => {
  // Laporan ulang Liandi 7 Des malam: sesudah v3.20.58 rename MASIH
  // gagal. Sebabnya check constraint NOT VALID tetap ditegakkan
  // Postgres pada setiap UPDATE baris lama, walau opening_balance
  // tidak disentuh. Migrasi menggantinya dengan trigger yang hanya
  // menolak opening_balance yang BARU dibuat negatif.
  const mig = fs.readFileSync(
    'supabase/migrations/20261207221500_wallet_rename_legacy_negative_opening.sql', 'utf8');
  assert.match(mig, /drop constraint if exists wallets_opening_balance_nonnegative/);
  assert.match(mig, /before insert or update of opening_balance on public\.wallets/);
  assert.match(mig, /new\.opening_balance is distinct from old\.opening_balance/);
  assert.match(mig, /errcode = '23514'/);
  assert.match(mig, /constraint = 'wallets_opening_balance_nonnegative'/);
  // Klien memetakan penolakan itu ke pesan ramah, bukan pesan mentah DB.
  const portfolioJs = fs.readFileSync('web/supabase-portfolio.js', 'utf8');
  assert.match(portfolioJs, /Saldo awal dompet tidak boleh negatif\. Gunakan Sesuaikan Saldo/);
});

test('string validasi saldo awal negatif ada di kamus i18n id + en', () => {
  const occurrences = i18nHtml.split("'wallet.balance_opening_negative'").length - 1;
  assert.equal(occurrences, 2, 'kunci harus ada untuk id dan en');
  assert.match(i18nHtml, /Sesuaikan Saldo/);
  assert.match(i18nHtml, /Reconcile Balance/);
});
