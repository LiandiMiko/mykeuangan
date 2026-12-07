const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Backup = require('../web/finance-analysis-backup.js');

const roundTrip = (obj) => JSON.parse(JSON.stringify(obj));
const group = '5f161200-0000-4000-8000-000000000010';

const backupFixture = () => ({
  schemaVersion: 2,
  scope: 'personal',
  wallets: [
    { id: 'card-uji', name: 'Kartu dummy', kind: 'credit_card', openingBalance: 0, creditLimit: 1000000.25, billingDay: 18, dueDay: 25 },
    { id: 'paylater-uji', name: 'PayLater dummy', kind: 'paylater', openingBalance: 0, creditLimit: 500000, billingDay: null, dueDay: 4 }
  ],
  transactions: [{ id: 'tx-uji', walletId: 'card-uji', tanggal: '2026-12-03', tipe: 'Pengeluaran', kategori: 'Dummy', nominal: 42.5, splitGroupId: group }],
  budgets: [{ bulan: '2026-12', kategori: 'Tagihan', jumlah: 150000.25, rolloverEnabled: true, rolloverCap: 60000.25 }],
  recurring: [
    { id: 'r-weekly', tipe: 'Pengeluaran', kategori: 'Tagihan', nominal: 30000.25, dayOfMonth: 3, frequency: 'weekly', anchorDate: '2026-12-03', isSubscription: true, active: 'false', lastRun: '2026-12-10' },
    { id: 'r-yearly', tipe: 'Pengeluaran', kategori: 'Tagihan', nominal: 30000.25, dayOfMonth: 3, frequency: 'yearly', anchorDate: '2026-12-03' }
  ],
  workspaces: [{ id: 'never-restored' }]
});

function loadUi(extra = {}) {
  const win = { FinanceAnalysisBackup: Backup, ...extra };
  win.window = win;
  vm.runInNewContext(fs.readFileSync('web/ui-feat-backup.js', 'utf8'), win);
  return win;
}

test('FIN-01 personal backup plan and JSON RPC retain modern metadata end-to-end', () => {
  const source = backupFixture();
  const plan = Backup.prepareBackupRestorePayload(roundTrip(source), {});
  assert.equal(plan.valid, true);
  assert.equal(plan.newRecurring.length, 2, 'frequency distinguishes otherwise identical schedules');
  const payload = roundTrip(loadUi().buildRestoreRpcPayload(plan));
  assert.equal(payload.schemaVersion, 2);
  assert.deepEqual(payload.wallets, source.wallets.map(({ id, ...fields }) => ({ currency: 'IDR', ...fields })));
  assert.deepEqual(payload.budgets, source.budgets);
  assert.deepEqual(payload.recurring[0], {
    tipe: 'Pengeluaran', kategori: 'Tagihan', nominal: 30000.25, dayOfMonth: 3, frequency: 'weekly',
    anchorDate: '2026-12-03', isSubscription: true, active: false, lastRun: '2026-12-10', keterangan: ''
  });
  assert.equal(payload.recurring[1].frequency, 'yearly');
  assert.equal(payload.transactions[0].legacyId, 'tx-uji');
  assert.equal(payload.transactions[0].walletName, 'Kartu dummy');
  assert.equal(payload.transactions[0].splitGroupId, group);
  assert.ok(!Object.hasOwn(payload, 'workspaces'));
});

test('FIN-01 only personal financial collections are exported and disclosed', async () => {
  let copy, prompt;
  const win = loadUi({
    DB: backupFixture(), sessionUser: 'fixture',
    localToday: () => '2026-12-05',
    t: (key) => key, getSwalClass: () => '',
    Swal: { fire: async (dialog) => { prompt = dialog; return { isConfirmed: true }; } },
    saveOrShareFile: (content) => { copy = JSON.parse(content); }
  });
  await win.exportBackupJson();
  assert.equal(copy.schemaVersion, 2);
  assert.equal(copy.scope, 'personal');
  assert.equal(copy.wallets[0].kind, 'credit_card');
  assert.ok(!Object.hasOwn(copy, 'workspaces'));
  assert.match(prompt.html, /Kas bersama, anggota, dan undangan workspace tidak disertakan/);
});

