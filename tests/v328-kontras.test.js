// Gelombang 2 v3.28 item 5 — kontras WCAG AA. Mengunci hasil audit
// otomatis 10 kombinasi tema x terang/gelap (546 -> 0 kegagalan teks
// pada view Dashboard/Histori/Budgeting/Laporan/Catat, HP + desktop):
// tidak ada text-[10px], tidak ada text-slate-400 terang, setiap
// text-slate-500 punya varian gelap, dan nada pengganti di styles
// benar-benar >= 4,5:1 di permukaan berwarna tiap tema.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const files = [
  ...fs.readdirSync('src').filter((f) => f.endsWith('.html') && !['updates.html', 'styles.html', 'i18n.html'].includes(f)).map((f) => path.join('src', f)),
  ...fs.readdirSync('web').filter((f) => f.endsWith('.js')).map((f) => path.join('web', f))
];
const styles = fs.readFileSync('src/styles.html', 'utf8');

const hex = (h) => { h = h.replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
const ratio = (a, b) => { const l1 = lum(hex(a)), l2 = lum(hex(b)); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };

test('v3.28 kontras: tidak ada teks 10px utilitas, ikon/teks slate-400 terang sudah dinaikkan', () => {
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(src, /text-\[(9|10)px\]/, f + ' masih memakai text-[10px]');
    for (const m of src.matchAll(/class="([^"]*)"/g)) {
      const cls = m[1];
      if (/(^|[\s'`])text-slate-400(?=[\s'`]|$)/.test(cls) && !/dark:text-/.test(cls) && !/text-slate-500/.test(cls)) {
        assert.fail(`${f}: text-slate-400 di mode terang tanpa pengganti: ${cls.slice(0, 80)}`);
      }
    }
  }
  assert.match(styles, /#networkStatusPill \{[\s\S]*?font-size: \.6875rem;/, 'pil status jaringan 11px');
});

test('v3.28 kontras: setiap text-slate-500 punya varian gelap (3,2:1 -> 6:1 di kartu gelap)', () => {
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/class="([^"]*)"/g)) {
      const cls = m[1];
      if (/(^|[\s'`])text-slate-500(?=[\s'`]|$)/.test(cls)) {
        assert.match(cls, /dark:text-/, `${f}: text-slate-500 tanpa dark:text-*: ${cls.slice(0, 80)}`);
      }
    }
  }
});

test('v3.28 kontras: nada pengganti >= 4,5:1 di permukaan berwarna tiap tema terang', () => {
  assert.match(styles, /:where\(html:not\(\.dark\):not\(\.theme-pixel\):not\(\.theme-ramp\)\) \.text-slate-500 \{ color: #586679; \}/);
  assert.match(styles, /:where\(html:not\(\.dark\):not\(\.theme-ramp\)\) \.text-rose-600 \{ color: #c8163f; \}/);
  assert.match(styles, /:where\(html\.theme-pink:not\(\.dark\), html\.theme-blue:not\(\.dark\)\) \.text-brand \{ color: var\(--color-brand-ink\); \}/);
  // Permukaan terang berwarna yang terukur di audit (forest/pink/blue
  // elevated + tint brand/10 + latar baris rose-50).
  const surfaces = ['#ffffff', '#eaf3ee', '#fce9f2', '#e8f2fc', '#fbe4ef', '#e3edfd', '#fef5f5', '#f6f8ea'];
  for (const bg of surfaces) {
    assert.ok(ratio('#586679', bg) >= 4.5, 'slate-500 pengganti di ' + bg + ': ' + ratio('#586679', bg).toFixed(2));
    assert.ok(ratio('#c8163f', bg) >= 4.5, 'rose-600 pengganti di ' + bg + ': ' + ratio('#c8163f', bg).toFixed(2));
  }
  const pinkInk = /\.theme-pink \{[\s\S]*?--color-brand-ink: (#[0-9a-f]{6});/.exec(styles)[1];
  const blueInk = /\.theme-blue \{[\s\S]*?--color-brand-ink: (#[0-9a-f]{6});/.exec(styles)[1];
  for (const bg of ['#ffffff', '#fdf2f8', '#fbe4ef', '#fce9f2']) assert.ok(ratio(pinkInk, bg) >= 4.5, 'pink ink di ' + bg);
  for (const bg of ['#ffffff', '#eff6ff', '#e3edfd', '#e8f2fc']) assert.ok(ratio(blueInk, bg) >= 4.5, 'blue ink di ' + bg);
});

test('v3.28 kontras: kasus khusus tema (Ramp sidebar, tombol mode zakat, tombol Catat amber)', () => {
  assert.match(styles, /\.theme-ramp #sidebar :is\(\[class~="bg-slate-50"\], \[class~="bg-slate-200\/70"\], \[class~="bg-white"\]\) \{/);
  assert.match(fs.readFileSync('web/ui-zakat.js', 'utf8'), /\$\{settings\.incomeMode === mode \? '' : 'text-slate-500 dark:text-slate-400'\}/,
    'petunjuk mode aktif mewarisi warna tombol (Ramp: tinta di atas lime)');
  assert.match(fs.readFileSync('web/ui-recurring.js', 'utf8'), /overdue \? 'bg-amber-500 text-amber-950'/, 'teks gelap di atas amber-500');
  assert.match(fs.readFileSync('src/form.html', 'utf8'), /id="btnSubmitTrans" type="submit" class="w-full min-h-\[52px\] bg-rose-600/,
    'tombol Simpan punya latar sejak awal (deep link #form-transaction)');
});
