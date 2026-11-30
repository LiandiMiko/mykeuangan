const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parseTransactionCsv } = require('../web/transaction-import.js');

// Gelombang 6 Worker C — pesan error, i18n/copy, konsistensi visual
// (temuan U7–U9, U21–U26, U28, U29, U31, U36–U41).
// Gaya tes mengikuti repo: asersi statis atas sumber untuk hal yang tidak
// bisa dieksekusi tanpa DOM/Swal, plus eksekusi nyata lewat vm/require
// untuk logika (sanitasi error, parser template CSV, paritas kamus).

const read = (p) => fs.readFileSync(p, 'utf8');
const srcFiles = fs.readdirSync('src').filter((n) => n.endsWith('.html'));
const webFiles = fs.readdirSync('web').filter((n) => n.endsWith('.js'));

function loadI18nDictionary() {
  const html = read('src/i18n.html');
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'expected <script> block in src/i18n.html');
  const sandbox = {
    localStorage: { getItem: () => 'id', setItem: () => {} },
    document: { addEventListener: () => {}, querySelectorAll: () => [] },
    window: {}
  };
  return vm.runInNewContext(`${scriptMatch[1]}\n({ id: I18N.id, en: I18N.en });`, sandbox);
}

function loadErrorMessages() {
  const code = read('web/error-messages.js');
  const windowObj = {};
  const sandbox = {
    window: windowObj,
    localStorage: { getItem: () => 'id', setItem: () => {} }
  };
  sandbox.window.localStorage = sandbox.localStorage;
  vm.runInNewContext(code, sandbox);
  return windowObj;
}

/* ============================================================
   U9 — tidak ada lagi pesan error mentah di Swal / tampilan
   ============================================================ */

