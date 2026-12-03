const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FinanceAnalysis = require('../web/finance-analysis.js');

const ROOT = path.resolve(__dirname, '..');
const migrationSql = fs.readFileSync(
  path.join(ROOT, 'supabase/migrations/20261203120000_sprint3_credit_wallets_and_workspaces.sql'),
  'utf8'
);

test('Sprint 3 SQL Migration: constraint wallets_kind_check mencakup credit_card/paylater dan 4 tabel workspace RLS terproteksi', () => {
  assert.match(migrationSql, /CHECK \(kind IN \('bank', 'cash', 'ewallet', 'credit_card', 'paylater'\)\)/);
  assert.match(migrationSql, /credit_limit numeric\(20,2\)/);
  assert.match(migrationSql, /billing_day smallint/);
  assert.match(migrationSql, /due_day smallint/);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.workspaces/);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.workspace_members/);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.workspace_invites/);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.workspace_transactions/);
  assert.match(migrationSql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION public\.is_workspace_member/);
  assert.match(migrationSql, /SET search_path = public, pg_temp/);
  assert.match(migrationSql, /public\.is_active_user\(\)/);
  assert.doesNotMatch(migrationSql, /handle_new_user/);
});

test('Fitur #7: computeCreditWalletSummary menghitung tagihan berjalan, sisa limit, utilisasi, dan tanggal jatuh tempo berikutnya', () => {
  const ccWallet = {
    id: 'w-cc',
    name: 'Kartu Kredit BCA',
    kind: 'credit_card',
    creditLimit: 10000000,
    billingDay: 20,
    dueDay: 5
  };

  // Balance -8.500.000 => 85% utilized (warning), today 2026-12-03 => next due 2026-12-05 (2 days)
  const nearLimit = FinanceAnalysis.computeCreditWalletSummary(ccWallet, -8500000, '2026-12-03');
  assert.equal(nearLimit.isCredit, true);
  assert.equal(nearLimit.usedAmount, 8500000);
  assert.equal(nearLimit.availableLimit, 1500000);
  assert.equal(nearLimit.utilizationPct, 85);
  assert.equal(nearLimit.status, 'warning');
  assert.equal(nearLimit.nextDueDate, '2026-12-05');
  assert.equal(nearLimit.daysUntilDue, 2);

  // Over limit scenario & due date rollover into next year (Dec 10 > Dec 5 -> Jan 5)
  const overLimit = FinanceAnalysis.computeCreditWalletSummary(ccWallet, -10500000, '2026-12-10');
  assert.equal(overLimit.usedAmount, 10500000);
  assert.equal(overLimit.availableLimit, 0);
  assert.equal(overLimit.status, 'over');
  assert.equal(overLimit.nextDueDate, '2027-01-05');

  // Standard bank wallet
  const std = FinanceAnalysis.computeCreditWalletSummary({ id: 'b1', kind: 'bank' }, 2500000, '2026-12-03');
  assert.equal(std.isCredit, false);
  assert.equal(std.status, 'standard');
  assert.equal(std.availableLimit, 2500000);
});

test('Fitur #7 UI & API: jenis credit_card/paylater, field kredit, dan tombol Bayar Tagihan terpasang tanpa ph-credit-card', () => {
  const walletsJs = fs.readFileSync(path.join(ROOT, 'web/ui-wallets.js'), 'utf8');
  const modalsJs = fs.readFileSync(path.join(ROOT, 'web/ui-feat-modals.js'), 'utf8');
  const portJs = fs.readFileSync(path.join(ROOT, 'web/supabase-portfolio.js'), 'utf8');
  const coreJs = fs.readFileSync(path.join(ROOT, 'web/supabase-core.js'), 'utf8');

  assert.doesNotMatch(walletsJs, /ph-credit-card/);
  assert.doesNotMatch(modalsJs, /ph-credit-card/);
  assert.match(walletsJs, /value="credit_card"/);
  assert.match(walletsJs, /value="paylater"/);
  assert.match(walletsJs, /kind === 'pay_credit'/);
  assert.match(modalsJs, /computeCreditWalletSummary/);
  assert.match(modalsJs, /Bayar Tagihan Sekarang/);
  assert.match(portJs, /'credit_card', 'paylater'/);
  assert.match(coreJs, /walletFromRow/);
});

test('Fitur #8: Shared Workspaces RLS APIs & UI modal terpasang di Settings', () => {
  const settingsHtml = fs.readFileSync(path.join(ROOT, 'src/settings.html'), 'utf8');
  const settingsJs = fs.readFileSync(path.join(ROOT, 'web/ui-feat-settings.js'), 'utf8');
  const planningJs = fs.readFileSync(path.join(ROOT, 'web/supabase-planning.js'), 'utf8');

  assert.match(settingsHtml, /data-action="openSharedWorkspacesModal"/);
  assert.match(settingsHtml, /ph ph-users/);
  assert.match(settingsJs, /openSharedWorkspacesModal/);
  assert.match(settingsJs, /openWorkspaceLedgerModal/);
  assert.match(settingsJs, /t\('btn\.simpan'\)/);
  assert.match(settingsJs, /t\('btn\.tutup'\)/);
  assert.match(planningJs, /api_getWorkspaces\(/);
  assert.match(planningJs, /api_createWorkspace\(/);
  assert.match(planningJs, /api_createWorkspaceInvite\(/);
  assert.match(planningJs, /api_joinWorkspaceByCode\(/);
  assert.match(planningJs, /api_getWorkspaceLedger\(/);
  assert.match(planningJs, /api_addWorkspaceTransaction\(/);
});
