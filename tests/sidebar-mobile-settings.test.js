/* tests/sidebar-mobile-settings.test.js — Sidebar mobile dobel Pengaturan:
   blok-blok kontrol pengaturan di footer sidebar (Bahasa, Tema Warna,
   Atur tanggal gajian, Install PWA, Hubungkan Telegram) menduplikasi isi
   halaman Pengaturan (src/settings.html) — di drawer HP, pengguna melihat
   "halaman setting" kedua sebelum masuk ke Pengaturan yang asli.
   Perbaikan: footer sidebar HANYA menampilkan kontrol pengaturan di
   desktop (lg+); di mobile drawer hanya berisi navigasi + Pembaruan,
   dan satu-satunya tempat pengaturan di HP adalah halaman Pengaturan.
   Semua fixture ada di dalam repo (baca source); tidak ada logika tanggal
   host. Tes lolos di TZ=Asia/Jakarta dan TZ=UTC. */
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
  // (hidden sm:flex — tampil mulai tablet/desktop, bukan di HP kecil).
  const occurrences = indexHtml.match(/settingPayrollDay/g) || [];
  assert.equal(occurrences.length, 1, `settingPayrollDay di Index.html harus tinggal 1 (header), ketemu ${occurrences.length}`);
  assert.match(indexHtml, /data-action="settingPayrollDay"[^>]*class="hidden sm:flex/,
    'satu-satunya settingPayrollDay di Index.html harus tombol header (hidden sm:flex)');
});

test('sidebar-mobile (3): Install PWA di sidebar hanya desktop; JS tetap mengendalikan #pwaInstallWrap', () => {
  // Pembungkus luar mengatur breakpoint; div dalam tetap class hidden
  // yang di-toggle JS (ui-feat-hooks.js) seperti sebelumnya.
  assert.match(indexHtml, /<div class="hidden lg:block">\s*<div id="pwaInstallWrap" class="hidden mb-2 px-2">/,
    '#pwaInstallWrap harus berada di dalam pembungkus "hidden lg:block"');
  assert.ok(indexHtml.includes('id="pwaInstallWrap"'), '#pwaInstallWrap harus tetap ada');
});

test('sidebar-mobile (4): halaman Pengaturan tetap lengkap — satu-satunya tempat pengaturan di HP', () => {
  // Bahasa 2 tombol + Tema 8 swatch + Gajian + Telegram + PWA.
  const langBtns = settingsHtml.match(/<button[^>]*data-lang-btn[^>]*>/g) || [];
  assert.equal(langBtns.length, 2, `Pengaturan harus punya 2 tombol bahasa, ketemu ${langBtns.length}`);
  const themeBtns = settingsHtml.match(/<button[^>]*data-theme-btn[^>]*>/g) || [];
  assert.equal(themeBtns.length, 8, `Pengaturan harus punya 8 swatch tema, ketemu ${themeBtns.length}`);
  for (const marker of ['settingPayrollDay', 'openTelegramPairingModal', 'installPwaApp']) {
    assert.ok(settingsHtml.includes(marker), `settings.html harus berisi ${marker}`);
  }
});

test('sidebar-mobile (5): drawer mobile tetap berisi navigasi + Pembaruan (bukan halaman setting)', () => {
  // Entri Pengaturan (navigasi ke view) tetap ada di sidebar.
  assert.match(indexHtml, /data-action="switchView" data-args='\["settings"\]'/,
    'sidebar harus tetap punya entri Pengaturan');
  // Pembaruan adalah tautan navigasi — tombolnya TIDAK boleh hidden di mobile.
  const updatesBtn = indexHtml.match(/<button[^>]*id="nav-updates"[^>]*>/);
  assert.ok(updatesBtn, 'tombol nav-updates harus ada');
  assert.doesNotMatch(updatesBtn[0], /hidden lg:block/,
    'tombol Pembaruan harus tetap tampil di mobile (bukan kontrol pengaturan)');
  // Nav utama drawer tetap ada (Dashboard sebagai contoh).
  assert.match(indexHtml, /id="nav-dashboard"/, 'drawer harus tetap punya Dashboard');
  // Sheet "Lainnya" bottom nav mobile tetap berisi Pengaturan.
  assert.match(fs.readFileSync('web/ui-shell.js', 'utf8'), /view: 'settings', icon: 'gear-six'/,
    'sheet Lainnya harus tetap berisi Pengaturan');
});
