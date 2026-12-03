const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FinanceAnalysis = require('../web/finance-analysis.js');

const ROOT = path.resolve(__dirname, '..');
const migrationSql = fs.readFileSync(
  path.join(ROOT, 'supabase/migrations/20261203090000_sprint2_pnl_split_recurring_rollover.sql'),
  'utf8'
);

test('Sprint 2 SQL Migration: kolom realized_pnl, split_group_id, recurring frequency/subscription, dan budget rollover tersedia', () => {
  assert.match(migrationSql, /ALTER TABLE public\.asset_value_history[\s\S]*realized_pnl/);
  assert.match(migrationSql, /ALTER TABLE public\.transactions[\s\S]*split_group_id/);
  assert.match(migrationSql, /CREATE INDEX IF NOT EXISTS idx_transactions_user_split_group/);
  assert.match(migrationSql, /ALTER TABLE public\.recurring[\s\S]*frequency[\s\S]*is_subscription[\s\S]*anchor_date/);
  assert.match(migrationSql, /CHECK \(frequency IN \('weekly', 'biweekly', 'monthly', 'yearly'\)\)/);
  assert.match(migrationSql, /ALTER TABLE public\.budgets[\s\S]*rollover_enabled[\s\S]*rollover_cap/);
});

test('Fitur #1: computePortfolioPnlAndTimeline menghitung unrealized, realized P/L, dan menggabungkan timeline aset + target', () => {
  const assets = [
    { id: 'a1', name: 'BBCA', type: 'Saham', quantity: 10, buyPrice: 9000, value: 105000 },
    { id: 'a2', name: 'BTC', type: 'Crypto', quantity: 1, buyPrice: 500000, value: 450000 }
  ];
  const assetHistory = [
    {
      id: 'ah-1',
      asset_name: 'BBCA',
      source: 'liquidate',
      old_quantity: 20,
      new_quantity: 10,
      old_buy_price: 9000,
      old_value: 200000,
      new_value: 100000,
      realized_pnl: 15000,
      created_at: '2026-12-01T10:00:00Z'
    },
    {
      id: 'ah-2',
      asset_name: 'Emas',
      source: 'liquidate',
      old_quantity: 2,
      new_quantity: 0,
      old_buy_price: 1000000,
      old_value: 2300000,
      new_value: 0,
      realized_pnl: null,
      created_at: '2026-11-28T09:00:00Z'
    }
  ];
  const goalHistory = [
    {
      id: 'gh-1',
      goal_name: 'Dana Darurat',
      source: 'topup',
      old_current_amount: 1000000,
      new_current_amount: 1500000,
      created_at: '2026-12-02T08:00:00Z'
    }
  ];

  const out = FinanceAnalysis.computePortfolioPnlAndTimeline(assets, assetHistory, goalHistory);
  assert.equal(out.totalMarketValue, 555000);
  assert.equal(out.totalCostBasis, 590000);
  // BBCA: 105k - 90k = +15k; BTC: 450k - 500k = -50k => net -35k
  assert.equal(out.totalUnrealizedPnl, -35000);
  // ah-1 (explicit 15k) + ah-2 (proceeds 2.3M - cost 2M = +300k) = +315k
  assert.equal(out.totalRealizedPnl, 315000);
  assert.equal(out.timeline.length, 3);
  assert.equal(out.timeline[0].kind, 'goal');
  assert.equal(out.timeline[0].deltaValue, 500000);
  assert.equal(out.timeline[1].kind, 'asset');
  assert.equal(out.timeline[1].realizedPnl, 15000);
});

