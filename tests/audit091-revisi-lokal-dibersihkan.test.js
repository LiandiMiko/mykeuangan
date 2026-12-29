// I2 (audit ulang 29 Des 2026): revisi lokal terenkripsi (IndexedDB
// 'mk-personal-revisions', ui-feat-backup.js) dibersihkan saat logout dan
// saat hapus akun berhasil (hapus akun memanggil logout dengan
// purgeDeletedAccount). Hanya salinan akun yang keluar yang dibuang;
// database dihapus utuh bila tidak ada salinan akun lain.
// purgeLocalRevisions dijalankan apa adanya dengan IndexedDB tiruan.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const auth = read('web/supabase-auth.js');
const backup = read('web/ui-feat-backup.js');
const account = read('web/ui-feat-account.js');

// IndexedDB tiruan minimal: event dipicu asinkron seperti di browser.
function fakeIdb({ failOpen = false, hang = false } = {}) {
  const dbs = new Map();
  const calls = [];
  const later = (fn) => setTimeout(fn, 0);
  return {
    dbs, calls,
    open(name, version) {
      calls.push(['open', name, version]);
      const req = {};
      if (hang) return req;
      later(() => {
        if (failOpen) { req.onerror?.(); return; }
        const isNew = !dbs.has(name);
        if (isNew) dbs.set(name, new Map());
        const stores = dbs.get(name);
        const db = {
          closed: false,
          createObjectStore(s) { stores.set(s, new Map()); },
          close() { db.closed = true; calls.push(['close', name]); },
          transaction(s) {
            if (!stores.has(s)) throw new Error('NotFoundError');
            const data = stores.get(s);
            const tx = {
              objectStore() {
                return {
                  delete(k) { data.delete(k); },
                  count() { const r = {}; later(() => { r.result = data.size; }); return r; },
                };
              },
            };
            later(() => later(() => tx.oncomplete?.()));
            return tx;
          },
        };
        req.result = db;
        if (isNew) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
    deleteDatabase(name) {
      calls.push(['deleteDatabase', name]);
      const req = {};
      later(() => { dbs.delete(name); req.onsuccess?.(); });
      return req;
    },
  };
}

function loadPurge() {
  const start = auth.indexOf("const LOCAL_REVISIONS_DB = 'mk-personal-revisions';");
  const end = auth.indexOf('  // K3: logout(opts)', start);
  assert.ok(start > 0 && end > start, 'purgeLocalRevisions ditemukan');
  const sandbox = { window: { indexedDB: null }, setTimeout, Promise };
  vm.runInNewContext(auth.slice(start, end) + '\nthis.purgeLocalRevisions = purgeLocalRevisions;', sandbox);
  return sandbox.purgeLocalRevisions;
}

function seed(idb, owners) {
  const copies = new Map(owners.map((uid) => [uid, [{ at: '2026-12-29T00:00:00Z', envelope: { ct: 'x' } }]]));
  idb.dbs.set('mk-personal-revisions', new Map([['copies', copies]]));
}

test('I2: satu-satunya pemilik keluar -> database revisi dihapus utuh', async () => {
  const purge = loadPurge();
  const idb = fakeIdb();
  seed(idb, ['akun-a']);
  assert.equal(await purge('akun-a', idb, 500), true);
  assert.equal(idb.dbs.has('mk-personal-revisions'), false);
  assert.deepEqual(idb.calls.filter((c) => c[0] === 'deleteDatabase'), [['deleteDatabase', 'mk-personal-revisions']]);
  assert.ok(idb.calls.some((c) => c[0] === 'close'), 'koneksi ditutup sebelum deleteDatabase');
});

test('I2: salinan akun lain di perangkat yang sama tidak ikut terhapus', async () => {
  const purge = loadPurge();
  const idb = fakeIdb();
  seed(idb, ['akun-a', 'akun-b']);
  assert.equal(await purge('akun-a', idb, 500), true);
  const copies = idb.dbs.get('mk-personal-revisions').get('copies');
  assert.deepEqual([...copies.keys()], ['akun-b']);
  assert.equal(idb.calls.filter((c) => c[0] === 'deleteDatabase').length, 0);
});

test('I2: tanpa database lama tidak meninggalkan database kosong', async () => {
  const purge = loadPurge();
  const idb = fakeIdb();
  assert.equal(await purge('akun-a', idb, 500), true);
  assert.equal(idb.dbs.size, 0);
});

test('I2: tanpa uid, tanpa IndexedDB, gagal buka, atau macet -> resolve false tanpa menahan logout', async () => {
  const purge = loadPurge();
  const idb = fakeIdb();
  seed(idb, ['akun-a']);
  assert.equal(await purge('', idb, 500), false);
  assert.equal(await purge('akun-a', null, 500), false);
  assert.equal(idb.calls.length, 0);
  assert.equal(idb.dbs.get('mk-personal-revisions').get('copies').size, 1);
  assert.equal(await purge('akun-a', fakeIdb({ failOpen: true }), 500), false);
  const t0 = Date.now();
  assert.equal(await purge('akun-a', fakeIdb({ hang: true }), 50), false);
  assert.ok(Date.now() - t0 < 1000);
});

test('I2: logout dan hapus akun memanggil pembersihan revisi', () => {
  const logout = auth.slice(auth.indexOf('window.logout = async function (opts)'), auth.indexOf('core.bootAuth = function'));
  const guard = logout.indexOf('await guardOfflineQueueBeforeLogout()');
  const purgeDeleted = logout.indexOf('await purgeDeletedAccountLocalData(deletingUid)');
  const archive = logout.indexOf('archiveQueuePin(deletingUid)');
  const revisi = logout.indexOf('await purgeLocalRevisions(deletingUid)');
  const signOut = logout.indexOf('await sb.auth.signOut()');
  assert.ok(guard > 0 && purgeDeleted > guard && archive > guard, 'urutan pemeriksaan antrean tetap');
  assert.ok(revisi > purgeDeleted && revisi > archive, 'revisi dibuang sesudah logout dipastikan lanjut');
  assert.ok(signOut > revisi, 'sebelum sesi ditutup');
  assert.match(logout, /try \{\s*await purgeLocalRevisions\(deletingUid\);\s*\} catch/);
  // Kedua alur hapus akun keluar lewat logout purgeDeletedAccount.
  assert.equal((account.match(/await root\.logout\(\{ force: true, purgeDeletedAccount: true \}\)/g) || []).length, 2);
  // Nama database dan store sama dengan penulisnya.
  assert.ok(backup.includes("root.indexedDB.open('mk-personal-revisions', 1)"));
  assert.ok(backup.includes("createObjectStore('copies')"));
  assert.ok(backup.includes('store.put(list, uid)'), 'kunci store = uid pemilik');
});
