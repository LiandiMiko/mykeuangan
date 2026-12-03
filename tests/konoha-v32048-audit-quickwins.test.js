const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const widgetJs = fs.readFileSync('web/widget-snapshot.js', 'utf8');
const accountJs = fs.readFileSync('web/ui-feat-account.js', 'utf8');
const hooksJs = fs.readFileSync('web/ui-feat-hooks.js', 'utf8');
const botWalletsTs = fs.readFileSync('supabase/functions/telegram-bot/wallets.ts', 'utf8');
const botPlanningTs = fs.readFileSync('supabase/functions/telegram-bot/planning.ts', 'utf8');
const budgetJs = fs.readFileSync('web/ui-budget.js', 'utf8');
const planningJs = fs.readFileSync('web/supabase-planning.js', 'utf8');
const recurringJs = fs.readFileSync('web/ui-feat-recurring.js', 'utf8');
const updatesJs = fs.readFileSync('web/ui-feat-updates.js', 'utf8');
const reportsJs = fs.readFileSync('web/ui-reports.js', 'utf8');
const assetsJs = fs.readFileSync('web/ui-assets.js', 'utf8');
const backupJs = fs.readFileSync('web/ui-feat-backup.js', 'utf8');
const walletsJs = fs.readFileSync('web/ui-wallets.js', 'utf8');
const modalsJs = fs.readFileSync('web/ui-feat-modals.js', 'utf8');
const quickJs = fs.readFileSync('web/ui-pro-quick.js', 'utf8');
const formHtml = fs.readFileSync('src/form.html', 'utf8');
const dashHtml = fs.readFileSync('src/dashboard.html', 'utf8');

function createStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

test('Wave 3.20.48 #1: consumeWidgetLaunchAction tidak mengonsumsi aksi native sebelum isDataReady atau saat PIN terkunci', async () => {
  let getLaunchCalls = 0;
  const openedForms = [];
  const storage = createStorage({ mk_app_pin_hash: '600k:salt:hash' });
  const sess = createStorage({});
  const timers = [];

  const sandbox = {
    console,
    localStorage: storage,
    sessionStorage: sess,
    isDataReady: false,
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout: () => {},
    openForm: (t) => openedForms.push(t),
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        WidgetSnapshot: {
          getLaunchAction: async () => {
            getLaunchCalls += 1;
            return { action: 'pengeluaran' };
          }
        }
      }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(widgetJs, sandbox);

  // 1) isDataReady === false -> getLaunchAction TIDAK boleh terpanggil
  assert.equal(await sandbox.__mkWidgetSnapshot.consumeWidgetLaunchAction(), false);
  assert.equal(getLaunchCalls, 0);

  // 2) isDataReady === true tapi PIN terkunci -> getLaunchAction TIDAK boleh terpanggil
  sandbox.isDataReady = true;
  assert.equal(await sandbox.__mkWidgetSnapshot.consumeWidgetLaunchAction(), false);
  assert.equal(getLaunchCalls, 0);

  // 3) Setelah PIN unlocked + data ready -> baru dikonsumsi & dispatch jalan
  sess.setItem('mk_pin_unlocked', '1');
  assert.equal(await sandbox.__mkWidgetSnapshot.consumeWidgetLaunchAction(), true);
  assert.equal(getLaunchCalls, 1);
  timers.forEach((fn) => fn());
  assert.deepEqual(openedForms, ['Pengeluaran']);

  assert.match(accountJs, /function isPinLockedForShortcut\(\)/);
  assert.match(accountJs, /if \(root\._pwaShortcutHandled \|\| !root\.isDataReady \|\| isPinLockedForShortcut\(\)\) return;/);
  assert.match(hooksJs, /consumeWidgetLaunchAction/);
});

test('Wave 3.20.48 #2 & #3: validasi nominal bot, primaryBankWalletId, budget > 0, dan threshold > 100%', () => {
  assert.match(botWalletsTs, /export async function handleTarik[\s\S]*validateNominal\(parsedAmt\)[\s\S]*validateNominal\(fee\)[\s\S]*primaryBankWalletId/);
  assert.match(botPlanningTs, /if \(\['set', 'tambah', 'add'\]\.includes\(action\)\)[\s\S]*validateNominal\(jumlah\)/);
  assert.match(botPlanningTs, /const isOver = pct > 100;/);
  assert.doesNotMatch(botPlanningTs, /pct >= 100 \? '🚨'/);
  assert.match(budgetJs, /if \(isNaN\(parsed\) \|\| parsed <= 0\)/);
  assert.match(planningJs, /amount <= 0/);
});

