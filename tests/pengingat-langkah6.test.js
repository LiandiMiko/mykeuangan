// Langkah 6 gelombang "Catat Cepat + Dipercaya" (10 Des 2026):
// pengingat cerdas opt-in bot Telegram (F2). Mengunci: bawaan
// MATI semua + opt-in per jenis, tanpa bot/chat tidak kirim,
// jam pilihan WIB, ringkasan Senin + isi dari data contoh,
// tagihan H-3/H-1 saja, nudge >=3 hari maks 1x/minggu (period
// key mingguan), haul mengikuti opt-in zakat langkah 5,
// berhenti saat tidak aktif >=6 hari/peringatan penghapusan,
// opt-out /pengingat + tombol inline, anti-dobel period key,
// migrasi penanda service-role saja, job lama daily/weekly
// tergerbangi opt-in, demo simulasi jujur, i18n ID+EN.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const R = require('../supabase/functions/telegram-bot/reminders.ts');
const FinancePro = require('../web/finance-pro.js');
const Backup = require('../web/finance-analysis-backup.js');

const read = (p) => fs.readFileSync(p, 'utf8');
// Senin 14 Des 2026 (cek: 2026-12-14 memang Senin).
const MONDAY = '2026-12-14';
const TUESDAY = '2026-12-15';

function plan(overrides = {}) {
  return R.planReminders(Object.assign({
    settings: R.normalizeReminderSettings({
      weeklySummary: true, billReminder: true, gentleNudge: true,
      haulTelegram: true, hourWib: 19, lang: 'id'
    }).settings,
    today: MONDAY,
    hourWib: 19,
    hasChat: true,
    daysInactive: 0,
    deletionWarningActive: false,
    lastTxDate: '2026-12-10',
    bills: [],
    haulOptIn: true,
    haulDate: '2026-12-21'
  }, overrides));
}

test('bawaan mati semua; normalisasi web = edge (tidak berpisah)', () => {
  const d = R.reminderDefaultSettings();
  assert.deepEqual(d, {
    weeklySummary: false, billReminder: false, gentleNudge: false,
    haulTelegram: false, hourWib: 19, lang: 'id'
  });
  assert.deepEqual(FinancePro.reminderDefaultSettings(), d);
  assert.deepEqual(FinancePro.REMINDER_HOURS_WIB, R.REMINDER_HOURS_WIB);
  for (const raw of [null, undefined, 'rusak', 42, []]) {
    assert.deepEqual(R.normalizeReminderSettings(raw).settings, d);
    assert.deepEqual(FinancePro.normalizeReminderSettings(raw).settings, d);
  }
  const mixed = { weeklySummary: true, hourWib: 7, lang: 'en' };
  assert.deepEqual(
    FinancePro.normalizeReminderSettings(mixed).settings,
    R.normalizeReminderSettings(mixed).settings);
  // Ketat: jam di luar daftar + bahasa rusak ditolak beralasan.
  const strict = R.normalizeReminderSettings({ hourWib: 3, lang: 'fr' }, { strict: true });
  assert.equal(strict.errors.length, 2);
  assert.equal(strict.settings.hourWib, 19, 'jam rusak kembali ke bawaan wajar');
  assert.equal(FinancePro.normalizeReminderSettings({ hourWib: 3 }, { strict: true }).errors.length, 1);
  assert.equal(R.anyReminderOn(d), false);
  assert.equal(FinancePro.anyReminderOn(d), false);
});

test('tanpa chat / semua mati / jam belum tiba: tidak ada kiriman', () => {
  assert.deepEqual(plan({ hasChat: false }), [], 'tanpa bot terhubung tidak dikirimi');
  assert.deepEqual(plan({
    settings: R.reminderDefaultSettings()
  }), [], 'opt-in mati semua = tidak kirim');
  assert.deepEqual(plan({ hourWib: 7 }), [], 'di luar jam pilihan tidak kirim');
  assert.deepEqual(plan({ today: '2026-02-30' }), [], 'tanggal rusak tidak kirim');
});

