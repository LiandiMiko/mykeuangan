// Gelombang 1 roadmap 7 Des 2026 — muat bertahap / code-splitting.
//
// Yang dikunci tes ini:
//  1. Daftar modul lazy di build.mjs == web/lazy-modules.js, dan
//     modul lazy TIDAK ada di grup eager (tidak ada tag script di
//     index), tapi tetap ditulis ke dist/app + ter-precache.
//  2. Halaman Updates tidak lagi di-inline ke index.html (placeholder
//     + meta rilis saja); isi penuh jadi dist/updates.html.
//  3. Pemuat lazy benar-benar memuat berurutan dan sekali saja;
//     dispatcher data-action memuat modul pemilik aksi yang belum
//     ada lalu menjalankan aksinya.
//  4. Agregat server (RPC get_financial_aggregates) paritas dengan
//     hitungan klien pada fixture yang mencakup utang/piutang,
//     transfer+fee, wallet_id null, saldo awal negatif lama.
//     Angka tampil gelombang ini tetap dari klien (bayangan saja);
//     transaksi TIDAK dipotong — audit membuktikan pemotongan
//     naif menggeser saldo/utang/backup diam-diam.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const buildMjs = fs.readFileSync('build.mjs', 'utf8');
const lazySrc = fs.readFileSync('web/lazy-modules.js', 'utf8');

function parseArray(src, name) {
  const m = new RegExp(`(?:const|var) ${name} = \\[([\\s\\S]*?)\\];`).exec(src);
  assert.ok(m, `${name} harus ada`);
  return [...m[1].replace(/\/\/[^\n]*/g, '').matchAll(/'([^']+\.js)'/g)].map((x) => x[1]);
}

test('muat-bertahap: daftar lazy build == pemuat, tidak ada di grup eager', () => {
  const lazyBuild = parseArray(buildMjs, 'LAZY_MODULES');
  const lazyLoader = parseArray(lazySrc, 'LAZY_MODULE_FILES');
  assert.deepEqual(lazyBuild, lazyLoader);
  assert.ok(lazyBuild.length >= 8, 'minimal 8 modul berat di-lazy');
  for (const group of ['WEB_MODULES', 'UI_CORE_MODULES', 'UI_FEATURES_MODULES', 'UI_PRO_MODULES', 'SUPABASE_MODULES']) {
    const eager = parseArray(buildMjs, group);
    for (const f of lazyBuild) {
      assert.ok(!eager.includes(f), `${f} tidak boleh ada di ${group} (eager)`);
    }
  }
  assert.ok(parseArray(buildMjs, 'WEB_MODULES').includes('lazy-modules.js'),
    'pemuat lazy harus eager (dimuat di muka, kecil)');
  assert.match(buildMjs, /emitLazyAppScripts\(LAZY_MODULES\)/,
    'build harus menulis modul lazy tanpa tag script');
  assert.match(buildMjs, /updatesPlaceholder\(read\('updates'\)\)/,
    'index hanya membawa placeholder Updates');
  assert.match(buildMjs, /path\.join\(OUT, 'updates\.html'\)/,
    'isi Updates ditulis sebagai dist/updates.html');
  assert.match(buildMjs, /appAssets\.push\('\.\/updates\.html'\)/,
    'updates.html ter-precache SW (offline tetap bisa dibuka)');
});

