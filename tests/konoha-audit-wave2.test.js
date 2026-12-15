const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const delegatedJs = fs.readFileSync('web/ui-delegated-actions.js', 'utf8');
const authJs = fs.readFileSync('web/supabase-auth.js', 'utf8');
const accountJs = fs.readFileSync('web/ui-feat-account.js', 'utf8');
const formHtml = fs.readFileSync('src/form.html', 'utf8');
const dashboardHtml = fs.readFileSync('src/dashboard.html', 'utf8');
const indexHtml = fs.readFileSync('src/Index.html', 'utf8');
const settingsHtml = fs.readFileSync('src/settings.html', 'utf8');
const i18nHtml = fs.readFileSync('src/i18n.html', 'utf8');
const botAiTs = fs.readFileSync('supabase/functions/telegram-bot/ai.ts', 'utf8');
const botCmdsTs = fs.readFileSync('supabase/functions/telegram-bot/commands.ts', 'utf8');
const botIndexTs = fs.readFileSync('supabase/functions/telegram-bot/index.ts', 'utf8');
const botJobsTs = fs.readFileSync('supabase/functions/telegram-bot/jobs.ts', 'utf8');

function createStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    _map: map,
    get length() { return map.size; },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

function createFakeIdb() {
  const stores = new Map([
    ['pending_transactions', { keyPath: 'localId', data: new Map() }],
    ['pin_lock_state', { keyPath: 'key', data: new Map() }]
  ]);
  const later = (fn) => setTimeout(fn, 0);
  const makeReq = () => ({ result: undefined, onsuccess: null, onerror: null });
  const db = {
    objectStoreNames: ['pending_transactions', 'pin_lock_state'],
    transaction(name) {
      const rec = stores.get(name);
      return {
        objectStore() {
          return {
            getAll() {
              const req = makeReq();
              req.result = [...rec.data.values()];
              later(() => req.onsuccess && req.onsuccess({ target: req }));
              return req;
            },
            delete(k) {
              const req = makeReq();
              rec.data.delete(k);
              later(() => req.onsuccess && req.onsuccess({ target: req }));
              return req;
            },
            clear() {
              const req = makeReq();
              rec.data.clear();
              later(() => req.onsuccess && req.onsuccess({ target: req }));
              return req;
            }
          };
        }
      };
    }
  };
  return { stores, openOfflineDb: async () => db };
}

