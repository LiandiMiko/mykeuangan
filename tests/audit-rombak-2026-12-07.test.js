// Audit menyeluruh + rombak animasi 7 Des 2026.
// Mengunci: helper motion murni, motion WAAPI tanpa GSAP, bot
// Telegram hanya chat pribadi, cache AI tanpa payload plaintext,
// deklarasi verify_jwt, hash routing. (Koreksi 7 Des 2026 malam:
// tema Indigo/Mission yang sempat dihidupkan audit ternyata memang
// sengaja dihapus Liandi — guard-nya kini memastikan keduanya TIDAK
// ada di pemilih; lihat docs/audit-2026-12-07.md.)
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

test('motion: tanpa WAAPI/rAF / reduced-motion = state akhir langsung', () => {
  const plain = loadMotion();
  const el = { innerText: '', style: {} };
  assert.equal(plain.mkMotion.countMoney(el, 0, 100, String), false, 'tanpa rAF pemanggil memasang teks final');
  assert.equal(plain.mkMotion.cycleRibbon(el, 0.5), false);
  assert.equal(el.style.transform, 'scaleX(0.5)', 'pita siklus tetap terpasang tanpa animasi');
  assert.equal(plain.mkMotion.enterView(null), false);

  let animateCalls = 0;
  const reduced = loadMotion({ matchMedia: () => ({ matches: true }) });
  const rel = { style: {}, animate() { animateCalls++; return {}; } };
  assert.equal(reduced.mkMotion.reducedMotion(), true);
  assert.equal(reduced.mkMotion.pop(rel), false);
  assert.equal(reduced.mkMotion.shake(rel), false);
  assert.equal(reduced.mkMotion.countMoney(rel, 0, 100, String), false);
  assert.equal(animateCalls, 0, 'reduced-motion: el.animate tidak boleh dipanggil');
});

