const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

// Audit semua skill 10 Des 2026 — Kritis 1: hapus otomatis akun
// dormant harus aman bagi pengguna.
//  1. Peringatan H-1 sampai ke PENGGUNA sendiri (user_notifications
//     + bot Telegram), admin hanya menerima salinan.
//  2. Aktivitas bot Telegram/recurring terhitung (trigger database
//     pada transactions/transfers menyentuh last_activity_at).
//  3. Flag peringatan basi direset / tidak berlaku sesudah
//     pengguna aktif lagi.
//  4. Kebijakan diungkapkan di Privasi/Syarat (id+en).
// Tanggal memakai offset +07:00 eksplisit: yang diuji hari
// KALENDER WIB, sama di TZ=Asia/Jakarta maupun TZ=UTC.

const logic = require('../supabase/functions/account-cleanup/logic.ts');
const {
  DELETE_DAY, classifyUser, hasValidWarning,
  userWarningNotification, telegramWarningText, deletionDate,
} = logic;
const indexTs = fs.readFileSync('supabase/functions/account-cleanup/index.ts', 'utf8');
const migration = fs.readFileSync(
  'supabase/migrations/20261210010000_user_notifications_activity.sql', 'utf8');
const privacy = fs.readFileSync('web/privacy.html', 'utf8');
const terms = fs.readFileSync('web/terms.html', 'utf8');
const authJs = fs.readFileSync('web/supabase-auth.js', 'utf8');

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

// --- Flag basi tidak boleh menghapus tanpa peringatan baru -------------------

test('kritis1: flag peringatan basi (sebelum aktivitas terakhir) tidak berlaku', () => {
  // Diperingatkan 20 Nov, lalu pengguna aktif lagi 25 Nov, lalu
  // dorman lagi. Pada 2 Des (7 hari sejak aktivitas terakhir)
  // klasifikasinya harus 'warn' (peringatan baru), BUKAN 'delete'.
  const u = user({
    last_activity_at: '2026-11-25T10:00:00+07:00',
    deletion_warning_sent_at: '2026-11-20T02:00:00+07:00',
  });
  const now = new Date('2026-12-02T00:30:00+07:00');
  const c = classifyUser(u, now);
  assert.equal(c.daysInactive, 7);
  assert.equal(c.action, 'warn');
  assert.equal(hasValidWarning(u, c.lastChange), false);
});

test('kritis1: flag segar sesudah aktivitas terakhir tetap menghapus di hari ke-7', () => {
  const u = user({
    last_activity_at: '2026-11-25T10:00:00+07:00',
    deletion_warning_sent_at: '2026-12-01T02:00:00+07:00',
  });
  const now = new Date('2026-12-02T00:30:00+07:00');
  const c = classifyUser(u, now);
  assert.equal(c.action, 'delete');
  assert.equal(hasValidWarning(u, c.lastChange), true);
});

test('kritis1: hari ke-6 dengan flag basi diperingatkan ulang, bukan dilewati', () => {
  const u = user({
    last_activity_at: '2026-11-26T10:00:00+07:00',
    deletion_warning_sent_at: '2026-11-20T02:00:00+07:00',
  });
  const now = new Date('2026-12-02T00:30:00+07:00');
  const c = classifyUser(u, now);
  assert.equal(c.daysInactive, 6);
  assert.equal(c.action, 'warn');
});

// --- Isi peringatan pengguna -------------------------------------------------

test('kritis1: peringatan pengguna menyebut tanggal, ambang, dan cara mempertahankan', () => {
  const u = user({ last_activity_at: '2026-11-26T10:00:00+07:00' });
  const lastChange = new Date(u.last_activity_at);
  const notif = userWarningNotification(u, lastChange, 6, deletionDate(lastChange));
  assert.equal(notif.type, 'deletion_warning');
  assert.match(notif.title, /dihapus besok/);
  assert.match(notif.body, new RegExp(`${DELETE_DAY} hari`));
  assert.match(notif.body, /3 Desember 2026/);
  assert.match(notif.body, /bot Telegram/);
  assert.match(notif.body, /transaksi rutin otomatis/);
  assert.match(notif.body, /permanen/);
  const tg = telegramWarningText(u, lastChange, 6, deletionDate(lastChange));
  assert.ok(tg.includes(notif.title));
  assert.ok(tg.includes(notif.body));
});

// --- Edge Function: jalur peringatan -----------------------------------------

test('kritis1: index.ts menulis peringatan pengguna dulu, flag sesudahnya', () => {
  const userInsert = indexTs.indexOf('insertUserNotification(');
  const flagSet = indexTs.indexOf('deletion_warning_sent_at: now.toISOString()');
  assert.ok(userInsert > 0, 'insertUserNotification harus ada');
  assert.ok(flagSet > userInsert, 'flag hanya diset sesudah notifikasi pengguna tertulis');
  assert.match(indexTs, /from\('user_notifications'\)\.insert/);
  assert.match(indexTs, /sendTelegramWarning/);
  assert.match(indexTs, /telegram_chats/);
  // Salinan admin tetap dibuat.
  assert.match(indexTs, /insertAdminNotification\(\s*getAdminClient\(\), user,\s*warningNotification/);
});

// --- Migrasi: tabel, RLS, trigger aktivitas ----------------------------------

test('kritis1: migrasi user_notifications RLS own-rows tanpa insert klien', () => {
  assert.match(migration, /create table if not exists public\.user_notifications/);
  assert.match(migration, /enable row level security/);
  assert.match(migration, /user_notifications_select_own/);
  assert.match(migration, /user_notifications_update_own/);
  assert.doesNotMatch(migration, /for insert\s+to authenticated/);
  assert.match(migration, /revoke all on table public\.user_notifications from public, anon, authenticated/);
  assert.match(migration, /grant select, update on table public\.user_notifications to authenticated/);
});

test('kritis1: trigger aktivitas transactions+transfers mereset flag (bot/recurring terhitung)', () => {
  assert.match(migration, /create trigger trg_transactions_touch_activity/);
  assert.match(migration, /create trigger trg_transfers_touch_activity/);
  assert.match(migration, /after insert or update or delete on public\.transactions/);
  assert.match(migration, /after insert or update or delete on public\.transfers/);
  assert.match(migration, /deletion_warning_sent_at = null/);
  // touch_own_activity (login) juga mereset flag.
  assert.match(migration, /create or replace function public\.touch_own_activity\(\)[\s\S]*?deletion_warning_sent_at = null/);
  assert.doesNotMatch(migration, /to_regproc\(/);
});

// --- Pengungkapan Privasi/Syarat + tampilan klien ----------------------------

test('kritis1: Privasi dan Syarat mengungkapkan auto-delete id+en', () => {
  for (const doc of [privacy, terms]) {
    assert.match(doc, /7 hari kalender/);
    assert.match(doc, /7 calendar days/);
    assert.match(doc, /bot Telegram/);
    assert.match(doc, /hari ke-6/);
  }
});

test('kritis1: klien menampilkan peringatan belum dibaca sesudah login', () => {
  assert.match(authJs, /from\('user_notifications'\)/);
  assert.match(authJs, /deletion_warning/);
  assert.match(authJs, /penghapusan ini dibatalkan/);
});
