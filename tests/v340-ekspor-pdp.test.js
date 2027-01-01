// Gelombang 4 v3.40: ekspor data lengkap (hak portabilitas UU PDP).
// - kelengkapan tabel: setiap tabel ber-user_id/owner_id/created_by di
//   db/*.sql + supabase/migrations wajib diekspor atau dikecualikan
//   dengan alasan (web/ui-ekspor-pdp.js);
// - isi berkas: skema berversi, paging, tanpa token/secret/hash PIN,
//   tanpa id pengguna lain, foto struk = signed URL 7 hari;
// - alur UI: Pengaturan > Privasi dan tawaran di alur hapus akun
//   SEBELUM konfirmasi akhir; modul dimuat malas.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const read = (p) => fs.readFileSync(p, 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));

const UID = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-8888-4777-8666-555555555555';
const NOW = Date.UTC(2026, 11, 28, 3, 0, 0);

function loadI18n() {
  const html = read('src/i18n.html');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const sandbox = {
    localStorage: { getItem: () => 'id', setItem: () => {} },
    document: { addEventListener: () => {}, querySelectorAll: () => [] },
    window: {},
    console,
  };
  return vm.runInNewContext(`${script}\n({ id: I18N.id, en: I18N.en });`, sandbox);
}

/* ---------- Skema: tabel milik pengguna dari SQL repo ---------- */

function schemaTables() {
  const files = [
    ...fs.readdirSync('db').filter((f) => f.endsWith('.sql')).map((f) => path.join('db', f)),
    ...fs.readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort().map((f) => path.join('supabase/migrations', f)),
  ];
  const all = new Set();
  const owned = new Set();
  for (const f of files) {
    const sql = read(f).replace(/--.*$/gm, '');
    for (const m of sql.matchAll(/create table (?:if not exists )?(?:public\.)?([a-z_]+)\s*\(([\s\S]*?)\n\);/gi)) {
      const table = m[1].toLowerCase();
      all.add(table);
      if (/^\s*(user_id|owner_id|created_by)\s+uuid/im.test(m[2])) owned.add(table);
    }
    for (const m of sql.matchAll(/alter table (?:if exists )?(?:only )?(?:public\.)?([a-z_]+)\s+add column (?:if not exists )?(user_id|owner_id|created_by)\b/gi)) {
      owned.add(m[1].toLowerCase());
    }
  }
  return { all, owned };
}

/* ---------- Harness modul ekspor ---------- */

function fakeSb(opts = {}) {
  const calls = [];
  const signCalls = [];
  const data = opts.data || {};
  const builder = (table) => {
    const q = { table, cols: '*', filters: [], order: [], range: null, single: false };
    const chain = {
      select: (c) => { q.cols = c; return chain; },
      eq: (c, v) => { q.filters.push([c, v]); return chain; },
      order: (c) => { q.order.push(c); return chain; },
      range: (a, b) => { q.range = [a, b]; return chain; },
      maybeSingle: () => { q.single = true; return chain; },
      then: (res, rej) => {
        calls.push(plain(q));
        if (opts.failTable === table) return Promise.resolve({ data: null, error: { message: 'permission denied for table ' + table, code: '42501' } }).then(res, rej);
        let rows = (data[table] || []).filter((r) => q.filters.every(([c, v]) => String(r[c]) === String(v)));
        if (q.cols && q.cols !== '*') {
          const cols = q.cols.split(',');
          rows = rows.map((r) => Object.fromEntries(cols.filter((c) => c in r).map((c) => [c, r[c]])));
        }
        if (q.single) return Promise.resolve({ data: rows[0] || null, error: null }).then(res, rej);
        if (q.range) rows = rows.slice(q.range[0], q.range[1] + 1);
        return Promise.resolve({ data: plain(rows), error: null }).then(res, rej);
      },
    };
    return chain;
  };
  return {
    calls,
    signCalls,
    auth: {
      getUser: async () => (opts.noUser
        ? { data: { user: null }, error: null }
        : { data: { user: { id: UID, email: 'budi@contoh.test', app_metadata: { provider: 'email' } } }, error: null }),
      getSession: async () => ({ data: { session: { access_token: 'eyJhbGciOiJIUzI1NiJ9.SESI-RAHASIA.sig', refresh_token: 'refresh-rahasia-xyz' } }, error: null }),
    },
    from: builder,
    storage: {
      from: (bucket) => ({
        createSignedUrls: async (paths, ttl) => {
          signCalls.push({ bucket, paths: plain(paths), ttl });
          if (opts.signFail) return { data: null, error: { message: 'storage down' } };
          return {
            data: paths.map((p) => ({ path: p, error: null, signedUrl: `https://x.supabase.co/storage/v1/object/sign/${bucket}/${p}?token=eyJhbGciOiJIUzI1NiJ9.URL.sig` })),
            error: null,
          };
        },
      }),
    },
  };
}

