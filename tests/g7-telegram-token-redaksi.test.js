// Audit v3.30-3.42 · S2: token bot pribadi tidak boleh ikut ke log Edge
// lewat error jaringan fetch yang memuat URL lengkap.
const test = require('node:test');
const assert = require('node:assert/strict');
const {stripTypeScriptTypes} = require('node:module');
const vm = require('node:vm');
const fs = require('node:fs');

const dir = 'supabase/functions/telegram-bot/';
const read = name => fs.readFileSync(dir+name+'.ts','utf8');
const core = read('core');
const TOKEN = '123456789:AAH-rahasia_pribadi';

function loadCore(fetch) {
  // Gelombang 8: telegramFetch tinggal di _shared (diimpor core.ts); blok
  // core dimulai dari redactBotToken dan helper bersama disisipkan nyata.
  assert.match(core,/^import \{ telegramFetch \} from '\.\.\/_shared\/telegram-fetch\.ts';$/m);
  const start = core.indexOf('export function redactBotToken');
  assert.ok(start > 0,'redactBotToken ada');
  const block = fs.readFileSync('supabase/functions/_shared/telegram-fetch.ts','utf8') + '\n' + core.slice(start,core.indexOf('export async function tg('));
  const env = {fetch, AbortSignal, JSON, console:{error(){}}};
  vm.runInNewContext(stripTypeScriptTypes(block).replace(/^export /gm,''),env);
  return env;
}
const leakyFetch = async url => { throw new TypeError('error sending request for url ('+url+'): connection reset'); };

test('kegagalan jaringan tgWithToken tetap melempar tanpa token', async () => {
  const {tgWithToken} = loadCore(leakyFetch);
  const err = await tgWithToken(TOKEN,'sendMessage',{chat_id:1}).then(()=>null,e=>e);
  assert.ok(err,'kegagalan jaringan tetap melempar');
  assert.equal(err.message,'telegram sendMessage network: TypeError');
  assert.ok(!String(err.stack).includes(TOKEN));
  assert.equal(err.cause,undefined,'error asli berisi URL tidak ikut dibawa');
});

test('HTTP error tetap false dan sukses tetap true', async () => {
  const fail = loadCore(async () => ({ok:false,status:403,text:async()=>'Forbidden'}));
  assert.equal(await fail.tgWithToken(TOKEN,'sendMessage',{}),false);
  const ok = loadCore(async () => ({ok:true}));
  assert.equal(await ok.tgWithToken(TOKEN,'sendMessage',{}),true);
});

test('redaksi log menyamarkan token di URL bot dan file', () => {
  const {redactBotToken} = loadCore(leakyFetch);
  const e = new TypeError('error sending request for url (https://api.telegram.org/bot'+TOKEN+'/sendPhoto)');
  e.stack = e.message+'\n    at https://api.telegram.org/file/bot'+TOKEN+'/photos/x.jpg';
  const out = redactBotToken(e);
  assert.ok(!out.includes(TOKEN));
  assert.match(out,/\/bot<redacted>\/sendPhoto/);
  assert.match(out,/\/file\/bot<redacted>\/photos/);
  assert.equal(redactBotToken('biasa saja'),'biasa saja');
});

test('semua fetch api.telegram.org di bot lewat telegramFetch dan log handler diredaksi', () => {
  for (const file of fs.readdirSync(dir).filter(f=>f.endsWith('.ts'))) {
    const src = fs.readFileSync(dir+file,'utf8');
    assert.doesNotMatch(src,/[^.\w]fetch\(\s*[`'"]https:\/\/api\.telegram\.org/,file);
  }
  const index = read('index');
  assert.match(index,/console\.error\('handler error', redactBotToken\(e\)\)/);
  assert.match(index,/console\.error\('webhook error', redactBotToken\(e\)\)/);
});
