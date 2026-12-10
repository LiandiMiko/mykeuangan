// Langkah 8 gelombang "Catat Cepat + Dipercaya" (10 Des 2026):
// instrumentasi aktivasi anonim (F7) + tambal E2E backup-restore.
// Mengunci pagar anonim: payload hanya nama langkah + anon key
// publik (tanpa JWT sesi/cookie/identitas/isi keuangan), allowlist
// langkah di klien DAN migrasi, opt-out menghentikan + tidak
// retroaktif, maks 1x per perangkat, demo tidak mengirim,
// baseline diam pengguna lama, RLS/grant migrasi (klien tidak
// membaca baris mentah, baca agregat admin saja), panel admin,
// teks Privasi/Syarat selaras bentuk akhir, dan dedup restore
// aset 'emas' huruf kecil (akar E2E gagal sejak langkah 5/6).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = (p) => fs.readFileSync(p, 'utf8');
const Backup = require('../web/finance-analysis-backup.js');

const CFG = { SUPABASE_URL: 'https://contoh.supabase.co', SUPABASE_ANON_KEY: 'anon-key-publik' };

function loadActivation(initialStorage) {
  const map = new Map(Object.entries(initialStorage || {}));
  const localStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
  const sandbox = {
    console, setTimeout, clearTimeout, JSON, Set, Map, Promise,
    localStorage,
    APP_CONFIG: CFG,
    escapeHtmlJS: (s) => String(s),
    mkActionAttrs: (a) => `data-action="${a}"`
    // document sengaja tidak ada: app_open otomatis tidak jalan di tes
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-activation.js'), sandbox);
  return { api: sandbox.mkActivation, map };
}
function okFetch(calls) {
  return async (url, init) => { calls.push({ url, init }); return { ok: true }; };
}

test('allowlist: tepat 8 langkah, langkah asing ditolak klien', async () => {
  const { api } = loadActivation();
  assert.deepEqual([...api.ACTIVATION_STEPS], [
    'app_open', 'demo_start', 'signup_done', 'first_wallet',
    'first_transaction', 'activated', 'first_template_use',
    'telegram_connected'
  ]);
  const calls = [];
  assert.equal(await api.countActivationStep('email_bocor', { fetchFn: okFetch(calls), cfg: CFG }), 'unknown-step');
  assert.equal(api.buildActivationRequest('user_id', CFG), null);
  assert.equal(calls.length, 0);
});

test('payload tanpa identitas: hanya p_step, anon key, tanpa cookie', async () => {
  const { api } = loadActivation();
  const req = api.buildActivationRequest('first_transaction', CFG);
  assert.equal(req.url, 'https://contoh.supabase.co/rest/v1/rpc/count_activation_step');
  assert.deepEqual(JSON.parse(req.init.body), { p_step: 'first_transaction' });
  assert.equal(req.init.headers.apikey, 'anon-key-publik');
  assert.equal(req.init.headers.Authorization, 'Bearer anon-key-publik');
  assert.equal(req.init.credentials, 'omit');
  assert.equal(req.init.referrerPolicy, 'no-referrer');
  const wire = JSON.stringify(req);
  for (const bocor of ['user_id', 'email', 'nominal', 'kategori', 'keterangan', 'device', 'fingerprint', 'access_token']) {
    assert.ok(!wire.includes(bocor), `payload tidak boleh memuat ${bocor}`);
  }
  // Konfigurasi placeholder/rusak: tidak mengirim apa pun.
  assert.equal(api.buildActivationRequest('app_open', { SUPABASE_URL: 'https://GANTI-PROJECT-REF.supabase.co', SUPABASE_ANON_KEY: 'x' }), null);
  assert.equal(api.buildActivationRequest('app_open', null), null);
});

test('maks 1x per perangkat; gagal kirim tidak menandai', async () => {
  const { api } = loadActivation();
  const calls = [];
  assert.equal(await api.countActivationStep('app_open', { fetchFn: okFetch(calls), cfg: CFG }), 'sent');
  assert.equal(await api.countActivationStep('app_open', { fetchFn: okFetch(calls), cfg: CFG }), 'already-counted');
  assert.equal(calls.length, 1);

  const gagal = loadActivation();
  const failFetch = async () => ({ ok: false, status: 404 });
  assert.equal(await gagal.api.countActivationStep('app_open', { fetchFn: failFetch, cfg: CFG }), 'send-failed');
  const calls2 = [];
  assert.equal(await gagal.api.countActivationStep('app_open', { fetchFn: okFetch(calls2), cfg: CFG }), 'sent',
    'sesudah gagal (mis. migrasi belum terpasang) kunjungan berikut mencoba lagi');
});

test('opt-out menghentikan sepenuhnya dan tidak retroaktif', async () => {
  const { api } = loadActivation();
  const calls = [];
  api.setOptedOut(true);
  assert.equal(api.isOptedOut(), true);
  assert.equal(await api.countActivationStep('signup_done', { fetchFn: okFetch(calls), cfg: CFG }), 'opted-out');
  assert.equal(calls.length, 0);
  api.setOptedOut(false);
  assert.equal(await api.countActivationStep('signup_done', { fetchFn: okFetch(calls), cfg: CFG }), 'already-counted',
    'langkah yang lewat selama mati tidak dikirim belakangan');
  assert.equal(calls.length, 0);
  assert.equal(await api.countActivationStep('first_wallet', { fetchFn: okFetch(calls), cfg: CFG }), 'sent');
});

test('demo tidak mengirim dari dalam demo', async () => {
  const { api } = loadActivation();
  const calls = [];
  assert.equal(await api.countActivationStep('first_transaction', { fetchFn: okFetch(calls), cfg: CFG, demo: true }), 'demo');
  assert.deepEqual([...api.observeActivationData(
    { wallets: [{ openingBalance: 1 }], transactions: [{}] },
    { fetchFn: okFetch(calls), cfg: CFG, demo: true })], []);
  assert.equal(api.observeTelegramConnected(true, { demo: true }), 'demo');
  assert.equal(calls.length, 0);
});

test('baseline diam pengguna lama; transisi baru pengguna baru terhitung', async () => {
  const lama = loadActivation();
  const callsLama = [];
  const dataLama = { wallets: [{ openingBalance: 500000 }], transactions: [{ id: 'x' }] };
  assert.deepEqual([...lama.api.observeActivationData(dataLama, { fetchFn: okFetch(callsLama), cfg: CFG })], []);
  assert.equal(callsLama.length, 0, 'pengguna lama tidak terhitung sebagai aktivasi baru');

  const baru = loadActivation();
  const calls = [];
  assert.deepEqual([...baru.api.observeActivationData({ wallets: [], transactions: [] },
    { fetchFn: okFetch(calls), cfg: CFG })], [], 'observasi pertama akun kosong = baseline');
  const fresh = baru.api.observeActivationData(
    { wallets: [{ openingBalance: 0 }], transactions: [] },
    { fetchFn: okFetch(calls), cfg: CFG });
  assert.deepEqual([...fresh], ['first_wallet']);
  const fresh2 = baru.api.observeActivationData(
    { wallets: [{ openingBalance: 100000 }], transactions: [{ id: 't1' }] },
    { fetchFn: okFetch(calls), cfg: CFG });
  assert.deepEqual([...fresh2].sort(), ['activated', 'first_transaction']);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(calls.map((c) => JSON.parse(c.init.body).p_step).sort(),
    ['activated', 'first_transaction', 'first_wallet']);
});

test('definisi aktivasi: transaksi + dompet bersaldo awal >0', () => {
  const { api } = loadActivation();
  assert.deepEqual([...api.satisfiedDataSteps({ wallets: [{ openingBalance: 0 }], transactions: [{}] })],
    ['first_wallet', 'first_transaction'], 'saldo awal 0 belum aktivasi');
  assert.ok(api.satisfiedDataSteps({ wallets: [{ openingBalance: 1 }], transactions: [{}] }).includes('activated'));
  assert.deepEqual([...api.satisfiedDataSteps(null)], []);
});

test('telegram: baseline diam, transisi terhubung terhitung 1x', async () => {
  const { api } = loadActivation();
  const calls = [];
  assert.equal(api.observeTelegramConnected(true, { fetchFn: okFetch(calls), cfg: CFG }), 'baseline');
  assert.equal(calls.length, 0, 'sudah terhubung sebelum fitur ada = tidak terhitung');

  const baru = loadActivation();
  assert.equal(baru.api.observeTelegramConnected(false, { fetchFn: okFetch(calls), cfg: CFG }), 'baseline');
  assert.equal(baru.api.observeTelegramConnected(true, { fetchFn: okFetch(calls), cfg: CFG }), 'counted');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls.length, 1);
  assert.equal(JSON.parse(calls[0].init.body).p_step, 'telegram_connected');
});