test('ringkasan mingguan: Senin saja, period key mingguan anti-dobel', () => {
  const monday = plan().filter((d) => d.kind === 'weekly');
  assert.equal(monday.length, 1);
  assert.equal(monday[0].periodKey, 'weekly:' + R.isoWeekKey(MONDAY));
  assert.equal(plan({ today: TUESDAY }).filter((d) => d.kind === 'weekly').length, 0);
  // Kunci minggu sama untuk Senin-Minggu yang sama, beda minggu berikutnya.
  assert.equal(R.isoWeekKey('2026-12-14'), R.isoWeekKey('2026-12-20'));
  assert.notEqual(R.isoWeekKey('2026-12-14'), R.isoWeekKey('2026-12-21'));
  assert.equal(R.isoWeekday(MONDAY), 1);
});

test('isi ringkasan dari data contoh eksak (IDR saja, bukan utang/penyesuaian)', () => {
  const data = R.computeWeeklySummary({
    today: MONDAY,
    cashBalance: 3000000,
    cycleEnd: '2026-12-31',
    transactions: [
      { tanggal: '2026-12-07', tipe: 'Pemasukan', kategori: 'Gaji', nominal: 10500000 },
      { tanggal: '2026-12-09', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 680000 },
      { tanggal: '2026-12-13', tipe: 'Pengeluaran', kategori: 'Tagihan', nominal: 420000 },
      { tanggal: '2026-12-13', tipe: 'Pengeluaran', kategori: 'UtangApp - Budi', nominal: 500000 },
      { tanggal: '2026-12-13', tipe: 'Pemasukan', kategori: 'Penyesuaian Saldo', nominal: 999000 },
      { tanggal: '2026-12-13', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 100, currency: 'USD' },
      { tanggal: '2026-12-14', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 777000 },
      { tanggal: '2026-12-06', tipe: 'Pengeluaran', kategori: 'Makanan', nominal: 555000 }
    ]
  });
  assert.equal(data.start, '2026-12-07');
  assert.equal(data.end, '2026-12-13');
  assert.equal(data.income, 10500000);
  assert.equal(data.expense, 1100000);
  assert.equal(data.txCount, 3);
  assert.equal(data.cycleDaysLeft, 18, '14..31 Des inklusif');
  assert.equal(data.safePerDay, Math.floor(3000000 / 18));
  const msg = R.weeklySummaryMessage(data, 'id');
  assert.match(msg, /Ringkasan mingguanmu/);
  assert.match(msg, /Rp 10\.500\.000/);
  assert.match(msg, /Sisa aman/);
  assert.match(msg, /\/pengingat/, 'cara mematikan selalu ikut');
  // Saldo kas tidak positif: jujur, tidak dikarang.
  const broke = R.computeWeeklySummary({
    today: MONDAY, cashBalance: -5000, cycleEnd: '2026-12-31', transactions: []
  });
  assert.equal(broke.safePerDay, null);
  assert.match(R.weeklySummaryMessage(broke, 'id'), /tidak positif/);
  assert.match(R.weeklySummaryMessage(data, 'en'), /Your week in short/);
});

