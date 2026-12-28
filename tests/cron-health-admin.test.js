const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Cron-health admin (v3.20.31): panel admin menampilkan status 6 job
// terjadwal + peringatan, dan job mk-webauthn-purge ikut menulis log.
// Gaya tes mengikuti repo: asersi statis atas sumber untuk kontrak
// SQL/RPC/wiring yang tidak bisa dieksekusi tanpa Supabase, plus
// eksekusi nyata lewat vm untuk logika JS murni (klasifikasi, format
// WIB, umur, durasi, render, badge). Semua fixture ada di dalam repo.
// Tes waktu memakai epoch ms + Intl Asia/Jakarta supaya lolos di
// TZ=Asia/Jakarta DAN TZ=UTC — pelajaran Gelombang 3 & 5.

const adminJs = fs.readFileSync('web/supabase-admin.js', 'utf8');
const uiAdminJs = fs.readFileSync('web/ui-admin.js', 'utf8');
const adminHtml = fs.readFileSync('src/admin.html', 'utf8');
const scheduleSql = fs.readFileSync('supabase/schedule.sql', 'utf8');
const migrationSql = fs.readFileSync('supabase/migrations/20261130010000_cron_health_admin.sql', 'utf8');
const cleanupTs = fs.readFileSync('supabase/functions/account-cleanup/index.ts', 'utf8');

/* ============================================================
   Loader vm — ui-admin.js + i18n asli + escapeHtmlJS asli
   (pola tests/admin-last-activity.test.js) + DOMParser stub
   untuk loadCronHealth (renderHtml butuh DOMParser).
   ============================================================ */
function createStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    _map: map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

function makeElement(tagName) {
  return {
    tagName,
    innerHTML: '',
    textContent: '',
    classList: {
      _hidden: true,
      toggle: function (cls, force) { if (cls === 'hidden') this._hidden = force === undefined ? !this._hidden : !!force; },
      add: function (cls) { if (cls === 'hidden') this._hidden = true; },
      remove: function (cls) { if (cls === 'hidden') this._hidden = false; },
      contains: function (cls) { return cls === 'hidden' ? this._hidden : false; }
    },
    replaceChildren: function () { /* renderHtml menulis lewat DOMParser stub; markup ditangkap di sana */ }
  };
}

function loadCronUi(lang, rpcBehavior) {
  const localStorage = createStorage(lang ? { lang } : {});
  const elements = {
    'adm-cron-health-list': makeElement('DIV'),
    'adm-cron-health-badge': makeElement('SPAN')
  };
  let lastParsedMarkup = '';
  class FakeDOMParser {
    parseFromString(markup) {
      lastParsedMarkup = String(markup);
      return { body: { innerHTML: markup, childNodes: [], querySelector: () => null } };
    }
  }
  const sandbox = {
    localStorage,
    document: {
      documentElement: { classList: { contains: () => false } },
      addEventListener: () => {},
      querySelectorAll: () => [],
      getElementById: (id) => elements[id] || null
    },
    navigator: { onLine: true },
    Swal: { fire: async () => ({}) },
    getSwalClass: () => '',
    callServer: async (name) => {
      if (name !== 'api_getCronHealth') throw new Error('callServer stub: hanya api_getCronHealth');
      if (rpcBehavior && rpcBehavior.error) throw rpcBehavior.error;
      return rpcBehavior ? rpcBehavior.rows : [];
    },
    DOMParser: FakeDOMParser,
    console,
    setTimeout,
    clearTimeout
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/error-messages.js', 'utf8'), sandbox, { filename: 'error-messages.js' });
  vm.runInContext(fs.readFileSync('web/ui-state.js', 'utf8'), sandbox, { filename: 'ui-state.js' });
  const i18nHtml = fs.readFileSync('src/i18n.html', 'utf8');
  const scriptMatch = i18nHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'expected <script> block in src/i18n.html');
  vm.runInContext(scriptMatch[1], sandbox, { filename: 'i18n.html' });
  vm.runInContext(uiAdminJs, sandbox, { filename: 'ui-admin.js' });
  // ui-state.js menimpa global callServer dengan defaultCallServer
  // saat dimuat — pasang ulang stub SETELAH semua skrip dimuat
  // (ui-admin.js memanggil callServer global saat loadCronHealth jalan).
  sandbox.callServer = async (name) => {
    if (name !== 'api_getCronHealth') throw new Error('callServer stub: hanya api_getCronHealth');
    if (rpcBehavior && rpcBehavior.error) throw rpcBehavior.error;
    return rpcBehavior ? rpcBehavior.rows : [];
  };
  assert.ok(sandbox.__mkFeat && sandbox.__mkFeat.cronHealth, 'ui-admin.js harus mengekspos __mkFeat.cronHealth');
  return { sandbox, cron: sandbox.__mkFeat.cronHealth, elements, getLastMarkup: () => lastParsedMarkup };
}