test('Konoha Wave 2 P1: ui-delegated-actions mengaktifkan Enter/Space pada role="button" dan memblokir fungsi berbahaya', () => {
  const listeners = {};
  const sandbox = {
    console,
    setTimeout,
    setInterval,
    document: {
      addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  let toggled = 0;
  let serverCalled = 0;
  let fetched = 0;
  sandbox.toggleHeroNominal = () => { toggled += 1; };
  sandbox.callServer = () => { serverCalled += 1; };
  sandbox._rawCallServer = () => { serverCalled += 1; };
  sandbox.fetch = () => { fetched += 1; };

  vm.runInNewContext(delegatedJs, sandbox);

  assert.ok(Array.isArray(listeners.keydown) && listeners.keydown.length === 1, 'listener keydown harus terpasang');

  const makeTarget = (tagName, attrs) => ({
    tagName,
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    closest: (sel) => (sel === '[data-action]' && attrs['data-action'] ? makeTarget(tagName, attrs) : null)
  });
  const roleBtn = makeTarget('P', { role: 'button', 'data-action': 'toggleHeroNominal' });

  for (const key of ['Enter', ' ']) {
    let prevented = false;
    listeners.keydown[0]({
      type: 'keydown',
      key,
      target: roleBtn,
      preventDefault: () => { prevented = true; }
    });
    assert.equal(prevented, true, `key "${key}" harus memanggil preventDefault()`);
  }
  assert.equal(toggled, 2, 'Enter dan Space harus memicu toggleHeroNominal');

  // Tombol native <button> dan tombol Escape tidak boleh memicu handler keydown tambahan.
  let escPrevented = false;
  listeners.keydown[0]({ type: 'keydown', key: 'Escape', target: roleBtn, preventDefault: () => { escPrevented = true; } });
  listeners.keydown[0]({ type: 'keydown', key: 'Enter', target: makeTarget('BUTTON', { role: 'button', 'data-action': 'toggleHeroNominal' }), preventDefault: () => {} });
  assert.equal(escPrevented, false);
  assert.equal(toggled, 2);

  // Blokir aksi berbahaya & prototype chain.
  for (const bad of ['callServer', '_rawCallServer', 'fetch', 'eval', 'toString']) {
    const evilEl = makeTarget('DIV', { 'data-action': bad, 'data-args': '["hack"]' });
    sandbox.dispatchDelegatedAction(evilEl, { type: 'click' });
  }
  assert.equal(serverCalled, 0, 'callServer/_rawCallServer tidak boleh dipanggil dari data-action');
  assert.equal(fetched, 0, 'fetch tidak boleh dipanggil dari data-action');
});

test('Konoha Wave 2 P1: layout sticky tombol form mobile, role #kalenderGrid, kontras tombol bahasa dark mode, dan sync <html lang>', () => {
  assert.match(formHtml, /bottom-\[calc\(4\.75rem\+var\(--safe-area-inset-bottom,env\(safe-area-inset-bottom,0px\)\)\)\]/);
  assert.doesNotMatch(dashboardHtml, /id="kalenderGrid"[^>]*role="grid"/);
  assert.match(dashboardHtml, /id="kalenderGrid"[^>]*role="region"/);
  for (const html of [indexHtml, settingsHtml]) {
    const langBtns = html.match(/data-lang-btn="(?:id|en)"[^>]*>/g) || [];
    assert.equal(langBtns.length, 2);
    for (const tag of langBtns) {
      assert.match(tag, /dark:text-slate-300/);
    }
  }
  assert.match(i18nHtml, /btn\.classList\.toggle\('dark:text-slate-300',\s*!isActive\)/);
  assert.match(i18nHtml, /document\.addEventListener\('DOMContentLoaded'[\s\S]*document\.documentElement\.lang\s*=\s*currentLang/);
});

test('Konoha Wave 2 P2: hapus akun permanen menyapu antrean lokal, arsip PIN, dan store IDB akun terkait saja', async () => {
  assert.match(accountJs, /logout\(\{\s*force:\s*true,\s*purgeDeletedAccount:\s*true\s*\}\)/);
  const encU1 = encodeURIComponent('u1');
  const storage = createStorage({
    mk_last_user_id: 'u1',
    mk_widget_show_balance: '1',
    mk_app_pin_hash: 'hash-u1',
    mk_app_pin_salt: 'salt-u1',
    mk_pin_data_key_wrap: 'wrap-u1',
    ['mk_offline_pin_archive_v2:' + encU1]: '{"mk_pin_data_key_wrap":"wrap-u1"}',
    ['mk_offline_pin_archive_v2:' + encU1 + ':history:1']: 'old',
    ['mk_offline_pin_retired_v2:' + encU1 + ':1']: 'ret',
    ['mk_offline_pin_disabled_v2:' + encU1]: '1',
    ['mk_offline_tx_journal_v1_' + encU1]: '{"items":[]}',
    ['mk_offline_tx_tombstones_v1_' + encU1]: '{}',
    ['mk_offline_pin_archive_v2:' + encodeURIComponent('u2')]: '{"mk_pin_data_key_wrap":"wrap-u2"}',
    mk_offline_tx_queue_v1: JSON.stringify([
      { localId: 'q1', ownerId: 'u1', op: 'api_addTransaction' },
      { localId: 'q2', ownerId: 'u2', op: 'api_addTransaction' }
    ])
  });
  const fakeIdb = createFakeIdb();
  fakeIdb.stores.get('pending_transactions').data.set('q1', { localId: 'q1', ownerId: 'u1' });
  fakeIdb.stores.get('pending_transactions').data.set('q2', { localId: 'q2', ownerId: 'u2' });
  fakeIdb.stores.get('pin_lock_state').data.set('attempts', { key: 'attempts', count: 2 });

  const sandbox = {
    console,
    crypto: webcrypto,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    localStorage: storage,
    sessionStorage: createStorage(),
    navigator: { onLine: true },
    document: { addEventListener: () => {}, getElementById: () => null },
    history: { replaceState: () => {} },
    location: { pathname: '/', search: '', hash: '', reload: () => { sandbox._reloaded = true; } },
    __mkAuthUserId: 'u1',
    __mkFeat: { openOfflineDb: fakeIdb.openOfflineDb },
    __mkSb: {
      sb: { auth: { signOut: async () => ({ error: null }), onAuthStateChange: () => {} } },
      fail: () => {},
      resolveReady: () => {},
      showCoreNotice: async () => {}
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(authJs, sandbox);

  await sandbox.logout({ force: true, purgeDeletedAccount: true });
  assert.equal(storage.getItem('mk_last_user_id'), null);
  assert.equal(storage.getItem('mk_widget_show_balance'), null);
  assert.equal(storage.getItem('mk_offline_pin_archive_v2:' + encU1), null);
  assert.equal(storage.getItem('mk_offline_pin_archive_v2:' + encU1 + ':history:1'), null);
  assert.equal(storage.getItem('mk_offline_pin_retired_v2:' + encU1 + ':1'), null);
  assert.equal(storage.getItem('mk_offline_pin_disabled_v2:' + encU1), null);
  assert.equal(storage.getItem('mk_offline_tx_journal_v1_' + encU1), null);
  assert.equal(storage.getItem('mk_offline_tx_tombstones_v1_' + encU1), null);
  // Data akun lain (u2) tetap utuh.
  assert.ok(storage.getItem('mk_offline_pin_archive_v2:' + encodeURIComponent('u2')));
  const remainingQueue = JSON.parse(storage.getItem('mk_offline_tx_queue_v1'));
  assert.equal(remainingQueue.length, 1);
  assert.equal(remainingQueue[0].ownerId, 'u2');
  assert.equal(fakeIdb.stores.get('pending_transactions').data.has('q1'), false);
  assert.equal(fakeIdb.stores.get('pending_transactions').data.has('q2'), true);
  assert.equal(fakeIdb.stores.get('pin_lock_state').data.size, 0);
});

test('Konoha Wave 2 P2: telegram-bot membatasi kuota free-text parse, mengisolasi tenant bot personal, dan menghapus import getWallets tak terpakai', () => {
  assert.match(botAiTs, /GEMINI_PARSE_LIMIT_PER_HOUR\s*=\s*30/);
  assert.match(botAiTs, /consumeGeminiQuota\([\s\S]*'parse'/);
  assert.match(botCmdsTs, /consumeGeminiQuota\(c\.uid,\s*'parse'\)/);
  assert.match(botIndexTs, /if\s*\(knownUid\s*&&\s*reg\.user_id\s*!==\s*knownUid\)/);
  assert.match(botIndexTs, /sendWithToken\(requestToken,\s*chat,/);
  assert.doesNotMatch(botIndexTs, /if \(!reg\) \{ await send\(chat,/);
  assert.doesNotMatch(botJobsTs, /getWallets/);
});
