const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Sprint 1 Security Lockdown — Tim C (isolasi + dokumen).
// Item 1: bootstrap admin terkontrol (first-user-wins dicabut, promosi
// hanya via admin-user-ops / SQL manual pemilik) + sinkronisasi README.
// Item 2: probe isolasi dua akun (scripts/probe-sprint1-isolasi-dua-akun.mjs).
// Gaya tes mengikuti repo: asersi statis atas SQL/JS/README untuk hal
// yang tidak bisa dieksekusi tanpa Postgres + JWT asli. Bukti perilaku
// dengan dua akun demo HANYA dari probe (matriks matrix.json/matrix.md
// di ~/workspace/sprint1-c-evidence) — node --test TIDAK menggantikannya.
//
// BATASAN JUJUR: tes ini mengunci DOKUMEN + KODE yang menjamin isolasi,
// bukan menjalankan RLS itu sendiri. Isolasi runtime dibuktikan probe
// (26 tabel x SELECT/INSERT/UPDATE/DELETE + semua RPC klien).

const MIGRATIONS_DIR = 'supabase/migrations';
const README = fs.readFileSync('README.md', 'utf8');
const SETUP_DOC = fs.readFileSync('docs/SETUP.md', 'utf8');
const SUPABASE_README = fs.readFileSync('supabase/README.md', 'utf8');
const ADMIN_USER_OPS = fs.readFileSync('supabase/functions/admin-user-ops/index.ts', 'utf8');
const PROBE = fs.readFileSync('scripts/probe-sprint1-isolasi-dua-akun.mjs', 'utf8');