test('Fitur #4: parseReceiptOcrResponse mengekstrak items[] split category dari struk multi-kategori', () => {
  const prompt = FinanceAnalysis.buildReceiptOcrPrompt(['Makanan', 'Rumah Tangga', 'Lainnya'], '2026-12-03', 'id');
  assert.match(prompt, /items/);

  const rawJson = JSON.stringify({
    tanggal: '2026-12-03',
    nominal: 150000,
    kategori: 'Makanan',
    keterangan: 'Indomaret — Roti + Sabun',
    items: [
      { kategori: 'Makanan', nominal: 90000, keterangan: 'Roti & Susu' },
      { kategori: 'Rumah Tangga', nominal: 60000, keterangan: 'Sabun & Tisu' },
      { kategori: '', nominal: 0, keterangan: 'Abaikan' }
    ]
  });
  const parsed = FinanceAnalysis.parseReceiptOcrResponse(rawJson, '2026-12-03');
  assert.equal(parsed.nominal, 150000);
  assert.equal(Array.isArray(parsed.items), true);
  assert.equal(parsed.items.length, 2);
  assert.deepEqual(parsed.items[1], { kategori: 'Rumah Tangga', nominal: 60000, keterangan: 'Sabun & Tisu' });

  const formHtml = fs.readFileSync(path.join(ROOT, 'src/form.html'), 'utf8');
  const formJs = fs.readFileSync(path.join(ROOT, 'web/ui-form.js'), 'utf8');
  const hooksJs = fs.readFileSync(path.join(ROOT, 'web/ui-feat-hooks.js'), 'utf8');
  assert.match(formHtml, /id="splitCategoryBox"/);
  assert.match(formHtml, /id="tr_split_cat_enable"/);
  assert.match(formJs, /function readSplitCategoryRows\(/);
  assert.match(formJs, /function applySplitCategoryItems\(/);
  assert.match(hooksJs, /readSplitCategoryRows/);
  assert.match(hooksJs, /splitGroupId/);
});

test('Fitur #5: getDueRecurringBills mendukung mingguan, 2-mingguan, tahunan, dan computeSubscriptionRadar menghitung total langganan', () => {
  const recurring = [
    {
      id: 'w1',
      tipe: 'Pengeluaran',
      kategori: 'Transport',
      nominal: 50000,
      frequency: 'weekly',
      anchorDate: '2026-12-01',
      dayOfMonth: 1,
      active: true,
      isSubscription: false
    },
    {
      id: 'b1',
      tipe: 'Pengeluaran',
      kategori: 'Gaji Asisten',
      nominal: 300000,
      frequency: 'biweekly',
      anchorDate: '2026-12-02',
      dayOfMonth: 2,
      active: true,
      isSubscription: false
    },
    {
      id: 'y1',
      tipe: 'Pengeluaran',
      kategori: 'Domain',
      nominal: 240000,
      frequency: 'yearly',
      anchorDate: '2025-12-10',
      dayOfMonth: 10,
      active: true,
      isSubscription: true
    },
    {
      id: 'm1',
      tipe: 'Pengeluaran',
      kategori: 'Streaming',
      nominal: 100000,
      frequency: 'monthly',
      dayOfMonth: 5,
      active: true,
      isSubscription: true
    }
  ];

  // As of 2026-12-15:
  // w1 (weekly from 12-01): 12-01, 12-08, 12-15 => 12-01 already recorded in tx => 2 due
  // b1 (biweekly from 12-02): 12-02 => 1 due
  // y1 (yearly Dec 10): 12-10 => 1 due
  // m1 (monthly day 5): 12-05 => 1 due
  const txs = [
    { tanggal: '2026-12-01', tipe: 'Pengeluaran', kategori: 'Transport', nominal: 50000 }
  ];
  const due = FinanceAnalysis.getDueRecurringBills(recurring, txs, '2026-12-15', '2026-12', 1);
  assert.equal(due.count, 5);
  assert.equal(due.dueBills.filter((b) => b.id === 'w1').length, 2);
  assert.equal(due.dueBills.filter((b) => b.id === 'b1').length, 1);
  assert.equal(due.dueBills.filter((b) => b.id === 'y1').length, 1);

  const radar = FinanceAnalysis.computeSubscriptionRadar(recurring);
  assert.equal(radar.activeCount, 2);
  // y1 annual 240k + m1 annual 1.2M = 1.44M/year => 120k/month
  assert.equal(radar.annualTotal, 1440000);
  assert.equal(radar.monthlyTotal, 120000);
});

test('Fitur #6: computeBudgetRollovers meneruskan sisa bulan sebelumnya dan menerapkan batas rolloverCap', () => {
  const budgets = [
    { id: 'b10', kategori: 'Servis Motor', bulan: '2026-10', jumlah: 500000, rolloverEnabled: true },
    { id: 'b11', kategori: 'Servis Motor', bulan: '2026-11', jumlah: 500000, rolloverEnabled: true },
    { id: 'b12', kategori: 'Servis Motor', bulan: '2026-12', jumlah: 500000, rolloverEnabled: true, rolloverCap: 600000 },
    { id: 'f11', kategori: 'Makan', bulan: '2026-11', jumlah: 1000000, rolloverEnabled: false },
    { id: 'f12', kategori: 'Makan', bulan: '2026-12', jumlah: 1000000, rolloverEnabled: false }
  ];
  const txs = [
    { tanggal: '2026-10-12', tipe: 'Pengeluaran', kategori: 'Servis Motor', nominal: 100000 }, // sisa 400k
    { tanggal: '2026-11-18', tipe: 'Pengeluaran', kategori: 'Servis Motor', nominal: 200000 }, // (500k+400k)-200k = 700k -> cap 600k
    { tanggal: '2026-11-05', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 500000 }
  ];

  const out = FinanceAnalysis.computeBudgetRollovers(budgets, txs, '2026-12', 1);
  const servis = out.byCategoryKey.get('servis motor');
  const makan = out.byCategoryKey.get('makan');
  assert.ok(servis);
  assert.equal(servis.basePlan, 500000);
  assert.equal(servis.rolloverAmount, 600000);
  assert.equal(servis.effectivePlan, 1100000);
  assert.equal(makan.rolloverAmount, 0);
  assert.equal(makan.effectivePlan, 1000000);
  assert.equal(out.totalRollover, 600000);
});
