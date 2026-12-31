const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

// Fitur admin "last change": hapus otomatis akun dormant +
// NOTIFIKASI IN-APP khusus admin (worker Edge Function).
//
// Jalur email Resend DIBATALKAN 2026-11-28 — peringatan H-1 dan
// konfirmasi hapus kini ditulis edge function ke tabel
// admin_notifications dan hanya dibaca admin di panel admin.
// Tes ini mengunci penghapusan jalur Resend: tidak ada lagi
// referensi Resend di logic.ts maupun index.ts.
//
// logic.ts adalah TypeScript murni tanpa import dan tanpa Deno —
// sintaksnya erasable saja sehingga `node --test` bisa me-require()
// langsung (Node >= 22.18 type stripping) dan logika diuji apa adanya,
// bukan lewat fixture. index.ts (Deno.serve + wiring Supabase /
// notifikasi in-app) dan schedule.sql diuji lewat assertion isi
// file, mengikuti gaya guard-test repo (tests/wave2-cron.test.js).
//
// Semua tanggal di tes ini memakai offset +07:00 eksplisit supaya
// perilakunya sama di TZ=Asia/Jakarta maupun TZ=UTC: yang diuji
// adalah hari KALENDER WIB, bukan zona waktu proses.

const logic = require('../supabase/functions/account-cleanup/logic.ts');
const {
  lastChangeAt, daysInactive, formatTanggalId, wibDateString,
  classifyUser, deletionNotification, storedLang, localizeNotice,
} = logic;
const indexTs = fs.readFileSync('supabase/functions/account-cleanup/index.ts', 'utf8');
const logicTs = fs.readFileSync('supabase/functions/account-cleanup/logic.ts', 'utf8');
const scheduleSql = fs.readFileSync('supabase/schedule.sql', 'utf8');
const readMigration = (f) => fs.readFileSync('supabase/migrations/' + f, 'utf8').replace(/\r\n/g, '\n');
const graceSql = readMigration('20261230090000_dormancy_grace.sql');
// D1-sisa: kandidat di tests/sql sampai pemilik mengizinkan pemasangan,
// lalu pindah ke supabase/migrations dengan stempel yang sama.
const REBASE_MIGRATION = '20261230140000_dormancy_rebase_schedule.sql';
const REBASE_CANDIDATE = 'tests/sql/candidate-dormancy-rebase-schedule.sql';
const rebaseTerpasang = fs.existsSync('supabase/migrations/' + REBASE_MIGRATION);
const rebaseSql = rebaseTerpasang
  ? readMigration(REBASE_MIGRATION)
  : fs.readFileSync(REBASE_CANDIDATE, 'utf8').replace(/\r\n/g, '\n');

// Definisi advance_dormancy dalam satu migrasi, dari create sampai end $$;.
function advanceDef(sql) {
  const start = sql.indexOf('create or replace function public.advance_dormancy(');
  assert.ok(start >= 0, 'advance_dormancy tidak ditemukan');
  const end = sql.indexOf('end $$;', start);
  assert.ok(end > start, 'penutup end $$; tidak ditemukan');
  return sql.slice(start, end + 'end $$;'.length);
}

// --- Helper ----------------------------------------------------------------

function user(overrides = {}) {
  return {
    id: 'user-1',
    email: 'pengguna@contoh.id',
    role: 'user',
    status: 'active',
    created_at: '2026-11-01T00:00:00Z',
    last_activity_at: null,
    last_sign_in_at: null,
    deletion_warning_sent_at: null,
    ...overrides,
  };
}

/** "Sekarang" beku: Sabtu 28 Nov 2026, 00:30 WIB. */
const NOW_WIB_0030 = new Date('2026-11-28T00:30:00+07:00');

