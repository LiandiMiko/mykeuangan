/* tests/tema-mission.test.js — Tema Mission Control untuk MyKeuGuech.
   (1) tombol theme-mission ada di palet, ke-7 sesudah Pixel, swatch
   kotak radar; (2) setTheme() menambah class + persist localStorage +
   aria-pressed benar; (3) 13 kunci i18n baru ID+EN (nilai ter-pin);
   (4) file font ada + magic bytes wOF2 + ukuran/hash ter-pin + SRI
   jangkar + wiring fetch-vendors/build; (5) rasio kontras palet
   >= 4,5:1 (WCAG AA) — 91 pasangan spec ter-pin (toleransi 0,05),
   terburuk L13 4,59:1; (6) 5 tema lama + Pixel tidak berubah
   (snapshot var); (7) wiring build + palet Chart.js hanya bila
   theme-mission aktif + --mc-used/--mc-fuel dari template + tanpa
   URL Google Fonts; (8) tanpa overlay pemblokir / boot screen,
   tanpa backdrop-filter/filter aktif, tanpa position: fixed;
   (9) LOCK struktural + LOCK 360px (mobile-first).
   Penyimpangan dari spec (D1–D10) dicatat di header blok CSS
   src/styles.html + PR + audit-059 — tes ini mengunci yang
   diimplementasikan, bukan yang disimpang: cincin orbit memakai
   --mc-used, gauge memakai --mc-fuel + [data-mc-runway], tidak ada
   teks status ::before, tidak ada countdown T-N HARI, kalender
   tetap grid 7 kolom, judul PIN tidak diganti JS.
   Semua fixture ada di dalam repo (baca source); tidak ada file di
   luar repo. Tes lolos di TZ=Asia/Jakarta dan TZ=UTC (tidak ada
   logika tanggal host). */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');

const stylesHtml = fs.readFileSync('src/styles.html', 'utf8');
const indexHtml = fs.readFileSync('src/Index.html', 'utf8');
const uiShellJs = fs.readFileSync('web/ui-shell.js', 'utf8');
const buildMjs = fs.readFileSync('build.mjs', 'utf8');
const fetchVendorsMjs = fs.readFileSync('scripts/fetch-vendors.mjs', 'utf8');
const missionCss = fs.readFileSync('web/mission/mission.css', 'utf8');
const oflTxt = fs.readFileSync('web/mission/OFL.txt', 'utf8');
const oflJetBrainsTxt = fs.readFileSync('web/mission/OFL-JetBrainsMono.txt', 'utf8');
const uiDashboardJs = fs.readFileSync('web/ui-dashboard.js', 'utf8');
const uiRecurringJs = fs.readFileSync('web/ui-feat-recurring.js', 'utf8');
const uiChartsJs = fs.readFileSync('web/ui-feat-charts.js', 'utf8');
const deleteHtml = fs.readFileSync('web/delete-account.html', 'utf8');

/* Blok .theme-mission utuh (token line 250 s.d. akhir blok reduce,
   tepat sebelum aturan dasar `html, body`): dipakai asersi "tidak
   ada X di tema ini" supaya kata yang sama di tema Pixel (mis. boot
   screen cartridge) tidak ikut tertangkap. */
