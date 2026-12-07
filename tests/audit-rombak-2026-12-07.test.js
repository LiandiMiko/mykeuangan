// Audit menyeluruh + rombak animasi 7 Des 2026.
// Mengunci: helper motion murni, GSAP vendor lokal ter-pin, bot
// Telegram hanya chat pribadi, cache AI tanpa payload plaintext,
// deklarasi verify_jwt, tema Indigo/Mission hidup lagi, hash routing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadMotion(extra) {
  const sandbox = Object.assign({ console }, extra || {});
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/ui-motion.js', 'utf8'), sandbox);
  return sandbox;
}

test('motion: cycleProgress posisi hari dalam siklus gajian', () => {
  const { __mkMotionPure } = loadMotion();
  const mid = __mkMotionPure.cycleProgress('2026-11-25', '2026-12-24', '2026-12-07');
  assert.equal(mid.total, 30);
  assert.equal(mid.day, 13);
  assert.equal(mid.remaining, 17);
  assert.equal(mid.state, 'current');
  assert.ok(mid.fraction > 0.4 && mid.fraction < 0.45);

  const first = __mkMotionPure.cycleProgress('2026-12-01', '2026-12-31', '2026-12-01');
  assert.equal(first.day, 1);
  assert.equal(first.fraction, 0);

  const last = __mkMotionPure.cycleProgress('2026-12-01', '2026-12-31', '2026-12-31');
  assert.equal(last.day, 31);
  assert.equal(last.remaining, 0);
  assert.equal(last.fraction, 1);

  assert.equal(__mkMotionPure.cycleProgress('2026-12-01', '2026-12-31', '2026-11-30').state, 'before');
  assert.equal(__mkMotionPure.cycleProgress('2026-12-01', '2026-12-31', '2027-01-01').state, 'after');
  assert.equal(__mkMotionPure.cycleProgress('bukan-tanggal', '2026-12-31', '2026-12-07'), null);
  assert.equal(__mkMotionPure.cycleProgress('2026-12-31', '2026-12-01', '2026-12-07'), null);
});

test('motion: shouldCountMoney hanya bila nilai berubah dan terbaca', () => {
  const { __mkMotionPure } = loadMotion();
  assert.equal(__mkMotionPure.shouldCountMoney(0, 1500000, {}), true);
  assert.equal(__mkMotionPure.shouldCountMoney(1500000, 1500000, {}), false, 'render ulang tanpa perubahan tidak memutar angka');
  assert.equal(__mkMotionPure.shouldCountMoney(0, 1500000, { hidden: true }), false, 'nominal tersembunyi tidak dianimasikan');
  assert.equal(__mkMotionPure.shouldCountMoney(0, 999999999999, { fullTextLength: 18 }), false, 'bentuk singkat tidak dihitung naik');
  assert.equal(__mkMotionPure.shouldCountMoney(0, 999999999999, { fullTextLength: 18, expanded: true }), true);
  assert.equal(__mkMotionPure.shouldCountMoney(NaN, 10, {}), false);
});

test('motion: tanpa GSAP / reduced-motion = state akhir langsung', () => {
  const plain = loadMotion();
  const el = { innerText: '', style: {} };
  assert.equal(plain.mkMotion.countMoney(el, 0, 100, String), false, 'tanpa GSAP pemanggil memasang teks final');
  assert.equal(plain.mkMotion.cycleRibbon(el, 0.5), false);
  assert.equal(el.style.transform, 'scaleX(0.5)', 'pita siklus tetap terpasang tanpa animasi');
  assert.equal(plain.mkMotion.enterView(null), false);

  const reduced = loadMotion({
    matchMedia: () => ({ matches: true }),
    gsap: { to() { throw new Error('GSAP tidak boleh dipanggil saat reduced-motion'); }, fromTo() { throw new Error('GSAP tidak boleh dipanggil saat reduced-motion'); } }
  });
  assert.equal(reduced.mkMotion.reducedMotion(), true);
  assert.equal(reduced.mkMotion.pop({}), false);
  assert.equal(reduced.mkMotion.shake({}), false);
});

