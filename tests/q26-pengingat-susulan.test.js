// Q-26 (audit kualitas v3.30-3.42): pengingat hari 14/21/28 menyusul bila
// cron melewatkan hari tepatnya. Satu pengingat per run, tanpa dobel, dan
// penangguhan tidak pernah lebih cepat dari aturan dormancy_grace.
// Kandidat SQL di tests/sql sampai pemilik mengizinkan pemasangan, lalu
// pindah ke supabase/migrations dengan stempel yang sama.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { classifyUser } = require('../supabase/functions/account-cleanup/logic.ts');

const MIGRATION = 'supabase/migrations/20261231090100_dormancy_reminder_catchup.sql';
const CANDIDATE = 'tests/sql/candidate-dormancy-reminder-catchup.sql';
const REGRESSION = 'tests/sql/dormancy-reminder-catchup-regression.sql';
const read = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const terpasang = fs.existsSync(MIGRATION);
const sql = read(terpasang ? MIGRATION : CANDIDATE);
const lama = read('supabase/migrations/20261230140000_dormancy_rebase_schedule.sql');
const runner = read('tests/sql/ci-run-release-migrations.sh');

const advanceDef = (s) => {
  const start = s.indexOf('create or replace function public.advance_dormancy(');
  assert.ok(start >= 0, 'advance_dormancy tidak ditemukan');
  return s.slice(start);
};

const PERUBAHAN = [
  ['if d not in (21,28) or prior>=d then return null; end if;',
    'if d<21 or d>=29 or prior>=(case when d>=28 then 28 else 21 end) then return null; end if;'],
  ['if prior>0 and (d<>14 or prior>=14) then return null; end if;',
    'if prior>0 and (d<14 or prior>=14) then return null; end if;'],
  ['if auto or d<20 or prior<7 or d-prior<6',
    'if auto or d<20 or prior<14 or d-prior<6'],
];

const at = (d) => new Date(Date.parse('2026-11-01T00:00:00+07:00') + 86400000 * d);
const iso = (d) => at(d).toISOString();
const active = {
  id: 'u', email: 'u@contoh.id', role: 'user', status: 'active',
  created_at: iso(0), last_activity_at: null, last_sign_in_at: null, deletion_warning_sent_at: null,
};
const held = (reminderDay, reminderAt) => ({
  ...active, status: 'suspended', suspend_reason: 'dormant_auto', dormant_since: iso(0),
  suspended_at: iso(20), reminder_day: reminderDay, reminder_at: iso(reminderAt),
});

test('Q-26: kandidat ada di tepat satu tempat dan runner mengulang regresi dormancy di atasnya', () => {
  assert.notEqual(terpasang, fs.existsSync(CANDIDATE), 'dormancy_reminder_catchup ada di kandidat atau migrasi, tidak keduanya');
  const line = `apply ${terpasang ? MIGRATION : CANDIDATE}\n`;
  assert.equal(runner.split(line).length - 1, 1, 'runner memasang kandidat tepat sekali');
  assert.ok(runner.indexOf(line) > runner.indexOf('apply supabase/migrations/20261230140000_dormancy_rebase_schedule.sql\n'));
  const after = runner.slice(runner.indexOf(line));
  for (const f of ['tests/sql/dormancy-grace-regression.sql', 'tests/sql/dormancy-rebase-schedule-regression.sql', REGRESSION]) {
    assert.ok(after.includes(`apply ${f}\n`), `${f} dijalankan sesudah kandidat`);
  }
});

test('Q-26: advance_dormancy sama dengan 20261230140000 kecuali tiga syarat', () => {
  const baru = advanceDef(sql);
  const asal = advanceDef(lama);
  let balik = baru;
  for (const [dulu, kini] of PERUBAHAN) {
    assert.equal(baru.split(kini).length - 1, 1, kini);
    assert.ok(asal.includes(dulu), dulu);
    balik = balik.replace(kini, dulu);
  }
  assert.equal(balik, asal, 'selain tiga syarat itu badan fungsi, revoke, dan grant tidak berubah');
  assert.doesNotMatch(sql, /grant execute[^;]*to (anon|authenticated)/i);
});

test('Q-26: hari 15 tanpa pengingat 14, pengingat menyusul sekali dan suspend tidak lebih cepat', () => {
  const r7 = { ...active, reminder_day: 7, reminder_at: iso(7) };
  assert.deepEqual(classifyUser(r7, at(15)), { action: 'remind', days: 15 });
  const r15 = { ...active, reminder_day: 15, reminder_at: iso(15) };
  for (let d = 15; d <= 20; d++) assert.equal(classifyUser(r15, at(d)).action, 'skip', 'hari ' + d);
  assert.deepEqual(classifyUser(r15, at(21)), { action: 'suspend', days: 21 });
  // Aturan lama menangguhkan r7 di hari 20; sekarang pengingat 14 dulu.
  assert.equal(classifyUser(r7, at(20)).action, 'remind');
  const r14 = { ...active, reminder_day: 14, reminder_at: iso(14) };
  assert.equal(classifyUser(r14, at(19)).action, 'skip');
  assert.deepEqual(classifyUser(r14, at(20)), { action: 'suspend', days: 20 }, 'jadwal normal tidak berubah');
});

test('Q-26: pengingat 21/28 tertangguh menyusul, satu per run, hari 29 tetap peringatan akhir', () => {
  assert.equal(classifyUser(held(14, 14), at(21)).action, 'remind');
  assert.equal(classifyUser(held(14, 14), at(22)).action, 'remind', 'pengingat 21 menyusul di hari 22');
  for (let d = 22; d <= 27; d++) assert.equal(classifyUser(held(22, 22), at(d)).action, 'skip', 'hari ' + d);
  assert.equal(classifyUser(held(22, 22), at(28)).action, 'remind');
  assert.equal(classifyUser(held(14, 14), at(28)).action, 'remind', '21 dan 28 terlewat: satu pengingat');
  assert.equal(classifyUser(held(28, 28), at(28)).action, 'skip', 'tidak dobel');
  assert.equal(classifyUser(held(14, 14), at(29)).action, 'warn');
  assert.equal(classifyUser(held(14, 14), at(20)).action, 'skip', 'hari 20 bukan pengingat');
});

test('Q-26: janji pengingat 7/14/21/28 di privasi dan syarat, regresi SQL lengkap', () => {
  for (const f of ['web/privacy.html', 'web/terms.html']) {
    assert.ok(read(f).includes('on days 7, 14, 21 and 28'), f);
  }
  const reg = read(REGRESSION);
  for (const needle of ["'pengingat 14 menyusul di hari 15'", "'tidak ada pengingat dobel di hari yang sama'",
    "'ditangguhkan enam hari sesudah pengingat susulan'", "'tanpa pengingat 14 tidak ditangguhkan'",
    "'pengingat 21 menyusul di hari 22'", "'bukan dua pengingat sekaligus'"]) {
    assert.ok(reg.includes(needle), needle);
  }
  assert.match(reg, /^rollback;$/m);
});
