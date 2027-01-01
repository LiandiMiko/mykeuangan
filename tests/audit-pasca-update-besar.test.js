const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const { stripTypeScriptTypes } = require('node:module');

// Audit pasca update besar v3.21.1 -> v3.21.2 (kelompok A-I).
// Logika murni dijalankan sungguhan; handler bot dijalankan di vm
// dengan fake Supabase; sisanya guard sumber untuk UI/migrasi.

const read = (p) => fs.readFileSync(p, 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));

/* ---------- A: bot Telegram sadar mata uang ---------- */

function loadBot(seed) {
  const tables = {};
  for (const [k, rows] of Object.entries(seed)) tables[k] = rows.map((r) => ({ ...r }));
  const inserts = [];
  const sent = [];
  class Builder {
    constructor(table) { this.table = table; this.filters = []; this.op = null; this.payload = null; }
    select() { return this; }
    eq(c, v) { this.filters.push([c, v]); return this; }
    gte() { return this; }
    range() { return this; }
    ilike() { return this; }
    limit() { return this; }
    order() { return this; }
    insert(row) { this.op = 'insert'; this.payload = row; return this; }
    upsert(row) { this.op = 'insert'; this.payload = row; return this; }
    async maybeSingle() {
      const rows = (tables[this.table] || []).filter((r) =>
        this.filters.every(([c, v]) => String(r[c]) === String(v)));
      return { data: rows[0] || null, error: null };
    }
    then(res, rej) {
      if (this.op === 'insert') {
        inserts.push({ table: this.table, row: plain(this.payload) });
        (tables[this.table] = tables[this.table] || []).push({ ...this.payload });
        return Promise.resolve({ data: [this.payload], error: null }).then(res, rej);
      }
      const rows = (tables[this.table] || []).filter((r) =>
        this.filters.every(([c, v]) => String(r[c]) === String(v)));
      return Promise.resolve({ data: rows, error: null }).then(res, rej);
    }
  }
  const fakeSb = { from: (t) => new Builder(t) };
  const sandbox = {
    console, crypto: webcrypto, TextEncoder, TextDecoder, URL, AbortSignal, AbortController,
    setTimeout, clearTimeout,
    Deno: { env: { get: (k) => ({ TELEGRAM_BOT_TOKEN: 'tok', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'svc' })[k] } },
    fetch: async (url, opts) => {
      sent.push(JSON.parse(opts.body));
      return { ok: true, json: async () => ({ ok: true, result: {} }) };
    },
    __deps: { supabase: { createClient: () => fakeSb } },
    __mods: {},
  };
  sandbox.window = sandbox;
  const load = (path, key, coreExports) => {
    let js = stripTypeScriptTypes(read(path), { mode: 'strip' });
    js = js.replace(/import\s*\{[^}]*\}\s*from\s*'npm:[^']+';?/g, 'const { createClient } = __deps.supabase;');
  // B3: import helper bersama ../_shared/ di-inline dari file aslinya
  // (kode nyata, bukan stub) supaya harness vm tetap menguji perilaku asli.
  js = js.replace(/import\s*\{[^}]*\}\s*from\s*['"]\.\.\/_shared\/([\w-]+)\.ts['"];?/g,
    (_m, shared) => stripTypeScriptTypes(
      fs.readFileSync(`supabase/functions/_shared/${shared}.ts`, 'utf8'),
      { mode: 'strip' }).replace(/^export\s+/gm, ''));
    js = js.replace(/import\s*\{([\s\S]*?)\}\s*from\s*'\.\/core\.ts';?/g,
      (_m, names) => `const { ${names.split(',').map((s) => s.trim()).filter(Boolean).join(', ')} } = __core;`);
    const exported = [...js.matchAll(/export\s+(?:const|let|var|async function|function)\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]);
    js = js.replace(/export\s+(const|let|var|async function|function)\s/g, '$1 ');
    js = js.replace(/export\s+type\s+\w+\s*=\s*[^;]+;/g, '');
    js += `\n__mods['${key}'] = { ${exported.join(', ')} };`;
    if (coreExports) sandbox.__core = coreExports;
    // Konteks vm baru per modul: deklarasi leksikal modul pertama
    // (sb, esc, ...) tidak boleh bertabrakan dengan destrukturisasi
    // import modul kedua.
    const ctx = { ...sandbox, __mods: sandbox.__mods };
    ctx.window = ctx;
    vm.runInNewContext(js, ctx, { filename: path });
    return sandbox.__mods[key];
  };
  const core = load('supabase/functions/telegram-bot/core.ts', 'core');
  const wallets = load('supabase/functions/telegram-bot/wallets.ts', 'wallets', core);
  return { core, wallets, tables, inserts, sent };
}

