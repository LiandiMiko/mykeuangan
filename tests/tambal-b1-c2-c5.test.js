// Tambal B1 + C2–C5 (15 Des 2026). Tes perilaku di mana bisa:
// parser CSV C5 dan logika bawaan FLAG_SECURE C2 dijalankan
// sungguhan; B1/C3/C4 adalah pagar teks/SQL karena permukaannya
// dokumen, migrasi, dan Edge Function Deno (bukti SQL C3 ada di
// tests/sql/profiles-insert-grant-regression.sql via CI
// database-regression; bukti gitleaks asli di CI secret-scan).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const imp = require('../web/transaction-import.js');

// ---------- B1: redaksi jujur kunci legacy belum mati ----------
test('B1: allowlist gitleaks bukan klaim kunci mati; item terbuka jelas', () => {
  const cfg = read('.gitleaks.toml');
  assert.match(cfg, /MASIH AKTIF/);
  assert.match(cfg, /Revoked/);
  assert.doesNotMatch(cfg, /kuncinya dimatikan via rotasi/);
  // Allowlist tetap hanya commit lama itu, aturan tidak dilonggarkan.
  assert.match(cfg, /1dcb5ef6144fcbf92918473c37064319c3b110f9/);
  for (const id of ['supabase-service-role-jwt', 'supabase-secret-key',
    'service-role-variable-jwt', 'telegram-bot-token', 'gemini-api-key',
    'supabase-pat', 'github-pat', 'postgres-connection-string-password',
    'named-secret-assignment']) {
    assert.ok(cfg.includes(`id = "${id}"`), `aturan gitleaks hilang: ${id}`);
  }
  const runbook = read('docs/ROTASI-KUNCI.md');
  assert.match(runbook, /ITEM TERBUKA[\s\S]{0,200}BELUM mati/);
  assert.match(runbook, /langkah 8 \(nonaktifkan kunci legacy\) dan 8B/);
  const readme = read('README.md');
  assert.match(readme, /Item keamanan terbuka[\s\S]{0,300}belum mati/);
  assert.match(readme, /Allowlist commit lama di `\.gitleaks\.toml` bukan bukti kunci sudah mati/);
});

// ---------- C2: FLAG_SECURE ----------
function loadNativeBridge(extra = {}) {
  const store = new Map(Object.entries(extra.storage || {}));
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    document: {
      documentElement: { classList: { add() {}, contains: () => false } },
      addEventListener() {},
      getElementById: () => null
    },
    Capacitor: extra.capacitor || null
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/native-bridge.js'), sandbox);
  return { sandbox, store };
}

test('C2: bawaan otomatis hanya nyala saat kunci aplikasi aktif; pilihan eksplisit menang', () => {
  const { sandbox } = loadNativeBridge();
  const resolve = sandbox.resolveScreenPrivacyEnabled;
  assert.equal(resolve(null, true), true, 'PIN aktif + belum memilih = nyala');
  assert.equal(resolve(null, false), false, 'tanpa kunci + belum memilih = mati (screenshot sah tidak diganggu)');
  assert.equal(resolve('off', true), false, 'pilihan eksplisit mati menang atas PIN');
  assert.equal(resolve('on', false), true, 'pilihan eksplisit nyala menang tanpa PIN');
  assert.equal(resolve('ngawur', true), true, 'nilai asing jatuh ke bawaan, bukan ke mati');
});