function seedData() {
  const tx = [];
  for (let i = 0; i < 2500; i += 1) {
    tx.push({ id: `tx-${String(i).padStart(4, '0')}`, user_id: UID, tanggal: '2026-12-01', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 1000 + i, keterangan: '', idempotency_key: 'k' + i });
  }
  return {
    transactions: tx.concat([{ id: 'tx-other', user_id: OTHER, tanggal: '2026-12-01', tipe: 'Pengeluaran', kategori: 'X', nominal: 1 }]),
    wallets: [{ id: 'w1', user_id: UID, name: 'BCA', kind: 'bank', currency: 'IDR', opening_balance: 0 }],
    transfers: [],
    categories: [{ id: 'c1', user_id: UID, tipe: 'pengeluaran', name: 'Makan' }],
    entities: [{ id: 'e1', user_id: UID, grp: 'UtangPerson', name: 'Andi' }],
    assets: [{ id: 'a1', user_id: UID, name: 'BTC', type: 'Crypto', symbol: 'BTC', quantity: 0.01, buy_price: 1, value: 1 }],
    asset_value_history: [{ id: 'ah1', user_id: UID, asset_id: 'a1', created_at: '2026-12-02T00:00:00Z' }],
    portfolio_snapshots: [{ user_id: UID, tanggal: '2026-12-01', total_value: 1 }],
    financial_goals: [{ id: 'g1', user_id: UID, name: 'Umrah', target_amount: 30000000 }],
    financial_goal_history: [{ id: 'gh1', user_id: UID, goal_id: 'g1', created_at: '2026-12-02T00:00:00Z' }],
    budgets: [{ id: 'b1', user_id: UID, kategori: 'Makan', bulan: '2026-12', jumlah: 2000000 }],
    recurring: [{ id: 'r1', user_id: UID, tipe: 'Pengeluaran', kategori: 'Listrik', nominal: 300000, day_of_month: 5 }],
    settings: [
      { user_id: UID, key: 'currencyRatesManual', value: '{"USD":{"rate":16000,"updatedAt":"2026-12-01","source":"manual"}}' },
      { user_id: UID, key: 'payrollDay', value: '25' },
      { user_id: UID, key: 'geminiApiKey', value: 'AIzaRAHASIA' },
      { user_id: UID, key: 'mk_app_pin_hash', value: 'pbkdf2$600000$abcd$HASHPIN' },
      { user_id: UID, key: 'backupVault', value: '{"iv":"AAAA","ciphertext":"BBBBCCCC"}' },
      { user_id: UID, key: 'reminderSettings', value: '{"daily":true,"hour":21,"token":"tg-rahasia"}' },
      { user_id: UID, key: 'quickTemplates', value: 'bukan json' },
    ],
    transaction_attachments: [
      { id: 'att1', user_id: UID, transaction_id: 'tx-0001', storage_path: `${UID}/tx-0001/att1.jpg`, mime_type: 'image/jpeg', size_bytes: 1000, created_at: '2026-12-01T00:00:00Z' },
      { id: 'att2', user_id: UID, transaction_id: 'tx-0002', storage_path: `${UID}/tx-0002/att2.jpg`, mime_type: 'image/jpeg', size_bytes: 1000, created_at: '2026-12-01T00:00:01Z' },
    ],
    user_notifications: [{ id: 'n1', user_id: UID, title: 'Halo', created_at: '2026-12-01T00:00:00Z' }],
    telegram_chats: [{ chat_id: 777, user_id: UID, name: 'Budi', created_at: '2026-11-01T00:00:00Z', token_encrypted: 'enc-rahasia' }],
    webauthn_credentials: [{ id: 'pk1', user_id: UID, credential_id: 'CRED-RAHASIA', public_key: { kty: 'EC' }, counter: 3, transports: ['internal'], created_at: '2026-11-01T00:00:00Z', last_used_at: null }],
    profiles: [{ id: UID, email: 'budi@contoh.test', display_name: 'Budi', role: 'user', status: 'active', password_changed_at: null }],
    workspace_members: [
      { workspace_id: 'ws1', user_id: UID, role: 'owner', joined_at: '2026-11-01T00:00:00Z' },
      { workspace_id: 'ws2', user_id: UID, role: 'editor', joined_at: '2026-11-02T00:00:00Z' },
      { workspace_id: 'ws2', user_id: OTHER, role: 'owner', joined_at: '2026-11-02T00:00:00Z' },
    ],
    workspaces: [
      { id: 'ws1', name: 'Kas Rumah', owner_id: UID, created_at: '2026-11-01T00:00:00Z', closed_at: null },
      { id: 'ws2', name: 'Kas Kantor', owner_id: OTHER, created_at: '2026-11-02T00:00:00Z', closed_at: null },
    ],
    workspace_transactions: [
      { id: 'wt1', workspace_id: 'ws1', created_by: UID, tanggal: '2026-12-01', tipe: 'Pengeluaran', kategori: 'Sayur', nominal: 5000 },
      { id: 'wt2', workspace_id: 'ws2', created_by: OTHER, tanggal: '2026-12-02', tipe: 'Pemasukan', kategori: 'Iuran', nominal: 9000 },
    ],
    workspace_invites: [{ id: 'inv1', workspace_id: 'ws1', invite_code: 'MK-UNDANGAN-RAHASIA', role: 'editor', created_by: UID, used_by: OTHER, expires_at: '2026-12-08T00:00:00Z', used_at: null, created_at: '2026-12-01T00:00:00Z' }],
    unsuspend_requests: [{ id: 'ur1', user_id: UID, reason: 'Saya masih pakai', status: 'rejected', created_at: '2026-12-20T00:00:00Z', decided_at: '2026-12-21T00:00:00Z', decided_by: OTHER, decision_note: 'CATATAN-ADMIN' }],
  };
}

