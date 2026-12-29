// Langkah 3 gelombang "Catat Cepat + Dipercaya" (10 Des 2026):
// aturan auto-kategori transparan buatan pengguna (F5).
// Mengunci: matching mengandung case-insensitive, prioritas urutan,
// nonaktif tidak diterapkan, validasi ketat, demo state sesi,
// isolasi settings per pengguna (tanpa migrasi), penanda impor /
// OCR / Catat Kilat, backup/restore, usulan dari kebiasaan,
// bot Telegram membaca settings yang sama, i18n ID+EN.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const FinancePro = require('../web/finance-pro.js');
const FinanceAnalysis = require('../web/finance-analysis.js');
const TransactionImport = require('../web/transaction-import.js');
const i18nHtml = fs.readFileSync('src/i18n.html', 'utf8');

const CATS = { pemasukan: ['Gaji', 'Lainnya'], pengeluaran: ['Makanan', 'Transport', 'Tagihan', 'Lainnya'] };
const ruleSpbu = { id: 'r-spbu', keyword: 'SPBU', kategori: 'Transport', tipe: 'Pengeluaran', walletId: 'w-cash', active: true };

test('matching: mengandung, case-insensitive, alternatif |, pembatas jenis', () => {
  const hit = FinancePro.matchCategoryRule('bayar spbu pertamina 50rb', 'Pengeluaran', [ruleSpbu], CATS);
  assert.equal(hit.kategori, 'Transport');
  assert.equal(hit.matchedKeyword, 'SPBU');
  assert.equal(hit.walletId, 'w-cash');
  assert.equal(FinancePro.matchCategoryRule('bayar SPBU', 'Pemasukan', [ruleSpbu], CATS), null,
    'pembatas jenis: aturan Pengeluaran tidak kena Pemasukan');
  const alt = FinancePro.matchCategoryRule('isi bensin di Shell', 'Pengeluaran',
    [{ keyword: 'spbu|shell', kategori: 'Transport' }], CATS);
  assert.equal(alt.matchedKeyword, 'shell');
  assert.equal(FinancePro.matchCategoryRule('makan siang', 'Pengeluaran', [ruleSpbu], CATS), null);
});

test('prioritas: aturan lebih atas menang; nonaktif tidak pernah diterapkan', () => {
  const rules = [
    { id: 'a', keyword: 'kopi', kategori: 'Tagihan', active: true },
    { id: 'b', keyword: 'kopi kenangan', kategori: 'Makanan', active: true }
  ];
  const hit = FinancePro.matchCategoryRule('kopi kenangan', 'Pengeluaran', rules, CATS);
  assert.equal(hit.ruleId, 'a', 'urutan daftar = prioritas');
  assert.equal(hit.priority, 1);
  const off = FinancePro.explainAutoCategory('kopi kenangan', 'Pengeluaran',
    [{ id: 'a', keyword: 'kopi', kategori: 'Tagihan', active: false }], CATS);
  assert.notEqual(off.kategori, 'Tagihan', 'aturan nonaktif dilewati');
  assert.equal(off.source, 'builtin', 'jatuh ke aturan bawaan berpenanda');
});

test('validasi ketat: entri rusak ditolak beralasan, maks 50, format lama diterima', () => {
  const bad = FinancePro.normalizeCategoryRules([
    { keyword: 'x', kategori: 'Makanan' },
    { keyword: 'kopi', kategori: '' },
    { keyword: 'kopi', kategori: 'Makanan', tipe: 'Transfer' },
    'bukan objek'
  ], { strict: true });
  assert.equal(bad.rules.length, 0);
  assert.equal(bad.errors.length, 4);
  assert.match(bad.errors[0], /kata kuncinya belum valid/);
  const many = FinancePro.normalizeCategoryRules(
    Array.from({ length: 51 }, (_, i) => ({ keyword: 'kw' + i, kategori: 'Makanan' })), { strict: true });
  assert.match(many.errors[0], /Maksimal 50 aturan/);
  const legacy = FinancePro.normalizeCategoryRules(
    [{ keyword: 'boba|kopi', category: 'Makanan', tipe: 'Pengeluaran' }]).rules;
  assert.equal(legacy[0].kategori, 'Makanan', 'format localStorage lama dimigrasi');
  assert.equal(legacy[0].active, true);
});

test('Catat Kilat: penanda aturan + dompet aturan; dompet eksplisit menang', () => {
  const wallets = [{ id: 'w-cash', name: 'Tunai' }, { id: 'w-bca', name: 'BCA' }];
  const parsed = FinancePro.parseQuickTxInput('spbu 50rb', CATS, wallets, [ruleSpbu], '2026-12-10');
  assert.equal(parsed.kategori, 'Transport');
  assert.equal(parsed.walletId, 'w-cash', 'dompet dari aturan');
  assert.equal(parsed.ruleInfo.source, 'rule');
  assert.equal(parsed.ruleInfo.walletFromRule, true);
  const explicit = FinancePro.parseQuickTxInput('spbu 50rb bca', CATS, wallets, [ruleSpbu], '2026-12-10');
  assert.equal(explicit.walletId, 'w-bca', 'dompet disebut pengguna menang atas aturan');
  assert.equal(explicit.ruleInfo.walletFromRule, false);
});

