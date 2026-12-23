// Loading berdetail tahap nyata + aset lokal (amend PR #94, 23 Des 2026).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

function makeMotion({ reduced = false, lang = 'id' } = {}) {
  const timers = [];
  const classes = new Set(['hide']);
  const labelEl = { textContent: '' };
  const detailEl = { textContent: '' };
  const el = {
    classList: {
      add: (c) => classes.add(c), remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c), toggle: () => {}
    },
    setAttribute: () => {},
    querySelector: (sel) => (sel.includes('label') ? labelEl : detailEl)
  };
  const sandbox = {
    console, localStorage: { getItem: () => lang },
    document: {
      hidden: false, documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      getElementById: () => el, addEventListener: () => {}
    },
    matchMedia: () => ({ matches: reduced }),
    requestAnimationFrame: (fn) => fn(),
    setTimeout: (fn, ms) => { timers.push({ fn, ms, cleared: false }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].cleared = true; },
    addEventListener: () => {}
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-motion.js'), sandbox);
  const fire = (ms) => timers.filter((t) => t.ms === ms && !t.cleared).forEach((t) => t.fn());
  return { motion: sandbox.mkMotion, classes, labelEl, detailEl, timers, fire };
}

test('langkah berubah mengikuti tahap, hilang saat selesai', () => {
  const { motion, classes, labelEl, detailEl } = makeMotion();
  motion.showBrandLoading('Masuk ke akunmu…', 'Memverifikasi email dan kata sandi', true);
  assert.equal(detailEl.textContent, 'Memverifikasi email dan kata sandi');
  motion.stepBrandLoading('Memeriksa profil akun');
  assert.equal(detailEl.textContent, 'Memeriksa profil akun');
  motion.stepBrandLoading('Mengambil dompet, transaksi, dan tema');
  assert.equal(detailEl.textContent, 'Mengambil dompet, transaksi, dan tema');
  motion.stepBrandLoading('Menggambar dashboard');
  assert.equal(detailEl.textContent, 'Menggambar dashboard');
  assert.equal(labelEl.textContent, 'Masuk ke akunmu…');
  assert.equal(motion.isBrandLoadingActive(), true);
  motion.hideBrandLoading();
  assert.equal(motion.isBrandLoadingActive(), false);
  assert.equal(classes.has('mk-brand-loading-open'), false);
});

test('step memulai hold untuk sesi dipulihkan/OAuth; onlyIfActive tidak memulai', () => {
  const a = makeMotion();
  assert.equal(a.motion.stepBrandLoading('Mengambil dompet, transaksi, dan tema', undefined, true), false);
  assert.equal(a.motion.isBrandLoadingActive(), false, 'cold start tamu tidak ditutupi kartu');
  assert.equal(a.motion.stepBrandLoading('Memeriksa profil akun', 'Masuk ke akunmu…'), true);
  assert.equal(a.motion.isBrandLoadingActive(), true);
  assert.equal(a.labelEl.textContent, 'Masuk ke akunmu…');
});

test('aksi instan: watch selesai sebelum ambang tidak pernah tampil', async () => {
  const { motion, classes, fire } = makeMotion();
  let resolveWork;
  const work = new Promise((r) => { resolveWork = r; });
  motion.watchBrandLoading('Mengganti tema…', 'Mewarnai ulang grafik tema Pixel', work);
  resolveWork();
  await work; await Promise.resolve();
  fire(140); // ambang lewat sesudah kerja selesai: tetap tidak tampil
  assert.equal(classes.has('mk-brand-loading-open'), false);
  assert.equal(classes.has('hide'), true);
});

test('kerja lambat: watch tampil sesudah ambang, hilang segera selesai/gagal', async () => {
  const ok = makeMotion();
  let resolveWork;
  const work = new Promise((r) => { resolveWork = r; });
  ok.motion.watchBrandLoading('Mengganti tema…', 'Mewarnai ulang grafik tema Pixel', work);
  assert.equal(ok.classes.has('mk-brand-loading-open'), false, 'belum tampil sebelum ambang');
  ok.fire(140);
  assert.equal(ok.classes.has('mk-brand-loading-open'), true);
  assert.equal(ok.detailEl.textContent, 'Mewarnai ulang grafik tema Pixel');
  resolveWork();
  await work; await Promise.resolve();
  assert.equal(ok.classes.has('mk-brand-loading-open'), false, 'hilang segera selesai, tanpa minimum palsu');

  const bad = makeMotion();
  let rejectWork;
  const failing = new Promise((_, rej) => { rejectWork = rej; });
  bad.motion.watchBrandLoading('Mode gelap…', 'Mewarnai ulang grafik mode gelap', failing);
  bad.fire(140);
  assert.equal(bad.classes.has('mk-brand-loading-open'), true);
  rejectWork(new Error('gagal'));
  await failing.catch(() => {}); await Promise.resolve();
  assert.equal(bad.classes.has('mk-brand-loading-open'), false, 'hilang saat gagal');
});