const at = d => new Date(Date.parse('2026-11-01T00:00:00+07:00')+86400000*d);
const active = user({created_at:at(0).toISOString()});
const reminded = {...active, reminder_day:7, reminder_at:at(7).toISOString()};
const held = {...reminded,status:'suspended',suspend_reason:'dormant_auto',dormant_since:active.created_at,suspended_at:at(20).toISOString()};
const warned = {...held,final_warning_at:at(29).toISOString()};
// Jadwal normal: pengingat 14 dan 21 sudah terkirim tepat waktu.
const reminded14 = {...active, reminder_day:14, reminder_at:at(14).toISOString()};
const held21 = {...held, reminder_day:21, reminder_at:at(21).toISOString()};
for(const [d,profile,action] of [[7,active,'remind'],[14,reminded,'remind'],[20,reminded14,'suspend'],[21,held,'remind'],[28,held21,'remind'],[29,held,'warn'],[30,warned,'delete']]){
  test('cleanup: midnight WIB day '+d,()=>{
    assert.notEqual(classifyUser(profile,new Date(+at(d)-1)).action,action);
    assert.equal(classifyUser(profile,at(d)).action,action);
    assert.equal(daysInactive(at(0),at(d)),d);
    assert.equal(classifyUser({...profile,role:'admin'},at(d)).action,'skip');
    assert.equal(classifyUser({...profile,status:'suspended',suspend_reason:'manual'},at(d)).action,'skip');
  });
}
test('cleanup: no duplicate notices, legacy and late rollout',()=>{
  assert.equal(classifyUser(reminded,at(7)).action,'skip');
  assert.equal(classifyUser({...held,reminder_at:at(21).toISOString(),reminder_day:21},at(21)).action,'skip');
  assert.equal(classifyUser({...active,deletion_warning_sent_at:at(6).toISOString()},at(40)).action,'remind');
  assert.equal(classifyUser({...reminded,reminder_day:40,reminder_at:at(40).toISOString()},at(40)).action,'skip');
  assert.equal(classifyUser({...held,suspended_at:at(41).toISOString()},at(41)).action,'skip');
  assert.equal(classifyUser({...held,suspended_at:at(41).toISOString()},at(42)).action,'warn');
  assert.equal(classifyUser(warned,at(29)).action,'skip');
  assert.equal(classifyUser({...warned,pending:true},at(36)).action,'skip');
  assert.equal(classifyUser({...warned,pending:true},at(37)).action,'delete');
  assert.equal(classifyUser(warned,at(30)).days,30);
  assert.match(deletionNotification(warned,at(0)).body,/30 hari/);
});

// --- Gelombang 7 K2: bahasa peringatan Telegram, K7: kode mati -------------

// Teks persis dari advance_dormancy (20261230140000) untuk cabang suspend.
const SUSPEND_NOTICE = 'Data masih tersimpan. Masuk dan minta admin membuka akun sebelum penghapusan permanen, paling cepat hari ke-30. / Account suspended. Sign in to request reinstatement before permanent deletion, no earlier than day 30.';

test('K2: storedLang hanya menerima id/en dari settings key lang', () => {
  assert.equal(storedLang('en'), 'en');
  assert.equal(storedLang(' ID '), 'id');
  assert.equal(storedLang('"en"'), 'en');
  for (const raw of [null, undefined, '', 'fr', '"', '{"lang":"en"}', 'english']) {
    assert.equal(storedLang(raw), null, String(raw));
  }
});

test('K2: localizeNotice memilih satu bahasa, tanpa bahasa tersimpan teks utuh', () => {
  assert.equal(localizeNotice(SUSPEND_NOTICE, 'en'),
    'Account suspended. Sign in to request reinstatement before permanent deletion, no earlier than day 30.');
  assert.equal(localizeNotice(SUSPEND_NOTICE, 'id'),
    'Data masih tersimpan. Masuk dan minta admin membuka akun sebelum penghapusan permanen, paling cepat hari ke-30.');
  assert.equal(localizeNotice(SUSPEND_NOTICE, null), SUSPEND_NOTICE);
  assert.equal(localizeNotice('Satu bahasa saja', 'en'), 'Satu bahasa saja');
  assert.equal(localizeNotice('a / b / c', 'en'), 'a / b / c');
  assert.equal(localizeNotice(' / English', 'id'), ' / English');
});