test('impor: baris kena aturan berpenanda + dompet aturan; kolom eksplisit menang', () => {
  const wallets = [{ id: 'w-bca', name: 'BCA', kind: 'bank' }, { id: 'w-cash', name: 'Tunai', kind: 'cash' }];
  const csv = 'Tanggal,Uraian,Debit,Kredit\n2026-12-01,BAYAR SPBU PERTAMINA,50000,\n2026-12-02,KOPI KENANGAN,25000,';
  const r = TransactionImport.parseTransactionCsv(csv, [], wallets, {
    autoCategoryRules: [ruleSpbu], categories: CATS, targetWalletId: 'w-bca'
  });
  assert.equal(r.rows[0].transaction.kategori, 'Transport');
  assert.equal(r.rows[0].transaction.walletId, 'w-cash', 'dompet aturan menang atas dompet tujuan umum');
  assert.equal(r.rows[0].ruleInfo.source, 'rule');
  assert.equal(r.rows[0].ruleInfo.matchedKeyword, 'SPBU');
  assert.equal(r.rows[0].ruleInfo.walletFromRule, true);
  assert.equal(r.rows[1].ruleInfo.source, 'builtin', 'baris bawaan juga berpenanda jujur');
  // Kategori eksplisit di file tidak ditimpa aturan.
  const csv2 = 'tanggal,tipe,kategori,nominal,keterangan,dompet\n2026-12-01,Pengeluaran,Makanan,50000,SPBU,BCA';
  const r2 = TransactionImport.parseTransactionCsv(csv2, [], wallets, {
    autoCategoryRules: [ruleSpbu], categories: CATS
  });
  assert.equal(r2.rows[0].transaction.kategori, 'Makanan');
  assert.equal(r2.rows[0].ruleInfo, null);
  // Pratinjau UI: select kategori per baris + penanda.
  const reports = fs.readFileSync('web/ui-reports.js', 'utf8');
  assert.match(reports, /data-import-cat=/);
  assert.match(reports, /ruleMarkerText\(item\.ruleInfo\)/);
  assert.match(reports, /preConfirm: \(\) => validRows\.map/);
});

test('OCR struk: aturan pengguna menang atas tebakan OCR + penanda form', () => {
  const aiJs = fs.readFileSync('web/ui-feat-ai.js', 'utf8');
  const els = {};
  const fakeEl = () => ({
    value: '', innerText: '', className: '', options: [], dataset: {},
    classList: { add() {}, remove() {} }, style: {}
  });
  const sandbox = {
    console,
    DB: { categories: CATS, wallets: [{ id: 'w-cash', name: 'Tunai' }] },
    FinancePro,
    FinanceAnalysis: {},
    Swal: { fire: async () => ({}) },
    getSwalClass: () => '',
    formatNominalInputValue: (n) => String(n),
    syncFormCategorySelect: () => {
      const sel = els.tr_kategori || (els.tr_kategori = fakeEl());
      sel.options = CATS.pengeluaran.map((c) => ({ value: c }));
    },
    localToday: () => '2026-12-10',
    currentLang: 'id',
    t: (k) => k,
    toUserErrorMessage: (e) => String(e),
    setTwoToneHeading: () => {},
    getAutoCategoryRules: () => [ruleSpbu],
    document: { getElementById: (id) => els[id] || (els[id] = fakeEl()) }
  };
  sandbox.window = sandbox;
  let marker = '';
  sandbox.showCategoryRuleMarker = (txt) => { marker = txt; };
  sandbox.ruleMarkerText = (info) => 'aturan:' + info.matchedKeyword;
  vm.createContext(sandbox);
  vm.runInContext(aiJs, sandbox);
  const parsed = {
    tipe: 'Pengeluaran', kategori: 'Makanan', tanggal: '2026-12-10',
    nominal: 50000, keterangan: 'SPBU Pertamina', items: []
  };
  const info = sandbox.applyParsedReceiptToForm(parsed);
  assert.equal(parsed.kategori, 'Transport', 'aturan menang atas kategori OCR');
  assert.equal(info.source, 'rule');
  assert.equal(els.tr_wallet.value, 'w-cash', 'dompet aturan terisi');
  assert.equal(marker, 'aturan:SPBU', 'penanda tampil di form');
});