test('C2: applyScreenPrivacy meneruskan keadaan ke plugin native; web jujur tidak bisa', async () => {
  const calls = [];
  const capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => 'android',
    Plugins: {
      ScreenPrivacy: {
        setSecure: async ({ enabled }) => { calls.push(enabled); return { enabled }; }
      }
    }
  };
  const { sandbox, store } = loadNativeBridge({
    capacitor,
    storage: { mk_app_pin_hash: 'hash-fixture' }
  });
  // initNativeBridge sudah menerapkan sekali saat modul dimuat.
  assert.deepEqual(calls, [true], 'PIN aktif -> FLAG_SECURE nyala sejak boot');
  await sandbox.toggleScreenPrivacy();
  assert.equal(store.get('mk_screen_privacy'), 'off');
  assert.equal(calls.at(-1), false, 'sakelar mati -> flag dicabut (jalan keluar screenshot sah)');
  await sandbox.toggleScreenPrivacy();
  assert.equal(store.get('mk_screen_privacy'), 'on');
  assert.equal(calls.at(-1), true);

  const web = loadNativeBridge({ storage: { mk_app_pin_hash: 'hash-fixture' } });
  const res = await web.sandbox.applyScreenPrivacy();
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'not_native');
});

test('C2/S1: isAppLockActive membaca penanda kunci benar, bukan state throttle', () => {
  const throttle = JSON.stringify({ failures: 0, lockedUntil: 0, lockoutCount: 0 });
  const active = (storage) => loadNativeBridge({ storage }).sandbox.isAppLockActive();

  // Throttle saja (sisa unlock sukses / biometrik dimatikan) BUKAN kunci aktif.
  assert.equal(active({ mk_biometric_lock_state_v1: throttle }), false,
    'throttle saja -> tidak ada kunci -> bawaan blokir screenshot mati');
  assert.equal(active({}), false, 'tanpa penanda apa pun -> mati');

  // PIN / biometrik lama / biolock G7 aktif -> true.
  assert.equal(active({ mk_app_pin_hash: 'hash-fixture' }), true, 'PIN aktif');
  assert.equal(active({ mk_biometric_pin_enabled: '1' }), true, 'biometrik lama aktif');
  assert.equal(active({
    mk_biolock_v1: JSON.stringify({ format: 'mk-biolock-v1' })
  }), true, 'biolock G7 terdaftar');

  // Dimatikan: penanda aktif hilang, throttle tertinggal -> false.
  assert.equal(active({
    mk_biometric_pin_enabled: '0',
    mk_biometric_lock_state_v1: throttle
  }), false, 'biometrik dimatikan (nilai bukan 1) + throttle -> mati');
  const { sandbox, store } = loadNativeBridge({
    storage: {
      mk_app_pin_hash: 'hash-fixture',
      mk_biometric_pin_enabled: '1',
      mk_biolock_v1: JSON.stringify({ format: 'mk-biolock-v1' }),
      mk_biometric_lock_state_v1: throttle
    }
  });
  assert.equal(sandbox.isAppLockActive(), true, 'kunci aktif sebelum dimatikan');
  store.delete('mk_app_pin_hash');
  store.delete('mk_biometric_pin_enabled');
  store.delete('mk_biolock_v1');
  assert.equal(sandbox.isAppLockActive(), false,
    'sesudah PIN/biometrik dimatikan, throttle yang tertinggal tidak menghidupkan bawaan');
  assert.equal(sandbox.screenPrivacyEnabled(), false,
    'tanpa pilihan eksplisit + kunci mati -> screenshot sah tidak diblokir');

  // Blob rusak/format asing bukan kunci terdaftar (semantik readBiolock).
  assert.equal(active({ mk_biolock_v1: 'bukan-json{' }), false, 'blob biolock rusak -> mati');
  assert.equal(active({
    mk_biolock_v1: JSON.stringify({ format: 'format-asing' })
  }), false, 'blob format asing -> mati');
});

