/* tests/g7-ui-bahasa-performa.test.js — Gelombang 7 "tutup sisa temuan" (web/UI).
   K1 kontras Mini App, K2/K5 teks siklus akun lewat kamus I18N, K6 data-action,
   K8/I2 salinan revisi saat logout, penampil client_errors, prewarm per langkah,
   C1 kunci cadangan setting, C2 minimal bayar per mata uang, C6 notifikasi
   jatuh tempo saat nominal disembunyikan.
   Semua fixture dari repo; lolos di TZ=UTC dan TZ=Asia/Jakarta. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(f, 'utf8');
const stylesHtml = read('src/styles.html');
const indexHtml = read('src/Index.html');
const i18nHtml = read('src/i18n.html');
const authJs = read('web/supabase-auth.js');
const adminJs = read('web/ui-admin.js');
const shellJs = read('web/ui-shell.js');
const accountJs = read('web/ui-feat-account.js');
const stateJs = read('web/ui-state.js');
const bridgeJs = read('web/native-bridge.js');

function loadI18n() {
  const m = i18nHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(m, 'blok <script> kamus di src/i18n.html');
  return vm.runInNewContext(`${m[1]}\n({ id: I18N.id, en: I18N.en });`, {
    localStorage: { getItem: () => 'id', setItem: () => {} },
    document: { addEventListener: () => {}, querySelectorAll: () => [] },
    window: {}
  });
}
const dict = loadI18n();

/* ---------- K1: kontras #mkMini per tema ---------- */
function luminance(hex) {
  const c = hex.replace('#', '');
  return [0, 2, 4].map((i) => {
    const v = parseInt(c.substr(i, 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
}
function contrast(a, b) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function mix(fg, bg, alpha) {
  const ch = (h, i) => parseInt(h.slice(1).substr(i, 2), 16);
  return '#' + [0, 2, 4].map((i) => Math.round(ch(fg, i) * alpha + ch(bg, i) * (1 - alpha))
    .toString(16).padStart(2, '0')).join('');
}
function block(re, label) {
  const m = stylesHtml.match(re);
  assert.ok(m, `blok ${label} tidak ditemukan di styles.html`);
  return m[1];
}
function cssVar(text, name) {
  const m = text.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
  return m ? m[1].toLowerCase() : null;
}
function miniRule(selectorRe) {
  const m = indexHtml.match(selectorRe);
  return m ? m[1] : '';
}

const ROOT = block(/\n  :root \{([\s\S]*?)\n  \}/, ':root');
const DARK = block(/\n  \.dark \{([\s\S]*?)\n  \}/, '.dark');
const THEMES = ['forest', 'theme-pink', 'theme-blue', 'theme-pixel', 'theme-ramp'];
function themeTokens(name, dark) {
  const light = name === 'forest' ? ROOT : block(new RegExp(`\\n  \\.${name} \\{([\\s\\S]*?)\\n  \\}`), name);
  const darkBlock = name === 'forest' ? DARK
    : block(new RegExp(`\\n  \\.dark\\.${name},\\s*\\n  \\.dark \\.${name} \\{([\\s\\S]*?)\\n  \\}`), 'dark ' + name);
  const pick = (v) => (dark && cssVar(darkBlock, v)) || cssVar(light, v) || cssVar(ROOT, v);
  return { brand: pick('color-brand'), ink: pick('color-brand-ink'), card: cssVar(light, 'mk-surface-card') };
}

const miniBase = miniRule(/\n    #mkMini \{([^}]*)\}/);
const miniRamp = miniRule(/\.theme-ramp #mkMini \{([^}]*)\}/);
const miniDark = miniRule(/\.dark #mkMini \{([^}]*)\}/);
const darkPanel = ((miniDark.match(/background-color:\s*(#[0-9a-fA-F]{6})/) || [])[1] || '').toLowerCase();
const tokenIn = (text, name) => ((text.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,6})\\b`)) || [])[1] || '')
  .replace(/^#(\w)(\w)(\w)$/, '#$1$1$2$2$3$3').toLowerCase();

test('K1: aturan #mkMini memakai token, bukan putih/brand mentah', () => {
  assert.ok(miniBase && miniRamp && miniDark, 'aturan #mkMini dasar, Ramp dan gelap ada');
  assert.match(miniBase, /--mini-line:var\(--color-brand-ink,var\(--color-brand\)\)/);
  assert.match(indexHtml, /\.mini-actions button:nth-child\(-n\+2\) \{background:var\(--color-brand\);color:var\(--mini-on-brand\)\}/);
  assert.match(indexHtml, /#mkMini \.mini-income \{background:var\(--mini-line\)\}/);
  assert.match(indexHtml, /#mkMini \.mini-expense \{background:var\(--mini-expense\)\}/);
  assert.match(indexHtml, /#mkMini button:focus-visible \{outline:3px solid var\(--mini-line\)\}/);
  assert.match(indexHtml, /aria-pressed=true\] \{[^}]*inset 0 0 0 1px var\(--mini-line\)\}/);
  assert.doesNotMatch(indexHtml, /#mkMini[^{]*\{[^}]*color:white/, 'tidak ada teks putih tetap di #mkMini');
  assert.equal(darkPanel, '#0f172a');
});

test('K1: semua tema terang/gelap lolos 4,5:1 teks dan 3:1 grafis di #mkMini', () => {
  // Sanity: nilai lama memang gagal (bukti merah).
  assert.ok(contrast('#ffffff', '#e4f222') < 1.3, 'putih di atas lime Ramp 1,23:1');
  assert.ok(contrast('#d97706', '#f4f2f0') < 3, 'amber-600 di panel terang < 3:1');
  assert.ok(contrast('#176b4d', '#0f172a') < 3, 'brand forest di panel gelap < 3:1');
  const report = [];
  for (const name of THEMES) {
    for (const dark of [false, true]) {
      const { brand, ink, card } = themeTokens(name, dark);
      assert.ok(brand && ink && card, `token ${name} ${dark ? 'gelap' : 'terang'} lengkap`);
      const panel = dark ? darkPanel : card;
      const tinted = mix(brand, panel, 0.12);
      const pressed = mix(brand, tinted, 0.14);
      const bgs = [panel, tinted, pressed];
      const onBrand = name === 'theme-ramp' ? tokenIn(miniRamp, 'mini-on-brand') : tokenIn(miniBase, 'mini-on-brand');
      const expense = dark ? tokenIn(miniDark, 'mini-expense') : tokenIn(miniBase, 'mini-expense');
      const minOn = (fg) => Math.min(...bgs.map((bg) => contrast(fg, bg)));
      const row = {
        theme: name + (dark ? ' gelap' : ' terang'),
        teksTombol: contrast(onBrand, brand),
        batangMasuk: minOn(ink),
        batangKeluar: minOn(expense)
      };
      report.push(row);
      assert.ok(row.teksTombol >= 4.5, `${row.theme}: teks tombol ${row.teksTombol.toFixed(2)}:1`);
      assert.ok(row.batangMasuk >= 3, `${row.theme}: batang/fokus ${row.batangMasuk.toFixed(2)}:1`);
      assert.ok(row.batangKeluar >= 3, `${row.theme}: batang keluar ${row.batangKeluar.toFixed(2)}:1`);
    }
  }
  assert.equal(report.length, 10);
  if (process.env.MK_PRINT_CONTRAST) console.log(JSON.stringify(report));
});

/* ---------- K2/K5: kamus I18N ---------- */
const NEW_KEYS = {
  'dormancy.suspended_title': ['Akun ditangguhkan', 'Account suspended'],
  'dormancy.pending_title': ['Menunggu keputusan admin', 'Awaiting review'],
  'dormancy.session_ended_title': ['Sesi Berakhir', 'Session ended'],
  'dormancy.session_ended_text': ['Akun Anda tidak lagi aktif. Sesi akan ditutup.', 'Your account is no longer active. This session will close.'],
  'dormancy.rejected': ['Permintaan ditolak. {note} Jeda pengajuan ulang 24 jam.', 'Request declined. {note} Wait 24 hours before reapplying.'],
  'dormancy.active_text': ['Akunmu aktif. Jadwal penghapusan ini dibatalkan.', 'Your account is active. The previous deletion schedule no longer applies.'],
  'adm.req_title': ['Permintaan buka akun', 'Reactivation requests'],
  'adm.req_hold_limit': ['Batas penundaan · {n}', 'Hold limit · {n}'],
  'adm.suspend_auto': ['Suspend otomatis', 'Automatic suspension'],
  'bot.review_title': ['Periksa transaksi', 'Review transaction'],
  'due.recurring_hidden_title': ['Tagihan rutin jatuh tempo', 'Recurring bill due']
};

test('K2/K5: kunci siklus akun ada di ID dan EN dengan teks lama yang sama', () => {
  for (const [key, [id, en]] of Object.entries(NEW_KEYS)) {
    assert.equal(dict.id[key], id, 'ID ' + key);
    assert.equal(dict.en[key], en, 'EN ' + key);
  }
  for (const prefix of ['dormancy.', 'adm.req_', 'adm.notif_', 'bot.review_', 'due.recurring_hidden']) {
    const ids = Object.keys(dict.id).filter((k) => k.startsWith(prefix)).sort();
    const ens = Object.keys(dict.en).filter((k) => k.startsWith(prefix)).sort();
    assert.deepEqual(ids, ens, 'paritas kunci ' + prefix);
  }
});

test('K2/K5: kode memanggil kunci yang ada, tanpa pasangan ID/EN lokal', () => {
  const used = new Set();
  for (const [src, re] of [[authJs, /authT\('([a-z_.]+)'\)/g], [adminJs, /admT\('([a-z_.]+)'\)/g], [shellJs, /\bt\('([a-z_.]+)'\)/g]]) {
    for (const m of src.matchAll(re)) used.add(m[1]);
  }
  for (const m of authJs.matchAll(/fill\('([a-z_.]+)'/g)) used.add(m[1]);
  for (const m of authJs.matchAll(/'(dormancy\.[a-z_]+)'/g)) used.add(m[1]);
  for (const m of adminJs.matchAll(/'(adm\.(?:req|notif|suspend)_[a-z_]+)'/g)) used.add(m[1]);
  assert.ok(used.size > 20);
  for (const key of used) {
    assert.ok(Object.hasOwn(dict.id, key) && Object.hasOwn(dict.en, key), 'kunci hilang: ' + key);
  }
  assert.doesNotMatch(authJs, /const tr = \(id, english\)/);
  assert.doesNotMatch(authJs, /showAuthNotice\('Sesi Berakhir'/);
  assert.doesNotMatch(authJs, /'Account reactivated'|'Akun aktif kembali'/);
  assert.doesNotMatch(adminJs, /accountText/);
  assert.doesNotMatch(shellJs, /en \? 'Review transaction'|Transaksi tidak tersedia untuk akun ini/);
  const dormant = authJs.slice(authJs.indexOf('async function showDormantAccount'), authJs.indexOf('async function finishLogin'));
  assert.match(dormant, /await ensureAuthDict\(\)/, 'kamus EN malas ditunggu sebelum dialog dibangun');
  assert.match(dormant, /\.replace\('\{' \+ name \+ '\}', \(\) => value\)/, 'catatan admin disisipkan tanpa pola $');
});

test('K5: helper ID/EN di luar i18n.html hanya yang lama (pra v3.30) dan beralasan', () => {
  const arrowRe = /(?:const|let)\s+(\w+)\s*=\s*\(\s*\w+\s*,\s*\w+\s*\)\s*=>\s*\(?\s*[\w.()?]+(?:\s*===\s*'en')?\s*\?\s*\w+\s*:\s*\w+\s*\)?\s*;/g;
  const fnRe = /function\s+(\w+)\s*\(\s*(?:id\w*|idText)\s*,\s*(?:en\w*|english)\s*\)/g;
  // tAuth: layar masuk dirender sebelum kamus EN malas tiba. msg/showReleaseNotice:
  // dipakai sebelum kamus termuat (native/back, kartu rilis). Ketiganya pra-v3.30.
  const allow = new Set(['web/supabase-auth-ui.js:tAuth', 'web/ui-feat-native-ux.js:msg', 'web/ui-feat-updates.js:showReleaseNotice']);
  const found = [];
  for (const name of fs.readdirSync('web').filter((f) => f.endsWith('.js'))) {
    const src = read(path.join('web', name));
    for (const re of [arrowRe, fnRe]) {
      for (const m of src.matchAll(re)) found.push('web/' + name + ':' + m[1]);
    }
  }
  for (const x of allow) assert.ok(found.includes(x), 'deteksi helper masih bekerja: ' + x);
  assert.deepEqual(found.filter((x) => !allow.has(x)), [], 'helper ID/EN baru harus memakai kamus I18N');
});

/* ---------- K6: data-action ---------- */
test('K6: dialog penangguhan dan permintaan buka akun memakai data-action', () => {
  const dormant = authJs.slice(authJs.indexOf('function authT('), authJs.indexOf('async function finishLogin'));
  assert.doesNotMatch(dormant, /\.on(click|close)\s*=/);
  assert.match(dormant, /submit\.dataset\.action = 'requestDormantReactivation'/);
  assert.match(dormant, /exit\.dataset\.action = 'closeDormantDialog'/);
  assert.match(dormant, /window\.requestDormantReactivation = requestDormantReactivation/);
  assert.match(dormant, /window\.closeDormantDialog = closeDormantDialog/);
  const requests = adminJs.slice(adminJs.indexOf('async function decideAccountRequest'), adminJs.indexOf('function buildAdminUserMeta'));
  assert.doesNotMatch(requests, /\.onclick\s*=/);
  assert.match(requests, /btn\.dataset\.action = 'decideAccountRequest'/);
  assert.match(requests, /btn\.dataset\.args = JSON\.stringify\(\[String\(u\.id\), approve, '\$target'\]\)/);
  assert.match(requests, /root\.decideAccountRequest = decideAccountRequest/);
});

test('K6: jumlah `.onclick =` per berkas tidak naik (ratchet)', () => {
  const max = {
    'supabase-auth-ui.js': 7, 'supabase-auth.js': 7, 'supabase-core.js': 1, 'ui-form.js': 2,
    'ui-pro-insights.js': 2, 'ui-pro-palette.js': 3, 'ui-pro-quick.js': 4
  };
  for (const name of fs.readdirSync('web').filter((f) => f.endsWith('.js'))) {
    const n = (read(path.join('web', name)).match(/\.onclick\s*=/g) || []).length;
    assert.ok(n <= (max[name] || 0), `${name}: ${n} > ${max[name] || 0}; pakai data-action`);
  }
});

test('K6: dispatcher memanggil aksi dialog penangguhan dan keputusan admin', () => {
  const calls = [];
  const sandbox = { console, document: { addEventListener() {} } };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-delegated-actions.js'), sandbox);
  sandbox.closeDormantDialog = () => calls.push('close');
  sandbox.decideAccountRequest = (id, approve, el) => calls.push([id, approve, el.id]);
  const el = (id, attrs) => ({
    id, getAttribute: (k) => (Object.hasOwn(attrs, k) ? attrs[k] : null), hasAttribute: (k) => Object.hasOwn(attrs, k)
  });
  sandbox.__mkDelegatedActions.dispatch(el('x', { 'data-action': 'closeDormantDialog' }), { type: 'click' });
  sandbox.__mkDelegatedActions.dispatch(el('btn1', { 'data-action': 'decideAccountRequest', 'data-args': '["u1",true,"$target"]' }), { type: 'click' });
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), ['close', ['u1', true, 'btn1']]);
});

/* ---------- K8/I2: revisi lokal saat logout ---------- */
function makeStorage(seed) {
  const store = new Map(Object.entries(seed || {}));
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    get length() { return store.size; },
    key: (i) => Array.from(store.keys())[i]
  };
}
function loadAuthForLogout(uid) {
  const cleared = [];
  let signedOut = false;
  const sandbox = {
    console, setTimeout, clearTimeout, setInterval: () => 0,
    localStorage: makeStorage({ lang: 'id', mk_offline_tx_queue_v1: '[]' }),
    sessionStorage: makeStorage({}),
    navigator: { onLine: true },
    location: { reload() {} },
    caches: { keys: async () => [], delete: async () => true },
    document: {
      documentElement: { classList: { contains: () => false } },
      addEventListener() {}, getElementById: () => null,
      createElement: () => ({ remove() {} }), body: { appendChild() {} }
    },
    Swal: { fire: async () => ({}) }, getSwalClass: () => ''
  };
  sandbox.window = sandbox;
  sandbox.__mkSb = {
    sb: { auth: { signOut: async () => { signedOut = true; } } },
    fail: (e) => { if (e) throw e; }, resolveReady() {}, showCoreNotice: async () => {}
  };
  sandbox.__mkFeat = {
    readLocalQueue: () => [],
    openOfflineDb: async () => null,
    clearOwnerRevisions: async (owner) => {
      cleared.push({ owner, active: sandbox.__mkAuthUserId });
    }
  };
  vm.runInNewContext(authJs, sandbox);
  sandbox.__mkAuthUserId = uid;
  return { sandbox, cleared, get signedOut() { return signedOut; } };
}

test('K8/I2: logout biasa membersihkan salinan revisi pemilik sesi sebelum sesi ditutup', async () => {
  const ctx = loadAuthForLogout('pemilik-a');
  await ctx.sandbox.logout();
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.cleared)), [{ owner: 'pemilik-a', active: 'pemilik-a' }]);
  assert.equal(ctx.signedOut, true);
});

test('K8/I2: tanpa pemilik sesi aktif tidak ada salinan yang dihapus', async () => {
  const ctx = loadAuthForLogout('');
  ctx.sandbox.localStorage.setItem('mk_last_user_id', 'akun-lama');
  await ctx.sandbox.logout();
  assert.deepEqual(ctx.cleared, []);
});

test('K8/I2: fungsi pembersih diekspos dan tetap dicek pemiliknya; teks retensi jujur', () => {
  assert.match(accountJs, /async function clearOwnerRevisions\(owner\) \{\n\s*if \(!owner \|\| owner !== root\.__mkAuthUserId/);
  assert.match(accountJs, /root\.__mkFeat\.clearOwnerRevisions = clearOwnerRevisions;/);
  assert.doesNotMatch(accountJs, /Logout biasa/);
  assert.match(dict.id['review.backup_retention'], /dihapus saat keluar akun/);
  assert.match(dict.en['review.backup_retention'], /removed when you sign out/);
});

/* ---------- Admin: data klien tidak lewat innerHTML ---------- */
test('admin: modul yang membaca client_errors tidak merender lewat HTML', () => {
  const readers = [];
  const files = fs.readdirSync('web').filter((f) => f.endsWith('.js')).map((f) => 'web/' + f)
    .concat(fs.readdirSync('src').filter((f) => f.endsWith('.html')).map((f) => 'src/' + f));
  for (const f of files) {
    const src = read(f);
    if (/from\(\s*['"]client_errors['"]\s*\)|['"]get_client_errors|client_errors_admin/.test(src)) {
      readers.push(f);
      assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML|renderHtml\(/, f + ' harus memakai textContent');
    }
  }
  // Saat ini tidak ada penampil di web; tes ini mengunci syaratnya bila ditambah.
  assert.deepEqual(readers, []);
  const notif = adminJs.slice(adminJs.indexOf('function buildAdminNotificationHtml'), adminJs.indexOf('function renderAdminNotifications'));
  assert.match(notif, /escapeHtmlJS\(maskEmailsInText\(n\.body/);
  assert.match(notif, /escapeHtmlJS\(maskEmailsInText\(n\.title/);
});

/* ---------- Performa: prewarm per langkah ---------- */
test('performa: mkAgg.prewarmSteps memecah agregat, prewarm() tetap setara', () => {
  assert.match(stateJs, /prewarmSteps\(todayStr\) \{/);
  assert.match(stateJs, /root\.mkAgg\.prewarmSteps\(todayStr\)\.forEach\(\(step\) => step\(\)\)/);
  const sandbox = { console, localStorage: makeStorage({}), document: { addEventListener() {} } };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const file of ['finance-analysis-core.js', 'finance-analysis-portfolio.js', 'finance-analysis-backup.js']) {
    vm.runInContext(read('web/' + file), sandbox);
  }
  sandbox.FinanceAnalysis = Object.assign({}, sandbox.FinanceAnalysisCore, sandbox.FinanceAnalysisPortfolio, sandbox.FinanceAnalysisBackup);
  vm.runInContext(stateJs, sandbox);
  Object.assign(sandbox.DB, {
    currentPeriod: '2026-12', payrollDay: 1, transfers: [], recurring: [],
    wallets: [{ id: 'w1', name: 'BCA', kind: 'bank', currency: 'IDR', openingBalance: 1000000 }],
    budgets: [{ id: 'b1', kategori: 'Makan', bulan: '2026-12', jumlah: 500000 }],
    transactions: [{ id: 't1', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 100000, tanggal: '2026-12-05', walletId: 'w1' }]
  });
  sandbox.isDataReady = true;
  const steps = sandbox.mkAgg.prewarmSteps('2026-12-10');
  assert.equal(steps.length, 6, 'flows, summary, insights, rollovers, forecast, runway');
  steps.forEach((step) => step());
  const misses = sandbox.mkAgg.stats().misses;
  assert.equal(sandbox.mkAgg.prewarm('2026-12-10'), true);
  assert.equal(sandbox.mkAgg.stats().misses, misses, 'prewarm() utuh = langkah yang sama (semua hit)');
  sandbox.isDataReady = false;
  assert.equal(sandbox.mkAgg.prewarmSteps('2026-12-10').length, 0);
});

test('performa: prewarm memberi giliran ke main thread di antara langkah bila jatah habis', () => {
  const fnStart = shellJs.indexOf('function runAggPrewarmSteps');
  assert.ok(fnStart > 0);
  const body = shellJs.slice(fnStart, shellJs.indexOf('function queueIdlePrewarm'));
  assert.match(body, /if \(i > index && !hasTime\(\)\)/, 'minimal satu langkah per giliran');
  assert.match(body, /yieldToMain\(\(\) => runAggPrewarmSteps\(version, steps, next, retries\)\)/);
  assert.match(body, /if \(root\.mkAgg\.version\(\) !== version\) return;/, 'versi basi berhenti');
  assert.match(shellJs, /deadline\.timeRemaining\(\) > 1/);
  // Simulasi: tiap langkah 30 ms jam palsu, jatah 40 ms => giliran dibagi.
  let clock = 0;
  const queued = [];
  const ran = [];
  const ctx = {
    Date,
    prewarmStillValid: () => true,
    yieldToMain: (f) => queued.push(f),
    prewarmNextPanel: () => ran.push('panel')
  };
  ctx.root = { performance: { now: () => clock }, mkAgg: { version: () => 1 } };
  const src = shellJs.slice(shellJs.indexOf('const PREWARM_SLICE_MS'), shellJs.indexOf('function queueIdlePrewarm'));
  const run = vm.runInNewContext(`(function(){ ${src}; return runAggPrewarmSteps; })()`, ctx);
  const steps = [0, 1, 2, 3, 4, 5].map((i) => () => { ran.push(i); clock += 30; });
  run(1, steps, 0, 0);
  assert.deepEqual(ran, [0, 1], 'jatah 40 ms habis sesudah dua langkah 30 ms');
  while (queued.length) queued.shift()();
  assert.deepEqual(ran, [0, 1, 2, 3, 4, 5, 'panel'], 'urutan sama, panel sesudah agregat');
  // Langkah yang melempar menghentikan agregat lalu panel tetap jalan.
  ran.length = 0;
  run(1, [() => ran.push('a'), () => { throw new Error('x'); }, () => ran.push('c')], 0, 0);
  while (queued.length) queued.shift()();
  assert.deepEqual(ran, ['a', 'panel']);
});

/* ---------- C1: kunci cadangan pada peta setting ---------- */
const FP = require('../web/finance-pro.js');
const arisanGroup = {
  name: 'Arisan RT', contribution: 100000, schedule: 'monthly', dayOfMonth: 5, startMonth: '2026-12',
  members: [{ id: 'm1', name: 'Ani' }, { id: 'm2', name: 'Budi' }], meId: 'm1'
};

test('C1: __proto__/constructor/prototype ditolak sebagai id setting', () => {
  assert.ok(FP.normalizeArisanGroups({ ok1: arisanGroup }, { strict: true }).map.ok1, 'fixture grup valid');
  const raw = JSON.parse('{"__proto__":' + JSON.stringify(arisanGroup) + ',"ok1":' + JSON.stringify(arisanGroup) + '}');
  const res = FP.normalizeArisanGroups(raw, { strict: true });
  assert.deepEqual(Array.from(res.errors), ['ID grup arisan tidak valid.']);
  assert.deepEqual(Object.keys(res.map), ['ok1']);
  assert.equal(Object.getPrototypeOf(res.map), Object.prototype, 'prototype peta tidak terganti');
  for (const id of ['__proto__', 'constructor', 'prototype']) {
    const patch = FP.normalizeCreditMetaPatch({ walletId: id, entry: { minPayPct: 10 } });
    assert.equal(patch.patches.length, 0);
    assert.deepEqual(Array.from(patch.errors), ['ID dompet kredit tidak valid.'], 'patch kredit ' + id);
    const ar = FP.normalizeArisanPatch({ groupId: id, group: arisanGroup, baseHash: null });
    assert.equal(ar.patches.length, 0, 'patch arisan ' + id);
    assert.deepEqual(Array.from(ar.errors), ['ID grup arisan tidak valid.']);
  }
});

test('C1: setting tersimpan berisi __proto__ tidak mengunci penyimpanan', () => {
  const stored = '{"__proto__":{"minPayPct":10},"w1":{"minPayPct":5}}';
  const map = FP.readSettingMapForWrite(stored, FP.normalizeCreditWalletMeta);
  assert.deepEqual(JSON.parse(JSON.stringify(map)), { w1: { minPayPct: 5 } });
  const storedArisan = '{"constructor":' + JSON.stringify(arisanGroup) + ',"g1":' + JSON.stringify(arisanGroup) + '}';
  assert.deepEqual(Object.keys(FP.readSettingMapForWrite(storedArisan, FP.normalizeArisanGroups)), ['g1']);
  // Data versi lebih baru di kunci biasa tetap fail closed.
  assert.throws(() => FP.readSettingMapForWrite('{"w1":{"minPayPct":5,"newField":1}}', FP.normalizeCreditWalletMeta),
    (err) => err.code === 'MK_SETTING_NEWER');
  // Patch lama dari antrean dengan id cadangan diabaikan, prototype utuh.
  const next = FP.applyCreditMetaPatches({ w1: { minPayPct: 5 } }, [{ walletId: '__proto__', entry: { minPayPct: 9 } }]);
  assert.deepEqual(JSON.parse(JSON.stringify(next)), { w1: { minPayPct: 5 } });
  assert.equal(Object.getPrototypeOf(next), Object.prototype);
  const groups = FP.applyArisanPatches({}, [{ groupId: 'constructor', group: arisanGroup, baseHash: null }]);
  assert.deepEqual(Object.keys(groups), []);
  assert.equal(groups.constructor, Object, 'constructor bawaan tidak tertimpa');
});

/* ---------- C2: minimal bayar per mata uang ---------- */
const K = require('../web/ui-kredit.js');
test('C2: minimal bayar dompet USD mempertahankan sen; IDR tetap', () => {
  assert.equal(K.minimumPayment(12.4, { minPayAmount: 25 }, 'USD').amount, 12.4, 'tagihan $12.40 < minimum $25');
  assert.equal(K.minimumPayment(12.4, { minPayPct: 10 }, 'USD').amount, 1.24);
  assert.equal(K.minimumPayment(12.41, { minPayPct: 10 }, 'USD').amount, 1.25, 'persen dibulatkan ke atas pada sen');
  assert.equal(K.minimumPayment(100.1, { minPayPct: 5, minPayAmount: 2.5 }, 'USD').fixedPart, 2.5);
  assert.equal(K.minimumPayment(333333, { minPayPct: 5 }).amount, 16667, 'IDR tanpa mata uang = perilaku lama');
  assert.equal(K.minimumPayment(333333, { minPayPct: 5 }, 'IDR').amount, 16667);
  assert.equal(K.minimumPayment(1000000, { minPayPct: 10, minPayAmount: 150000 }, 'IDR').amount, 150000);
  assert.equal(K.minimumPayment(500000, {}, 'USD').amount, null);
  const src = read('web/ui-kredit.js');
  assert.match(src, /minPay: minimumPayment\(summary\.usedAmount, meta, core\.walletCurrency\(w\)\)/);
  assert.match(src, /minimumPayment\(row\.bill, \{[^}]*\}, cur\)/);
});

test('C2 sisa: nominal minimal bayar tersimpan tidak kehilangan sen', () => {
  const meta = (amount) => FP.normalizeCreditWalletMeta({ w1: { minPayAmount: amount } }, { strict: true }).map.w1.minPayAmount;
  assert.equal(meta(12.5), 12.5, '$12.50 tetap 12.5, bukan 13');
  assert.equal(meta(0.4), 0.4, 'di bawah satu dolar tidak menjadi 0');
  assert.equal(meta(25.999), 26, 'dibulatkan ke sen');
  assert.equal(meta(150000), 150000, 'rupiah utuh tidak berubah');
  assert.equal(K.minimumPayment(40, { minPayAmount: meta(12.5) }, 'USD').amount, 12.5);
  assert.equal(K.roundToCurrency(12.345, 'USD'), 12.35);
  assert.equal(K.roundToCurrency(50000.5, 'IDR'), 50001);
  assert.equal(K.roundToCurrency(99.5, 'JPY'), 100);
  assert.ok(Number.isNaN(K.roundToCurrency('x', 'USD')));
  const src = read('web/ui-kredit.js');
  assert.match(src, /entry\.minPayAmount = roundToCurrency\(/, 'simpan dibulatkan per mata uang dompet');
  assert.match(src, /id="kr-min-amt"[^>]*data-currency-decimal="\$\{amtDecimal \? '1' : ''\}"/, 'input valas menerima koma desimal');
  assert.doesNotMatch(src, /entry\.minPayAmount = Math\.round\(/);
});

/* ---------- C6: notifikasi jatuh tempo saat nominal disembunyikan ---------- */
async function scheduledBills(hidden) {
  const scheduled = [];
  const sandbox = {
    console,
    localStorage: makeStorage({ mk_native_notif_enabled: '1', hideNominal: hidden ? '1' : '0' }),
    Capacitor: {
      isNativePlatform: () => true, getPlatform: () => 'android',
      Plugins: { LocalNotifications: {
        checkPermissions: async () => ({ display: 'granted' }),
        cancel: async () => {},
        schedule: async (o) => { scheduled.push(...o.notifications); }
      } }
    },
    document: { addEventListener() {} },
    addEventListener() {},
    t: (k) => dict.id[k] || k
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(bridgeJs, sandbox);
  sandbox.hideNominal = hidden;
  await sandbox.syncNativeBillReminders([{ kategori: 'Listrik', nominal: 450000 }]);
  return scheduled;
}

test('C6: notifikasi jatuh tempo generik saat sembunyikan nominal aktif', async () => {
  const shown = await scheduledBills(false);
  assert.equal(shown.length, 1);
  assert.match(shown[0].title, /Listrik/);
  assert.match(shown[0].body, /450\.000/);
  const hidden = await scheduledBills(true);
  assert.equal(hidden.length, 1);
  assert.equal(hidden[0].title, 'Tagihan rutin jatuh tempo');
  assert.equal(hidden[0].body, 'Buka MyKeuGuech untuk melihat dan mencatatnya.');
  assert.doesNotMatch(hidden[0].title + hidden[0].body, /Listrik|450/);
});

/* ---------- Q-21: jatuh tempo utang yang diarsipkan ---------- */
const core = require('../web/finance-analysis-core.js');
const JT = require('../web/ui-jatuh-tempo.js');

test('Q-21: pembaca jatuh tempo menyaring entitas yang sudah diarsipkan', () => {
  const base = {
    core, today: '2026-12-30', recurring: [], wallets: [],
    debtDueDates: { 'UtangApp::Kredivo': '2027-01-02', 'UtangPerson::Budi': '2027-01-01', 'Piutang::Sari': '2027-01-01' }
  };
  const tx = (kategori) => ({ tanggal: '2026-12-01', tipe: 'Pemasukan', nominal: 1000, kategori });
  const all = JT.computeDueItems(Object.assign({}, base, { transactions: [] })).map((i) => i.refId).sort();
  assert.deepEqual(all, ['Piutang::Sari', 'UtangApp::Kredivo', 'UtangPerson::Budi']);
  const items = JT.computeDueItems(Object.assign({}, base, { transactions: [
    tx('Utang#A: Kredivo'), tx('Piutang#P: Sari'), tx('Piutang - Sari'), tx('UtangPerson - Budi')
  ] })).map((i) => i.refId).sort();
  assert.deepEqual(items, ['Piutang::Sari', 'UtangPerson::Budi'], 'Kredivo diarsipkan; Sari masih punya transaksi aktif');
  assert.match(read('web/ui-jatuh-tempo.js'), /transactions: db\.transactions \|\| \[\]/);
});

function debtSandbox(extra) {
  const calls = [];
  const ctx = Object.assign({
    __mkAuthUserId: 'a', t: (k) => k, getSwalClass: () => '', formatRupiah: String, escapeHtmlJS: String,
    FinanceAnalysisCore: core,
    Swal: { fire: async () => ({ isConfirmed: true }), close() {} },
    refreshFromServer: async () => {},
    callServer: async (fn, ...args) => {
      calls.push([fn, ...JSON.parse(JSON.stringify(args))]);
      if (fn === 'api_saveDebtDueDates') return { debtDueDates: args[0] };
      return {};
    }
  }, extra || {});
  vm.runInNewContext(read('web/ui-debts.js'), ctx);
  return { ctx, calls };
}

test('Q-21: arsip sukses menghapus kunci debtDueDates entitas itu saja', async () => {
  const DB = {
    wallets: [], entities: { UtangApp: ['Kredivo'] },
    transactions: [{ id: 't1', version: 2, tipe: 'Pemasukan', tanggal: '2026-12-12', kategori: 'UtangApp - Kredivo', nominal: 100, currency: 'IDR' }],
    debtDueDates: { 'UtangApp::Kredivo': '2027-01-02', 'UtangPerson::Budi': '2027-01-05' }
  };
  const { ctx, calls } = debtSandbox({ DB });
  await ctx.manageDebtEntity('delete', 'UtangApp', 'Kredivo');
  assert.deepEqual(calls.map((c) => c[0]), ['api_archiveDebt', 'api_saveDebtDueDates']);
  assert.deepEqual(calls[1][1], { 'UtangPerson::Budi': '2027-01-05' });
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.DB.debtDueDates)), { 'UtangPerson::Budi': '2027-01-05' });
});

test('Q-21: arsip gagal atau tanpa tanggal tempo tidak menulis debtDueDates', async () => {
  const mk = () => ({
    wallets: [], entities: { UtangApp: ['Kredivo'] },
    transactions: [{ id: 't1', version: 2, tipe: 'Pemasukan', tanggal: '2026-12-12', kategori: 'UtangApp - Kredivo', nominal: 100, currency: 'IDR' }],
    debtDueDates: { 'UtangPerson::Budi': '2027-01-05' }
  });
  const ok = debtSandbox({ DB: mk() });
  await ok.ctx.manageDebtEntity('delete', 'UtangApp', 'Kredivo');
  assert.deepEqual(ok.calls.map((c) => c[0]), ['api_archiveDebt']);
  const failing = debtSandbox({ DB: Object.assign(mk(), { debtDueDates: { 'UtangApp::Kredivo': '2027-01-02' } }) });
  failing.ctx.callServer = async (fn) => { failing.calls.push([fn]); throw new Error('versi'); };
  await failing.ctx.manageDebtEntity('delete', 'UtangApp', 'Kredivo');
  assert.deepEqual(failing.calls.map((c) => c[0]), ['api_archiveDebt']);
  assert.deepEqual(Object.keys(failing.ctx.DB.debtDueDates), ['UtangApp::Kredivo']);
});

/* ---------- Q-23: satu predikat arsip, Dashboard gagal tertutup ---------- */
test('Q-23: isArchivedDebtCategory satu sumber dan dipakai semua modul web', () => {
  assert.equal(core.isArchivedDebtCategory('Utang#A: Kredivo'), true);
  assert.equal(core.isArchivedDebtCategory('Utang#U: Budi'), true);
  assert.equal(core.isArchivedDebtCategory('Piutang#P: Sari'), true);
  assert.equal(core.isArchivedDebtCategory('Utang#P: Sari'), false);
  assert.equal(core.isArchivedDebtCategory('UtangApp - Kredivo'), false);
  assert.equal(core.isArchivedDebtCategory(null), false);
  assert.deepEqual(core.parseArchivedDebtCategory('Utang#U: Budi Santoso'), { group: 'UtangPerson', name: 'Budi Santoso' });
  assert.equal(core.parseArchivedDebtCategory('Utang - Budi'), null);
  const copies = fs.readdirSync('web').filter((f) => f.endsWith('.js') && f !== 'finance-analysis-core.js')
    .filter((f) => /Utang#\(?\[AU\]|Utang#\(\[AU\]\)/.test(read('web/' + f)));
  assert.deepEqual(copies, [], 'regex arsip tidak disalin');
  for (const f of ['web/ui-debts.js', 'web/ui-lampiran-spt.js']) {
    assert.match(read(f), /isArchivedDebtCategory|parseArchivedDebtCategory/, f);
  }
});

test('Q-23: tanpa FinanceAnalysisCore Dashboard menampilkan — bukan angka hitung manual', () => {
  const els = new Map(['dash-saldo-aktif', 'dash-hutang', 'dash-piutang', 'dash-total-aset', 'dash-total-investasi']
    .map((id) => [id, { id, innerText: 'Rp 0', title: '', dataset: {}, classList: { toggle() {}, remove() {}, add() {} }, setAttribute(k, v) { this[k] = v; } }]));
  const DB = {
    currentPeriod: '2026-12', assets: [{ value: 1000 }], wallets: [],
    transactions: [{ tipe: 'Pemasukan', kategori: 'Gaji', nominal: 5000, tanggal: '2026-12-01', currency: 'USD' }]
  };
  const ctx = {
    DB, console, t: (k) => k,
    document: { getElementById: (id) => els.get(id) || null, querySelectorAll: () => [] },
    FinanceAnalysis: { shiftPeriod: () => '2026-11' },
    formatRupiah: (v) => 'Rp ' + v, getPeriodLabel: () => 'Desember 2026', renderAssets() {}, isInPeriod: () => false
  };
  vm.runInNewContext(read('web/ui-dashboard.js'), ctx);
  ctx.renderDashboard();
  assert.equal(els.get('dash-saldo-aktif').innerText, '—', 'dulu Rp 5000 (USD ikut dihitung)');
  assert.equal(els.get('dash-hutang').innerText, '—');
  assert.equal(els.get('dash-piutang').innerText, '—');
  assert.equal(els.get('dash-total-aset').innerText, '—');
  assert.equal(els.get('dash-total-investasi').innerText, 'Rp 1000', 'aset tetap dari DB.assets');
});

/* ---------- Q-24: Lampiran SPT mengecualikan arsip ---------- */
test('Q-24: Lampiran SPT tidak memasukkan utang/piutang yang diarsipkan', () => {
  const SPT = require('../web/ui-lampiran-spt.js');
  const tx = (kategori, nominal, tipe) => ({ tanggal: '2026-03-01', tipe: tipe || 'Pemasukan', kategori, nominal, currency: 'IDR' });
  const res = SPT.debtBalancesAsOf([
    tx('Utang#U: Budi', 500000), tx('Utang#A: Kredivo', 700000), tx('Piutang#P: Sari', 90000, 'Pengeluaran'),
    tx('Utang Lain', 200000), tx('UtangPerson - Sari', 300000)
  ], { UtangPerson: ['Sari'] }, [], '2026-12-31', core);
  assert.deepEqual(res.UtangPerson.map((e) => [e.name, e.balance]), [['Sari', 300000]]);
  assert.deepEqual(res.other.map((e) => [e.name, e.balance]), [['Utang Lain', 200000]], 'arsip tidak masuk "lainnya"');
  assert.deepEqual(res.Piutang, []);
  assert.deepEqual(res.UtangApp, []);
});

/* ---------- Q-27: evaluasi bulanan ---------- */
test('Q-27: kenaikan terbesar hanya bila periode lalu punya pengeluaran', () => {
  const row = (nominal, kategori, tanggal, tipe) => ({ tanggal, nominal, kategori, tipe: tipe || 'Pengeluaran' });
  const onlyIncomeBefore = core.reviewTotals({ currentPeriod: '2026-12', payrollDay: 1, transactions: [
    row(1000, 'Gaji', '2026-11-03', 'Pemasukan'), row(400, 'Makan', '2026-12-03')
  ] });
  assert.equal(onlyIncomeBefore.previous, 0);
  assert.equal(onlyIncomeBefore.rise, null, 'dulu "naik 400" padahal bulan lalu tanpa pengeluaran');
  const withExpense = core.reviewTotals({ currentPeriod: '2026-12', payrollDay: 1, transactions: [
    row(100, 'Makan', '2026-11-03'), row(400, 'Makan', '2026-12-03')
  ] });
  assert.deepEqual(JSON.parse(JSON.stringify(withExpense.rise)), { name: 'Makan', delta: 300 });
  assert.match(dict.id['review.goal_months'], /periode berjalan/);
  assert.match(dict.en['review.goal_months'], /current period/);
});

/* ---------- Q-28: kalimat evaluasi satu kunci berplaceholder ---------- */
test('Q-28: kalimat evaluasi memakai placeholder, EN tunggal/jamak, error dilaporkan', () => {
  for (const lang of ['id', 'en']) {
    assert.match(dict[lang]['review.largest_increase'], /\{name\}.*\{amount\}/);
    assert.match(dict[lang]['review.save'], /\{name\}.*\{amount\}.*\{saving\}/);
    assert.match(dict[lang]['review.goal_months'], /^\{goal\} · ≈ \{months\} /);
    assert.doesNotMatch(dict[lang]['review.save'], /^\s|\s$/, 'tanpa potongan berspasi');
  }
  assert.match(dict.en['review.goal_month_one'], /≈ 1 month if/);
  assert.match(dict.en['review.goal_months'], /\{months\} months if/);
  const budget = read('web/ui-budget.js');
  const draw = budget.slice(budget.indexOf('function renderCashReview'), budget.indexOf('function renderBudgeting'));
  assert.doesNotMatch(draw, /t\('review\.(save|largest_increase|goal_months)'\)\s*\+|\+\s*t\('review\.(save|goal_months)'\)/);
  assert.match(draw, /r\.months === 1 \? 'review\.goal_month_one' : 'review\.goal_months'/);
  assert.match(draw, /reporter\.capture\('error'/);
  assert.doesNotMatch(draw, /catch \(_\) \{\n\s*result\.textContent/);
});

/* ---------- Q-29: id notifikasi lokal satu sumber ---------- */
test('Q-29: id/kunci notifikasi hanya didefinisikan di error-messages.js', () => {
  const EM = require('../web/error-messages.js');
  assert.deepEqual(JSON.parse(JSON.stringify(EM.MK_LOCAL_NOTIFICATIONS)), {
    dueSoonBaseId: 2201, dueSoonMax: 20, dueSoonEnabledKey: 'mk_due_soon_notif_v1',
    dueSoonSigKey: 'mk_due_soon_notif_sig_v1', reviewReminderId: 339019
  });
  assert.equal(JT.NOTIF_BASE_ID, 2201);
  assert.equal(JT.NOTIF_MAX, 20);
  for (const f of ['web/supabase-auth.js', 'web/ui-jatuh-tempo.js', 'web/ui-budget.js']) {
    const src = read(f);
    assert.doesNotMatch(src, /\b2201\b|\b339019\b|'mk_due_soon_notif(_sig)?_v1'/, f + ' menyalin id/kunci');
  }
});

test('Q-29: logout membatalkan H-3 dan pengingat evaluasi milik akun', async () => {
  const cancelled = [];
  const ctx = loadAuthForLogout('pemilik-a');
  ctx.sandbox.MK_LOCAL_NOTIFICATIONS = require('../web/error-messages.js').MK_LOCAL_NOTIFICATIONS;
  ctx.sandbox.Capacitor = { Plugins: { LocalNotifications: { cancel: async (o) => { cancelled.push(...o.notifications.map((n) => n.id)); } } } };
  ctx.sandbox.localStorage.setItem('mk_due_soon_notif_sig_v1:pemilik-a', 'sig');
  await ctx.sandbox.logout();
  await ctx.sandbox.__mkDueQueue;
  assert.equal(cancelled.length, 21);
  assert.equal(cancelled[0], 2201);
  assert.equal(cancelled[19], 2220);
  assert.ok(cancelled.includes(339019), 'pengingat evaluasi ikut dibatalkan');
  assert.equal(ctx.sandbox.localStorage.getItem('mk_due_soon_notif_sig_v1:pemilik-a'), null);
});

/* ---------- Mode privat bot Telegram (hanya lewat aplikasi) ---------- */
function remindersSandbox(initial) {
  const calls = [];
  const swal = [];
  const els = { reminderSettingsPanel: { innerHTML: '' } };
  const ctx = {
    console, Promise, Date,
    DB: { reminderSettings: {}, zakatSettings: {}, telegramPrivatePanel: initial },
    __mkAuthUserId: 'u1',
    t: (k) => dict.id[k] || k,
    escapeHtmlJS: (s) => String(s),
    renderHtml: (el, html) => { el.innerHTML = html; },
    mkActionAttrs: (a, args) => 'data-action="' + a + '" data-args=\'' + JSON.stringify(args || []) + '\'',
    getSwalClass: () => '',
    document: { getElementById: (id) => els[id] || null },
    Swal: { fire: async (o) => { swal.push(o); return { isConfirmed: ctx.confirm !== false }; } },
    callServer: async (fn, ...args) => {
      calls.push([fn, ...args]);
      if (fn === 'api_getTelegramBotStatus') return { connected: ctx.connected !== false, bot_username: 'mk_bot' };
      if (fn === 'api_saveTelegramPrivatePanel') return { telegramPrivatePanel: args[0] };
      return {};
    }
  };
  ctx.window = ctx;
  vm.runInNewContext(read('web/ui-reminders.js'), ctx);
  return { ctx, calls, swal, els };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

test('Telegram privat: baris hanya tampil bila bot terhubung', async () => {
  const off = remindersSandbox(true);
  off.ctx.connected = false;
  off.ctx.renderReminderSettings();
  await flush();
  assert.doesNotMatch(off.els.reminderSettingsPanel.innerHTML, /telegramPrivatePanelRow/);
  const on = remindersSandbox(true);
  on.ctx.renderReminderSettings();
  await flush();
  const html = on.els.reminderSettingsPanel.innerHTML;
  assert.match(html, /id="telegramPrivatePanelRow"/);
  assert.match(html, /data-action="toggleTelegramPrivatePanel"[^>]*aria-checked="true"/);
  assert.match(html, /Ringkasan dan pengingat terjadwal tetap dikirim/);
});

test('Telegram privat: menyalakan menulis true, mematikan perlu konfirmasi lalu false', async () => {
  const s = remindersSandbox(false);
  s.ctx.renderReminderSettings();
  await flush();
  await s.ctx.toggleTelegramPrivatePanel();
  assert.deepEqual(s.calls.filter((c) => c[0] === 'api_saveTelegramPrivatePanel'), [['api_saveTelegramPrivatePanel', true]]);
  assert.equal(s.swal.length, 0, 'menyalakan tanpa dialog');
  assert.equal(s.ctx.DB.telegramPrivatePanel, true);
  s.ctx.confirm = false;
  await s.ctx.toggleTelegramPrivatePanel();
  assert.equal(s.swal.length, 1, 'mematikan memakai dialog konfirmasi');
  assert.equal(s.ctx.DB.telegramPrivatePanel, true, 'batal = tetap aktif');
  s.ctx.confirm = true;
  await s.ctx.toggleTelegramPrivatePanel();
  assert.deepEqual(s.calls.filter((c) => c[0] === 'api_saveTelegramPrivatePanel').map((c) => c[1]), [true, false]);
  assert.equal(s.ctx.DB.telegramPrivatePanel, false);
});

test('Telegram privat: kunci setting telegramPrivatePanel bernilai 1/0, teks ID/EN ada', () => {
  const admin = read('web/supabase-admin.js');
  assert.match(admin, /async api_saveTelegramPrivatePanel\(on\) \{\n\s*if \(on !== true && on !== false\) throw/);
  assert.match(admin, /await setSetting\('telegramPrivatePanel', on \? '1' : '0'\);/);
  assert.match(read('web/supabase-core.js'), /telegramPrivatePanel: settings\.telegramPrivatePanel === '1'/);
  assert.match(read('web/supabase-api.js'), /api_saveTelegramPrivatePanel: \(on\) =>/);
  assert.match(read('web/lazy-modules.js'), /toggleTelegramPrivatePanel: 'ui-reminders\.js'/);
  assert.equal(dict.id['telegram.private_mode'], 'Mode privat bot Telegram');
  assert.equal(dict.en['telegram.private_mode'], 'Telegram bot private mode');
  assert.equal(dict.id['telegram.private_mode_sub'], 'Saat aktif, bot tidak menampilkan nominal di balasan chat. Ringkasan dan pengingat terjadwal tetap dikirim.');
  assert.match(dict.en['telegram.private_mode_sub'], /Scheduled summaries and reminders are still sent/);
  assert.match(shellJs, /botLaunchView\(\) === 'settings'[\s\S]{0,200}settings-integrations/);
});

/* ---------- K2: bahasa ke settings server + notifikasi dormancy ---------- */
function i18nSandbox(extra) {
  const m = i18nHtml.match(/<script>([\s\S]*?)<\/script>/);
  const store = new Map([['lang', 'id']]);
  const ctx = Object.assign({
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) },
    document: { addEventListener() {}, querySelectorAll: () => [], documentElement: {}, head: null, createElement: () => ({}) }
  }, extra || {});
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(m[1] + '\n;this.setLang = setLang;', ctx);
  return ctx;
}

test('K2: setLang meneruskan bahasa ke persistLangSetting tanpa menunggu', async () => {
  const seen = [];
  const ctx = i18nSandbox({ persistLangSetting: (lang) => { seen.push(lang); return new Promise(() => {}); } });
  await ctx.setLang('en');
  await ctx.setLang('id');
  await ctx.setLang('xx');
  assert.deepEqual(seen, ['en', 'id']);
});

function authForLang(extra) {
  const calls = [];
  const reported = [];
  const sandbox = {
    console, setTimeout, clearTimeout, setInterval: () => 0,
    localStorage: makeStorage({ lang: 'id' }), sessionStorage: makeStorage({}),
    navigator: { onLine: true }, location: { reload() {} },
    document: { documentElement: { classList: { contains: () => false } }, addEventListener() {}, getElementById: () => null },
    __mkClientErrorReporter: { capture: (...a) => reported.push(a) },
    callServer: async (fn, ...args) => { calls.push([fn, ...args]); if (sandbox.failWrite) throw new Error('offline'); return { lang: args[0] }; }
  };
  Object.assign(sandbox, extra || {});
  sandbox.window = sandbox;
  sandbox.__mkSb = { sb: { auth: {} }, fail: (e) => { if (e) throw e; }, resolveReady() {}, showCoreNotice: async () => {} };
  sandbox.__mkFeat = {};
  vm.runInNewContext(authJs, sandbox);
  return { sandbox, calls, reported };
}

test('K2: persistLangSetting menulis setting lang; gagal tulis dilaporkan, tidak melempar', async () => {
  const a = authForLang();
  a.sandbox.__mkAuthUserId = 'u1';
  assert.equal(await a.sandbox.persistLangSetting('en'), true);
  assert.deepEqual(a.calls, [['api_saveLangSetting', 'en']]);
  a.sandbox.failWrite = true;
  assert.equal(await a.sandbox.persistLangSetting('id'), false);
  assert.equal(a.reported.length, 1);
  assert.match(a.reported[0][1], /lang setting/);
  const anon = authForLang();
  anon.sandbox.__mkAuthUserId = '';
  assert.equal(await anon.sandbox.persistLangSetting('en'), false, 'belum masuk: tidak ada tulis');
  const demo = authForLang({ __mkDemoMode: true });
  demo.sandbox.__mkAuthUserId = 'u1';
  assert.equal(await demo.sandbox.persistLangSetting('en'), false);
  assert.deepEqual(anon.calls.concat(demo.calls), []);
  const admin = read('web/supabase-admin.js');
  assert.match(admin, /async api_saveLangSetting\(lang\) \{\n\s*if \(lang !== 'id' && lang !== 'en'\) throw[^\n]*\n\s*await setSetting\('lang', lang\);/);
  assert.match(read('web/supabase-core.js'), /langSetting: settings\.lang === 'en' \|\| settings\.lang === 'id' \? settings\.lang : ''/);
  assert.match(shellJs, /data\.langSetting === '' && typeof root\.persistLangSetting === 'function'/, 'login pertama menyimpan bahasa bila belum ada');
});

test('K2: notifikasi admin dari advance_dormancy diterjemahkan sesuai type', () => {
  for (const lang of ['id', 'en']) {
    const ctx = {
      console, currentLang: lang, t: (k) => dict[lang][k] || k,
      escapeHtmlJS: (s) => String(s), maskEmailsInText: (s) => String(s), document: { getElementById: () => null }
    };
    ctx.window = ctx;
    vm.runInNewContext(adminJs, ctx);
    const html = ctx.__mkFeat.adminActivity.buildAdminNotificationHtml({
      id: 'n1', type: 'deletion_warning', title: 'Peringatan terakhir', read_at: null, created_at: '2026-12-30T00:00:00Z',
      body: 'Penghapusan permanen paling cepat besok pukul 02.00 WIB. / Permanent deletion may start tomorrow at 02:00 WIB.'
    });
    if (lang === 'en') {
      assert.match(html, />Final warning</);
      assert.match(html, /Permanent deletion may start tomorrow/);
      assert.doesNotMatch(html, /Penghapusan permanen/);
    } else {
      assert.match(html, />Peringatan terakhir</);
      assert.match(html, /Penghapusan permanen paling cepat besok pukul 02\.00 WIB\./);
      assert.doesNotMatch(html, /Permanent deletion/);
    }
    const other = ctx.__mkFeat.adminActivity.buildAdminNotificationHtml({ id: 'n2', type: 'unsuspend_request', title: 'Judul / asli', body: 'a / b', read_at: 'x' });
    assert.match(other, /Judul \/ asli/);
    assert.match(other, /a \/ b/, 'type lain tidak dipotong');
  }
  for (const k of ['adm.notif_title_final_warning', 'adm.notif_title_suspended', 'adm.notif_title_reminder']) {
    assert.ok(dict.id[k] && dict.en[k], k);
  }
});

test('G8b bahasa aktif tidak menggambar ulang layar dan masih bisa mencoba sinkronisasi', async () => {
  let paints = 0;
  let saves = 0;
  const ctx = i18nSandbox({ isDataReady: true, renderAll: () => { paints++; }, persistLangSetting: () => { saves++; } });
  await ctx.setLang('id');
  assert.equal(paints, 1);
  assert.equal(await ctx.setLang('id'), true);
  assert.equal(paints, 1);
  assert.equal(saves, 2);
});