const missionStart = stylesHtml.indexOf('TEMA MISSION CONTROL — TOKEN PALET');
assert.ok(missionStart >= 0, 'blok tema Mission tidak ditemukan di styles.html');
const missionEnd = stylesHtml.indexOf('\n  html,\n  body {', missionStart);
assert.ok(missionEnd > missionStart, 'akhir blok tema Mission tidak ditemukan');
const missionBlock = stylesHtml.slice(missionStart, missionEnd);
assert.ok(missionBlock.length > 40000, `blok tema Mission terlalu pendek: ${missionBlock.length} karakter`);
assert.ok(missionBlock.includes('@media (prefers-reduced-motion: reduce)'), 'blok tema Mission harus memuat blok reduce');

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
  const themeNames = ['', 'theme-indigo', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel', 'theme-mission'];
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

/* Kamus i18n — pola yang sama dengan
   tests/wave6c-ui-copy-consistency.test.js (eksekusi <script> di vm). */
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

test('tema-mission (1): tombol Mission ada di palet, ke-8 sesudah Pixel, swatch kotak radar', () => {
  const themeBtns = indexHtml.match(/<button[^>]*data-theme-btn[^>]*>/g);
  assert.ok(themeBtns, 'tombol tema tidak ditemukan');
  assert.equal(themeBtns.length, 8, `harus ada 8 tombol tema, ketemu ${themeBtns.length}`);
  const order = themeBtns.map((b) => b.match(/data-theme-btn="([^"]*)"/)[1]);
  assert.deepEqual(order, ['', 'theme-indigo', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel', 'theme-mission']);
  const missionBtn = themeBtns[7];
  assert.match(missionBtn, /data-action="setTheme"/);
  assert.match(missionBtn, /data-args='\["theme-mission"\]'/);
  assert.match(missionBtn, /aria-label="Tema warna Mission Control"/);
  assert.match(missionBtn, /title="Mission Control"/);
  assert.match(missionBtn, /aria-pressed="false"/);
  // Label/tipe lewat kamus (di-rewrite applier i18n saat ganti bahasa).
  assert.match(missionBtn, /data-i18n-aria-label="theme\.mission_label"/);
  assert.match(missionBtn, /data-i18n-title="theme\.mission_title"/);
  // Swatch Mission: KOTAK (bukan rounded-full) navy + radar — titik
  // cyan + cincin radar di atas navy; ::after = sapuan radar.
  assert.match(stylesHtml, /\[data-theme-btn="theme-mission"\] \.theme-swatch \{\s*position: relative;\s*border-radius: 0;\s*border: 2px solid #22D3EE;\s*background-color: #050B14;/);
  assert.match(stylesHtml, /\[data-theme-btn="theme-mission"\] \.theme-swatch::after \{\s*content: "";\s*position: absolute;\s*inset: 0;\s*background: conic-gradient\(from 0deg, rgba\(34, 211, 238, 0\.55\) 0deg, transparent 90deg\);/);
});

test('tema-mission (2): setTheme() menambah theme-mission + persist + aria-pressed; pindah tema me-remove', () => {
  assert.match(uiShellJs, /rootCls\.remove\('theme-indigo', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel', 'theme-mission'\)/);
  const { sandbox, classSet, store, buttons } = makeThemeSandbox();
  const byName = (name) => buttons.find((b) => b.getAttribute('data-theme-btn') === name);
  sandbox.setTheme('theme-mission');
  assert.equal(classSet.has('theme-mission'), true, 'class theme-mission harus ada di documentElement');
  assert.equal(store.get('theme'), 'theme-mission', 'localStorage theme harus theme-mission');
  assert.equal(byName('theme-mission').getAttribute('aria-pressed'), 'true');
  assert.equal(byName('theme-mission').classList.contains('active-theme'), true);
  // Tema lain tidak ikut aktif.
  for (const name of ['theme-indigo', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel']) {
    assert.equal(classSet.has(name), false, `class ${name} tidak boleh ikut aktif`);
    assert.equal(byName(name).getAttribute('aria-pressed'), 'false');
  }
  // Pindah ke tema lain: theme-mission hilang, aria-pressed kembali false.
  sandbox.setTheme('theme-pixel');
  assert.equal(classSet.has('theme-mission'), false, 'class theme-mission harus hilang setelah pindah tema');
  assert.equal(byName('theme-mission').getAttribute('aria-pressed'), 'false');
  assert.equal(byName('theme-mission').classList.contains('active-theme'), false);
  assert.equal(classSet.has('theme-pixel'), true);
  // Kembali ke default: tidak ada class tema yang tersisa.
  sandbox.setTheme('');
  assert.equal(classSet.has('theme-mission'), false);
  assert.equal(classSet.has('theme-pixel'), false);
});

test('tema-mission (3): 13 kunci i18n baru ada ID+EN dengan nilai ter-pin', () => {
  const i18n = loadI18nDictionary();
  const expected = {
    'theme.mission': ['Mission Control', 'Mission Control'],
    'theme.mission_label': ['Tema warna Mission Control', 'Mission Control color theme'],
    'theme.mission_title': ['Mission Control', 'Mission Control'],
    'dash.mission_status': ['SYS.ONLINE — MISSION CONTROL', 'SYS.ONLINE — MISSION CONTROL'],
    'dash.fuel_title': ['FUEL RESERVE', 'FUEL RESERVE'],
    'dash.orbit_title': ['ORBIT BUDGET', 'ORBIT BUDGET'],
    'dash.launch_title': ['JADWAL PELUNCURAN', 'LAUNCH SCHEDULE'],
    'dash.t_minus': ['T-{n}', 'T-{n}'],
    'dash.t_today': ['T-0 HARI INI', 'T-0 TODAY'],
    'dash.t_overdue': ['LEWAT {n} HARI', '{n} DAYS OVERDUE'],
    'dash.orbit_used': ['TERPAKAI', 'USED'],
    'dash.over_budget': ['OVER BUDGET', 'OVER BUDGET'],
    'pin.console_title': ['AKSES KONSOL', 'CONSOLE ACCESS']
  };
  for (const [key, [id, en]] of Object.entries(expected)) {
    assert.equal(i18n.id[key], id, `kunci ID ${key} harus "${id}"`);
    assert.equal(i18n.en[key], en, `kunci EN ${key} harus "${en}"`);
  }
  // Tidak ada string Indonesia baru yang di-hardcode di luar kamus
  // untuk label tema ini (judul PIN "AKSES KONSOL" hanya ada di kamus).
  assert.doesNotMatch(uiShellJs, /AKSES KONSOL/);
});

test('tema-mission (4): font Orbitron + JetBrains Mono ada + wOF2 + ukuran/hash ter-pin + SRI + OFL', () => {
  const fonts = [
    ['web/mission/orbitron-latin-700-normal.woff2', 6528, 'ee6acc5ad5349018f9ca71fab8118144160e110838931874150a1ac3f97db38d', 'pY52HSKgNh9dFNj5JxhH1QVqGxPu3y1IKFsboBCGnnKGyxHQ9QAiooArxu6KAIbZ'],
    ['web/mission/orbitron-latin-900-normal.woff2', 6400, 'ce87e6a1b1955bbc7b1d2d1c30fb5b53af5e34edb5b93a33e28068054892ef74', 'MD5yL/aofnJUqpazk5bMf1kAuZ1OlDL5PboDATKPUSe3PBjF3xAxo9+7tgLGdVAQ'],
    ['web/mission/jetbrains-mono-latin-400-normal.woff2', 21168, '14425ba9c695763c1547f48a206b7aa60350a33ae23de09f0407877f3fcd89eb', '/4dCc3INKaFZBsZMku6bd44i8Gr1uXW1GYvdcNjsbHXHh2nGnk9G4RAhHf8hx3GT'],
    ['web/mission/jetbrains-mono-latin-500-normal.woff2', 21832, 'cb182feeed4d798ff6961d3c79f7026279448fca0676438aaecb21f3fc39553a', '3iyOQaeJXnQxIW20oqgpGwfOVKUBAjMsLqvIIwa7iIJ+b/4hcIy0H8MDF8CKlE2b'],
    ['web/mission/jetbrains-mono-latin-700-normal.woff2', 21908, 'd0d4e818808f2a0ba39b2b09d1989366f63494e295f003c7ef436697378507e8', 'mg/pkjNA9eLJVX8ce3tsbQ7963f+mELwy+qc4tkUWzaKsGrpDezHN+XtDMwZMj9A']
  ];
  for (const [file, size, sha256, sha384] of fonts) {
    assert.ok(fs.existsSync(file), `${file} tidak ada`);
    const buf = fs.readFileSync(file);
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'wOF2', `magic bytes ${file} harus wOF2`);
    assert.equal(buf.length, size, `ukuran ${file} harus ${size} byte, ketemu ${buf.length}`);
    assert.equal(crypto.createHash('sha256').update(buf).digest('hex'), sha256, `sha256 ${file} tidak cocok dengan pin`);
    // Hash yang sama ter-pin di scripts/fetch-vendors.mjs (gerbang
    // build memverifikasi hash, bukan hanya keberadaan file).
    assert.ok(fetchVendorsMjs.includes(`'${file}'`) || fetchVendorsMjs.includes(`"${file}"`) || fetchVendorsMjs.includes(file), `fetch-vendors.mjs harus mendaftarkan ${file}`);
    assert.ok(fetchVendorsMjs.includes(sha256), `fetch-vendors.mjs harus mem-pin sha256 ${file}`);
    assert.ok(fetchVendorsMjs.includes(sha384), `fetch-vendors.mjs harus mem-pin sha384 ${file}`);
  }
  assert.match(fetchVendorsMjs, /export const MISSION_FONT_FILES = \[/);
  assert.match(fetchVendorsMjs, /export function verifyMissionFontFiles\(\)/);
  // mission.css: tepat 5 @font-face (Orbitron 700/900 + JetBrains Mono
  // 400/500/700), swap + src lokal, tanpa preload.
  assert.equal((missionCss.match(/@font-face\s*\{/g) || []).length, 5, 'mission.css harus berisi tepat 5 @font-face');
  assert.match(missionCss, /font-family: 'Orbitron';/);
  assert.match(missionCss, /font-family: 'JetBrains Mono';/);
  assert.match(missionCss, /font-display: swap;/);
  assert.match(missionCss, /src: url\('\.\/orbitron-latin-700-normal\.woff2'\) format\('woff2'\);/);
  assert.match(missionCss, /src: url\('\.\/orbitron-latin-900-normal\.woff2'\) format\('woff2'\);/);
  assert.match(missionCss, /src: url\('\.\/jetbrains-mono-latin-400-normal\.woff2'\) format\('woff2'\);/);
  assert.match(missionCss, /src: url\('\.\/jetbrains-mono-latin-500-normal\.woff2'\) format\('woff2'\);/);
  assert.match(missionCss, /src: url\('\.\/jetbrains-mono-latin-700-normal\.woff2'\) format\('woff2'\);/);
  assert.doesNotMatch(stylesHtml, /preload[^>]*mission/);
  assert.doesNotMatch(indexHtml, /preload[^>]*mission/);
  // Lisensi OFL 1.1 + atribusi menyertai font.
  assert.match(oflTxt, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(oflTxt, /Orbitron/);
  assert.match(oflTxt, /The Orbitron Project Authors/);
  assert.match(oflJetBrainsTxt, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(oflJetBrainsTxt, /JetBrains Mono/);
  assert.match(oflJetBrainsTxt, /The JetBrains Mono Project Authors/);
  assert.match(missionCss, /SIL Open Font License 1\.1/);
  assert.match(missionCss, /OFL\.txt/);
  assert.match(missionCss, /OFL-JetBrainsMono\.txt/);
  // Tag jangkar fontsource di styles.html (diganti build menjadi
  // ./vendor/mission/mission.css): SRI sha384 ter-pin + crossorigin.
  const orbitronAnchor = stylesHtml.match(/<link[^>]*href="https:\/\/cdn\.jsdelivr\.net\/npm\/@fontsource\/orbitron@5\.2\.8\/index\.css"[^>]*>/);
  assert.ok(orbitronAnchor, 'jangkar fontsource Orbitron tidak ditemukan');
  assert.match(orbitronAnchor[0], /integrity="sha384-\+9COPhMKoxBc71Ny\/hPrdilbMaw\+ajEHfwkALAuMQVa6Qzi\+3FBe98QEYex2QhX9"/);
  assert.match(orbitronAnchor[0], /crossorigin="anonymous"/);
  const jbAnchor = stylesHtml.match(/<link[^>]*href="https:\/\/cdn\.jsdelivr\.net\/npm\/@fontsource\/jetbrains-mono@5\.2\.8\/index\.css"[^>]*>/);
  assert.ok(jbAnchor, 'jangkar fontsource JetBrains Mono tidak ditemukan');
  assert.match(jbAnchor[0], /integrity="sha384-\+aDSenDTh79o4iTbyqV1a0t7NimPoIJzYQwPxZf88ryw9Q9RgzJimk6jI\+j2DR6q"/);
  assert.match(jbAnchor[0], /crossorigin="anonymous"/);
});

test('tema-mission (5): kontras palet Mission lolos WCAG AA (>= 4,5:1) — 91 pasangan ter-pin', () => {
  const light = themeVars(lightThemeBlock('theme-mission'), 'theme-mission terang');
  assert.deepEqual(light, {
    '--color-brand': '#0E7490',
    '--color-brand-hover': '#155E75',
    '--color-brand-accent': '#0E7490',
    '--color-brand-light': '#CFFAFE',
    '--color-brand-ink': '#0E7490',
    '--color-brand-rgb': '14 116 144'
  });
  const dark = darkThemeBlock('theme-mission');
  const darkVars = themeVars(dark, 'theme-mission gelap');
  assert.deepEqual(darkVars, {
    '--color-brand': '#0E7490',
    '--color-brand-hover': '#155E75',
    '--color-brand-accent': '#22D3EE',
    '--color-brand-light': 'rgba(34, 211, 238, 0.16)',
    '--color-brand-ink': '#67E8F9',
    '--color-brand-rgb': '14 116 144'
  });

  // Angka-angka ini juga tercantum di laporan; tes mengunci nilainya
  // (toleransi 0,05) supaya laporan dan kode tidak hanyut.
  const approx = (actual, expected, id) => assert.ok(Math.abs(actual - expected) < 0.05,
    `kontras ${id}: ${actual.toFixed(2)} diharapkan ~${expected}`);
  // Pasangan [id, fg, bg, nilai spec §4.1/§4.2/§4.4] — 47 sisi gelap
  // (42 + 3 blend brand-light #0F3446 + 2 blend teks hero) + 44 terang.
  const w85 = blendHex('#ffffff', '#071224', 0.85);
  const w80 = blendHex('#ffffff', '#071224', 0.80);
  assert.equal(w85, '#dadbde', 'blend putih 85% di atas navy hero harus #dadbde');
  assert.equal(w80, '#cdd0d3', 'blend putih 80% di atas navy hero harus #cdd0d3');
  const pairs = [
    ['D1', '#E8F1FF', '#050B14', 17.34], ['D2', '#E8F1FF', '#0B1626', 15.95], ['D3', '#E8F1FF', '#101E33', 14.70],
    ['D4', '#E8F1FF', '#0F3446', 11.54], ['D5', '#A9BFD9', '#0B1626', 9.63], ['D6', '#A9BFD9', '#050B14', 10.47],
    ['D7', '#A9BFD9', '#101E33', 8.87], ['D8', '#A9BFD9', '#071224', 9.94], ['D9', '#A9BFD9', '#0F3446', 6.96],
    ['D10', '#8CA3C0', '#0B1626', 7.01], ['D11', '#8CA3C0', '#050B14', 7.62], ['D12', '#8CA3C0', '#101E33', 6.46],
    ['D13', '#22D3EE', '#0B1626', 10.04], ['D14', '#22D3EE', '#050B14', 10.92],
    ['D15', '#67E8F9', '#071224', 12.92], ['D16', '#67E8F9', '#0B1626', 12.52], ['D17', '#67E8F9', '#101E33', 11.54],
    ['D18', '#67E8F9', '#0F3446', 9.05], ['D19', '#2DD4BF', '#0B1626', 9.75], ['D20', '#FBBF24', '#0B1626', 10.87],
    ['D21', '#FBBF24', '#071224', 11.22], ['D22', '#FCD34D', '#0B1626', 12.59], ['D23', '#F87171', '#0B1626', 6.56],
    ['D24', '#FCA5A5', '#0B1626', 9.56], ['D25', '#34D399', '#0B1626', 9.44], ['D26', '#6EE7B7', '#0B1626', 11.91],
    ['D27', '#FFFFFF', '#071224', 18.73], ['D28', '#FFFFFF', '#0A1E33', 16.85], ['D29', '#FFFFFF', '#B91C1C', 6.47],
    ['D30', '#FFFFFF', '#92400E', 7.09], ['D31', '#FFFFFF', '#0E7490', 5.36], ['D32', '#FFFFFF', '#155E75', 7.27],
    ['D33', '#FFFFFF', '#475569', 7.58], ['D34', '#04202E', '#22D3EE', 9.29], ['D35', '#04202E', '#2DD4BF', 9.02],
    ['D36', '#04202E', '#FBBF24', 10.05], ['D37', '#94A3B8', '#0B1626', 7.08], ['D38', '#CBD5E1', '#0B1626', 12.23],
    ['D39', '#A7F3D0', '#071224', 14.61], ['D40', '#FECDD3', '#071224', 13.28],
    ['D41', w85, '#071224', 13.53], ['D42', w80, '#071224', 12.09],
    ['D43', '#A5F3FC', '#083344', 10.74], ['D44', '#FDE68A', '#451A03', 12.03], ['D45', '#FECACA', '#450A0A', 11.16],
    ['D46', '#A7F3D0', '#022C22', 11.81], ['D47', '#A5F3FC', '#164E63', 7.30],
    ['L1', '#0B1B2E', '#E8EEF5', 14.85], ['L2', '#0B1B2E', '#FFFFFF', 17.35], ['L3', '#0B1B2E', '#F4F7FB', 16.15],
    ['L4', '#0B1B2E', '#CFFAFE', 15.50], ['L5', '#33465E', '#FFFFFF', 9.64], ['L6', '#33465E', '#E8EEF5', 8.25],
    ['L7', '#33465E', '#F4F7FB', 8.97], ['L8', '#4A5E75', '#FFFFFF', 6.67], ['L9', '#4A5E75', '#E8EEF5', 5.71],
    ['L10', '#4A5E75', '#F4F7FB', 6.21], ['L11', '#0E7490', '#FFFFFF', 5.36], ['L12', '#0E7490', '#F4F7FB', 4.99],
    ['L13', '#0E7490', '#E8EEF5', 4.59], ['L14', '#0E7490', '#CFFAFE', 4.79], ['L15', '#155E75', '#FFFFFF', 7.27],
    ['L16', '#155E75', '#E8EEF5', 6.22], ['L17', '#0F766E', '#FFFFFF', 5.47], ['L18', '#92400E', '#FFFFFF', 7.09],
    ['L19', '#92400E', '#FEF3C7', 6.37], ['L20', '#78350F', '#FEF3C7', 8.15], ['L21', '#B91C1C', '#FFFFFF', 6.47],
    ['L22', '#B91C1C', '#FEE2E2', 5.30], ['L23', '#047857', '#FFFFFF', 5.48], ['L24', '#047857', '#D1FAE5', 4.84],
    ['L25', '#047857', '#E8EEF5', 4.70], ['L26', '#FFFFFF', '#0E7490', 5.36], ['L27', '#FFFFFF', '#155E75', 7.27],
    ['L28', '#FFFFFF', '#B91C1C', 6.47], ['L29', '#FFFFFF', '#0A1E33', 16.85], ['L30', '#FFFFFF', '#64748B', 4.76],
    ['L31', '#FFFFFF', '#155E75', 7.27], ['L32', '#67E8F9', '#0A1E33', 11.62], ['L33', '#22D3EE', '#0A1E33', 9.32],
    ['L34', '#FBBF24', '#0A1E33', 10.09], ['L35', '#A7F3D0', '#0A1E33', 13.14], ['L36', '#FECDD3', '#0A1E33', 11.94],
    ['L37', '#64748B', '#FFFFFF', 4.76], ['L38', '#475569', '#FFFFFF', 7.58], ['L39', '#475569', '#E8EEF5', 6.49],
    ['L40', '#334155', '#FFFFFF', 10.35], ['L41', '#BE123C', '#FFFFFF', 6.29], ['L42', '#04202E', '#CFFAFE', 14.99],
    ['L43', '#155E75', '#CFFAFE', 6.49], ['L44', '#115E59', '#CCFBF1', 6.73]
  ];
  assert.equal(pairs.length, 91, 'tabel kontras harus 91 pasangan (47 sisi gelap incl. 5 blend + 44 terang)');
  let worst = ['?', 99];
  for (const [id, fg, bg, expected] of pairs) {
    const v = contrast(fg, bg);
    approx(v, expected, id);
    assert.ok(v >= 4.5, `${id} (${fg} di atas ${bg}): ${v.toFixed(2)}:1 < 4,5:1`);
    if (v < worst[1]) worst = [id, v];
  }
  // Terburuk keseluruhan WAJIB L13 4,59:1 — tidak boleh turun.
  assert.equal(worst[0], 'L13', `terburuk harus L13, ketemu ${worst[0]} ${worst[1].toFixed(2)}:1`);
  assert.ok(Math.abs(worst[1] - 4.59) < 0.05, `terburuk harus ~4,59:1, ketemu ${worst[1].toFixed(2)}:1`);
  // Terburuk gelap: D31 putih di atas brand 5,36:1.
  approx(contrast('#FFFFFF', '#0E7490'), 5.36, 'D31');
  // Cincin fokus (§4.4): gelap 13,61:1, terang 4,59:1 (kanvas) / 5,36:1 (kartu).
  approx(contrast('#67E8F9', '#050B14'), 13.61, 'fokus gelap');
  approx(contrast('#0E7490', '#E8EEF5'), 4.59, 'fokus terang/kanvas');
  approx(contrast('#0E7490', '#FFFFFF'), 5.36, 'fokus terang/kartu');
  // Sanity §4.3 — pasangan yang DITOLAK spec (alasan override ada):
  assert.ok(contrast('#64748B', '#E8EEF5') < 4.5, 'sanity: slate-500 di atas kanvas terang memang < 4,5:1 (4,07:1)');
  assert.ok(contrast('#94A3B8', '#FFFFFF') < 4.5, 'sanity: slate-400 di atas kartu putih memang < 4,5:1 (2,56:1)');
  assert.ok(contrast('#FFFFFF', '#0891B2') < 4.5, 'sanity: putih di atas #0891B2 memang < 4,5:1 (3,68:1) — cyan-600 dilarang');
  assert.ok(contrast('#04202E', '#164E63') < 4.5, 'sanity: #04202E di atas #164E63 memang < 4,5:1 (1,84:1)');
  // Override slate (§4.3 + D7) benar-benar ada di CSS dan penggantinya lolos.
  assert.match(missionBlock, /html\.theme-mission:not\(\.dark\) \.text-slate-500 \{\s*color: #475569;\s*\}/);
  assert.match(missionBlock, /html\.theme-mission:not\(\.dark\) \.text-slate-400 \{\s*color: #4A5E75;\s*\}/);
  assert.match(missionBlock, /\.dark\.theme-mission \.text-slate-500,[\s\S]*?color: #94A3B8;/);
  assert.ok(contrast('#475569', '#E8EEF5') >= 4.5, 'slate-600 pengganti terang harus >= 4,5:1');
  assert.ok(contrast('#4A5E75', '#FFFFFF') >= 4.5, 'pengganti slate-400 terang harus >= 4,5:1');
  assert.ok(contrast('#94A3B8', '#0B1626') >= 4.5, 'slate-400 pengganti gelap harus >= 4,5:1');
  // Cyan-600 #0891B2 tidak boleh muncul di blok Mission (gagal kontras).
  assert.doesNotMatch(missionBlock, /#0891B2/i);
});

test('tema-mission (6): 5 tema lama + Pixel tidak berubah (snapshot var) — :root kini Forest, Indigo pindah ke .theme-indigo', () => {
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
    },
    'theme-pixel': {
      '--color-brand': '#306230', '--color-brand-hover': '#244a24',
      '--color-brand-accent': '#4a7c0f', '--color-brand-light': '#eef3d8',
      '--color-brand-ink': '#306230', '--color-brand-rgb': '48 98 48'
    }
  };
  const rootBlock = stylesHtml.match(/:root \{([\s\S]*?)\}/);
  assert.ok(rootBlock, 'blok :root tidak ditemukan');
  assert.deepEqual(themeVars(rootBlock[1], ':root'), expected[':root']);
  for (const name of ['theme-indigo', 'theme-pink', 'theme-violet', 'theme-blue', 'theme-emerald', 'theme-pixel']) {
    assert.deepEqual(themeVars(lightThemeBlock(name), name), expected[name]);
  }
  // Varian gelap 5 tema lama + Pixel: ink tidak berubah.
  const darkInk = { 'theme-indigo': '#a5b4fc', 'theme-pink': '#f472b6', 'theme-violet': '#c4b5fd', 'theme-blue': '#93c5fd', 'theme-emerald': '#6ee7b7', 'theme-pixel': '#9bbc0f' };
  for (const [name, ink] of Object.entries(darkInk)) {
    const m = darkThemeBlock(name).match(/--color-brand-ink:\s*(#[0-9a-fA-F]{6})/);
    assert.ok(m, `dark ${name} harus punya --color-brand-ink`);
    assert.equal(m[1].toLowerCase(), ink, `dark ${name} ink berubah`);
  }
  assert.match(darkThemeBlock('theme-pixel'), /--color-brand-light: rgba\(139, 188, 15, 0\.18\);/);
  // Halaman standalone delete-account.html TIDAK memakai sistem tema.
  assert.doesNotMatch(deleteHtml, /theme-mission/);
});

test('tema-mission (7): wiring build + data-binding template + palet Chart.js + tanpa Google Fonts', () => {
  // build.mjs: gerbang gagal-jelas + rewrite kedua jangkar + salin.
  assert.match(buildMjs, /verifyMissionFontFiles/);
  assert.match(buildMjs, /web\/mission\/mission\.css/);
  assert.ok(buildMjs.includes('orbitron@5\\.2\\.8\\/index\\.css'), 'build.mjs harus me-rewrite jangkar Orbitron');
  assert.ok(buildMjs.includes('jetbrains-mono@5\\.2\\.8\\/index\\.css'), 'build.mjs harus me-rewrite jangkar JetBrains Mono');
  assert.match(buildMjs, /<link rel="stylesheet" href="\.\/vendor\/mission\/mission\.css">/);
  assert.match(buildMjs, /copyVendorDir\(missionRoot, path\.join\(OUT, 'vendor', 'mission'\), '\.\/vendor\/mission'\)/);
  // Tidak ada URL Google Fonts BARU dari Mission (font self-hosted).
  // Satu-satunya URL Google Fonts di styles.html adalah jangkar Inter
  // yang SUDAH ADA sebelum Mission (diganti build menjadi
  // ./vendor/inter/inter.css — pola yang sama dengan jangkar Mission).
  const googleFontsInStyles = (stylesHtml.match(/fonts\.googleapis\.com|fonts\.gstatic\.com/g) || []).length;
  assert.equal(googleFontsInStyles, 1, `styles.html harus berisi tepat 1 URL Google Fonts (jangkar Inter lama), ketemu ${googleFontsInStyles}`);
  assert.match(stylesHtml, /href="https:\/\/fonts\.googleapis\.com\/css2\?family=Inter:/);
  assert.ok(buildMjs.includes('css2\\?family=Inter'), 'build.mjs harus me-rewrite jangkar Inter (supaya dist bebas Google Fonts)');
  assert.doesNotMatch(missionCss, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  assert.doesNotMatch(indexHtml, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  assert.doesNotMatch(fetchVendorsMjs, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  // Data-binding template HANYA yang diizinkan spec §3.2/§3.3 —
  // custom property dari nilai yang SUDAH dirender, tanpa logika baru.
  assert.match(uiDashboardJs, /style="--mc-used: \$\{Math\.min\(info\.pct, 100\)\.toFixed\(1\)\}"/);
  assert.match(uiRecurringJs, /style="--mc-fuel: \$\{mcFuel\}" data-mc-runway="\$\{mcRunway\}"/);
  assert.match(uiRecurringJs, /computeFinancialHealthRatios\(DB, DB\.currentPeriod, DB\.payrollDay\)/);
  assert.match(uiRecurringJs, /emergencyRunwayMonths/);
  assert.match(uiRecurringJs, /runwayStatus/);
  // Palet Chart.js (§3.13, D10): hanya bila theme-mission aktif —
  // tanpa mengubah data/seri.
  assert.match(uiChartsJs, /function missionChartPalette\(\)/);
  assert.match(uiChartsJs, /document\.documentElement\.classList\.contains\('theme-mission'\)/);
  assert.match(uiChartsJs, /income: isDark \? '#2DD4BF' : '#0F766E'/);
  assert.match(uiChartsJs, /expense: isDark \? '#F87171' : '#B91C1C'/);
  assert.match(uiChartsJs, /grid: isDark \? 'rgba\(103,232,249,0\.12\)' : 'rgba\(11,27,46,0\.10\)'/);
  assert.match(uiChartsJs, /font: "'JetBrains Mono', ui-monospace, monospace"/);
});

test('tema-mission (8): tanpa overlay pemblokir / boot screen, tanpa backdrop-filter/filter aktif, tanpa position: fixed', () => {
  // Tidak ada overlay boot di JS maupun CSS tema ini (spec §0.5:
  // aplikasi langsung bisa dipakai; Pixel punya boot overlay — Mission
  // TIDAK).
  assert.doesNotMatch(uiShellJs, /mkMcBootOverlay|showMissionBootScreen/);
  assert.doesNotMatch(missionBlock, /mkMcBootOverlay|showMissionBootScreen/i);
  assert.doesNotMatch(missionBlock, /boot/i);
  assert.doesNotMatch(missionBlock, /position:\s*fixed/);
  assert.doesNotMatch(indexHtml, /id="mkMc/);
  // backdrop-filter hanya dalam bentuk `none` (5×: tombol Pengeluaran
  // hero, #mobileBottomNav, #appHeader, #mkCommandPalette,
  // #sidebarOverlay) — §0.5/§3.1/§3.7. Tidak ada nilai aktif.
  const backdropValues = [...missionBlock.matchAll(/backdrop-filter:\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.equal(backdropValues.length, 5, `backdrop-filter harus tepat 5×, ketemu ${backdropValues.length}`);
  for (const v of backdropValues) assert.equal(v, 'none', `backdrop-filter harus none, ketemu "${v}"`);
  // filter (di luar backdrop-filter): tidak ada sama sekali.
  const withoutBackdrop = missionBlock.replace(/backdrop-filter:[^;]+;/g, '');
  assert.doesNotMatch(withoutBackdrop, /filter:/);
  // clip-path HANYA di lapisan dekoratif gauge (D9) — bukan di
  // kartu/tombol/dialog.
  assert.equal((missionBlock.match(/clip-path:/g) || []).length, 1, 'clip-path harus tepat 1× (isi fuel gauge)');
  assert.match(missionBlock, /#cashflowRunwayStrip > div::after \{[\s\S]*?clip-path: inset\(0 calc\(\(12 - var\(--mc-fuel, 0\)\) \/ 12 \* 100%\) 0 0\);/);
  // Tombol nonaktif tetap terbaca: opacity 1 (bukan diredupkan).
  assert.match(missionBlock, /button:disabled \{[\s\S]*?opacity: 1;/);
  // Mission tidak menambah tag <script> ke styles.html (tetap 4 lama).
  assert.equal((stylesHtml.match(/<script/g) || []).length, 4, 'styles.html harus tetap 4 tag <script> lama — Mission tidak boleh menambah script');
  assert.doesNotMatch(missionCss, /<script/i);
  assert.doesNotMatch(stylesHtml, /<[^>]*\sstyle\s*=/);
});

test('tema-mission (9): LOCK struktural + LOCK 360px (mobile-first)', () => {
  // Hero telemetri: grid latar + LED 8px di sudut + tombol kokpit.
  assert.match(missionBlock, /\.theme-mission #view-dashboard > div\.brand-gradient \{\s*background-image: linear-gradient\(rgba\(103, 232, 249, 0\.07\) 1px, transparent 1px\), linear-gradient\(90deg, rgba\(103, 232, 249, 0\.07\) 1px, transparent 1px\), linear-gradient\(160deg, var\(--mc-hero-1\) 0%, var\(--mc-hero-2\) 100%\);/);
  assert.match(missionBlock, /\.theme-mission #view-dashboard > div\.brand-gradient::before \{\s*content: "";\s*position: absolute;\s*top: 12px;\s*right: 12px;\s*width: 8px;\s*height: 8px;\s*border-radius: 50%;\s*background: #34D399;/);
  assert.match(missionBlock, /#view-dashboard > div\.brand-gradient > div\.pointer-events-none \{\s*display: none;\s*\}/);
  // Tombol kokpit hero: Pemasukan cyan + teks gelap (9,29:1), Pengeluaran
  // transparan + tanpa backdrop-blur; min-height 48px (tap target).
  assert.match(missionBlock, /button\[data-args='\["Pemasukan"\]'\] \{[\s\S]*?background: #22D3EE;\s*color: #04202E;/);
  assert.match(missionBlock, /button\[data-args='\["Pengeluaran"\]'\] \{[\s\S]*?background: transparent;\s*color: #FFFFFF;[\s\S]*?backdrop-filter: none;/);
  approx(contrast('#04202E', '#22D3EE'), 9.29, 'hero Pemasukan');
  // Cincin orbit: conic-gradient 1% = 3,6°, % dari aria-valuenow,
  // warna isi via :has() pada progressClass anak.
  assert.match(missionBlock, /#budgetStrip \[role="progressbar"\] \{\s*order: -1;[\s\S]*?width: 120px;\s*height: 120px;[\s\S]*?background: conic-gradient\(var\(--mc-orbit-fill\) calc\(var\(--mc-used, 0\) \* 3\.6deg\), var\(--mc-orbit-track\) 0deg\);/);
  assert.match(missionBlock, /#budgetStrip \[role="progressbar"\]::before \{\s*content: attr\(aria-valuenow\) "%";/);
  assert.match(missionBlock, /#budgetStrip \[role="progressbar"\]:has\(> span\.bg-rose-500\)/);
  assert.match(missionBlock, /#budgetStrip \[role="progressbar"\]:has\(> span\.bg-amber-500\)/);
  assert.match(missionBlock, /#budgetStrip \[role="progressbar"\]:has\(> span\.bg-emerald-500\)/);
  // Fuel gauge: track ::before + isi ::after, 12 segmen, warna isi
  // per [data-mc-runway] (excellent/good/warning/info).
  assert.match(missionBlock, /#cashflowRunwayStrip > div::before \{[\s\S]*?background-size: calc\(100% \/ 12\) 100%;/);
  assert.match(missionBlock, /#cashflowRunwayStrip > div::after \{[\s\S]*?background-size: calc\(100% \/ 12\) 100%;/);
  for (const status of ['excellent', 'good', 'warning', 'info']) {
    assert.match(missionBlock, new RegExp(`#cashflowRunwayStrip > div\\[data-mc-runway="${status}"\\] \\{`));
  }
  // Corner brackets 14px: hanya Dompet + kalender (+ dialog).
  assert.match(missionBlock, /div:has\(> #wallet-panel\)::before,[\s\S]*?width: 14px;\s*height: 14px;\s*border: 2px solid var\(--mc-cyan\);/);
  assert.match(missionBlock, /div:has\(> #kalenderGrid\)::after \{\s*bottom: -1px;\s*right: -1px;\s*border-left: 0;\s*border-top: 0;\s*\}/);
  // Dompet utama terdeteksi dari badge "Dompet Utama".
  assert.match(missionBlock, /#wallet-panel > div:has\(\.font-black\.uppercase\) \{\s*border-left-color: var\(--mc-cyan\);\s*\}/);
  // Command bar + palette: panel kotak + input mono + kbd.
  assert.match(missionBlock, /\.theme-mission #mkCommandPalette/);
  assert.match(missionBlock, /\.theme-mission #mkCmdInput/);
  assert.match(missionBlock, /\.theme-mission #mkCommandPalette kbd/);
  // Animasi (§6): hanya 2 keyframes, keduanya HANYA di dalam
  // no-preference; blok reduce mematikan SEMUA animasi/transisi.
  assert.match(missionBlock, /@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?@keyframes mk-mc-led \{[\s\S]*?0% \{\s*opacity: 1;\s*\}[\s\S]*?50% \{\s*opacity: 0\.55;\s*\}[\s\S]*?100% \{\s*opacity: 1;\s*\}/);
  assert.match(missionBlock, /@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?@keyframes mk-mc-radar \{\s*from \{\s*transform: rotate\(0deg\);\s*\}\s*to \{\s*transform: rotate\(360deg\);\s*\}/);
  assert.match(missionBlock, /@media \(prefers-reduced-motion: reduce\) \{\s*\.theme-mission \*,[\s\S]*?\.theme-mission \*::before,[\s\S]*?\.theme-mission \*::after \{[\s\S]*?animation: none !important;\s*transition: none !important;/);
  // LED 2,4 dtk steps(2) (0,4 kilatan/detik — bukan strobo) + radar 6 dtk.
  assert.match(missionBlock, /\.theme-mission #view-dashboard > div\.brand-gradient::before \{\s*animation: mk-mc-led 2\.4s steps\(2, end\) infinite;/);
  assert.match(missionBlock, /\.theme-mission \[data-theme-btn="theme-mission"\] \.theme-swatch::after \{\s*animation: mk-mc-radar 6s linear infinite;/);
  // Cincin fokus memakai --mc-focus (§4.4, D8) — bukan var(--mc-cyan).
  assert.match(missionBlock, /--mc-focus: #67E8F9;/);
  assert.match(missionBlock, /--mc-focus: #0E7490;/);
  assert.match(missionBlock, /outline: 3px solid var\(--mc-focus\)/);
  // LOCK 360px — mobile-first: aturan DASAR adalah layout 360px,
  // ditingkatkan di min-width 640px (bukan sebaliknya).
  assert.match(missionBlock, /#dash-total-aset \{[\s\S]*?font-size: 1\.5rem;/);
  assert.match(missionBlock, /@media \(min-width: 640px\) \{\s*\.theme-mission #dash-total-aset \{\s*font-size: 2\.75rem;\s*\}\s*\}/);
  assert.match(missionBlock, /#dash-saldo-aktif,[\s\S]*?font-size: 13px;/);
  assert.match(missionBlock, /@media \(min-width: 640px\) \{\s*\.theme-mission #budgetStrip \[role="progressbar"\] \{\s*width: 140px;\s*height: 140px;\s*\}/);
  // Tidak ada lebar tetap yang bisa meluber di 360px — yang ada hanya
  // pengecualian yang didokumentasikan: LED 8px, cincin 120/140px,
  // braket 14px, checkbox/radio 20px, tap target 44px, breakpoint 640px.
  const fixedWidths = [...missionBlock.matchAll(/(?:width|min-width):\s*(\d+)px/g)].map((m) => Number(m[1]));
  for (const w of fixedWidths) {
    assert.ok([8, 14, 20, 44, 120, 140, 640].includes(w), `lebar tetap ${w}px tidak diizinkan di blok Mission (360px)`);
  }
  assert.ok(!missionBlock.includes('width: 360px'), 'tidak ada aturan width: 360px');
});

function approx(actual, expected, id) {
  assert.ok(Math.abs(actual - expected) < 0.05, `kontras ${id}: ${actual.toFixed(2)} diharapkan ~${expected}`);
}