test('C2/S2: logout menyelaraskan FLAG_SECURE sesudah pilihan+PIN dihapus', async () => {
  const store = new Map(Object.entries({
    mk_screen_privacy: 'on',
    mk_app_pin_hash: 'hash-fixture',
    mk_biometric_pin_enabled: '1',
    mk_biolock_v1: JSON.stringify({ format: 'mk-biolock-v1' })
  }));
  const events = [];
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      key: (i) => [...store.keys()][i] ?? null,
      get length() { return store.size; }
    },
    sessionStorage: { removeItem() {}, getItem: () => null },
    location: { reload: () => events.push('reload') },
    document: { getElementById: () => null, addEventListener() {} },
    // Spy: catat keadaan storage persis saat penyelarasan dipanggil.
    applyScreenPrivacy: async () => {
      events.push({
        privacy: store.get('mk_screen_privacy') ?? null,
        pin: store.get('mk_app_pin_hash') ?? null,
        biometric: store.get('mk_biometric_pin_enabled') ?? null,
        biolock: store.get('mk_biolock_v1') ?? null
      });
      return { ok: true, enabled: false };
    }
  };
  sandbox.window = sandbox;
  sandbox.__mkSb = {
    sb: { auth: { signOut: async () => {} } },
    fail: (e) => { if (e) throw e; },
    resolveReady() {},
    showCoreNotice: async () => {}
  };
  vm.createContext(sandbox);
  vm.runInContext(read('web/supabase-auth.js'), sandbox);
  await sandbox.logout({ force: true });
  assert.deepEqual(events, [
    { privacy: null, pin: null, biometric: null, biolock: null },
    'reload'
  ], 'applyScreenPrivacy dipanggil sekali sesudah pembersihan logout, sebelum reload');

  // Kegagalan plugin tidak menggagalkan logout.
  const gagal = { ...sandbox, applyScreenPrivacy: async () => { throw new Error('plugin mati'); } };
  gagal.window = gagal;
  vm.createContext(gagal);
  vm.runInContext(read('web/supabase-auth.js'), gagal);
  await gagal.logout({ force: true });
  assert.equal(events.at(-1), 'reload', 'logout tetap reload walau penyelarasan gagal');
});

test('C2: template plugin + patch CI idempoten, logout membersihkan pilihan', async () => {
  const java = read('scripts/android-privacy/java/ScreenPrivacyPlugin.java');
  assert.match(java, /addFlags\(WindowManager\.LayoutParams\.FLAG_SECURE\)/);
  assert.match(java, /clearFlags\(WindowManager\.LayoutParams\.FLAG_SECURE\)/);
  assert.match(java, /@CapacitorPlugin\(name = "ScreenPrivacy"\)/);

  const patch = await import('../scripts/patch-android-project.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-privacy-'));
  try {
    const dest = patch.writeScreenPrivacyPlugin(tmp);
    assert.ok(fs.existsSync(dest));
    assert.match(fs.readFileSync(dest, 'utf8'), /FLAG_SECURE/);
    const mainActivity = path.join(tmp, 'MainActivity.java');
    fs.writeFileSync(mainActivity, [
      'package com.mykeuguech.app;',
      'import android.os.Bundle;',
      'import com.getcapacitor.BridgeActivity;',
      'public class MainActivity extends BridgeActivity {',
      '    @Override public void onCreate(Bundle savedInstanceState) {',
      '        super.onCreate(savedInstanceState);',
      '    }',
      '}'
    ].join('\n'));
    patch.patchMainActivityScreenPrivacy(mainActivity);
    patch.patchMainActivityScreenPrivacy(mainActivity);
    const patched = fs.readFileSync(mainActivity, 'utf8');
    assert.equal((patched.match(/registerPlugin\(ScreenPrivacyPlugin\.class\)/g) || []).length, 1,
      'registrasi plugin tepat sekali (idempoten)');
    assert.ok(patched.indexOf('registerPlugin(ScreenPrivacyPlugin.class)')
      < patched.indexOf('super.onCreate'), 'registrasi sebelum super.onCreate');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  assert.match(read('web/supabase-auth.js'), /'mk_screen_privacy'/,
    'pilihan eksplisit dibersihkan saat logout');
  const settings = read('src/settings.html');
  assert.match(settings, /id="settingsScreenPrivacyRow"/);
  assert.match(settings, /data-action="toggleScreenPrivacy"/);
});