const EXPECTED_MIGRATIONS = [
  '20261012000000_bot.sql',
  '20261013000000_bot_lock.sql',
  '20261114000000_multiuser_onboarding.sql',
  '20261114000001_telegram_pairings.sql',
  '20261115000000_admin_panel_hardening.sql',
  '20261115040200_application_hardening.sql',
  '20261116000000_financial_goals_and_transaction_search.sql',
  '20261117000000_wallets_asset_purchases.sql',
  '20261118000000_comprehensive_upgrade.sql',
  '20261120000000_hardening_assets_profile_wallets.sql',
  '20261124000000_oauth_onboarding_display_name.sql',
  '20261125000000_normalize_categories_and_search.sql',
  '20261125120000_admin_audit_and_telegram_unlink.sql',
  '20261128000000_wave1_admin_hardening.sql',
  '20261128010000_wave2_cron_job_runs.sql',
  '20261128020000_wave2_offline_idempotency.sql',
  '20261128030000_wave2_personal_telegram_bots.sql',
  '20261128040000_wave3_database.sql',
  '20261128050000_wave3_transfer_rpc.sql',
  '20261128060000_wave3_restore_rpc.sql',
  '20261128070000_wave3_webauthn.sql',
  '20261128080000_wave4_low_hardening.sql',
  '20261128090000_wave4_cycle_for_date_revoke_fix.sql',
  '20261128100000_admin_last_activity_cleanup.sql',
  '20261128110000_admin_notifications.sql',
  '20261128120000_admin_revoke_user_sessions.sql',
  '20261128130000_optimistic_locking.sql',
  '20261128140000_hotfix_ambiguous_id.sql',
  '20261129010000_hotfix_prevent_admin_lockout.sql',
  '20261129020000_hotfix_asset_on_conflict.sql',
  '20261129030000_hotfix_history_triggers_delete.sql',
  '20261130010000_cron_health_admin.sql',
  '20261130120000_sprint1_db_hardening.sql',
  '20261130180000_sprint1_wallet_balance_checks.sql',
  '20261130200000_sprint1_security_definer_reapply.sql',
  '20261201020000_sprint1_rpc_notfound_hardening.sql',
  '20261201030000_pin_default_wallet_search_path.sql',
  '20261201040000_wallet_ownership_and_privileges.sql',
  '20261201070000_financial_rpc_active_account.sql',
  '20261201100000_financial_insert_locking.sql',
  '20261201110000_atomic_recurring.sql',
  '20261201120000_financial_rpc_idempotency.sql',
  '20261201130000_financial_balance_precision.sql',
  '20261201140000_restore_integrity.sql',
  '20261202001000_theme_catalog.sql',
  '20261202013613_wallet_delete_preserve_transfer_fees.sql',
  '20261202015528_wallet_delete_choose_compatible_replacement.sql',
  '20261203090000_sprint2_pnl_split_recurring_rollover.sql',
  '20261203120000_sprint3_credit_wallets_and_workspaces.sql',
  '20261205160100_restore_feature_metadata.sql',
  '20261205160200_recurring_frequency_posting.sql',
  '20261205160300_atomic_split_transactions.sql',
  '20261205160400_workspace_ledger_lifecycle.sql',
  // 7 Des malam: check constraint saldo awal diganti trigger supaya
  // rename dompet legacy bersaldo awal negatif tidak ditolak.
  '20261207221500_wallet_rename_legacy_negative_opening.sql',
  // Gelombang 1 roadmap 7 Des: RPC agregat all-time read-only +
  // indeks (user_id,tanggal) — fondasi muat bertahap.
  '20261207235000_financial_aggregates.sql',
  // Gelombang 2 update besar: lampiran foto struk (bucket privat + RLS).
  '20261208010000_receipt_attachments.sql',
  // Gelombang 4 update besar: recurring interval fleksibel/ends/skip.
  '20261208020000_recurring_flexible.sql',
  '20261208030000_multi_currency_wallets.sql',
  // Gelombang 6 update besar: bukti re-auth segar operasi admin.
  '20261208040000_admin_reauth.sql',
    '20261208050000_recurring_idr_wallet_guard.sql',
    '20261208060000_grant_hardening.sql',
    '20261210010000_user_notifications_activity.sql',
    // Langkah 6 Catat Cepat: penanda anti-dobel pengingat opt-in.
    '20261210020000_reminder_deliveries.sql',
    '20261210030000_activation_counts.sql',
    // Tambal lag putaran 2 langkah 4: RPC muat awal satu round-trip
    // + indeks recurring/assets + bungkus (select auth.uid()) policy.
    '20261210040000_initial_data_rpc.sql',
    // Tambal drift 11 Des: RPC snapshot probe drift (service_role saja).
    '20261211120000_migration_drift_probe.sql',
    // Rotasi kunci K1 15 Des: S1 rate limit, S2 kuota Gemini
    // persisten, S5 role probe baca-saja.
    '20261215090000_rate_limit_refresh_prices.sql',
    '20261215090100_gemini_quota_persistent.sql',
    '20261215090200_drift_probe_readonly_role.sql',
    // C3 tambal 15 Des: cabut grant INSERT profiles + drop
    // policy mati admins_update_profiles.
    '20261215140000_profiles_insert_grant_hardening.sql',
    // Audit 23 Des 2026: waktu ganti password untuk guard re-auth.
    '20261223120000_password_changed_at.sql',
    // Gelombang 1 v3.27: initplan is_active_user(), batas password
    // hapus akun, RPC tulis transaksi satu round-trip.
    '20261227090000_rls_active_user_initplan.sql',
    '20261227090100_delete_account_password_attempts.sql',
    '20261227090200_transaction_write_rpc_v2.sql',
    // Gelombang 2 v3.28: pencatat error klien, alarm cron mati,
    // retensi log pg_cron.
    '20261227130000_client_errors.sql',
    '20261227130100_cron_watchdog_alerts.sql',
    '20261227130200_cron_log_retention.sql',
    '20261228160000_dormancy.sql',
    '20261229110000_telegram_pending_kinds.sql',
    '20261230090000_dormancy_grace.sql',
    '20261230130000_fx_rates_daily.sql',
    '20261230130100_setting_write_token.sql',
    // Audit 094 D1-sisa: jadwal akun lama dormancy mulai hari ke-20.
    '20261230140000_dormancy_rebase_schedule.sql',
    '20261230163805_debt_archive.sql',
    '20261230180000_watchdog_skip_paused_cron.sql',
    // Gelombang 7: advisor database dan pengingat dormancy menyusul.
    '20261231090000_g7_db_advisor.sql',
    '20261231090100_dormancy_reminder_catchup.sql',
    '20270101090000_g8_receipt_integrity.sql',
    '20270101090100_g8_admin_log_email_mask.sql',
    '20270101090200_g8_telegram_unpaired.sql',
    '20270101090300_g8_edge_errors.sql',
];