test('migrasi: tabel agregat tanpa identitas, RLS, grant minimal', () => {
  const sql = read('supabase/migrations/20261210030000_activation_counts.sql');
  assert.match(sql, /create table if not exists public\.activation_counts/);
  assert.match(sql, /primary key \(day, step\)/);
  for (const kolom of ['user_id', 'email', 'ip_address', 'device_id', 'fingerprint', 'nominal', 'kategori']) {
    assert.ok(!new RegExp(`^\\s+${kolom}\\s`, 'm').test(sql), `tabel tidak boleh punya kolom ${kolom}`);
  }
  for (const step of ['app_open', 'demo_start', 'signup_done', 'first_wallet',
    'first_transaction', 'activated', 'first_template_use', 'telegram_connected']) {
    assert.ok(sql.includes(`'${step}'`), `allowlist migrasi memuat ${step}`);
  }
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on table public\.activation_counts from public, anon, authenticated/);
  assert.match(sql, /grant execute on function public\.count_activation_step\(text\)\s*\n?\s*to anon/);
  assert.match(sql, /revoke all on function public\.count_activation_step\(text\)\s*\n?\s*from public, authenticated/);
  assert.match(sql, /security definer/);
  assert.match(sql, /Asia\/Jakarta/, 'hari ditentukan server WIB');
  assert.match(sql, /count < 10000/, 'plafon anti-inflasi');
  assert.match(sql, /day < v_day - 400/, 'retensi agregat ~400 hari');
  // Baca agregat admin saja.
  assert.match(sql, /get_activation_funnel/);
  assert.match(sql, /if not public\.is_admin\(\) then/);
  assert.match(sql, /revoke all on function public\.get_activation_funnel\(int\)\s*\n?\s*from public, anon/);
  assert.match(sql, /grant execute on function public\.get_activation_funnel\(int\)\s*\n?\s*to authenticated/);
});

