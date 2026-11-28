/* tests/tema-pixel.test.js — Tema Pixel (Game Boy) untuk MyKeuGuech.
   (1) tombol theme-pixel ada di palet sesudah emerald; (2) setTheme()
   menambah class + persist localStorage + aria-pressed benar; (3) pindah
   tema lain me-remove class theme-pixel; (4) file font ada + magic bytes
   wOF2 + ukuran/hash ter-pin; (5) rasio kontras palet >= 4,5:1 (WCAG AA);
   (6) 5 tema lama tidak berubah (snapshot var); (7) wiring build +
   lisensi OFL + tidak ada preload font pixel.
   Semua fixture ada di dalam repo (baca source); tidak ada file di luar
   repo. Tes lolos di TZ=Asia/Jakarta dan TZ=UTC (tidak ada logika
   tanggal host). */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');

const stylesHtml = fs.readFileSync('src/styles.html', 'utf8');
const indexHtml = fs.readFileSync('src/Index.html', 'utf8');
const uiShellJs = fs.readFileSync('web/ui-shell.js', 'utf8');
const buildMjs = fs.readFileSync('build.mjs', 'utf8');
const pixelCss = fs.readFileSync('web/pixel/pixel.css', 'utf8');
const oflTxt = fs.readFileSync('web/pixel/OFL.txt', 'utf8');
const deleteHtml = fs.readFileSync('web/delete-account.html', 'utf8');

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
   tests/wave-v320-upgrades.test.js (vm + classList mock), ditambah
   tombol tema mock supaya aria-pressed/.active-theme bisa diperiksa. */
