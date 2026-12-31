// Audit v3.30-3.42 · S2 di Edge selain telegram-bot: token bot (bersama,
// pribadi tersimpan, atau yang baru ditempel pengguna di telegram-setup)
// tidak boleh ikut ke log Edge lewat error jaringan fetch yang memuat URL.
const test = require('node:test');
const assert = require('node:assert/strict');
const { stripTypeScriptTypes } = require('node:module');
const vm = require('node:vm');
const fs = require('node:fs');

const FUNCS = ['admin-password', 'admin-user-ops', 'delete-account', 'telegram-setup', 'account-cleanup'];
const read = (f) => fs.readFileSync(`supabase/functions/${f}/index.ts`, 'utf8');
const TOKEN = '123456789:AAH-rahasia_pribadi';
const leakyFetch = async (url) => { throw new TypeError('error sending request for url (' + url + '): connection reset'); };

// Gelombang 8: helper pindah ke _shared/telegram-fetch.ts; tiap fungsi
// mengimpornya. Harness memuat berkas bersama itu (pola _shared di tes vm
// lain), dan tes di bawah memastikan fungsi memang memakai impor itu.
const SHARED = fs.readFileSync('supabase/functions/_shared/telegram-fetch.ts', 'utf8');
const IMPORT_RE = /^import \{ telegramFetch \} from '\.\.\/_shared\/telegram-fetch\.ts';$/m;

function loadHelper(src, fetch) {
  assert.match(src, IMPORT_RE, 'fungsi mengimpor telegramFetch bersama');
  src = SHARED.replace(/^export /m, '');
  const start = src.indexOf('async function telegramFetch');
  assert.ok(start >= 0, 'helper telegramFetch ada');
  const end = src.indexOf('\n}\n', start) + 3;
  const env = { fetch };
  vm.runInNewContext(stripTypeScriptTypes(src.slice(start, end)), env);
  return env.telegramFetch;
}

for (const f of FUNCS) {
  test(`S2 ${f}: semua fetch api.telegram.org lewat telegramFetch`, () => {
    const src = read(f);
    assert.doesNotMatch(src, /[^.\w]fetch\(\s*[`'"]https:\/\/api\.telegram\.org/, 'tidak ada fetch Telegram mentah');
    assert.match(src, /telegramFetch\(`https:\/\/api\.telegram\.org\/bot\$\{token\}/);
    // Setiap URL bertoken hanya boleh muncul langsung sebagai argumen telegramFetch.
    const uses = src.split('api.telegram.org/bot').length - 1;
    const wrapped = (src.match(/telegramFetch\(`https:\/\/api\.telegram\.org\/bot/g) || []).length;
    assert.equal(wrapped, uses, 'URL api.telegram.org/bot di luar telegramFetch');
  });

  test(`S2 ${f}: error jaringan dilempar ulang tanpa token dan tanpa cause`, async () => {
    const tf = loadHelper(read(f), leakyFetch);
    const err = await tf('https://api.telegram.org/bot' + TOKEN + '/sendMessage', {}, 'sendMessage').then(() => null, (e) => e);
    assert.ok(err, 'kegagalan jaringan tetap melempar');
    assert.equal(err.message, 'telegram sendMessage network: TypeError');
    assert.ok(!String(err.stack).includes(TOKEN));
    assert.equal(err.cause, undefined);
    const ok = loadHelper(read(f), async () => ({ ok: true }));
    assert.equal((await ok('u', {}, 'x')).ok, true, 'respons sukses diteruskan apa adanya');
  });
}

test('S2: catch yang mencatat error Telegram tidak mencatat objek error mentah', () => {
  assert.match(read('admin-password'), /console\.error\('admin-password: notify telegram gagal', \(e as Error\)\?\.message \?\? 'Error'\);/);
  assert.match(read('admin-user-ops'), /console\.error\('admin-user-ops: notify telegram gagal', \(e as Error\)\?\.message \?\? 'Error'\);/);
  assert.match(read('delete-account'), /console\.error\('delete-account: gagal mencabut webhook bot', \(e as Error\)\?\.message \?\? 'Error'\);/);
  const setup = read('telegram-setup');
  const line = setup.match(/console\.error\('telegram-setup error', action, ([^;]+)\);/);
  assert.ok(line, 'log telegram-setup ditemukan');
  const redact = vm.runInNewContext('(e) => ' + stripTypeScriptTypes(line[1]));
  const out = redact(new TypeError('error sending request for url (https://api.telegram.org/bot' + TOKEN + '/getMe)'));
  assert.ok(!out.includes(TOKEN), 'token tersamar di log telegram-setup');
  assert.match(out, /\/bot<redacted>\/getMe/);
});