const TABLES_26 = [
  'admin_audit_logs', 'admin_notifications', 'asset_value_history', 'assets',
  'budgets', 'categories', 'cron_job_runs', 'entities',
  'financial_goal_history', 'financial_goals', 'portfolio_snapshots',
  'profiles', 'recurring', 'settings', 'telegram_bots', 'telegram_chats',
  'telegram_otp_creation_attempts', 'telegram_pairing_attempts',
  'telegram_pairings', 'telegram_pending', 'telegram_updates',
  'transactions', 'transfers', 'wallets', 'webauthn_challenges',
  'webauthn_credentials',
];

const RPCS_CLIENT = [
  'transfer_between_wallets', 'create_asset_with_expense', 'top_up_asset',
  'liquidate_asset', 'contribute_to_goal', 'save_budget_checked',
  'delete_wallet_checked', 'delete_wallet', 'delete_category',
  'rename_category_with_transactions', 'rename_entity_with_transactions',
  'search_user_transactions',
  'get_admin_platform_stats', 'get_admin_notifications',
  'get_admin_user_activity', 'get_cron_job_health',
  'verify_admin_audit_log_chain', 'mark_admin_notification_read',
  'admin_unlink_user_telegram', 'admin_log_action',
  'admin_revoke_user_sessions', 'telegram_otp_hash', 'telegram_otp_pepper',
  'purge_expired_telegram_pairings', 'purge_expired_webauthn_challenges',
  'run_webauthn_purge_logged', 'consume_telegram_pairing_attempt',
  'replace_telegram_pairing', 'touch_own_activity',
  'update_own_display_name', 'restore_backup', 'cycle_for_date',
  'is_admin', 'is_active_user',
];

function migrationFiles() {
  return fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
}

function handleNewUserDefinitions() {
  // [[namaFile, badanFungsi]] untuk tiap definisi handle_new_user().
  const out = [];
  for (const f of migrationFiles()) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
    const start = sql.indexOf('create or replace function public.handle_new_user()');
    if (start < 0) continue;
    const end = sql.indexOf('$$;', start);
    assert.ok(end >= 0, `${f}: penutup $$; handle_new_user() tidak ditemukan`);
    out.push([f, sql.slice(start, end + 3)]);
  }
  return out;
}

/* ============================================================
   1. Inventaris migrasi — daftar aktual origin/main
   ============================================================ */

test('1. daftar migrasi di supabase/migrations/ = sesuai inventaris terpin', () => {
  assert.deepEqual(migrationFiles(), EXPECTED_MIGRATIONS);
});

test('2. pohon migrasi docs/SETUP.md mencantumkan semua file (tidak ada yang hilang)', () => {
  const treeStart = SETUP_DOC.indexOf('│   └── migrations/');
  assert.ok(treeStart >= 0, 'pohon migrations tidak ditemukan di docs/SETUP.md');
  const treeEnd = SETUP_DOC.indexOf('├── docs/', treeStart);
  assert.ok(treeEnd > treeStart, 'akhir pohon migrations tidak ditemukan');
  const tree = SETUP_DOC.slice(treeStart, treeEnd);
  for (const f of EXPECTED_MIGRATIONS) {
    assert.ok(tree.includes(f), `pohon docs/SETUP.md kehilangan migrasi ${f}`);
  }
});

test('3. setiap migrasi punya langkah bernomor di docs/SETUP.md (Step 2a/2b, 3–54)', () => {
  for (const f of EXPECTED_MIGRATIONS) {
    assert.ok(
      SETUP_DOC.includes(`-- Jalankan isi file: supabase/migrations/${f}`),
      `tidak ada langkah migrasi docs/SETUP.md untuk ${f}`,
    );
  }
  assert.ok(SETUP_DOC.includes('#### Step 2a'), 'Step 2a (bot) hilang');
  assert.ok(SETUP_DOC.includes('#### Step 2b'), 'Step 2b (bot lock) hilang');
  assert.ok(SETUP_DOC.includes('#### Step 32'), 'Step 32 (cron-health) hilang');
  assert.ok(SETUP_DOC.includes('#### Step 33'), 'Step 33 (Sprint 1 cek saldo) hilang');
  assert.ok(SETUP_DOC.includes('#### Step 34'), 'Step 34 (Sprint 1 Tim A) hilang');
  assert.ok(SETUP_DOC.includes('#### Step 35'), 'Step 35 (Sprint 1 integrasi definer) hilang');
  assert.ok(SETUP_DOC.includes('#### Step 36'), 'Step 36 (hardening RPC kategori) hilang');
  assert.ok(SETUP_DOC.includes('#### Step 37'), 'Step 37 (default wallet search path) hilang');
  assert.ok(SETUP_DOC.includes('#### Step 38'), 'Step 38 (wallet ownership) hilang');
  assert.ok(SETUP_DOC.includes('#### Step 39'), 'Step 39 (active account RPC) hilang');
  assert.ok(SETUP_DOC.includes('#### Step 40'), 'Step 40 (insert locking) hilang');
  assert.ok(SETUP_DOC.includes('#### Step 41'), 'Step 41 (atomic recurring) hilang');
  assert.ok(SETUP_DOC.includes('#### Step 42'), 'Step 42 (financial idempotency) hilang');
  assert.ok(SETUP_DOC.includes('#### Step 43'), 'Step 43 (financial precision) hilang');
  assert.ok(SETUP_DOC.includes('#### Step 44'), 'Step 44 (restore integrity) hilang');
  assert.ok(SETUP_DOC.includes('#### Step 54'), 'Step 54 (rename dompet legacy) hilang');
});