function makeThemeSandbox() {
  const classSet = new Set();
  const classListMock = {
    add: (...cls) => cls.forEach((c) => classSet.add(c)),
    remove: (...cls) => cls.forEach((c) => classSet.delete(c)),
    toggle: (cls, force) => (force ? classSet.add(cls) : classSet.delete(cls)),
    contains: (cls) => classSet.has(cls)
  };
  const store = new Map();
  const themeNames = ['', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel'];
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

test('tema-pixel (1): tombol Pixel ada di palet, ke-6 sesudah Emerald, swatch kotak', () => {
  const themeBtns = indexHtml.match(/<button[^>]*data-theme-btn[^>]*>/g);
  assert.ok(themeBtns, 'tombol tema tidak ditemukan');
  assert.equal(themeBtns.length, 6, `harus ada 6 tombol tema, ketemu ${themeBtns.length}`);
  const order = themeBtns.map((b) => b.match(/data-theme-btn="([^"]*)"/)[1]);
  assert.deepEqual(order, ['', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel']);
  const pixelBtn = themeBtns[5];
  assert.match(pixelBtn, /data-action="setTheme"/);
  assert.match(pixelBtn, /data-args='\["theme-pixel"\]'/);
  assert.match(pixelBtn, /aria-label="Tema warna Pixel \(Game Boy\)"/);
  assert.match(pixelBtn, /title="Pixel \(Game Boy\)"/);
  assert.match(pixelBtn, /aria-pressed="false"/);
  // Swatch Pixel: KOTAK (bukan rounded-full) dan tanpa bg-*-600.
  // (themeBtns hanya berisi tag <button> pembuka — ambil elemen utuh.)
  const pixelBtnFull = indexHtml.match(/<button[^>]*data-theme-btn="theme-pixel"[^>]*>([\s\S]*?)<\/button>/);
  assert.ok(pixelBtnFull, 'elemen tombol Pixel tidak ditemukan');
  const swatch = pixelBtnFull[1].match(/<span class="([^"]*)"><\/span>/);
  assert.ok(swatch, 'span swatch Pixel tidak ditemukan');
  assert.match(swatch[1], /theme-swatch/);
  assert.doesNotMatch(swatch[1], /rounded-full/);
  assert.doesNotMatch(swatch[1], /bg-(indigo|pink|violet|blue|emerald)-600/);
  // CSS swatch kotak catur Game Boy ada di styles.html.
  assert.match(stylesHtml, /\[data-theme-btn="theme-pixel"\] \.theme-swatch \{/);
  assert.match(stylesHtml, /background-size: 8px 8px;/);
});

test('tema-pixel (2+3): setTheme() mengaktifkan Pixel, persist, lalu pindah tema me-remove-nya', () => {
  // Sumber wajib me-remove theme-pixel secara eksplisit — kalau tidak,
  // tema Pixel menempel saat pindah ke tema lain.
  assert.match(uiShellJs, /rootCls\.remove\('theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel'\)/);
  const { sandbox, classSet, store, buttons } = makeThemeSandbox();
  const byName = (name) => buttons.find((b) => b.getAttribute('data-theme-btn') === name);

  sandbox.setTheme('theme-pixel');
  assert.equal(classSet.has('theme-pixel'), true, 'class theme-pixel harus ada di documentElement');
  assert.equal(store.get('theme'), 'theme-pixel', 'localStorage theme harus theme-pixel');
  assert.equal(byName('theme-pixel').getAttribute('aria-pressed'), 'true');
  assert.equal(byName('theme-pixel').classList.contains('active-theme'), true);
  for (const name of ['', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald']) {
    assert.equal(byName(name).getAttribute('aria-pressed'), 'false', `tombol ${name || 'default'} harus aria-pressed=false`);
    assert.equal(byName(name).classList.contains('active-theme'), false);
  }

  // Pindah ke Emerald: Pixel hilang, Emerald aktif, persist berubah.
  sandbox.setTheme('theme-emerald');
  assert.equal(classSet.has('theme-pixel'), false, 'class theme-pixel harus hilang setelah pindah tema');
  assert.equal(classSet.has('theme-emerald'), true);
  assert.equal(store.get('theme'), 'theme-emerald');
  assert.equal(byName('theme-pixel').getAttribute('aria-pressed'), 'false');
  assert.equal(byName('theme-pixel').classList.contains('active-theme'), false);
  assert.equal(byName('theme-emerald').getAttribute('aria-pressed'), 'true');

  // Kembali ke Default (string kosong): tidak ada class tema tersisa.
  sandbox.setTheme('');
  for (const name of ['theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel']) {
    assert.equal(classSet.has(name), false, `class ${name} harus hilang di tema Default`);
  }
  assert.equal(store.get('theme'), '');
  assert.equal(byName('').getAttribute('aria-pressed'), 'true');
});

test('tema-pixel (4): file font ada, WOFF2 valid, ukuran + hash ter-pin', () => {
  const fontPath = 'web/pixel/press-start-2p-latin-400-normal.woff2';
  assert.ok(fs.existsSync(fontPath), `${fontPath} tidak ada`);
  const buf = fs.readFileSync(fontPath);
  assert.equal(buf.subarray(0, 4).toString('ascii'), 'wOF2', 'magic bytes font harus wOF2');
  assert.equal(buf.length, 12480, `ukuran font harus 12.480 byte, ketemu ${buf.length}`);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  assert.equal(sha256, '5bd44fee71c38c481d5b546bf29a65b6a6e69dd4ab89acd8de2d49baeebb8317',
    'sha256 font tidak cocok dengan pin di web/pixel/pixel.css');
  // pixel.css: SATU @font-face, Press Start 2P 400, swap, src lokal.
  // (Komentar header menyebut "@font-face" sekali — hitung yang
  // diikuti kurung kurawal saja.)
  assert.equal((pixelCss.match(/@font-face\s*\{/g) || []).length, 1, 'pixel.css harus berisi tepat 1 @font-face');
  assert.match(pixelCss, /font-family: 'Press Start 2P';/);
  assert.match(pixelCss, /font-weight: 400;/);
  assert.match(pixelCss, /font-display: swap;/);
  assert.match(pixelCss, /src: url\('\.\/press-start-2p-latin-400-normal\.woff2'\) format\('woff2'\);/);
  // Lisensi OFL 1.1 + atribusi menyertai font.
  assert.match(oflTxt, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(oflTxt, /Press Start 2P/);
  assert.match(oflTxt, /cody@zone38\.net/);
  assert.match(pixelCss, /SIL Open Font License 1\.1/);
  assert.match(pixelCss, /OFL\.txt/);
});

test('tema-pixel (5): kontras palet Game Boy lolos WCAG AA (>= 4,5:1)', () => {
  const light = themeVars(lightThemeBlock('theme-pixel'), 'theme-pixel terang');
  assert.deepEqual(light, {
    '--color-brand': '#306230',
    '--color-brand-hover': '#244a24',
    '--color-brand-accent': '#4a7c0f',
    '--color-brand-light': '#eef3d8',
    '--color-brand-ink': '#306230',
    '--color-brand-rgb': '48 98 48'
  });
  const dark = darkThemeBlock('theme-pixel');
  const darkInk = dark.match(/--color-brand-ink:\s*(#[0-9a-fA-F]{6})/);
  assert.ok(darkInk, 'dark theme-pixel harus punya --color-brand-ink');
  assert.equal(darkInk[1].toLowerCase(), '#9bbc0f');
  assert.match(dark, /--color-brand-light: rgba\(139, 188, 15, 0\.18\);/);

  // Angka-angka ini juga tercantum di laporan; tes mengunci nilainya
  // (toleransi 0,05) supaya laporan dan kode tidak hanyut.
  const approx = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.05,
    `kontras ${actual.toFixed(2)} diharapkan ~${expected}`);
  approx(contrast('#306230', '#ffffff'), 7.20);
  approx(contrast('#ffffff', '#4a7c0f'), 5.02);
  approx(contrast('#ffffff', '#244a24'), 10.10);
  approx(contrast('#306230', '#eef3d8'), 6.33);
  approx(contrast('#306230', '#e7edcf'), 5.97);
  approx(contrast('#9bbc0f', '#121a10'), 8.12);
  approx(contrast('#9bbc0f', '#0f172a'), 8.16);
  // Semua pasangan teks nyata >= 4,5:1 (teks normal AA).
  for (const [fg, bg, label] of [
    ['#306230', '#ffffff', 'ink terang di atas putih'],
    ['#ffffff', '#306230', 'putih di atas brand (tombol)'],
    ['#ffffff', '#4a7c0f', 'putih di atas accent (ujung terang gradien)'],
    ['#ffffff', '#244a24', 'putih di atas hover'],
    ['#306230', '#eef3d8', 'ink di atas brand-light'],
    ['#306230', '#e7edcf', 'ink di atas kanvas terang'],
    ['#1e293b', '#e7edcf', 'slate-800 (teks badan) di atas kanvas terang'],
    ['#475569', '#e7edcf', 'slate-600 di atas kanvas terang'],
    ['#9bbc0f', '#121a10', 'ink gelap di atas kartu gelap'],
    ['#9bbc0f', '#0f172a', 'ink gelap di atas kartu slate-900'],
    ['#9bbc0f', '#0b100a', 'ink gelap di atas kanvas gelap'],
    ['#f1f5f9', '#121a10', 'slate-100 di atas kartu gelap']
  ]) {
    assert.ok(contrast(fg, bg) >= 4.5, `${label}: ${contrast(fg, bg).toFixed(2)}:1 < 4,5:1`);
  }
  // slate-500 (#64748b) hanya 3,95:1 di atas kanvas Pixel — styles.html
  // wajib menaikkannya ke slate-600 (#475569) di mode terang Pixel.
  assert.ok(contrast('#64748b', '#e7edcf') < 4.5, 'sanity: slate-500 di atas kanvas Pixel memang < 4,5:1');
  assert.match(stylesHtml, /html\.theme-pixel:not\(\.dark\) \.text-slate-500 \{\s*color: #475569;\s*\}/);
  assert.ok(contrast('#475569', '#e7edcf') >= 4.5, 'slate-600 pengganti harus >= 4,5:1');
});

test('tema-pixel (6): 5 tema lama tidak berubah (snapshot var)', () => {
  const expected = {
    ':root': {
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
    }
  };
  const rootBlock = stylesHtml.match(/:root \{([\s\S]*?)\}/);
  assert.ok(rootBlock, 'blok :root tidak ditemukan');
  assert.deepEqual(themeVars(rootBlock[1], ':root'), expected[':root']);
  for (const name of ['theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald']) {
    assert.deepEqual(themeVars(lightThemeBlock(name), name), expected[name]);
  }
  // Varian gelap 4 tema lama: ink tidak berubah.
  const darkInk = { 'theme-pink': '#f472b6', 'theme-violet': '#c4b5fd', 'theme-blue': '#93c5fd', 'theme-emerald': '#6ee7b7' };
  for (const [name, ink] of Object.entries(darkInk)) {
    const m = darkThemeBlock(name).match(/--color-brand-ink:\s*(#[0-9a-fA-F]{6})/);
    assert.ok(m, `dark ${name} harus punya --color-brand-ink`);
    assert.equal(m[1].toLowerCase(), ink, `dark ${name} ink berubah`);
  }
});

test('tema-pixel (7): wiring build + tidak ada preload + delete-account di luar cakupan', () => {
  // styles.html: jangkar fontsource (diganti build) + tanpa preload woff2.
  assert.match(stylesHtml, /cdn\.jsdelivr\.net\/npm\/@fontsource\/press-start-2p@5\.2\.5\/index\.css/);
  const anchor = stylesHtml.match(/<link[^>]*href="https:\/\/cdn\.jsdelivr\.net\/npm\/@fontsource\/press-start-2p@5\.2\.5\/index\.css"[^>]*>/);
  assert.ok(anchor, 'jangkar fontsource tidak ditemukan');
  assert.match(anchor[0], /integrity="sha384-xzJcPSIZLXpQ\+X9\/7vKLUy1lIvK2cUy\+o0GpeXu5MElVrj\+iAVghXUdA11O8vZWl"/);
  assert.match(anchor[0], /crossorigin="anonymous"/);
  assert.doesNotMatch(stylesHtml, /preload[^>]*press-start-2p/);
  assert.doesNotMatch(indexHtml, /preload[^>]*press-start-2p/);
  // build.mjs: gerbang gagal-jelas + rewrite + salin ke dist/vendor/pixel.
  assert.match(buildMjs, /web\/pixel\/pixel\.css/);
  assert.match(buildMjs, /web\/pixel\/press-start-2p-latin-400-normal\.woff2/);
  assert.match(buildMjs, /<link rel="stylesheet" href="\.\/vendor\/pixel\/pixel\.css">/);
  assert.match(buildMjs, /copyVendorDir\(pixelRoot, path\.join\(OUT, 'vendor', 'pixel'\), '\.\/vendor\/pixel'\)/);
  // Scoping font pixel ada; badan teks tidak dipaksa pixel (tidak ada
  // aturan font pixel pada body).
  assert.match(stylesHtml, /\.theme-pixel h2 \{[\s\S]*?font-family: 'Press Start 2P'/);
  assert.match(stylesHtml, /\.theme-pixel #dash-total-aset \{[\s\S]*?font-family: 'Press Start 2P'/);
  assert.doesNotMatch(stylesHtml, /\.theme-pixel body \{/);
  assert.doesNotMatch(stylesHtml, /body \{\s*font-family: 'Press Start 2P'/);
  // Tombol utama saja yang memakai font pixel: selektor harus token
  // persis [class~="..."], BUKAN substring [class*="..."] — *= ikut
  // menangkap 21 tombol sekunder bg-brand/10 + chip hover:bg-brand/10
  // (saran AI berlabel panjang) + hover:bg-brand-hover (review audit-051).
  assert.match(stylesHtml, /\.theme-pixel button\[class~="bg-brand"\]/);
  assert.match(stylesHtml, /\.theme-pixel button\[class~="brand-gradient"\]/);
  assert.doesNotMatch(stylesHtml, /button\[class\*="bg-brand"\]/);
  assert.doesNotMatch(stylesHtml, /button\[class\*="brand-gradient"\]/);
  // Halaman standalone delete-account.html TIDAK memakai sistem tema —
  // batasan yang didokumentasikan, bukan bug: tidak ada theme-pixel.
  assert.doesNotMatch(deleteHtml, /theme-pixel/);
});