test('tagihan H-3 dan H-1 saja, satu pesan gabungan, period key per isi', () => {
  const bills = [
    { label: 'Netflix', nominal: 79000, dueDate: '2026-12-17', sourceKey: 'rec:a' },
    { label: 'Listrik', nominal: 420000, dueDate: '2026-12-15', sourceKey: 'rec:b' },
    { label: 'Besok lusa', nominal: 1, dueDate: '2026-12-16', sourceKey: 'rec:c' },
    { label: 'Hari ini', nominal: 1, dueDate: '2026-12-14', sourceKey: 'rec:d' },
    { label: 'Minggu depan', nominal: 1, dueDate: '2026-12-21', sourceKey: 'rec:e' }
  ];
  const due = plan({ bills }).filter((d) => d.kind === 'bill');
  assert.equal(due.length, 1, 'H-3 + H-1 digabung satu pesan');
  assert.deepEqual(due[0].bills.map((b) => b.label), ['Netflix', 'Listrik']);
  // Run dobel hari yang sama -> period key identik (kalah klaim).
  assert.equal(plan({ bills }).find((d) => d.kind === 'bill').periodKey, due[0].periodKey);
  // Hari berikutnya Netflix jadi H-2 + Listrik H-0 (tidak dikirim
  // lagi); yang kemarin H-2 kini H-1 dan memang gilirannya.
  const tue = plan({ today: TUESDAY, bills }).filter((d) => d.kind === 'bill');
  assert.equal(tue.length, 1);
  assert.deepEqual(tue[0].bills.map((b) => b.label), ['Besok lusa']);
  const msg = R.billReminderMessage(due[0].bills, MONDAY, 'id');
  assert.match(msg, /Netflix/);
  assert.match(msg, /3 hari lagi/);
  assert.match(msg, /besok/);
  // Utang tanpa nominal: nama + tanggal saja, tanpa angka karangan.
  const debtMsg = R.billReminderMessage(
    [{ label: 'Budi', nominal: null, dueDate: '2026-12-15', sourceKey: 'debt:x' }], MONDAY, 'id');
  assert.match(debtMsg, /Budi/);
  assert.doesNotMatch(debtMsg, /Rp 0/);
});

test('nudge: belum catat >=3 hari, maks 1x/minggu, nada lembut', () => {
  const due = plan({ lastTxDate: '2026-12-11' }).filter((d) => d.kind === 'nudge');
  assert.equal(due.length, 1, 'tepat 3 hari = nudge');
  assert.equal(due[0].daysSinceTx, 3);
  assert.equal(plan({ lastTxDate: '2026-12-12' }).filter((d) => d.kind === 'nudge').length, 0,
    'baru 2 hari: belum');
  assert.equal(plan({ lastTxDate: null }).filter((d) => d.kind === 'nudge').length, 0,
    'belum pernah catat: tidak di-nudge (bukan pengguna aktif)');
  // Maks 1x/minggu: period key sama sepanjang minggu yang sama.
  const fri = plan({ today: '2026-12-18', lastTxDate: '2026-12-10' })
    .find((d) => d.kind === 'nudge');
  assert.equal(fri.periodKey, due[0].periodKey);
  const msg = R.nudgeMessage(4, 'id');
  assert.match(msg, /Tidak apa-apa sama sekali/);
  assert.match(msg, /paling banyak sekali seminggu/);
  assert.doesNotMatch(msg, /streak|putus|gagal|malas/i, 'tanpa nada menghukum');
});

test('haul: hanya bila opt-in zakat langkah 5 menyala, H-7 + hari-H', () => {
  const h7 = plan().filter((d) => d.kind === 'haul');
  assert.equal(h7.length, 1, 'haul 21 Des, hari ini 14 Des = H-7');
  assert.equal(h7[0].haulDaysLeft, 7);
  assert.deepEqual(plan({ haulOptIn: false }).filter((d) => d.kind === 'haul'), [],
    'opt-in zakat mati = tidak kirim walau kanal Telegram menyala');
  const dayH = plan({ today: '2026-12-21' }).filter((d) => d.kind === 'haul');
  assert.equal(dayH.length, 1);
  assert.equal(dayH[0].haulDaysLeft, 0);
  assert.notEqual(dayH[0].periodKey, h7[0].periodKey, 'H-7 dan hari-H dua kiriman berbeda');
  assert.equal(plan({ today: '2026-12-18' }).filter((d) => d.kind === 'haul').length, 0,
    'H-3 haul tidak dikirim (konservatif)');
  assert.match(R.haulReminderMessage('2026-12-21', 7, 'id'), /bukan fatwa/);
});

test('tidak aktif >=6 hari / peringatan penghapusan: semua pengingat berhenti', () => {
  assert.deepEqual(plan({ daysInactive: 6 }), [],
    'hari ke-6: hanya peringatan penghapusan account-cleanup, tanpa dobel');
  assert.deepEqual(plan({ daysInactive: 30 }), []);
  assert.deepEqual(plan({ deletionWarningActive: true }), []);
  assert.ok(plan({ daysInactive: 5 }).length > 0, 'hari ke-5 masih boleh');
});