/* ============================================================
   2. Item 1 — first-user-wins dicabut, bootstrap terkontrol
   ============================================================ */

test('4. definisi handle_new_user() TERAKHIR hardcode role user, tanpa logika first-user', () => {
  const defs = handleNewUserDefinitions();
  assert.ok(defs.length >= 1, 'tidak ada definisi handle_new_user() di migrasi');
  const [lastFile, lastBody] = defs[defs.length - 1];
  assert.equal(lastFile, '20261128000000_wave1_admin_hardening.sql',
    `definisi terakhir harus Wave 1, bukan ${lastFile}`);
  assert.ok(lastBody.includes("'user'"), 'definisi terakhir tidak memberi role user');
  assert.ok(!/is_first/i.test(lastBody), 'definisi terakhir masih punya logika is_first');
  assert.ok(!/NOT EXISTS \(SELECT 1 FROM public\.profiles\)/i.test(lastBody),
    'definisi terakhir masih menghitung pendaftar pertama');
});

test('5. tidak ada migrasi sesudah Wave 1 yang mendefinisikan ulang handle_new_user()', () => {
  const defs = handleNewUserDefinitions();
  const after = defs.filter(([f]) => f > '20261128000000_wave1_admin_hardening.sql');
  assert.deepEqual(after, [], `handle_new_user() didefinisikan ulang sesudah Wave 1: ${after.map(([f]) => f)}`);
});

test('6. sisa logika is_first hanya di migrasi pra-Wave-1 (sudah digantikan)', () => {
  const withIsFirst = migrationFiles().filter((f) => {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
    return /is_first/i.test(sql);
  });
  assert.deepEqual(withIsFirst, [
    '20261114000000_multiuser_onboarding.sql',
    '20261115000000_admin_panel_hardening.sql',
    '20261124000000_oauth_onboarding_display_name.sql',
  ]);
  for (const f of withIsFirst) {
    assert.ok(f < '20261128000000_wave1_admin_hardening.sql', `${f} bukan pra-Wave-1`);
  }
});

test('7. README.md tidak lagi mengklaim pendaftar pertama otomatis jadi admin', () => {
  assert.ok(!README.includes('User pertama** yang mendaftar otomatis mendapat role `admin`'),
    'Step 3 masih mengklaim first-user-wins');
  assert.ok(!README.includes('hanya satu pendaftar pertama yang mendapat role admin'),
    'Step 5 masih mengklaim first-user-wins');
  assert.ok(README.includes('pendaftar baru TIDAK PERNAH otomatis menjadi admin'),
    'README tidak menyatakan pencabutan first-user-wins');
  assert.ok(README.includes('supabase/README.md'), 'README tidak menunjuk ke prosedur bootstrap');
});