test('usulan dari kebiasaan: >=2x konsisten, belum tertutup aturan, hanya usulan', () => {
  const txs = [
    { tipe: 'Pengeluaran', kategori: 'Makanan', keterangan: 'Kopi Kenangan', walletId: 'w1', nominal: 25000 },
    { tipe: 'Pengeluaran', kategori: 'Makanan', keterangan: 'kopi kenangan', walletId: 'w1', nominal: 27000 },
    { tipe: 'Pengeluaran', kategori: 'Transport', keterangan: 'Parkir', walletId: 'w1', nominal: 5000 }
  ];
  const sug = FinancePro.suggestCategoryRules(txs, []);
  assert.equal(sug.length, 1);
  assert.equal(sug[0].kategori, 'Makanan');
  assert.equal(sug[0].count, 2);
  assert.equal(FinancePro.suggestCategoryRules(txs,
    [{ keyword: 'kopi', kategori: 'Makanan', active: true }]).length, 0,
    'sudah tertutup aturan aktif = tidak diusulkan lagi');
});

test('demo: aturan state sesi (seed aktif+nonaktif, simpan, reset), validasi ketat', async () => {
  const apiJs = fs.readFileSync('web/supabase-api.js', 'utf8');
  const sandbox = { console, localStorage: { getItem: () => null }, FinancePro, __mkSb: {} };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(apiJs, sandbox);
  const demo = sandbox.__mkDemo;
  const initial = await demo.handleCall('getInitialData', []);
  assert.equal(initial.categoryRules.length, 2, 'seed demo: satu aktif satu nonaktif');
  assert.equal(initial.categoryRules[1].active, false);
  const saved = await demo.handleCall('api_saveCategoryRules', [[ruleSpbu]]);
  assert.equal(saved.categoryRules[0].id, 'r-spbu');
  await assert.rejects(
    demo.handleCall('api_saveCategoryRules', [[{ keyword: '', kategori: 'Makanan' }]]),
    /kata kuncinya belum valid/);
  demo.resetState();
  const fresh = await demo.handleCall('getInitialData', []);
  assert.equal(fresh.categoryRules.length, 2, 'reset demo kembali ke seed');
});

