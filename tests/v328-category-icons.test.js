// Gelombang 2 v3.28 item 6 — ikon/emoji kategori pilihan pengguna.
// Mengunci: daftar ikon == DYNAMIC_ICONS dan ada di subset Phosphor,
// validasi emoji/ikon, txCategoryVisual memakai pilihan (cache
// dibuang saat peta berganti), jalur simpan settings tanpa migrasi
// (server, demo, offline, cache, muat awal), backup/restore tidak
// menimpa pilihan akun, dan pemilih dimuat malas.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = (p) => fs.readFileSync(p, 'utf8');
const FP = require('../web/finance-pro.js');

test('v3.28 ikon kategori: daftar pilihan terdaftar di DYNAMIC_ICONS dan ada di subset', async () => {
  const { DYNAMIC_ICONS } = await import('../scripts/subset-phosphor.mjs');
  const subset = read('web/phosphor-subset/regular/style.css');
  assert.ok(FP.CATEGORY_ICON_CHOICES.length >= 40);
  for (const ic of FP.CATEGORY_ICON_CHOICES) {
    assert.ok(DYNAMIC_ICONS.regular.includes(ic), ic + ' harus di DYNAMIC_ICONS.regular');
    assert.ok(subset.includes(`.ph.ph-${ic}:before`), ic + ' harus ada di subset regular');
  }
});

test('v3.28 ikon kategori: validasi ikon dan emoji (strict menolak dengan alasan)', () => {
  assert.equal(FP.cleanCategoryEmoji('☕'), '☕');
  assert.equal(FP.cleanCategoryEmoji(' 🍜 '), '🍜');
  assert.equal(FP.cleanCategoryEmoji('👨‍👩‍👧'), '👨‍👩‍👧', 'grafem ZWJ = satu emoji');
  assert.equal(FP.cleanCategoryEmoji('🇮🇩'), '🇮🇩');
  for (const bad of ['', 'a', '☕☕', '<b>', '☕x', '"☕"', 'x'.repeat(20)]) assert.equal(FP.cleanCategoryEmoji(bad), '', JSON.stringify(bad));
  const ok = FP.normalizeCategoryIcons({ pengeluaran: { Kopi: { icon: 'coffee' }, Ramen: { emoji: '🍜' } }, pemasukan: { Gaji: { icon: 'briefcase' } } }, { strict: true });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(JSON.parse(JSON.stringify(ok.icons)), { pengeluaran: { Kopi: { icon: 'coffee' }, Ramen: { emoji: '🍜' } }, pemasukan: { Gaji: { icon: 'briefcase' } } });
  const bad = FP.normalizeCategoryIcons({ pengeluaran: { X: { icon: 'skull' }, Y: { emoji: 'abc' } } }, { strict: true });
  assert.equal(bad.errors.length, 2);
  assert.deepEqual(Object.keys(bad.icons.pengeluaran), []);
  const lenient = FP.normalizeCategoryIcons({ pengeluaran: { X: { icon: 'skull' }, Kopi: { icon: 'coffee' } } });
  assert.deepEqual(lenient.errors, []);
  assert.deepEqual(Object.keys(lenient.icons.pengeluaran), ['Kopi']);
  assert.deepEqual(JSON.parse(JSON.stringify(FP.normalizeCategoryIcons('rusak').icons)), { pengeluaran: {}, pemasukan: {} });
});

function loadDashboard(DB) {
  const sandbox = {
    console, DB, FinancePro: FP,
    document: { addEventListener() {}, querySelectorAll: () => [], getElementById: () => null, documentElement: { classList: { contains: () => false } } },
    escapeHtmlJS: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    escapeAttrJS: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, ''),
    formatRupiah: (n) => 'Rp ' + n,
    t: (k) => k,
    mkActionAttrs: () => '',
    renderHtml() {}
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/ui-dashboard.js'), sandbox, { filename: 'ui-dashboard.js' });
  return sandbox;
}

