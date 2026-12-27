// Langkah 1 gelombang "Catat Cepat + Dipercaya" (10 Des 2026):
// perbaikan layout dari audit visual 01-visual-layout.md (S1-S7, R1, R6).
// Mengunci perilaku baru supaya tidak regresi diam-diam.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = (p) => fs.readFileSync(p, 'utf8');

test('S2: nominal form catat tepat sesudah segmented jenis, sebelum tanggal/kategori/dompet', () => {
  const form = read('src/form.html');
  const pos = (needle) => {
    const i = form.indexOf(needle);
    assert.ok(i >= 0, `${needle} tidak ditemukan di form.html`);
    return i;
  };
  assert.ok(pos('id="tr_type_out"') < pos('id="tr_nominal"'), 'nominal sesudah segmented Pemasukan/Pengeluaran');
  assert.ok(pos('id="tr_nominal"') < pos('id="tr_tanggal"'), 'nominal sebelum tanggal');
  assert.ok(pos('id="tr_nominal"') < pos('id="tr_kategori"'), 'nominal sebelum kategori');
  assert.ok(pos('id="tr_nominal"') < pos('id="tr_wallet"'), 'nominal sebelum dompet');
  // Ruang aman sticky Simpan: padding bawah konten HP + scroll-margin.
  assert.match(form, /<form id="formTransaction" class="pb-36 sm:pb-0"/);
  assert.match(read('src/styles.html'), /#formTransaction :is\(input, select, textarea, button, summary\) \{\s*scroll-margin-bottom: 9rem;/);
});

test('S1: kontrol backsound hanya tampil saat tema Pixel aktif (banner demo + Pengaturan)', () => {
  const styles = read('src/styles.html');
  assert.match(styles, /html:not\(\.theme-pixel\) \.mk-pixel-bgm-only \{ display: none !important; \}/);
  const shell = read('web/ui-shell.js');
  assert.match(shell, /class="mk-pixel-bgm-only flex flex-wrap items-center gap-2 w-full">[\s\S]*?id="demoPixelBgmMuteBtn"/,
    'baris backsound banner demo berpenanda mk-pixel-bgm-only');
  const settings = read('src/settings.html');
  assert.match(settings, /class="mk-pixel-bgm-only flex items-center gap-3">\s*<button[^>]*id="pixelBgmMuteBtn"/,
    'tombol+slider Pengaturan berpenanda mk-pixel-bgm-only');
  // Aksen slider mengikuti token tema aktif, bukan hijau Forest tetap.
  assert.match(shell, /id="demoPixelBgmVolume"[^>]*accent-brand/);
  assert.match(settings, /id="pixelBgmVolume"[^>]*accent-brand/);
  assert.doesNotMatch(shell + settings, /accent-emerald-600/);
});

test('S1/R6: judul dashboard HP tidak pecah, chip periode desktop saja, banner demo tidak terpotong', () => {
  const dash = read('src/dashboard.html');
  assert.match(dash, /class="hidden sm:inline-block[^"]*chartMonthLabel/,
    'chip periode disembunyikan di HP (periode tetap di pemilih bulan toolbar)');
  const shell = read('web/ui-shell.js');
  assert.doesNotMatch(shell, /font-semibold text-slate-700 dark:text-slate-200 truncate/,
    'teks banner demo tidak lagi truncate');
});

test('S3: subgrid hero tidak ada kartu yatim — Total Pengeluaran full-width di HP', () => {
  const dash = read('src/dashboard.html');
  const strip = dash.slice(dash.indexOf('mk-hero-strip'), dash.indexOf('mk-cycle-ribbon'));
  assert.equal((strip.match(/col-span-2 sm:col-span-1/g) || []).length, 2,
    'Uang Aktif + Total Pengeluaran full-width di HP, 4 sel sejajar di desktop');
  assert.match(strip, /id="dash-cash-out"/);
});

test('S6: label tombol Budgeting utuh di HP (tumpuk vertikal, tanpa truncate)', () => {
  const budget = read('src/budgeting.html');
  assert.match(budget, /grid grid-cols-1 w-full sm:w-auto sm:flex items-center gap-2">\s*<button[^>]*data-action="openAutoBudgetModal"/);
  assert.doesNotMatch(budget, /<span class="truncate" data-i18n="budget\.btn_(auto|copy)"/);
});

test('S5: meta histori dapat lebar penuh — tombol aksi overlay hover/fokus di desktop', () => {
  const dashJs = read('web/ui-dashboard.js');
  // Gelombang 2 v3.28: aksi tidak lagi per baris — bilah inline laci
  // bersama (#mkTxActions) menempel absolut di kanan baris saat hover.
  const styles = read('src/styles.html');
  assert.match(styles, /#mkTxActions\[data-mode="inline"\] \{\s*position: absolute; right: 0\.75rem; top: 50%; transform: translateY\(-50%\);/,
    'tombol duplikat/edit/hapus tidak memakan lebar meta di desktop');
  assert.match(styles, /\.mk-tx-row > \.mk-tx-more \{\s*position: absolute;/, '⋯ desktop juga tidak memakan lebar');
  assert.match(dashJs, /const dateText = .*formatTanggalLokal\(tx\.tanggal\)/);
  assert.match(dashJs, /const meta = dateText \+ ' · ' \+ escapeHtmlJS\(tx\.keterangan/);
  assert.match(dashJs, /truncate" title="\$\{meta\}">\$\{meta\}<\/p>/,
    'catatan panjang tetap truncate dengan title penuh');
});

test('S7: skala Y tren mengikuti min/max data, data datar diberi ruang', () => {
  const sandbox = { console };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-feat-charts.js'), sandbox);
  const scale = sandbox.computeTrendYScale;
  assert.equal(typeof scale, 'function');
  const demo = scale([
    { incomeTotal: 9500000, expenseTotal: 2238000 },
    { incomeTotal: 10500000, expenseTotal: 2350000 }
  ]);
  assert.ok(demo.min > 0 && demo.min < 2238000, `min mengikuti data, bukan 0 (${demo.min})`);
  assert.ok(demo.max > 10500000, `max di atas data tertinggi (${demo.max})`);
  const flat = scale([{ incomeTotal: 5000000, expenseTotal: 5000000 }]);
  assert.ok(flat.min < 5000000 && flat.max > 5000000, 'data datar di tengah panel');
  const empty = scale([]);
  assert.deepEqual({ min: empty.min, max: empty.max }, { min: 0, max: 1 });
  const charts = read('web/ui-feat-charts.js');
  assert.match(charts, /min: trendScale\.min,\s*max: trendScale\.max/);
  assert.match(charts, /maxTicksLimit: 3/);
});

test('R1: target sentuh chip template/kategori, nama dompet, bintang >= 44px', () => {
  assert.match(read('web/ui-pro-quick.js'), /applyQuickTemplate[\s\S]{0,200}class="min-h-11 px-3 py-1 rounded-full border/);
  assert.match(read('web/ui-form.js'), /pickFormCategory[\s\S]{0,200}class="min-h-11 px-3\.5 py-1\.5 rounded-full/);
  assert.match(read('web/ui-wallets.js'), /data-wallet-detail[\s\S]{0,300}min-h-11 inline-flex items-center/);
  assert.match(read('src/styles.html'), /\.mk-wallet-primary \{[^}]*min-width: 44px;\s*min-height: 44px;/);
});