test('Wave 3.20.48 #4: recurring memakai primaryBankWalletId dan postRecurringBillsBatch refresh sekali di akhir loop', async () => {
  const calls = [];
  const refreshes = [];
  const banner = { classList: { add: () => {}, remove: () => {} }, textContent: '' };
  const sandbox = {
    console,
    localStorage: createStorage({ mk_auto_post_recurring: '1' }),
    navigator: { onLine: true },
    isDataReady: true,
    DB: {
      currentPeriod: '2026-12',
      payrollDay: 1,
      primaryBankWalletId: 'w-bank-2',
      wallets: [
        { id: 'w-bank-1', name: 'Bank 1', kind: 'bank' },
        { id: 'w-bank-2', name: 'Bank Utama', kind: 'bank' }
      ],
      recurring: [
        { id: 'r1', tipe: 'Pengeluaran', kategori: 'Internet', nominal: 300000, day_of_month: 1, active: true },
        { id: 'r2', tipe: 'Pengeluaran', kategori: 'Listrik', nominal: 500000, day_of_month: 2, active: true }
      ],
      transactions: []
    },
    FinanceAnalysis: {
      getDueRecurringBills: () => ({
        count: 2,
        totalDueAmount: 800000,
        dueBills: [
          { id: 'r1', dueDate: '2026-12-01', tipe: 'Pengeluaran', kategori: 'Internet', nominal: 300000 },
          { id: 'r2', dueDate: '2026-12-02', tipe: 'Pengeluaran', kategori: 'Listrik', nominal: 500000 }
        ]
      })
    },
    localToday: () => '2026-12-03',
    escapeHtmlJS: (s) => String(s),
    formatRupiah: (n) => 'Rp ' + n,
    callServer: async (op, ...args) => {
      calls.push({ op, args });
      return { ok: args[0] };
    },
    refreshFromServer: async (res) => { refreshes.push(res); },
    renderHtml: () => {},
    document: { getElementById: (id) => (id === 'recurringDueBanner' ? banner : null) },
    t: (k) => k
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(recurringJs, sandbox);

  sandbox.checkAndRenderDueRecurringBanner();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, 2);
  assert.equal(calls[0].args[3], 'w-bank-2', 'harus memilih primaryBankWalletId');
  assert.equal(calls[1].args[3], 'w-bank-2');
  assert.equal(refreshes.length, 1, 'refreshFromServer hanya dipanggil sekali setelah seluruh batch selesai');

  assert.match(updatesJs, /primaryBankWalletId/);
});

