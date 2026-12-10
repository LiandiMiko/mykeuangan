// Langkah 9 gelombang Catat Cepat + Dipercaya (temuan S2 auditor
// penantang 10 Des 2026): revalidasi sesaat sebelum deleteUser.
// Kandidat dipilih dari snapshot awal run; pengguna yang aktif lagi
// DI TENGAH run tidak boleh terhapus. Logika murni diuji langsung,
// wiring index.ts diuji statis (pola guard-test repo).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { classifyUser, revalidateDeletion } = require('../supabase/functions/account-cleanup/logic.ts');
const indexTs = fs.readFileSync('supabase/functions/account-cleanup/index.ts', 'utf8');

// Sekarang: 10 Des 2026 02:00 WIB (jam cron). Kandidat: terakhir
// aktif 2 Des (8 hari), diperingatkan 9 Des -> sah dihapus.
const NOW = new Date('2026-12-10T02:00:00+07:00');
function candidate(overrides = {}) {
  return {
    id: 'user-1',
    email: 'pengguna@contoh.id',
    role: 'user',
    status: 'active',
    created_at: '2026-11-01T00:00:00Z',
    last_activity_at: '2026-12-02T10:00:00+07:00',
    last_sign_in_at: '2026-12-02T09:00:00+07:00',
    deletion_warning_sent_at: '2026-12-09T02:00:00+07:00',
    ...overrides,
  };
}

test('revalidasi: data segar identik + masih kandidat hapus -> lolos', () => {
  const c = candidate();
  assert.equal(classifyUser(c, NOW).action, 'delete');
  const r = revalidateDeletion(c, candidate(), NOW);
  assert.equal(r.ok, true);
  assert.equal(r.reason, 'revalidasi-lolos');
  // Format cap waktu beda tapi momen sama (+07:00 vs Z) tetap lolos.
  const fresh = candidate({ last_activity_at: '2026-12-02T03:00:00Z' });
  assert.equal(revalidateDeletion(c, fresh, NOW).ok, true);
});

test('revalidasi: aktivitas tiba di tengah run (bot/recurring menyentuh profil) -> batal', () => {
  // Trigger transaksi/transfer: last_activity_at = sekarang + flag reset.
  const fresh = candidate({
    last_activity_at: '2026-12-10T01:59:00+07:00',
    deletion_warning_sent_at: null,
  });
  const r = revalidateDeletion(candidate(), fresh, NOW);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'revalidasi-aktivitas-baru');
});

test('revalidasi: login baru di tengah run -> batal', () => {
  const fresh = candidate({ last_sign_in_at: '2026-12-10T01:58:00+07:00' });
  const r = revalidateDeletion(candidate(), fresh, NOW);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'revalidasi-login-baru');
});

test('revalidasi: aktivitas baru yang flag-nya belum tereset tetap batal', () => {
  // last_activity bergerak tapi masih >= 7 hari lalu dan flag masih
  // sah sesudahnya: klasifikasi segar tetap 'delete', tetapi data
  // berubah sejak snapshot -> jangan hapus berdasarkan daftar basi.
  const fresh = candidate({ last_activity_at: '2026-12-02T11:00:00+07:00' });
  assert.equal(classifyUser(fresh, NOW).action, 'delete');
  const r = revalidateDeletion(candidate(), fresh, NOW);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'revalidasi-aktivitas-baru');
});

test('revalidasi: flag peringatan hilang / basi -> batal', () => {
  const hilang = revalidateDeletion(candidate(), candidate({ deletion_warning_sent_at: null }), NOW);
  assert.equal(hilang.ok, false);
  assert.equal(hilang.reason, 'revalidasi-peringatan-hilang');
  // Flag lebih tua dari perubahan terakhir = sisa masa dorman lama.
  const basi = revalidateDeletion(candidate(), candidate({
    deletion_warning_sent_at: '2026-12-01T02:00:00+07:00',
  }), NOW);
  assert.equal(basi.ok, false);
  assert.equal(basi.reason, 'revalidasi-peringatan-basi');
});

test('revalidasi: gagal baca / profil hilang / id beda -> batal (fail-closed)', () => {
  for (const fresh of [null, undefined]) {
    const r = revalidateDeletion(candidate(), fresh, NOW);
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'revalidasi-profil-tidak-ditemukan');
  }
  const beda = revalidateDeletion(candidate(), candidate({ id: 'user-2' }), NOW);
  assert.equal(beda.ok, false);
  assert.equal(beda.reason, 'revalidasi-id-berbeda');
});

test('revalidasi: role/status berubah di tengah run -> batal', () => {
  const jadiAdmin = revalidateDeletion(candidate(), candidate({ role: 'admin' }), NOW);
  assert.equal(jadiAdmin.ok, false);
  assert.match(jadiAdmin.reason, /^revalidasi-tidak-lagi-kandidat-hapus:admin-dikecualikan$/);
  const suspended = revalidateDeletion(candidate(), candidate({ status: 'suspended' }), NOW);
  assert.equal(suspended.ok, false);
  assert.match(suspended.reason, /^revalidasi-tidak-lagi-kandidat-hapus:status-bukan-active$/);
  const emailBerubah = revalidateDeletion(candidate(), candidate({ email: 'baru@contoh.id' }), NOW);
  assert.equal(emailBerubah.ok, false);
  assert.equal(emailBerubah.reason, 'revalidasi-data-berubah:email');
});

test('revalidasi: index.ts membaca ulang + fail-closed sebelum deleteUser', () => {
  // Baca ulang profil segar + last_sign_in_at segar per kandidat.
  assert.match(indexTs, /async function fetchFreshUser\(userId: string\)/);
  assert.match(indexTs, /\.eq\('id', userId\)\s*\.maybeSingle\(\)/);
  assert.match(indexTs, /auth\.admin\.getUserById\(userId\)/);
  // Gagal membaca = catat error + lewati (tidak menghapus).
  assert.match(indexTs, /catch \(e\) \{\s*const msg = String\(\(e as Error\)\.message \|\| e\);\s*errors\.push\(`revalidasi \$\{user\.id\}: \$\{msg\}`\);\s*skipped\+\+;\s*continue;/);
  // Revalidasi gagal = batal + hitung, lanjut kandidat lain.
  assert.match(indexTs, /if \(!revalidation\.ok\) \{[\s\S]*?revalidationCancelled\+\+;[\s\S]*?continue;/);
  assert.match(indexTs, /revalidation_cancelled: revalidationCancelled/);
  // Revalidasi SEBELUM deleteUser; pembersihan bot/berkas SESUDAHNYA
  // supaya pembatalan tidak merusak pengguna yang masih hidup.
  const revalIdx = indexTs.indexOf('revalidateDeletion(user, fresh, new Date())');
  const deleteIdx = indexTs.indexOf('auth.admin.deleteUser(user.id)');
  const revokeIdx = indexTs.indexOf('await revokeBotWebhook(user.id, botToken);');
  const removeIdx = indexTs.indexOf('await removeReceiptFiles(getAdminClient(), receiptPaths);');
  assert.ok(revalIdx > 0 && revalIdx < deleteIdx && deleteIdx < revokeIdx && deleteIdx < removeIdx);
});
