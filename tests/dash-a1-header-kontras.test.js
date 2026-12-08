const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

// FASE A1 — perbaikan layout/overflow dashboard (audit v3.20.22,
// saran 1, 2, 3, 4, 5, 12). Tes statis atas sumber + hitung kontras
// WCAG 2.1 dari nilai hex tema (metode yang sama dengan contrast.mjs
// bukti audit); verifikasi visual lewat screenshot 360/390 di
// ~/workspace/dash-a1-evidence/ (measure-after.json).

const read = (p) => fs.readFileSync(p, 'utf8');
const styles = read('src/styles.html');
const indexHtml = read('src/Index.html');
const dashHtml = read('src/dashboard.html');
const uiCal = read('web/ui-calendar.js');
const uiDash = read('web/ui-dashboard.js');

/* ---------- WCAG: luminansi + blend (sama seperti contrast.mjs) ---------- */
function lum(hex) {
  const c = hex.replace('#', '');
  const f = (i) => {
    const v = parseInt(c.substr(i, 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(0) + 0.7152 * f(2) + 0.0722 * f(4);
}
function ratio(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
function blend(fg, bg, alpha) {
  const p = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const [f, g] = [p(fg), p(bg)];
  return '#' + f.map((v, i) => Math.round(alpha * v + (1 - alpha) * g[i]).toString(16).padStart(2, '0')).join('');
}
function themeVars() {
  // :root = Indigo; .theme-<nama> = sisanya. Ambil --color-brand +
  // --color-brand-hover tiap blok (nilai hex yang sama dipakai
  // perhitungan kontras di laporan audit).
  const out = {};
  const re = /(?:\:root|\.theme-([a-z]+))\s*\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(styles))) {
    const name = m[1] || 'indigo';
    const brand = /--color-brand:\s*(#[0-9a-f]{6})/i.exec(m[2]);
    const hover = /--color-brand-hover:\s*(#[0-9a-f]{6})/i.exec(m[2]);
    if (brand && hover) out[name] = { brand: brand[1].toLowerCase(), hover: hover[1].toLowerCase() };
  }
  return out;
}

/* ============================================================
   Saran 1 — header HP: lebar pemilih bulan eksplisit + wrap offline
   ============================================================ */
test('A1/1 lebar pemilih bulan dijamin CSS eksplisit (bukan hanya Tailwind)', () => {
  // Akar: w-[120px]/min-[400px]:w-[148px] TIDAK ADA di tailwind.min.css
  // (purge lama); w-28/w-32 juga tidak ada — jadi aturan .mk-month-picker
  // di styles.html adalah penjaminnya (nilai sama dengan class Tailwind).
  assert.match(styles, /\.mk-month-picker\s*\{\s*width:\s*120px;\s*\}/);
  assert.match(styles, /@media \(min-width: 400px\) \{\s*\.mk-month-picker \{\s*width: 148px;\s*\}\s*\}/);
  assert.match(styles, /@media \(min-width: 640px\) \{\s*\.mk-month-picker \{\s*width: 176px;\s*\}\s*\}/);
  assert.match(indexHtml, /class="relative mk-month-picker w-\[120px\] min-\[400px\]:w-\[148px\] sm:w-44"/);
  // Efek samping akar yang sama: angka net worth 28px di 400–639px.
  assert.match(styles, /#dash-total-aset\.mk-hero-value\s*\{\s*font-size: 1\.625rem;\s*\}/);
  assert.match(styles, /@media \(min-width: 400px\) \{\s*#dash-total-aset\.mk-hero-value \{\s*font-size: 1\.875rem;\s*\}\s*\}/);
  assert.match(dashHtml, /id="dash-total-aset"[^>]*mk-hero-value|mk-hero-value[^>]*id="dash-total-aset"/);
});

test('A1/1 mobile header fits one row with the logo at the end', () => {
  assert.match(styles, /grid-template-columns: minmax\(0, 1fr\) repeat\(4, 44px\) 24px;/);
  assert.match(indexHtml, /id="mkHeaderControls"[\s\S]*id="toggleHideBtn"[\s\S]*class="mk-header-brand lg:hidden"/);
  assert.doesNotMatch(dashHtml, /id="mkHeroSyncSlot"/);
  assert.equal((indexHtml.match(/id="networkStatusPill"/g) || []).length, 1);
  assert.match(indexHtml, /<aside id="sidebar"[^>]*class="hidden lg:flex /);
});

/* ============================================================
   Saran 2 — header kartu Dompet
   ============================================================ */
test('A1/2 header Dompet: Tambah Dompet baris kedua di HP, Tarik singkat', () => {
  // Baris 1 (≥sm): Tambah Dompet tetap ada tapi sembunyi di HP.
  assert.match(dashHtml, /data-action="addWallet" class="hidden sm:flex min-h-10[^"]*bg-brand /);
  // Baris 2 (hanya HP): Tambah Dompet selebar kartu.
  assert.match(dashHtml, /data-action="addWallet" class="sm:hidden mt-2\.5 w-full min-h-10[^"]*bg-brand /);
  // Tarik Tunai: label singkat "Tarik" di HP, lengkap ≥sm.
  assert.match(dashHtml, /<span class="sm:hidden" data-i18n="dash\.withdraw_short">Tarik<\/span><span class="hidden sm:inline" data-i18n="dash\.withdraw">Tarik Tunai<\/span>/);
  // Judul Dompet tetap ada dan tidak terjepit (baris 1 kini muat).
  assert.match(dashHtml, /<h3[^>]*data-i18n="dash\.wallets">Dompet<\/h3>/);
  // Transfer tidak berubah (dikunci tes 6B-U32 juga).
  assert.match(dashHtml, /<span class="sm:hidden" data-i18n="dash\.transfer">Transfer<\/span>/);
});

/* ============================================================
   Saran 3 — kontras hero di kelima tema
   ============================================================ */
test('A1/3 gradien hero memakai --color-brand-hover, bukan accent', () => {
  // Aturan DASAR .brand-gradient (baris diawali 2 spasi + selektor
  // polos) — bukan override tema (.theme-mission ... .brand-gradient
  // memakai gradien navy sendiri, DESIGN-SPEC §1.2 "hero selalu navy").
  const grad = styles.match(/^  \.brand-gradient \{[^}]*\}/m);
  assert.ok(grad, '.brand-gradient tidak ditemukan');
  assert.match(grad[0], /var\(--color-brand-hover\)/);
  assert.doesNotMatch(grad[0], /--color-brand-accent/, 'ujung accent gagal kontras (Emerald 2,49:1) — jangan dipakai lagi');
  // Alas gelap strip bawah hero — aturan DASAR (bukan override tema;
  // Mission memakai scrim 0.35 di atas navy-nya, Pixel 0.25-nya sendiri).
  const strip = styles.match(/^  \.mk-hero-strip \{[^}]*\}/m);
  assert.ok(strip, '.mk-hero-strip tidak ditemukan');
  assert.match(strip[0], /background:\s*rgba\(2,\s*6,\s*23,\s*0\.25\)/);
  assert.match(dashHtml, /mk-hero-strip/);
  // Label net worth putih penuh (putih/90 vs Pink hanya 3,95:1).
  const labelP = dashHtml.match(/<p class="text-white[^"]*"[^>]*>\s*<span class="inline-flex[^>]*>/);
  assert.ok(labelP, 'baris label net worth tidak ditemukan');
  assert.doesNotMatch(labelP[0], /text-white\/90/);
});

test('A1/3 SEMUA pasangan teks-di-hero ≥ 4,5:1 di keenam tema (WCAG AA)', () => {
  const themes = themeVars();
  // Tema Mission dikeluarkan: hero-nya SELALU navy di kedua mode
  // (DESIGN-SPEC §1.2 — bukan gradien brand), jadi model strip di
  // bawah (scrim di atas ujung gradien hover) tidak berlaku; kontras
  // teks-di-hero Mission dikunci terpisah di tests/tema-mission.test.js
  // (5) — 91 pasangan, terburuk 4,59:1.
  delete themes.mission;
  // Tema Ramp dikeluarkan dengan alasan yang sama: hero-nya kartu
  // PUTIH + outline lime 3px dengan teks ink (bukan gradien brand),
  // jadi model putih-di-atas-gradien tidak berlaku; kontras hero Ramp
  // dikunci terpisah di tests/tema-ramp.test.js (5) + (7).
  delete themes.ramp;
  // Tema Materia dikeluarkan dengan alasan yang sama: hero-nya
  // window biru tua (bukan gradien brand cyan), teks putih di atas
  // #0000c8 = 11,45:1 dikunci di tests/tema-materia.test.js (3).
  delete themes.materia;
  assert.deepEqual(Object.keys(themes).sort(), ['blue', 'emerald', 'indigo', 'pink', 'pixel', 'violet']);
  const worst = {};
  for (const [name, { brand, hover }] of Object.entries(themes)) {
    // Strip: scrim slate-950 25% di atas ujung gradien (hover).
    // Sel mobile: bg-white/10 (pemasukan/pengeluaran) atau /15 (uang aktif).
    const strip = blend('#020617', hover, 0.25);
    const cell10 = blend('#ffffff', strip, 0.10);
    const cell15 = blend('#ffffff', strip, 0.15);
    const white85cell15 = blend('#ffffff', cell15, 0.85);
    const white80cell10 = blend('#ffffff', cell10, 0.80);
    const pairs = {
      'putih vs brand (label net worth)': ratio('#ffffff', brand),
      'putih vs strip (≥sm)': ratio('#ffffff', strip),
      'putih vs sel/10': ratio('#ffffff', cell10),
      'putih vs sel/15 (uang aktif)': ratio('#ffffff', cell15),
      'putih/85 vs sel/15 (label uang aktif)': ratio(white85cell15, cell15),
      'putih/80 vs sel/10 (label masuk/keluar)': ratio(white80cell10, cell10),
      'emerald-200 vs sel/10 (nilai masuk)': ratio('#a7f3d0', cell10),
      'rose-200 vs sel/10 (nilai keluar)': ratio('#fecdd3', cell10),
      'emerald-200 vs strip': ratio('#a7f3d0', strip),
      'rose-200 vs strip': ratio('#fecdd3', strip)
    };
    for (const [label, r] of Object.entries(pairs)) {
      assert.ok(r >= 4.5, `${name}: ${label} = ${r.toFixed(2)}:1 < 4,5:1`);
      if (!worst[name] || r < worst[name].r) worst[name] = { label, r };
    }
  }
  // Jejak angka terburuk per tema (dibaca di output tes --test-name-pattern).
  // Indigo ~5,6 / Emerald ~5,5 / Pink ~5,0 / Violet ~5,4 / Biru ~5,1 /
  // Pixel ~6,6 (pasangan terburuk: rose-200 vs sel mobile bg-white/10).
  // Pixel masuk saat integrasi Fase A (merge tema Pixel PR #23):
  // brand #306230 / hover #244a24 — lolos nyaman.
  for (const [name, w] of Object.entries(worst)) {
    assert.ok(w.r >= 4.5, `${name} terburuk ${w.label} ${w.r.toFixed(2)}`);
  }
});

/* ============================================================
   Saran 4 — label dipendekkan, lengkap di title/aria-label
   ============================================================ */
test('A1/4 label pendek tanpa truncate di titik rawan 360px', () => {
  const h2 = dashHtml.match(/<h2[^>]*id="dashTitle"[^>]*>/);
  assert.ok(h2, '#dashTitle tidak ditemukan');
  assert.doesNotMatch(h2[0], /truncate/, 'judul masih truncate — "Ringkasan" harus muat tanpa itu');
  for (const key of ['dash.total_masuk', 'dash.total_keluar', 'dash.net']) {
    const p = dashHtml.match(new RegExp('<p[^>]*data-i18n="' + key + '"[^>]*>'));
    assert.ok(p, `label ${key} tidak ditemukan`);
    assert.doesNotMatch(p[0], /truncate/, `label ${key} masih truncate`);
    assert.match(p[0], /data-i18n-title="dash\.(total_masuk_full|total_keluar_full|net_full)"/, `label ${key} tanpa title lengkap`);
    assert.match(p[0], /data-i18n-aria-label="dash\.(total_masuk_full|total_keluar_full|net_full)"/, `label ${key} tanpa aria-label lengkap`);
  }
  for (const key of ['dash.utang_saya_full', 'dash.piutang_saya_full']) {
    assert.match(dashHtml, new RegExp('data-i18n-title="' + key + '"'), `tombol utang/piutang tanpa title ${key}`);
  }
  assert.doesNotMatch(dashHtml, /data-i18n="dash\.utang_saya">Total Utang Saya/);
  assert.doesNotMatch(dashHtml, /data-i18n="dash\.piutang_saya">Total Piutang \(Mengutangi\)/);
  // Nilai total Net: dulu text-sm (14px) di HP via updateCalendarFooterTotals
  // — "-Rp 3.875.000" terpotong 9px di 360px. Kini text-xs seperti Masuk/Keluar.
  assert.match(uiCal, /elNet\.className = 'text-xs sm:text-base font-black truncate tabular-nums '/);
  assert.doesNotMatch(uiCal, /elNet\.className = 'text-sm sm:text-base/);
});

/* ============================================================
   Saran 5 — angka sel kalender
   ============================================================ */
test('A1/5 sel kalender: format padat 12px + net harian tampil di HP', () => {
  assert.match(uiCal, /function formatShortIDRCell\(n\)/);
  assert.match(uiCal, /return formatShortIDR\(n\)\.replace\(\/\\s\+\/g, ''\)/);
  // formatShortIDR sendiri tidak diubah (dipakai grafik + tempat lain).
  assert.match(uiCal, /function formatShortIDR\(n\)/);
  assert.match(uiCal, /\+ 'rb'/);
  // Opsi 11px dari audit DITOLAK: tes U34 (wave6a) mengunci angka sel
  // minimal 12px — keputusan aksesibilitas Wave 6 yang disengaja.
  // Pemadatan dilakukan tanpa turun ukuran: tanpa tanda +/− (warna
  // membedakan masuk/keluar) + padding horizontal sel HP 4px -> 2px.
  assert.doesNotMatch(uiCal, /text-\[11px\]/, 'angka sel harus tetap ≥12px (kunci U34)');
  assert.match(uiCal, /px-0\.5 py-1 sm:p-2/);
  assert.doesNotMatch(uiCal, /'>\+' \+ formatShortIDRCell/, 'baris masuk tanpa tanda + (warna emerald membedakan)');
  assert.doesNotMatch(uiCal, /'>−' \+ formatShortIDRCell/, 'baris keluar tanpa tanda − (warna rose membedakan)');
  assert.doesNotMatch(uiCal, /'<p class="hidden sm:block text-xs font-black/, 'baris net masih hidden di HP');
  // Ketiga baris angka sel memakai format padat.
  const amountLines = uiCal.split('\n').filter((l) => l.includes('formatShortIDRCell(') && !l.includes('function formatShortIDRCell'));
  assert.equal(amountLines.length, 3, 'formatShortIDRCell harus dipakai di 3 baris (masuk, keluar, net)');
  // Baris masuk/keluar tetap text-xs (12px, kunci U34); net juga text-xs.
  const cellAmountPs = uiCal.split('\n').filter((l) => l.includes("'<p class=\"text-xs font-bold text-emerald-700") || l.includes("'<p class=\"text-xs font-bold text-rose-600"));
  assert.equal(cellAmountPs.length, 2, 'dua baris masuk/keluar harus text-xs');
  assert.match(uiCal, /'<p class="text-xs font-black mt-0\.5 tabular-nums /);
});

/* ============================================================
   Saran 12 — kebocoran dark mode (ui-dashboard.js)
   ============================================================ */
test('A1/12 empty state target + saudara se-file punya varian dark:', () => {
  assert.match(uiDash, /text-slate-500 dark:text-slate-400">\$\{escapeHtmlJS\(t\('goal\.empty'\)\)\}/);
  // Sapu se-file: tidak ada lagi text-slate-500 tanpa dark: di file ini.
  for (const line of uiDash.split('\n')) {
    if (line.includes('text-slate-500')) {
      assert.match(line, /text-slate-500 dark:text-slate-/, `baris tanpa varian dark: ${line.trim().slice(0, 120)}`);
    }
  }
  // Target kontras: slate-400 #94a3b8 di atas slate-900 #0f172a = 6,96:1.
  assert.ok(ratio('#94a3b8', '#0f172a') >= 4.5, 'slate-400 vs slate-900 harus ≥ 4,5:1');
  assert.ok(ratio('#64748b', '#0f172a') < 4.5, 'slate-500 vs slate-900 memang gagal (3,75:1) — pembanding');
});
