/* tests/tema-pixel.test.js — Tema Pixel (Game Boy) untuk MyKeuGuech.
   (1) empat tema tersedia dan Pixel sesudah Pink; (2) setTheme()
   menambah class + persist localStorage + aria-pressed benar; (3) pindah
   tema lain me-remove class theme-pixel; (4) file font ada + magic bytes
   wOF2 + ukuran/hash ter-pin; (5) rasio kontras palet >= 4,5:1 (WCAG AA);
   (6) 5 tema lama tidak berubah (snapshot var); (7) wiring build +
   lisensi OFL + tidak ada preload font pixel.
   (8) LOCK v2: bezel konsol, HP bar runway, XP bar budget, quest-log
   transaksi, dialog box modal, boot screen login/kunci, scanlines +
   kontras strip hero + tanpa inline style/script baru.
   (9) LOCK v3 — CRT TOTAL: scanlines tebal, vignette, flicker halus
   (mati di reduce), boot screen power-on tiap buka (JS ui-shell.js,
   1,9 dtk, bisa di-skip tanpa menelan input, tanpa inline script), phosphor glow +
   chromatic aberration khusus judul besar, layar kunci menyala dari
   satu garis (CSS-only, tanpa ubah alur PIN), kontras tepi layar
   di bawah vignette + piksel teks di bawah scanline tetap ≥ 4,5:1.
   Penguatan pekerja 2 (v3.20.28): blok reduce mengunci SEMUA animasi
   v3 (::after, ::before, boot overlay, kunci — bukan hanya ::after),
   ujung keyframes flicker 0%/100% = opacity 1, boot overlay tanpa
   inline style dan berpenjaga ganda (tidak dibuat dua kali).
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
/* Alpha-over-background (model yang sama dengan audit-052 dan
   ~/workspace/pixel-v2-evidence/contrast-pixel-v2.mjs): warna
   rgba(x, a) di atas latar buram = a*fg + (1-a)*bg, dibulatkan. */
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
  const themeNames = ['', 'theme-indigo', 'theme-pink', 'theme-pixel'];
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

