/* Navigasi desktop serta jalur Lainnya dan Pengaturan pada HP. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const indexHtml = fs.readFileSync('src/Index.html', 'utf8');
const settingsHtml = fs.readFileSync('src/settings.html', 'utf8');

// Ambil tag pembuka <div ...> dari blok footer sidebar berdasarkan
// komentar penanda yang mendahuluinya di src/Index.html.
function footerBlockDiv(indexHtml, comment) {
  const i = indexHtml.indexOf(comment);
  assert.ok(i >= 0, `Index.html harus berisi komentar ${comment}`);
  const m = indexHtml.slice(i).match(/<div[^>]*>/);
  assert.ok(m, `setelah ${comment} harus ada <div>`);
  return m[0];
}

test('sidebar-mobile (1): blok Bahasa/Tema/Telegram di footer sidebar tersembunyi di mobile, tampil di desktop', () => {
  for (const [comment, label] of [
    ['<!-- LANGUAGE TOGGLE -->', 'Bahasa'],
    ['<!-- HUBUNGKAN TELEGRAM -->', 'Telegram'],
  ]) {
    const div = footerBlockDiv(indexHtml, comment);
    assert.match(div, /hidden lg:block/, `blok ${label} harus punya "hidden lg:block"`);
  }
  // Blok Tema Warna: <div> pembuka terakhir sebelum judul Tema Warna.
  const temaIdx = indexHtml.indexOf('data-i18n="nav.tema">Tema Warna');
  assert.ok(temaIdx >= 0, 'Index.html harus berisi judul Tema Warna');
  const divsBefore = indexHtml.slice(0, temaIdx).match(/<div[^>]*>/g) || [];
  assert.ok(divsBefore.length > 0, 'sebelum judul Tema Warna harus ada <div>');
  const temaDiv = divsBefore[divsBefore.length - 1];
  assert.match(temaDiv, /hidden lg:block/, 'blok Tema Warna harus punya "hidden lg:block"');
});

test('sidebar-mobile (2): tombol "Atur tanggal gajian" khusus mobile dihapus dari sidebar', () => {
  // Dulu: <div class="sm:hidden ..."> berisi tombol settingPayrollDay —
  // satu-satunya tombol gajian yang tampil di HP, duplikat baris
  // "Tanggal Gajian" di halaman Pengaturan.
  assert.doesNotMatch(indexHtml, /class="sm:hidden[^"]*"\s*>\s*<button[^>]*settingPayrollDay/,
    'blok gajian sm:hidden di sidebar harus sudah dihapus');
  // settingPayrollDay tinggal 1x di Index.html: tombol gear di header
  // (hidden lg:flex — tampil mulai tablet/desktop, bukan di HP kecil).
  const occurrences = indexHtml.match(/settingPayrollDay/g) || [];
  assert.equal(occurrences.length, 1, `settingPayrollDay di Index.html harus tinggal 1 (header), ketemu ${occurrences.length}`);
  assert.match(indexHtml, /data-action="settingPayrollDay"[^>]*class="hidden lg:flex/,
    'satu-satunya settingPayrollDay di Index.html harus tombol header (hidden lg:flex)');
});

test('sidebar-mobile (3): Install PWA di sidebar hanya desktop; JS tetap mengendalikan #pwaInstallWrap', () => {
  // Pembungkus luar mengatur breakpoint; div dalam tetap class hidden
  // yang di-toggle JS (ui-feat-hooks.js) seperti sebelumnya.
  assert.match(indexHtml, /<div class="hidden lg:block">\s*<div id="pwaInstallWrap" class="hidden mb-2 px-2">/,
    '#pwaInstallWrap harus berada di dalam pembungkus "hidden lg:block"');
  assert.ok(indexHtml.includes('id="pwaInstallWrap"'), '#pwaInstallWrap harus tetap ada');
});

test('sidebar-mobile (4): halaman Pengaturan tetap lengkap — satu-satunya tempat pengaturan di HP', () => {
  // Bahasa 2 tombol + Tema 4 swatch + Gajian + Telegram + PWA.
  const langBtns = settingsHtml.match(/<button[^>]*data-lang-btn[^>]*>/g) || [];
  assert.equal(langBtns.length, 2, `Pengaturan harus punya 2 tombol bahasa, ketemu ${langBtns.length}`);
  const themeBtns = settingsHtml.match(/<button[^>]*data-theme-btn[^>]*>/g) || [];
  assert.equal(themeBtns.length, 4, `Pengaturan harus punya 4 swatch tema, ketemu ${themeBtns.length}`);
  assert.doesNotMatch(settingsHtml, /data-theme-btn="theme-mission"/);
  assert.doesNotMatch(settingsHtml, /data-action="openOnboardingWizard"/,
    'panduan awal hanya tersedia di dashboard');
  for (const marker of ['settingPayrollDay', 'openTelegramPairingModal', 'installPwaApp', 'logout']) {
    assert.ok(settingsHtml.includes(marker), `settings.html harus berisi ${marker}`);
  }
});

test('sidebar-mobile (5): tombol Pembaruan tetap ada (desktop + JS) walau hidden di mobile', () => {
  // Entri Pengaturan (navigasi ke view) tetap ada di sidebar.
  assert.match(indexHtml, /data-action="switchView" data-args='\["settings"\]'/,
    'sidebar harus tetap punya entri Pengaturan');
  // Pembaruan kini hidden di mobile (sudah ada di sheet Lainnya — lihat
  // tes 6); tombolnya tetap ada untuk desktop + JS (pil versi, dot).
  const updatesBtn = indexHtml.match(/<button[^>]*id="nav-updates"[^>]*>/);
  assert.ok(updatesBtn, 'tombol nav-updates harus ada');
  assert.match(updatesBtn[0], /flex-col/,
    'tombol Pembaruan harus tetap dua baris (QA-4: label tidak terpotong)');
  // Nav utama drawer tetap ada (Dashboard sebagai contoh).
  assert.match(indexHtml, /id="nav-dashboard"/, 'drawer harus tetap punya Dashboard');
  // Sheet "Lainnya" bottom nav mobile tetap berisi Pengaturan.
  assert.match(fs.readFileSync('web/ui-shell.js', 'utf8'), /view: 'settings', icon: 'gear-six'/,
    'sheet Lainnya harus tetap berisi Pengaturan');
});

// Ambil tag pembuka <button ...> berdasarkan id.
function buttonTag(indexHtml, id) {
  const m = indexHtml.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`));
  assert.ok(m, `tombol #${id} harus ada`);
  return m[0];
}

test('sidebar-mobile (6): entri drawer yang sudah ada di sheet Lainnya disembunyikan di mobile', () => {
  // Aturan: jangan dobel kalau sudah ada di More (Laporan, Utang, AI,
  // Pengaturan, Pembaruan). Tombol tetap ada di DOM (JS + desktop),
  // hanya hidden di bawah lg.
  for (const id of ['nav-laporan', 'nav-utang', 'nav-ai', 'nav-settings', 'nav-updates']) {
    assert.match(buttonTag(indexHtml, id), /hidden lg:flex/,
      `#${id} harus punya "hidden lg:flex" (sudah ada di sheet Lainnya)`);
  }
  // Grup "Lainnya" ikut disembunyikan di mobile (isinya hanya Admin
  // untuk pengguna biasa yang kosong) beserta pembatas di atasnya.
  const lainnyaP = indexHtml.match(/<p[^>]*data-i18n="nav\.lainnya"[^>]*>/);
  assert.ok(lainnyaP, 'header grup Lainnya harus ada');
  assert.match(lainnyaP[0], /hidden lg:block/, 'header grup Lainnya harus hidden di mobile');
  const divIdx = indexHtml.indexOf('data-i18n="nav.lainnya"');
  const dividers = indexHtml.slice(0, divIdx).match(/<div class="my-2 border-t[^"]*"[^>]*><\/div>/g) || [];
  assert.ok(dividers.length > 0, 'pembatas sebelum grup Lainnya harus ada');
  assert.match(dividers[dividers.length - 1], /hidden lg:block/, 'pembatas grup Lainnya harus hidden di mobile');
});

test('sidebar-mobile (7): Aset dan Admin masuk Lainnya, Target dan Tagihan ada di Budgeting', () => {
  assert.match(indexHtml, /<aside id="sidebar"[^>]*class="hidden lg:flex /);
  const shellJs = fs.readFileSync('web/ui-shell.js', 'utf8');
  assert.match(shellJs, /view: 'aset', icon: 'piggy-bank'/);
  assert.match(shellJs, /if \(root\.sessionRole === 'admin'\) rows\.push\(\{ view: 'admin'/);
  assert.match(indexHtml, /data-mobile-nav="budgeting"/);
  const budgeting = fs.readFileSync('src/budgeting.html', 'utf8');
  assert.match(budgeting, /id="financialGoalsTitle"/);
  assert.match(budgeting, /id="recurringTitle"/);
});

test('sidebar-mobile (8): titik merah Pembaruan pindah ke tab Lainnya + baris sheet', () => {
  // Dot di tab Lainnya (di dalam ikon, pojok kanan atas).
  assert.match(indexHtml, /<span class="mobile-nav-icon relative[^"]*">[\s\S]*?<span id="navMoreDot"/,
    'tab Lainnya harus berisi #navMoreDot di dalam ikonnya');
  assert.match(indexHtml, /id="navMoreDot"[^>]*class="hide absolute/,
    '#navMoreDot harus mulai tersembunyi (class hide)');
  // refreshUpdatesBadge menyalakan/mematikan kedua dot sekaligus.
  const updatesJs = fs.readFileSync('web/ui-feat-updates.js', 'utf8');
  assert.match(updatesJs, /getElementById\('navMoreDot'\)/,
    'refreshUpdatesBadge harus menyentuh #navMoreDot');
  assert.match(updatesJs, /moreDotEl\.classList\.toggle\('hide', !unread\)/,
    '#navMoreDot harus di-toggle dengan status rilis yang sama');
  // Sheet Lainnya menampilkan dot di baris Pembaruan bila ada rilis baru.
  const shellJs = fs.readFileSync('web/ui-shell.js', 'utf8');
  assert.match(shellJs, /const updateDot = document\.getElementById\('navUpdatesDot'\);\s*const hasUpdate = Boolean\(updateDot && !updateDot\.classList\.contains\('hide'\)\)/,
    'openMoreSheet harus membaca status rilis dari #navUpdatesDot');
  assert.match(shellJs, /r\.view === 'updates' && hasUpdate/,
    'baris Pembaruan di sheet harus membawa dot bila ada rilis baru');
});