test('failsafe: hold yang lupa disembunyikan hilang sendiri; langkah me-reset failsafe', () => {
  const { motion, classes, timers, fire } = makeMotion();
  motion.showBrandLoading('Mengganti akun…', 'Memeriksa antrean offline', true);
  motion.stepBrandLoading('Menutup sesi di server');
  const failsafes = timers.filter((t) => t.ms === 15000);
  assert.equal(failsafes.length, 2, 'tiap langkah memasang failsafe baru');
  assert.equal(failsafes[0].cleared, true, 'failsafe lama dibatalkan');
  fire(15000);
  assert.equal(classes.has('mk-brand-loading-open'), false);
  assert.equal(motion.isBrandLoadingActive(), false);
});

test('reduced-motion: kartu teks statis tetap tampil; EN mengikuti bahasa', () => {
  const { motion, classes, labelEl, detailEl } = makeMotion({ reduced: true, lang: 'en' });
  motion.showBrandLoading('Masuk ke akunmu…', 'Memeriksa profil akun', true);
  assert.equal(classes.has('mk-brand-loading-open'), true);
  assert.equal(labelEl.textContent, 'Signing in…');
  assert.equal(detailEl.textContent, 'Checking your account profile');
  motion.hideBrandLoading();
  assert.equal(classes.has('hide'), true, 'reduced-motion: hilang tanpa transisi');
  const css = read('src/styles.html');
  const noPref = css.lastIndexOf('@media (prefers-reduced-motion: no-preference)');
  assert.ok(noPref > -1 && css.indexOf('.mk-brand-loading-open .mk-load-coin', noPref) > noPref,
    'animasi koin hanya di no-preference');
});

test('pengikat tahap nyata per jalur (sebelum await/render tahap itu)', () => {
  const auth = read('web/supabase-auth.js');
  // login: verifikasi sebelum signInWithPassword
  assert.ok(auth.indexOf('Memverifikasi email dan kata sandi') < auth.indexOf('signInWithPassword'));
  // profil sebelum query profiles; data lokal sebelum switchQueueIdentity
  assert.ok(auth.indexOf('Memeriksa profil akun') < auth.indexOf("sb.from('profiles')"));
  assert.ok(auth.indexOf('Menyiapkan data lokal akunmu') < auth.indexOf('await switchQueueIdentity'));
  // register + Google
  assert.ok(auth.indexOf('Mendaftarkan akun ke server') < auth.indexOf('sb.auth.signUp'));
  assert.match(auth, /Membuka halaman Google/);
  assert.match(auth, /Mengalihkan ke Google/);
  // logout berurutan (label awal force/normal dipilih ternary
  // sebelum guard; langkah sesudahnya berurutan)
  assert.ok(auth.indexOf('Memeriksa antrean offline') < auth.indexOf('await guardOfflineQueueBeforeLogout()'));
  const logoutBody = auth.slice(auth.indexOf('window.logout'));
  const order = ['Mengamankan sesi dan data lokal', 'Menutup sesi di server', 'Membersihkan data lokal']
    .map((t) => logoutBody.lastIndexOf(t));
  assert.deepEqual(order, [...order].sort((x, y) => x - y));
  const api = read('web/supabase-api.js');
  assert.match(api, /Menyiapkan mode demo…/);
  assert.match(api, /Keluar dari mode demo…/);
  const native = read('web/native-bridge.js');
  assert.ok(native.indexOf('Menukar kode Google menjadi sesi') < native.indexOf('exchangeCodeForSession'));
  const shellFull = read('web/ui-shell.js');
  const shell = shellFull.slice(shellFull.indexOf('async function loadInitialAppData'));
  assert.ok(shell.indexOf('Mengambil dompet, transaksi, dan tema') < shell.indexOf("callServer('getInitialData')"));
  assert.ok(shell.indexOf('Menyusun data keuanganmu') < shell.indexOf('applyLoadedInitialData(data)'));
  assert.ok(shell.indexOf('initialRenderDetail()') < shell.indexOf('finishReadyUiState();'),
    'label render pertama mengikuti view hash nyata, sebelum render');
  // tidak ada persen karangan / delay kosmetik di jalur loading
  const motion = read('web/ui-motion.js');
  assert.doesNotMatch(motion, /brandLoading[^;]*%|setTimeout\([^,]+,\s*(?:[1-9]\d{2,})\)[^;]*step/);
});

test('aset lokal: jangkar CDN hanya source, build me-rewrite + gagal bila vendor hilang', () => {
  const build = read('build.mjs');
  assert.match(build, /CDN_TO_LOCAL_VENDOR/);
  assert.match(build, /tidak satu pun URL CDN/);
  const shell = read('web/ui-shell.js');
  // harga pasar (data live) ditunda ke idle, keluar jalur login
  assert.match(shell, /requestIdleCallback\(run, \{ timeout: 6000 \}\)/);
  // tidak ada <img>/font/audio eksternal di source permukaan aplikasi
  const index = read('src/Index.html');
  assert.doesNotMatch(index, /<img[^>]+src="https?:/);
  assert.match(index, /font-src 'self' data:/);
  assert.match(index, /media-src 'self'/);
});
