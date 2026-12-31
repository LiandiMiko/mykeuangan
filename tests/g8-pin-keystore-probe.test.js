const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Review akatsuki G8 (R2): hasPinKeystoreKey() di native-bridge tidak
// boleh menelan error plugin menjadi `false`. ui-feat-account.js
// (isPinHwKeyMissing) membaca `false` sebagai "kunci PASTI hilang" lalu
// menghapus PIN aktif dan memaksa verifikasi password. Error Keystore
// sesaat harus dilempar supaya pemanggil memperlakukannya sebagai
// "kunci ada" (komentar di isPinHwKeyMissing).

const bridgeJs = fs.readFileSync('web/native-bridge.js', 'utf8');

function loadBridge(plugin) {
  const store = new Map();
  // Native baru dinyalakan sesudah modul dimuat: init bridge butuh DOM.
  let native = false;
  const sandbox = {
    console, setTimeout, clearTimeout,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    Capacitor: { isNativePlatform: () => native, getPlatform: () => 'android', Plugins: { NativeBiometric: plugin } }
  };
  sandbox.window = sandbox;
  vm.runInNewContext(bridgeJs, sandbox);
  native = true;
  return sandbox;
}

test('G8 R2: error plugin hasPinKey dilempar, bukan dilaporkan sebagai kunci hilang', async () => {
  const sandbox = loadBridge({
    async hasPinKey() { const e = new Error('Keystore sibuk'); e.code = 'crypto_failed'; throw e; },
    async pinKeyHmac() { return { hmac: 'ab'.repeat(32) }; }
  });
  await assert.rejects(sandbox.hasPinKeystoreKey(), (err) => err.code === 'pepper_failed');
});

test('G8 R2: jawaban plugin tetap diteruskan apa adanya', async () => {
  let exists = true;
  const sandbox = loadBridge({
    async hasPinKey() { return { exists }; },
    async pinKeyHmac() { return { hmac: 'ab'.repeat(32) }; }
  });
  assert.equal(await sandbox.hasPinKeystoreKey(), true);
  exists = false;
  assert.equal(await sandbox.hasPinKeystoreKey(), false);
});

test('G8 R2: isPinHwKeyMissing memperlakukan error probe sebagai kunci ada', () => {
  const accountJs = fs.readFileSync('web/ui-feat-account.js', 'utf8');
  const start = accountJs.indexOf('async function isPinHwKeyMissing()');
  assert.ok(start > 0);
  const body = accountJs.slice(start, accountJs.indexOf('\n  }', start));
  assert.match(body, /catch \(_\) \{ return false; \}/);
});
