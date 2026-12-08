// Efek suara pixel + getar halus — Gelombang 8 update besar
// (8 Des 2026): klik 8-bit aksi utama, koin saat tersimpan, bunyi
// hapus/gagal, getar Capacitor/web. Hanya tema Pixel/Materia.
// Koreksi Liandi 8 Des 18:52 WIB: SFX TIDAK ikut slider volume
// musik maupun tombol Bisu musik (itu hanya backsound) — gain
// tetap, keras-lembut ikut volume HP; sakelar efek terpisah
// throttle anti-spam, reduced-motion mematikan getar.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadSfx(opts) {
  const o = Object.assign({ storage: {}, theme: 'theme-pixel', reducedMotion: false, native: false }, opts || {});
  const store = Object.assign({}, o.storage);
  const listeners = {};
  const oscillators = [];
  const vibrateCalls = [];
  const hapticCalls = [];
  const gainPeaks = [];
  class FakeAudioContext {
    constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
    createGain() {
      return {
        gain: {
          value: 0,
          setValueAtTime() {}, linearRampToValueAtTime() {},
          exponentialRampToValueAtTime(v) { if (v > 0.001) gainPeaks.push(v); }, cancelScheduledValues() {}
        },
        connect() {}
      };
    }
    createOscillator() {
      const osc = { type: '', frequency: { value: 0 }, connect() {}, start() {}, stop() {} };
      oscillators.push(osc);
      return osc;
    }
    resume() { return Promise.resolve(); }
  }
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    AudioContext: FakeAudioContext,
    isDataReady: true,
    navigator: { vibrate: (p) => { vibrateCalls.push(p); return true; } },
    matchMedia: (q) => ({ matches: o.reducedMotion && /prefers-reduced-motion/.test(q) }),
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); }
    },
    sessionStorage: { getItem: () => null },
    document: {
      visibilityState: 'visible',
      readyState: 'complete',
      body: {},
      documentElement: { classList: { contains: (c) => c === o.theme } },
      addEventListener: (type, fn) => { listeners[type] = fn; },
      getElementById: () => null
    },
    addEventListener: () => {}
  };
  if (o.native) {
    sandbox.Capacitor = { isNativePlatform: () => true };
    sandbox.triggerHaptic = (kind) => { hapticCalls.push(kind); };
  }
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/ui-pixel-bgm.js', 'utf8'), sandbox);
  // Sentuhan pertama pengguna (syarat autoplay).
  if (listeners.pointerdown) listeners.pointerdown();
  return { sandbox, store, listeners, oscillators, vibrateCalls, hapticCalls, gainPeaks };
}