// ---------- C3: migrasi profiles ----------
test('C3: migrasi mencabut INSERT tabel+kolom, drop policy mati, SELECT dipertahankan', () => {
  const sql = read('supabase/migrations/20261215140000_profiles_insert_grant_hardening.sql');
  assert.match(sql, /revoke insert on table public\.profiles from public, anon, authenticated/i);
  assert.match(sql, /revoke insert \(%I\) on table public\.profiles from public, anon, authenticated/i);
  assert.match(sql, /drop policy if exists "admins_update_profiles" on public\.profiles/i);
  assert.match(sql, /grant select on table public\.profiles to authenticated/i);
  const sqlCode = sql.replace(/--.*$/gm, '');
  assert.doesNotMatch(sqlCode, /grant\s+(insert|update|delete|all)[^;]*profiles[^;]*authenticated/i);
  assert.match(sql, /BELUM terpasang ke produksi/);

  const manifest = JSON.parse(read('supabase/migrations-manifest.json'));
  const entry = manifest.migrations.find((m) => m.file === '20261215140000_profiles_insert_grant_hardening.sql');
  assert.ok(entry, 'entri manifest C3 ada');
  assert.match(manifest._comment.join(' '), /C3 20261215140000[\s\S]*SUDAH terpasang/);

  const runner = read('tests/sql/ci-run-release-migrations.sh');
  assert.match(runner, /profiles-insert-grant-regression\.sql/);
  const regression = read('tests/sql/profiles-insert-grant-regression.sql');
  assert.match(regression, /handle_new_user|signup trigger/i);
  assert.match(regression, /insufficient_privilege/);
});

// ---------- C4: error umum + kode ----------
test('C4: admin-user-ops tidak meneruskan pesan DB mentah ke klien', () => {
  const src = read('supabase/functions/admin-user-ops/index.ts');
  assert.doesNotMatch(src, /error:\s*(updateError|chatErr|deleteError|targetErr)\.message/);
  for (const code of ['profile_update_failed', 'telegram_unlink_failed',
    'user_delete_failed', 'target_lookup_failed']) {
    assert.ok(src.includes(`code: '${code}'`), `kode error hilang: ${code}`);
  }
  // Detail tetap di log server.
  assert.match(src, /console\.error\('admin-user-ops: update profiles gagal', action, updateError\.message\)/);
  assert.doesNotMatch(src, /return error\.message/);
  // Review akatsuki v3.27: delete-account juga tidak meneruskan pesan GoTrue mentah.
  const del = read('supabase/functions/delete-account/index.ts');
  assert.doesNotMatch(del, /error:\s*deleteError\.message/);
  assert.ok(del.includes("code: 'user_delete_failed'"));
});