const BOT_WALLETS = [
  { id: 'w-usd', user_id: 'u1', name: 'Wise USD', kind: 'ewallet', currency: 'USD', opening_balance: 100, sort: 0 },
  { id: 'w-bca', user_id: 'u1', name: 'BCA', kind: 'bank', currency: 'IDR', opening_balance: 1000000, sort: 1 },
  { id: 'w-cash', user_id: 'u1', name: 'Cash', kind: 'cash', currency: 'IDR', opening_balance: 50000, sort: 2 },
];
const botCtx = { uid: 'u1', chat: 42, name: 'Liandi', token: 'tok' };

test('A: default/match dompet bot hanya IDR; valas eksplisit terdeteksi', async () => {
  const { wallets } = loadBot({ wallets: BOT_WALLETS });
  const ws = await wallets.getWallets('u1');
  assert.equal(ws[0].currency, 'USD', 'getWallets harus mengambil currency');
  assert.equal(wallets.defaultIdrWallet(ws).id, 'w-bca');
  assert.equal(wallets.matchWalletFromText(ws, 'makan 25rb').id, 'w-bca', 'default bukan dompet valas pertama');
  assert.equal(wallets.matchWalletFromText(ws, 'makan cash').id, 'w-cash');
  assert.equal(wallets.explicitForeignWallet(ws, 'makan wise').id, 'w-usd');
  assert.equal(wallets.walletByKind(ws, 'ewallet').id, 'w-bca', 'kind valas tidak dipilih');
  const onlyUsd = ws.filter((w) => w.currency === 'USD');
  assert.equal(wallets.defaultIdrWallet(onlyUsd), undefined);
  assert.equal(wallets.matchWalletFromText(onlyUsd, 'makan'), undefined);
});

test('A: /transfer IDR->USD ditolak, tidak ada insert; IDR->IDR jalan', async () => {
  const bot = loadBot({ wallets: BOT_WALLETS, transactions: [], transfers: [], assets: [], settings: [] });
  await bot.wallets.handleTransfer(botCtx, 'bca wise 160000');
  assert.equal(bot.inserts.filter((i) => i.table === 'transfers').length, 0,
    'transfer ke valas tidak boleh insert (to_nominal kosong menciptakan $nominal)');
  assert.match(bot.sent.at(-1).text, /mata uang asing|valas/i);
  await bot.wallets.handleTransfer(botCtx, 'bca cash 200000');
  const ins = bot.inserts.filter((i) => i.table === 'transfers');
  assert.equal(ins.length, 1);
  assert.equal(ins[0].row.from_currency, 'IDR');
  assert.equal(ins[0].row.to_currency, 'IDR');
});

test('A: /tarik menolak bank valas; utang bot masuk dompet IDR', async () => {
  const usdBank = [
    { id: 'w-usd', user_id: 'u1', name: 'Wise', kind: 'bank', currency: 'USD', opening_balance: 100, sort: 0 },
    { id: 'w-cash', user_id: 'u1', name: 'Cash', kind: 'cash', currency: 'IDR', opening_balance: 0, sort: 1 },
  ];
  const bot = loadBot({ wallets: usdBank, transactions: [], transfers: [], assets: [], settings: [] });
  await bot.wallets.handleTarik(botCtx, '500rb');
  assert.equal(bot.inserts.filter((i) => i.table === 'transfers').length, 0);
  assert.match(bot.sent.at(-1).text, /mata uang asing|valas/i);

  const bot2 = loadBot({ wallets: BOT_WALLETS, transactions: [], transfers: [], assets: [], settings: [] });
  await bot2.wallets.handleDebtCommand(botCtx, 'pinjam Budi 100rb', 'utang');
  const txIns = bot2.inserts.filter((i) => i.table === 'transactions');
  assert.equal(txIns.length, 1);
  assert.equal(txIns[0].row.wallet_id, 'w-bca', 'utang bot tidak boleh ke dompet valas pertama');
});

