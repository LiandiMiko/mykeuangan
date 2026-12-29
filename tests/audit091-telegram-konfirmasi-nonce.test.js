// T1 (audit ulang 29 Des 2026): pratinjau konfirmasi bot Telegram alur
// lama (teks bebas, foto, voice). Setiap pratinjau punya nonce, Simpan
// mengonsumsi pending secara atomik, dan tombol dari pratinjau lama atau
// pesan sebelum deploy tidak bisa menyimpan/menghapus draf yang lebih baru.
// Modul confirm.ts dijalankan apa adanya (type stripping) dengan tabel
// telegram_pending tiruan di memori, mengikuti pola v331-telegram-menu.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');

const DIR = 'supabase/functions/telegram-bot/';
const read = (name) => fs.readFileSync(DIR + name + '.ts', 'utf8');

// DB tiruan: satu baris per (chat_id, kind). delete/update bersyarat
// dieksekusi seketika saat maybeSingle(), meniru DELETE/UPDATE ...
// RETURNING yang atomik di PostgreSQL.
function fakeDb() {
  const rows = new Map();
  const key = (chat, kind) => chat + ':' + kind;
  const live = (r) => r && Date.parse(r.expires_at) > Date.now();
  function from(table) {
    assert.equal(table, 'telegram_pending');
    const f = {};
    let op = null;
    let patch = null;
    const q = {
      delete() { op = 'delete'; return q; },
      update(p) { op = 'update'; patch = p; return q; },
      eq(k, v) { f[k] = String(v); return q; },
      gt(k, v) { f['gt:' + k] = v; return q; },
      select() { return q; },
      async maybeSingle() {
        const r = rows.get(key(f.chat_id, f.kind));
        const hit = live(r) && (!('payload->>uid' in f) || r.payload.uid === f['payload->>uid']) &&
          (!('payload->>nonce' in f) || r.payload.nonce === f['payload->>nonce']) &&
          (!('gt:expires_at' in f) || r.expires_at > f['gt:expires_at']);
        if (!hit) return { data: null, error: null };
        if (op === 'delete') {
          rows.delete(key(f.chat_id, f.kind));
          return { data: { payload: structuredClone(r.payload) }, error: null };
        }
        if (op === 'update') {
          rows.set(key(f.chat_id, f.kind), { ...r, ...structuredClone(patch) });
          return { data: { chat_id: r.chat_id }, error: null };
        }
        return { data: { payload: structuredClone(r.payload) }, error: null };
      },
    };
    return q;
  }
  return {
    rows,
    sb: { from },
    async setTemp(chat, kind, payload, seconds = 300) {
      rows.set(key(chat, kind), { chat_id: chat, kind, payload: structuredClone(payload),
        expires_at: new Date(Date.now() + seconds * 1000).toISOString() });
    },
    async getTemp(chat, kind) {
      const r = rows.get(key(chat, kind));
      return live(r) ? structuredClone(r.payload) : null;
    },
    pending(chat) { return rows.get(key(chat, 'pending'))?.payload ?? null; },
  };
}

function setup() {
  const db = fakeDb();
  const sent = [];
  const saved = [];
  const deps = {
    sb: db.sb, setTemp: db.setTemp, getTemp: db.getTemp,
    getCategories: async (_uid, tipe) => (tipe === 'pengeluaran' ? ['Makan', 'Transport', 'Belanja'] : ['Gaji']),
    getWallets: async () => [{ id: 'w1', name: 'Cash' }, { id: 'w2', name: 'Bank' }],
    idrWallets: (x) => x,
    saveTx: async (_c, p, idem) => { saved.push({ p, idem }); return 'tx-' + saved.length; },
    savedMsg: (title) => title, receiptKb: () => ({}), mainKb: () => ({}),
    send: async (chat, text, kb) => { sent.push({ chat, text, kb }); return true; },
    esc: String, rp: String, checkBudgetAlert: async () => {},
    crypto: globalThis.crypto, Uint8Array,
  };
  const code = stripTypeScriptTypes(read('confirm')).replace(/^import [^;]+;/gm, '').replace(/^export /gm, '');
  vm.runInNewContext(code, deps);
  return { db, sent, saved, mod: deps };
}

const c = { chat: 77, uid: 'pemilik', name: 'A' };
const draft = (kategori, nominal) => ({ tanggal: '2026-12-29', tipe: 'Pengeluaran', kategori, nominal,
  keterangan: 'kopi', wallet_id: 'w1', walletName: 'Cash', ruleNote: 'aturan' });
// Spread ke array realm utama: objek dari sandbox vm punya prototipe lain.
const buttons = (msg) => [...(msg.kb?.inline_keyboard || [])].flatMap((row) => [...row]).map((b) => b.callback_data);
const lastText = (sent) => sent[sent.length - 1].text;