test('tema-pixel (1): empat tema tersedia dan Pixel sesudah Pink dengan swatch kotak', () => {
  const themeBtns = indexHtml.match(/<button[^>]*data-theme-btn[^>]*>/g);
  assert.ok(themeBtns, 'tombol tema tidak ditemukan');
  assert.equal(themeBtns.length, 4, `harus ada 4 tombol tema, ketemu ${themeBtns.length}`);
  const order = themeBtns.map((b) => b.match(/data-theme-btn="([^"]*)"/)[1]);
  assert.deepEqual(order, ['', 'theme-indigo', 'theme-pink', 'theme-pixel']);
  const pixelBtn = themeBtns[3];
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
  assert.match(stylesHtml, /\.theme-pixel \.brand-mark \{[\s\S]*?background: #9bbc0f !important;/);
  // CSS swatch kotak catur Game Boy ada di styles.html.
  assert.match(stylesHtml, /\[data-theme-btn="theme-pixel"\] \.theme-swatch \{/);
  assert.match(stylesHtml, /background-size: 8px 8px;/);
});

test('tema-pixel (2+3): setTheme() mengaktifkan Pixel, persist, lalu pindah tema me-remove-nya', () => {
  // Sumber wajib me-remove theme-pixel secara eksplisit — kalau tidak,
  // tema Pixel menempel saat pindah ke tema lain.
  assert.match(uiShellJs, /rootCls\.remove\('theme-indigo', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel', 'theme-mission'\)/);
  const { sandbox, classSet, store, buttons } = makeThemeSandbox();
  const byName = (name) => buttons.find((b) => b.getAttribute('data-theme-btn') === name);

  sandbox.setTheme('theme-pixel');
  assert.equal(classSet.has('theme-pixel'), true, 'class theme-pixel harus ada di documentElement');
  assert.equal(store.get('theme'), 'theme-pixel', 'localStorage theme harus theme-pixel');
  assert.equal(byName('theme-pixel').getAttribute('aria-pressed'), 'true');
  assert.equal(byName('theme-pixel').classList.contains('active-theme'), true);
  for (const name of ['', 'theme-indigo', 'theme-pink']) {
    assert.equal(byName(name).getAttribute('aria-pressed'), 'false', `tombol ${name || 'default'} harus aria-pressed=false`);
    assert.equal(byName(name).classList.contains('active-theme'), false);
  }

  // Pindah ke Indigo: Pixel hilang, Indigo aktif, persist berubah.
  sandbox.setTheme('theme-indigo');
  assert.equal(classSet.has('theme-pixel'), false, 'class theme-pixel harus hilang setelah pindah tema');
  assert.equal(classSet.has('theme-indigo'), true);
  assert.equal(store.get('theme'), 'theme-indigo');
  assert.equal(byName('theme-pixel').getAttribute('aria-pressed'), 'false');
  assert.equal(byName('theme-pixel').classList.contains('active-theme'), false);
  assert.equal(byName('theme-indigo').getAttribute('aria-pressed'), 'true');

  // Kembali ke Default (string kosong = Forest v3.20.34): tidak ada
  // class tema tersisa.
  sandbox.setTheme('');
  for (const name of ['theme-indigo', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel', 'theme-mission']) {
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
  // v2 — font badan kedua VT323 (self-hosted, OFL 1.1, lazy via
  // @font-face): file + ukuran + hash ter-pin, sama ketatnya dengan
  // Press Start 2P di atas.
  const vt323Path = 'web/pixel/vt323-latin-400-normal.woff2';
  assert.ok(fs.existsSync(vt323Path), `${vt323Path} tidak ada`);
  const vt323Buf = fs.readFileSync(vt323Path);
  assert.equal(vt323Buf.subarray(0, 4).toString('ascii'), 'wOF2', 'magic bytes VT323 harus wOF2');
  assert.equal(vt323Buf.length, 17668, `ukuran VT323 harus 17.668 byte, ketemu ${vt323Buf.length}`);
  const vt323Sha256 = crypto.createHash('sha256').update(vt323Buf).digest('hex');
  assert.equal(vt323Sha256, 'dc6a870a116251f87186b5a787702fc7bf6939f2126f66ca82e0a7142a6ba9f6',
    'sha256 VT323 tidak cocok dengan pin di web/pixel/pixel.css');
  const oflVt323Txt = fs.readFileSync('web/pixel/OFL-VT323.txt', 'utf8');
  assert.match(oflVt323Txt, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(oflVt323Txt, /VT323/);
  assert.match(oflVt323Txt, /The VT323 Project Authors/);
  assert.match(pixelCss, /SIL Open Font License 1\.1/);
  assert.match(pixelCss, /OFL-VT323\.txt/);
  // pixel.css: DUA @font-face (v2 menambah VT323) — Press Start 2P 400
  // + VT323 400, keduanya swap + src lokal.
  // (Komentar header menyebut "@font-face" sekali — hitung yang
  // diikuti kurung kurawal saja.)
  assert.equal((pixelCss.match(/@font-face\s*\{/g) || []).length, 2, 'pixel.css harus berisi tepat 2 @font-face');
  assert.match(pixelCss, /font-family: 'Press Start 2P';/);
  assert.match(pixelCss, /font-family: 'VT323';/);
  assert.match(pixelCss, /font-weight: 400;/);
  assert.match(pixelCss, /font-display: swap;/);
  assert.match(pixelCss, /src: url\('\.\/press-start-2p-latin-400-normal\.woff2'\) format\('woff2'\);/);
  assert.match(pixelCss, /src: url\('\.\/vt323-latin-400-normal\.woff2'\) format\('woff2'\);/);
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

test('tema-pixel (6): 5 tema lama tidak berubah (snapshot var) — :root kini Forest, Indigo pindah ke .theme-indigo', () => {
  const expected = {
    // Sprint 1 UX (v3.20.34): :root = Forest (default baru).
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
    }
  };
  const rootBlock = stylesHtml.match(/:root \{([\s\S]*?)\}/);
  assert.ok(rootBlock, 'blok :root tidak ditemukan');
  assert.deepEqual(themeVars(rootBlock[1], ':root'), expected[':root']);
  for (const name of ['theme-indigo', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald']) {
    assert.deepEqual(themeVars(lightThemeBlock(name), name), expected[name]);
  }
  // Varian gelap 5 tema lama: ink tidak berubah.
  const darkInk = { 'theme-indigo': '#a5b4fc', 'theme-pink': '#f472b6', 'theme-violet': '#c4b5fd', 'theme-blue': '#93c5fd', 'theme-emerald': '#6ee7b7' };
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

test('tema-pixel (8): LOCK v2 — bezel konsol, HUD, quest log, dialog box, boot screen + kontras strip hero', () => {
  // v2.2 — bezel konsol: bingkai 4px di sekeliling view utama.
  assert.match(stylesHtml, /\.theme-pixel #mainContent > div \{\s*border: 4px solid var\(--px-ink\);/);
  // v2.2 — scanlines: overlay fixed seluruh viewport, z 95 (di atas
  // konten, di bawah loader/modal), pointer-events none.
  assert.match(stylesHtml, /html\.theme-pixel::after \{\s*content: "";\s*position: fixed;\s*inset: 0;\s*z-index: 95;\s*pointer-events: none;\s*background-image: repeating-linear-gradient\(0deg, var\(--px-scan\) 0 1px, transparent 1px 3px\);/);
  // v2.2 — token dekorasi v2 (terang + gelap DMG backlight).
  assert.match(stylesHtml, /--px-ink: #0f380f;/);
  assert.match(stylesHtml, /--px-ink: #9bbc0f;/);
  // v2.5 — runway = HP bar (garis segmen + tab "HP"), budget = XP bar
  // (garis segmen + tab "XP" + track progressbar ber-tick).
  assert.match(stylesHtml, /\.theme-pixel #cashflowRunwayStrip > div::after \{\s*content: "HP";/);
  assert.match(stylesHtml, /\.theme-pixel #budgetStrip > button::after \{\s*content: "XP";/);
  assert.match(stylesHtml, /\.theme-pixel \[role="progressbar"\] \{\s*height: 12px;/);
  // v2.5 — transaksi = quest log (border 3px + penanda "▶"), empty
  // state "NO DATA".
  assert.match(stylesHtml, /\.theme-pixel #dashRecentList > div:not\(\.py-8\),[\s\S]*?border: 3px solid var\(--px-ink\);/);
  assert.match(stylesHtml, /#dashRecentList > div:not\(\.py-8\)::before,[\s\S]*?content: "▶";/);
  assert.match(stylesHtml, /content: "NO DATA";/);
  // v2.6 — modal SweetAlert2 = dialog box (border 4px, judul PS2P 12px).
  assert.match(stylesHtml, /\.theme-pixel \.swal2-popup \{\s*border-width: 4px !important;/);
  assert.match(stylesHtml, /\.theme-pixel \.swal2-title \{\s*font-family: 'Press Start 2P'[^;]*;\s*font-size: 12px !important;/);
  // v2.6 — layar kunci + login = boot screen cartridge.
  assert.match(stylesHtml, /\.theme-pixel #mkPinLockOverlay::before \{\s*content: "MYKEUGUECH";/);
  assert.match(stylesHtml, /\.theme-pixel #mkPinLockOverlay::after \{\s*content: "▶ PRESS START";/);
  assert.match(stylesHtml, /\.theme-pixel div:has\(> #mkAuthForm\)::before \{\s*content: "▶ PRESS START";/);
  assert.match(stylesHtml, /\.theme-pixel div:has\(> #mkAuthForm\)::after \{\s*content: "INSERT COIN";/);
  // v2 tidak menambah inline style/script: styles.html tetap berisi
  // tepat 4 tag <script> lama (Tailwind CDN + tailwind.config inline
  // + SweetAlert2 + Phosphor — semuanya sudah ada sebelum v2, dicek
  // ke induk 06129f9); pixel.css tidak punya <script> sama sekali;
  // tidak ada atribut style="..." di kedua file.
  assert.equal((stylesHtml.match(/<script/g) || []).length, 4, 'styles.html harus tetap 4 tag <script> lama — v2 tidak boleh menambah script');
  assert.match(stylesHtml, /<script src="https:\/\/cdn\.tailwindcss\.com"/);
  assert.match(stylesHtml, /<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/sweetalert2@11\.14\.5\/dist\/sweetalert2\.all\.min\.js"/);
  assert.match(stylesHtml, /<script src="https:\/\/unpkg\.com\/@phosphor-icons\/web@2\.1\.1"/);
  assert.doesNotMatch(pixelCss, /<script/i);
  assert.doesNotMatch(stylesHtml, /<[^>]*\sstyle\s*=/);
  assert.doesNotMatch(pixelCss, /style\s*=/);
  // Kontras strip hero v2 (nilai terukur
  // ~/workspace/pixel-v2-evidence/contrast-pixel-v2.json, dihitung
  // ulang di sini dari warna asalnya dengan model blend audit-052):
  // alas strip .mk-hero-strip = rgba(2, 6, 23, 0.25) di atas ujung
  // gradien #244a24; sel = white/15 dan white/10 di atas alas itu.
  assert.match(stylesHtml, /\.mk-hero-strip \{\s*background: rgba\(2, 6, 23, 0\.25\);/);
  const stripBase = blendHex('#020617', '#244a24', 0.25);
  assert.equal(stripBase, '#1c3921');
  const cellA = blendHex('#ffffff', stripBase, 0.15);
  const cellB = blendHex('#ffffff', stripBase, 0.10);
  assert.equal(cellA, '#3e5742');
  assert.equal(cellB, '#334d37');
  const approx = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.05,
    `kontras ${actual.toFixed(2)} diharapkan ~${expected}`);
  approx(contrast('#ffffff', stripBase), 12.68);
  approx(contrast('#a7f3d0', cellA), 6.19);
  approx(contrast('#fecdd3', cellA), 5.62);
  approx(contrast('#a7f3d0', cellB), 7.25);
  approx(contrast('#fecdd3', cellB), 6.59);
  // Pasangan strip terburuk (rose-200 vs sel white/15, 5,62:1) tetap
  // di atas ambang AA 4,5:1 — sama seperti semua pasangan strip.
  for (const [fg, bg, label] of [
    ['#ffffff', stripBase, 'saldo putih vs alas strip'],
    ['#a7f3d0', cellA, 'cash-in vs sel white/15'],
    ['#fecdd3', cellA, 'cash-out vs sel white/15'],
    ['#a7f3d0', cellB, 'cash-in vs sel white/10'],
    ['#fecdd3', cellB, 'cash-out vs sel white/10']
  ]) {
    assert.ok(contrast(fg, bg) >= 4.5, `${label}: ${contrast(fg, bg).toFixed(2)}:1 < 4,5:1`);
  }
});

test('tema-pixel (9): LOCK v3 — CRT TOTAL: scanlines tebal, vignette, flicker, boot, glow, kunci dari garis', () => {
  const uiFeatAccountJs = fs.readFileSync('web/ui-feat-account.js', 'utf8');
  // v3.1 — scanlines TEBAL: garis 2px tiap 4px (v2: 1px tiap 3px),
  // alpha naik (terang 0,08, gelap 0,09). Aturan v2 (z-95,
  // pointer-events none, blok ::after lengkap) TIDAK diubah — v3
  // hanya menimpa background-image-nya lewat aturan terpisah yang
  // posisinya lebih akhir; tes 8 tetap mengunci blok v2 itu.
  // Token --px-scan hanya dipakai scanlines, jadi redeclarasi v3
  // tidak mengubah elemen lain.
  assert.match(stylesHtml, /html\.theme-pixel::after \{\s*background-image: repeating-linear-gradient\(0deg, var\(--px-scan\) 0 2px, transparent 2px 4px\);/);
  assert.match(stylesHtml, /--px-scan: rgba\(15, 56, 15, 0\.08\);/);
  assert.match(stylesHtml, /--px-scan: rgba\(155, 188, 15, 0\.09\);/);
  // v3.1 — vignette CRT: ::before (z-94, di bawah scanlines), radial
  // elips transparan 55% lalu menggelap ke tepi, pointer-events none.
  assert.match(stylesHtml, /html\.theme-pixel::before \{\s*content: "";\s*position: fixed;\s*inset: 0;\s*z-index: 94;\s*pointer-events: none;\s*background: radial-gradient\(ellipse at center, transparent 55%, var\(--px-vig\) 100%\);/);
  assert.match(stylesHtml, /--px-vig: rgba\(0, 0, 0, 0\.12\);/);
  assert.match(stylesHtml, /--px-vig: rgba\(0, 0, 0, 0\.2\);/);
  // v3.2 — flicker HALUS: keyframes ada, opacity terendah 0,93
  // (amplitudo ≤ 7%), durasi 4,5 dtk (0,22 Hz — bukan strobo),
  // diterapkan ke scanlines hanya di no-preference; blok reduce
  // mematikan animasi ::after/::before.
  assert.match(stylesHtml, /@keyframes mk-px-flicker \{[\s\S]*?50% \{ opacity: 0\.93; \}/);
  // Penguatan pekerja 2: amplitudo dikunci DUA arah — ujung siklus
  // harus kembali ke opacity 1 (bukan hanya titik tengah 0,93).
  assert.match(stylesHtml, /@keyframes mk-px-flicker \{\s*0% \{ opacity: 1; \}/);
  assert.match(stylesHtml, /@keyframes mk-px-flicker \{[\s\S]*?100% \{ opacity: 1; \}/);
  assert.match(stylesHtml, /@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?html\.theme-pixel::after \{[\s\S]*?animation: mk-px-flicker 4\.5s ease-in-out infinite alternate;/);
  assert.match(stylesHtml, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?html\.theme-pixel::after,[\s\S]*?animation: none !important;/);
  // Penguatan pekerja 2: tes 9 pekerja 1 hanya mengunci ::after di
  // blok reduce. Daftar selektor reduce WAJIB memuat ketiganya juga —
  // ::before (vignette), #mkPxBootOverlay, dan #mkPinLockOverlay.
  // Yang terakhir paling penting: animasi kunci (mk-px-crt-on) murni
  // CSS dan TIDAK digate JS bila reduce — bila lepas dari daftar ini,
  // layar kunci tetap "menyala" walau pengguna minta tanpa gerakan.
  assert.match(stylesHtml, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?html\.theme-pixel::before,[\s\S]*?animation: none !important;/);
  assert.match(stylesHtml, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?html\.theme-pixel #mkPxBootOverlay,[\s\S]*?animation: none !important;/);
  assert.match(stylesHtml, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.theme-pixel #mkPinLockOverlay \{[\s\S]*?animation: none !important;/);
  // v3.4 — boot screen: overlay dibuat JS di ui-shell.js (bukan inline
  // script — styles.html tetap 4 tag <script> seperti dikunci tes 8),
  // id mkPxBootOverlay, z-1050 (di atas login z-1000, di bawah Swal
  // z-1060), animasi menyala dari garis, auto-hapus ≤ 1,9 dtk,
  // aksi pertama menutupnya tanpa ditelan, hanya bila tema Pixel aktif,
  // TIDAK dibuat bila prefers-reduced-motion: reduce; dibuat dengan
  // createElement + textContent (tanpa innerHTML — tanpa injeksi).
  assert.match(uiShellJs, /const PX_BOOT_MS = 1900;/);
  assert.match(uiShellJs, /function showPixelBootScreen\(\) \{/);
  assert.match(uiShellJs, /if \(!document\.documentElement\.classList\.contains\('theme-pixel'\)\) return;/);
  assert.match(uiShellJs, /matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches/);
  assert.match(uiShellJs, /ov\.id = 'mkPxBootOverlay';/);
  assert.match(uiShellJs, /ov\.setAttribute\('aria-hidden', 'true'\);/);
  assert.match(uiShellJs, /title\.textContent = 'MYKEUGUECH';/);
  assert.match(uiShellJs, /start\.textContent = '▶ PRESS START';/);
  assert.match(uiShellJs, /document\.addEventListener\('pointerdown', dismiss, \{ once: true \}\);/);
  assert.match(uiShellJs, /document\.addEventListener\('keydown', dismiss, \{ once: true \}\);/);
  assert.doesNotMatch(uiShellJs, /ov\.addEventListener\('pointerdown', dismiss/);
  assert.match(uiShellJs, /setTimeout\(dismiss, PX_BOOT_MS\);/);
  assert.match(stylesHtml, /html\.theme-pixel #mkPxBootOverlay \{[\s\S]*?pointer-events: none;/);
  assert.match(stylesHtml, /html\.theme-pixel #mkPxBootOverlay \.mk-px-boot-title \{\s*animation: mk-px-boot-title-in 360ms steps\(5, end\) 300ms both;/);
  assert.match(uiShellJs, /ov\.parentNode\) ov\.parentNode\.removeChild\(ov\);/);
  assert.doesNotMatch(uiShellJs, /showPixelBootScreen[\s\S]{0,2000}innerHTML/);
  // Penguatan pekerja 2: boot overlay TANPA inline style (semua gaya
  // dari class CSS di styles.html) dan TIDAK dibuat dua kali — penjaga
  // getElementById mengembalikan dini bila overlay sudah ada.
  assert.doesNotMatch(uiShellJs, /showPixelBootScreen[\s\S]{0,2000}\.style\b/);
  assert.doesNotMatch(uiShellJs, /showPixelBootScreen[\s\S]{0,2000}setAttribute\('style'/);
  assert.match(uiShellJs, /if \(document\.getElementById\('mkPxBootOverlay'\)\) return;/);
  // Sprint 1 UX (v3.20.34): migrasi preferensi tema lama berjalan
  // SEBELUM setTheme pertama — pengguna lama (theme '') tetap Indigo.
  assert.match(uiShellJs, /migrateLegacyThemePreference\(\);\s*setTheme\(localStorage\.getItem\('theme'\) \|\| ''\);\s*showPixelBootScreen\(\);/);
  assert.match(stylesHtml, /html\.theme-pixel #mkPxBootOverlay \{[\s\S]*?z-index: 1050;/);
  assert.match(stylesHtml, /html\.theme-pixel #mkPxBootOverlay \{[\s\S]*?animation: mk-px-crt-on 380ms steps\(6, end\) both;/);
  assert.match(stylesHtml, /@keyframes mk-px-crt-on \{\s*from \{ clip-path: inset\(49\.5% 0 49\.5% 0\); \}\s*to \{ clip-path: inset\(0 0 0 0\); \}/);
  assert.match(stylesHtml, /html\.theme-pixel #mkPxBootOverlay \.mk-px-boot-title \{[\s\S]*?font-family: 'Press Start 2P'/);
  assert.match(stylesHtml, /html\.theme-pixel #mkPxBootOverlay \.mk-px-boot-start \{[\s\S]*?font-family: 'Press Start 2P'/);
  // v3.3 — phosphor glow di angka hero (token sadar tema), chromatic
  // aberration 1px HANYA di judul besar (#dashTitle + judul boot +
  // MYKEUGUECH kunci) — angka hero TIDAK kena split RGB (aturannya
  // hanya memakai --px-phos), badan teks tidak disentuh.
  assert.match(stylesHtml, /--px-phos: rgba\(48, 98, 48, 0\.45\);/);
  assert.match(stylesHtml, /--px-phos: rgba\(155, 188, 15, 0\.55\);/);
  assert.match(stylesHtml, /\.theme-pixel #dash-total-aset,[\s\S]*?\.theme-pixel #dash-cash-out \{\s*text-shadow: 0 0 10px var\(--px-phos\), 0 0 2px var\(--px-phos\);/);
  const heroRule = stylesHtml.match(/\.theme-pixel #dash-total-aset,[\s\S]*?\}/)[0];
  assert.doesNotMatch(heroRule, /--px-ab-/);
  assert.match(stylesHtml, /\.theme-pixel #dashTitle,[\s\S]*?text-shadow:\s*1px 0 0 var\(--px-ab-r\),\s*-1px 0 0 var\(--px-ab-b\),\s*0 0 10px var\(--px-phos\);/);
  assert.match(stylesHtml, /--px-ab-r: rgba\(255, 0, 60, 0\.35\);/);
  assert.match(stylesHtml, /--px-ab-b: rgba\(0, 180, 255, 0\.35\);/);
  // v3.5 — layar kunci menyala dari garis, CSS-only: animasi masuk di
  // #mkPinLockOverlay. Hook showPinLockOverlay() di ui-feat-account.js
  // TIDAK diubah (alur PIN utuh — tidak ada sentuhan logika kunci di
  // diff v3; yang diuji di sini hanya keberadaan hook + animasi CSS).
  assert.match(stylesHtml, /\.theme-pixel #mkPinLockOverlay \{\s*animation: mk-px-crt-on 380ms steps\(6, end\) both;/);
  assert.match(uiFeatAccountJs, /function showPinLockOverlay\(\) \{/);
  assert.match(uiFeatAccountJs, /ov\.id = 'mkPinLockOverlay';/);
  // Kontras di bawah vignette + scanline (model blend audit-052):
  // vignette = hitam pekat dengan alpha A(d) = A * clamp((d-0,55)/0,45)
  // dengan d = jarak elips ternormalisasi dari pusat layar (d=1 di
  // tepi). Terburuk realistis: teks sidebar di tepi kiri (d=1, A
  // penuh) dan teks bottom-nav di tengah bawah 360x800 (d=0,98).
  // Scanline terburuk: satu piksel teks putih tepat di bawah garis
  // (fg = blend warna garis 8%/9% ke putih).
  const vigAlpha = (d, maxA) => maxA * Math.min(1, Math.max(0, (d - 0.55) / 0.45));
  const approx = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.05,
    `kontras ${actual.toFixed(2)} diharapkan ~${expected}`);
  // Terang: sidebar slate-600 #475569 di atas kertas #f6f8ea yang
  // digelapkan vignette penuh (A=0,12) di tepi kiri. (Awalnya 0,14:
  // pasangan kanvas terburuk hanya 4,59:1 — masih lolos tapi margin
  // tipis; vignette terang diturunkan ke 0,12 demi margin sehat.)
  const sideBgLight = blendHex('#000000', '#f6f8ea', vigAlpha(1, 0.12));
  approx(contrast('#475569', sideBgLight), 5.35);
  assert.ok(contrast('#475569', sideBgLight) >= 4.5, 'sidebar terang di bawah vignette penuh harus >= 4,5:1');
  // Terang: bottom-nav slate-600 di atas putih yang digelapkan
  // vignette tengah-bawah (d=0,98 → A=0,115).
  const navBgLight = blendHex('#000000', '#ffffff', vigAlpha(0.98, 0.12));
  approx(contrast('#475569', navBgLight), 5.85);
  assert.ok(contrast('#475569', navBgLight) >= 4.5, 'bottom-nav terang di bawah vignette harus >= 4,5:1');
  // Gelap: sidebar slate-400 #94a3b8 di atas kartu #121a10 yang
  // digelapkan vignette penuh (A=0,20) — teks terang di atas latar
  // yang makin gelap: kontras justru naik.
  const sideBgDark = blendHex('#000000', '#121a10', vigAlpha(1, 0.20));
  assert.ok(contrast('#94a3b8', sideBgDark) >= 4.5, 'sidebar gelap di bawah vignette penuh harus >= 4,5:1');
  // Hero: piksel angka putih paling gelap di bawah garis scanline.
  const heroFgLight = blendHex('#0f380f', '#ffffff', 0.08);
  approx(contrast(heroFgLight, '#306230'), 6.22);
  assert.ok(contrast(heroFgLight, '#306230') >= 4.5, 'angka hero terang di bawah scanline harus >= 4,5:1');
  const heroFgDark = blendHex('#9bbc0f', '#ffffff', 0.09);
  assert.ok(contrast(heroFgDark, '#306230') >= 4.5, 'angka hero gelap di bawah scanline harus >= 4,5:1');
  // Teks sekunder terang di atas kanvas yang digelapkan vignette
  // penuh (teks gelap di atas latar terang = kasus terburuk vignette).
  const canvasLight = blendHex('#000000', '#e7edcf', vigAlpha(1, 0.12));
  approx(contrast('#475569', canvasLight), 4.81);
  assert.ok(contrast('#475569', canvasLight) >= 4.5, 'teks sekunder terang di atas kanvas tepi harus >= 4,5:1');
  // Posisi teks realistis (16px dari tepi, viewport 360px → d=0,911):
  // margin lebih longgar lagi (5,07:1).
  const canvasReal = blendHex('#000000', '#e7edcf', vigAlpha(0.911, 0.12));
  approx(contrast('#475569', canvasReal), 5.07);
});