test('pixel-sfx: helper murni — hanya Pixel/Materia, SFX lepas dari bisu/slider musik', () => {
  const { sandbox } = loadSfx();
  const pure = sandbox.__mkPixelBgmPure;
  const ok = {
    theme: 'theme-pixel', muted: false, sfxEnabled: true, interacted: true,
    visible: true, locked: false, ready: true, volume: 30, reducedMotion: false
  };
  assert.equal(pure.shouldPlaySfx(ok), true);
  for (const theme of ['', 'theme-pink', 'theme-blue', 'theme-ramp']) {
    assert.equal(pure.shouldPlaySfx({ ...ok, theme }), false, `tema ${theme || 'Forest'} tidak boleh berbunyi`);
    assert.equal(pure.shouldHaptic({ ...ok, theme }), false, `tema ${theme || 'Forest'} tidak boleh bergetar`);
  }
  assert.equal(pure.shouldPlaySfx({ ...ok, muted: true }), true, 'Bisu musik tidak membungkam SFX');
  assert.equal(pure.shouldPlaySfx({ ...ok, sfxEnabled: false }), false, 'sakelar efek mati = tidak bunyi');
  assert.equal(pure.shouldPlaySfx({ ...ok, volume: 0 }), true, 'slider musik 0: SFX tetap bunyi');
  assert.equal(pure.shouldPlaySfx({ ...ok, interacted: false }), false, 'sebelum sentuhan pertama dilarang');
  assert.equal(pure.shouldPlaySfx({ ...ok, visible: false }), false);
  assert.equal(pure.shouldPlaySfx({ ...ok, locked: true }), false, 'layar kunci = diam');
  assert.equal(pure.shouldPlaySfx({ ...ok, ready: false }), false);
  // Getar: ikut sakelar + reduced-motion, tidak ikut bisu/volume.
  assert.equal(pure.shouldHaptic(ok), true);
  assert.equal(pure.shouldHaptic({ ...ok, muted: true }), true, 'getar bukan bunyi');
  assert.equal(pure.shouldHaptic({ ...ok, sfxEnabled: false }), false);
  assert.equal(pure.shouldHaptic({ ...ok, reducedMotion: true }), false, 'reduced-motion = tanpa getar');
  assert.equal(pure.shouldHaptic({ ...ok, locked: true }), false);
  // Gain SFX tetap wajar, tidak membaca slider musik.
  assert.equal(pure.SFX_GAIN, 0.08);
  assert.equal(pure.sfxGainForVolume, undefined, 'tidak ada lagi gain SFX dari volume musik');
  // Semua bunyi pendek (< 350 md) dan klik paling pendek.
  for (const [kind, spec] of Object.entries(pure.SFX_NOTES)) {
    const total = Math.max(...spec.notes.map((n) => n[1] + n[2]));
    assert.ok(total < 0.35, `${kind} terlalu panjang: ${total} dtk`);
  }
});

test('pixel-sfx: koin bunyi + getar; slider 0/Bisu musik SFX tetap; tema lain diam', () => {
  const a = loadSfx();
  const r1 = a.sandbox.mkPixelFeedback('coin');
  assert.equal(r1.heard, true);
  assert.equal(r1.felt, true);
  assert.equal(a.oscillators.length, 2, 'koin = dua nada');
  assert.equal(JSON.stringify(a.vibrateCalls), '[[12]]', 'getar web fallback halus');
  // Slider musik 0 + Bisu musik: SFX tetap bunyi di gain tetap.
  a.sandbox.setPixelBgmVolume(0);
  a.sandbox.togglePixelBgmMute();
  assert.equal(a.sandbox.mkPixelBgm.getState().muted, true);
  const r2 = a.sandbox.mkPixelFeedback('delete');
  assert.equal(r2.heard, true, 'Bisu/slider musik tidak membungkam SFX');
  assert.ok(a.gainPeaks.length > 0 && a.gainPeaks.every((v) => v === 0.08),
    `gain SFX tetap 0,08 di semua posisi slider: ${a.gainPeaks}`);
  // Tema non-Pixel: tidak bunyi, tidak getar.
  const b = loadSfx({ theme: 'theme-blue' });
  const r3 = b.sandbox.mkPixelFeedback('coin');
  assert.equal(r3.heard, false);
  assert.equal(r3.felt, false);
  assert.equal(b.oscillators.length, 0);
  assert.equal(b.vibrateCalls.length, 0);
});

test('pixel-sfx: throttle — klik beruntun dan koin rapat tidak menumpuk', () => {
  const a = loadSfx();
  assert.equal(a.sandbox.mkPixelFeedback('click').heard, true);
  assert.equal(a.sandbox.mkPixelFeedback('click').heard, false, 'klik kedua < 90 md ditahan');
  assert.equal(a.sandbox.mkPixelFeedback('coin').heard, true);
  assert.equal(a.sandbox.mkPixelFeedback('coin').heard, false, 'koin kedua < 400 md ditahan');
  assert.equal(a.sandbox.mkPixelFeedback('click').heard, false, 'klik tidak menimpa koin yang baru bunyi');
  assert.equal(a.vibrateCalls.length, 1, 'getar koin juga tidak berulang rapat');
});

