// Gelombang 2 v3.28 item 3 — kurangi JS saat boot: restore backup,
// onboarding, dan zakat tidak lagi dieksekusi sebelum fiturnya
// dibutuhkan. Mengunci: daftar eager/lazy build, API restore tetap
// utuh (Node + sesudah modul lazy tiba di browser), gerbang proxy
// (kartu "Mulai di sini", wizard onboarding, banner haul zakat)
// hanya memuat modul bila fiturnya memang tampil, dan gerbang itu
// paritas dengan fungsi aslinya.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = (p) => fs.readFileSync(p, 'utf8');
const buildMjs = read('build.mjs');
const lazySrc = read('web/lazy-modules.js');

function parseArray(src, name) {
  const m = new RegExp(`(?:const|var) ${name} = \\[([\\s\\S]*?)\\];`).exec(src);
  assert.ok(m, name);
  return [...m[1].replace(/\/\/[^\n]*/g, '').matchAll(/'([^']+\.js)'/g)].map((x) => x[1]);
}

test('v3.28 boot: restore/zakat/onboarding bukan modul eager', () => {
  const eager = ['WEB_MODULES', 'UI_CORE_MODULES', 'UI_FEATURES_MODULES', 'UI_PRO_MODULES', 'SUPABASE_MODULES']
    .flatMap((g) => parseArray(buildMjs, g));
  const lazy = parseArray(buildMjs, 'LAZY_MODULES');
  for (const f of ['finance-analysis-restore.js', 'ui-zakat.js', 'ui-feat-onboarding.js', 'ui-feat-backup.js']) {
    assert.ok(!eager.includes(f), f + ' tidak boleh eager');
    assert.ok(lazy.includes(f), f + ' harus lazy');
  }
  assert.ok(lazy.indexOf('finance-analysis-restore.js') < lazy.indexOf('ui-feat-backup.js'), 'restore dimuat sebelum ui-feat-backup');
  const backupSrc = read('web/finance-analysis-backup.js');
  assert.doesNotMatch(backupSrc, /function prepareBackupRestorePayload/, 'restore tidak lagi di modul eager');
  assert.ok(backupSrc.split('\n').length < 300, 'modul eager backup tinggal proyeksi (<300 baris)');
});

test('v3.28 boot: API restore utuh di Node dan sesudah modul lazy tiba', () => {
  const Backup = require('../web/finance-analysis-backup.js');
  for (const k of ['prepareBackupRestorePayload', 'filterNewBackupTransactions', 'resolveBackupWalletName', 'projectGoalMilestone', 'computeCycleForecast']) {
    assert.ok(Backup[k] !== undefined, 'Node: ' + k);
  }
  assert.equal(Backup.PERSONAL_BACKUP_SCHEMA_VERSION, 2);
  const ctx = {};
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['finance-analysis-core.js', 'finance-analysis-portfolio.js', 'finance-analysis-ai.js', 'finance-analysis-backup.js', 'finance-analysis.js']) {
    vm.runInContext(read('web/' + f), ctx);
  }
  assert.equal(typeof ctx.FinanceAnalysis.computeCycleForecast, 'function', 'proyeksi tetap eager');
  assert.equal(ctx.FinanceAnalysis.prepareBackupRestorePayload, undefined, 'restore belum dimuat saat boot');
  vm.runInContext(read('web/finance-analysis-restore.js'), ctx);
  assert.equal(typeof ctx.FinanceAnalysis.prepareBackupRestorePayload, 'function', 'restore tergabung ke FinanceAnalysis');
  assert.equal(ctx.FinanceAnalysisBackup.PERSONAL_BACKUP_SCHEMA_VERSION, 2, 'konstanta skema tersedia untuk ui-feat-backup');
  const plan = ctx.FinanceAnalysis.prepareBackupRestorePayload({ transactions: [] }, {});
  assert.equal(typeof plan, 'object');
});

test('v3.28 boot: peta lazy — Budgeting memuat zakat, aksi backup memuat restore dulu', () => {
  const sandbox = { console, Promise, document: { createElement: () => ({}), head: { appendChild() {} } } };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(lazySrc, sandbox);
  const L = sandbox.mkLazy;
  assert.deepEqual([...L.viewModules.budgeting], ['ui-zakat.js']);
  assert.deepEqual([...L.modulesForAction('triggerRestoreJson')], ['finance-analysis-restore.js', 'ui-feat-backup.js']);
  assert.deepEqual([...L.modulesForAction('exportBackupJson')], ['finance-analysis-restore.js', 'ui-feat-backup.js']);
  for (const a of ['zakatDraftInput', 'saveZakatSettings', 'recordZakat', 'openZakatPanel', 'retryZakatGoldPrice']) {
    assert.deepEqual([...L.modulesForAction(a)], ['ui-zakat.js'], a);
  }
  assert.deepEqual([...L.modulesForAction('openOnboardingWizard')], ['ui-feat-onboarding.js']);
});