test('v3.28 ikon kategori: txCategoryVisual + baris transaksi memakai pilihan pengguna', () => {
  const DB = { wallets: [], transactions: [], categoryIcons: { pengeluaran: { 'Makan Siang': { emoji: '🍱' }, Kopi: { icon: 'coffee' } }, pemasukan: {} } };
  const sb = loadDashboard(DB);
  const auto = sb.txCategoryVisual('Transport', 'Pengeluaran');
  assert.equal(auto.icon, 'gauge', 'tanpa pilihan: ikon tebakan lama');
  const kopi = sb.txCategoryVisual('Kopi', 'Pengeluaran');
  assert.equal(kopi.icon, 'coffee');
  assert.equal(kopi.key, 'makan', 'grup/warna tetap dari nama');
  const bento = sb.txCategoryVisual('Makan Siang', 'Pengeluaran');
  assert.equal(bento.emoji, '🍱');
  const row = sb.buildTxRowHtml({ id: 't1', kategori: 'Makan Siang', tipe: 'Pengeluaran', nominal: 1, tanggal: '2026-12-01' }, 'text-rose-600');
  assert.match(row, /<span class="mk-tx-emoji text-lg leading-none" aria-hidden="true">🍱<\/span>/);
  assert.equal(sb.txCategoryVisual('Kopi', 'Pemasukan').icon, 'receipt', 'pilihan per jenis (pengeluaran) tidak bocor ke pemasukan (ikon tebakan grup makan)');
  // Peta baru (sesudah simpan) = cache dibuang.
  DB.categoryIcons = { pengeluaran: { Kopi: { icon: 'cake' } }, pemasukan: {} };
  assert.equal(sb.txCategoryVisual('Kopi', 'Pengeluaran').icon, 'cake');
});

test('v3.28 ikon kategori: tersimpan di settings key-value (tanpa migrasi), semua jalur data', () => {
  const core = read('web/supabase-core.js');
  assert.match(core, /categoryIcons: parseCategoryIconsSetting\(settings\.categoryIcons\),/);
  const admin = read('web/supabase-admin.js');
  assert.match(admin, /async api_saveCategoryIcons\(map\) \{[\s\S]*?normalizeCategoryIcons\(map, \{ strict: true \}\)[\s\S]*?await setSetting\('categoryIcons', JSON\.stringify\(icons\)\);/);
  assert.match(read('web/supabase-api.js'), /api_saveCategoryIcons: \(map\) => \{[\s\S]*?s\.categoryIcons = icons;/, 'demo hidup di state sesi');
  const offline = read('web/ui-feat-offline.js');
  assert.match(offline, /'api_saveCategoryIcons',/);
  assert.match(offline, /if \(op === 'api_saveCategoryIcons'\) return 'categoryIcons';/);
  assert.match(offline, /res\.categoryIcons = payload\.args\[0\];/);
  assert.match(read('web/ui-feat-cache.js'), /'categoryRules', 'categoryIcons',/);
  assert.match(read('web/ui-state.js'), /if \(has\('categoryIcons'\)\) root\.DB\.categoryIcons =/);
  assert.match(read('web/ui-shell.js'), /DB\.categoryIcons = data\.categoryIcons && typeof data\.categoryIcons === 'object'/);
  for (const dir of ['supabase/migrations']) {
    const recent = fs.readdirSync(dir).filter((f) => /categoryicon|category_icon/i.test(f));
    assert.deepEqual(recent, [], 'tidak ada migrasi DB untuk ikon kategori');
  }
});

test('v3.28 ikon kategori: restore hanya menambah kategori yang belum punya pilihan', () => {
  const Backup = require('../web/finance-analysis-backup.js');
  const res = Backup.filterNewBackupCategoryIcons(
    { pengeluaran: { Kopi: { icon: 'coffee' }, Bensin: { icon: 'gas-pump' }, Jahat: { icon: '"><img>' } } },
    { pengeluaran: { Kopi: { emoji: '☕' } } });
  assert.deepEqual(JSON.parse(JSON.stringify(res.added)), { pengeluaran: { Bensin: { icon: 'gas-pump' } }, pemasukan: {} });
  assert.equal(res.count, 1);
  assert.equal(res.skipped, 1);
  const backupUi = read('web/ui-feat-backup.js');
  assert.match(backupUi, /categoryIcons: DB\.categoryIcons \|\| \{ pengeluaran: \{\}, pemasukan: \{\} \},/, 'ikut ekspor backup');
  assert.match(backupUi, /pengeluaran: Object\.assign\(\{\}, plan\.newCategoryIcons\.pengeluaran, current\.pengeluaran \|\| \{\}\)/, 'pilihan akun menang saat digabung');
});

test('v3.28 ikon kategori: pemilih dimuat malas dari Kelola Kategori', () => {
  const lazy = read('web/lazy-modules.js');
  assert.match(lazy, /pickCategoryIconUI: 'ui-category-icons\.js',/);
  assert.match(read('build.mjs'), /'ui-category-icons\.js'\n\];/);
  const form = read('web/ui-form.js');
  assert.match(form, /\$\{mkActionAttrs\('pickCategoryIconUI', \[tipe, name\]\)\}/);
  assert.match(form, /root\.moveCategoryIcon\(tipe, oldName, newName\.trim\(\)\)/, 'ganti nama memindahkan ikon');
  const picker = read('web/ui-category-icons.js');
  assert.match(picker, /callServer\('api_saveCategoryIcons', clean\.icons\)/);
  assert.match(picker, /aria-pressed="\$\{Boolean\(choice && choice\.icon === ic\)\}"/);
});