test('C4/R2: telegram-bot tidak mengirim e.message ke chat / pemanggil job', () => {
  const index = read('supabase/functions/telegram-bot/index.ts');
  assert.doesNotMatch(index, /sendWithToken\([^)]*\(e as Error\)\.message/);
  assert.match(index, /Gagal memproses permintaan\. Coba lagi sebentar lagi ya\./);
  const jobs = read('supabase/functions/telegram-bot/jobs.ts');
  assert.doesNotMatch(jobs, /return json\(req, \{ error: msg/);
  assert.match(jobs, /code: 'job_failed'/);
  // Detail mentah tetap tercatat internal.
  assert.match(jobs, /logJobRunFinish\(runId, 'error', counts, msg\)/);
});

// ---------- C5: parser CSV ----------
const csvFor = (amount) => [
  'tanggal,tipe,kategori,nominal,keterangan,dompet',
  `2026-12-01,Pengeluaran,Makanan,"${amount}",Tes,Cash`
].join('\n');
const wallets = [{ id: 'w1', name: 'Cash' }];

test('C5: "1,500" vs "1,50" tidak ambigu lagi di mode eksplisit', () => {
  const nominal = (amount, mode) =>
    imp.parseTransactionCsv(csvFor(amount), [], wallets, { decimalSeparator: mode })
      .rows[0].transaction.nominal;
  assert.equal(nominal('1,500', 'comma'), 1.5);
  assert.equal(nominal('1.500', 'comma'), 1500);
  assert.equal(nominal('1,50', 'comma'), 1.5);
  assert.equal(nominal('1,500', 'dot'), 1500);
  assert.equal(nominal('1.500', 'dot'), 1.5);
  assert.equal(nominal('1.50', 'dot'), 1.5);
  assert.equal(nominal('1.500,25', 'comma'), 1500.25);
  assert.equal(nominal('1,500.25', 'dot'), 1500.25);
  assert.equal(nominal('150000', 'comma'), 150000);
  assert.equal(nominal('150000', 'dot'), 150000);
});

test('C5: pola asing di mode eksplisit jadi baris tidak valid, bukan tebakan', () => {
  for (const [amount, mode] of [['1.50', 'comma'], ['1,50', 'dot'],
    ['1,500.25', 'comma'], ['1.500,25', 'dot']]) {
    const res = imp.parseTransactionCsv(csvFor(amount), [], wallets, { decimalSeparator: mode });
    assert.equal(res.valid.length, 0, `${amount} mode ${mode} harus tidak valid`);
    assert.equal(res.invalidCount, 1);
  }
});

test('C5: auto mempertahankan perilaku lama + menandai baris ambigu untuk pratinjau', () => {
  const amb = imp.parseTransactionCsv(csvFor('1,500'), [], wallets, {});
  assert.equal(amb.rows[0].transaction.nominal, 1500, 'auto = perilaku lama');
  assert.equal(amb.rows[0].amountAmbiguous, true);
  assert.equal(amb.rows[0].amountRaw, '1,500');
  assert.equal(amb.ambiguousCount, 1);
  assert.equal(amb.decimalSeparator, 'auto');

  const clear = imp.parseTransactionCsv(csvFor('1,50'), [], wallets, {});
  assert.equal(clear.rows[0].transaction.nominal, 1.5);
  assert.equal(clear.rows[0].amountAmbiguous, false);
  assert.equal(clear.ambiguousCount, 0);

  const explicit = imp.parseTransactionCsv(csvFor('1,500'), [], wallets, { decimalSeparator: 'comma' });
  assert.equal(explicit.rows[0].amountAmbiguous, false, 'mode eksplisit tidak ambigu');
  assert.equal(explicit.decimalSeparator, 'comma');
  // Nominal mentah tidak ikut tersimpan ke transaksi.
  assert.equal('amountRaw' in explicit.valid[0], false);
});

test('C5 UI: pemilih format angka + pratinjau mentah->hasil baca + total', () => {
  const reports = read('web/ui-reports.js');
  assert.match(reports, /csvImportDecimalSelect/);
  assert.match(reports, /decimalSeparator: \['comma', 'dot'\]/);
  assert.match(reports, /item\.amountRaw/);
  assert.match(reports, /lap\.import_amount_read_as/);
  assert.match(reports, /lap\.import_total_in/);
  assert.match(reports, /lap\.import_total_out/);
  assert.match(reports, /result\.ambiguousCount/);
});

// ---------- Versi + What's New ----------
test('versi 3.47.0, minSupportedVersion tetap 3.23.0, target klik terdaftar', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.version, '3.47.0');
  assert.equal(pkg.appUpdate.minSupportedVersion, '3.23.0',
    'minimum tidak dinaikkan tanpa alasan kuat');
  const updates = read('web/ui-feat-updates.js');
  assert.match(updates, /'impor-csv': \{ view: 'laporan', anchor: 'lapImportBtn', openDetails: 'lapImportMenu'/);
  assert.match(updates, /'screen-privacy': \{ view: 'settings', anchor: 'settingsScreenPrivacyRow'/);
  const card = read('src/updates.html');
  assert.match(card, /data-release-id="2026-12-15-v3\.23\.1"/);
  assert.match(card, /data-args='\["screen-privacy"\]' aria-label="Lihat langsung:/);
  assert.match(card, /data-args='\["impor-csv"\]' aria-label="See it directly:/);
});