test('A: total kas bot hanya IDR; saldo valas terpisah berlabel; to_nominal dipakai', async () => {
  const bot = loadBot({
    wallets: BOT_WALLETS,
    transactions: [
      { user_id: 'u1', tanggal: '2026-12-08', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 25000, wallet_id: 'w-bca', currency: 'IDR' },
      { user_id: 'u1', tanggal: '2026-12-08', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 10, wallet_id: 'w-usd', currency: 'USD' },
    ],
    transfers: [
      { user_id: 'u1', from_wallet: 'w-bca', to_wallet: 'w-usd', nominal: 160000, fee: 0, to_nominal: 10, from_currency: 'IDR', to_currency: 'USD' },
    ],
    assets: [], settings: [],
  });
  const m = await bot.wallets.loadMoney('u1');
  // IDR: BCA 1.000.000-25.000-160.000=815.000; Cash 50.000 => 865.000.
  assert.equal(m.b.kas, 865000, 'kas tidak mencampur USD');
  assert.equal(m.bal.get('w-usd'), 100 - 10 + 10, 'sisi masuk memakai to_nominal');
  assert.match(m.walletLines, /Wise USD \(USD\)/);
  assert.match(m.walletLines, /hanya Rupiah \(IDR\)/);
  await assert.rejects(
    () => bot.core.saveTx(botCtx, { tanggal: '2026-12-08', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 5000, keterangan: '', wallet_id: 'w-usd' }),
    /mata uang asing/i, 'saveTx pertahanan terakhir menolak dompet valas');
});

/* ---------- B: recurring IDR guard ---------- */