test('6C/U9 tidak ada pesan error mentah (String(e.message…)) di Swal error web/*.js', () => {
  const rawInSwal = /Swal\.fire\([^)]*text:\s*String\(/;
  const rawTextPattern = /text:\s*String\((e|err|saveErr)\.message/;
  const rawConcat = /text:\s*(e|err)\.message \|\| String\((e|err)\)/;
  for (const name of webFiles) {
    const code = read(`web/${name}`);
    assert.doesNotMatch(code, rawInSwal, `raw String(...) di Swal error web/${name}`);
    assert.doesNotMatch(code, rawTextPattern, `text: String(e.message…) di web/${name}`);
    assert.doesNotMatch(code, rawConcat, `text: e.message || String(e) di web/${name}`);
  }
  // Pengecualian yang disengaja: finance-analysis-ai.js tidak menampilkan
  // error sama sekali (tanpa Swal) — satu-satunya `text: String(...)` di
  // sana adalah pemetaan payload teks percakapan ke API AI
  // (buildAiChatSteps: `content: [{ type: 'text', text: String(m.text…)}]`),
  // bukan tampilan error; audit memerintahkan untuk tidak mengubahnya.
  const faai = read('web/finance-analysis-ai.js');
  assert.doesNotMatch(faai, /Swal\.fire/);
  assert.match(faai, /content: \[\{ type: 'text', text: String\(m\.text/);
  // Pola pencocokan regex internal (bukan tampilan) di ui-feat-backup.js
  // dan ui-feat-offline.js tetap dibolehkan.
});

test('6C/U9 sanitasi dipakai: toUserErrorMessage / showActionError di situs lama', () => {
  const wallets = read('web/ui-wallets.js');
  assert.equal((wallets.match(/showActionError\(e\);/g) || []).length, 6,
    'ui-wallets.js: 4 situs Swal mentah diganti showActionError + 2 yang sudah ada');
  assert.match(read('web/ui-budget.js'), /showActionError\(e\);/);
  assert.match(read('web/ui-recurring.js'), /showActionError\(e\);/);
  assert.match(read('web/ui-feat-modals.js'), /showActionError\(e\);/);
  assert.match(read('web/ui-asset-ops.js'), /showActionError\(e\);/);
  assert.match(read('web/ui-assets.js'), /text: toUserErrorMessage\(e\)/);
  assert.match(read('web/ui-feat-ai.js'), /text: toUserErrorMessage\(err\)/);
  assert.match(read('web/ui-form.js'), /text: toUserErrorMessage\(err\)/);
  assert.match(read('web/ui-pro-insights.js'), /text: toUserErrorMessage\(err\)/);
  assert.match(read('web/ui-ai.js'), /text: toUserErrorMessage\(saveErr\)/);
  // Cabang fallback (bila helper belum termuat) tetap tersanitasi.
  assert.match(read('web/ui-feat-backup.js'), /typeof toUserErrorMessage === 'function' \? toUserErrorMessage\(err\)/);
  assert.match(read('web/ui-feat-recurring.js'), /typeof toUserErrorMessage === 'function' \? toUserErrorMessage\(err\)/);
  // supabase-auth.js: notice profil gagal muat ikut disanitasi, dengan
  // penjaga typeof — file ini juga dimuat mandiri oleh tes Wave 3 di vm
  // tanpa toUserErrorMessage (regresi 2026-11-28: ReferenceError).
  assert.match(read('web/supabase-auth.js'), /typeof toUserErrorMessage === 'function' \? toUserErrorMessage\(e\)/);
  assert.match(read('web/supabase-records.js'), /message: \(typeof toUserErrorMessage === 'function' \? toUserErrorMessage\(e\)/);
});

test('6C/U9 toUserErrorMessage benar-benar menyembunyikan pesan teknis', () => {
  const win = loadErrorMessages();
  const toUserErrorMessage = win.toUserErrorMessage;
  assert.equal(typeof toUserErrorMessage, 'function');
  assert.equal(
    toUserErrorMessage(new Error('row level security policy violation on wallets')),
    'Anda tidak punya akses untuk tindakan ini.'
  );
  assert.equal(
    toUserErrorMessage(new Error('duplicate key value violates unique constraint "wallets_pkey"')),
    'Data sudah ada — tidak disimpan dua kali.'
  );
  assert.equal(
    toUserErrorMessage(new Error('Failed to fetch')),
    'Tidak ada koneksi internet. Periksa koneksi lalu coba lagi.'
  );
  // Pesan aplikasi sendiri (userMessage / validasi klien) diteruskan utuh.
  const own = new Error('x');
  own.userMessage = 'Batas impor 500 baris.';
  assert.equal(toUserErrorMessage(own), 'Batas impor 500 baris.');
  assert.equal(toUserErrorMessage(new Error('Isi nominal lebih dari 0.')), 'Isi nominal lebih dari 0.');
});

test('6C/U9 banner gagal muat generik, terjemahan, tanpa kata Supabase', () => {
  const shell = read('web/ui-shell.js');
  assert.doesNotMatch(shell, /Gagal memuat data keuangan dari Supabase/);
  assert.doesNotMatch(shell, /String\(\(err && err\.message\) \|\| err\)/);
  assert.match(shell, /t\('alert\.load_failed'\)/);
  assert.match(shell, /toUserErrorMessage\(err\)/);
  assert.match(shell, /t\('app\.reload_data'\)/);
  // Tombol "Muat Ulang Data" dipertahankan (aksi retry yang sama).
  assert.match(shell, /data-action="retryInitialAppLoad"/);
});

/* ============================================================
   U8 + kamus — tidak ada lagi label modal hardcode, paritas 347=347
   ============================================================ */

test('6C/U8 tidak ada confirmButtonText Simpan / cancelButtonText Batal hardcode', () => {
  for (const name of webFiles) {
    const code = read(`web/${name}`);
    assert.doesNotMatch(code, /confirmButtonText: 'Simpan'/, `Simpan hardcode di web/${name}`);
    assert.doesNotMatch(code, /cancelButtonText: 'Batal'/, `Batal hardcode di web/${name}`);
  }
  assert.match(read('web/ui-wallets.js'), /title: t\('wallet\.added'\)/);
  assert.match(read('web/ui-wallets.js'), /title: t\('wallet\.primary_set'\)/);
  assert.match(read('web/ui-wallets.js'), /title: t\('dash\.add_wallet'\)/);
  assert.match(read('web/ui-dashboard.js'), /t\('dash\.empty_in'\)/);
  assert.match(read('web/ui-dashboard.js'), /t\('dash\.empty_out'\)/);
  assert.match(read('web/ui-dashboard.js'), /t\('dash\.record_in'\)/);
  assert.match(read('web/ui-dashboard.js'), /t\('dash\.record_out'\)/);
  assert.match(read('web/ui-debts.js'), /t\('utang\.kosong'\)/);
});

test('6C/U8+U23+U24+U39 paritas kamus 546=546 dan nilai kunci baru/ubah', () => {
  const i18n = loadI18nDictionary();
  const idKeys = Object.keys(i18n.id).sort();
  const enKeys = Object.keys(i18n.en).sort();
  assert.equal(idKeys.length, 688, 'kamus ID harus 688 kunci (580 v3.20.33 + 108 kunci v3.20.34: 6 dash.hero_collapse/hero_expand/investasi/show_all/showing_all/vs_prev_cycle + 7 form.advanced/duplicate_save/duplicate_text/duplicate_title/nominal_invalid/notes_tags/type + 10 insight.budget_near/dismiss/income_down/income_up/runway_low/source/spending_down/spending_up/title/top_category + 5 nav.kelola/lainnya/more/record/settings + 20 ob.create_wallet/next/no_wallet_text/no_wallet_title/primary_wallet/skip/step1_text/step1_title/step2_invalid/step2_label/step2_save_next/step2_text/step2_title/step3_dashboard/step3_first_tx/step3_goal/step3_pin/step3_text/step3_tg/step3_title + 1 offline.synced + 1 quick.help + 21 settings.account/account_pin/account_pin_sub/danger/delete/guide/guide_sub/integrations/language/payday/payday_sub/preferences/primary_wallet/primary_wallet_sub/pwa/subtitle/telegram/telegram_sub/theme/theme_sub/title + 2 start.welcome/welcome_sub + 35 wallet.add_title/amount/balance_hint/balance_invalid/balance_now/balance_number/delete_btn/delete_confirm_text/delete_title/delete_transfer_text/delete_transfer_title/deleted/edit_title/fee/kind_bank/kind_cash/kind_ewallet/kind_label/name/name_required/need_two/need_two_text/no_bank/nominal_above_zero/note_optional/opening/pick_primary/pick_primary_text/primary_badge/recorded/same_wallet/set_primary/transfer_date/transfer_from/transfer_to)');
  assert.deepEqual(idKeys, enKeys, 'I18N.id dan I18N.en harus identik');
  // Kunci baru Gelombang 6C ada di kedua bahasa.
  for (const key of [
    'wallet.added', 'wallet.primary_set', 'wallet.primary_set_text', 'wallet.empty',
    'dash.empty_in', 'dash.empty_out', 'dash.record_in', 'dash.record_out',
    'budget.no_activity_category', 'budget.no_activity_cashflow',
    'app.reload_data', 'form.title', 'form.wallet', 'form.wallet_in',
    'form.wallet_out', 'form.reset_nominal', 'form.split_bill',
    'lap.import_format', 'tg.webhook_hint', 'tg.webhook_updated',
    // Kunci baru Gelombang 7c Item 4 (pemilih dompet impor CSV).
    'lap.import_wallet', 'lap.import_wallet_title', 'lap.import_wallet_hint',
    'lap.import_wallet_fallback', 'lap.import_wallet_per_row', 'lap.import_no_wallet',
    'tg.botfather_username_note', 'utang.add',
    // Kunci baru Gelombang 6B (navigasi Utang + tombol transfer terpisah).
    'nav.utang', 'nav.utang_short', 'dash.transfer', 'dash.transfer_full', 'dash.withdraw',
    // Kunci baru Update Besar Paket Aman — Item A + Item B (txMsg -> kamus).
    'btn.ya_putuskan', 'pin.verify', 'pin.locked_temp', 'pin.app_locked', 'pin.must_be_4_6',
    'akun.delete_title', 'akun.delete_keyword', 'akun.settings_title', 'akun.sign_out',
    'quick.title', 'quick.scan_title', 'pwa.install_title', 'pwa.got_it',
    // Kunci baru FASE A1 (saran 2 + 4: label singkat + bentuk lengkap).
    'dash.withdraw_short', 'dash.utang_saya_full', 'dash.piutang_saya_full',
    'dash.total_masuk_full', 'dash.total_keluar_full', 'dash.net_full',
    // Kunci baru Fase A2 (saran 6–8, 11): widget dashboard.
    'dash.recent_title', 'dash.recent_view_all', 'dash.recent_empty',
    'dash.trend_title', 'dash.trend_loading', 'dash.trend_error', 'dash.trend_retry',
    'dash.trend_no_data', 'dash.trend_expense_up', 'dash.trend_expense_down',
    'dash.trend_expense_same', 'dash.trend_vs_prev', 'dash.trend_first',
    'dash.budget_used', 'dash.budget_near', 'dash.budget_over', 'dash.budget_safe',
    'start.title', 'start.step_tx', 'start.step_wallets', 'start.step_payroll', 'start.of',
    // Kunci baru v3.20.30 (B1 + A1: ikatan sesi-PIN + saklar saldo widget).
    'pin.session_bind_failed_text', 'pin.pin_reset_needed', 'pin.pin_reset_needed_text',
    'widget.show_balance', 'widget.show_balance_hint',
    // Kunci baru v3.20.31 (cron-health admin: status 6 job + peringatan).
    'adm.cron_title', 'adm.cron_subtitle', 'adm.cron_loading', 'adm.cron_ok',
    'adm.cron_warn_stale', 'adm.cron_warn_error', 'adm.cron_never',
    'adm.cron_running', 'adm.cron_stuck', 'adm.cron_last_run',
    'adm.cron_schedule', 'adm.cron_status', 'adm.cron_duration',
    'adm.cron_load_failed', 'adm.cron_never_detail', 'adm.cron_minutes_ago',
    'adm.cron_hours_ago', 'adm.cron_days_ago', 'adm.cron_seconds',
    'adm.cron_minutes', 'adm.cron_hours',
    // Kunci baru v3.20.33 (tema Mission Control: label tema + status
    // kokpit + judul panel + countdown + judul PIN konsol).
    'theme.mission', 'theme.mission_label', 'theme.mission_title',
    'dash.mission_status', 'dash.fuel_title', 'dash.orbit_title',
    'dash.launch_title', 'dash.t_minus', 'dash.t_today', 'dash.t_overdue',
    'dash.orbit_used', 'dash.over_budget', 'pin.console_title',
    // Kunci baru v3.20.34 (Sprint 1 UX: dashboard Forest, navigasi,
    // Pengaturan, onboarding, form, Money Insights, offline).
    'dash.hero_collapse', 'dash.hero_expand', 'dash.investasi',
    'dash.show_all', 'dash.showing_all', 'dash.vs_prev_cycle',
    'form.advanced', 'form.duplicate_save', 'form.duplicate_text',
    'form.duplicate_title', 'form.nominal_invalid', 'form.notes_tags', 'form.type',
    'insight.budget_near', 'insight.dismiss', 'insight.income_down',
    'insight.income_up', 'insight.runway_low', 'insight.source',
    'insight.spending_down', 'insight.spending_up', 'insight.title',
    'insight.top_category',
    'nav.kelola', 'nav.lainnya', 'nav.more', 'nav.record', 'nav.settings',
    'ob.create_wallet', 'ob.next', 'ob.no_wallet_text', 'ob.no_wallet_title',
    'ob.primary_wallet', 'ob.skip', 'ob.step1_text', 'ob.step1_title',
    'ob.step2_invalid', 'ob.step2_label', 'ob.step2_save_next',
    'ob.step2_text', 'ob.step2_title', 'ob.step3_dashboard',
    'ob.step3_first_tx', 'ob.step3_goal', 'ob.step3_pin', 'ob.step3_text',
    'ob.step3_tg', 'ob.step3_title',
    'offline.synced', 'quick.help',
    'settings.account', 'settings.account_pin', 'settings.account_pin_sub',
    'settings.danger', 'settings.delete', 'settings.guide', 'settings.guide_sub',
    'settings.integrations', 'settings.language', 'settings.payday',
    'settings.payday_sub', 'settings.preferences', 'settings.primary_wallet',
    'settings.primary_wallet_sub', 'settings.pwa', 'settings.subtitle',
    'settings.telegram', 'settings.telegram_sub', 'settings.theme',
    'settings.theme_sub', 'settings.title',
    'start.welcome', 'start.welcome_sub',
    'wallet.add_title', 'wallet.amount', 'wallet.balance_hint',
    'wallet.balance_invalid', 'wallet.balance_now', 'wallet.balance_number',
    'wallet.delete_btn', 'wallet.delete_confirm_text', 'wallet.delete_title',
    'wallet.delete_transfer_text', 'wallet.delete_transfer_title',
    'wallet.deleted', 'wallet.edit_title', 'wallet.fee', 'wallet.kind_bank',
    'wallet.kind_cash', 'wallet.kind_ewallet', 'wallet.kind_label',
    'wallet.name', 'wallet.name_required', 'wallet.need_two',
    'wallet.need_two_text', 'wallet.no_bank', 'wallet.nominal_above_zero',
    'wallet.note_optional', 'wallet.opening', 'wallet.pick_primary',
    'wallet.pick_primary_text', 'wallet.primary_badge', 'wallet.recorded',
    'wallet.same_wallet', 'wallet.set_primary', 'wallet.transfer_date',
    'wallet.transfer_from', 'wallet.transfer_to'
  ]) {
    assert.ok(i18n.id[key], `kunci ID hilang: ${key}`);
    assert.ok(i18n.en[key], `kunci EN hilang: ${key}`);
  }
  // Kunci lama yang dipecah sudah tidak ada.
  assert.ok(!('budget.no_activity' in i18n.id), 'budget.no_activity harus sudah dipecah');
  assert.ok(!('budget.no_activity' in i18n.en), 'budget.no_activity harus sudah dipecah');
  // U23: terjemahan Inggris yang bertabrakan diperbaiki.
  assert.equal(i18n.en['budget.warning'], 'Approaching');
  assert.equal(i18n.id['budget.warning'], 'Mendekati');
  assert.equal(i18n.en['budget.lebih'], 'Over by');
  assert.equal(i18n.id['budget.lebih'], 'Lebih');
  assert.notEqual(i18n.en['budget.lebih'], i18n.en['budget.over'],
    'budget.lebih dan budget.over tidak boleh lagi sama di EN');
  // U23: budget.lebih tidak dipakai di JS, jadi perubahan EN tidak bisa
  // merusak kalimat ("Lebih Rp X" tidak pernah dirangkai dari kunci ini).
  for (const name of webFiles) {
    assert.doesNotMatch(read(`web/${name}`), /t\('budget\.lebih'\)/, `budget.lebih dipakai di web/${name}`);
  }
  // U39: istilah diselaraskan. FASE A1 (saran 4): label pendek
  // "Piutang" tampil di kartu; bentuk lengkap pindah ke kunci _full
  // (dipakai title tombol) — nilai lama tidak hilang, hanya pindah.
  assert.equal(i18n.id['dash.piutang_saya'], 'Piutang');
  assert.equal(i18n.id['dash.piutang_saya_full'], 'Total Piutang (Mengutangi)');
  assert.equal(i18n.en['dash.piutang_saya'], 'Receivables');
  assert.equal(i18n.id['dash.utang_saya'], 'Utang Saya');
  assert.equal(i18n.id['dash.utang_saya_full'], 'Total Utang Saya (Netto)');
  // FASE A1 (saran 4): label dashboard dipendekkan agar muat di 360px.
  assert.equal(i18n.id['dash.title'], 'Ringkasan');
  assert.equal(i18n.en['dash.title'], 'Summary');
  assert.equal(i18n.id['dash.networth'], 'Kekayaan Bersih');
  assert.equal(i18n.en['dash.networth'], 'Net Worth');
  assert.equal(i18n.id['dash.uang_aktif'], 'Uang Aktif');
  assert.equal(i18n.en['dash.uang_aktif'], 'Active Money');
  assert.equal(i18n.id['dash.total_masuk'], 'Masuk');
  assert.equal(i18n.id['dash.total_keluar'], 'Keluar');
  assert.equal(i18n.en['dash.total_masuk'], 'In');
  assert.equal(i18n.en['dash.total_keluar'], 'Out');
  // Keputusan "Reset": ID memakai "Atur Ulang" (ID murni), EN tetap Reset.
  assert.equal(i18n.id['filter.reset'], 'Atur Ulang Filter');
  assert.equal(i18n.en['filter.reset'], 'Reset Filters');
  assert.equal(i18n.id['ai.reset_chat'], 'Atur Ulang Obrolan');
  assert.equal(i18n.en['ai.reset_chat'], 'Reset Chat');
  assert.equal(i18n.id['form.reset_nominal'], 'Atur Ulang');
  // Update Besar Paket Aman — Item A: 'Ya, Putuskan' ber-i18n.
  assert.equal(i18n.id['btn.ya_putuskan'], 'Ya, Putuskan');
  assert.equal(i18n.en['btn.ya_putuskan'], 'Yes, Disconnect');
  // Item B: kata kunci hapus akun tetap HAPUS (ID) / DELETE (EN).
  assert.equal(i18n.id['akun.delete_keyword'], 'HAPUS');
  assert.equal(i18n.en['akun.delete_keyword'], 'DELETE');
});

/* ============================================================
   U7 — CTA utama brand, emerald hanya semantik pemasukan
   ============================================================ */

test('6C/U7 tombol Tambah Dompet & tambah kategori memakai bg-brand', () => {
  const dash = read('src/dashboard.html');
  assert.match(dash, /data-action="addWallet" class="[^"]*bg-brand /);
  assert.doesNotMatch(dash, /data-action="addWallet" class="[^"]*bg-emerald/);
  const form = read('src/form.html');
  assert.match(form, /data-action="promptAddCategory"[^>]*class="[^"]*bg-brand /);
  assert.doesNotMatch(form, /data-action="promptAddCategory"[^>]*class="[^"]*bg-emerald/);
  // Emerald tetap untuk hal semantik pemasukan — jangan ikut diubah.
  // Sprint 1 UX (v3.20.34) Fase 5: emerald-600 (#059669, 3,3:1 di
  // atas putih) gagal AA -> emerald-700 (#047857, 5,48:1); warna
  // semantik tetap emerald, hanya nuansanya yang digelapkan.
  assert.match(read('src/histori.html'), /data-args='\["Pemasukan"\]'[^>]*bg-emerald-700/);
  assert.match(read('web/ui-form.js'), /tipe === 'Pemasukan' \? 'bg-emerald-700/);
});

/* ============================================================
   U21 — teks terpotong punya title berisi teks lengkap
   ============================================================ */

test('6C/U21 nama/keterangan transaksi yang di-truncate punya title', () => {
  const dash = read('web/ui-dashboard.js');
  assert.match(dash, /<p class="text-sm font-bold[^"]*truncate" title="\$\{safeCatHtml\}">/);
  assert.match(dash, /title="\$\{escapeHtmlJS\(String\(tx\.tanggal\)\.substring\(5\)\)\} · \$\{escapeHtmlJS\(tx\.keterangan \|\| '-'\)\}"/);
  const budget = read('web/ui-budget.js');
  assert.match(budget, /title="\$\{escapeHtmlJS\(tx\.keterangan \|\| '\(tanpa catatan\)'\)\}"/);
  assert.match(budget, /title="\$\{escapeHtmlJS\(b\.kategori\)\}"/);
  // Pola benar yang sudah ada tetap ada (utang, kalender).
  assert.match(read('web/ui-debts.js'), /title="\$\{safeName\}"/);
  // Nilai KPI dashboard ikut punya title (nilai penuh) lewat setText.
  assert.match(dash, /if \(el\) \{ el\.innerText = val; el\.title = val; \}/);
  // Judul dashboard (nama pengguna panjang) + nama pengguna sidebar.
  assert.match(read('web/ui-state.js'), /dEl\.title = dEl\.textContent;/);
  assert.match(read('web/ui-shell.js'), /uEl\.title = root\.sessionUser;/);
});

/* ============================================================
   U22 — satu ikon dompet: ph ph-wallet (regular)
   ============================================================ */

test('6C/U22 semua ikon dompet seragam ph ph-wallet', () => {
  for (const name of srcFiles) {
    const html = read(`src/${name}`);
    assert.doesNotMatch(html, /ph-fill ph-wallet/, `ph-fill ph-wallet di src/${name}`);
    assert.doesNotMatch(html, /ph-bold ph-wallet/, `ph-bold ph-wallet di src/${name}`);
    assert.doesNotMatch(html, /ph ph-credit-card/, `ph-credit-card di src/${name}`);
  }
  for (const name of webFiles) {
    const code = read(`web/${name}`);
    assert.doesNotMatch(code, /ph-fill ph-wallet/, `ph-fill ph-wallet di web/${name}`);
    assert.doesNotMatch(code, /ph-bold ph-wallet/, `ph-bold ph-wallet di web/${name}`);
    assert.doesNotMatch(code, /ph ph-credit-card/, `ph-credit-card di web/${name}`);
  }
  assert.match(read('src/Index.html'), /ph ph-wallet/);
  assert.match(read('src/dashboard.html'), /ph ph-wallet text-lg/);
  assert.match(read('web/ui-feat-hooks.js'), /let iconClass = 'ph ph-wallet';/);
  assert.match(read('web/supabase-auth.js'), /ph ph-wallet/);
});

/* ============================================================
   U24 — fallback sama dengan kamus; kunci no_activity dipecah
   ============================================================ */

test('6C/U24 fallback tombol budget sama dengan kamus; dua empty state berkunci beda', () => {
  const budgeting = read('src/budgeting.html');
  assert.match(budgeting, /data-i18n="budget\.btn_save">Simpan Budget</);
  assert.match(budgeting, /data-i18n="budget\.no_activity_category">Belum ada transaksi pengeluaran di periode ini\.</);
  assert.match(budgeting, /data-i18n="budget\.no_activity_cashflow">Belum ada data arus kas\.</);
  assert.doesNotMatch(budgeting, /data-i18n="budget\.no_activity"/);
  assert.match(read('web/ui-budget.js'), /t\('budget\.no_activity_category'\)/);
  assert.doesNotMatch(read('web/ui-budget.js'), /t\('budget\.no_activity'\)/);
});

/* ============================================================
   U25 — filter histori kosong menjelaskan + tombol reset
   ============================================================ */

test('6C/U25 empty state filter histori memakai lap.no_results + tombol reset', () => {
  const analytics = read('web/ui-feat-analytics.js');
  assert.match(analytics, /t\('lap\.no_results'\)/);
  assert.match(analytics, /data-action="resetHistoriFilters"/);
  // Tombol reset memanggil fungsi yang sama dengan tombol di histori.html.
  assert.match(analytics, /function resetHistoriFilters\(\)/);
  assert.match(read('src/histori.html'), /data-action="resetHistoriFilters"/);
});

/* ============================================================
   U26, U28, U29 — copy tanggal, webhook, BotFather
   ============================================================ */

test('6C/U26 pesan error tanggal tidak lagi menyebut format YYYY-MM-DD', () => {
  const form = read('web/ui-form.js');
  assert.doesNotMatch(form, /Isi tanggal dengan format YYYY-MM-DD/);
  assert.match(form, /Pilih tanggal dari kalender atau ketik tanggal yang benar, mis\. 28 November 2026\./);
});

test('6C/U28 tombol webhook punya keterangan awam + toast diperjelas', () => {
  const admin = read('web/ui-admin.js');
  assert.match(admin, /t\('tg\.webhook_hint'\)/);
  assert.match(admin, /title: t\('tg\.webhook_updated'\)/);
  const i18n = loadI18nDictionary();
  assert.equal(i18n.id['tg.webhook_hint'], 'Tekan bila bot berhenti menerima pesan');
  assert.match(i18n.id['tg.webhook_updated'], /bot siap menerima pesan lagi/);
});

test('6C/U29 panduan BotFather menautkan t.me/BotFather + catatan username', () => {
  const admin = read('web/ui-admin.js');
  assert.match(admin, /href="https:\/\/t\.me\/BotFather"/);
  assert.match(admin, /t\('tg\.botfather_username_note'\)/);
  const i18n = loadI18nDictionary();
  assert.equal(i18n.id['tg.botfather_username_note'], 'Bila username sudah dipakai, coba nama lain.');
});

/* ============================================================
   U31 — template CSV berisi 2 baris contoh yang lolos parser
   ============================================================ */

test('6C/U31 template CSV berisi header + 2 baris contoh', () => {
  const reports = read('web/ui-reports.js');
  const fnBody = reports.slice(reports.indexOf('function downloadTransactionTemplate()'));
  const segments = [...fnBody.slice(0, fnBody.indexOf('const filename')).matchAll(/'([^']*)'/g)].map((m) => m[1]);
  assert.equal(segments.length, 3, 'template harus terdiri dari header + 2 baris contoh');
  assert.match(segments[0], /^tanggal,tipe,kategori,nominal,keterangan,dompet/);
  assert.match(segments[1], /^2026-11-28,Pemasukan,Gaji,5000000,Gaji November,BCA \(m-banking\)/);
  assert.match(segments[2], /^2026-11-27,Pengeluaran,Makanan & Minuman,75000,Makan siang,Cash/);
  // Kalimat format ada di dialog impor (pratinjau impor, file yang sama).
  assert.match(reports, /t\('lap\.import_format'\)/);
});

test('6C/U31 dua baris contoh template lolos parser impor untuk akun baru', () => {
  const reports = read('web/ui-reports.js');
  const fnBody = reports.slice(reports.indexOf('function downloadTransactionTemplate()'));
  const segments = [...fnBody.slice(0, fnBody.indexOf('const filename')).matchAll(/'([^']*)'/g)].map((m) => m[1]);
  // Segmen diekstrak dari sumber mentah: escape '\r\n' di dalam literal
  // string JS harus diubah menjadi CRLF asli seperti saat kode berjalan.
  const content = segments.join('').replace(/\\r\\n/g, '\r\n');
  const wallets = [
    { id: 'w-bca', name: 'BCA (m-banking)' },
    { id: 'w-cash', name: 'Cash' }
  ];
  const categories = {
    pemasukan: ['Gaji', 'Investasi', 'Bonus & Hadiah', 'Lainnya'],
    pengeluaran: ['Makanan & Minuman', 'Transportasi', 'Tagihan & Langganan', 'Belanja & Kebutuhan', 'Hiburan']
  };
  const result = parseTransactionCsv(content, [], wallets, { categories });
  assert.equal(result.invalidCount, 0, `baris contoh harus valid, error: ${JSON.stringify(result.rows.map((r) => r.errors))}`);
  assert.equal(result.valid.length, 2);
  assert.equal(result.valid[0].tanggal, '2026-11-28');
  assert.equal(result.valid[0].nominal, 5000000);
  assert.equal(result.valid[0].walletId, 'w-bca');
  assert.equal(result.valid[1].kategori, 'Makanan & Minuman');
  assert.equal(result.valid[1].nominal, 75000);
  assert.equal(result.valid[1].walletId, 'w-cash');
});

/* ============================================================
   U36, U37 — radius kartu & nilai besar
   ============================================================ */

test('6C/U36 kartu render-JS memakai pola rounded-2xl sm:rounded-3xl', () => {
  const analytics = read('web/ui-feat-analytics.js');
  assert.doesNotMatch(analytics, /(?<!sm:)rounded-3xl p-5 border/,
    'tidak boleh ada kartu rounded-3xl tetap (tanpa sm:) di ui-feat-analytics.js');
  assert.ok((analytics.match(/rounded-2xl sm:rounded-3xl p-5 border/g) || []).length >= 5,
    'semua kartu putih render-JS di ui-feat-analytics.js harus berpola responsif');
  assert.match(read('web/ui-dashboard.js'), /rounded-2xl sm:rounded-3xl border border-dashed/);
});

test('6C/U37 angka kekayaan bersih tidak lagi truncate di 360px; tombol admin boleh wrap', () => {
  const dash = read('src/dashboard.html');
  // Jendela 400 karakter: kelas hero kini lebih panjang (Sprint 1 UX
  // v3.20.34 menambah cursor-pointer + atribut toggleHeroNominal);
  // jendela 200 karakter dulu memotong awal kelas sehingga regex
  // text-2xl tidak lagi ketemu — bukan regresi tampilan.
  const hero = dash.slice(dash.indexOf('id="dash-total-aset"') - 400, dash.indexOf('id="dash-total-aset"'));
  assert.doesNotMatch(hero, /truncate/);
  assert.match(hero, /text-2xl min-\[400px\]:text-\[28px\] sm:text-5xl/);
  assert.match(hero, /whitespace-nowrap/);
  const admin = read('src/admin.html');
  const btn = admin.slice(admin.indexOf('data-action="changeOwnPassword"'), admin.indexOf('data-action="changeOwnPassword"') + 260);
  assert.doesNotMatch(btn, /truncate/);
});

/* ============================================================
   U38 — string form transaksi ber-i18n
   ============================================================ */

test('6C/U38 judul/label/tombol form transaksi memakai data-i18n', () => {
  const form = read('src/form.html');
  assert.match(form, /id="formTitle"[^>]*data-i18n="form\.title">Catat Transaksi</);
  assert.match(form, /id="tr_wallet_label"[^>]*data-i18n="form\.wallet">Dompet</);
  assert.match(form, /data-action="resetQuickNominalAmount"[^>]*data-i18n="form\.reset_nominal">Atur Ulang</);
  assert.match(form, /data-i18n="form\.split_bill">Split Bill \/ Patungan \(catatkan porsi teman otomatis ke Piutang\)</);
  // Label dompet yang diganti JS saat form dibuka juga lewat kamus.
  assert.match(read('web/ui-form.js'), /t\('form\.wallet_in'\)/);
  assert.match(read('web/ui-form.js'), /t\('form\.wallet_out'\)/);
});

/* ============================================================
   U39, U40, U41 — istilah, empty state dompet & utang
   ============================================================ */

test('6C/U39 tidak ada lagi Buang Gagal / Gaji atau pendapatan di kode UI', () => {
  for (const name of webFiles) {
    const code = read(`web/${name}`);
    assert.doesNotMatch(code, /Buang Gagal/, `Buang Gagal di web/${name}`);
    assert.doesNotMatch(code, /Gaji atau pendapatan/, `Gaji atau pendapatan di web/${name}`);
  }
  assert.match(read('web/ui-feat-offline.js'), /denyButtonText: 'Hapus yang Gagal'/);
  assert.match(read('web/ui-pro-hooks.js'), /Hapus yang Gagal/);
  // 'Gaji atau pemasukan lain' dulu txMsg di ui-feat-account.js, kini kunci
  // kamus quick.income_desc (Update Besar Paket Aman) — nilai tetap sama.
  assert.match(read('web/ui-feat-account.js'), /t\('quick\.income_desc'\)/);
  const i18nU39 = loadI18nDictionary();
  assert.equal(i18nU39.id['quick.income_desc'], 'Gaji atau pemasukan lain');
  assert.equal(i18nU39.en['quick.income_desc'], 'Salary or other income');
  // 'Buang Gagal' di src/updates.html adalah prosa catatan rilis lama
  // (riwayat), bukan label UI aktif — sengaja tidak diubah.
  assert.match(read('src/updates.html'), /Buang Gagal/);
});

test('6C/U40 panel dompet punya cabang kosong dengan tombol tambah', () => {
  const wallets = read('web/ui-wallets.js');
  assert.match(wallets, /if \(wallets\.length === 0\)/);
  assert.match(wallets, /t\('wallet\.empty'\)/);
  assert.match(wallets, /data-action="addWallet"[^>]*>/);
  assert.match(wallets, /t\('dash\.add_wallet'\)/);
  // Ikon empty state memakai ikon dompet yang sudah diseragamkan.
  assert.match(wallets, /ph ph-wallet text-3xl/);
});

test('6C/U41 empty state utang berikon + teks kamus + tombol tambah', () => {
  const debts = read('web/ui-debts.js');
  assert.doesNotMatch(debts, /Klik \+ untuk menambah<\/p>/);
  assert.match(debts, /ph ph-hand-coins text-3xl/);
  assert.match(debts, /t\('utang\.kosong'\)/);
  assert.match(debts, /data-action="manageDebtEntity" data-args='\["add", "\$\{g\.group\}"\]'/);
  assert.match(debts, /t\('utang\.add'\)/);
});

/* ============================================================
   Update Besar Paket Aman — Item A + Item B: txMsg -> kamus
   105 baris (118 panggilan, 92 pasangan unik) di
   web/ui-feat-account.js kini memakai t('kunci'); 'Ya, Putuskan'
   di web/ui-admin.js memakai t('btn.ya_putuskan').
   ============================================================ */

test('UB/i18n tidak ada lagi txMsg di web/*.js; Ya, Putuskan ber-i18n', () => {
  for (const name of webFiles) {
    assert.doesNotMatch(read(`web/${name}`), /txMsg/, `txMsg masih ada di web/${name}`);
  }
  const admin = read('web/ui-admin.js');
  assert.equal((admin.match(/t\('btn\.ya_putuskan'\)/g) || []).length, 2,
    'ui-admin.js: kedua dialog putuskan Telegram memakai t(btn.ya_putuskan)');
  assert.doesNotMatch(admin, /'Ya, Putuskan'/, 'Ya, Putuskan hardcode harus hilang dari ui-admin.js');
  // Tiga pasangan txMsg memakai kunci yang sudah ada (deduplikasi).
  const account = read('web/ui-feat-account.js');
  assert.match(account, /t\('rec\.active'\)/);
  assert.match(account, /t\('dash\.btn_pengeluaran'\)/);
  assert.match(account, /t\('dash\.btn_pemasukan'\)/);
  assert.match(account, /t\('akun\.delete_keyword'\)/);
  assert.match(account, /t\('pwa\.install_title'\)/);
});

test('UB/i18n kunci baru 92 Item B berkelompok + placeholder {n} dirender persis', () => {
  const i18n = loadI18nDictionary();
  const keys = Object.keys(i18n.id);
  const countPrefix = (p) => keys.filter((k) => k.startsWith(p)).length;
  // v3.20.30 (B1): grup pin.* 44 -> 47 (3 kunci baru ikatan sesi-PIN).
  // v3.20.33 (tema Mission): pin.* 47 -> 48 (pin.console_title).
  assert.equal(countPrefix('pin.'), 48, 'grup pin.* harus 48 kunci baru');
  assert.equal(countPrefix('akun.'), 34, 'grup akun.* harus 34 kunci baru');
  assert.equal(countPrefix('pwa.'), 4, 'grup pwa.* harus 4 kunci baru');
  // v3.20.34 (Sprint 1 UX): quick.* 10 -> 11 (quick.help: teks
  // bantuan permanen sintaks quick-add, Fase 4) + dash.* 72 -> 78
  // (6 kunci baru: hero_collapse, hero_expand, investasi, show_all,
  // showing_all, vs_prev_cycle).
  assert.equal(countPrefix('quick.'), 11, 'grup quick.* harus 3 lama + 8 baru');
  // v3.20.33 (tema Mission): grup baru theme.* 3 kunci + dash.* 63 -> 72
  // (9 kunci kokpit: mission_status, fuel_title, orbit_title,
  // launch_title, t_minus, t_today, t_overdue, orbit_used, over_budget).
  assert.equal(countPrefix('theme.'), 3, 'grup theme.* harus 3 kunci baru');
  assert.equal(countPrefix('dash.'), 78, 'grup dash.* harus 78 kunci');
  // Placeholder {n} di kamus + .replace di situs pemakaian menghasilkan
  // kalimat yang karakternya persis sama dengan txMsg lama (ID dan EN).
  const render = (dict, key, val) => dict[key].replace('{n}', val);
  assert.equal(render(i18n.id, 'pin.lock_secs', 45), '45 detik');
  assert.equal(render(i18n.en, 'pin.lock_secs', 45), '45 seconds');
  assert.equal(render(i18n.id, 'pin.lock_mins', 5), '5 menit');
  assert.equal(render(i18n.en, 'pin.lock_mins', 5), '5 minutes');
  assert.equal(render(i18n.id, 'pin.retry_wait', 90),
    'Coba lagi dalam 90 detik. Percobaan salah berulang memperpanjang kunci (60 detik → 5 → 15 → 60 menit).');
  assert.equal(render(i18n.en, 'pin.retry_wait', 90),
    'Try again in 90 seconds. Repeated wrong attempts extend the lockout (60 seconds → 5 → 15 → 60 minutes).');
  assert.equal(render(i18n.id, 'pin.locked_wrong', '5 menit'),
    'Terlalu banyak percobaan salah. Terkunci 5 menit.');
  assert.equal(render(i18n.en, 'pin.locked_wrong', '5 minutes'),
    'Too many wrong attempts. Locked for 5 minutes.');
  assert.equal(render(i18n.id, 'pin.wrong_left', 3), 'PIN saat ini salah (sisa 3 percobaan).');
  assert.equal(render(i18n.en, 'pin.wrong_left', 3), 'Incorrect current PIN (3 attempts left).');
  assert.equal(render(i18n.id, 'pin.attempts_left', 2), 'Sisa 2 percobaan.');
  assert.equal(render(i18n.en, 'pin.attempts_left', 2), '2 attempts left.');
  // v3.20.33 (tema Mission): placeholder {n} di countdown tagihan.
  assert.equal(render(i18n.id, 'dash.t_minus', 3), 'T-3');
  assert.equal(render(i18n.en, 'dash.t_minus', 3), 'T-3');
  assert.equal(render(i18n.id, 'dash.t_overdue', 2), 'LEWAT 2 HARI');
  assert.equal(render(i18n.en, 'dash.t_overdue', 2), '2 DAYS OVERDUE');
  // Nilai dengan HTML di dalamnya tetap utuh (tag <strong> dipertahankan).
  assert.match(i18n.id['akun.delete_warn'], /<strong>dihapus permanen<\/strong>/);
  assert.match(i18n.en['akun.delete_warn'], /<strong>permanently deleted<\/strong>/);
  assert.match(i18n.id['pin.verify_password_text'], /<strong>password akun<\/strong>/);
  assert.equal(i18n.id['akun.terms'], 'Syarat &amp; Ketentuan');
});