test('T1: semua tombol pratinjau membawa nonce 12 hex, <= 64 byte, pending terikat pemilik', async () => {
  const { db, sent, mod } = setup();
  await mod.startPreview(c, draft('Makan', 25000));
  const p = db.pending(c.chat);
  assert.match(p.nonce, /^[0-9a-f]{12}$/);
  assert.equal(p.uid, c.uid);
  const keys = buttons(sent[0]);
  assert.deepEqual(keys.map((k) => k.split(':')[0]).sort(),
    ['confirm_cancel', 'confirm_edit_cat', 'confirm_save', 'confirm_wallet']);
  for (const k of keys) {
    assert.equal(k.split(':')[1], p.nonce);
    assert.ok(Buffer.byteLength(k) <= 64, k);
  }
  assert.equal(await mod.handleConfirmCallback(c, 'confirm_edit_cat:' + p.nonce), true);
  const catKeys = buttons(sent[1]);
  assert.deepEqual(catKeys, ['set_cat_0:' + p.nonce, 'set_cat_1:' + p.nonce, 'set_cat_2:' + p.nonce, 'confirm_back:' + p.nonce]);
  for (const k of catKeys) assert.ok(Buffer.byteLength(k) <= 64, k);
  // Nonce berbeda di setiap pratinjau baru.
  await mod.startPreview(c, draft('Makan', 25000));
  assert.notEqual(db.pending(c.chat).nonce, p.nonce);
});

test('T1: ketuk ganda Simpan -> tepat satu transaksi, kunci idempotensi tgconfirm', async () => {
  const { db, sent, saved, mod } = setup();
  await mod.startPreview(c, draft('Makan', 25000));
  const n = db.pending(c.chat).nonce;
  const r = await Promise.all([
    mod.handleConfirmCallback(c, 'confirm_save:' + n),
    mod.handleConfirmCallback(c, 'confirm_save:' + n),
  ]);
  assert.deepEqual(r, [true, true]);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].idem, 'tgconfirm:' + n);
  assert.equal(saved[0].p.kategori, 'Makan');
  assert.equal(saved[0].p.nominal, 25000);
  assert.equal(saved[0].p.wallet_id, 'w1');
  assert.equal(db.pending(c.chat), null);
  assert.equal(sent.filter((m) => /Sudah disimpan atau pratinjau kedaluwarsa/.test(m.text)).length, 1);
  // Ketukan ketiga sesudahnya juga tidak menyimpan.
  await mod.handleConfirmCallback(c, 'confirm_save:' + n);
  assert.equal(saved.length, 1);
});

test('T1: Simpan pada pratinjau lama tidak menyimpan draf yang lebih baru', async () => {
  const { db, sent, saved, mod } = setup();
  await mod.startPreview(c, draft('Makan', 25000));
  const lama = db.pending(c.chat).nonce;
  await mod.startPreview(c, draft('Transport', 90000));
  const baru = db.pending(c.chat).nonce;
  await mod.handleConfirmCallback(c, 'confirm_save:' + lama);
  assert.equal(saved.length, 0);
  assert.match(lastText(sent), /Sudah disimpan atau pratinjau kedaluwarsa/);
  assert.equal(db.pending(c.chat).nonce, baru);
  assert.equal(db.pending(c.chat).kategori, 'Transport');
  // Ubah kategori menerbitkan nonce baru; pratinjau sebelumnya ikut basi.
  await mod.handleConfirmCallback(c, 'set_cat_2:' + baru);
  const sesudah = db.pending(c.chat);
  assert.equal(sesudah.kategori, 'Belanja');
  assert.notEqual(sesudah.nonce, baru);
  assert.equal(sesudah.ruleNote, undefined);
  await mod.handleConfirmCallback(c, 'confirm_save:' + baru);
  assert.equal(saved.length, 0);
  await mod.handleConfirmCallback(c, 'confirm_save:' + sesudah.nonce);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].p.kategori, 'Belanja');
  assert.equal(saved[0].p.nominal, 90000);
});

