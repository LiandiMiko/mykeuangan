/* tests/tema-ramp.test.js — Tema Ramp (putih + lime) untuk MyKeuGuech.
   Sumber token: VoltAgent/awesome-design-md — design-md/ramp/DESIGN.md,
   analisis pihak ketiga oleh getdesign.md (bukan Ramp) — lihat header
   blok .theme-ramp di src/styles.html (atribusi D-R1–D-R6).
   (1) tombol theme-ramp ada di palet Index + Pengaturan, ke-5 sesudah
   Pixel, swatch kotak lime + bingkai charcoal; (2+3) setTheme()
   menambah class + persist localStorage + aria-pressed benar, pindah
   tema me-remove-nya; (4) snapshot token terang + gelap, Inter 400
   (Lausanne komersial TIDAK dipakai), tanpa script/CDN baru;
   (5) rasio kontras palet >= 4,5:1 (WCAG AA) — terburuk terang 4,64:1
   (danger di atas danger-soft), terburuk gelap 5,51:1 (muted gelap di
   atas elevated gelap); (6) 7 tema lama + Pixel + Mission tidak berubah (snapshot
   var); (7) LOCK struktural: lime bukan teks, tanpa bayangan, radius
   6/12, sidebar charcoal, hero outline lime 3px; (8) LOCK 360px
   (mobile-first); (9) wiring: admin catalog tidak berubah.
   (10) dua-nada D-R1 di semua judul halaman (23 judul, lead+rest =
   frasa penuh ID+EN, penjaga anti-judul-tertinggal); (11) CSS
   dua-nada + kontras AA kedua nada di semua latar; (12) helper
   setTwoToneHeading + judul dinamis (form, tren, dashboard
   personal, insight, alokasi).
   (13) REGRESI 6 Des 2026 (tooltip Pixel ketinggalan di tema Ramp):
   setTheme() me-render ulang kelima grafik + bar alokasi saat data
   siap, tidak saat data belum siap, dan render yang throw tidak
   merusak ganti tema; (14) wiring: setTheme memanggil keempat
   render grafik + alokasi (bukan renderAll), dan tiap render
   menghancurkan instance Chart lama dulu (anti-bocor/duplikat).
   Semua fixture ada di dalam repo (baca source); tidak ada file di luar
   repo. Tes lolos di TZ=Asia/Jakarta dan TZ=UTC (tidak ada logika
   tanggal host). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const stylesHtml = fs.readFileSync('src/styles.html', 'utf8');
const indexHtml = fs.readFileSync('src/Index.html', 'utf8');
const settingsHtml = fs.readFileSync('src/settings.html', 'utf8');
const uiShellJs = fs.readFileSync('web/ui-shell.js', 'utf8');
const deleteHtml = fs.readFileSync('web/delete-account.html', 'utf8');

/* Blok .theme-ramp utuh (dari komentar header sampai komentar Mission):
   dipakai asersi "tidak ada X di tema ini" supaya kata yang sama di
   tema lain tidak ikut tertangkap. */
const rampStart = stylesHtml.indexOf('TEMA RAMP (putih + lime)');
assert.ok(rampStart >= 0, 'blok tema Ramp tidak ditemukan di styles.html');
const rampEnd = stylesHtml.indexOf('TEMA MISSION CONTROL — TOKEN PALET', rampStart);
assert.ok(rampEnd > rampStart, 'akhir blok tema Ramp tidak ditemukan');
const rampBlock = stylesHtml.slice(rampStart, rampEnd);
assert.ok(rampBlock.length > 12000, `blok tema Ramp terlalu pendek: ${rampBlock.length} karakter`);

/* WCAG: luminans relatif + rasio kontras (rumus yang sama dengan
   tests/wave6a-contrast-a11y.test.js dan audit). */