test('motion: GSAP vendor lokal ter-pin hash, bukan CDN runtime', () => {
  const manifest = fs.readFileSync('scripts/fetch-vendors.mjs', 'utf8');
  assert.match(manifest, /file: 'gsap\.min\.js', url: 'https:\/\/cdn\.jsdelivr\.net\/npm\/gsap@3\.13\.0\/dist\/gsap\.min\.js', sha256: '[0-9a-f]{64}', sha384: '[A-Za-z0-9+/=]+'/);
  const build = fs.readFileSync('build.mjs', 'utf8');
  assert.match(build, /\['https:\/\/cdn\.jsdelivr\.net\/npm\/gsap@3\.13\.0\/dist\/gsap\.min\.js', 'gsap\.min\.js'\]/);
  assert.match(build, /'ui-motion\.js'/, 'ui-motion.js harus terdaftar di urutan modul build');
  const styles = fs.readFileSync('src/styles.html', 'utf8');
  assert.match(styles, /gsap@3\.13\.0\/dist\/gsap\.min\.js"\s*\n\s*integrity="sha384-[^"]+"/, 'jangkar GSAP membawa SRI');
  const motion = fs.readFileSync('web/ui-motion.js', 'utf8');
  assert.doesNotMatch(motion, /ease:\s*['"](elastic|bounce)/, 'tidak ada easing bounce/elastic untuk uang');
});

test('keamanan: bot Telegram menolak chat non-pribadi (grup/kanal)', () => {
  const src = fs.readFileSync('supabase/functions/telegram-bot/index.ts', 'utf8');
  const guard = src.indexOf("msg.chat?.type !== 'private'");
  assert.ok(guard !== -1, 'guard chat.type private harus ada');
  const pairing = src.indexOf('await handlePairingCommand(chat');
  const lookup = src.indexOf("from('telegram_chats').select('user_id')");
  assert.ok(guard < pairing, 'guard harus sebelum pairing');
  assert.ok(guard < lookup, 'guard harus sebelum lookup akun/perintah');
});

test('keamanan: cache analisis AI tidak menyimpan payload keuangan', () => {
  const src = fs.readFileSync('web/ui-pro-insights.js', 'utf8');
  assert.match(src, /AI_ANALYSIS_CACHE, \{ period: payload\.period, savedAt, meta: meta \|\| null, parsed \}\)/, 'cache hanya menyimpan hasil analisis, bukan payload snapshot');
  assert.match(src, /buildEnrichedAiSnapshot\(DB, DB\.currentPeriod/, 'payload dibangun ulang dari DB saat restore');
  assert.match(src, /function aiChatStorage\(\)/, 'riwayat chat AI sadar PIN');
  assert.match(src, /mk_app_pin_hash'\)\) return sessionStorage/, 'PIN aktif = riwayat chat hanya sessionStorage');
});

test('keamanan: verify_jwt terdeklarasi untuk ketujuh Edge Function', () => {
  const cfg = fs.readFileSync('supabase/config.toml', 'utf8');
  const expected = {
    'telegram-bot': 'false',
    'account-cleanup': 'false',
    'admin-password': 'true',
    'admin-user-ops': 'true',
    'delete-account': 'true',
    'telegram-setup': 'true',
    webauthn: 'true'
  };
  for (const [fn, value] of Object.entries(expected)) {
    assert.match(cfg, new RegExp(`\\[functions\\.${fn}\\]\\s*\\nverify_jwt = ${value}`), `${fn} verify_jwt=${value}`);
  }
});

test('tampilan: tema Indigo + Mission bisa dipilih lagi', () => {
  const shell = fs.readFileSync('web/ui-shell.js', 'utf8');
  assert.match(shell, /DEFAULT_THEMES = \['', 'theme-indigo', 'theme-pink', 'theme-blue', 'theme-pixel', 'theme-mission', 'theme-ramp'\]/);
  for (const file of ['src/settings.html', 'src/Index.html']) {
    const html = fs.readFileSync(file, 'utf8');
    assert.match(html, /data-theme-btn="theme-indigo"/, `${file} tombol Indigo`);
    assert.match(html, /data-theme-btn="theme-mission"/, `${file} tombol Mission`);
  }
});

test('tampilan: hash routing + pita siklus + target sentuh form', () => {
  const shell = fs.readFileSync('web/ui-shell.js', 'utf8');
  assert.match(shell, /history\.pushState\(\{ mkView: id \}/, 'view tercermin di URL');
  assert.match(shell, /addEventListener\('hashchange'/, 'tombol Back kembali ke view sebelumnya');
  assert.match(shell, /mkMotion\.enterView\(target\)/, 'transisi masuk view via GSAP');
  assert.doesNotMatch(shell, /behavior: reduceScrollMotion \? 'auto' : 'smooth'/, 'scroll ganti view tidak lagi smooth');

  const dash = fs.readFileSync('src/dashboard.html', 'utf8');
  assert.match(dash, /id="dashCycleFill"/);
  assert.match(dash, /role="progressbar" id="dashCycleBar"/);
  assert.doesNotMatch(dash, /text-\[11px\][^>]*id="dash-(in|out)-delta"/, 'delta hero minimal 12px');

  const form = fs.readFileSync('src/form.html', 'utf8');
  assert.doesNotMatch(form, /min-h-(8|9|10)\b/, 'target sentuh form minimal 44px (min-h-11)');
});