test('opt-out /pengingat + tombol inline + status ID/EN', () => {
  assert.deepEqual(R.parsePengingatCommand(''), { action: 'status' });
  assert.deepEqual(R.parsePengingatCommand('status'), { action: 'status' });
  assert.deepEqual(R.parsePengingatCommand('mati'), { action: 'off', kind: 'all' });
  assert.deepEqual(R.parsePengingatCommand('matikan tagihan'), { action: 'off', kind: 'bill' });
  assert.deepEqual(R.parsePengingatCommand('off weekly'), { action: 'off', kind: 'weekly' });
  assert.deepEqual(R.parsePengingatCommand('nyala mingguan'), { action: 'on', kind: 'weekly' });
  assert.deepEqual(R.parsePengingatCommand('nyala zakat'), { action: 'on', kind: 'haul' });
  assert.deepEqual(R.parsePengingatCommand('acak'), { action: 'unknown' });
  assert.deepEqual(R.parsePengingatCommand('mati acak'), { action: 'unknown' });

  const on = R.normalizeReminderSettings({
    weeklySummary: true, billReminder: true, gentleNudge: true, haulTelegram: true
  }).settings;
  const offAll = R.withKindToggled(on, 'all', false);
  assert.equal(R.anyReminderOn(offAll), false, 'mati semua benar-benar semua');
  const offBill = R.withKindToggled(on, 'bill', false);
  assert.equal(offBill.billReminder, false);
  assert.equal(offBill.weeklySummary, true, 'jenis lain tidak ikut mati');

  const kb = R.reminderOffKeyboard('bill', 'id');
  assert.equal(kb.inline_keyboard[0][0].callback_data, 'rem_off_bill');
  assert.equal(kb.inline_keyboard[0][1].callback_data, 'rem_off_all');
  assert.match(R.pengingatStatusMessage(on, true), /Pengingatmu/);
  assert.match(R.pengingatStatusMessage({ ...on, lang: 'en' }, false), /Your reminders/);
  assert.match(R.pengingatStatusMessage(on, false), /opt-in haul zakat di aplikasi mati/);
});

test('jam WIB dari Date benar di zona mana pun proses berjalan', () => {
  // 2026-12-14T12:00:00Z = 19:00 WIB Senin.
  assert.deepEqual(R.wibNow(new Date('2026-12-14T12:00:00Z')), { date: MONDAY, hour: 19 });
  assert.deepEqual(R.wibNow(new Date('2026-12-14T17:30:00Z')), { date: TUESDAY, hour: 0 });
});

test('migrasi penanda anti-dobel: PK per periode, service-role saja', () => {
  const sql = read('supabase/migrations/20261210020000_reminder_deliveries.sql');
  assert.match(sql, /create table if not exists public\.reminder_deliveries/);
  assert.match(sql, /primary key \(user_id, kind, period_key\)/);
  assert.match(sql, /references auth\.users\(id\) on delete cascade/);
  assert.match(sql, /check \(kind in \('weekly', 'bill', 'nudge', 'haul', 'test'\)\)/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on table public\.reminder_deliveries from public, anon, authenticated/);
  assert.match(sql, /grant select, insert, delete on table public\.reminder_deliveries to service_role/);
  assert.doesNotMatch(sql, /create policy/, 'tanpa policy klien');
  assert.match(sql, /\(4, 'reminders', 'Tiap jam \(opt-in\)'\)/,
    'panel kesehatan cron memantau reminders, bukan daily/weekly basi');
});