function luminance(hex) {
  const c = hex.replace('#', '');
  const rgb = [0, 2, 4].map((i) => {
    const v = parseInt(c.substr(i, 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(fg, bg) {
  const [hi, lo] = luminance(fg) > luminance(bg)
    ? [luminance(fg), luminance(bg)] : [luminance(bg), luminance(fg)];
  return (hi + 0.05) / (lo + 0.05);
}
/* Alpha-over-background (model yang sama dengan audit-052):
   warna rgba(x, a) di atas latar buram = a*fg + (1-a)*bg. */
function blendHex(fg, bg, alpha) {
  const f = [0, 2, 4].map((i) => parseInt(fg.substr(i + 1, 2), 16));
  const b = [0, 2, 4].map((i) => parseInt(bg.substr(i + 1, 2), 16));
  return '#' + f.map((v, i) => Math.round(v * alpha + b[i] * (1 - alpha)).toString(16).padStart(2, '0')).join('');
}
function themeVars(block, name) {
  const vars = {};
  for (const key of ['--color-brand', '--color-brand-hover', '--color-brand-accent', '--color-brand-light', '--color-brand-ink', '--color-brand-rgb']) {
    const m = block.match(new RegExp(`${key}:\\s*([^;]+);`));
    assert.ok(m, `${name}: ${key} tidak ditemukan`);
    vars[key] = m[1].trim();
  }
  return vars;
}
function lightThemeBlock(name) {
  const m = stylesHtml.match(new RegExp(`^  \\.${name} \\{([\\s\\S]*?)\\}`, 'm'));
  assert.ok(m, `blok .${name} (terang) tidak ditemukan di styles.html`);
  return m[1];
}
function darkThemeBlock(name) {
  const m = stylesHtml.match(new RegExp(`\\.dark\\.${name},\\s*\\.dark \\.${name} \\{([\\s\\S]*?)\\}`, 'm'));
  assert.ok(m, `blok .dark.${name} tidak ditemukan di styles.html`);
  return m[1];
}

/* Sandbox setTheme() — pola yang sama dengan
   tests/tema-pixel.test.js (vm + classList mock), ditambah tombol
   tema mock supaya aria-pressed/.active-theme bisa diperiksa. */
function makeThemeSandbox() {
  const classSet = new Set();
  const classListMock = {
    add: (...cls) => cls.forEach((c) => classSet.add(c)),
    remove: (...cls) => cls.forEach((c) => classSet.delete(c)),
    toggle: (cls, force) => (force ? classSet.add(cls) : classSet.delete(cls)),
    contains: (cls) => classSet.has(cls)
  };
  const store = new Map();
  const themeNames = ['', 'theme-indigo', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel', 'theme-mission', 'theme-ramp', 'theme-materia'];
  const buttons = themeNames.map((name) => {
    const cls = new Set();
    const attrs = { 'data-theme-btn': name, 'aria-pressed': 'false' };
    return {
      getAttribute: (n) => attrs[n] ?? null,
      setAttribute: (n, v) => { attrs[n] = String(v); },
      classList: {
        add: (...c) => c.forEach((x) => cls.add(x)),
        remove: (...c) => c.forEach((x) => cls.delete(x)),
        toggle: (c, force) => (force ? cls.add(c) : cls.delete(c)),
        contains: (c) => cls.has(c)
      },
      _attrs: attrs,
      _cls: cls
    };
  });
  const sandbox = {
    document: {
      documentElement: { classList: classListMock },
      querySelectorAll: () => buttons,
      getElementById: () => null,
      addEventListener: () => {}
    },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v))
    },
    isDataReady: false,
    updateDashboardTitle: () => {},
    console
  };
  sandbox.window = sandbox;
  vm.runInNewContext(uiShellJs, sandbox);
  return { sandbox, classSet, store, buttons };
}

test('tema-ramp (1): tombol Ramp ada di palet Index + Pengaturan, ke-5 sesudah Pixel, swatch kotak lime', () => {
  for (const [label, html] of [['Index', indexHtml], ['Pengaturan', settingsHtml]]) {
    const themeBtns = html.match(/<button[^>]*data-theme-btn[^>]*>/g);
    assert.ok(themeBtns, `tombol tema tidak ditemukan di ${label}`);
    assert.equal(themeBtns.length, 6, `${label} harus punya 6 tombol tema (Materia ditambah v3.22.0; Indigo+Mission sengaja dihapus Liandi), ketemu ${themeBtns.length}`);
    const order = themeBtns.map((b) => b.match(/data-theme-btn="([^"]*)"/)[1]);
    assert.deepEqual(order, ['', 'theme-pink', 'theme-blue', 'theme-pixel', 'theme-ramp', 'theme-materia']);
    const rampBtn = themeBtns[4];
    assert.match(rampBtn, /data-action="setTheme"/);
    assert.match(rampBtn, /data-args='\["theme-ramp"\]'/);
    assert.match(rampBtn, /aria-label="Tema warna Ramp \(Putih \+ Lime\)"/);
    assert.match(rampBtn, /title="Ramp \(Putih \+ Lime\)"/);
    assert.match(rampBtn, /aria-pressed="false"/);
    // Swatch Ramp: KOTAK (bukan rounded-full) dan tanpa bg-*-600.
    const rampBtnFull = html.match(/<button[^>]*data-theme-btn="theme-ramp"[^>]*>([\s\S]*?)<\/button>/);
    assert.ok(rampBtnFull, `elemen tombol Ramp tidak ditemukan di ${label}`);
    const swatch = rampBtnFull[1].match(/<span class="([^"]*)"><\/span>/);
    assert.ok(swatch, `span swatch Ramp tidak ditemukan di ${label}`);
    assert.match(swatch[1], /theme-swatch/);
    assert.doesNotMatch(swatch[1], /rounded-full/);
    assert.doesNotMatch(swatch[1], /bg-(indigo|pink|violet|blue|emerald)-600/);
  }
  // CSS swatch kotak lime + bingkai charcoal ada di styles.html.
  assert.match(stylesHtml, /\[data-theme-btn="theme-ramp"\] \.theme-swatch \{/);
  assert.match(rampBlock, /border-radius: 6px;\s*border: 2px solid #1a1919;\s*background-color: #e4f222;/);
});

test('tema-ramp (2+3): setTheme() mengaktifkan Ramp, persist, lalu pindah tema me-remove-nya', () => {
  // Sumber wajib me-remove theme-ramp secara eksplisit — kalau tidak,
  // tema Ramp menempel saat pindah ke tema lain; dan Ramp wajib ada di
  // DEFAULT_THEMES (selalu tersedia, seperti Pink — bukan opsional
  // katalog admin).
  assert.match(uiShellJs, /rootCls\.remove\('theme-indigo', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel', 'theme-mission', 'theme-ramp', 'theme-materia'\)/);
  assert.match(uiShellJs, /const DEFAULT_THEMES = \['', 'theme-pink', 'theme-blue', 'theme-pixel', 'theme-ramp', 'theme-materia'\];/);
  const { sandbox, classSet, store, buttons } = makeThemeSandbox();
  const byName = (name) => buttons.find((b) => b.getAttribute('data-theme-btn') === name);

  sandbox.setTheme('theme-ramp');
  assert.equal(classSet.has('theme-ramp'), true, 'class theme-ramp harus ada di documentElement');
  assert.equal(store.get('theme'), 'theme-ramp', 'localStorage theme harus theme-ramp');
  assert.equal(byName('theme-ramp').getAttribute('aria-pressed'), 'true');
  assert.equal(byName('theme-ramp').classList.contains('active-theme'), true);
  for (const name of ['', 'theme-indigo', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel', 'theme-mission']) {
    assert.equal(byName(name).getAttribute('aria-pressed'), 'false', `tombol ${name || 'default'} harus aria-pressed=false`);
    assert.equal(byName(name).classList.contains('active-theme'), false);
  }

  // Pindah ke Pixel: Ramp hilang, Pixel aktif, persist berubah.
  sandbox.setTheme('theme-pixel');
  assert.equal(classSet.has('theme-ramp'), false, 'class theme-ramp harus hilang setelah pindah tema');
  assert.equal(classSet.has('theme-pixel'), true);
  assert.equal(store.get('theme'), 'theme-pixel');
  assert.equal(byName('theme-ramp').getAttribute('aria-pressed'), 'false');
  assert.equal(byName('theme-ramp').classList.contains('active-theme'), false);
  assert.equal(byName('theme-pixel').getAttribute('aria-pressed'), 'true');

  // Kembali ke Default (string kosong = Forest): tidak ada class tema.
  sandbox.setTheme('');
  for (const name of ['theme-indigo', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel', 'theme-mission', 'theme-ramp', 'theme-materia']) {
    assert.equal(classSet.has(name), false, `class ${name} harus hilang di tema Default`);
  }
  assert.equal(store.get('theme'), '');
  assert.equal(byName('').getAttribute('aria-pressed'), 'true');
});

test('tema-ramp (4): snapshot token terang + gelap, Inter 400, tanpa script/CDN baru', () => {
  assert.deepEqual(themeVars(lightThemeBlock('theme-ramp'), 'theme-ramp terang'), {
    '--color-brand': '#e4f222',
    '--color-brand-hover': '#d3e01f',
    '--color-brand-accent': '#1a1919',
    '--color-brand-light': '#f2f8cf',
    '--color-brand-ink': '#0c0a08',
    '--color-brand-rgb': '228 242 34'
  });
  assert.deepEqual(themeVars(darkThemeBlock('theme-ramp'), 'theme-ramp gelap'), {
    '--color-brand': '#e4f222',
    '--color-brand-hover': '#d3e01f',
    '--color-brand-accent': '#f4f2f0',
    '--color-brand-light': 'rgba(228, 242, 34, 0.14)',
    '--color-brand-ink': '#f4f2f0',
    '--color-brand-rgb': '228 242 34'
  });
  // Token permukaan/semantik Ramp (terang): kanvas putih, kartu stone,
  // sukses/warning digelapkan untuk kartu stone (D-R5).
  const light = lightThemeBlock('theme-ramp');
  for (const [key, value] of [
    ['--mk-surface-canvas', '#ffffff'], ['--mk-surface-card', '#f4f2f0'],
    ['--mk-surface-elevated', '#ffffff'], ['--mk-text', '#0c0a08'],
    ['--mk-text-secondary', '#555452'], ['--mk-text-muted', '#6d6c6b'],
    ['--mk-border', '#d2cecb'], ['--mk-success', '#0d6b41'],
    ['--mk-warning', '#8a5f16'], ['--mk-danger', '#BE3A40'],
    ['--mk-radius-sm', '6px'], ['--mk-radius-md', '8px'], ['--mk-radius-lg', '12px'],
    ['--mk-page-radius', '12px'], ['--mk-panel-radius', '12px'], ['--mk-control-radius', '6px']
  ]) {
    assert.match(light, new RegExp(`${key}:\\s*${value.replace(/[()]/g, (c) => '\\' + c)};`), `terang: ${key} harus ${value}`);
  }
  assert.match(light, /--mk-card-shadow: none;/);
  const dark = darkThemeBlock('theme-ramp');
  for (const [key, value] of [
    ['--mk-surface-canvas', '#1a1919'], ['--mk-surface-card', '#262421'],
    ['--mk-surface-elevated', '#2e2c2a'], ['--mk-text', '#f4f2f0'],
    ['--mk-text-secondary', '#c9c8c6'], ['--mk-text-muted', '#a3a3a3'],
    ['--mk-success', '#34B57F'], ['--mk-warning', '#D9A94F'], ['--mk-danger', '#E87A7E']
  ]) {
    assert.match(dark, new RegExp(`${key}:\\s*${value.replace(/[()]/g, (c) => '\\' + c)};`), `gelap: ${key} harus ${value}`);
  }
  assert.match(dark, /--mk-card-shadow: none;/);
  // Atribusi sumber wajib ada di header blok.
  assert.match(rampBlock, /getdesign\.md\/design-md\/ramp/);
  assert.match(rampBlock, /getdesign\.md\/license/);
  assert.match(rampBlock, /TIDAK terafiliasi dengan Ramp/);
  // Lausanne (komersial) TIDAK dipakai sebagai font-family; Inter 400.
  assert.doesNotMatch(rampBlock, /font-family: 'Lausanne'/);
  assert.match(rampBlock, /\.theme-ramp h1,[\s\S]*?font-family: 'Inter'/);
  assert.match(rampBlock, /font-weight: 400;/);
  // Judul dikecualikan dari Plus Jakarta Sans (aturan judul umum).
  assert.match(stylesHtml, /html:not\(\.theme-pixel\):not\(\.theme-mission\):not\(\.theme-ramp\):not\(\.theme-materia\) h1,/);
  // Ramp tidak menambah tag <script> ke styles.html (tetap 4 lama).
  assert.equal((stylesHtml.match(/<script/g) || []).length, 5, 'styles.html harus 5 tag <script> (4 lama + GSAP audit+rombak 7 Des 2026) — Ramp tidak boleh menambah script');
  assert.doesNotMatch(stylesHtml, /<[^>]*\sstyle\s*=/);
  // Halaman standalone delete-account.html TIDAK memakai sistem tema.
  assert.doesNotMatch(deleteHtml, /theme-ramp/);
});

test('tema-ramp (5): kontras palet Ramp lolos WCAG AA (>= 4,5:1)', () => {
  const approx = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.05,
    `kontras ${actual.toFixed(2)} diharapkan ~${expected}`);
  // Terang — pasangan nyata (teks di atas permukaan tempat ia tampil).
  const lightPairs = [
    ['#0c0a08', '#ffffff', 19.76, 'ink di atas putih'],
    ['#0c0a08', '#f4f2f0', 17.70, 'ink di atas stone'],
    ['#6d6c6b', '#ffffff', 5.24, 'muted di atas putih'],
    ['#6d6c6b', '#f4f2f0', 4.69, 'muted di atas stone'],
    ['#6d6c6b', '#f2f8cf', 4.77, 'muted di atas brand-light'],
    ['#0c0a08', '#e4f222', 16.02, 'ink di atas lime (tombol utama)'],
    ['#0c0a08', '#d3e01f', 13.60, 'ink di atas lime hover'],
    ['#ffffff', '#1a1919', 17.54, 'putih di atas charcoal (tombol sekunder)'],
    ['#a3a3a3', '#1a1919', 6.95, 'muted-charcoal di atas charcoal'],
    ['#555452', '#ffffff', 7.56, 'teks sekunder di atas putih'],
    ['#555452', '#f4f2f0', 6.77, 'teks sekunder di atas stone'],
    ['#475569', '#f4f2f0', 6.79, 'slate-600 pengganti di atas stone'],
    ['#475569', '#ffffff', 7.58, 'slate-600 pengganti di atas putih'],
    ['#0d6b41', '#f4f2f0', 5.88, 'success Ramp di atas stone'],
    ['#0d6b41', '#ffffff', 6.57, 'success Ramp di atas putih'],
    ['#8a5f16', '#f4f2f0', 5.04, 'warning Ramp di atas stone'],
    ['#BE3A40', '#f4f2f0', 4.86, 'danger di atas stone'],
    ['#0d6b41', '#E3F2EB', 5.68, 'success di atas success-soft'],
    ['#8a5f16', '#FBF3E2', 5.10, 'warning di atas warning-soft'],
    ['#BE3A40', '#FBE9EA', 4.64, 'danger di atas danger-soft'],
    ['#0c0a08', '#f2f8cf', 17.98, 'ink di atas brand-light'],
    ['#a11a35', '#f4f2f0', 6.93, 'rose-600 pengganti di atas stone'],
    ['#a11a35', '#ffffff', 7.74, 'rose-600 pengganti di atas putih']
  ];
  // Gelap (D-R2: inversi setia-token).
  const darkBrandLight = blendHex('#e4f222', '#262421', 0.14);
  assert.equal(darkBrandLight, '#414121', 'blend brand-light gelap harus #414121');
  const darkPairs = [
    ['#f4f2f0', '#1a1919', 15.71, 'teks gelap di atas charcoal'],
    ['#f4f2f0', '#262421', 13.86, 'teks gelap di atas kartu gelap'],
    ['#f4f2f0', '#2e2c2a', 12.46, 'teks gelap di atas elevated gelap'],
    ['#a3a3a3', '#1a1919', 6.95, 'muted gelap di atas charcoal'],
    ['#a3a3a3', '#262421', 6.14, 'muted gelap di atas kartu gelap'],
    ['#a3a3a3', '#2e2c2a', 5.51, 'muted gelap di atas elevated gelap'],
    ['#c9c8c6', '#1a1919', 10.49, 'teks sekunder gelap di atas charcoal'],
    ['#c9c8c6', '#262421', 9.26, 'teks sekunder gelap di atas kartu gelap'],
    ['#34B57F', '#262421', 5.94, 'success gelap di atas kartu gelap'],
    ['#D9A94F', '#262421', 7.18, 'warning gelap di atas kartu gelap'],
    ['#E87A7E', '#262421', 5.54, 'danger gelap di atas kartu gelap'],
    ['#f4f2f0', darkBrandLight, 9.39, 'teks gelap di atas brand-light gelap']
  ];
  let worstLight = ['?', 99];
  for (const [fg, bg, expected, label] of lightPairs) {
    const v = contrast(fg, bg);
    approx(v, expected);
    assert.ok(v >= 4.5, `terang ${label}: ${v.toFixed(2)}:1 < 4,5:1`);
    if (v < worstLight[1]) worstLight = [label, v];
  }
  let worstDark = ['?', 99];
  for (const [fg, bg, expected, label] of darkPairs) {
    const v = contrast(fg, bg);
    approx(v, expected);
    assert.ok(v >= 4.5, `gelap ${label}: ${v.toFixed(2)}:1 < 4,5:1`);
    if (v < worstDark[1]) worstDark = [label, v];
  }
  // Terburuk WAJIB danger di atas danger-soft 4,64:1 (terang) dan
  // muted gelap di atas elevated gelap 5,51:1 (gelap) — tidak boleh turun.
  assert.equal(worstLight[0], 'danger di atas danger-soft', `terburuk terang harus danger/danger-soft, ketemu ${worstLight[0]} ${worstLight[1].toFixed(2)}:1`);
  assert.ok(Math.abs(worstLight[1] - 4.64) < 0.05, `terburuk terang harus ~4,64:1, ketemu ${worstLight[1].toFixed(2)}:1`);
  assert.equal(worstDark[0], 'muted gelap di atas elevated gelap', `terburuk gelap harus muted/elevated, ketemu ${worstDark[0]} ${worstDark[1].toFixed(2)}:1`);
  assert.ok(Math.abs(worstDark[1] - 5.51) < 0.05, `terburuk gelap harus ~5,51:1, ketemu ${worstDark[1].toFixed(2)}:1`);
  // Sanity: pasangan yang DITOLAK (alasan ada di aturan LIME BUKAN TEKS).
  assert.ok(contrast('#e4f222', '#ffffff') < 4.5, 'sanity: lime sebagai teks di atas putih memang < 4,5:1 (1,23:1)');
  assert.ok(contrast('#ffffff', '#e4f222') < 4.5, 'sanity: putih di atas lime memang < 4,5:1 (1,23:1) — tombol lime wajib teks ink');
  assert.ok(contrast('#64748b', '#f4f2f0') < 4.5, 'sanity: slate-500 di atas stone memang < 4,5:1 (4,26:1) — diganti slate-600');
  assert.ok(contrast('#94a3b8', '#ffffff') < 4.5, 'sanity: slate-400 di atas putih memang < 4,5:1 (2,56:1) — diganti muted');
  assert.ok(contrast('#047857', '#e4f222') < 4.5, 'sanity: emerald-700 di atas lime memang < 4,5:1 (4,45:1) — ikon hero Pemasukan wajib ink');
  assert.ok(contrast('#16865B', '#f4f2f0') < 4.5, 'sanity: success Forest di atas stone memang < 4,5:1 (4,09:1) — digelapkan ke #0d6b41');
  assert.ok(contrast('#9A6B1A', '#f4f2f0') < 4.5, 'sanity: warning Forest di atas stone memang < 4,5:1 (4,19:1) — digelapkan ke #8a5f16');
  assert.ok(contrast('#e11d48', '#f4f2f0') < 4.5, 'sanity: rose-600 di atas stone memang < 4,5:1 (4,21:1) — digelapkan ke #a11a35');
  assert.ok(contrast('#b45309', '#f4f2f0') < 4.5, 'sanity: amber-700 di atas stone memang < 4,5:1 (4,50:1) — digelapkan ke #8a5f16');
  // Override slate + status benar-benar ada di CSS dan penggantinya lolos.
  assert.match(rampBlock, /html\.theme-ramp:not\(\.dark\) \.text-slate-500 \{\s*color: #475569;\s*\}/);
  assert.match(rampBlock, /html\.theme-ramp:not\(\.dark\) \.text-slate-400 \{\s*color: #6d6c6b;\s*\}/);
  assert.match(rampBlock, /html\.theme-ramp:not\(\.dark\) \.text-amber-700 \{\s*color: #8a5f16;\s*\}/);
  assert.match(rampBlock, /html\.theme-ramp:not\(\.dark\) \.text-rose-600 \{\s*color: #a11a35;\s*\}/);
  assert.ok(contrast('#475569', '#f4f2f0') >= 4.5, 'slate-600 pengganti harus >= 4,5:1');
  assert.ok(contrast('#6d6c6b', '#f4f2f0') >= 4.5, 'muted pengganti slate-400 harus >= 4,5:1');
});

test('tema-ramp (6): 7 tema lama + Pixel + Mission tidak berubah (snapshot var)', () => {
  const expected = {
    ':root': {
      '--color-brand': '#176B4D', '--color-brand-hover': '#12563E',
      '--color-brand-accent': '#1F7A5C', '--color-brand-light': '#E7F0EB',
      '--color-brand-ink': '#176B4D', '--color-brand-rgb': '23 107 77'
    },
    'theme-indigo': {
      '--color-brand': '#4f46e5', '--color-brand-hover': '#4338ca',
      '--color-brand-accent': '#6366f1', '--color-brand-light': '#eef2ff',
      '--color-brand-ink': '#4f46e5', '--color-brand-rgb': '79 70 229'
    },
    'theme-pink': {
      '--color-brand': '#db2777', '--color-brand-hover': '#be185d',
      '--color-brand-accent': '#f43f5e', '--color-brand-light': '#fdf2f8',
      '--color-brand-ink': '#db2777', '--color-brand-rgb': '219 39 119'
    },
    'theme-violet': {
      '--color-brand': '#7c3aed', '--color-brand-hover': '#6d28d9',
      '--color-brand-accent': '#a855f7', '--color-brand-light': '#f5f3ff',
      '--color-brand-ink': '#7c3aed', '--color-brand-rgb': '124 58 237'
    },
    'theme-blue': {
      '--color-brand': '#2563eb', '--color-brand-hover': '#1d4ed8',
      '--color-brand-accent': '#0ea5e9', '--color-brand-light': '#eff6ff',
      '--color-brand-ink': '#2563eb', '--color-brand-rgb': '37 99 235'
    },
    'theme-emerald': {
      '--color-brand': '#047857', '--color-brand-hover': '#065f46',
      '--color-brand-accent': '#14b8a6', '--color-brand-light': '#ecfdf5',
      '--color-brand-ink': '#047857', '--color-brand-rgb': '4 120 87'
    },
    'theme-pixel': {
      '--color-brand': '#306230', '--color-brand-hover': '#244a24',
      '--color-brand-accent': '#4a7c0f', '--color-brand-light': '#eef3d8',
      '--color-brand-ink': '#306230', '--color-brand-rgb': '48 98 48'
    },
    'theme-mission': {
      '--color-brand': '#0E7490', '--color-brand-hover': '#155E75',
      '--color-brand-accent': '#0E7490', '--color-brand-light': '#CFFAFE',
      '--color-brand-ink': '#0E7490', '--color-brand-rgb': '14 116 144'
    }
  };
  const rootBlock = stylesHtml.match(/:root \{([\s\S]*?)\}/);
  assert.ok(rootBlock, 'blok :root tidak ditemukan');
  assert.deepEqual(themeVars(rootBlock[1], ':root'), expected[':root']);
  for (const name of ['theme-indigo', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel', 'theme-mission']) {
    assert.deepEqual(themeVars(lightThemeBlock(name), name), expected[name]);
  }
  const darkInk = { 'theme-indigo': '#a5b4fc', 'theme-pink': '#f472b6', 'theme-violet': '#c4b5fd', 'theme-blue': '#93c5fd', 'theme-emerald': '#6ee7b7', 'theme-pixel': '#9bbc0f', 'theme-mission': '#67e8f9' };
  for (const [name, ink] of Object.entries(darkInk)) {
    const m = darkThemeBlock(name).match(/--color-brand-ink:\s*(#[0-9a-fA-F]{6})/);
    assert.ok(m, `dark ${name} harus punya --color-brand-ink`);
    assert.equal(m[1].toLowerCase(), ink.toLowerCase(), `dark ${name} ink berubah`);
  }
});

test('tema-ramp (7): LOCK struktural — lime bukan teks, tanpa bayangan, radius 6/12, sidebar charcoal, hero outline lime', () => {
  // LIME BUKAN TEKS: tidak ada `color: #e4f222` / `color: var(--color-brand)`
  // di blok Ramp (outline-color / border / background tidak dihitung —
  // lookbehind mengecualikan awalan kata); yang ada hanya fill/outline/indikator.
  assert.doesNotMatch(rampBlock, /(?<![\w-])color:\s*#e4f222/i);
  assert.doesNotMatch(rampBlock, /(?<![\w-])color:\s*var\(--color-brand\)/);
  assert.match(rampBlock, /\.theme-ramp \.text-brand \{\s*color: #0c0a08;\s*\}/);
  assert.match(rampBlock, /\.dark\.theme-ramp \.text-brand,[\s\S]*?color: #f4f2f0;/);
  assert.match(rampBlock, /button\[class~="bg-brand"\][\s\S]*?color: #0c0a08;/);
  // REGRESI (bug preview 6 Des): tombol ber-LATAR lime di dalam hero
  // (rentang grafik aktif 6B, tombol cepat .brand-gradient) di mode
  // gelap sempat berteks #f4f2f0 (1,11:1) karena aturan gelap
  // `.brand-gradient .text-white` (0,4,0) mengalahkan aturan umum
  // tombol lime (0,2,1). Override gelap (0,4,1) mengembalikannya ke ink.
  assert.match(rampBlock, /\.dark\.theme-ramp \.brand-gradient button\[class~="bg-brand"\],[\s\S]*?color: #0c0a08;/);
  assert.match(rampBlock, /\.dark\.theme-ramp \.brand-gradient button\[class~="brand-gradient"\],[\s\S]*?color: #0c0a08;/);
  // REGRESI (bug preview 6 Des #2): lencana "DEMO" (span), skor AI,
  // ubin ikon (div) ber-LATAR lime sempat berteks putih (1,23:1) di
  // kedua mode karena aturan tombol hanya menjangkau button/a.
  assert.match(rampBlock, /\.theme-ramp \[class~="bg-brand"\] \{\s*color: #0c0a08;\s*\}/);
  assert.match(rampBlock, /\[class~="hover:text-brand"\]:hover \{\s*color: #0c0a08;\s*\}/);
  // TANPA BAYANGAN: semua box-shadow di blok Ramp bernilai none —
  // kecuali SATU inset bar indikator tab aktif (3px lime di atas,
  // teknik yang sama dengan Mission: bukan drop shadow, tidak
  // mengangkat permukaan). Tidak ada drop-shadow / text-shadow aktif
  // (hero memakai text-shadow none).
  const shadows = [...rampBlock.matchAll(/box-shadow:\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.ok(shadows.length >= 4, `blok Ramp harus punya >= 4 box-shadow, ketemu ${shadows.length}`);
  const insetBars = shadows.filter((v) => v === 'inset 0 3px 0 #e4f222');
  assert.equal(insetBars.length, 1, `inset bar indikator harus tepat 1×, ketemu ${insetBars.length}`);
  for (const v of shadows) {
    assert.ok(v === 'none' || v === 'inset 0 3px 0 #e4f222', `box-shadow harus none atau inset bar lime, ketemu "${v}"`);
  }
  assert.doesNotMatch(rampBlock, /drop-shadow/);
  const textShadows = [...rampBlock.matchAll(/text-shadow:\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.equal(textShadows.length, 1, `text-shadow harus tepat 1× (none), ketemu ${textShadows.length}`);
  assert.equal(textShadows[0], 'none');
  const filters = [...rampBlock.matchAll(/(?<!backdrop-)filter:\s*([^;]+);/g)].map((m) => m[1].trim());
  for (const v of filters) assert.equal(v, 'none', `filter harus none, ketemu "${v}"`);
  // backdrop-filter hanya dalam bentuk `none`.
  const backdropValues = [...rampBlock.matchAll(/backdrop-filter:\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.equal(backdropValues.length, 4, `backdrop-filter harus tepat 4×, ketemu ${backdropValues.length}`);
  for (const v of backdropValues) assert.equal(v, 'none', `backdrop-filter harus none, ketemu "${v}"`);
  // TANPA PILL: tidak ada radius 9999px di blok Ramp.
  assert.doesNotMatch(rampBlock, /9999px/);
  // Radius: tombol/input 6px, kartu 12px.
  assert.match(rampBlock, /--mk-radius-sm: 6px;/);
  assert.match(rampBlock, /--mk-radius-md: 8px;/);
  assert.match(rampBlock, /--mk-radius-lg: 12px;/);
  assert.match(rampBlock, /html\.theme-ramp \.mk-card-surface \{\s*background-color: #f4f2f0;\s*border: 1px solid #dfdddb;\s*border-radius: 12px;\s*box-shadow: none;/);
  assert.match(rampBlock, /\.theme-ramp #mainContent button,[\s\S]*?border-radius: 6px;/);
  assert.match(rampBlock, /\.theme-ramp #mainContent :is\(input, select, textarea\),[\s\S]*?border-radius: 6px;/);
  // Sidebar charcoal + nav aktif garis lime 3px.
  assert.match(rampBlock, /\.theme-ramp #sidebar \{\s*background: #1a1919;\s*border-right: 1px solid rgba\(255, 255, 255, 0\.12\);\s*\}/);
  assert.match(rampBlock, /\.theme-ramp #sidebar nav \.active-nav::before \{\s*content: "";\s*position: absolute;\s*left: 0;\s*top: 8px;\s*bottom: 8px;\s*width: 3px;\s*background: #e4f222;/);
  assert.match(rampBlock, /\.theme-ramp #sidebar nav \.active-nav \{\s*background: rgba\(255, 255, 255, 0\.06\);\s*color: #ffffff;\s*border-radius: 6px;\s*font-weight: 400;/);
  // Hero: kartu putih + outline lime 3px + blob dimatikan; tombol
  // Pemasukan lime/ink, Pengeluaran charcoal/putih.
  assert.match(rampBlock, /\.theme-ramp #view-dashboard > div\.brand-gradient \{\s*background: #ffffff;\s*background-image: none;\s*border: 3px solid #e4f222;\s*border-radius: 12px;\s*box-shadow: none;\s*color: #0c0a08;/);
  assert.match(rampBlock, /#view-dashboard > div\.brand-gradient > div\.pointer-events-none \{\s*display: none;\s*\}/);
  assert.match(rampBlock, /button\[data-args='\["Pemasukan"\]'\] \{[\s\S]*?background: #e4f222;\s*color: #0c0a08;/);
  assert.match(rampBlock, /button\[data-args='\["Pengeluaran"\]'\] \{[\s\S]*?background: #1a1919;\s*color: #ffffff;/);
  // Strip hero jadi kartu stone; strip budget track putih.
  assert.match(rampBlock, /\.theme-ramp \.mk-hero-strip > div \{\s*background: #f4f2f0;\s*border: none;\s*border-radius: 12px;/);
  assert.match(rampBlock, /\.theme-ramp #budgetStrip \[role="progressbar"\] \{\s*background: #ffffff;\s*border: 1px solid #dfdddb;\s*border-radius: 6px;/);
  // Dialog: popup putih + confirm lime/ink + cancel charcoal/putih.
  assert.match(rampBlock, /\.theme-ramp \.swal2-popup \{\s*background: #ffffff;\s*color: #0c0a08;\s*border: 1px solid #dfdddb;\s*border-radius: 12px;\s*box-shadow: none;/);
  assert.match(rampBlock, /\.theme-ramp \.swal2-popup \.swal2-confirm \{\s*background: #e4f222 !important;\s*color: #0c0a08 !important;/);
  // Fokus: outline ink 3px di terang, lime di gelap/sidebar.
  assert.match(rampBlock, /:focus-visible \{\s*outline: 3px solid #0c0a08;\s*outline-offset: 2px;/);
  // Tanpa overlay pemblokir / position fixed di blok Ramp.
  assert.doesNotMatch(rampBlock, /position:\s*fixed/);
});

test('tema-ramp (8): LOCK 360px — mobile-first: aturan dasar 360px, ditingkatkan di min-width 640px', () => {
  assert.match(rampBlock, /#dash-total-aset \{\s*font-family: 'Inter'[\s\S]*?font-size: 1\.5rem;/);
  assert.match(rampBlock, /@media \(min-width: 640px\) \{\s*\.theme-ramp #dash-total-aset \{\s*font-size: 2\.75rem;\s*\}\s*\}/);
  assert.match(rampBlock, /#dash-saldo-aktif,[\s\S]*?font-size: 13px;/);
  assert.match(rampBlock, /@media \(min-width: 640px\) \{\s*\.theme-ramp #dash-saldo-aktif,[\s\S]*?font-size: 16px;/);
  // Tombol hero min-height 48px (tap target).
  assert.match(rampBlock, /button\[data-args='\["Pemasukan"\]'\] \{[\s\S]*?min-height: 48px;/);
  assert.match(rampBlock, /button\[data-args='\["Pengeluaran"\]'\] \{[\s\S]*?min-height: 48px;/);
  // Tidak ada lebar tetap yang bisa meluber di 360px — yang ada hanya
  // garis indikator 3px + breakpoint 640px.
  const fixedWidths = [...rampBlock.matchAll(/(?:width|min-width):\s*(\d+)px/g)].map((m) => Number(m[1]));
  for (const w of fixedWidths) {
    assert.ok([3, 640].includes(w), `lebar tetap ${w}px tidak diizinkan di blok Ramp (360px)`);
  }
  assert.ok(!rampBlock.includes('width: 360px'), 'tidak ada aturan width: 360px');
});

test('tema-ramp (9): wiring — katalog tema admin tidak berubah', () => {
  // Ramp selalu tersedia (DEFAULT_THEMES) seperti Pink — bukan tema
  // opsional yang bisa disembunyikan admin; OPTIONAL_THEMES tetap
  // Blue + Pixel.
  assert.match(uiShellJs, /const OPTIONAL_THEMES = \{ 'theme-blue': 'Blue', 'theme-pixel': 'Pixel' \};/);
  assert.doesNotMatch(uiShellJs, /'theme-ramp': 'Ramp'/);
});

/* ============================================================
   DUA-NADA D-R1 (revisi PR #64) — judul dua-nada di SEMUA halaman
   ============================================================ */

/* Kamus i18n (pola yang sama dengan tests/wave6c-*.test.js): muat
   I18N.id/en lewat vm supaya lead+rest bisa dibandingkan dengan
   kunci penuh di kedua bahasa. */
function loadI18nDictionary() {
  const html = fs.readFileSync('src/i18n.html', 'utf8');
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'expected <script> block in src/i18n.html');
  const sandbox = {
    localStorage: { getItem: () => 'id', setItem: () => {} },
    document: { addEventListener: () => {}, querySelectorAll: () => [] },
    window: {}
  };
  return vm.runInNewContext(`${scriptMatch[1]}\n({ id: I18N.id, en: I18N.en });`, sandbox);
}
const i18nDict = loadI18nDictionary();

/* 23 judul yang dipecah dua-nada di markup: [file, kunci dasar,
   fallback lead ID, fallback rest ID]. Fallback mengikuti kamus
   (teks sebelum i18n jalan); '&' ditulis '&amp;' di HTML. */
const TWO_TONE_HEADINGS = [
  ['src/dashboard.html', 'dash.trend_title', 'Tren', '6 Siklus'],
  ['src/dashboard.html', 'start.title', 'Mulai', 'di sini'],
  ['src/dashboard.html', 'dash.recent_title', 'Transaksi', 'Terakhir'],
  ['src/dashboard.html', 'dash.utang_piutang', 'Utang', '& Piutang'],
  ['src/histori.html', 'histori.title', 'Histori', 'Transaksi Siklus'],
  ['src/aset.html', 'aset.title', 'Aset', '& Investasi'],
  ['src/ai.html', 'ai.page_title', 'Analisis', 'Arus Keuangan AI'],
  ['src/ai.html', 'ai.title', 'Analisis', 'Arus Keuangan AI (Gemini 4)'],
  ['src/ai.html', 'ai.chat_title', 'Tanya', '& Simulasi Keuangan AI'],
  ['src/budgeting.html', 'budget.analysis_title', 'Analisis', 'keuangan'],
  ['src/budgeting.html', 'goal.title', 'Target', 'Keuangan'],
  ['src/budgeting.html', 'rec.title', 'Tagihan', '& Transaksi Rutin'],
  ['src/budgeting.html', 'budget.btn_save', 'Simpan', 'Budget'],
  ['src/form.html', 'form.title', 'Catat', 'Transaksi'],
  ['src/laporan.html', 'lap.title', 'Semua', 'Transaksi & Laporan'],
  ['src/utang.html', 'utang.title', 'Detail', 'Utang & Piutang'],
  ['src/updates.html', 'updates.title', 'Riwayat', 'Pembaruan'],
  ['src/admin.html', 'adm.panel_title', 'Panel', 'Administrator'],
  ['src/admin.html', 'adm.cron_title', 'Kesehatan', 'Cron'],
  ['src/admin.html', 'adm.theme_title', 'Tema', 'aplikasi'],
  ['src/admin.html', 'adm.user_list_title', 'Daftar', 'Akun Pengguna'],
  ['src/admin.html', 'adm.activity_title', 'Log', 'Aktivitas Admin'],
  ['src/admin.html', 'adm.release_title', 'Riwayat', 'Pembaruan']
];
/* Frasa penuh kunci admin baru (tidak ada kunci penuh di kamus). */
const ADMIN_FULL = {
  adm_panel_title: 'Panel Administrator',
  adm_theme_title: 'Tema aplikasi',
  adm_user_list_title: 'Daftar Akun Pengguna',
  adm_activity_title: 'Log Aktivitas Admin',
  adm_release_title: 'Riwayat Pembaruan'
};

test('tema-ramp (10): dua-nada di semua judul halaman — 23 judul dipecah lead/rest, lead+rest = frasa penuh ID+EN', () => {
  assert.equal(TWO_TONE_HEADINGS.length, 23, 'daftar judul dua-nada harus 23');
  for (const [file, base, leadId, restId] of TWO_TONE_HEADINGS) {
    const html = fs.readFileSync(file, 'utf8');
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Dua span berurutan, lead dulu, satu spasi di antaranya (screen
    // reader membaca judul sebagai satu frasa).
    assert.match(html, new RegExp(
      `data-i18n="${base.replace(/\./g, '\\.')}_lead">${esc(leadId)}</span> <span class="mk-tt-rest" data-i18n="${base.replace(/\./g, '\\.')}_rest">${esc(restId)}</span>`
    ), `${file}: ${base} harus punya span lead/rest`);
    // lead+rest menyusun kembali frasa penuh di kedua bahasa.
    const fullId = i18nDict.id[`${base}_lead`] + ' ' + i18nDict.id[`${base}_rest`];
    const fullEn = i18nDict.en[`${base}_lead`] + ' ' + i18nDict.en[`${base}_rest`];
    const expectedFull = i18nDict.id[base] ?? ADMIN_FULL[base.replace(/\./g, '_')];
    assert.ok(expectedFull, `${base}: frasa penuh tidak ditemukan`);
    assert.equal(fullId, expectedFull, `${base}: lead+rest ID harus = frasa penuh`);
    // EN: frasa penuh di kamus (kecuali kunci admin baru — bandingkan
    // dengan lead+rest EN yang ditulis eksplisit di bawah).
    if (i18nDict.en[base] !== undefined) {
      assert.equal(fullEn, i18nDict.en[base], `${base}: lead+rest EN harus = frasa penuh`);
    }
    // Fallback markup = nilai kamus ID (bukan teks basi).
    assert.equal(leadId, i18nDict.id[`${base}_lead`], `${base}: fallback lead harus = kamus ID`);
    assert.equal(restId, i18nDict.id[`${base}_rest`], `${base}: fallback rest harus = kamus ID`);
  }
  // Judul satu kata tetap satu kunci penuh, tanpa span dua-nada.
  for (const [file, key] of [
    ['src/dashboard.html', 'dash.title'],
    ['src/dashboard.html', 'dash.wallets'],
    ['src/dashboard.html', 'dash.kalender'],
    ['src/budgeting.html', 'budget.title'],
    ['src/settings.html', 'settings.title'],
    ['src/admin.html', 'adm.notif_title']
  ]) {
    const html = fs.readFileSync(file, 'utf8');
    assert.match(html, new RegExp(`data-i18n="${key.replace(/\./g, '\\.')}">[^<]+</h[23]>`), `${file}: ${key} satu kata harus tetap satu kunci`);
    assert.equal(i18nDict.id[key].trim().split(/\s+/).length, 1, `${key} ID harus satu kata`);
    assert.equal(i18nDict.en[key].trim().split(/\s+/).length, 1, `${key} EN harus satu kata`);
  }
  // Penjaga: TIDAK BOLEH ada judul h2/h3 multi-kata lain yang belum
  // dipecah. Pindai semua blok <h2>/<h3> di src/*.html; kunci
  // data-i18n di dalamnya harus (a) *_lead/*_rest, (b) satu kata di
  // kedua bahasa, atau (c) pengecualian warna fungsional utang.
  const EXCLUDED = new Set(['utang.pinjol', 'utang.personal', 'utang.piutang']);
  const srcFiles = fs.readdirSync('src').filter((n) => n.endsWith('.html'));
  for (const name of srcFiles) {
    const html = fs.readFileSync(`src/${name}`, 'utf8');
    for (const block of html.matchAll(/<h[23][\s\S]*?<\/h[23]>/g)) {
      for (const m of block[0].matchAll(/data-i18n="([^"]+)"/g)) {
        const key = m[1];
        if (key.endsWith('_lead') || key.endsWith('_rest')) continue;
        if (EXCLUDED.has(key)) continue;
        const idWords = (i18nDict.id[key] || '').trim().split(/\s+/).length;
        const enWords = (i18nDict.en[key] || '').trim().split(/\s+/).length;
        assert.ok(idWords === 1 && enWords === 1,
          `src/${name}: judul "${key}" multi-kata (${idWords}/${enWords} kata) belum dipecah dua-nada`);
      }
    }
  }
});

test('tema-ramp (11): CSS dua-nada — lead ink / rest muted di terang+gelap, kontras AA di semua latar', () => {
  // Aturan hanya di blok Ramp (tema lain tidak berubah).
  assert.match(rampBlock, /\.theme-ramp h1 \.mk-tt-lead,[\s\S]*?color: #0c0a08;/);
  assert.match(rampBlock, /\.theme-ramp h1 \.mk-tt-rest,[\s\S]*?color: #6d6c6b;/);
  assert.match(rampBlock, /\.dark\.theme-ramp h1 \.mk-tt-lead,[\s\S]*?color: #f4f2f0;/);
  assert.match(rampBlock, /\.dark\.theme-ramp h1 \.mk-tt-rest,[\s\S]*?color: #a3a3a3;/);
  for (const name of ['theme-pixel', 'theme-mission']) {
    const block = name === 'theme-pixel'
      ? stylesHtml.slice(stylesHtml.indexOf('TEMA PIXEL'), stylesHtml.indexOf('TEMA MISSION CONTROL'))
      : stylesHtml.slice(stylesHtml.indexOf('TEMA MISSION CONTROL'));
    assert.doesNotMatch(block, /mk-tt-lead|mk-tt-rest/, `${name} tidak boleh punya aturan dua-nada`);
  }
  // Kontras kedua nada di setiap latar tempat judul duduk.
  const pairs = [
    ['lead terang di atas putih', '#0c0a08', '#ffffff'],
    ['rest terang di atas putih', '#6d6c6b', '#ffffff'],
    ['rest terang di atas stone', '#6d6c6b', '#f4f2f0'],
    ['lead terang di atas stone', '#0c0a08', '#f4f2f0'],
    ['lead gelap di atas charcoal', '#f4f2f0', '#1a1919'],
    ['rest gelap di atas charcoal', '#a3a3a3', '#1a1919'],
    ['rest gelap di atas kartu gelap', '#a3a3a3', '#262421'],
    ['rest gelap di atas elevated gelap', '#a3a3a3', '#2e2c2a'],
    ['lead gelap di atas kartu gelap', '#f4f2f0', '#262421']
  ];
  for (const [label, fg, bg] of pairs) {
    const ratio = contrast(fg, bg);
    assert.ok(ratio >= 4.5, `${label}: ${ratio.toFixed(2)}:1 < 4,5:1`);
  }
  // Angka pasti (menangkap perubahan token yang tidak disengaja).
  assert.ok(Math.abs(contrast('#6d6c6b', '#ffffff') - 5.24) < 0.05, 'muted di atas putih harus ~5,24:1');
  assert.ok(Math.abs(contrast('#6d6c6b', '#f4f2f0') - 4.69) < 0.05, 'muted di atas stone harus ~4,69:1');
});

test('tema-ramp (12): helper setTwoToneHeading + judul dinamis (form, tren, dashboard personal, insight, alokasi)', () => {
  // Helper didefinisikan di src/i18n.html, sesudah t().
  const i18nHtml = fs.readFileSync('src/i18n.html', 'utf8');
  assert.match(i18nHtml, /function setTwoToneHeading\(el, lead, rest\)/);
  assert.ok(i18nHtml.indexOf('function setTwoToneHeading') > i18nHtml.indexOf('function t(key)'),
    'helper harus didefinisikan sesudah t()');
  // Eksekusi helper dengan DOM palsu: dua span + satu spasi; rest
  // kosong = satu span; el null = tidak throw.
  const scriptMatch = i18nHtml.match(/<script>([\s\S]*?)<\/script>/);
  function fakeEl() {
    const children = [];
    return {
      children,
      textContent: '',
      appendChild(c) { children.push(c); return c; },
      set text(v) { this.textContent = v; },
      get text() { return this.textContent; }
    };
  }
  const sandbox = {
    localStorage: { getItem: () => 'id', setItem: () => {} },
    document: {
      addEventListener: () => {},
      querySelectorAll: () => [],
      createElement: (tag) => ({ tagName: tag.toUpperCase(), className: '', textContent: '', children: [], appendChild(c) { this.children.push(c); return c; } }),
      createTextNode: (text) => ({ nodeType: 3, textContent: text })
    },
    window: {}
  };
  vm.runInNewContext(`${scriptMatch[1]}\nthis.__setTwoToneHeading = setTwoToneHeading;`, sandbox);
  const helper = sandbox.__setTwoToneHeading;
  assert.equal(typeof helper, 'function', 'setTwoToneHeading harus tersedia global');
  const el = fakeEl();
  el.textContent = 'teks lama yang harus dibersihkan';
  helper(el, 'Histori', 'Transaksi Siklus');
  assert.equal(el.children.length, 3, 'harus ada lead + spasi + rest');
  assert.equal(el.children[0].className, 'mk-tt-lead');
  assert.equal(el.children[0].textContent, 'Histori');
  assert.equal(el.children[1].textContent, ' ', 'spasi di antara span (screen reader satu frasa)');
  assert.equal(el.children[2].className, 'mk-tt-rest');
  assert.equal(el.children[2].textContent, 'Transaksi Siklus');
  const el2 = fakeEl();
  helper(el2, 'Ringkasan', '');
  assert.equal(el2.children.length, 1, 'rest kosong = satu span saja');
  assert.doesNotThrow(() => helper(null, 'x', 'y'), 'el null tidak boleh throw');
  // Situs pemanggil: form (4), AI (1), tren (3), dashboard personal (1).
  const uiForm = fs.readFileSync('web/ui-form.js', 'utf8');
  assert.equal((uiForm.match(/setTwoToneHeading\(document\.getElementById\('formTitle'\)/g) || []).length, 4,
    'ui-form.js harus memanggil helper 4x (tambah x2, edit x1, duplikat x1 Gelombang 3)');
  assert.match(uiForm, /setTwoToneHeading\(document\.getElementById\('formTitle'\), t\('form\.title_add'\), t\(tipeKey\)\)/);
  assert.match(uiForm, /setTwoToneHeading\(document\.getElementById\('formTitle'\), t\('form\.title_edit_lead'\), t\('form\.title_edit_rest'\)\)/);
  assert.doesNotMatch(uiForm, /formTitle'\)\.innerText = t\('form\.title/);
  const uiFeatAi = fs.readFileSync('web/ui-feat-ai.js', 'utf8');
  assert.match(uiFeatAi, /setTwoToneHeading\(titleEl, t\('form\.title_add'\), t\(tipeKey\)\)/);
  const charts = fs.readFileSync('web/ui-feat-charts.js', 'utf8');
  assert.match(charts, /setTwoToneHeading\(el, t\('dash\.trend_title_lead'\), t\('dash\.trend_title_rest'\)\)/);
  assert.match(charts, /setTwoToneHeading\(el, isEn \? 'All Cycles' : 'Tren', isEn \? 'Trend' : 'Semua Siklus'\)/);
  assert.match(charts, /setTwoToneHeading\(el, isEn \? `\$\{n\}-Cycle` : 'Tren', isEn \? 'Trend' : `\$\{n\} Siklus`\)/);
  assert.doesNotMatch(charts, /el\.textContent = t\('dash\.trend_title'\)/);
  const uiState = fs.readFileSync('web/ui-state.js', 'utf8');
  assert.match(uiState, /setTwoToneHeading\(dEl, base, root\.sessionUser\)/);
  // Judul render-JS: insight + alokasi memakai span lead/rest.
  const uiDashboard = fs.readFileSync('web/ui-dashboard.js', 'utf8');
  assert.match(uiDashboard, /data-i18n="insight\.title_lead">Money<\/span> <span class="mk-tt-rest" data-i18n="insight\.title_rest">Insights<\/span>/);
  const analytics = fs.readFileSync('web/ui-feat-analytics.js', 'utf8');
  assert.match(analytics, /t\('aset\.allocation_title_lead'\)/);
  assert.match(analytics, /t\('aset\.allocation_title_rest'\)/);
  assert.match(analytics, /<span class="mk-tt-lead">\$\{escapeHtmlJS\(titleLead\)\}<\/span> <span class="mk-tt-rest">\$\{escapeHtmlJS\(titleRest\)\}<\/span>/);
  // Kunci edit form ada di kedua bahasa dan menyusun frasa penuh.
  assert.equal(i18nDict.id['form.title_edit_lead'] + ' ' + i18nDict.id['form.title_edit_rest'], 'Edit Transaksi');
  assert.equal(i18nDict.en['form.title_edit_lead'] + ' ' + i18nDict.en['form.title_edit_rest'], 'Edit Transaction');
});

/* Sandbox setTheme() + spy render grafik — dipakai tes (13): pola
   makeThemeSandbox di atas, ditambah stub penghitung untuk kelima
   render grafik + bar alokasi. Stub dipasang SETELAH vm load karena
   setTheme() mencari fungsi render saat dipanggil (bukan saat load),
   persis seperti di browser (modul grafik termuat terpisah). */
function makeRerenderSandbox() {
  const base = makeThemeSandbox();
  const { sandbox } = base;
  const calls = { portfolio: 0, budget: 0, networth: 0, sparkline: 0, allocation: 0 };
  sandbox.renderPortfolioChart = () => { calls.portfolio++; };
  sandbox.renderBudgetCharts = () => { calls.budget++; };
  sandbox.renderNetWorthChart = () => { calls.networth++; };
  sandbox.renderDashTrendSparkline = () => { calls.sparkline++; };
  sandbox.renderAssetAllocation = () => { calls.allocation++; };
  return { ...base, calls };
}

test('tema-ramp (13): REGRESI tooltip Pixel — setTheme() me-render ulang kelima grafik + alokasi', () => {
  // Laporan Liandi 6 Des 2026 13:43 WIB (APK v3.20.54, tema Ramp
  // gelap): ketuk grafik "Tren 6 Siklus" → tooltip masih Pixel
  // ("Agu 26", Press Start 2P, #0f380f/#9bbc0f, garis stepped)
  // padahal chrome halaman sudah Ramp. Akar masalah: setTheme()
  // dulu hanya me-render ulang portfolio; donat + bar, net worth,
  // sparkline (dan bar alokasi DOM) tetap memakai config lama
  // karena Chart.js membekukan gaya saat grafik dibuat.
  const { sandbox, calls } = makeRerenderSandbox();
  sandbox.isDataReady = true;

  sandbox.setTheme('theme-pixel');
  assert.deepEqual(calls, { portfolio: 1, budget: 1, networth: 1, sparkline: 1, allocation: 1 },
    'setTheme(Pixel, data siap) harus memanggil kelima render + alokasi 1x');
  sandbox.setTheme('theme-ramp');
  assert.deepEqual(calls, { portfolio: 2, budget: 2, networth: 2, sparkline: 2, allocation: 2 },
    'setTheme(Ramp) harus memanggil ulang kelimanya (bukan hanya portfolio)');
  sandbox.setTheme('theme-mission');
  assert.deepEqual(calls, { portfolio: 3, budget: 3, networth: 3, sparkline: 3, allocation: 3 },
    'generik, bukan khusus Ramp: pindah ke Mission pun me-render ulang (palet Mission juga dibaca saat render)');

  // Data belum siap: JANGAN render (jangan memuat Chart.js / DB kosong).
  for (const k of Object.keys(calls)) calls[k] = 0;
  sandbox.isDataReady = false;
  sandbox.setTheme('theme-ramp');
  assert.deepEqual(calls, { portfolio: 0, budget: 0, networth: 0, sparkline: 0, allocation: 0 },
    'setTheme(data belum siap) tidak boleh memanggil render grafik');

  // Satu render melempar: ganti tema tetap selesai, render lain jalan.
  sandbox.isDataReady = true;
  for (const k of Object.keys(calls)) calls[k] = 0;
  sandbox.renderBudgetCharts = () => { calls.budget++; throw new Error('gagal'); };
  assert.doesNotThrow(() => sandbox.setTheme('theme-pixel'), 'render yang throw tidak boleh merusak setTheme');
  assert.equal(calls.portfolio, 1, 'portfolio tetap dipanggil walau budget throw');
  assert.equal(calls.networth, 1, 'net worth tetap dipanggil walau budget throw');
  assert.equal(calls.sparkline, 1, 'sparkline tetap dipanggil walau budget throw');
  assert.equal(calls.allocation, 1, 'alokasi tetap dipanggil walau budget throw');
});

test('tema-ramp (14): wiring — setTheme memanggil 4 render grafik + alokasi, bukan renderAll', () => {
  const setThemeSrc = uiShellJs.slice(
    uiShellJs.indexOf('function setTheme(t) {'),
    uiShellJs.indexOf('function toggleDarkMode()')
  );
  assert.ok(setThemeSrc.length > 200, 'badan setTheme() tidak ditemukan');
  for (const fn of ['renderBudgetCharts', 'renderNetWorthChart', 'renderDashTrendSparkline', 'renderAssetAllocation']) {
    assert.match(setThemeSrc, new RegExp(`typeof ${fn} === 'function'`),
      `setTheme harus menjaga ${fn} dengan typeof (modul grafik bisa belum termuat)`);
    assert.match(setThemeSrc, new RegExp(`${fn}\\(\\)`),
      `setTheme harus memanggil ${fn}()`);
  }
  // Portfolio: pola lama (bare call dalam try/catch, sudah ada sejak
  // sebelum fix ini) dipertahankan — bukan diubah ke typeof.
  assert.match(setThemeSrc, /try \{ renderPortfolioChart\(\); \} catch/);
  assert.doesNotMatch(
    // Komentar FIX di dalam setTheme menyebut "renderAll()" sebagai
    // penjelasan (dilarang) — yang diperiksa adalah kode, bukan komentar.
    setThemeSrc.replace(/\/\*[\s\S]*?\*\//g, ''),
    /renderAll\(\)/,
    'setTheme TIDAK boleh memakai renderAll() — itu me-render ulang seluruh tampilan dan bisa mereset scroll; DOM sudah diperbarui lewat class CSS, hanya canvas Chart.js yang butuh render ulang');
  // Tiap render menghancurkan instance Chart lama dulu (anti-duplikat/bocor).
  const chartsJs = fs.readFileSync('web/ui-feat-charts.js', 'utf8');
  const assetsJs = fs.readFileSync('web/ui-assets.js', 'utf8');
  for (const stmt of [
    'budgetCategoryChartInstance.destroy()', 'budgetCashflowChartInstance.destroy()',
    'root._netWorthChartInstance.destroy()', 'dashTrendChartInstance.destroy()',
    'portfolioChartInstance.destroy()'
  ]) {
    assert.ok(chartsJs.includes(stmt) || assetsJs.includes(stmt), `${stmt} tidak ditemukan`);
  }
});