function loadI18nDictionary() {
  const html = fs.readFileSync('src/i18n.html', 'utf8');
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  const sandbox = {
    localStorage: { getItem: () => 'id', setItem: () => {} },
    document: { addEventListener: () => {}, querySelectorAll: () => [] },
    window: {},
    setTimeout: () => {}
  };
  return vm.runInNewContext(`${scriptMatch[1]}\n({ id: I18N.id, en: I18N.en });`, sandbox);
}

const NOW = new Date('2026-11-30T02:05:00+07:00'); // 30 Nov 2026 02:05 WIB
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function row(job, overrides) {
  return Object.assign({
    seq: 1,
    job,
    schedule_wib: 'Setiap hari 01.00',
    last_started_at: new Date(NOW.getTime() - 1 * HOUR).toISOString(),
    last_finished_at: new Date(NOW.getTime() - 1 * HOUR + 5000).toISOString(),
    last_status: 'ok',
    last_error: null
  }, overrides || {});
}

/* ============================================================
   1. Kontrak SQL + wiring (statis)
   ============================================================ */
test('cron-health SQL: migrasi berisi wrapper ber-log + RPC gate admin, tanpa job_name', () => {
  // Wrapper: SECURITY DEFINER, tulis cron_job_runs kolom `job`.
  assert.match(migrationSql, /create or replace function public\.run_webauthn_purge_logged\(\)/);
  assert.match(migrationSql, /returns integer/);
  assert.match(migrationSql, /language plpgsql/);
  assert.match(migrationSql, /security definer/);
  assert.match(migrationSql, /insert into public\.cron_job_runs \(job, invoked_by, status\)/);
  assert.match(migrationSql, /values \('webauthn-purge', 'cron', 'running'\)/);
  assert.match(migrationSql, /purge_expired_webauthn_challenges\(\)/);
  // Gagal purge: catat error lalu RAISE ulang (pg_cron ikut menandai gagal).
  assert.match(migrationSql, /status = 'error', error = sqlerrm/);
  assert.match(migrationSql, /raise;/);
  // Logging best-effort: kegagalan log hanya WARNING, purge tetap jalan.
  assert.match(migrationSql, /raise warning 'cron_job_runs insert gagal/);
  assert.match(migrationSql, /raise warning 'cron_job_runs update ok gagal/);
  // Wrapper dicabut dari peran klien (revoke public, anon, authenticated).
  assert.match(migrationSql, /revoke execute on function public\.run_webauthn_purge_logged\(\)\s*from public, anon, authenticated;/);
  assert.match(migrationSql, /grant execute on function public\.run_webauthn_purge_logged\(\)\s*to service_role;/);

  // RPC: gate is_admin + 6 job tetap + LEFT JOIN LATERAL run terbaru.
  assert.match(migrationSql, /create or replace function public\.get_cron_job_health\(\)/);
  assert.match(migrationSql, /if not public\.is_admin\(\) then\s*raise exception 'Forbidden';/);
  assert.match(migrationSql, /left join lateral \(/);
  for (const job of ['recurring', 'account-cleanup', 'webauthn-purge', 'daily', 'snapshot', 'weekly']) {
    assert.ok(migrationSql.includes(`'${job}'`), `daftar 6 job RPC hilang: ${job}`);
  }
  // Kontrak kolom PERSIS (jangan ubah nama kolom).
  for (const col of ['seq', 'job', 'schedule_wib', 'last_started_at', 'last_finished_at', 'last_status', 'last_error']) {
    assert.ok(migrationSql.includes(col), `kolom kontrak RPC hilang: ${col}`);
  }
  assert.match(migrationSql, /revoke all on function public\.get_cron_job_health\(\)\s*from public, anon;/);
  assert.match(migrationSql, /grant execute on function public\.get_cron_job_health\(\)\s*to authenticated;/);
  // Jebakan 42703 dari probe: kolomnya `job`, BUKAN `job_name`.
  assert.doesNotMatch(migrationSql, /job_name/, 'migrasi tidak boleh memakai kolom job_name (42703)');
  // Tanpa to_regproc ber-argumen, tanpa hmac/digest tak-terkualifikasi.
  assert.doesNotMatch(migrationSql, /to_regproc\(/);
  assert.doesNotMatch(migrationSql, /[^a-z_.]hmac\(|[^a-z_.]digest\(/);
  assert.match(migrationSql, /^begin;/m);
  assert.match(migrationSql, /^commit;/m);
});

test('cron-health schedule: ekspresi cron sesuai langkah 6; badan purge memanggil wrapper', () => {
  // Langkah 6 Catat Cepat: daily/weekly tanpa opt-in diganti
  // mk-reminders tiap jam (opt-in per jenis + jam pilihan).
  assert.match(scheduleSql, /cron\.schedule\('mk-reminders', '0 \* \* \* \*'/);
  assert.doesNotMatch(scheduleSql, /cron\.schedule\('mk-daily-reminder'/);
  assert.doesNotMatch(scheduleSql, /cron\.schedule\('mk-weekly-report'/);
  assert.match(scheduleSql, /cron\.schedule\('mk-recurring', '0 18 \* \* \*'/);
  assert.match(scheduleSql, /cron\.schedule\('mk-snapshot', '0 16 \* \* \*'/);
  assert.match(scheduleSql, /cron\.schedule\('mk-account-cleanup', '0 19 \* \* \*'/);
  assert.match(scheduleSql, /cron\.schedule\('mk-webauthn-purge', '0 20 \* \* \*'/);
  // Hanya badan job purge yang berubah.
  assert.match(scheduleSql, /select public\.run_webauthn_purge_logged\(\);/);
  assert.doesNotMatch(scheduleSql, /select public\.purge_expired_webauthn_challenges\(\);/,
    'schedule.sql tidak boleh lagi memanggil purge tanpa log');
  // Header Vault: 6 job HTTP (reminders/recurring/snapshot/
  // cleanup + cron-watchdog v3.28 + fx-rates v3.30; purge dan
  // retensi log TIDAK memakai HTTP).
  const headerUses = [...scheduleSql.matchAll(/'x-cron-secret', \(select decrypted_secret from vault\.decrypted_secrets where name = 'cron_secret'\)/g)];
  assert.equal(headerUses.length, 6, 'keenam job HTTP harus mengirim header x-cron-secret dari Vault');
});

test('cron-health klien: handler api_getCronHealth + wiring loadAdminData + HTML', () => {
  assert.match(adminJs, /async function api_getCronHealth\(\)/);
  assert.match(adminJs, /sb\.rpc\('get_cron_job_health'\)/);
  assert.match(adminJs, /Gagal memuat status cron \(get_cron_job_health\)/);
  assert.match(adminJs, /async api_getCronHealth\(\) \{\s*return api_getCronHealth\(\);/);
  // Kontrak kolom RPC dipertahankan apa adanya.
  for (const field of ['seq', 'job', 'schedule_wib', 'last_started_at', 'last_finished_at', 'last_status', 'last_error']) {
    assert.ok(adminJs.includes(field), `field kontrak RPC hilang dari supabase-admin.js: ${field}`);
  }
  // ui-admin.js mengekspos __mkFeat.cronHealth dan memanggilnya dari loadAdminData.
  assert.match(uiAdminJs, /root\.__mkFeat\.cronHealth = \{/);
  assert.match(uiAdminJs, /await loadCronHealth\(\);/);
  assert.match(uiAdminJs, /async function loadCronHealth\(\)/);
  assert.match(uiAdminJs, /callServer\('api_getCronHealth'\)/);
  // HTML: seksi + daftar + badge (setelah METRIC STATS, sebelum tabel pengguna).
  const statsIdx = adminHtml.indexOf('METRIC STATS');
  const cronIdx = adminHtml.indexOf('id="adm-cron-health-list"');
  const usersIdx = adminHtml.indexOf('TABLE DAFTAR PENGGUNA');
  assert.ok(statsIdx > 0 && cronIdx > statsIdx && usersIdx > cronIdx, 'seksi cron harus setelah METRIC STATS dan sebelum tabel pengguna');
  assert.match(adminHtml, /id="adm-cron-health-badge"/);
  assert.match(adminHtml, /aria-labelledby="adm-cron-title"/);
  // Dua-nada Ramp (revisi PR #64): judul cron dipecah lead + rest.
  assert.match(adminHtml, /data-i18n="adm\.cron_title_lead">Kesehatan<\/span> <span class="mk-tt-rest" data-i18n="adm\.cron_title_rest">Cron<\/span><\/h3>/);
  // account-cleanup TIDAK disentuh oleh PR ini.
  assert.doesNotMatch(cleanupTs, /get_cron_job_health|run_webauthn_purge_logged/);
});

test('i18n: semua kunci adm.cron_* ada di id dan en', () => {
  const i18n = loadI18nDictionary();
  const keys = [
    'adm.cron_title', 'adm.cron_subtitle', 'adm.cron_loading', 'adm.cron_ok',
    'adm.cron_warn_stale', 'adm.cron_warn_error', 'adm.cron_never',
    'adm.cron_running', 'adm.cron_stuck', 'adm.cron_last_run',
    'adm.cron_schedule', 'adm.cron_status', 'adm.cron_duration',
    'adm.cron_load_failed', 'adm.cron_never_detail', 'adm.cron_minutes_ago',
    'adm.cron_hours_ago', 'adm.cron_days_ago', 'adm.cron_seconds',
    'adm.cron_minutes', 'adm.cron_hours'
  ];
  assert.equal(keys.length, 21, 'daftar kunci tes harus 21');
  for (const key of keys) {
    assert.ok(Object.prototype.hasOwnProperty.call(i18n.id, key), `kunci id hilang: ${key}`);
    assert.ok(Object.prototype.hasOwnProperty.call(i18n.en, key), `kunci en hilang: ${key}`);
    assert.notEqual(i18n.id[key], key, `nilai id belum diterjemahkan: ${key}`);
    assert.notEqual(i18n.en[key], key, `nilai en belum diterjemahkan: ${key}`);
  }
  assert.equal(i18n.id['adm.cron_title'], 'Kesehatan Cron');
  assert.equal(i18n.en['adm.cron_title'], 'Cron Health');
  assert.equal(i18n.id['adm.cron_never'], 'Belum pernah jalan');
  assert.equal(i18n.en['adm.cron_never'], 'Never run');
});

/* ============================================================
   2. Klasifikasi (ambang 25 jam / 8 hari / macet 30 menit)
   ============================================================ */
test('klasifikasi: ambang + batas 25 jam / 8 hari / macet 30 menit', () => {
  const { cron } = loadCronUi('id');
  assert.equal(cron.CRON_HEALTH_WARN_AFTER_MS, 25 * HOUR);
  assert.equal(cron.CRON_HEALTH_WEEKLY_WARN_AFTER_MS, 8 * DAY);
  assert.equal(cron.CRON_HEALTH_STUCK_AFTER_MS, 30 * 60 * 1000);
  assert.equal(cron.cronJobWarnThresholdMs('weekly'), 8 * DAY);
  assert.equal(cron.cronJobWarnThresholdMs('daily'), 25 * HOUR);
  assert.equal(cron.cronJobWarnThresholdMs('webauthn-purge'), 25 * HOUR);

  // ok segar (< 25 jam) → sehat; tepat 25 jam → masih sehat (batas tidak melampaui).
  assert.equal(cron.classifyCronJobHealth(row('daily', { last_finished_at: new Date(NOW.getTime() - 1 * HOUR).toISOString() }), NOW).state, 'ok');
  assert.equal(cron.classifyCronJobHealth(row('daily', { last_finished_at: new Date(NOW.getTime() - 25 * HOUR).toISOString() }), NOW).state, 'ok');
  // ok 26 jam lalu → warn (alasan: terlambat).
  const stale = cron.classifyCronJobHealth(row('daily', { last_finished_at: new Date(NOW.getTime() - 26 * HOUR).toISOString() }), NOW);
  assert.equal(stale.state, 'warn');
  assert.equal(stale.reason, 'stale');
  // latest error → warn berapa pun umurnya.
  const err = cron.classifyCronJobHealth(row('daily', { last_status: 'error', last_error: 'boom', last_finished_at: new Date(NOW.getTime() - 10 * DAY).toISOString() }), NOW);
  assert.equal(err.state, 'warn');
  assert.equal(err.reason, 'error');
  // running 31 menit → macet; running 5 menit → sedang jalan.
  const stuck = cron.classifyCronJobHealth(row('daily', { last_status: 'running', last_finished_at: null, last_started_at: new Date(NOW.getTime() - 31 * 60 * 1000).toISOString() }), NOW);
  assert.equal(stuck.state, 'warn');
  assert.equal(stuck.reason, 'stuck');
  assert.equal(cron.classifyCronJobHealth(row('daily', { last_status: 'running', last_finished_at: null, last_started_at: new Date(NOW.getTime() - 5 * 60 * 1000).toISOString() }), NOW).state, 'running');
  // never → "belum pernah jalan" (bukan error).
  assert.equal(cron.classifyCronJobHealth(row('webauthn-purge', { last_status: null, last_started_at: null, last_finished_at: null }), NOW).state, 'never');
  assert.equal(cron.classifyCronJobHealth({ job: 'webauthn-purge' }, NOW).state, 'never');
  // Status tak dikenal → warn (jangan tampilkan sehat tanpa bukti).
  assert.equal(cron.classifyCronJobHealth(row('daily', { last_status: 'aneh' }), NOW).state, 'warn');
});

test('klasifikasi weekly: ok 6 hari lalu sehat; ok 9 hari lalu warn', () => {
  const { cron } = loadCronUi('id');
  const weeklyOk = (daysAgo) => row('weekly', {
    last_started_at: new Date(NOW.getTime() - daysAgo * DAY).toISOString(),
    last_finished_at: new Date(NOW.getTime() - daysAgo * DAY + 5000).toISOString()
  });
  assert.equal(cron.classifyCronJobHealth(weeklyOk(6), NOW).state, 'ok');
  assert.equal(cron.classifyCronJobHealth(weeklyOk(8), NOW).state, 'ok');
  assert.equal(cron.classifyCronJobHealth(weeklyOk(9), NOW).state, 'warn');
});

/* ============================================================
   3. Format WIB + umur + durasi
   ============================================================ */
test('format WIB: 2026-11-29T19:00:00Z tampil 30 Nov 02.00 di WIB dan UTC', () => {
  const { cron } = loadCronUi('id');
  assert.equal(cron.formatCronTimeWIB('2026-11-29T19:00:00Z'), '30 Nov 02.00');
  assert.equal(cron.formatCronTimeWIB('2026-11-30T14:00:00Z'), '30 Nov 21.00');
  assert.equal(cron.formatCronTimeWIB(null), '');
  assert.equal(cron.formatCronTimeWIB(''), '');
});

test('format umur: baru saja / menit / jam / hari (id + en)', () => {
  const { cron } = loadCronUi('id');
  assert.equal(cron.formatCronAge(new Date(NOW.getTime() - 30 * 1000).toISOString(), NOW), 'baru saja');
  assert.equal(cron.formatCronAge(new Date(NOW.getTime() - 5 * 60 * 1000).toISOString(), NOW), '5 menit lalu');
  assert.equal(cron.formatCronAge(new Date(NOW.getTime() - 3 * HOUR).toISOString(), NOW), '3 jam lalu');
  assert.equal(cron.formatCronAge(new Date(NOW.getTime() - 2 * DAY).toISOString(), NOW), '2 hari lalu');
  assert.equal(cron.formatCronAge(null, NOW), '');
  const { cron: cronEn } = loadCronUi('en');
  assert.equal(cronEn.formatCronAge(new Date(NOW.getTime() - 5 * 60 * 1000).toISOString(), NOW), '5 min ago');
  assert.equal(cronEn.formatCronAge(new Date(NOW.getTime() - 3 * HOUR).toISOString(), NOW), '3 h ago');
  assert.equal(cronEn.formatCronAge(new Date(NOW.getTime() - 2 * DAY).toISOString(), NOW), '2 days ago');
});

test('format durasi: detik / menit / jam (id)', () => {
  const { cron } = loadCronUi('id');
  const start = '2026-11-30T01:00:00+07:00';
  assert.equal(cron.formatCronDuration(start, '2026-11-30T01:00:45+07:00'), '45 detik');
  assert.equal(cron.formatCronDuration(start, '2026-11-30T01:03:30+07:00'), '3 menit');
  assert.equal(cron.formatCronDuration(start, '2026-11-30T03:05:00+07:00'), '2 jam 5 menit');
  assert.equal(cron.formatCronDuration(start, '2026-11-30T02:00:00+07:00'), '1 jam');
  assert.equal(cron.formatCronDuration(start, null), '-');
  assert.equal(cron.formatCronDuration(null, null), '-');
});

/* ============================================================
   4. Render tabel + hitung masalah + fail-soft
   ============================================================ */
test('render: 6 baris, never tampil "Belum pernah jalan", error tampil + ter-escape (XSS)', () => {
  const { cron } = loadCronUi('id');
  const rows = [
    row('recurring'),
    row('account-cleanup'),
    row('webauthn-purge', { last_status: null, last_started_at: null, last_finished_at: null }),
    row('daily', { last_status: 'error', last_error: 'timeout <b>boom</b>' }),
    row('snapshot'),
    row('weekly', { schedule_wib: 'Minggu 20.00', last_started_at: new Date(NOW.getTime() - 6 * DAY).toISOString(), last_finished_at: new Date(NOW.getTime() - 6 * DAY + 5000).toISOString() })
  ];
  const html = cron.buildCronHealthHtml(rows, NOW);
  for (const job of ['recurring', 'account-cleanup', 'webauthn-purge', 'daily', 'snapshot', 'weekly']) {
    assert.ok(html.includes(job), `baris job hilang: ${job}`);
  }
  assert.match(html, /Belum pernah jalan/);
  assert.match(html, /Belum ada run tercatat untuk job ini\./);
  assert.match(html, /Gagal/); // status error
  assert.match(html, /Sehat/); // status ok
  assert.match(html, /Setiap hari 01\.00/);
  assert.match(html, /Minggu 20\.00/);
  // XSS: nama job + pesan error berbahaya harus ter-escape.
  const evil = cron.buildCronHealthHtml([
    row('<script>alert(1)</script>', { last_status: 'error', last_error: '"><img src=x onerror=alert(2)>' })
  ], NOW);
  assert.doesNotMatch(evil, /<script>alert\(1\)<\/script>/);
  assert.doesNotMatch(evil, /<img src=x/);
  assert.match(evil, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(evil, /&quot;&gt;&lt;img src=x/);
  // Daftar kosong: pesan jujur, bukan tabel kosong.
  assert.match(cron.buildCronHealthHtml([], NOW), /Belum ada run tercatat untuk job ini\./);
});

test('badge: hanya warn + never yang dihitung sebagai masalah', () => {
  const { cron } = loadCronUi('id');
  const rows = [
    row('recurring'), // ok
    row('daily', { last_status: 'running', last_finished_at: null, last_started_at: new Date(NOW.getTime() - 5 * 60 * 1000).toISOString() }), // running: bukan masalah
    row('webauthn-purge', { last_status: null, last_started_at: null, last_finished_at: null }), // never: masalah
    row('snapshot', { last_status: 'error', last_error: 'x' }) // warn: masalah
  ];
  assert.equal(cron.countProblemCronJobs(rows, NOW), 2);
  assert.equal(cron.countProblemCronJobs([row('recurring')], NOW), 0);
  assert.equal(cron.countProblemCronJobs([], NOW), 0);
});

test('loadCronHealth: sukses render + badge; gagal RPC fail-soft (return false)', async () => {
  // Baris 'recurring' relatif terhadap jam nyata (bukan NOW yang tetap):
  // loadCronHealth memakai new Date() di dalam, jadi fixture 30 Nov 01:05
  // WIB jadi basi (>25 jam) begitu jam nyata melewati 1 Des 02:05 WIB dan
  // badge berubah 1 -> 2. Baris 'never' tetap tanpa waktu (deterministik).
  const fresh = () => {
    const t = Date.now();
    return {
      last_started_at: new Date(t - 60 * 60 * 1000).toISOString(),
      last_finished_at: new Date(t - 60 * 60 * 1000 + 5000).toISOString()
    };
  };
  const rows = [
    row('recurring', fresh()),
    row('webauthn-purge', { last_status: null, last_started_at: null, last_finished_at: null })
  ];
  const ok = loadCronUi('id', { rows });
  assert.equal(await ok.cron.loadCronHealth(), true);
  assert.match(ok.getLastMarkup(), /recurring/);
  assert.match(ok.getLastMarkup(), /Belum pernah jalan/);
  assert.equal(ok.elements['adm-cron-health-badge'].textContent, '1');
  assert.equal(ok.elements['adm-cron-health-badge'].classList.contains('hidden'), false);

  const allOk = loadCronUi('id', { rows: [row('recurring', fresh())] });
  assert.equal(await allOk.cron.loadCronHealth(), true);
  assert.equal(allOk.elements['adm-cron-health-badge'].textContent, '0');
  assert.equal(allOk.elements['adm-cron-health-badge'].classList.contains('hidden'), true);

  const failed = loadCronUi('id', { error: new Error('Forbidden') });
  assert.equal(await failed.cron.loadCronHealth(), false);
  assert.match(failed.getLastMarkup(), /Status cron tidak dapat dimuat\./);
  assert.equal(failed.elements['adm-cron-health-badge'].classList.contains('hidden'), true);
});