test('motion: WAAPI/rAF murni — GSAP tidak dimuat di muatan awal (tambal lemot 10 Des 2026)', () => {
  const manifest = fs.readFileSync('scripts/fetch-vendors.mjs', 'utf8');
  assert.doesNotMatch(manifest, /gsap\.min\.js/, 'GSAP keluar dari manifest vendor');
  const build = fs.readFileSync('build.mjs', 'utf8');
  assert.doesNotMatch(build, /'gsap\.min\.js'/, 'GSAP keluar dari peta vendor build');
  assert.match(build, /'ui-motion\.js'/, 'ui-motion.js harus terdaftar di urutan modul build');
  const styles = fs.readFileSync('src/styles.html', 'utf8');
  assert.doesNotMatch(styles, /<script[^>]*gsap/, 'tidak ada jangkar script GSAP di styles.html');
  const motion = fs.readFileSync('web/ui-motion.js', 'utf8');
  assert.doesNotMatch(motion, /root\.gsap|gsap\.(to|fromTo|from)\(/, 'ui-motion tidak memanggil GSAP');
  assert.doesNotMatch(motion, /overwrite:\s*['"]auto['"]/, "tidak ada overwrite:'auto' yang mahal");
  assert.doesNotMatch(motion, /EASE\w*\s*=\s*'[^']*(elastic|bounce)/, 'tidak ada easing bounce/elastic untuk uang');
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
  assert.match(src, /writeAiAnalysisCache\(\{ period: payload\.period, savedAt, meta: meta \|\| null, parsed \}\)/, 'cache hanya menyimpan hasil analisis, bukan payload snapshot');
  assert.match(src, /aiChatStorage\(\)\.setItem\(pro\.KEYS\.AI_ANALYSIS_CACHE/, 'kunci aktif = cache analisis hanya sessionStorage');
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

test('tampilan: tema Indigo + Mission TIDAK bisa dipilih (sengaja dihapus Liandi)', () => {
  const shell = fs.readFileSync('web/ui-shell.js', 'utf8');
  assert.match(shell, /DEFAULT_THEMES = \['', 'theme-pink', 'theme-blue', 'theme-pixel', 'theme-ramp'\]/);
  for (const file of ['src/settings.html', 'src/Index.html']) {
    const html = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(html, /data-theme-btn="theme-indigo"/, `${file} tanpa tombol Indigo`);
    assert.doesNotMatch(html, /data-theme-btn="theme-mission"/, `${file} tanpa tombol Mission`);
    assert.equal((html.match(/<button[^>]*data-theme-btn/g) || []).length, 5, `${file} tepat 5 swatch tema`);
  }
});

test('tampilan: hash routing + pita siklus + target sentuh form', () => {
  const shell = fs.readFileSync('web/ui-shell.js', 'utf8');
  assert.match(shell, /history\.pushState\(\{ mkView: id \}/, 'view tercermin di URL');
  assert.match(shell, /addEventListener\('hashchange'/, 'tombol Back kembali ke view sebelumnya');
  assert.match(shell, /mkMotion\.enterView\(target, dir\)/, 'transisi masuk view via WAAPI searah navigasi');
  assert.doesNotMatch(shell, /behavior: reduceScrollMotion \? 'auto' : 'smooth'/, 'scroll ganti view tidak lagi smooth');

  const dash = fs.readFileSync('src/dashboard.html', 'utf8');
  assert.match(dash, /id="dashCycleFill"/);
  assert.match(dash, /role="progressbar" id="dashCycleBar"/);
  assert.doesNotMatch(dash, /text-\[11px\][^>]*id="dash-(in|out)-delta"/, 'delta hero minimal 12px');

  const form = fs.readFileSync('src/form.html', 'utf8');
  assert.doesNotMatch(form, /min-h-(8|9|10)\b/, 'target sentuh form minimal 44px (min-h-11)');
});

test('animasi diperbanyak: helper murni arah view + fraksi bar', () => {
  const { __mkMotionPure } = loadMotion();
  const order = ['dashboard', 'histori', 'budgeting'];
  assert.equal(__mkMotionPure.viewDirection('dashboard', 'budgeting', order), 1, 'maju');
  assert.equal(__mkMotionPure.viewDirection('budgeting', 'dashboard', order), -1, 'mundur');
  assert.equal(__mkMotionPure.viewDirection('histori', 'histori', order), 0, 'sama');
  assert.equal(__mkMotionPure.viewDirection(null, 'histori', order), 0, 'awal');
  assert.equal(__mkMotionPure.viewDirection('dashboard', 'asing', order), 0, 'tidak dikenal');
  assert.equal(__mkMotionPure.barFraction(0), 0);
  assert.equal(__mkMotionPure.barFraction(50), 0.5);
  assert.equal(__mkMotionPure.barFraction(150), 1, 'over-budget mentok penuh');
  assert.equal(__mkMotionPure.barFraction(NaN), 0);
  assert.equal(__mkMotionPure.barFraction(-20), 0);
});

test('animasi diperbanyak: hook terpasang + CSS reduced-motion aman', () => {
  const dash = fs.readFileSync('web/ui-dashboard.js', 'utf8');
  assert.match(dash, /_prevMoney/, 'count-up angka dashboard hanya saat berubah');
  // Gelombang 2 v3.28: daftar Histori digambar (dan di-stagger) oleh
  // pemilik tunggalnya, filterHistoriView (ui-feat-analytics.js).
  const histori = fs.readFileSync('web/ui-feat-analytics.js', 'utf8');
  assert.match(histori, /mkMotion\.staggerIn\(listIn\)/, 'histori pemasukan stagger');
  assert.match(histori, /mkMotion\.staggerIn\(listOut\)/, 'histori pengeluaran stagger');
  assert.match(dash, /mkMotion\.fillBars/, 'bar target/strip terisi beranimasi');
  assert.match(dash, /mk-fill-bar/, 'bar memakai scaleX, bukan width');
  const budget = fs.readFileSync('web/ui-budget.js', 'utf8');
  assert.match(budget, /mkMotion\.fillBars\(container\)/, 'bar budget terisi beranimasi');
  const form = fs.readFileSync('web/ui-form.js', 'utf8');
  assert.match(form, /mkMotion\.highlight\(first\)/, 'item baru tersimpan disorot');
  assert.match(form, /mkMotion\.exitItem\(row\)/, 'item dihapus mengecil+memudar');
  assert.match(form, /mk-swal-success/, 'sukses simpan beranimasi centang');
  const shell = fs.readFileSync('web/ui-shell.js', 'utf8');
  assert.match(shell, /viewDirection\(lastViewId, id, VIEW_ORDER\)/, 'arah transisi antar-view');
  assert.match(shell, /mk-theme-switching/, 'ganti tema atomik tanpa badai transisi (restrukturisasi 16 Des 2026)');
  const styles = fs.readFileSync('src/styles.html', 'utf8');
  for (const marker of ['mk-shimmer', 'mk-float', 'mk-bar-fill', 'mk-popup-in', 'mk-toast-in', 'mk-just-saved', 'mk-nav-pop']) {
    assert.ok(styles.includes(marker), `CSS animasi ${marker} ada`);
  }
  assert.match(styles, /prefers-reduced-motion: reduce[\s\S]*\.mk-fill-bar/, 'reduced-motion mematikan animasi baru');
  const motion = fs.readFileSync('web/ui-motion.js', 'utf8');
  assert.doesNotMatch(motion, /ease: '[^']*(bounce|elastic)/i, 'tanpa easing bounce/elastic untuk uang');
});