function loadPdp({ sbOpts, swalResponses = [], demo = false, online = true, noPhotos = false } = {}) {
  const i18n = loadI18n();
  const data = seedData();
  if (noPhotos) data.transaction_attachments = [];
  const sb = fakeSb(Object.assign({ data }, sbOpts || {}));
  const swalCalls = [];
  const saved = [];
  const errors = [];
  const sandbox = {
    console, Intl, Date, JSON, Math, Promise, Object, Array, Number, String, Set, Map, RegExp, Error,
    navigator: { onLine: online },
    __mkAuthUserId: UID, __mkSb: { sb },
    __mkDemoMode: demo,
    t: (k) => i18n.id[k] || k,
    escapeHtmlJS: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    getSwalClass: () => '',
    localToday: () => '2026-12-28',
    showActionError: (e) => { errors.push(String(e && e.message)); },
    saveOrShareFile: async (content, name, mime) => { saved.push({ content, name, mime }); },
    Swal: {
      fire: async (o) => { swalCalls.push(o); const n = swalResponses.shift(); return n || { isConfirmed: false }; },
      showLoading: () => {},
    },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(read('web/ui-ekspor-pdp.js'), sandbox, { filename: 'ui-ekspor-pdp.js' });
  return { sandbox, sb, swalCalls, saved, errors, api: sandbox.mkEksporPdp };
}

/* ============================================================
   1. Kelengkapan tabel
   ============================================================ */

test('v3.40 PDP: setiap tabel ber-user_id/owner_id/created_by diekspor ATAU dikecualikan beralasan', () => {
  const { api } = loadPdp();
  const { all, owned } = schemaTables();
  assert.ok(owned.size >= 30, `daftar tabel milik pengguna terbaca (${owned.size})`);
  const exported = api.PDP_EXPORT_TABLES.map((s) => s.table);
  const workspace = [...api.PDP_WORKSPACE_TABLES];
  const excluded = Object.keys(api.PDP_EXCLUDED_TABLES);
  assert.match(api.PDP_EXCLUDED_TABLES.receipt_purge_queue, /penghapusan berkas struk.*server/);
  const classified = [...exported, ...workspace, ...excluded];
  assert.equal(new Set(classified).size, classified.length, 'satu tabel hanya di satu daftar');
  for (const t of classified) assert.ok(all.has(t), `tabel ${t} ada di skema repo`);
  const missing = [...owned].filter((t) => !classified.includes(t)).sort();
  assert.deepEqual(missing, [], `tabel milik pengguna belum diputuskan (ekspor/kecualikan): ${missing.join(', ')}`);
  for (const [t, reason] of Object.entries(api.PDP_EXCLUDED_TABLES)) {
    assert.ok(owned.has(t), `${t} memang tabel milik pengguna`);
    assert.ok(String(reason).length > 15, `${t} punya alasan`);
  }
  // Daftar wajib dari permintaan gelombang 4.
  for (const key of ['transactions', 'wallets', 'transfers', 'categories', 'entities', 'assets', 'asset_history', 'financial_goals', 'goal_history', 'budgets', 'recurring', 'settings', 'receipt_attachments']) {
    assert.ok(api.PDP_EXPORT_TABLES.some((s) => s.key === key), `kunci data ${key}`);
  }
  // Tabel rahasia tidak pernah diekspor.
  for (const t of ['telegram_bots', 'telegram_pairings', 'webauthn_challenges']) assert.ok(!exported.includes(t));
});

/* ============================================================
   2. Isi berkas ekspor
   ============================================================ */

test('v3.40 PDP: berkas berversi, semua data milik pengguna, paging 1000 baris, profil + workspace', async () => {
  const { api, sb } = loadPdp();
  const out = plain(await api.buildPdpExport({ nowMs: NOW }));
  assert.equal(out.schema, 'mykeuguech-export');
  assert.equal(out.version, 1);
  assert.equal(out.exportedAt, '2026-12-28T03:00:00.000Z');
  assert.deepEqual(out.user, { id: UID, email: 'budi@contoh.test' });
  for (const spec of api.PDP_EXPORT_TABLES) assert.ok(spec.key in out.data, `data.${spec.key}`);
  assert.equal(out.data.transactions.length, 2500, 'baris pengguna lain tidak ikut');
  assert.equal(out.counts.transactions, 2500);
  const txCalls = sb.calls.filter((c) => c.table === 'transactions');
  assert.deepEqual(txCalls.map((c) => c.range), [[0, 999], [1000, 1999], [2000, 2999]]);
  assert.ok(txCalls.every((c) => c.filters.some(([k, v]) => k === 'user_id' && v === UID)));
  assert.equal(out.data.profile.display_name, 'Budi');
  assert.equal(out.data.wallets[0].name, 'BCA');
  assert.equal(out.data.asset_history.length, 1);
  assert.equal(out.data.goal_history.length, 1);
  assert.equal(out.data.notifications.length, 1);
  assert.equal(out.data.transactions[0].idempotency_key, 'k0', 'kolom biasa tidak ikut terbuang');
  // Workspace: milik + ikut, peran saya, tanpa id pengguna lain.
  const ws = out.data.workspaces;
  assert.deepEqual(ws.list.map((w) => [w.id, w.owned_by_me, w.my_role]), [['ws1', true, 'owner'], ['ws2', false, 'editor']]);
  assert.ok(ws.list.every((w) => !('owner_id' in w)));
  assert.deepEqual(ws.memberships.map((m) => m.workspace_id), ['ws1', 'ws2']);
  assert.deepEqual(ws.transactions.map((t) => [t.id, t.created_by_me]), [['wt1', true], ['wt2', false]]);
  assert.ok(ws.transactions.every((t) => !('created_by' in t)));
  assert.deepEqual(Object.keys(ws.invites[0]).sort(), ['created_at', 'expires_at', 'id', 'role', 'used_at', 'workspace_id']);
  assert.equal(out.counts.workspaces, 2);
});

test('v3.40 PDP: tanpa token/secret/hash PIN/nilai terenkripsi/id pengguna lain di berkas', async () => {
  const { api } = loadPdp();
  const out = plain(await api.buildPdpExport({ nowMs: NOW }));
  const settings = out.data.settings;
  assert.deepEqual(settings.currencyRatesManual, { USD: { rate: 16000, updatedAt: '2026-12-01', source: 'manual' } });
  assert.equal(settings.payrollDay, 25);
  assert.equal(settings.quickTemplates, 'bukan json', 'nilai non-JSON tetap string');
  assert.deepEqual(settings.reminderSettings, { daily: true, hour: 21 }, 'kunci token bersarang dibuang');
  for (const k of ['geminiApiKey', 'mk_app_pin_hash', 'backupVault']) assert.ok(!(k in settings), `${k} tidak diekspor`);
  assert.deepEqual(out.omitted.setting_keys, ['backupVault', 'geminiApiKey', 'mk_app_pin_hash']);
  assert.equal(out.counts.settings, 4, 'hitungan = kunci yang benar-benar diekspor');
  assert.match(out.about, /UU No\. 27\/2022/);
  assert.match(out.omitted.columns, /kode undangan/);
  assert.ok(!('token_encrypted' in out.data.telegram_chats[0]));
  assert.deepEqual(Object.keys(out.data.passkeys[0]).sort(), ['created_at', 'id', 'last_used_at', 'transports']);
  // Permintaan buka penangguhan (dormancy): milik pengguna, tanpa id/catatan admin.
  assert.deepEqual(Object.keys(out.data.unsuspend_requests[0]).sort(), ['created_at', 'decided_at', 'id', 'reason', 'status']);
  assert.ok(!JSON.stringify(out).includes('CATATAN-ADMIN'));
  assert.ok(Object.keys(out.omitted.tables).includes('telegram_bots'));

  const withoutPhotoUrls = JSON.stringify(Object.assign({}, out, { data: Object.assign({}, out.data, { receipt_photos: Object.assign({}, out.data.receipt_photos, { items: [] }) }) }));
  for (const bad of ['SESI-RAHASIA', 'refresh-rahasia', 'refresh_token', 'access_token', 'AIzaRAHASIA', 'HASHPIN', 'pbkdf2', 'ciphertext', 'BBBBCCCC', 'tg-rahasia', 'enc-rahasia', 'CRED-RAHASIA', 'MK-UNDANGAN-RAHASIA', 'invite_code', 'public_key', OTHER]) {
    assert.ok(!withoutPhotoUrls.includes(bad), `berkas tidak boleh memuat ${bad}`);
  }
  // Nama kunci yang dibuang boleh disebut di omitted (tanpa nilainya),
  // tapi tidak pernah ada di data.
  assert.ok(!JSON.stringify(out.data).includes('pin_hash'), 'hash PIN tidak ada di data');
  assert.doesNotMatch(withoutPhotoUrls, /eyJ[A-Za-z0-9_-]{8,}/, 'tidak ada JWT di luar tautan foto');
  // Satu-satunya token = signed URL foto struk (terbatas satu objek, 7 hari).
  const full = JSON.stringify(out);
  const jwtHits = full.match(/eyJ[A-Za-z0-9_.-]+/g) || [];
  assert.equal(jwtHits.length, 2);
  assert.ok(out.data.receipt_photos.items.every((i) => /\/storage\/v1\/object\/sign\/receipt-attachments\//.test(i.url)));
});

test('v3.40 PDP: helper rahasia — nama kolom/kunci rahasia dikenali, kolom biasa tidak', () => {
  const { api } = loadPdp();
  for (const k of ['token', 'token_encrypted', 'token_iv', 'webhook_secret', 'password', 'pin_hash', 'otp', 'otp_hash', 'api_key', 'apiKey', 'apikey', 'pinHash', 'private_key', 'encrypted', 'ciphertext', 'iv', 'salt', 'invite_code', 'accessToken', 'refreshToken', 'access_token', 'botToken', 'content_hash']) {
    assert.equal(api.isSecretKey(k), true, k);
  }
  for (const k of ['id', 'user_id', 'nominal', 'keterangan', 'idempotency_key', 'idempotencyKey', 'storage_path', 'kategori', 'pinned', 'spinner', 'apiary', 'opening_balance', 'is_subscription', 'interval_count', 'transports', 'source', 'walletId', 'password_changed_at']) {
    assert.equal(api.isSecretKey(k), false, k);
  }
});

test('v3.40 PDP: foto struk = signed URL 7 hari + catatan masa berlaku; gagal tanda tangan tidak menggagalkan ekspor', async () => {
  const { api, sb } = loadPdp();
  const out = plain(await api.buildPdpExport({ nowMs: NOW }));
  const photos = out.data.receipt_photos;
  assert.equal(photos.valid_days, 7);
  assert.equal(photos.expires_at, new Date(NOW + 7 * 86400000).toISOString());
  assert.match(photos.note, /berlaku 7 hari/);
  assert.equal(photos.failed, 0);
  assert.deepEqual(photos.items.map((i) => [i.attachment_id, i.transaction_id]), [['att1', 'tx-0001'], ['att2', 'tx-0002']]);
  assert.deepEqual(sb.signCalls.map((c) => [c.bucket, c.ttl, c.paths.length]), [['receipt-attachments', 604800, 2]]);
  assert.equal(out.data.receipt_attachments.length, 2, 'metadata foto tetap lengkap');

  const failing = loadPdp({ sbOpts: { signFail: true } });
  const out2 = plain(await failing.api.buildPdpExport({ nowMs: NOW }));
  assert.equal(out2.data.receipt_photos.failed, 2);
  assert.ok(out2.data.receipt_photos.items.every((i) => i.url === null));
});

test('v3.40 PDP: satu tabel gagal dibaca -> ekspor dibatalkan (bukan berkas setengah jadi); tanpa sesi ditolak', async () => {
  const { api } = loadPdp({ sbOpts: { failTable: 'budgets' } });
  await assert.rejects(api.buildPdpExport({ nowMs: NOW }), /Gagal membaca budgets/);
  const ws = loadPdp({ sbOpts: { failTable: 'workspace_transactions' } });
  await assert.rejects(ws.api.buildPdpExport({ nowMs: NOW }), /Gagal membaca workspace_transactions/);
  const anon = loadPdp({ sbOpts: { noUser: true } });
  await assert.rejects(anon.api.buildPdpExport({ nowMs: NOW }), /Sesi login tidak ditemukan/);
});

/* ============================================================
   3. Alur UI
   ============================================================ */

test('v3.40 PDP UI: Pengaturan -> penjelasan (beda dari backup, tidak terenkripsi) -> saveOrShareFile JSON', async () => {
  const ctx = loadPdp({ swalResponses: [{ isConfirmed: true }, undefined, { isConfirmed: true }] });
  const ok = plain(await ctx.sandbox.exportAllDataPdp());
  assert.deepEqual(ok, { exported: true, photos: 2 });
  const intro = ctx.swalCalls[0];
  assert.match(intro.html, /UU No\. 27\/2022/);
  assert.match(intro.html, /berbeda dari Backup JSON/);
  assert.match(intro.html, /TIDAK terenkripsi/);
  assert.match(intro.html, /berlaku 7 hari/);
  assert.equal(ctx.saved.length, 1);
  assert.equal(ctx.saved[0].name, 'MyKeuGuech_Ekspor_PDP_2026-12-28.json');
  assert.equal(ctx.saved[0].mime, 'application/json;charset=utf-8');
  const parsed = JSON.parse(ctx.saved[0].content);
  assert.equal(parsed.schema, 'mykeuguech-export');
  assert.equal(parsed.version, 1);
  assert.match(ctx.swalCalls[ctx.swalCalls.length - 1].text, /2500 transaksi/);
  assert.ok(!ctx.saved[0].name.includes('budi'), 'nama berkas tanpa email');
});

test('v3.40 PDP UI: batal di penjelasan / mode demo / offline -> tidak membaca server', async () => {
  const cancel = loadPdp({ swalResponses: [{ isConfirmed: false }] });
  assert.equal(await cancel.sandbox.exportAllDataPdp(), false);
  assert.equal(cancel.sb.calls.length, 0);
  assert.equal(cancel.saved.length, 0);
  const demo = loadPdp({ demo: true });
  assert.equal(await demo.sandbox.exportAllDataPdp(), false);
  assert.match(demo.swalCalls[0].text, /mode demo/);
  assert.equal(demo.sb.calls.length, 0);
  const off = loadPdp({ online: false });
  assert.equal(await off.sandbox.exportAllDataPdp(), false);
  assert.match(off.swalCalls[0].text, /internet/);
  assert.equal(off.sb.calls.length, 0);
  const broken = loadPdp({ sbOpts: { failTable: 'wallets' }, swalResponses: [{ isConfirmed: true }] });
  assert.equal(await broken.sandbox.exportAllDataPdp(), false);
  assert.equal(broken.saved.length, 0);
  assert.match(broken.errors[0], /Gagal membaca wallets/);
});

test('v3.40 PDP UI: tawaran sebelum hapus akun — lewati / batal / ekspor sukses / ekspor gagal', async () => {
  const skip = loadPdp({ swalResponses: [{ isDenied: true }] });
  assert.equal(await skip.sandbox.offerPdpExportBeforeDelete(), true);
  assert.equal(skip.saved.length, 0);
  assert.match(skip.swalCalls[0].title, /Simpan salinan datamu dulu/);
  assert.equal(skip.swalCalls[0].denyButtonText, 'Lanjut tanpa ekspor');

  const cancel = loadPdp({ swalResponses: [{ isDismissed: true }] });
  assert.equal(await cancel.sandbox.offerPdpExportBeforeDelete(), false);

  // Tanpa foto struk: ekspor sukses -> lanjut ke konfirmasi hapus.
  const exp = loadPdp({ noPhotos: true, swalResponses: [{ isConfirmed: true }, undefined, { isConfirmed: true }] });
  assert.equal(await exp.sandbox.offerPdpExportBeforeDelete(), true);
  assert.equal(exp.saved.length, 1);
  assert.ok(!exp.swalCalls.some((c) => c.confirmButtonText === 'Ekspor sekarang'), 'penjelasan tidak diulang');
  assert.ok(exp.swalCalls.some((c) => c.title === 'Ekspor siap'));
  assert.ok(!exp.swalCalls.some((c) => c.title === 'Unduh foto struk dulu'));

  const fail = loadPdp({ sbOpts: { failTable: 'transactions' }, swalResponses: [{ isConfirmed: true }] });
  assert.equal(await fail.sandbox.offerPdpExportBeforeDelete(), false, 'ekspor gagal = hapus akun tidak dilanjutkan');
});

test('v3.40 PDP M1: berkas memuat foto struk -> hapus akun BERHENTI dengan pesan unduh foto dulu', async () => {
  const ctx = loadPdp({ swalResponses: [{ isConfirmed: true }, undefined, { isConfirmed: true }] });
  assert.equal(await ctx.sandbox.offerPdpExportBeforeDelete(), false, 'hapus akun dibatalkan supaya tautan foto tetap hidup');
  assert.equal(ctx.saved.length, 1, 'berkas ekspor tetap tersimpan');
  const warn = ctx.swalCalls[ctx.swalCalls.length - 1];
  assert.equal(warn.icon, 'warning');
  assert.equal(warn.title, 'Unduh foto struk dulu');
  assert.match(warn.text, /^Unduh foto struk dulu; tautan berhenti berfungsi begitu akun dihapus\./);
  assert.match(warn.text, /2 tautan foto/);
  assert.ok(!ctx.swalCalls.some((c) => c.title === 'Ekspor siap'), 'tanpa dialog sukses ganda');
  // Berkasnya sendiri juga memuat peringatan yang sama.
  const parsed = JSON.parse(ctx.saved[0].content);
  assert.match(parsed.data.receipt_photos.note, /Unduh foto struk dulu; tautan berhenti berfungsi begitu akun dihapus/);
  // exportAllDataPdp mengembalikan jumlah foto (dipakai keputusan di atas).
  const direct = loadPdp({ swalResponses: [{ isConfirmed: true }, undefined, { isConfirmed: true }] });
  assert.deepEqual(plain(await direct.sandbox.exportAllDataPdp()), { exported: true, photos: 2 });
  const none = loadPdp({ noPhotos: true, swalResponses: [{ isConfirmed: true }, undefined, { isConfirmed: true }] });
  assert.deepEqual(plain(await none.sandbox.exportAllDataPdp()), { exported: true, photos: 0 });
  const { en } = loadI18n();
  assert.match(en['pdp.file_photos_note'], /Download the receipt photos first; the links stop working as soon as the account is deleted/);
  assert.match(en['pdp.photos_first_text'], /^Download the receipt photos first; the links stop working as soon as the account is deleted\./);
});

/* ---------- Integrasi dengan alur hapus akun ui-feat-account.js ---------- */

function createStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
}

function loadAccountUi(setup) {
  const swalCalls = [];
  const callServerCalls = [];
  const user = { id: UID, email: 'budi@contoh.test', app_metadata: { provider: 'email', providers: ['email'] } };
  const inputValues = { 'del-acc-confirm': 'HAPUS', 'del-acc-password': 'KataSandi#1' };
  const sandbox = {
    localStorage: createStorage({ lang: 'id' }),
    sessionStorage: createStorage({}),
    document: {
      documentElement: { classList: { contains: () => false } },
      addEventListener: () => {},
      querySelectorAll: () => [],
      getElementById: (id) => (inputValues[id] !== undefined ? { value: inputValues[id] } : null),
      visibilityState: 'visible',
    },
    navigator: { onLine: true },
    location: { origin: 'https://liandimiko.github.io', pathname: '/mykeuangan/' },
    Swal: {
      fire: async (o) => {
        swalCalls.push(o);
        if (o && typeof o.preConfirm === 'function') {
          const v = o.preConfirm();
          return v === false ? { isConfirmed: false } : { isConfirmed: true, value: v };
        }
        return { isConfirmed: true, value: {} };
      },
      showValidationMessage: () => {}, showLoading: () => {}, close: () => {},
    },
    getSwalClass: () => '',
    console: { ...console, warn: () => {} },
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    TextEncoder, TextDecoder, crypto: webcrypto,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.__mkSb = {
    sb: {
      auth: {
        getUser: async () => ({ data: { user }, error: null }),
        getSession: async () => ({ data: { session: { access_token: 'x', user } }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(read('web/error-messages.js'), sandbox, { filename: 'error-messages.js' });
  vm.runInContext(read('web/ui-state.js'), sandbox, { filename: 'ui-state.js' });
  const i18nHtml = read('src/i18n.html');
  vm.runInContext(i18nHtml.match(/<script>([\s\S]*?)<\/script>/)[1], sandbox, { filename: 'i18n.html' });
  vm.runInContext(read('web/ui-feat-account.js'), sandbox, { filename: 'ui-feat-account.js' });
  sandbox.callServer = async (fn, ...args) => { callServerCalls.push(plain({ fn, args })); return true; };
  sandbox.logout = async () => {};
  setup(sandbox);
  return { sandbox, swalCalls, callServerCalls };
}

test('v3.40 PDP: alur hapus akun memuat tawaran (lazy) SEBELUM dialog konfirmasi akhir', async () => {
  const order = [];
  // Pengguna memilih Batal di tawaran -> tidak ada dialog hapus, tidak ada panggilan server.
  const stop = loadAccountUi((sb) => {
    sb.mkLazy = {
      ensureAction: async (name) => {
        order.push('ensure:' + name);
        sb.offerPdpExportBeforeDelete = async () => { order.push('offer'); return false; };
        return true;
      },
    };
  });
  await stop.sandbox.deleteOwnAccountFlow();
  assert.deepEqual(order, ['ensure:offerPdpExportBeforeDelete', 'offer']);
  assert.equal(stop.swalCalls.length, 0);
  assert.deepEqual(stop.callServerCalls, []);

  // Pengguna lanjut -> dialog konfirmasi akhir lama tetap wajib (HAPUS + password).
  const go = loadAccountUi((sb) => { sb.offerPdpExportBeforeDelete = async () => true; });
  await go.sandbox.deleteOwnAccountFlow();
  assert.match(go.swalCalls[0].html, /del-acc-password/);
  assert.deepEqual(go.callServerCalls, [{ fn: 'api_deleteOwnAccount', args: ['HAPUS', 'KataSandi#1'] }]);

  // Modul gagal dimuat -> alur hapus tetap jalan (konfirmasi akhir tetap ada).
  const broken = loadAccountUi((sb) => { sb.mkLazy = { ensureAction: async () => { throw new Error('offline'); } }; });
  await broken.sandbox.deleteOwnAccountFlow();
  assert.match(broken.swalCalls[0].html, /del-acc-confirm/);
});

/* ============================================================
   4. Wiring statis + i18n
   ============================================================ */

function parseArray(src, name) {
  const m = new RegExp(`(?:const|var) ${name} = \\[([\\s\\S]*?)\\];`).exec(src);
  return [...m[1].replace(/\/\/.*$/gm, '').matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

test('v3.40 PDP wiring: tombol Privasi, lazy sebelum ui-category-icons, aksi terpetakan, tanpa innerHTML', () => {
  const settings = read('src/settings.html');
  const privacy = settings.slice(settings.indexOf('<!-- PRIVASI -->'), settings.indexOf('<!-- ZONA BERBAHAYA -->'));
  assert.match(privacy, /<button type="button" data-action="exportAllDataPdp" class="w-full min-h-14 /);
  assert.match(privacy, /data-i18n="settings\.export_pdp">Ekspor semua data \(UU PDP\)</);
  const build = parseArray(read('build.mjs'), 'LAZY_MODULES');
  const lazySrc = read('web/lazy-modules.js');
  const loader = parseArray(lazySrc, 'LAZY_MODULE_FILES');
  assert.deepEqual(build, loader);
  assert.ok(build.indexOf('ui-ekspor-pdp.js') !== -1 && build.indexOf('ui-ekspor-pdp.js') < build.indexOf('ui-category-icons.js'));
  assert.match(lazySrc, /exportAllDataPdp: 'ui-ekspor-pdp\.js'/);
  assert.match(lazySrc, /offerPdpExportBeforeDelete: 'ui-ekspor-pdp\.js'/);
  const mod = read('web/ui-ekspor-pdp.js');
  assert.doesNotMatch(mod, /\.innerHTML\s*=/);
  assert.match(mod, /root\.saveOrShareFile\(JSON\.stringify\(payload, null, 2\)/);
  assert.match(mod, /createSignedUrls\(chunk, RECEIPT_URL_TTL_SECONDS\)/);
  assert.ok(!fs.existsSync('web/vendor/jszip.min.js') || /jszip/i.test(mod), 'tanpa JSZip vendor = JSON saja');
  // Modul tidak dimuat di muka.
  const html = read('src/Index.html');
  assert.doesNotMatch(html, /ui-ekspor-pdp\.js|ui-kurs-usulan\.js/);
  // Backup lama tidak berubah perannya.
  const backup = read('web/ui-feat-backup.js');
  assert.match(backup, /Backup_MyKeuGuech_/);
  assert.doesNotMatch(backup, /mykeuguech-export/);
  const account = read('web/ui-feat-account.js');
  const flow = account.slice(account.indexOf('async function deleteOwnAccountFlow()'));
  assert.ok(flow.indexOf('offerPdpExportFirst()') !== -1 && flow.indexOf('offerPdpExportFirst()') < flow.indexOf("t('akun.delete_keyword')"));
  assert.match(read('web/delete-account.html'), /Ekspor semua data \(UU PDP\)/);
});

test('v3.40 PDP i18n: kunci pdp.* + settings.export_pdp* berpasangan ID/EN dan tidak kosong', () => {
  const { id, en } = loadI18n();
  const keys = (d) => Object.keys(d).filter((k) => k.startsWith('pdp.') || k.startsWith('settings.export_pdp')).sort();
  assert.ok(keys(id).length >= 20);
  assert.deepEqual(keys(id), keys(en));
  for (const k of keys(id)) assert.ok(id[k].trim() && en[k].trim() && id[k] !== en[k], k);
  const mod = read('web/ui-ekspor-pdp.js');
  for (const m of mod.matchAll(/t\('((?:pdp|btn)\.[a-z_]+)'\)/g)) assert.ok(id[m[1]], `kunci ${m[1]} ada`);
});

test('Ekspor dibatalkan jika akun berubah saat membaca ruang bersama', async () => {
  const { sb, sandbox, saved } = loadPdp();
  const from = sb.from.bind(sb);
  sb.from = (name) => {
    if (name === 'workspaces') sandbox.__mkAuthUserId = OTHER;
    return from(name);
  };
  assert.equal(await sandbox.exportAllDataPdp({ skipIntro: true }), false);
  assert.equal(saved.length, 0);
});
