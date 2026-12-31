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

const lifecycle=fs.readFileSync('supabase/migrations/20261228160000_dormancy.sql','utf8');
test('kritis1: final notice and claim are SQL guarded',()=>{
  for(const clause of ['for update','p.final_warning_at<=p.suspended_at','created_at=p.final_warning_at',
    "type='deletion_warning'",'insert into public.user_notifications','p.reminder_at>=base',
    "and status='active'",'one_pending_per_user',"interval '24 hours'",'deletion_claimed_at is null',
    'revoke all on public.unsuspend_requests from public,anon,authenticated','grant update(read_at)']) {
    assert.ok(lifecycle.includes(clause),clause);
  }
  assert.ok(indexTs.includes('advance_dormancy'));
});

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
    assert.match(doc, /30 hari kalender/);
    assert.match(doc, /30 calendar days/);
    assert.match(doc, /bot Telegram/);
    assert.match(doc, /hari ke-29/);
  }
});

test('kritis1: klien menampilkan peringatan belum dibaca sesudah login', () => {
  assert.match(authJs, /from\('user_notifications'\)/);
  assert.match(authJs, /deletion_warning/);
  // G7 K2: teksnya pindah ke kamus I18N (ID + EN); klien memanggil kuncinya.
  assert.match(authJs, /authT\('dormancy\.active_text'\)/);
  assert.match(fs.readFileSync('src/i18n.html', 'utf8'), /'dormancy\.active_text': 'Akunmu aktif\. Jadwal penghapusan ini dibatalkan\.'/);
});