test('8. admin-user-ops: pemanggil harus admin aktif, self-demote + admin-terakhir ditolak', () => {
  assert.ok(ADMIN_USER_OPS.includes("requester.role !== 'admin' || requester.status !== 'active'"),
    'cek admin aktif pemanggil hilang');
  assert.ok(ADMIN_USER_OPS.includes('auth.getUser(tokenMatch[1])'),
    'verifikasi JWT pemanggil sendiri hilang');
  assert.ok(ADMIN_USER_OPS.includes('selfDemotes'), 'blokir demosi diri sendiri hilang');
  assert.ok(ADMIN_USER_OPS.includes('removesActiveAdmin'), 'cek admin aktif lain hilang');
  assert.ok(ADMIN_USER_OPS.includes('Tidak dapat menurunkan role satu-satunya admin aktif.'),
    'pesan tolak demosi admin terakhir hilang');
  assert.ok(ADMIN_USER_OPS.includes('Tidak dapat menonaktifkan satu-satunya admin aktif.'),
    'pesan tolak nonaktivasi admin terakhir hilang');
  assert.ok(ADMIN_USER_OPS.includes('Tidak dapat menghapus satu-satunya admin aktif.'),
    'pesan tolak hapus admin terakhir hilang');
  assert.ok(ADMIN_USER_OPS.includes("allowedValues = isRoleChange ? ['user', 'admin']"),
    'allowlist role hilang');
  assert.ok(ADMIN_USER_OPS.includes('logAdminAction('), 'pencatatan audit role hilang');
  assert.ok(ADMIN_USER_OPS.includes('role_${newValue}'), 'aksi audit role_* hilang');
});

test('9. trigger prevent_admin_lockout: kondisi hotfix + trigger terpasang', () => {
  const hotfix = fs.readFileSync(
    'supabase/migrations/20261129010000_hotfix_prevent_admin_lockout.sql', 'utf8');
  assert.ok(hotfix.includes("if old.role = 'admin' and old.id = auth.uid()"),
    'kondisi hotfix Bug #1 (old.role = admin) hilang');
  const withTrigger = migrationFiles().filter((f) => {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
    return /create trigger trg_prevent_admin_lockout/i.test(sql);
  });
  assert.ok(withTrigger.length >= 1, 'trigger trg_prevent_admin_lockout tidak dibuat migrasi mana pun');
});

test('10. supabase/README.md mendokumentasikan bootstrap + penjaga + larangan SQL', () => {
  assert.ok(SUPABASE_README.includes('# Penunjukan admin pertama'),
    'bagian penunjukan admin pertama hilang');
  assert.ok(SUPABASE_README.includes("update public.profiles set role = 'admin'"),
    'langkah SQL penunjukan admin pertama hilang');
  assert.ok(SUPABASE_README.includes('select email, role, status from public.profiles where role = \'admin\''),
    'query verifikasi admin hilang');
  assert.ok(SUPABASE_README.includes('Penjaga teknis (guard) yang sudah ada'),
    'inventaris guard hilang');
  assert.ok(SUPABASE_README.includes('JANGAN menunjuk admin tambahan lewat SQL'),
    'larangan promosi via SQL hilang');
  assert.ok(SUPABASE_README.includes('prevent_admin_lockout'),
    'penjaga trigger lockout tidak disebut di prosedur');
});

/* ============================================================
   3. Item 2 — probe isolasi dua akun (pin statis skrip probe)
   ============================================================ */

test('11. skrip probe mencakup ke-26 tabel public', () => {
  for (const t of TABLES_26) {
    assert.ok(PROBE.includes(`'${t}'`), `skrip probe tidak mencakup tabel ${t}`);
  }
  assert.equal(TABLES_26.length, 26, 'daftar tabel harus 26');
});

test('12. skrip probe mencakup semua RPC yang bisa dipanggil klien', () => {
  for (const fn of RPCS_CLIENT) {
    assert.ok(PROBE.includes(`'${fn}'`), `skrip probe tidak mencakup RPC ${fn}`);
  }
});

test('13. skrip probe: buat 2 akun demo, hapus lewat delete-account, tanpa sesi nyata', () => {
  assert.ok(PROBE.includes('makeDemoAccount'), 'pembuatan akun demo hilang');
  assert.ok(PROBE.includes("delete-account"), 'penghapusan lewat delete-account hilang');
  assert.ok(PROBE.includes("confirmation: 'HAPUS'"), 'konfirmasi HAPUS delete-account hilang');
  assert.ok(PROBE.includes('TIDAK memakai sesi'), 'larangan sesi pengguna nyata tidak tertulis');
  assert.ok(PROBE.includes('matrix.json'), 'matriks JSON tidak ditulis');
  assert.ok(PROBE.includes('matrix.md'), 'matriks Markdown tidak ditulis');
});