test('FIN-01 repeat restore skips target records; changed settings are not written over', () => {
  const src = backupFixture();
  const existing = roundTrip(src);
  existing.wallets[0].creditLimit = 250000.25;
  existing.recurring[0].active = true;
  existing.budgets[0].rolloverCap = 12000.25;
  const plan = Backup.prepareBackupRestorePayload(src, existing);
  assert.equal(plan.valid, true);
  for (const k of ['newTransactions', 'newWallets', 'newBudgets', 'newRecurring']) assert.equal(plan[k].length, 0);
  assert.equal(existing.wallets[0].creditLimit, 250000.25);
  assert.equal(existing.recurring[0].active, true);
  assert.equal(existing.budgets[0].rolloverCap, 12000.25);
});

test('FIN-01 validate unknown format and corrupt metadata without losses', () => {
  for (const [change, expected] of [
    [(b) => { b.schemaVersion = 3; }, /versi skema/i],
    [(b) => { b.wallets[0].kind = 'unknown'; }, /jenis dompet/i],
    [(b) => { b.wallets[0].dueDay = 30.5; }, /jatuh tempo/i],
    [(b) => { b.wallets[0].creditLimit = 3.141; }, /limit kredit/i],
    [(b) => { b.recurring[0].frequency = 'unsupported'; }, /frekuensi/i],
    [(b) => { b.recurring[0].anchorDate = '2026-02-30'; }, /tanggal acuan/i],
    [(b) => { b.budgets[0].rolloverEnabled = 'mistyped'; }, /rollover/i],
    [(b) => { b.budgets[0].rolloverCap = -1000; }, /rollover/i],
    [(b) => { b.transactions[0].splitGroupId = 'invalid'; }, /grup transaksi/i]
  ]) {
    const source = backupFixture();
    change(source);
    const plan = Backup.prepareBackupRestorePayload(source, {});
    assert.equal(plan.valid, false);
    assert.match(plan.error, expected);
  }
  const sameName = { wallets: [{ id: 'different-wallet', name: 'kartu dummy', kind: 'bank' }] };
  const plan = Backup.prepareBackupRestorePayload(backupFixture(), sameName);
  assert.equal(plan.valid, false, 'never attach a credit-card expense to a bank wallet silently');
  assert.match(plan.error, /jenis dompet.*berbeda/i);
});

test('FIN-01 legacy personal backups omit the new metadata and remain restorable', () => {
  const plan = Backup.prepareBackupRestorePayload({
    version: '3.14',
    data: { wallets: [{ id: 'legacy', name: 'Legacy' }],
      recurring: [{ tipe: 'Pengeluaran', kategori: 'Legacy', nominal: 500, dayOfMonth: 2 }],
      budgets: [{ bulan: '2026-12', kategori: 'Legacy', jumlah: 500 }] }
  }, {});
  assert.equal(plan.valid, true);
  const payload = roundTrip(loadUi().buildRestoreRpcPayload(plan));
  assert.equal(payload.schemaVersion, 2);
  assert.equal(payload.wallets[0].kind, 'bank');
  assert.equal(payload.recurring[0].frequency, undefined);
  assert.equal(payload.budgets[0].rolloverEnabled, undefined);
});

test('FIN-01 missing v2 server fails closed; never calls the legacy lossy RPC', async () => {
  const calls = [];
  const win = { __mkSb: { handlers: {}, sb: { rpc: async (name, args) => {
    calls.push({ name, args });
    return { error: { code: 'PGRST202' } };
  }}, fail: () => { throw new Error('unexpected fallthrough'); } } };
  win.window = win;
  vm.runInNewContext(fs.readFileSync('web/supabase-records.js', 'utf8'), win);
  const plan = Backup.prepareBackupRestorePayload(backupFixture(), {});
  const payload = roundTrip(loadUi().buildRestoreRpcPayload(plan));
  await assert.rejects(() => win.__mkSb.handlers.api_restoreBackup(payload), /server belum mendukung/i);
  assert.deepEqual(calls.map(({ name }) => name), ['restore_backup_v2']);
  assert.deepEqual(calls[0].args.p_payload, payload);
});