test('job: reminders tiap jam, daily/weekly lama tergerbangi opt-in, klaim sebelum kirim', () => {
  const jobs = read('supabase/functions/telegram-bot/jobs.ts');
  assert.match(jobs, /reminders: remindersJob/);
  assert.match(jobs, /runReminders\(new Date\(\), \['nudge'\]\)/, 'daily lama = nudge tergerbangi');
  assert.match(jobs, /runReminders\(new Date\(\), \['weekly'\]\)/, 'weekly lama = ringkasan tergerbangi');
  assert.doesNotMatch(jobs, /Pengingat Malam|Streak:/, 'pesan streak tanpa opt-in sudah dicabut');
  assert.match(jobs, /'reminder_test'/);
  const bot = read('supabase/functions/telegram-bot/reminders-bot.ts');
  assert.match(bot, /claimDelivery\(uid, d\.kind, d\.periodKey/);
  assert.ok(bot.indexOf('claimDelivery(uid, d.kind') < bot.indexOf('await send(chatId, text'),
    'klaim penanda sebelum kirim');
  assert.match(bot, /fail-closed|tidak dikirim/);
  assert.match(bot, /next_recurring_occurrence_date/, 'kalender recurring server dipakai ulang');
  const schedule = read('supabase/schedule.sql');
  assert.match(schedule, /cron\.schedule\('mk-reminders', '0 \* \* \* \*'/);
  assert.doesNotMatch(schedule, /cron\.schedule\('mk-daily-reminder'/);
  assert.doesNotMatch(schedule, /cron\.schedule\('mk-weekly-report'/);
  assert.match(schedule, /cron\.unschedule\('mk-daily-reminder'\) where exists/);
});

test('perintah bot + callback terpasang di webhook', () => {
  const idx = read('supabase/functions/telegram-bot/index.ts');
  assert.match(idx, /handlePengingat/);
  assert.match(idx, /handleReminderCallback\(c, data\)/);
  assert.match(idx, /pengingat\|reminders/);
});

test('aplikasi: panel di Pengaturan dekat Telegram, demo simulasi jujur', () => {
  const settings = read('src/settings.html');
  assert.ok(settings.indexOf('openTelegramPairingModal') < settings.indexOf('reminderSettingsPanel'),
    'panel pengingat sesudah baris Telegram');
  const ui = read('web/ui-reminders.js');
  assert.match(ui, /toggleReminder/);
  assert.match(ui, /api_saveReminderSettings/);
  assert.match(ui, /api_testTelegramReminder/);
  assert.match(ui, /reminder\.bot_not_connected|bot_not_connected/);
  assert.match(ui, /haulOptIn|zakatHaul/, 'haul terhubung opt-in zakat');
  const demo = read('web/supabase-api.js');
  assert.match(demo, /api_saveReminderSettings/);
  assert.match(demo, /api_testTelegramReminder: \(\) => \(\{ success: true, simulated: true \}\)/,
    'uji kirim demo disimulasikan, bukan kirim sungguhan');
  assert.match(read('build.mjs'), /'ui-reminders\.js'/);
  const i18n = read('src/i18n.html');
  for (const key of ['reminder.title', 'reminder.how', 'reminder.weekly', 'reminder.bill',
    'reminder.nudge', 'reminder.haul', 'reminder.test', 'reminder.bot_not_connected']) {
    assert.equal(i18n.split("'" + key + "'").length - 1, 2, key + ' ada ID+EN');
  }
});

test('backup: pengingat hanya mengisi akun yang belum menyalakan apa pun', () => {
  const raw = { weeklySummary: true, billReminder: false, gentleNudge: false, haulTelegram: false, hourWib: 7, lang: 'en' };
  const filled = Backup.filterNewBackupReminderSettings(raw, null);
  assert.deepEqual(filled.added, raw);
  const kept = Backup.filterNewBackupReminderSettings(raw, { billReminder: true });
  assert.equal(kept.added, null, 'pilihan akun saat ini tidak ditimpa');
  assert.equal(kept.skipped, 1);
  assert.deepEqual(
    Backup.filterNewBackupReminderSettings({ weeklySummary: false }, null),
    { added: null, skipped: 0 }, 'backup semua mati tidak mengubah apa pun');
  assert.equal(
    Backup.filterNewBackupReminderSettings({ weeklySummary: true, hourWib: 3 }, null).added,
    null, 'jam rusak dilewati');
});