test('T1: Batal dengan nonce salah tidak menghapus pending baru', async () => {
  const { db, sent, mod } = setup();
  await mod.startPreview(c, draft('Makan', 25000));
  const lama = db.pending(c.chat).nonce;
  await mod.startPreview(c, draft('Transport', 90000));
  const baru = db.pending(c.chat).nonce;
  await mod.handleConfirmCallback(c, 'confirm_cancel:' + lama);
  assert.equal(db.pending(c.chat).nonce, baru);
  assert.match(lastText(sent), /sudah diganti, pakai pesan terbaru/);
  await mod.handleConfirmCallback(c, 'confirm_cancel:' + baru);
  assert.equal(db.pending(c.chat), null);
  assert.match(lastText(sent), /Dibatalkan\. Tidak ada yang disimpan/);
  // Ganti dompet dan kategori dengan nonce lama juga ditolak.
  await mod.startPreview(c, draft('Makan', 1000));
  const kini = db.pending(c.chat);
  for (const data of ['confirm_wallet:' + lama, 'set_cat_1:' + lama, 'confirm_edit_cat:' + lama, 'confirm_back:' + lama]) {
    await mod.handleConfirmCallback(c, data);
    assert.match(lastText(sent), /sudah diganti, pakai pesan terbaru/, data);
    assert.deepEqual(db.pending(c.chat), kini, data);
  }
});

test('T1: ganti dompet ketuk ganda hanya mengganti sekali', async () => {
  const { db, sent, mod } = setup();
  await mod.startPreview(c, draft('Makan', 25000));
  const n = db.pending(c.chat).nonce;
  await Promise.all([
    mod.handleConfirmCallback(c, 'confirm_wallet:' + n),
    mod.handleConfirmCallback(c, 'confirm_wallet:' + n),
  ]);
  const p = db.pending(c.chat);
  assert.equal(p.wallet_id, 'w2');
  assert.notEqual(p.nonce, n);
  assert.equal(sent.filter((m) => /Saya pahami/.test(m.text)).length, 2, 'pratinjau awal + satu pratinjau baru');
  assert.equal(sent.filter((m) => /sudah diganti/.test(m.text)).length, 1);
});

test('T1: callback lama tanpa nonce ditolak ramah, tanpa menyimpan atau menghapus', async () => {
  const { db, sent, saved, mod } = setup();
  await mod.startPreview(c, draft('Makan', 25000));
  const before = db.pending(c.chat);
  for (const data of ['confirm_save', 'confirm_cancel', 'confirm_back', 'confirm_wallet', 'confirm_edit_cat', 'set_cat_0']) {
    assert.equal(await mod.handleConfirmCallback(c, data), true, data);
    assert.match(lastText(sent), /pratinjau versi lama/, data);
  }
  assert.equal(saved.length, 0);
  assert.deepEqual(db.pending(c.chat), before);
  for (const data of ['mk:home', 'cmd_saldo', 'confirm_savex:abcdefabcdef', 'set_cat_x:abcdefabcdef', 'confirm_save:ABCDEF123456']) {
    assert.equal(await mod.handleConfirmCallback(c, data), false, data);
  }
});

test('T1: pending di chat yang sama tetapi milik akun lain tidak bisa disimpan atau diubah', async () => {
  const { db, saved, mod } = setup();
  await mod.startPreview(c, draft('Makan', 25000));
  const n = db.pending(c.chat).nonce;
  const lain = { ...c, uid: 'akun-lain' };
  await mod.handleConfirmCallback(lain, 'confirm_save:' + n);
  await mod.handleConfirmCallback(lain, 'set_cat_1:' + n);
  await mod.handleConfirmCallback(lain, 'confirm_cancel:' + n);
  assert.equal(saved.length, 0);
  assert.equal(db.pending(c.chat).nonce, n);
  assert.equal(db.pending(c.chat).kategori, 'Makan');
});

test('T1: wiring — satu pintu pending, index.ts mendelegasikan, tanpa callback statis', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.ts'));
  for (const f of files) {
    const src = read(f.slice(0, -3));
    if (f !== 'confirm.ts') {
      assert.doesNotMatch(src, /setTemp\([^,()]+,\s*'pending'/, `${f}: pending hanya dibuat lewat startPreview`);
      assert.doesNotMatch(src, /'(confirm_(save|cancel|back|wallet|edit_cat))'|set_cat_\$\{/, `${f}: callback tanpa nonce`);
    }
  }
  const index = read('index');
  assert.match(index, /if \(await handleConfirmCallback\(c, data\)\) return;/);
  assert.match(index, /import \{ handleConfirmCallback \} from '\.\/confirm\.ts';/);
  for (const f of ['ai', 'commands']) {
    assert.match(read(f), /await startPreview\(c, pend\);/, f);
    assert.match(read(f), /import \{ startPreview \} from '\.\/confirm\.ts';/, f);
  }
  const confirm = read('confirm');
  assert.match(confirm, /\.delete\(\)\s*\.eq\('chat_id', c\.chat\)\.eq\('kind', 'pending'\)\.eq\('payload->>uid', c\.uid\)\s*\.eq\('payload->>nonce', nonce\)\.gt\('expires_at', new Date\(\)\.toISOString\(\)\)/);
  assert.match(confirm, /await saveTx\(c, p, 'tgconfirm:' \+ nonce\)/);
});