test('wiring: hook demo/daftar/template/bot/observasi + sakelar + admin', () => {
  assert.match(read('web/supabase-auth.js'), /countActivationStep\('demo_start'\)/);
  assert.match(read('web/supabase-auth.js'), /countActivationStep\('signup_done'\)/);
  assert.match(read('web/ui-pro-quick.js'), /countActivationStep\('first_template_use'\)/);
  assert.match(read('web/supabase-admin.js'), /observeTelegramConnected/);
  assert.match(read('web/supabase-admin.js'), /api_getActivationFunnel/);
  assert.match(read('web/ui-state.js'), /observeActivationData\(root\.DB\)/);
  assert.match(read('web/ui-shell.js'), /observeActivationData\(DB\)/);
  assert.match(read('web/ui-shell.js'), /renderActivationSettings/);
  assert.match(read('src/settings.html'), /id="activationSettingsPanel"/);
  assert.match(read('src/admin.html'), /id="adm-activation-list"/);
  assert.match(read('web/ui-admin.js'), /buildActivationFunnelHtml/);
  assert.match(read('build.mjs'), /'ui-activation\.js'/);
  const i18n = read('src/i18n.html');
  for (const key of ['activation.title', 'activation.how', 'settings.privacy', 'adm.activation_title']) {
    assert.equal(i18n.split(`'${key}'`).length - 1, 2, `${key} ada ID+EN`);
  }
});

test('teks Privasi/Syarat selaras bentuk akhir (bawaan nyala, opt-out, demo)', () => {
  const privacy = read('web/privacy.html');
  const terms = read('web/terms.html');
  for (const teks of [privacy, terms]) {
    assert.match(teks, /LANGKAH8-INSTRUMENTASI-MULAI/);
    assert.match(teks, /menyala secara bawaan/);
    assert.match(teks, /Pengaturan/);
  }
  assert.match(privacy, /hanya nama langkahnya/);
  assert.match(privacy, /bukan sesi login akun/);
  assert.match(privacy, /400 hari/);
  assert.match(privacy, /Di dalam Mode Demo tidak ada hitungan yang dikirim/);
  assert.match(privacy, /Anonymous aggregate counts/);
});

test('tambal E2E: restore aset emas huruf kecil dikenali sama', () => {
  const existing = {
    wallets: [], transactions: [], budgets: [], goals: [], categories: {},
    entities: {}, recurring: [], transfers: [], debtDueDates: {},
    assets: [{ id: 'demo-asset-emas', name: 'Emas (Contoh)', type: 'emas', symbol: 'XAU', quantity: 10, buyPrice: 1200000, value: 14000000 }]
  };
  const backup = { assets: [Object.assign({}, existing.assets[0])] };
  const plan = Backup.prepareBackupRestorePayload(backup, existing);
  assert.equal(plan.valid, true);
  assert.deepEqual(plan.newAssets, [], 'aset yang sama tidak dianggap baru');
  assert.equal(plan.skippedAssets, 1);
  // Aset emas yang benar-benar baru tetap masuk + tipe kanonik.
  const planBaru = Backup.prepareBackupRestorePayload(
    { assets: [{ name: 'Emas Antam', type: 'EMAS', symbol: 'XAU', quantity: 5, buyPrice: 1300000, value: 7000000 }] },
    existing);
  assert.equal(planBaru.newAssets.length, 1);
  assert.equal(planBaru.newAssets[0].type, 'Emas');
});

test('tambal E2E: totalNew menghitung dismissed langganan + kurs', () => {
  const src = read('web/ui-feat-backup.js');
  assert.match(src, /\(plan\.newSubscriptionDismissed \|\| \[\]\)\.length/);
  assert.match(src, /Object\.keys\(plan\.newCurrencyRates \|\| \{\}\)\.length/);
});