function loadLazy(opts = {}) {
  const storage = new Map(Object.entries(opts.storage || {}));
  const appended = [];
  const els = {};
  const el = (id) => (els[id] = els[id] || { id, textContent: 'x', cls: new Set(), classList: { add(c) { els[id].cls.add(c); }, remove(c) { els[id].cls.delete(c); } } });
  const sandbox = {
    console,
    Promise,
    isDataReady: true,
    DB: opts.DB || {},
    localToday: () => '2026-12-27',
    localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)) },
    document: {
      createElement: () => ({}),
      getElementById: el,
      head: { appendChild: (s) => { appended.push(s.src); if (opts.onScript) opts.onScript(s, sandbox); } }
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  if (opts.financePro) vm.runInContext(read('web/finance-pro.js'), sandbox);
  vm.runInContext(lazySrc, sandbox);
  return { sandbox, appended, els, storage };
}

test('v3.28 proxy onboarding: pengguna lama tidak memuat modul, pengguna baru memuat', async () => {
  const old = loadLazy({ storage: { mk_onboarding_done_v1: '1' }, DB: { transactions: [{ id: 1 }], wallets: [{}, {}] } });
  old.sandbox.maybeRunNewUserOnboarding();
  old.sandbox.renderStartHereCard();
  assert.deepEqual(old.appended, [], 'tidak ada modul onboarding diunduh');
  assert.ok(old.els.startHereCard.cls.has('hide'), 'kartu disembunyikan tanpa modul');

  let realCalls = 0;
  const fresh = loadLazy({
    DB: { transactions: [], wallets: [{}], payrollDay: 28 },
    onScript: (s, sb) => { sb.renderStartHereCard = () => { realCalls += 1; }; sb.maybeRunNewUserOnboarding = () => { realCalls += 1; }; queueMicrotask(() => s.onload()); }
  });
  await fresh.sandbox.renderStartHereCard();
  await fresh.sandbox.maybeRunNewUserOnboarding();
  assert.deepEqual(fresh.appended, ['./app/ui-feat-onboarding.js'], 'modul diunduh sekali');
  assert.equal(realCalls, 2, 'fungsi asli dipanggil sesudah modul tiba');
});

test('v3.28 proxy onboarding: gerbang kartu paritas dengan shouldShowStartCard asli', () => {
  const scenarios = [];
  const DBs = [
    { transactions: [], budgets: [], goals: [], wallets: [{}], payrollDay: 28 },
    { transactions: [{}], budgets: [], goals: [], wallets: [{}], payrollDay: 28 },
    { transactions: [{}], budgets: [], goals: [], wallets: [{}, {}], payrollDay: 28 },
    { transactions: [], budgets: [{}], goals: [], wallets: [{}], payrollDay: 25 },
    { transactions: [], budgets: [], goals: [], wallets: [{}], payrollDay: 1, primaryBankWalletId: 'w1' },
    { transactions: [], budgets: [], goals: [{}], wallets: [] }
  ];
  const states = [null, '{"dismissed":true}', '{"seen":true}', '{"seen":true,"done":{"tx":true}}', '{"done":{"payroll":true,"wallets":true}}', 'rusak{'];
  for (const DB of DBs) for (const st of states) scenarios.push({ DB, st });
  for (const { DB, st } of scenarios) {
    const storage = st === null ? {} : { mk_start_card_v1: st };
    const lz = loadLazy({ storage, DB });
    const gate = lz.sandbox.mkLazy.__gates.startCardMayShow();
    const sb = { console, DB, t: (k) => k, document: { getElementById: () => null }, localStorage: lz.sandbox.localStorage };
    sb.window = sb;
    vm.createContext(sb);
    vm.runInContext(read('web/ui-feat-onboarding.js'), sb);
    assert.equal(gate, sb.shouldShowStartCard(), `paritas DB=${JSON.stringify(DB)} state=${st}`);
  }
});

test('v3.28 proxy zakat: banner haul hanya memuat ui-zakat.js bila opt-in dan haul dekat', () => {
  const off = loadLazy({ financePro: true, DB: { zakatSettings: { haulDate: '2026-12-30', haulReminder: false } } });
  off.sandbox.renderZakatHaulBanner();
  assert.deepEqual(off.appended, [], 'tanpa opt-in: modul zakat tidak diunduh');
  assert.ok(off.els.zakatHaulBanner.cls.has('hide'));
  const far = loadLazy({ financePro: true, DB: { zakatSettings: { haulDate: '2027-06-30', haulReminder: true } } });
  far.sandbox.renderZakatHaulBanner();
  assert.deepEqual(far.appended, [], 'haul masih jauh: tidak diunduh');
  const near = loadLazy({ financePro: true, DB: { zakatSettings: { haulDate: '2026-12-30', haulReminder: true } } });
  near.sandbox.renderZakatHaulBanner();
  assert.deepEqual(near.appended, ['./app/ui-zakat.js'], 'haul dekat + opt-in: modul dimuat untuk menggambar banner');
});

test('v3.28 proxy onboarding: akun berisi data ditandai selesai tanpa mengunduh modul', () => {
  const lz = loadLazy({ DB: { transactions: [{ id: 't' }], wallets: [{}] } });
  lz.sandbox.maybeRunNewUserOnboarding();
  assert.deepEqual(lz.appended, []);
  assert.equal(lz.storage.get('mk_onboarding_done_v1'), '1', 'flag sama dengan perilaku fungsi asli');
  const src = read('web/ui-feat-onboarding.js');
  assert.match(src, /if \(!isFresh\) \{\s*try \{ localStorage\.setItem\(ONBOARDING_DONE_KEY, '1'\); \}/, 'fungsi asli: akun tidak baru = selesai');
});
