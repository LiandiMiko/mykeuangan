const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const styles = readFileSync('src/styles.html', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function tokens(selector) {
  const start = styles.indexOf('  ' + selector);
  assert.notEqual(start, -1, selector);
  const end = styles.indexOf('\n  }', start);
  return Object.fromEntries([...styles.slice(start, end).matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)]
    .map(([, token, value]) => [token, value.trim()]));
}

function resolve(palette, token) {
  const value = palette[token];
  const alias = value?.match(/^var\((--[\w-]+)\)$/);
  return alias ? resolve(palette, alias[1]) : value;
}

function luminance(hex) {
  assert.match(hex, /^#[\da-f]{6}$/i);
  const rgb = hex.slice(1).match(/../g).map(channel => {
    const s = parseInt(channel, 16) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

test('each theme has distinct page surfaces and readable titles in light and dark', () => {
  assert.match(styles, /<style>\s*:root\s*\{/);
  const base = tokens(':root {');
  const dark = tokens('.dark {');
  const themes = ['forest', 'indigo', 'pink', 'violet', 'blue', 'emerald', 'pixel', 'mission'];
  const shapes = new Set();
  const surfaces = { light: new Set(), dark: new Set() };

  for (const theme of themes) {
    const light = theme === 'forest' ? {} : tokens('.theme-' + theme + ' {');
    const overrides = theme === 'forest' ? {} : tokens('.dark.theme-' + theme + ',');
    const byMode = { light: { ...base, ...light }, dark: { ...base, ...dark, ...light, ...overrides } };
    shapes.add(byMode.light['--mk-page-radius']);

    for (const [mode, palette] of Object.entries(byMode)) {
      const surface = resolve(palette, '--mk-surface-elevated');
      surfaces[mode].add(surface.toLowerCase());
      for (const token of ['--mk-text', '--mk-text-muted']) {
        const foreground = luminance(resolve(palette, token));
        const background = luminance(surface);
        const contrast = (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
        assert.ok(contrast >= 4.5, theme + ' ' + mode + ' ' + token + ': ' + contrast.toFixed(2));
      }
    }
  }

  assert.equal(shapes.size, themes.length);
  assert.equal(surfaces.light.size, themes.length);
  assert.equal(surfaces.dark.size, themes.length);
});

test('page headers and navigation consume shared theme styling', () => {
  for (const page of ['aset', 'histori', 'utang', 'form', 'laporan', 'budgeting', 'ai', 'updates', 'admin', 'settings']) {
    const html = readFileSync('src/' + page + '.html', 'utf8');
    assert.equal((html.match(/class="[^"]*\bmk-page-header\b[^"]*"/g) || []).length, 1, page);
    if (page !== 'form') assert.match(html, /class="[^"]*\bmk-page-icon\b[^"]*"/, page);
  }
  assert.match(styles, /:is\(#appHeader, #sidebar, #mobileBottomNav\)\s*\{\s*background-color: var\(--mk-surface-card\)/);
  assert.match(styles, /\.view-section \.mk-page-header\s*\{[^}]*background-color: var\(--mk-surface-elevated\)/);
});

test('each theme has a distinct motion profile and an instant reduced-motion path', () => {
  const profiles = new Set();
  for (const theme of ['', 'indigo', 'pink', 'violet', 'blue', 'emerald', 'pixel', 'mission']) {
    const selector = theme ? '.theme-' + theme : ':root';
    const blocks = styles.split('  ' + selector + ' {').slice(1);
    const motion = blocks.map(block => block.split('\n  }')[0]).find(block => block.includes('--mk-enter-time:'));
    assert.ok(motion, selector);
    profiles.add(motion.match(/--mk-enter-time:\s*([^;]+);/)[1]);
  }
  assert.equal(profiles.size, 8);
  assert.match(styles, /\.view-section\.fade-in:not\(\.hide\)\s*\{\s*animation: var\(--mk-enter\)/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.view-section\.fade-in:not\(\.hide\),[^{}]+\{\s*animation: none !important;/);
});