test('Wave 3.20.48 #5, #6 & #7: CSV user activation, aset truncate, dan SpreadsheetML XML export', () => {
  // #5: input.click() di click listener tanpa didahului await
  assert.match(reportsJs, /importButton\.addEventListener\('click',\s*\(\)\s*=>\s*\{[\s\S]*input\.click\(\);\s*\}\);/);
  // #6: aset row overflow guard
  assert.match(assetsJs, /class="font-bold text-slate-800 dark:text-white text-sm truncate" title="\$\{safeName\}"/);
  // #7: ekspor SpreadsheetML .xml aman dari formula injection
  let exported = null;
  const sandbox = {
    console,
    sessionUser: 'Budi',
    document: {
      createElement: () => ({ href: '', download: '', click: () => {} })
    },
    Blob: function (parts, opts) { return { parts, opts }; },
    URL: {
      createObjectURL: (blob) => { exported = blob; return 'blob:1'; },
      revokeObjectURL: () => {}
    },
    getFilteredReportTransactions: () => ({
      period: '2026-12',
      txs: [{ tanggal: '2026-12-03', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 25000, keterangan: '=cmd|calc', walletId: 'w1' }]
    }),
    walletName: () => 'BCA',
    escapeHtmlJS: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
    t: (k) => k
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(backupJs, sandbox);
  sandbox.exportExcel();
  assert.ok(exported, 'Blob XML harus dibuat');
  assert.equal(exported.opts.type, 'application/xml;charset=utf-8');
  const content = exported.parts.join('');
  assert.match(content, /\<\?mso-application progid="Excel\.Sheet"\?\>/);
  assert.match(content, /<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"/);
  assert.match(content, /<Data ss:Type="String">'=cmd\|calc<\/Data>/);
  assert.match(backupJs, /\.xml`/);
});

test('Wave 3.20.48 Quick Win #2: reconcileWalletBalance mencatat transaksi selisih tanpa mengubah openingBalance', async () => {
  const apiCalls = [];
  let swalArgs = null;
  const sandbox = {
    console,
    localStorage: createStorage({}),
    navigator: { onLine: true },
    document: {
      getElementById: (id) => (id === 'rw-actual' ? { id: 'rw-actual', value: '150.000', dataset: {} } : null)
    },
    DB: {
      wallets: [{ id: 'w1', name: 'BCA', kind: 'bank', openingBalance: 100000 }],
      transactions: [],
      transfers: [],
      primaryBankWalletId: 'w1'
    },
    Swal: {
      fire: async (opts) => {
        if (!swalArgs) swalArgs = opts;
        return opts.preConfirm ? { isConfirmed: true, value: opts.preConfirm() } : { isConfirmed: false };
      },
      showValidationMessage: () => {}
    },
    bindNominalInputs: () => {},
    formatNominalInputValue: (n) => String(n),
    parseFormattedNominal: (s) => Number(String(s).replace(/\./g, '')),
    formatRupiah: (n) => 'Rp ' + Number(n).toLocaleString('id-ID'),
    escapeHtmlJS: (s) => String(s),
    escapeAttrJS: (s) => String(s),
    renderHtml: () => {},
    mkActionAttrs: () => '',
    getSwalClass: () => '',
    showActionError: (e) => { throw e; },
    localToday: () => '2026-12-03',
    cycleOfDate: () => '2026-12',
    callServer: async (op, payload) => { apiCalls.push({ op, payload }); return { transactions: [] }; },
    refreshFromServer: async () => {},
    t: (k) => k
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(walletsJs, sandbox);

  await sandbox.reconcileWalletBalance('w1');
  assert.equal(apiCalls.length, 1);
  assert.equal(apiCalls[0].op, 'api_addTransaction');
  assert.equal(apiCalls[0].payload.tipe, 'Pemasukan');
  assert.equal(apiCalls[0].payload.kategori, 'Penyesuaian Saldo');
  assert.equal(apiCalls[0].payload.nominal, 50000);
  assert.equal(apiCalls[0].payload.walletId, 'w1');
  assert.equal(sandbox.DB.wallets[0].openingBalance, 100000, 'openingBalance tidak boleh berubah');

  assert.match(modalsJs, /reconcileWalletBalance/);
});

test('Wave 3.20.48 Quick Win #3: startVoiceQuickAdd mengisi Quick-Add dan Form Transaksi serta menghormati offline/unsupported', async () => {
  assert.match(dashHtml, /id="btnVoiceQuickAdd"[^>]*data-action="startVoiceQuickAdd"/);
  assert.match(formHtml, /id="btnVoiceForm"[^>]*data-action="startVoiceQuickAdd"/);

  const elements = {
    quickAddInput: { id: 'quickAddInput', value: '', focus: () => {} },
    quickAddPreview: { classList: { add: () => {}, remove: () => {} }, textContent: '' },
    tr_nominal: { value: '' },
    tr_kategori: { value: '', options: [{ value: 'Makan & Minum' }] },
    tr_wallet: { value: '' },
    tr_keterangan: { value: '' }
  };
  const haptics = [];
  const formTypes = [];
  let createdLang = '';

  function FakeSpeechRecognition() {
    this.start = () => {
      createdLang = this.lang;
      if (this.onresult) {
        this.onresult({ results: [[{ transcript: 'kopi 25rb bca' }]] });
      }
    };
    this.abort = () => {};
  }

  const sandbox = {
    console,
    localStorage: createStorage({ lang: 'id' }),
    navigator: { onLine: true },
    SpeechRecognition: FakeSpeechRecognition,
    document: { getElementById: (id) => elements[id] || null },
    DB: {
      categories: { pemasukan: ['Gaji'], pengeluaran: ['Makan & Minum'] },
      wallets: [{ id: 'w-bca', name: 'BCA', kind: 'bank' }]
    },
    FinancePro: {
      parseQuickTxInput: () => ({
        valid: true,
        tipe: 'Pengeluaran',
        nominal: 25000,
        kategori: 'Makan & Minum',
        walletId: 'w-bca',
        walletName: 'BCA',
        keterangan: 'Kopi',
        tags: []
      })
    },
    setFormType: (t) => formTypes.push(t),
    triggerHaptic: (h) => haptics.push(h),
    formatNominalInputValue: (n) => String(n),
    formatRupiah: (n) => 'Rp ' + n,
    escapeHtmlJS: (s) => String(s),
    renderHtml: () => {},
    localToday: () => '2026-12-03',
    Swal: { fire: async () => ({}) },
    t: (k) => k
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(quickJs, sandbox);

  const resQuick = await sandbox.startVoiceQuickAdd('quickAddInput');
  assert.equal(resQuick, 'kopi 25rb bca');
  assert.equal(createdLang, 'id-ID');
  assert.equal(elements.quickAddInput.value, 'kopi 25rb bca');

  sandbox.localStorage.setItem('lang', 'en');
  const resForm = await sandbox.startVoiceQuickAdd('form');
  assert.equal(resForm, 'kopi 25rb bca');
  assert.equal(createdLang, 'en-US');
  assert.deepEqual(formTypes, ['Pengeluaran']);
  assert.equal(elements.tr_nominal.value, '25000');
  assert.equal(elements.tr_kategori.value, 'Makan & Minum');
  assert.equal(elements.tr_wallet.value, 'w-bca');
  assert.equal(elements.tr_keterangan.value, 'Kopi');
  assert.ok(haptics.includes('light') && haptics.includes('success'));
});