test('B: migrasi recurring hanya IDR + status eksplisit; klien batch hanya IDR', () => {
  const mig = read('supabase/migrations/20261208050000_recurring_idr_wallet_guard.sql');
  assert.match(mig, /upper\(coalesce\(w\.currency, 'IDR'\)\) = 'IDR'/);
  assert.match(mig, /'status', 'no_idr_wallet'/);
  assert.match(mig, /'status', 'foreign_wallet_rejected'/);
  assert.match(mig, /revoke all on function public\.post_recurring_occurrence_v2\(uuid,date,date,uuid\) from public, anon/);
  assert.doesNotMatch(mig, /to_regproc\s*\(/);
  const feat = read('web/ui-feat-recurring.js');
  assert.match(feat, /walletOptions\(defaultWalletId, false, \{ idrOnly: true \}\)/);
  assert.match(feat, /Belum Ada Dompet Rupiah/);
  const updates = read('web/ui-feat-updates.js');
  assert.match(updates, /filter\(\(w\) => String\(w\.currency \|\| 'IDR'\)\.toUpperCase\(\) === 'IDR'\)/);
});

/* ---------- C: filter IDR ---------- */

test('C: budget/kalender/deteksi recurring hanya IDR', () => {
  const core = require('../web/finance-analysis-core.js');
  const txs = [
    { tipe: 'Pengeluaran', kategori: 'Transport', keterangan: 'Ganti oli motor', nominal: 15, currency: 'USD', tanggal: '2026-06-10' },
    { tipe: 'Pengeluaran', kategori: 'Transport', keterangan: 'Ganti oli motor', nominal: 15.5, currency: 'USD', tanggal: '2026-08-09' },
    { tipe: 'Pengeluaran', kategori: 'Transport', keterangan: 'Ganti oli motor', nominal: 15, currency: 'USD', tanggal: '2026-10-10' },
  ];
  assert.equal(core.detectRecurringCandidates(txs, [], { today: '2026-12-08' }).length, 0,
    'pola valas tidak membentuk kandidat recurring IDR');
  const idrTxs = txs.map((t) => ({ ...t, currency: 'IDR', nominal: Math.round(t.nominal * 10000) }));
  assert.ok(core.detectRecurringCandidates(idrTxs, [], { today: '2026-12-08' }).length >= 1);
  // Tanpa currency tapi dompet valas (data lama) juga tersaring via wallets.
  const legacy = txs.map((t) => ({ ...t, currency: undefined, walletId: 'w-usd' }));
  assert.equal(core.detectRecurringCandidates(legacy, [],
    { today: '2026-12-08', wallets: [{ id: 'w-usd', currency: 'USD' }] }).length, 0);

  assert.match(read('web/ui-budget.js'), /isIdrBudgetTx/);
  assert.match(read('web/ui-calendar.js'), /isIdrTx\(tx, DB\.wallets/);
  assert.match(read('web/ui-debts.js'), /walletOptions\('', false, \{ idrOnly: true \}\)/);
  assert.match(read('web/ui-recurring.js'), /wallets: DB\.wallets/);
});

test('C: impor CSV default/pilihan/baris hanya dompet IDR', () => {
  const imp = require('../web/transaction-import.js');
  const wallets = [
    { id: 'usd', name: 'Wise', kind: 'bank', currency: 'USD' },
    { id: 'bca', name: 'BCA', kind: 'bank', currency: 'IDR' },
  ];
  assert.equal(imp.resolveDefaultImportWalletId(wallets, 'usd'), 'bca');
  assert.equal(imp.resolveDefaultImportWalletId([wallets[0]], ''), '');
  const target = imp.resolveImportTargetWallet(wallets, { targetWalletId: 'usd' });
  assert.equal(target.targetWalletId, 'bca');
  assert.equal(target.walletFallback.reason, 'foreign_currency');
  const csv = 'tanggal,tipe,kategori,nominal,keterangan,dompet\n2026-12-01,Pengeluaran,Makanan,50000,Makan,Wise\n';
  const parsed = imp.parseTransactionCsv(csv, [], wallets, { categories: { pengeluaran: ['Makanan'] } });
  assert.equal(parsed.valid.length, 0);
  assert.match(parsed.rows[0].errors.join(' '), /bukan Rupiah/);
  assert.match(read('web/ui-reports.js'), /idrOnly: true/);
  assert.match(read('web/ui-reports.js'), /import_no_idr_wallet/);
});

/* ---------- D: form nominal valas ---------- */

test('D: formatMoneyInputValue mempertahankan sen; prefiks/chip/label sadar mata uang', () => {
  const stateJs = read('web/ui-state.js');
  const sandbox = { console, localStorage: { getItem: () => null, setItem: () => {} }, document: { addEventListener: () => {}, querySelectorAll: () => [], getElementById: () => null } };
  sandbox.window = sandbox;
  sandbox.FinanceAnalysisCore = require('../web/finance-analysis-core.js');
  vm.runInNewContext(stateJs, sandbox);
  assert.equal(sandbox.formatMoneyInputValue(12.34, 'USD'), '12,34');
  assert.equal(sandbox.formatMoneyInputValue(1234.5, 'USD'), '1.234,50');
  assert.equal(sandbox.formatMoneyInputValue(50000, 'IDR'), '50.000');
  assert.equal(sandbox.formatMoneyInputValue(5000, 'JPY'), '5.000');

  const form = read('web/ui-form.js');
  assert.match(form, /tr_nominal_prefix/);
  assert.match(form, /currencySymbol\(cur\)/);
  assert.match(form, /addQuickNominalAmount[\s\S]{0,200}classList\.toggle\('hide', cur !== 'IDR'\)/);
  assert.match(form, /handleFormWalletChange/);
  assert.match(form, /currency_changed_cleared/);
  assert.match(form, /nominalInputText\(plan\.share, plan\.currency\)/);
  assert.doesNotMatch(form, /amountEl\.value = formatNominalInputValue\(plan\.share\)/);
  assert.match(read('src/form.html'), /id="tr_nominal_prefix"/);
  const hooks = read('web/ui-feat-hooks.js');
  assert.match(hooks, /parseFormMoney/);
  assert.match(hooks, /formatMoneyInputValue\(total, formCurrency\(\)\)/);
  const walletsUi = read('web/ui-wallets.js');
  assert.match(walletsUi, /moneyInput\(Number\(preset\.nominal\), fromWallet\)/);
  assert.match(walletsUi, /moneyInput\(Number\(preset\.fee\), fromWallet\)/);
  assert.doesNotMatch(walletsUi, /initFee = preset && Number\(preset\.fee\) > 0 \? formatNominalInputValue/);
});

/* ---------- E: restore mata uang ---------- */

test('E: restore menolak currency tak dikenal dan mismatch dompet tujuan', () => {
  const backup = require('../web/finance-analysis-backup.js');
  const existing = {
    transactions: [], budgets: [], goals: [], categories: { pemasukan: [], pengeluaran: [] },
    wallets: [{ id: 'w1', name: 'BCA', kind: 'bank', currency: 'IDR', openingBalance: 0 }],
    recurring: [], assets: [], transfers: [], entities: {},
  };
  const mk = (tx) => backup.prepareBackupRestorePayload(
    { schemaVersion: 2, data: { transactions: [tx], wallets: [] } }, existing);
  const base = { tanggal: '2026-12-01', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 10, keterangan: '', walletId: 'w1' };
  const mismatch = mk({ ...base, currency: 'USD' });
  assert.equal(mismatch.valid, false);
  assert.match(mismatch.error, /tidak cocok dengan mata uang dompet tujuan/);
  const unknown = mk({ ...base, currency: 'XXX' });
  assert.equal(unknown.valid, false);
  assert.match(unknown.error, /tidak didukung: XXX/);
  const okIdr = mk({ ...base, currency: 'IDR' });
  assert.equal(okIdr.valid, true);
  const legacy = mk({ ...base });
  assert.equal(legacy.valid, true, 'backup lama tanpa currency tetap IDR');
  const noWalletForeign = mk({ ...base, walletId: '', currency: 'USD' });
  assert.equal(noWalletForeign.valid, false);
});

/* ---------- F: enrollment admin (helper murni; handler di webauthn.test.js) ---------- */

test('F: helper bukti enrollment + klien mengirim bukti', () => {
  const edge = read('supabase/functions/webauthn/index.ts');
  assert.match(edge, /enrollmentProofRequirement/);
  assert.match(edge, /verifyEnrollmentProof/);
  assert.match(edge, /enrollment_proof_required/);
  assert.match(edge, /hasFreshOauthClaims/);
  // Bukti diperiksa di begin enrollment DAN finish-enrollment.
  assert.equal((edge.match(/await verifyEnrollmentProof\(\)/g) || []).length, 2);
  const ux = read('web/ui-feat-native-ux.js');
  assert.match(ux, /collectAdminEnrollmentProof/);
  assert.match(ux, /proofMethod: 'password'/);
  assert.match(ux, /proofMethod: 'oauth'/);
});

/* ---------- G: Google-only biolock reset ---------- */

test('G: reset lokal menghapus blob+arsip per-uid dan memasang penanda disabled', () => {
  const account = read('web/ui-feat-account.js');
  assert.match(account, /shouldOfferBiolockGoogleReset/);
  assert.match(account, /maybeResumeBiolockGoogleReset/);
  assert.match(account, /google_reset_queue_warn/);
  // Jalankan resetLocalBiolockMaterial sungguhan dari sumber.
  const fnMatch = account.match(/function resetLocalBiolockMaterial\(storage, uid\) \{[\s\S]*?\n  \}\n/);
  assert.ok(fnMatch, 'fungsi reset harus ada');
  const sandbox = {};
  vm.runInNewContext(fnMatch[0] + '\nthis.reset = resetLocalBiolockMaterial;', sandbox);
  const map = new Map(Object.entries({
    mk_biolock_v1: 'blob', mk_app_pin_hash: 'h', mk_pin_data_key_wrap: 'dek',
    'mk_offline_pin_archive_v2:u1': 'arsip',
    'mk_offline_pin_archive_v2:u1:history:1': 'lama',
    'mk_offline_pin_retired_v2:u1:1': 'retired',
    'mk_offline_pin_archive_v2:u2': 'punya orang lain',
    mk_last_user_id: 'u1',
  }));
  const storage = {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
  sandbox.reset(storage, 'u1');
  assert.equal(map.has('mk_biolock_v1'), false);
  assert.equal(map.has('mk_pin_data_key_wrap'), false, 'DEK lokal dibuang');
  assert.equal(map.has('mk_offline_pin_archive_v2:u1'), false);
  assert.equal(map.has('mk_offline_pin_archive_v2:u1:history:1'), false);
  assert.equal(map.has('mk_offline_pin_retired_v2:u1:1'), false);
  assert.equal(map.get('mk_offline_pin_archive_v2:u2'), 'punya orang lain', 'arsip user lain utuh');
  assert.equal(map.get('mk_offline_pin_disabled_v2:u1'), '1', 'blob rusak tidak dipulihkan login berikutnya');
});

/* ---------- H: grant hardening ---------- */

test('H: migrasi grant defensif idempoten', () => {
  const mig = read('supabase/migrations/20261208060000_grant_hardening.sql');
  assert.match(mig, /revoke all on table public\.%I from anon/);
  for (const fn of ['get_workspace_members_info(uuid)', 'create_shared_workspace(text)',
    'is_workspace_member(uuid,text)', 'create_workspace_invite(uuid,text)', 'join_workspace_by_code(text)']) {
    assert.ok(mig.includes(fn), fn + ' harus di-revoke');
  }
  assert.match(mig, /to_regprocedure\(sig\)/);
  assert.doesNotMatch(mig, /to_regproc\s*\(/);
  assert.match(mig, /revoke execute on function %s from public, anon/);
  assert.match(mig, /grant select, insert, delete on table public\.transaction_attachments to authenticated/);
  assert.match(mig, /alter default privileges in schema public revoke all on tables from anon, authenticated/);
  assert.match(mig, /alter default privileges in schema public revoke execute on functions from public, anon, authenticated/);
});

/* ---------- I: P2 cepat ---------- */

test('I: widget logout termask, cache AI session, admin delete struk, copy/kontras/target/frekuensi', () => {
  assert.match(read('web/widget-snapshot.js'), /opts\.masked/);
  assert.match(read('web/supabase-auth.js'), /pushWidgetSnapshot\(\{ force: true, masked: true \}\)/);
  const insights = read('web/ui-pro-insights.js');
  assert.match(insights, /writeAiAnalysisCache/);
  assert.match(insights, /aiChatStorage\(\)\.setItem\(pro\.KEYS\.AI_ANALYSIS_CACHE/);
  assert.doesNotMatch(insights, /safeWriteJson\(pro\.KEYS\.AI_ANALYSIS_CACHE/);
  const adminOps = read('supabase/functions/admin-user-ops/index.ts');
  assert.match(adminOps, /removeReceiptFiles\(adminClient, userId\)/);
  // Gelombang 8: berkas didaftar dari storage lewat helper bersama.
  assert.match(adminOps, /from '\.\.\/_shared\/receipt-storage\.ts';/);
  const feat = read('web/ui-feat-recurring.js');
  assert.match(feat, /dueTotalsText/);
  assert.doesNotMatch(feat, /Total tagihan:/);
  const i18n = read('src/i18n.html');
  assert.match(i18n, /'settings\.theme_sub': 'Forest, Pink, Blue, Pixel dan Ramp'/);
  assert.match(i18n, /'settings\.theme_sub': 'Forest, Pink, Blue, Pixel and Ramp'/);
  assert.match(i18n, /tetap bunyi walau slider musik dikecilkan/);
  assert.match(i18n, /'rec\.day_prefix': 'On day'/);
  assert.doesNotMatch(read('src/settings.html'), /Indigo tetap tersedia/);
  assert.doesNotMatch(read('web/ui-shell.js'), /migrateLegacyThemePreference/);
  const receipt = read('web/ui-feat-receipt.js');
  // Gelombang 2 v3.28: lencana minimal 11px (kontras/ukuran AA).
  assert.match(receipt, /bg-amber-800 text-white text-\[11px\]/);
  assert.doesNotMatch(receipt, /min-h-9/);
  const rec = read('web/ui-recurring.js');
  assert.doesNotMatch(rec, /w-10 h-10/);
  assert.doesNotMatch(rec, /class="h-10 px-2\.5/);
  assert.match(rec, /FREQ_KEYS/);
  assert.match(i18n, /'rec\.freq_weekly': 'Weekly'/);
});
