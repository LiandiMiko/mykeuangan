const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Gelombang 9 — widget Android dirombak + pilihan tema.
// Guard: tepat 6 tema resmi (Materia v3.22.0), snapshot v1 aditif membawa tema +
// pengeluaran hari ini, masked menutup semua nominal (termasuk
// kunci biometrik-saja G7), kontras AA tiap tema, tanpa Supabase/
// jaringan di jalur widget, copy ID+EN, Pengaturan memilih tema.

const THEMES = ['forest', 'pink', 'blue', 'pixel', 'ramp', 'materia']; // Materia ditambah v3.22.0
// Palet yang sama dengan MkWidgetProvider.paletteFor + drawable.
const PALETTE = {
  forest: { bg: '#F2F7F3', brand: '#176B4D', ink: '#17241E', muted: '#5F7166', chip: '#176B4D', chipText: '#ffffff', aman: '#047857' },
  pink: { bg: '#FFF5F9', brand: '#BE185D', ink: '#422338', muted: '#765066', chip: '#BE185D', chipText: '#ffffff', aman: '#047857' },
  blue: { bg: '#F2F8FE', brand: '#1D4ED8', ink: '#172F4B', muted: '#465F7A', chip: '#2563EB', chipText: '#ffffff', aman: '#047857' },
  pixel: { bg: '#E7EDCF', brand: '#306230', ink: '#0F380F', muted: '#425629', chip: '#306230', chipText: '#ffffff', aman: '#306230' },
  ramp: { bg: '#FFFFFF', brand: '#0C0A08', ink: '#0C0A08', muted: '#6D6C6B', chip: '#E4F222', chipText: '#0C0A08', aman: '#047857' },
  materia: { bg: '#00009E', brand: '#8FE3F7', ink: '#FFFFFF', muted: '#C3CDEA', chip: '#35D3F4', chipText: '#000040', aman: '#63E68A', hati: '#FFD94D', defisit: '#FFA3A3' } // rombak bersih 8 Des 22:19 WIB
};

