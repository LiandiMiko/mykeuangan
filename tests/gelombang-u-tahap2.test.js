const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const R = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(R, f), 'utf8');

test('U2/U13 sidebar lebar, footer terbatasi, tema sebaris', () => {
  const idx = read('src/Index.html');
  assert.match(idx, /lg:w-72/);
  assert.match(idx, /data-sidebar-footer/);
  assert.match(idx, /max-h-\[44dvh\] overflow-y-auto/);
  assert.match(idx, /flex flex-nowrap gap-1 items-center" role="group" aria-label="Pilih tema warna"/);
  assert.match(read('web/ui-shell.js'), /lg:-ml-72/);
  assert.equal((idx.match(/<button type="button" data-theme-btn=/g) || []).length, 5);
});
test('U4/U10 form sticky lega + error dekat field aria', () => {
  assert.match(read('src/form.html'), /pb-36/);
  assert.match(read('src/styles.html'), /scroll-margin-bottom:11rem/);
  assert.match(read('src/styles.html'), /\[aria-invalid="true"\]\{border-color:#e11d48/);
  const form = read('web/ui-form.js');
  assert.match(form, /tr_kategori_error/);
  assert.match(form, /tr_wallet_error/);
  assert.match(form, /aria-describedby/);
});
test('U17/U29 histori grup tanggal total harian + aksi wrap', () => {
  // Gelombang 2 v3.28: grup tanggal satu sumber (ui-dashboard.js
  // historiGroupedHtml) dipakai Histori lewat root.
  for (const f of ['web/ui-dashboard.js']) {
    const s = read(f);
    assert.match(s, /mk-histori-day/, f);
    assert.match(s, /histori\.day_total/, f);
  }
  // Gelombang 1 v3.27: satu pembangun baris (ui-dashboard.js) dipakai
  // Histori tersaring lewat root.buildTxRowHtml.
  const dash = read('web/ui-dashboard.js');
  assert.match(dash, /mk-tx-actions/);
  assert.match(dash, /flex flex-wrap items-center/);
  assert.match(read('web/ui-feat-analytics.js'), /root\.historiGroupedHtml\(rows, colClass, allRows\)/);
});
test('U18/U35/U9 subtab budgeting, filter lipat, dashboard lipat', () => {
  const b = read('src/budgeting.html');
  assert.match(b, /data-budget-subtabs/);
  assert.ok(b.indexOf('budgetAnalysisTitle') < b.indexOf('budgetKategori'), 'ringkasan di atas form');
  for (const t of ['financialGoalsTitle', 'recurringTitle']) assert.match(b, new RegExp(t));
  assert.match(read('src/laporan.html'), /<details id="lapFilterDetails"/);
  assert.match(read('src/dashboard.html'), /<details id="dashMoreDetails"/);
});
test('U11/U12/U34 onboarding 44px focus, teks wrap, skeleton bukan Rp0', () => {
  assert.match(read('web/ui-feat-onboarding.js'), /mk-onboarding/);
  assert.match(read('src/styles.html'), /\.mk-onboarding[^{]*\{min-height:44px\}/);
  assert.match(read('src/styles.html'), /\.mk-onboarding :is\(button,input\):focus-visible/);
  assert.doesNotMatch(read('src/settings.html'), /text-slate-400 truncate/);
  assert.doesNotMatch(read('src/dashboard.html'), />Rp 0</);
  assert.match(read('src/dashboard.html'), /mk-skeleton/);
  assert.match(read('web/ui-shell.js'), /gagal muat bukan Rp0/);
});
test('U20/U24/U25/U27 label lewat, AI utama, istilah awam, sakelar bot', () => {
  assert.match(read('web/ui-recurring.js'), /Tanggalnya sudah lewat/);
  assert.match(read('web/ui-ai.js'), /btnConfigureAiKey/);
  assert.match(read('src/settings.html'), /Buku Kas Bersama/);
  assert.doesNotMatch(read('src/settings.html'), /RLS multi-anggota|Cashflow Runway \(bank/);
  const rem = read('web/ui-reminders.js');
  assert.match(rem, /!connected\)/);
  assert.match(rem, /const disabledHint = escapeHtmlJS\(t\('reminder\.disabled_hint'\)\)/);
  assert.match(rem, /\$\{disabledHint\}/);
  const dict = read('src/i18n.html');
  assert.match(dict, /'reminder\.disabled_hint': 'Sakelar di bawah nonaktif sampai terhubung\.'/);
  assert.match(dict, /'reminder\.disabled_hint': 'The switches below stay disabled until connected\.'/);
});
test('D1/N2 pratinjau impor masker mentah + petunjuk scroll', () => {
  const r = read('web/ui-reports.js');
  assert.match(r, /root\.hideNominal \? '••••••' : item\.amountRaw/);
  assert.match(r, /lap\.import_scroll_hint/);
  assert.match(r, /overscroll-contain/);
});
test('D2 catatan C3 sudah terpasang', () => {
  assert.match(read('docs/SETUP.md'), /Sudah terpasang ke produksi.*C3/);
  assert.doesNotMatch(read('supabase/migrations-manifest.json'), /PRA-REGISTRASI 15 Des 2026 \(C3\)/);
});
test('CSS mati Mission/Indigo/Violet/Emerald dibuang, 5 tema hidup utuh', () => {
  const css = read('src/styles.html');
  assert.doesNotMatch(css, /\.theme-(mission|indigo|violet|emerald)\s*\{/);
  for (const t of ['theme-pink', 'theme-blue', 'theme-pixel', 'theme-ramp']) assert.match(css, new RegExp('\\.' + t + ' \\{'));
  assert.equal(fs.existsSync(path.join(R, 'web/mission')), false);
});
test('U19 lazy aset/utang/laporan/pengaturan', () => {
  const lazy = read('web/lazy-modules.js');
  for (const f of ['ui-assets.js', 'ui-asset-ops.js', 'ui-debts.js', 'ui-reports.js', 'ui-feat-settings.js', 'ui-reminders.js']) {
    assert.match(lazy, new RegExp("'" + f.replace('.', '\\.') + "'"), f);
  }
  assert.match(lazy, /utang: \['ui-debts\.js'\]/);
  assert.match(lazy, /settings: \['ui-feat-settings\.js', 'ui-reminders\.js'\]/);
});
test('U7/U14/U30 konservatif: simpan merah tetap, istilah fitur tetap, 7 hari', () => {
  assert.match(read('src/form.html'), /btnSubmitTrans/);
  assert.match(read('src/i18n.html'), /Money Insights|Cashflow Runway/);
});

test('fitur antrean: rangkuman minggu + label langganan jujur + backlog', () => {
  const dash = fs.readFileSync('web/ui-dashboard.js', 'utf8');
  assert.match(dash, /function computeWeeklySummary/);
  assert.match(dash, /Kategori bocor minggu ini/);
  assert.match(fs.readFileSync('src/dashboard.html', 'utf8'), /id="weeklySummary"/);
  assert.match(fs.readFileSync('web/ui-recurring.js', 'utf8'), /Pemakaian tidak tercatat di aplikasi/);
  const backlog = fs.readFileSync('docs/BACKLOG-FITUR-2026-12-16.md', 'utf8');
  assert.match(backlog, /Pengingat tagihan/);
  assert.match(backlog, /Belanja mingguan/);
  assert.match(backlog, /tidak boleh mencatat otomatis|Tidak ada yang boleh mencatat|tidak ada yang boleh mencatat/i);
});
