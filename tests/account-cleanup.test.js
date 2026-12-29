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
  APP_TIMEZONE, WARNING_DAY, DELETE_DAY,
  lastChangeAt, daysInactive, deletionDate, nextDayDate, formatTanggalId,
  classifyUser, selectCandidates, warningNotification, deletionNotification,
} = logic;
const indexTs = fs.readFileSync('supabase/functions/account-cleanup/index.ts', 'utf8');
const logicTs = fs.readFileSync('supabase/functions/account-cleanup/logic.ts', 'utf8');
const scheduleSql = fs.readFileSync('supabase/schedule.sql', 'utf8');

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
for(const [d,profile,action] of [[7,active,'remind'],[14,reminded,'remind'],[20,reminded,'suspend'],[21,held,'remind'],[28,held,'remind'],[29,held,'warn'],[30,warned,'delete']]){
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
  assert.equal(deletionDate(at(0)).getTime(),at(30).getTime());
  assert.match(deletionNotification(warned,at(0)).body,/30 hari/);
});
test('cleanup: activity while active resets clock',()=>{
  for (const field of ['last_activity_at','last_sign_in_at','created_at']) {
    assert.equal(classifyUser({...reminded,[field]:at(19).toISOString()},at(20)).action,'skip');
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
  assert.equal(classifyUser({...reminded,reminder_at:at(99).toISOString()},at(100)).action,'skip');
});
test('hari ke-14 sampai ke-20 memenuhi tepat enam hari',()=>{
  assert.equal(classifyUser({...active,reminder_at:at(14).toISOString(),reminder_day:14},at(20)).action,'suspend');
});
test('permintaan tertunda setelah penangguhan terlambat tetap mendapat jeda',()=>{
  const late = {...warned,suspended_at:at(106).toISOString(),final_warning_at:at(107).toISOString(),pending:true};
  assert.equal(classifyUser(late,at(108)).action,'skip');
  assert.equal(classifyUser(late,at(115)).action,'delete');
});