test('K2: setiap teks pengguna advance_dormancy terbelah tepat dua oleh " / "', () => {
  const def = advanceDef(rebaseSql);
  const texts = [...def.matchAll(/msg:=(?:format\()?'([^']+)'/g)].map((m) => m[1]);
  assert.equal(texts.length, 4, 'empat teks: pengingat suspend, pengingat aktif, suspend, peringatan akhir');
  for (const t of texts) {
    assert.equal(t.split(' / ').length, 2, t);
    assert.notEqual(localizeNotice(t, 'en'), t, 'bagian Inggris terpilih');
  }
  assert.ok(texts.includes(SUSPEND_NOTICE), 'konstanta tes sama dengan SQL');
});

test('K2: sendTelegramWarning membaca settings lang lalu melokalkan teks', () => {
  assert.match(indexTs, /\.from\('settings'\)\s*\.select\('value'\)\.eq\('user_id', userId\)\.eq\('key', 'lang'\)\.maybeSingle\(\)/);
  assert.match(indexTs, /const text = localizeNotice\(notice, await readStoredLang\(user\.id\)\);/);
  assert.match(indexTs, /body: JSON\.stringify\(\{ chat_id: chatRow\.chat_id, text \}\)/);
  const read = indexTs.slice(indexTs.indexOf('async function readStoredLang'), indexTs.indexOf('async function sendTelegramWarning'));
  assert.match(read, /catch \{\s+return null;\s+\}/, 'gagal baca bahasa tidak membatalkan kiriman');
});

test('K7: kode mati account-cleanup sudah dibuang', () => {
  assert.equal(logic.deletionDate, undefined);
  assert.doesNotMatch(logicTs, /deletionDate/);
  assert.doesNotMatch(indexTs, /supabasePublishableKey|deno-lint-ignore no-unused-vars/);
  assert.match(indexTs, /import \{ supabaseSecretKey \} from '\.\.\/_shared\/supabase-key-from-env\.ts';/);
});
test('cleanup: activity while active resets clock',()=>{
  for (const field of ['last_activity_at','last_sign_in_at','created_at']) {
    assert.equal(classifyUser({...reminded,[field]:at(19).toISOString()},at(20)).action,'skip');
  }
});

// --- Audit 094 D1-sisa: jadwal akun lama mulai dari hari ke-20 -------------

const OLD_SINCE = 'dormant_since=base,';
const NEW_SINCE = "dormant_since=greatest(base,((today-20)::timestamp at time zone 'Asia/Jakarta')),";
const NEW_REMINDER_DAY = 'reminder_day=least(coalesce(reminder_day,0),20),';
const flat = (s) => s.replace(/\s+/g, ' ').trim();

test('D1-sisa: migrasi 20261230140000 hanya mengubah dua ekspresi UPDATE suspend dari dormancy_grace', () => {
  const lama = advanceDef(graceSql);
  const baru = advanceDef(rebaseSql);
  assert.notEqual(baru, lama);
  assert.ok(lama.includes(OLD_SINCE), 'fungsi lama membekukan dormant_since=base');
  assert.ok(!baru.includes(OLD_SINCE), 'fungsi baru tidak lagi memakai dormant_since=base');
  assert.equal(baru.split(NEW_SINCE).length - 1, 1, 'ekspresi dormant_since baru tepat sekali');
  assert.equal(baru.split(NEW_REMINDER_DAY).length - 1, 1, 'ekspresi reminder_day baru tepat sekali');
  // Kembalikan dua ekspresi itu: sisanya harus sama persis dengan fungsi lama.
  assert.equal(flat(baru.replace(NEW_SINCE, OLD_SINCE).replace(NEW_REMINDER_DAY, '')), flat(lama));
  const suspend = baru.slice(baru.indexOf("elsif p_action='suspend'"), baru.indexOf("elsif p_action='warn'"));
  assert.ok(suspend.includes(NEW_SINCE) && suspend.includes(NEW_REMINDER_DAY), 'perubahan hanya di cabang suspend');
  assert.match(suspend, /or today-\(p\.reminder_at at time zone 'Asia\/Jakarta'\)::date<6 then return null; end if;/,
    'cek enam hari kalender sejak pengingat dari #111 dipertahankan');
  const tail = (sql) => sql.slice(sql.indexOf('end $$;') + 'end $$;'.length).trim();
  assert.equal(tail(rebaseSql), tail(graceSql), 'revoke dan grant sama persis');
  assert.match(tail(rebaseSql), /^revoke all on function public\.advance_dormancy\(uuid,text,int,boolean\) from public,anon,authenticated;\ngrant execute on function public\.advance_dormancy\(uuid,text,int,boolean\) to service_role;$/);
  assert.match(baru, /^create or replace function public\.advance_dormancy\(p_user uuid,p_action text,p_day int,p_preview boolean default true\)\nreturns text language plpgsql security definer set search_path='' as \$\$/);
  assert.doesNotMatch(rebaseSql, /drop function|grant execute[^;]*to (anon|authenticated)/i);
  const files = fs.readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort();
  const defs = files.filter((f) => /function public\.advance_dormancy\(/.test(readMigration(f)));
  assert.notEqual(rebaseTerpasang, fs.existsSync(REBASE_CANDIDATE), 'D1-sisa ada tepat di satu tempat: kandidat atau migrasi');
  // Q-26 meneruskan D1. Kunci rantai definisi agar migrasi lain tidak menimpanya.
  assert.deepEqual(defs.slice(-3), [
    '20261230090000_dormancy_grace.sql',
    REBASE_MIGRATION,
    '20261231090100_dormancy_reminder_catchup.sql',
  ], 'advance_dormancy harus berurutan dari grace ke rebase lalu pengingat susulan');
});

// Cermin UPDATE suspend di 20261230140000: dormant_since paling jauh
// 00.00 WIB hari ini - 20, reminder_day dipotong ke 20.
function suspendSeperti20261230140000(profile, now) {
  const floor = Date.parse(wibDateString(now) + 'T00:00:00+07:00') - 20 * 86400000;
  const base = lastChangeAt(profile).getTime();
  return {...profile, status: 'suspended', suspend_reason: 'dormant_auto',
    dormant_since: new Date(Math.max(base, floor)).toISOString(),
    reminder_day: Math.min(profile.reminder_day || 0, 20),
    suspended_at: now.toISOString(), final_warning_at: null};
}

test('D1-sisa: logic.ts sinkron dengan SQL baru, akun hari ke-100 mengikuti jadwal 21/28/29/30', () => {
  assert.equal(classifyUser(active, at(100)).action, 'remind');
  const late = {...active, reminder_day: 100, reminder_at: at(100).toISOString()};
  for (let d = 101; d <= 105; d++) assert.equal(classifyUser(late, at(d)).action, 'skip', 'hari ' + d);
  assert.deepEqual(classifyUser(late, at(106)), {action: 'suspend', days: 106});
  // Tanpa rebase (dormancy_grace), peringatan akhir jatuh sehari sesudah suspend.
  const beku = {...late, status: 'suspended', suspend_reason: 'dormant_auto', dormant_since: active.created_at,
    suspended_at: at(106).toISOString()};
  assert.equal(classifyUser(beku, at(107)).action, 'warn');
  const parked = suspendSeperti20261230140000(late, at(106));
  assert.equal(parked.dormant_since, at(86).toISOString());
  assert.equal(parked.reminder_day, 20);
  assert.deepEqual(classifyUser(parked, at(106)), {action: 'skip', days: 20});
  assert.deepEqual(classifyUser(parked, at(107)), {action: 'remind', days: 21});
  const r21 = {...parked, reminder_day: 21, reminder_at: at(107).toISOString()};
  for (let d = 108; d <= 113; d++) assert.equal(classifyUser(r21, at(d)).action, 'skip', 'hari ' + d);
  assert.deepEqual(classifyUser(r21, at(114)), {action: 'remind', days: 28});
  const r28 = {...r21, reminder_day: 28, reminder_at: at(114).toISOString()};
  assert.deepEqual(classifyUser(r28, at(115)), {action: 'warn', days: 29});
  const fin = {...r28, final_warning_at: at(115).toISOString()};
  assert.equal(classifyUser(fin, at(115)).action, 'skip');
  assert.deepEqual(classifyUser(fin, at(116)), {action: 'delete', days: 30});
  // Akun normal: suspend tepat hari ke-20, greatest() memilih base.
  const normal = {...active, reminder_day: 14, reminder_at: at(14).toISOString()};
  assert.equal(classifyUser(normal, at(20)).action, 'suspend');
  const normalParked = suspendSeperti20261230140000(normal, at(20));
  assert.equal(normalParked.dormant_since, active.created_at);
  assert.equal(normalParked.reminder_day, 14);
  assert.deepEqual(classifyUser(normalParked, at(21)), {action: 'remind', days: 21});
});

test('Review L1 audit 094: notifikasi hapus menyebut aktivitas nyata, bukan dormant_since yang dimajukan', () => {
  const lama = {...active, last_activity_at: at(0).toISOString(), reminder_day: 100, reminder_at: at(100).toISOString()};
  const parked = suspendSeperti20261230140000(lama, at(106));
  const fin = {...parked, reminder_day: 28, reminder_at: at(114).toISOString(), final_warning_at: at(115).toISOString()};
  assert.deepEqual(classifyUser(fin, at(116)), {action: 'delete', days: 30});
  // Jadwal memakai dormant_since yang dimajukan; aktivitas nyata tetap 1 Nov.
  assert.equal(lastChangeAt(fin).toISOString(), at(86).toISOString());
  const nyata = lastChangeAt({...fin, status: 'active'});
  assert.equal(nyata.toISOString(), at(0).toISOString());
  assert.match(deletionNotification(fin, nyata).body, new RegExp('Terakhir aktif pada ' + formatTanggalId(at(0))));
  assert.doesNotMatch(deletionNotification(fin, nyata).body, new RegExp(formatTanggalId(at(86))));
  assert.match(indexTs, /const lastChange = lastChangeAt\(\{ \.\.\.user, status: 'active' \}\);/);
  assert.doesNotMatch(indexTs, /const lastChange = lastChangeAt\(user\);/);
});

test('D1-sisa: Privasi dan Syarat menjelaskan transisi akun lama dalam ID dan EN', () => {
  for (const f of ['web/privacy.html', 'web/terms.html']) {
    const doc = fs.readFileSync(f, 'utf8');
    assert.match(doc, /Akun yang sudah lama tidak aktif saat penghapusan otomatis mulai dijalankan menerima pengingat lebih dulu, ditangguhkan paling cepat 6 hari kemudian, lalu mengikuti jadwal hari ke-21 sampai ke-30/, f);
    assert.match(doc, /receive a reminder first, are suspended no sooner than 6 days later, and then follow the day 21 to day 30 schedule/, f);
  }
});

// --- Kasus yang dipulihkan dari cdf29c6 (audit ulang T1/T2) ----------------

test('cleanup: akun ditahan tanpa final_warning_at di hari >= 30 tidak dihapus (fail-closed)', () => {
  for (const d of [30, 31, 37, 45]) {
    assert.equal(classifyUser(held, at(d)).action, 'warn', 'hari ' + d + ': peringatan akhir dulu');
    assert.notEqual(classifyUser({...held, pending: true}, at(d)).action, 'delete', 'hari ' + d);
  }
  // SQL juga menolak klaim tanpa peringatan akhir yang tercatat.
  const body = advanceDef(rebaseSql);
  const branch = body.slice(body.indexOf("elsif p_action='delete'"));
  assert.match(branch, /p\.final_warning_at is null/);
  assert.match(branch, /type='deletion_warning' and created_at=p\.final_warning_at/);
});

test('cleanup: tanggal yang tidak bisa dihitung -> skip, tidak ditebak', () => {
  const blank = user({created_at: null, last_activity_at: null, last_sign_in_at: null});
  assert.equal(lastChangeAt(blank), null);
  assert.deepEqual(classifyUser(blank, at(60)), {action: 'skip', days: -1});
  const rusak = user({created_at: 'bukan-tanggal', last_activity_at: '', last_sign_in_at: 'x'});
  assert.equal(lastChangeAt(rusak), null);
  assert.equal(classifyUser(rusak, at(60)).action, 'skip');
  // Suspend otomatis tanpa dormant_since: jam yang dibekukan tidak diketahui.
  assert.equal(classifyUser({...held, dormant_since: null}, at(35)).action, 'skip');
  assert.equal(classifyUser({...warned, dormant_since: 'x'}, at(35)).action, 'skip');
});

test('cleanup: pesan peringatan menyebut waktu, cara mempertahankan akun, dan sifat permanen', () => {
  const body = advanceDef(rebaseSql);
  const warn = body.slice(body.indexOf("elsif p_action='warn'"), body.indexOf("elsif p_action='delete'"));
  assert.match(warn, /kind:='deletion_warning'/);
  const msg = /msg:='([^']+)'/.exec(warn)[1];
  assert.match(msg, /paling cepat besok pukul 02\.00 WIB/, 'waktu penghapusan');
  assert.match(msg, /Masuk sekarang untuk meminta admin membuka akun/, 'cara mempertahankan akun');
  assert.match(msg, /Penghapusan permanen/, 'sifat permanen');
  assert.match(msg, /Permanent deletion may start tomorrow at 02:00 WIB\. Sign in now to request reinstatement\./);
  const remind = /format\('(Tidak aktif %s hari[^']+)'/.exec(body)[1];
  assert.match(remind, /Masuk untuk mencegah penangguhan/);
  assert.match(remind, /Penangguhan paling cepat hari ke-20/);
  const suspendMsg = /msg:='(Data masih tersimpan[^']+)'/.exec(body)[1];
  assert.match(suspendMsg, /minta admin membuka akun sebelum penghapusan permanen, paling cepat hari ke-30/);
  // Konfirmasi hapus ke admin menyatakan akun tidak bisa dipulihkan.
  const done = deletionNotification(warned, at(0)).body;
  assert.match(done, /tidak bisa dikembalikan/);
  assert.match(done, /tidak bisa dipulihkan/);
  assert.ok(done.includes(formatTanggalId(at(0))));
});

