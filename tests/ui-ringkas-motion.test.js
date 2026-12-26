// Audit tampilan 27 Des 2026 ("ringkas tapi detail tetap ada" +
// "animasi terlalu flat"): mengunci keputusan tampilan ringkas dan
// motion baru supaya tidak kembali diam-diam.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = (p) => fs.readFileSync(p, 'utf8');
const styles = read('src/styles.html');
const dashJs = read('web/ui-dashboard.js');
const histJs = read('web/ui-feat-analytics.js');
const updatesHtml = read('src/updates.html');
const updatesJs = read('web/ui-feat-updates.js');
const budgetingHtml = read('src/budgeting.html');
const shellJs = read('web/ui-shell.js');
const i18n = read('src/i18n.html');

test('hero: nominal diukur + dikecilkan bila lebih lebar dari ruangnya (bug 768px)', () => {
  assert.match(dashJs, /function fitHeroValue\(el\)/);
  assert.match(dashJs, /const HERO_FIT_MIN_PX = 18;/);
  assert.match(dashJs, /el\.innerText = willCount \? full : text;\s*el\.dataset\.mkFinal = el\.innerText;\s*fitHeroValue\(el\);/);
  assert.match(dashJs, /root\.addEventListener\('resize'/, 'diukur ulang saat lebar jendela berubah');
});

test('baris transaksi: satu baris di HP + laci aksi ⋯ (Dashboard dan Histori)', () => {
  for (const src of [dashJs, histJs]) {
    assert.match(src, /class="mk-tx-row /);
    assert.match(src, /class="mk-tx-side /);
    assert.match(src, /class="mk-tx-amount /);
  }
  assert.match(histJs, /root\.txMoreButtonHtml\(tx\.kategori\)/);
  assert.match(dashJs, /data-action="toggleTxActions" data-args='\["\$this"\]' aria-expanded="false"/);
  assert.match(dashJs, /ph ph-dots-three/, 'ikon dari subset Phosphor (dots-three regular)');
  assert.match(styles, /\.mk-tx-row \.mk-tx-actions \{ display: none; \}/);
  assert.match(styles, /\.mk-tx-row\.mk-tx-open \.mk-tx-actions \{\s*display: flex; grid-column: 1 \/ -1; grid-row: 2;/);
  assert.match(styles, /\.mk-long-list > \* \{ content-visibility: auto; contain-intrinsic-size: auto 44px; \}/);
  for (const lang of ["'tx.more_actions': 'Aksi lain untuk'", "'tx.more_actions': 'More actions for'"]) assert.ok(i18n.includes(lang), lang);
});

test('kepala halaman: garis tebal kiri hilang (kecuali Pixel)', () => {
  const edges = [...styles.matchAll(/--mk-page-edge: (\d+)px;/g)].map((m) => Number(m[1]));
  assert.ok(edges.length >= 5);
  assert.equal(edges.filter((e) => e > 1).length, 1, 'hanya tema Pixel yang tetap tebal');
});

test('Pembaruan: hanya rilis terbaru terbuka, 12 rilis pertama + tombol rilis lama', () => {
  assert.equal((updatesHtml.match(/<article\s+data-release-card\b/g) || []).length, 1);
  assert.ok((updatesHtml.match(/<details\s+data-release-card\b/g) || []).length >= 99);
  assert.match(updatesHtml, /id="updatesShowOlderBtn" data-action="showOlderReleases"/);
  assert.match(updatesJs, /const RELEASE_PREVIEW_LIMIT = 12;/);
  assert.match(updatesJs, /const limit = !autoExpand && !showAllReleases \? RELEASE_PREVIEW_LIMIT : Infinity;/,
    'cari/filter tetap menyisir semua rilis');
  assert.match(i18n, /'updates\.show_older': 'Tampilkan \{n\} rilis lama'/);
});

test('Budgeting: empat panel tab ARIA, urutan bagian tetap, jalan masuk membuka panel pemilik', () => {
  for (const key of ['ringkasan', 'kategori', 'target', 'tagihan']) {
    assert.match(budgetingHtml, new RegExp(`role="tab" id="budgetTab-${key}" data-budget-tab="${key}" aria-controls="budgetPanel-${key}"`));
    assert.match(budgetingHtml, new RegExp(`id="budgetPanel-${key}" data-budget-panel="${key}" role="tabpanel"`));
  }
  const order = ['budgetPanel-ringkasan', 'budgetPanel-kategori', 'budgetPanel-target', 'zakatSection', 'budgetPanel-tagihan', 'recurringSection']
    .map((id) => budgetingHtml.indexOf(`id="${id}"`));
  assert.ok(order.every((i) => i > 0), 'semua bagian ada');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'urutan HTML bagian Budgeting tetap');
  assert.match(shellJs, /function revealBudgetPanelFor\(el\)/);
  assert.match(read('web/ui-zakat.js'), /root\.revealBudgetPanelFor\(document\.getElementById\('zakatSection'\)\)/);
  assert.match(updatesJs, /root\.revealBudgetPanelFor\(el\)/);
  assert.match(budgetingHtml, /id="budgetCategoryLegend"/, 'legenda proporsi berisi persen + nominal');
});

test('Laporan/Aset/Pengaturan: filter terlipat di HP, transfer 5 baris, sakelar', () => {
  assert.match(read('web/ui-reports.js'), /function collapseReportFilterOnPhone\(\)/);
  assert.match(read('src/laporan.html'), /id="lapFilterSummary"/);
  assert.match(read('web/ui-wallets.js'), /const TRANSFER_PREVIEW_LIMIT = 5;/);
  const reminders = read('web/ui-reminders.js');
  assert.match(reminders, /role="switch" \$\{mkActionAttrs\('toggleReminder', \[field\]\)\} aria-checked=/);
  assert.match(styles, /\.mk-switch\[aria-checked="true"\] \.mk-switch-knob \{ transform: translateX\(18px\); \}/);
});

function fakeEl(extra) {
  const el = Object.assign({
    nodeType: 1, style: {}, calls: [], children: [],
    classList: { contains: () => false, add() {}, remove() {} },
    animate(keyframes, options) {
      const anim = { keyframes, options, id: '', cancel() { if (this.oncancel) this.oncancel(); } };
      el.calls.push(anim);
      return anim;
    },
    getAnimations() { return el.calls.slice(); }
  }, extra || {});
  return el;
}
function loadMotion(extra) {
  const sandbox = Object.assign({ console }, extra || {});
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-motion.js'), sandbox);
  return sandbox;
}

test('motion: laci aksi, panel tab, momen tersimpan, hapus menutup celah', () => {
  const { mkMotion } = loadMotion({ getComputedStyle: () => ({ marginBottom: '6px', paddingTop: '10px', paddingBottom: '10px' }) });
  const tray = { children: [fakeEl(), fakeEl(), fakeEl()] };
  assert.equal(mkMotion.revealTray(tray), true);
  tray.children.forEach((b, i) => {
    assert.equal(b.calls[0].options.duration, 200);
    assert.equal(b.calls[0].options.delay, i * 35);
  });
  const panel = { children: [fakeEl(), fakeEl()] };
  assert.equal(mkMotion.enterPanel(panel, -1), true);
  assert.match(panel.children[0].calls[0].keyframes[0].transform, /translateX\(-28px\)/, 'searah tab');
  const row = fakeEl();
  const hero = fakeEl();
  assert.equal(mkMotion.savedMoment(row, hero), true);
  assert.match(JSON.stringify(hero.calls[0].keyframes), /scale\(1\.045\)/);
  const item = fakeEl({ offsetHeight: 66 });
  let done = 0;
  assert.equal(mkMotion.exitItem(item, () => done++), true);
  const last = item.calls[0].keyframes[item.calls[0].keyframes.length - 1];
  assert.equal(last.height, '0px', 'celah menutup');
  item.calls[0].onfinish();
  assert.equal(done, 1);
});

test('motion: reduced-motion tetap nol el.animate untuk animasi baru', () => {
  const { mkMotion } = loadMotion({ matchMedia: () => ({ matches: true }) });
  const tray = { children: [fakeEl()] };
  const panel = { children: [fakeEl()] };
  assert.equal(mkMotion.revealTray(tray), false);
  assert.equal(mkMotion.enterPanel(panel, 1), false);
  assert.equal(tray.children[0].calls.length + panel.children[0].calls.length, 0);
});

test('motion CSS: lipatan beranimasi, kilau pita siklus sekali, tanpa :has baru', () => {
  assert.match(styles, /\.view-section details::details-content \{[\s\S]*?transition: block-size 260ms/);
  assert.match(styles, /\.view-section details \{ interpolate-size: allow-keywords; \}/);
  assert.match(styles, /animation: mk-shimmer 1\.8s ease-in-out 0\.7s 1;/);
  assert.doesNotMatch(styles, /mk-shimmer 2\.8s ease-in-out 0\.7s infinite/);
  const form = read('web/ui-form.js');
  assert.match(form, /didClose: \(\) => setTimeout\(playSavedMoment, 60\)/, 'momen tersimpan sesudah dialog tertutup');
  assert.match(form, /btn\.closest\('\.mk-tx-row'\)/, 'animasi hapus menargetkan baris utuh');
});