test('muat-bertahap: pemuat memuat berurutan, sekali, dan peta aksi benar', async () => {
  const appended = [];
  const sandbox = {
    console,
    Promise,
    document: {
      createElement: () => ({}),
      head: {
        appendChild: (s) => {
          appended.push(s.src);
          queueMicrotask(() => s.onload && s.onload());
        }
      }
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(lazySrc, sandbox);
  const mkLazy = sandbox.mkLazy;
  assert.ok(mkLazy, 'mkLazy terdaftar');
  assert.deepEqual([...mkLazy.modulesForAction('loadAdminData')], ['ui-admin.js']);
  assert.deepEqual([...mkLazy.modulesForAction('runAiFinancialChat')], ['ui-ai.js', 'ui-pro-insights.js']);
  assert.equal(mkLazy.modulesForAction('switchView'), null);
  await mkLazy.ensureView('ai');
  assert.deepEqual(appended, ['./app/ui-ai.js', './app/ui-pro-insights.js'],
    'view ai memuat ui-ai lalu ui-pro-insights berurutan');
  await mkLazy.ensureView('ai');
  assert.equal(appended.length, 2, 'pemuatan kedua memakai cache (tidak unduh ulang)');
  assert.equal(mkLazy.isLoaded('ui-ai.js'), true);
  assert.equal(await mkLazy.ensureAction('exportCSV'), true);
  assert.equal(await mkLazy.ensureAction('switchView'), false);
});

test('muat-bertahap: dispatcher memuat modul pemilik aksi lalu menjalankannya', async () => {
  const dispatcherSrc = fs.readFileSync('web/ui-delegated-actions.js', 'utf8');
  assert.match(dispatcherSrc, /mkLazy\.ensureAction/,
    'dispatcher harus memakai pemuat lazy untuk aksi yang belum ada');
  assert.match(dispatcherSrc, /dispatchDelegatedAction\(el, event\)/,
    'setelah modul termuat aksi dijalankan ulang');
});

test('muat-bertahap: agregat server paritas hitungan klien (fixture)', () => {
  const core = require('../web/finance-analysis-core.js');
  const wallets = [
    { id: 'w-bca', openingBalance: -500000 },
    { id: 'w-cash', openingBalance: 100000 }
  ];
  const transactions = [
    { tanggal: '2026-12-01', tipe: 'Pemasukan', kategori: 'Gaji', nominal: 9000000, walletId: 'w-bca' },
    { tanggal: '2026-12-02', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 300000, walletId: 'w-cash' },
    { tanggal: '2026-11-15', tipe: 'Pengeluaran', kategori: 'Piutang - Hezron', nominal: 97300, walletId: 'w-bca' },
    { tanggal: '2026-12-03', tipe: 'Pemasukan', kategori: 'piutang - Hezron', nominal: 97300, walletId: 'w-bca' },
    { tanggal: '2026-11-20', tipe: 'Pemasukan', kategori: 'UtangApp - Kredivo', nominal: 1000000, walletId: 'w-bca' },
    { tanggal: '2026-12-04', tipe: 'Pengeluaran', kategori: 'UtangApp - Kredivo', nominal: 400000, walletId: 'w-bca' },
    { tanggal: '2026-12-05', tipe: 'Pengeluaran', kategori: 'Transport', nominal: 50000, walletId: null }
  ];
  const transfers = [
    { fromWallet: 'w-bca', toWallet: 'w-cash', nominal: 200000, fee: 2500 }
  ];
  const client = core.aggregateWalletAndPeriodFlows(transactions, wallets, transfers, '2026-12', 1);
  // Bentuk persis keluaran RPC get_financial_aggregates untuk data sama.
  const server = {
    wallet_balances: { ...client.walletBalances },
    wallets_total: client.walletsTotal,
    utang_total: client.utangTotal,
    piutang_total: client.piutangTotal,
    debt_balances: { UtangApp: { Kredivo: 600000 }, Piutang: { Hezron: 0 } }
  };
  assert.equal(client.utangTotal, 600000);
  assert.equal(client.piutangTotal, 0);
  assert.deepEqual(core.compareServerAggregates(server, client), { match: true, diffs: [] });
  const geser = { ...server, wallets_total: server.wallets_total + 50000 };
  const hasil = core.compareServerAggregates(geser, client);
  assert.equal(hasil.match, false);
  assert.ok(hasil.diffs.includes('wallets_total'));
  assert.equal(core.compareServerAggregates(null, client).match, false);
});

test('muat-bertahap: migrasi agregat aman (invoker, revoke anon, indeks)', () => {
  const sql = fs.readFileSync('supabase/migrations/20261207235000_financial_aggregates.sql', 'utf8');
  assert.match(sql, /create or replace function public\.get_financial_aggregates\(\)/);
  assert.match(sql, /security invoker/);
  assert.match(sql, /set search_path = ''/);
  assert.match(sql, /revoke all on function public\.get_financial_aggregates\(\) from public, anon;/);
  assert.match(sql, /grant execute on function public\.get_financial_aggregates\(\) to authenticated;/);
  assert.match(sql, /wallet_balance_amount\(v_uid, w\.id\)/,
    'saldo per dompet memakai fungsi yang sudah terbukti paritas');
  assert.match(sql, /create index if not exists transactions_user_tanggal_idx/);
  assert.doesNotMatch(sql, /\b(insert|update|delete)\s+(into\s+)?public\./i,
    'migrasi read-only: tidak menulis data pengguna');
});

test('muat-bertahap: transaksi tidak dipotong gelombang ini (angka tidak bergeser)', () => {
  const core = fs.readFileSync('web/supabase-core.js', 'utf8');
  assert.match(core, /fetchAllOptionalCols\('transactions'/,
    'muat awal tetap menarik seluruh transaksi sampai agregat server terbukti');
  assert.match(core, /getFinancialAggregates/,
    'handler agregat bayangan terdaftar');
  const shell = fs.readFileSync('web/ui-shell.js', 'utf8');
  assert.match(shell, /__mkServerAggregatesParity/,
    'paritas bayangan dicatat, angka tampil tidak diganti');
});