test('isolasi server: settings RLS own-rows, tanpa migrasi, migrasi legacy tidak bocor', () => {
  const admin = fs.readFileSync('web/supabase-admin.js', 'utf8');
  assert.match(admin, /api_saveCategoryRules[\s\S]{0,600}setSetting\('categoryRules'/);
  const core = fs.readFileSync('web/supabase-core.js', 'utf8');
  assert.match(core, /categoryRules: parseCategoryRulesSetting\(settings\.categoryRules\)/);
  for (const f of fs.readdirSync('supabase/migrations')) {
    assert.ok(!fs.readFileSync('supabase/migrations/' + f, 'utf8').includes('categoryRules'),
      f + ' tidak menyentuh aturan (tanpa migrasi)');
  }
  const quick = fs.readFileSync('web/ui-pro-quick.js', 'utf8');
  // K-1 tambalan penantang: penjaga migrasi ketat (pemilik harus
  // sama persis) DAN keputusan utama di switchQueueIdentity
  // sebelum mk_last_user_id ditimpa — urutan login asli diuji di
  // tests/tambalan-penantang-pr83.test.js.
  assert.match(quick, /if \(lastUid !== uid\) \{ clearLegacy\(\); return; \}/,
    'legacy beda/tidak diketahui pemiliknya tidak dimigrasi');
  const auth = fs.readFileSync('web/supabase-auth.js', 'utf8');
  assert.ok(auth.indexOf('dropForeignLegacyKeys(prev, uid)')
    < auth.indexOf("localStorage.setItem('mk_last_user_id',uid)"),
    'nasib legacy diputuskan sebelum identitas ditimpa');
  assert.ok(!/getAutoCategoryRules\(\) \{[^}]*localStorage/.test(quick),
    'aturan tidak lagi dibaca dari localStorage global');
});

test('backup/restore: aturan ikut, dedup per isi, dompet by name', () => {
  const backup = {
    schemaVersion: 2, transactions: [], wallets: [{ id: 'old-w', name: 'Tunai' }],
    categoryRules: [
      { id: 'a', keyword: 'SPBU', kategori: 'Transport', tipe: 'Pengeluaran', walletName: 'Tunai', active: true },
      { id: 'b', keyword: 'spbu', kategori: 'Transport', tipe: 'Pengeluaran', walletName: 'Tunai' },
      { id: 'c', keyword: 'x', kategori: 'Makanan' }
    ]
  };
  const plan = FinanceAnalysis.prepareBackupRestorePayload(backup, {
    transactions: [], wallets: [{ id: 'w-cash', name: 'Tunai' }], categoryRules: []
  });
  assert.equal(plan.valid, true);
  assert.equal(plan.newCategoryRules.length, 1, 'duplikat + rusak dilewati');
  assert.equal(plan.skippedCategoryRules, 2);
  assert.equal(plan.newCategoryRules[0].walletName, 'Tunai');
  const backupUi = fs.readFileSync('web/ui-feat-backup.js', 'utf8');
  assert.match(backupUi, /categoryRules: \(DB\.categoryRules \|\| \[\]\)\.map/);
  assert.match(backupUi, /api_saveCategoryRules', merged\)/);
  assert.match(backupUi, /aturan kategori gagal disimpan/, 'gagal restore aturan dilaporkan jujur');
});

test('bot Telegram: aturan settings yang sama, nonaktif dilewati, penanda pratinjau', () => {
  const aiSrc = fs.readFileSync('supabase/functions/telegram-bot/ai.ts', 'utf8');
  const start = aiSrc.indexOf('function parseCategoryRulesSetting');
  const end = aiSrc.indexOf('// --- Pembatas panggilan Gemini');
  assert.ok(start > 0 && end > start, 'fungsi aturan bot ada di ai.ts');
  // Jalankan fungsi murni TS-nya apa adanya (strip anotasi tipe).
  const js = aiSrc.slice(start, end)
    .replace(/\(raw: unknown\): Any\[\]/, '(raw)')
    .replace(/description: string,\s*tipe: string,\s*rules: Any\[\],\s*categories: string\[\],\s*\): \{[^}]*\} \| null/,
      'description, tipe, rules, categories)')
    .replace(/\(x: string\)/g, '(x)')
    .replace(/\(kw: string\)/g, '(kw)');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(js + '\nthis.__m = { parseCategoryRulesSetting, matchCategoryRule };', sandbox);
  const { parseCategoryRulesSetting, matchCategoryRule } = sandbox.__m;
  const rules = parseCategoryRulesSetting(JSON.stringify([
    { keyword: 'SPBU', kategori: 'Transport', tipe: 'Pengeluaran', walletId: 'w-cash', active: true },
    { keyword: 'kopi', kategori: 'Makanan', active: false }
  ]));
  const hit = matchCategoryRule('bayar spbu 50rb', 'Pengeluaran', rules, ['Transport', 'Makanan']);
  assert.equal(hit.kategori, 'Transport');
  assert.equal(hit.walletId, 'w-cash');
  assert.equal(matchCategoryRule('kopi kenangan', 'Pengeluaran', rules, ['Makanan']), null,
    'aturan nonaktif tidak diterapkan di bot');
  assert.equal(matchCategoryRule('bayar spbu', 'Pengeluaran', rules, ['Makanan']), null,
    'kategori tujuan sudah dihapus = aturan dilewati, bukan mengarang');
  const aiTs = fs.readFileSync('supabase/functions/telegram-bot/ai.ts', 'utf8');
  assert.match(aiTs, /applyUserCategoryRule/);
  // Audit 091 (T1): pratinjau konfirmasi pindah ke confirm.ts.
  const confirmTs = fs.readFileSync('supabase/functions/telegram-bot/confirm.ts', 'utf8');
  assert.match(confirmTs, /p\.ruleNote/, 'penanda tampil di pratinjau konfirmasi bot');
  const commandsTs = fs.readFileSync('supabase/functions/telegram-bot/commands.ts', 'utf8');
  assert.match(commandsTs, /applyUserCategoryRule\(c,/);
});

test('UI kelola: kalimat terbaca, prioritas, pratinjau uji, target 44px', () => {
  const quick = fs.readFileSync('web/ui-pro-quick.js', 'utf8');
  assert.match(quick, /function ruleSentence/);
  assert.match(quick, /id="rule-test"/, 'pratinjau uji kata');
  assert.match(quick, /renderRuleTestPreview/);
  assert.match(quick, /ruleAcceptSuggestion/, 'tombol Jadikan aturan atas klik pengguna');
  assert.match(quick, /min-w-11 min-h-11/, 'target sentuh 44px');
  const form = fs.readFileSync('src/form.html', 'utf8');
  assert.match(form, /id="trRuleMarker"/, 'penanda aturan di form catat');
});

test('i18n ID + EN untuk semua label aturan', () => {
  for (const key of ['rule.title', 'rule.hint', 'rule.sentence', 'rule.none',
    'rule.inactive', 'rule.activate', 'rule.deactivate', 'rule.move_up',
    'rule.move_down', 'rule.edit', 'rule.delete', 'rule.add', 'rule.keyword',
    'rule.type_any', 'rule.category', 'rule.wallet_opt', 'rule.active',
    'rule.test', 'rule.test_none', 'rule.test_rule', 'rule.suggestions',
    'rule.make_rule', 'rule.marker_rule', 'rule.marker_builtin',
    'lap.import_row_category']) {
    assert.equal(i18nHtml.split(`'${key}':`).length - 1, 2, key + ' ada di ID dan EN');
  }
});