function lum(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

function storageStub(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

function loadWidgetModule(stubs) {
  const src = fs.readFileSync('web/widget-snapshot.js', 'utf8');
  const sandbox = {
    console,
    setTimeout: () => 0,
    document: { addEventListener: () => {}, getElementById: () => null, visibilityState: 'visible' },
    ...stubs
  };
  sandbox.window = sandbox;
  vm.runInNewContext(src, sandbox);
  return sandbox;
}

const baseStubs = (extra) => ({
  isDataReady: true,
  DB: {
    currentPeriod: '2026-12', payrollDay: 28,
    wallets: [{ id: 'w1', currency: 'IDR' }, { id: 'w2', currency: 'USD' }],
    transactions: [
      { tipe: 'Pengeluaran', tanggal: '2026-12-08', nominal: 50000, walletId: 'w1', currency: 'IDR' },
      { tipe: 'Pengeluaran', tanggal: '2026-12-08', nominal: 25000, walletId: 'w1' },
      { tipe: 'Pengeluaran', tanggal: '2026-12-08', nominal: 10, walletId: 'w2', currency: 'USD' },
      { tipe: 'Pengeluaran', tanggal: '2026-12-07', nominal: 999000, walletId: 'w1', currency: 'IDR' },
      { tipe: 'Pemasukan', tanggal: '2026-12-08', nominal: 777000, walletId: 'w1', currency: 'IDR' }
    ]
  },
  walletBalances: () => ({ w1: 45200000, w2: 100 }),
  localToday: () => '2026-12-08',
  FinanceAnalysis: { computeCashflowRunway: () => ({ status: 'aman', safeDailyBudget: 320000, daysLeftInCycle: 9, referenceWalletName: 'BCA' }) },
  localStorage: storageStub({}),
  sessionStorage: storageStub({}),
  ...extra
});

test('G9 tema: tepat 6 tema resmi (Materia v3.22.0), normalisasi menolak Indigo/Mission/aneh', () => {
  const ws = loadWidgetModule({}).__mkWidgetSnapshot;
  assert.deepEqual([...ws.WIDGET_THEMES], THEMES);
  for (const t of THEMES) assert.equal(ws.normalizeWidgetTheme(t), t);
  assert.equal(ws.normalizeWidgetTheme('PINK'), 'pink');
  assert.equal(ws.normalizeWidgetTheme('indigo'), 'forest');
  assert.equal(ws.normalizeWidgetTheme('mission'), 'forest');
  assert.equal(ws.normalizeWidgetTheme(''), 'forest');
  assert.equal(ws.normalizeWidgetTheme(null), 'forest');
});

test('G9 snapshot: tema + pengeluaran hari ini IDR aditif di v1, valas tidak dicampur', () => {
  const sb = loadWidgetModule(baseStubs({
    localStorage: storageStub({ mk_widget_theme: 'ramp' })
  }));
  const data = sb.__mkWidgetSnapshot.collectWidgetSnapshotData();
  assert.equal(data.v, 1, 'versi snapshot tetap 1 (plugin APK lama tetap menerima)');
  assert.equal(data.theme, 'ramp');
  assert.equal(data.saldo, 45200000, 'saldo IDR saja');
  assert.equal(data.todayExpense, 75000, 'pengeluaran hari ini IDR saja (USD + kemarin + pemasukan dikecualikan)');

  // Snapshot lama tanpa theme/todayExpense -> default aman.
  const ws = sb.__mkWidgetSnapshot;
  const legacy = ws.buildWidgetSnapshot({ saldo: 1000, runway: null });
  assert.equal(legacy.theme, 'forest');
  assert.equal(legacy.todayExpense, null);
  // Tema aneh dari input -> forest.
  assert.equal(ws.buildWidgetSnapshot({ saldo: 1, theme: 'indigo' }).theme, 'forest');
});

test('G9 privasi: masked menutup saldo + hari ini + safeDaily, tema tetap terbawa', () => {
  const sb = loadWidgetModule(baseStubs({
    localStorage: storageStub({ mk_widget_theme: 'pixel', mk_widget_show_balance: '0' })
  }));
  const data = sb.__mkWidgetSnapshot.collectWidgetSnapshotData();
  assert.equal(data.masked, true);
  assert.equal(data.saldo, null);
  assert.equal(data.todayExpense, null);
  assert.equal(data.runway.safeDaily, null);
  assert.equal(data.theme, 'pixel', 'tema bukan nominal — tetap tampil');
  assert.doesNotMatch(JSON.stringify(data), /45200000|75000|320000/);
});

test('G9 privasi: kunci biometrik-saja (tanpa hash PIN) tetap termask saat terkunci', () => {
  const blob = JSON.stringify({ format: 'mk-biolock-v1', v: 1 });
  // Biolock terdaftar + belum unlocked + saklar hidup -> termask.
  const locked = loadWidgetModule(baseStubs({
    localStorage: storageStub({ mk_biolock_v1: blob, mk_widget_show_balance: '1' }),
    sessionStorage: storageStub({})
  }));
  assert.equal(locked.__mkWidgetSnapshot.isAppLockActive(), true);
  assert.equal(locked.__mkWidgetSnapshot.collectWidgetSnapshotData().masked, true);

  // Biolock + unlocked + saklar belum dipilih -> default MATI (kunci aktif).
  const noChoice = loadWidgetModule(baseStubs({
    localStorage: storageStub({ mk_biolock_v1: blob }),
    sessionStorage: storageStub({ mk_pin_unlocked: '1' })
  }));
  assert.equal(noChoice.__mkWidgetSnapshot.collectWidgetSnapshotData().masked, true);

  // Biolock + unlocked + saklar hidup eksplisit -> tampil.
  const shown = loadWidgetModule(baseStubs({
    localStorage: storageStub({ mk_biolock_v1: blob, mk_widget_show_balance: '1' }),
    sessionStorage: storageStub({ mk_pin_unlocked: '1' })
  }));
  const data = shown.__mkWidgetSnapshot.collectWidgetSnapshotData();
  assert.equal(data.masked, undefined);
  assert.equal(data.saldo, 45200000);
});

test('G9 native: provider menerapkan 6 tema, masked menutup hari ini, snapshot lama aman', () => {
  const java = fs.readFileSync('scripts/android-widget/java/MkWidgetProvider.java', 'utf8');
  for (const t of THEMES) {
    assert.match(java, new RegExp(`mk_widget_bg_${t}`), `latar ${t}`);
    assert.match(java, new RegExp(`mk_widget_chip_${t}`), `chip ${t}`);
    assert.ok(fs.existsSync(`scripts/android-widget/res-drawable/mk_widget_bg_${t}.xml`));
    assert.ok(fs.existsSync(`scripts/android-widget/res-drawable/mk_widget_chip_${t}.xml`));
  }
  const javaNoComment = java.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(javaNoComment, /indigo|mission/i, 'tema terhapus tidak boleh hidup lagi di kode');
  assert.match(java, /optString\("theme", "forest"\)/, 'snapshot lama tanpa theme -> forest');
  assert.match(java, /optBoolean\("masked", false\)/, 'snapshot lama tanpa masked -> tidak termask');
  assert.match(java, /todayExpense/, 'pengeluaran hari ini dibaca native');
  assert.match(java, /masked[\s\S]{0,400}Keluar hari ini/, 'hari ini ikut termask');
  assert.match(java, /setBackgroundResource/, 'latar/chip diganti per tema');
  assert.match(java, /mk_widget_root[\s\S]{0,80}openAppIntent/, 'ketuk widget membuka aplikasi');
  assert.doesNotMatch(javaNoComment, /supabase|http|token|fetch/i, 'widget tanpa jaringan/Supabase/token');
});

test('G9 kontras: semua teks tiap tema lolos WCAG AA 4,5:1', () => {
  for (const t of THEMES) {
    const p = PALETTE[t];
    for (const [role, fg, bg] of [
      ['brand', p.brand, p.bg], ['ink', p.ink, p.bg], ['muted', p.muted, p.bg],
      ['chip', p.chipText, p.chip], ['runway-aman', p.aman, p.bg],
      ['runway-hati', p.hati || '#92400E', p.bg], ['runway-defisit', p.defisit || '#BE123C', p.bg]
    ]) {
      assert.ok(contrast(fg, bg) >= 4.5, `${t}/${role} ${fg} di ${bg} = ${contrast(fg, bg).toFixed(2)}:1 harus >= 4,5:1`);
    }
    // Drawable sungguhan memakai warna palet yang diuji ini.
    const bgXml = fs.readFileSync(`scripts/android-widget/res-drawable/mk_widget_bg_${t}.xml`, 'utf8');
    const chipXml = fs.readFileSync(`scripts/android-widget/res-drawable/mk_widget_chip_${t}.xml`, 'utf8');
    assert.ok(bgXml.toUpperCase().includes(p.bg.toUpperCase()), `bg ${t} harus ${p.bg}`);
    assert.ok(chipXml.toUpperCase().includes(p.chip.toUpperCase()), `chip ${t} harus ${p.chip}`);
  }
  // Radius identitas: Pixel kotak, Pink paling bulat.
  assert.match(fs.readFileSync('scripts/android-widget/res-drawable/mk_widget_bg_pixel.xml', 'utf8'), /radius="0dp"/);
  assert.match(fs.readFileSync('scripts/android-widget/res-drawable/mk_widget_bg_pink.xml', 'utf8'), /radius="28dp"/);
});

test('G9 layout: hierarki jelas, teks tidak terpotong, dua ukuran masuk akal', () => {
  const l42 = fs.readFileSync('scripts/android-widget/res-layout/mk_widget_4x2.xml', 'utf8');
  const l22 = fs.readFileSync('scripts/android-widget/res-layout/mk_widget_2x2.xml', 'utf8');
  for (const layout of [l42, l22]) {
    for (const id of ['mk_widget_root', 'mk_widget_brand', 'mk_widget_label', 'mk_widget_saldo', 'mk_widget_today', 'mk_widget_runway', 'mk_widget_updated']) {
      assert.match(layout, new RegExp(`@\\+id/${id}`), `id ${id}`);
    }
    assert.match(layout, /Saldo Rupiah/, 'label mata uang jelas (G5)');
    assert.match(layout, /Keluar hari ini/);
    // Setiap TextView ber-maxLines + ellipsize (tidak terpotong kasar).
    const textViews = layout.match(/<TextView[\s\S]*?\/>/g) || [];
    assert.ok(textViews.length >= 6);
    for (const tv of textViews) {
      assert.match(tv, /android:maxLines=/, 'TextView wajib maxLines');
      assert.match(tv, /android:ellipsize="end"/, 'TextView wajib ellipsize');
    }
  }
  assert.match(l42, /@\+id\/mk_widget_record/, '4x2 punya chip Catat');
  assert.doesNotMatch(l22, /mk_widget_record/, '2x2 tanpa chip (ruang sempit)');
});

test('G9 Pengaturan: pemilih 6 tema persisten + push snapshot; copy ID+EN ada', () => {
  const account = fs.readFileSync('web/ui-feat-account.js', 'utf8');
  assert.match(account, /name="acc-widget-theme"/, 'radio tema widget di Pengaturan');
  for (const t of THEMES) assert.match(account, new RegExp(`'${t}'`), `opsi ${t}`);
  assert.match(account, /setWidgetTheme\(val\.widgetTheme\)/, 'tema disimpan via widget-snapshot');
  assert.match(account, /widgetTheme: widgetThemeEl/, 'preConfirm membawa tema');
  const i18n = fs.readFileSync('src/i18n.html', 'utf8');
  assert.equal((i18n.match(/'widget\.theme':/g) || []).length, 2, 'widget.theme ID+EN');
  assert.equal((i18n.match(/'widget\.theme_hint':/g) || []).length, 2, 'widget.theme_hint ID+EN');
  assert.match(i18n, /Widget theme/);
  assert.match(i18n, /Tema widget/);
});

test('G9 patch: drawable 6 tema ikut disalin ke android/', () => {
  const patch = fs.readFileSync('scripts/patch-android-project.mjs', 'utf8');
  assert.match(patch, /mk_widget_bg_\$\{theme\}/);
  assert.match(patch, /mk_widget_chip_\$\{theme\}/);
  for (const t of THEMES) assert.match(patch, new RegExp(`'${t}'`));
});