test('pixel-sfx: sakelar efek persisten dan mematikan bunyi + getar', () => {
  const a = loadSfx();
  assert.equal(a.sandbox.mkPixelBgm.getState().sfxEnabled, true, 'bawaan nyala');
  a.sandbox.togglePixelSfx();
  assert.equal(a.store.mk_pixel_sfx_enabled, '0');
  const r = a.sandbox.mkPixelFeedback('coin');
  assert.equal(r.heard, false);
  assert.equal(r.felt, false);
  // Sesi berikutnya membaca preferensi yang sama.
  const again = loadSfx({ storage: a.store });
  assert.equal(again.sandbox.mkPixelBgm.getState().sfxEnabled, false);
  assert.equal(again.sandbox.mkPixelFeedback('coin').heard, false);
});

test('pixel-sfx: getar native Capacitor; reduced-motion mematikan getar saja', () => {
  const n = loadSfx({ native: true });
  const rn = n.sandbox.mkPixelFeedback('coin');
  assert.equal(rn.felt, true);
  assert.equal(JSON.stringify(n.hapticCalls), '["success"]', 'native memakai Capacitor Haptics');
  assert.equal(n.vibrateCalls.length, 0, 'native tidak jatuh ke navigator.vibrate');
  const rm = loadSfx({ reducedMotion: true });
  const rr = rm.sandbox.mkPixelFeedback('error');
  assert.equal(rr.heard, true, 'bunyi lembut tetap (bukan gerakan)');
  assert.equal(rr.felt, false, 'reduced-motion = tanpa getar');
  assert.equal(rm.vibrateCalls.length, 0);
});

test('pixel-sfx: klik hanya aksi utama, bukan semua sentuhan', () => {
  const a = loadSfx();
  const clickOn = (action, extra) => {
    const el = {
      disabled: false,
      getAttribute: (name) => (name === 'data-action' ? action : (extra && extra[name]) || null)
    };
    a.listeners.click({ target: { closest: () => el } });
  };
  clickOn('switchView');
  assert.equal(a.oscillators.length, 2, 'navigasi utama berbunyi klik');
  const before = a.oscillators.length;
  clickOn('pickFormCategory');
  clickOn('insertNominalCalcOp');
  clickOn('setTheme');
  clickOn('togglePixelBgmMute');
  assert.equal(a.oscillators.length, before, 'chip/kalkulator/tema/bisu tidak berbunyi');
});

test('pixel-sfx: kontrol Pengaturan + i18n ID/EN + kait form + tanpa berkas eksternal', () => {
  const settings = fs.readFileSync('src/settings.html', 'utf8');
  assert.match(settings, /id="pixelSfxToggleBtn"[^>]*data-action="togglePixelSfx"[^>]*aria-pressed=/);
  assert.match(settings, /data-i18n="settings\.pixel_sfx"/);
  const i18n = fs.readFileSync('src/i18n.html', 'utf8');
  for (const key of ['settings.pixel_sfx', 'settings.pixel_sfx_sub', 'settings.pixel_sfx_on', 'settings.pixel_sfx_off']) {
    assert.equal((i18n.match(new RegExp(`'${key.replace('.', '\\.')}':`, 'g')) || []).length, 2, `kunci ${key} ID + EN`);
  }
  const form = fs.readFileSync('web/ui-form.js', 'utf8');
  assert.match(form, /mkPixelFeedback\('coin'\)/, 'koin saat transaksi tersimpan');
  assert.match(form, /mkPixelFeedback\('delete'\)/, 'bunyi hapus setelah terhapus');
  assert.ok((form.match(/mkPixelFeedback\('error'\)/g) || []).length >= 2, 'bunyi gagal validasi + gagal simpan');
  const bgm = fs.readFileSync('web/ui-pixel-bgm.js', 'utf8');
  assert.match(bgm, /createOscillator/, 'sintesis lokal WebAudio');
  assert.doesNotMatch(bgm, /https?:\/\//, 'tidak ada URL/berkas eksternal');
  assert.match(bgm, /triggerHaptic/, 'getar native Capacitor Haptics');
  assert.match(bgm, /navigator|nav\.vibrate/, 'fallback getar web');
  assert.match(bgm, /prefers-reduced-motion/, 'hormati reduced-motion');
});