test('cleanup: index.ts dan logic.ts tanpa console.log', () => {
  for (const [name, src] of [['index.ts', indexTs], ['logic.ts', logicTs]]) {
    assert.doesNotMatch(src, /console\.log\s*\(/, `${name} tidak boleh console.log (bisa membocorkan email/ID)`);
  }
});

// --- Audit 094 I1-sisa ------------------------------------------------------

test('I1-sisa: permintaan tertunda dibaca sekali per run sebelum klasifikasi; token akun ditahan tidak didekripsi', () => {
  assert.match(indexTs, /\.from\('unsuspend_requests'\)\s*\.select\('user_id'\)\s*\.eq\('status', 'pending'\)/);
  assert.equal((indexTs.match(/await fetchPendingRequestUserIds\(\)/g) || []).length, 1, 'sekali per run');
  assert.ok(indexTs.includes('pending: pendingIds.has(p.id),'));
  const handler = indexTs.slice(indexTs.indexOf('Deno.serve('));
  assert.ok(handler.indexOf('await fetchPendingRequestUserIds()') > 0);
  assert.ok(handler.indexOf('await fetchPendingRequestUserIds()') < handler.indexOf('for (const user of users)'));
  assert.ok(handler.indexOf('classifyUser(user, now)') < handler.indexOf('await captureBotToken(user.id)'));
  // Akun yang ditahan sudah skip di klasifikasi awal, sebelum captureBotToken.
  assert.equal(classifyUser({...warned, pending: true}, at(36)).action, 'skip');
  assert.equal(classifyUser({...warned, pending: false}, at(36)).action, 'delete');
  assert.equal(logic.nextDayDate, undefined, 'kode mati nextDayDate dihapus');
  for (const stale of ['nextDayDate', 'revalidateDeletion']) {
    assert.ok(!indexTs.includes(stale) && !logicTs.includes(stale), `rujukan usang ${stale}`);
  }
});

test('cleanup: logic.ts murni — tanpa Deno, tanpa env, tanpa Resend', () => {
  assert.doesNotMatch(logicTs, /Deno\./);
  assert.doesNotMatch(logicTs, /process\.env/);
  assert.doesNotMatch(logicTs, /RESEND_API_KEY/);
  assert.doesNotMatch(logicTs, /@resend\.dev/);
  // Jalur email Resend sudah dihapus total: tidak ada lagi nama
  // Resend, URL API-nya, atau pembangun email/payload-nya.
  assert.doesNotMatch(logicTs, /RESEND/i);
  assert.doesNotMatch(logicTs, /resend/i);
  assert.doesNotMatch(logicTs, /api\.resend\.com/);
  assert.doesNotMatch(logicTs, /warningEmail|deletionEmail|buildResendPayload/);
  assert.doesNotMatch(logicTs, /CleanupEmail/);
  // Penggantinya: pembangun notifikasi in-app.

  assert.match(logicTs, /export function deletionNotification\(/);
  assert.match(logicTs, /export interface AdminNotification/);
  assert.match(logicTs, /type: 'deletion_warning' \| 'deletion_done'/);
  assert.match(logicTs, /export const APP_TIMEZONE = 'Asia\/Jakarta';/);
});

// --- Guard: index.ts (wiring) ----------------------------------------------

test('cleanup: index.ts menolak method bukan POST dan secret cron yang salah', () => {
  assert.match(indexTs, /if \(req\.method !== 'POST'\) return jsonResponse\(req, \{ error: 'Method not allowed\.' \}, 405\);/);
  assert.match(indexTs, /await safeEqual\(req\.headers\.get\('x-cron-secret'\) \?\? '', cronSecret\)/);
  assert.match(indexTs, /return jsonResponse\(req, \{ error: 'forbidden' \}, 403\);/);
  // Tanpa CRON_SECRET yang dikonfigurasi -> 500 (bukan lolos diam-diam).
  assert.match(indexTs, /if \(!cronSecret\) \{/);
  // safeEqual timing-safe: bandingkan hash SHA-256, bukan === mentah.
  assert.match(indexTs, /crypto\.subtle\.digest\('SHA-256'/);
  assert.match(indexTs, /diff \|= va\[i\] \^ vb\[i\];/);
});

test('cleanup: index.ts memakai supabase-js versi yang sama dengan telegram-bot', () => {
  assert.match(indexTs, /from 'npm:@supabase\/supabase-js@2\.119\.2';/);
  assert.match(indexTs, /from '\.\/logic\.ts';/);
});

test('cleanup: index.ts mengambil profiles + last_sign_in_at (paginasi) lalu menggabungkan', () => {
  assert.match(indexTs, /\.from\('profiles'\)/);
  assert.ok(indexTs.includes('final_warning_at,deletion_claimed_at'));
  assert.ok(indexTs.includes('auth.admin.listUsers'));
  assert.ok(indexTs.includes('last_sign_in_at: signIns.get'));
  assert.ok(indexTs.includes('from + PAGE_SIZE'));
  assert.ok(indexTs.includes('sendTelegramWarning(user,String(data))'));
  assert.doesNotMatch(indexTs,/resend/i);
});

test('cleanup: index.ts mencatat run ke cron_job_runs seperti telegram-bot', () => {
  assert.match(indexTs, /getAdminClient\(\)\.from\('cron_job_runs'\)\.insert\(/);
  assert.match(indexTs, /job, invoked_by: invokedBy, started_at: .*?, status: 'running'/);
  assert.match(indexTs, /getAdminClient\(\)\.from\('cron_job_runs'\)\.update\(/);
  assert.match(indexTs, /created_count: counts\.created/);
  assert.match(indexTs, /notified_count: counts\.notified/);
  assert.match(indexTs, /skipped_count: counts\.skipped/);
  assert.match(indexTs, /logJobRunStart\('account-cleanup', 'cron'\)/);
  // created = akun dihapus, notified = notifikasi in-app dibuat.
  assert.match(indexTs, /\{ created: deleted, notified: notificationsSent, skipped \}/);
  // Response JSON memakai nama field baru (bukan emails_sent).
  assert.match(indexTs, /notifications_sent: notificationsSent,/);
  assert.doesNotMatch(indexTs, /emails_sent|emailsSent/);
});

test('cleanup: index.ts CORS fail-closed seperti delete-account', () => {
  assert.match(indexTs, /filter\(\(s\) => s && s !== '\*'\)/);
  assert.match(indexTs, /const DEFAULT_ALLOWED_ORIGIN = 'https:\/\/liandimiko\.github\.io';/);
});

// --- Guard: schedule.sql -----------------------------------------------------

test('cleanup: schedule.sql menambah mk-account-cleanup harian 02:00 WIB dari Vault', () => {
  assert.ok(scheduleSql.includes("cron.unschedule('mk-account-cleanup')"), 'job lama di-unschedule dulu');
  assert.match(scheduleSql, /cron\.schedule\('mk-account-cleanup', '0 19 \* \* \*'/);
  assert.match(scheduleSql, /functions\/v1\/account-cleanup/);
  assert.match(scheduleSql, /'x-cron-secret', \(select decrypted_secret from vault\.decrypted_secrets where name = 'cron_secret'\)/);
  // Placeholder <PROJECT_REF> TIDAK diganti nilai asli.
  assert.match(scheduleSql, /https:\/\/<PROJECT_REF>\.supabase\.co\/functions\/v1\/account-cleanup/);
  assert.doesNotMatch(scheduleSql, /usauytablxbiktnepwsi/);
  // Langkah 6 Catat Cepat: daily/weekly tanpa opt-in diganti
  // mk-reminders tiap jam; recurring/snapshot tidak berubah.
  for (const [name, expr] of [
    ['mk-reminders', '0 * * * *'],
    ['mk-recurring', '0 18 * * *'],
    ['mk-snapshot', '0 16 * * *'],
  ]) {
    assert.ok(scheduleSql.includes(`cron.schedule('${name}', '${expr}'`), `job lama ${name} harus tetap ada`);
  }
});

test('cleanup: schedule.sql menambah mk-webauthn-purge harian 03:00 WIB (panggil SQL langsung, tanpa HTTP/secret)', () => {
  // Penutup keputusan purge yang tertunda sejak PR #16 (Gelombang 7c Item 3):
  // tantangan WebAuthn kedaluwarsa dibersihkan pg_cron langsung — fungsinya
  // sudah SECURITY DEFINER + EXECUTE hanya service_role, jadi tidak butuh
  // edge function, CRON_SECRET, atau Vault.
  // v3.20.31 (cron-health admin): badan job memanggil wrapper
  // run_webauthn_purge_logged() (migrasi 20261130010000) — purge yang
  // sama, dibungkus pencatatan ke cron_job_runs supaya panel admin
  // bisa menampilkan statusnya. Tetap panggil SQL langsung.
  assert.ok(scheduleSql.includes("cron.unschedule('mk-webauthn-purge')"), 'job lama di-unschedule dulu (terjaga)');
  assert.match(
    scheduleSql.replace(/\r\n/g, '\n'),
    /cron\.schedule\('mk-webauthn-purge', '0 20 \* \* \*', \$\$\n\s*select public\.run_webauthn_purge_logged\(\);/,
    'job harian 03:00 WIB memanggil wrapper purge ber-log',
  );
  // Tidak ada HTTP hop untuk job ini: tidak ada net.http_post di antara
  // schedule mk-webauthn-purge dan penutup $$); berikutnya.
  const purgeBlock = scheduleSql.slice(scheduleSql.indexOf("cron.schedule('mk-webauthn-purge'"));
  const purgeStmt = purgeBlock.slice(0, purgeBlock.indexOf('$$);'));
  assert.doesNotMatch(purgeStmt, /net\.http_post/, 'purge tidak boleh lewat HTTP');
  assert.doesNotMatch(purgeStmt, /cron_secret/, 'purge tidak boleh memakai CRON_SECRET');
  // Langkah 6: daily/weekly diganti mk-reminders tiap jam;
  // job lain tidak berubah.
  for (const [name, expr] of [
    ['mk-reminders', '0 * * * *'],
    ['mk-recurring', '0 18 * * *'],
    ['mk-snapshot', '0 16 * * *'],
    ['mk-account-cleanup', '0 19 * * *'],
  ]) {
    assert.ok(scheduleSql.includes(`cron.schedule('${name}', '${expr}'`), `job lama ${name} harus tetap ada`);
  }
});

test('cleanup: schedule.sql meng-guard unschedule — job yang belum ada tidak boleh error', () => {
  // Bukti 2026-11-28: cron.unschedule('mk-account-cleanup') tanpa guard
  // gagal XX000 "could not find valid entry for job" karena job itu
  // belum pernah dijadwalkan; run schedule.sql pun berhenti di situ.
  // Setiap unschedule harus dijaga where exists (cron.job).
  for (const name of [
    'mk-daily-reminder',
    'mk-weekly-report',
    'mk-recurring',
    'mk-snapshot',
    'mk-account-cleanup',
    'mk-webauthn-purge',
  ]) {
    assert.ok(
      scheduleSql.includes(
        `cron.unschedule('${name}') where exists (select 1 from cron.job where jobname = '${name}')`,
      ),
      `unschedule ${name} harus dijaga where exists (cron.job)`,
    );
  }
  // Tidak boleh ada lagi unschedule telanjang (tanpa where exists).
  // Baris komentar (contoh di akhir file) dikecualikan.
  const bare = scheduleSql
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('--'))
    .filter((line) => /cron\.unschedule\('[^']+'\);?\s*$/.test(line));
  assert.deepEqual(bare, [], 'tidak boleh ada cron.unschedule tanpa guard');
  // Komentar lama yang salah ("tidak error, mengembalikan false") harus sudah diperbaiki.
  assert.doesNotMatch(scheduleSql, /tidak error \(mengembalikan false\)/);
});

for (const offset of [0,1,2,3,4,5,6]) {
  test('akun lama hari ke-100, jeda pengingat +' + offset + ' hari WIB', () => {
    const old = {...active, reminder_at:at(100).toISOString(), reminder_day:100};
    assert.equal(classifyUser(old,at(100+offset)).action,offset===6?'suspend':'skip');
  });
}
test('hari pengingat palsu tidak mempersingkat jarak kalender',()=>{
  // Q-26: reminder_day 7 di hari 100 = pengingat 14 belum terkirim, jadi
  // pengingat menyusul dulu, bukan penangguhan.
  assert.equal(classifyUser({...reminded,reminder_at:at(99).toISOString()},at(100)).action,'remind');
  assert.equal(classifyUser({...reminded,reminder_day:14,reminder_at:at(99).toISOString()},at(100)).action,'skip');
});
test('hari ke-14 sampai ke-20 memenuhi tepat enam hari',()=>{
  assert.equal(classifyUser({...active,reminder_at:at(14).toISOString(),reminder_day:14},at(20)).action,'suspend');
});
test('permintaan tertunda setelah penangguhan terlambat tetap mendapat jeda',()=>{
  const late = {...warned,suspended_at:at(106).toISOString(),final_warning_at:at(107).toISOString(),pending:true};
  assert.equal(classifyUser(late,at(108)).action,'skip');
  assert.equal(classifyUser(late,at(115)).action,'delete');
});
