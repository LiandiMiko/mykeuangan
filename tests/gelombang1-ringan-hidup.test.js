// Gelombang 1 v3.27 — "aplikasi terasa ringan & hidup" (APK WebView):
// (1) blur latar dialog/tombol hero/bilah Simpan mati di HP + APK,
//     gumpalan hero = gradien radial (tanpa filter blur);
// (2) sheet bisa diseret turun untuk ditutup + tarik-refresh elastis;
// (3) ikon + warna per kategori dari satu helper, ikon wajib ada di
//     subset Phosphor;
// (6) animasi Chart.js maks 400 ms, mati di APK.
// Hapus-baris FLIP dikunci di tests/ui-ringkas-motion.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = (p) => fs.readFileSync(p, 'utf8');
const styles = read('src/styles.html');

test('blur: scrim dialog opak di <1024px dan APK, desktop tetap blur', () => {
  assert.match(styles, /\.swal2-container\.swal2-backdrop-show \{\s*backdrop-filter: blur\(8px\);/, 'desktop web tetap blur');
  const phone = styles.indexOf('@media (max-width: 1023.98px) {\n    .swal2-container.swal2-backdrop-show {');
  assert.ok(phone > 0, 'blok HP mematikan blur latar dialog');
  assert.match(styles.slice(phone, phone + 400), /backdrop-filter: none;[\s\S]*?background: rgba\(15, 23, 42, 0\.62\) !important;/);
  assert.match(styles, /\.mk-native-app \.swal2-container\.swal2-backdrop-show \{\s*backdrop-filter: none;/);
  assert.match(styles, /\.mk-native-app \.mk-blur-wide \{\s*backdrop-filter: none !important;/);
  const dash = read('src/dashboard.html');
  assert.match(dash, /class="mk-hero-blur pointer-events-none absolute -top-24 -right-24 w-72 h-72"/);
  assert.doesNotMatch(dash, /blur-2xl/, 'gumpalan hero tanpa filter blur');
  assert.match(styles, /\.mk-hero-blur \{\s*background: radial-gradient\(closest-side,/);
  assert.match(dash, /backdrop-blur-md mk-blur-wide/, 'tombol hero: blur hanya desktop web');
  const form = read('src/form.html');
  assert.doesNotMatch(form, /backdrop-blur/, 'bilah Simpan sticky HP tanpa blur');
});

function loadNativeUx() {
  const listeners = {};
  const sandbox = {
    console,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {},
    document: { addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); } },
    setTimeout,
    clearTimeout
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-feat-native-ux.js'), sandbox);
  return { sandbox, listeners };
}

test('gestur: rubber band, ambang tutup sheet, kecepatan, tarik-refresh elastis', () => {
  const { sandbox, listeners } = loadNativeUx();
  const g = sandbox.__mkFeat.gesture;
  assert.equal(g.sheetRubberBand(50), 50, 'ke bawah 1:1 dengan jari');
  const up = g.sheetRubberBand(-400);
  assert.ok(up < 0 && up > -24, `ke atas teredam, maks 24px (${up})`);
  assert.ok(g.sheetRubberBand(-10) > -10, 'redaman sejak awal');
  assert.equal(g.sheetShouldDismiss(0, 2, 500), false, 'tanpa geser tidak menutup');
  assert.equal(g.sheetShouldDismiss(30, 0.8, 500), true, 'kibasan cepat menutup');
  assert.equal(g.sheetShouldDismiss(100, 0, 500), false, 'pelan di bawah ambang memantul balik');
  assert.equal(g.sheetShouldDismiss(141, 0, 900), true, 'ambang jarak maks 140px');
  assert.equal(g.sheetShouldDismiss(91, 0, 300), true, 'ambang jarak 30% tinggi sheet');
  const v = g.sheetVelocity([{ t: 0, y: 0 }, { t: 400, y: 10 }, { t: 450, y: 40 }, { t: 500, y: 80 }]);
  assert.equal(v, 0.7, 'kecepatan dari jendela 100 ms terakhir saja (400-500 ms)');
  assert.equal(g.ptrOffset(40), 20, 'pil mengikuti setengah tarikan');
  assert.ok(g.ptrOffset(200) < 100 && g.ptrOffset(200) > g.ptrOffset(120), 'sesudah ambang makin berat tapi tetap bergerak');
  assert.ok((listeners.DOMContentLoaded || []).length >= 2, 'tarik-refresh + seret sheet dipasang saat DOM siap');
  const src = read('web/ui-feat-native-ux.js');
  assert.match(src, /c\.addEventListener\('touchmove', \(e\) => \{\s*if \(s && s\.dragging && e\.cancelable\) e\.preventDefault\(\);\s*\}, \{ passive: false \}\);/,
    'non-pasif hanya di container Swal, bukan dokumen');
  assert.doesNotMatch(src, /document\.addEventListener\('touchmove'[^\n]*passive: false/);
  assert.match(src, /container\.click\(\);/, 'tutup lewat ketuk latar Swal (allowOutsideClick dihormati)');
  assert.match(src, /if \(e\.target\.closest\('input, textarea, select/, 'seret tidak mulai dari input');
  // Regresi lama: sidebar HP selalu `hidden`, cek -translate-x-full
  // saja membuat tarik-refresh tidak pernah aktif di HP.
  assert.match(src, /!sb\.classList\.contains\('hidden'\) && !sb\.classList\.contains\('-translate-x-full'\)/);
  assert.match(src, /const minShow = new Promise\(\(r\) => setTimeout\(r, 600\)\);/, 'putaran refresh tidak berkedip');
  assert.match(styles, /@media \(max-width: 639px\) and \(prefers-reduced-motion: no-preference\) \{\s*\.swal2-container\.swal2-center>\.swal2-popup\.swal2-hide\.mk-sheet-out:not\(\.swal2-toast\) \{\s*animation: mkSheetDragOut/);
  assert.match(styles, /@keyframes mkSheetDragOut \{\s*from \{\s*transform: translateY\(var\(--mk-sheet-y, 0px\)\);/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{\s*#mkPullRefreshPill\.mk-ptr-release \{\s*transition: none;/);
});

function loadDash(extra) {
  const sandbox = Object.assign({
    console,
    DB: { wallets: [], transactions: [] },
    escapeHtmlJS: (s) => String(s ?? ''),
    escapeAttrJS: (s) => String(s ?? ''),
    formatRupiah: (n) => 'Rp ' + n,
    formatTanggalLokal: (d) => String(d),
    mkActionAttrs: () => '',
    t: (k) => k,
    document: { getElementById: () => null, querySelectorAll: () => [] },
    localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    addEventListener() {}
  }, extra || {});
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/finance-pro.js'), sandbox);
  vm.runInContext(read('web/ui-dashboard.js'), sandbox);
  return sandbox;
}

test('ikon kategori: satu helper, ikon dari subset Phosphor, cadangan per tipe', () => {
  const sb = loadDash();
  const v = (k, tipe) => sb.txCategoryVisual(k, tipe || 'Pengeluaran');
  assert.equal(v('Makanan').icon, 'receipt');
  assert.match(v('Makanan').tint, /bg-amber-50/);
  assert.equal(v('Transport').icon, 'gauge');
  assert.equal(v('Tagihan').icon, 'file-text');
  assert.equal(v('Belanja').icon, 'tag');
  assert.equal(v('Hiburan').icon, 'music-notes');
  assert.equal(v('Zakat/Sedekah').icon, 'hand-coins');
  assert.equal(v('Penyesuaian Saldo').icon, 'scales');
  assert.equal(v('Gaji', 'Pemasukan').icon, 'money');
  assert.equal(v('Kursus Online').icon, 'lightbulb', '"rs" aturan kesehatan tidak cocok di tengah kata');
  assert.equal(v('Starbucks').key, 'makan', 'kata kunci aturan otomatis finance-pro dipakai ulang');
  assert.equal(v('Lainnya').icon, 'receipt', 'cadangan keluar');
  assert.equal(v('Lainnya', 'Pemasukan').icon, 'arrow-down-left', 'cadangan masuk');
  assert.strictEqual(v('Makanan'), v('Makanan'), 'hasil di-cache per kategori');

  const subset = read('web/phosphor-subset/regular/style.css');
  const src = read('web/ui-dashboard.js');
  const icons = [...src.matchAll(/\{ key: '[a-z]+', re: .*?, icon: '([a-z0-9-]+)'/g)].map((m) => m[1]).concat(['arrow-down-left', 'receipt']);
  // Ikon dipilih dinamis (`ph-${visual.icon}`): wajib tercatat di
  // DYNAMIC_ICONS supaya subset yang dibuat ulang tidak membuangnya.
  const subsetScript = read('scripts/subset-phosphor.mjs');
  const dynamicRegular = subsetScript.slice(subsetScript.indexOf('regular: ['), subsetScript.indexOf('bold: ['));
  for (const name of new Set(icons)) {
    assert.ok(subset.includes(`.ph.ph-${name}:before`), `ikon ${name} harus ada di subset regular`);
    assert.ok(dynamicRegular.includes(`'${name}'`), `ikon ${name} harus ada di DYNAMIC_ICONS.regular`);
  }

  const html = sb.buildTxRowHtml({ id: 'x', tanggal: '2026-12-01', tipe: 'Pengeluaran', kategori: 'Transport', nominal: 1000, keterangan: 'ojek' }, 'text-rose-600');
  assert.match(html, /<div class="mk-tx-icon w-9 h-9 sm:w-10 sm:h-10 rounded-xl [^"]*bg-sky-50/);
  assert.match(html, /<i class="ph ph-gauge text-lg"/);
  assert.match(html, /rounded-2xl bg-slate-50 dark:bg-slate-800\/50/, 'latar baris satu versi');
  assert.match(html, /−Rp 1000/, 'tanda nominal di semua daftar');
});

test('nama dompet di baris hanya bila dompet lebih dari satu', () => {
  const tx = { id: 'x', tanggal: '2026-12-01', tipe: 'Pengeluaran', kategori: 'Makan', nominal: 1, keterangan: 'nasi', walletId: 'w2' };
  const one = loadDash({ DB: { wallets: [{ id: 'w1' }] }, walletName: () => 'BCA' });
  assert.doesNotMatch(one.buildTxRowHtml(tx, 'c'), /BCA/);
  const two = loadDash({ DB: { wallets: [{ id: 'w1' }, { id: 'w2' }] }, walletName: () => 'BCA' });
  assert.match(two.buildTxRowHtml(tx, 'c'), /nasi · BCA/);
});

function loadVendors(opts) {
  const html = { classList: { contains: (c) => Boolean(opts.native) && c === 'mk-native-app' } };
  const win = {
    document: { documentElement: html, head: { appendChild() {} }, createElement: () => ({}) },
    matchMedia: () => ({ matches: Boolean(opts.reduced) }),
    Chart: { defaults: { font: {}, animation: { duration: 1000, easing: 'easeOutQuart' } } }
  };
  win.window = win;
  const sandbox = { console, window: win, document: win.document };
  vm.createContext(sandbox);
  vm.runInContext(read('web/lazy-vendors.js'), sandbox);
  return win;
}

test('Chart.js: animasi maks 400 ms di web, mati di APK dan reduced-motion', async () => {
  const web = loadVendors({});
  await web.ensureChart();
  assert.equal(web.Chart.defaults.animation.duration, 400);
  assert.equal(web.Chart.defaults.animation.easing, 'easeOutQuart', 'opsi lain tidak diubah');
  const apk = loadVendors({ native: true });
  await apk.ensureChart();
  assert.equal(apk.Chart.defaults.animation, false);
  const reduced = loadVendors({ reduced: true });
  await reduced.ensureChart();
  assert.equal(reduced.Chart.defaults.animation, false);
});
