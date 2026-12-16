// Backsound tema Pixel v3.20.61 (permintaan Liandi 7 Des 2026):
// musik orisinal chiptune HANYA bunyi saat tema Pixel aktif, mulai
// setelah interaksi pertama, bisu/volume persisten, berhenti saat
// tersembunyi/terkunci, aset ikut build + precache (offline).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadBgm(storage, extra) {
  const store = Object.assign({}, storage || {});
  const listeners = {};
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); }
    },
    sessionStorage: { getItem: () => null },
    document: {
      visibilityState: 'visible',
      readyState: 'complete',
      body: {},
      documentElement: { classList: { contains: (c) => c === 'theme-pixel' } },
      addEventListener: (type, fn) => { listeners[type] = fn; },
      getElementById: () => null
    },
    addEventListener: () => {},
    ...(extra || {})
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/ui-pixel-bgm.js', 'utf8'), sandbox);
  return { sandbox, store, listeners };
}

test('pixel-bgm: shouldPlay hanya tema Pixel + interaksi + terlihat + tidak terkunci/bisu', () => {
  const { sandbox } = loadBgm();
  const ok = { theme: 'theme-pixel', muted: false, interacted: true, visible: true, locked: false, ready: true };
  assert.equal(sandbox.__mkPixelBgmPure.shouldPlay(ok), true);
  for (const theme of ['', 'theme-pink', 'theme-blue', 'theme-ramp', 'theme-indigo', 'theme-mission']) {
    assert.equal(sandbox.__mkPixelBgmPure.shouldPlay({ ...ok, theme }), false, `tema ${theme || 'Forest'} tidak boleh bunyi`);
  }
  assert.equal(sandbox.__mkPixelBgmPure.shouldPlay({ ...ok, interacted: false }), false, 'autoplay sebelum sentuhan pertama dilarang');
  assert.equal(sandbox.__mkPixelBgmPure.shouldPlay({ ...ok, muted: true }), false);
  assert.equal(sandbox.__mkPixelBgmPure.shouldPlay({ ...ok, visible: false }), false, 'tab tersembunyi = jeda');
  assert.equal(sandbox.__mkPixelBgmPure.shouldPlay({ ...ok, locked: true }), false, 'layar kunci PIN = diam');
  assert.equal(sandbox.__mkPixelBgmPure.shouldPlay({ ...ok, ready: false }), false, 'belum masuk/data belum siap = diam');
});

test('pixel-bgm: volume bawaan kecil, clamp, gain tidak full-scale', () => {
  const { sandbox } = loadBgm();
  const pure = sandbox.__mkPixelBgmPure;
  assert.equal(pure.DEFAULT_VOLUME, 30);
  assert.equal(pure.clampVolume(-5), 0);
  assert.equal(pure.clampVolume(250), 100);
  assert.equal(pure.clampVolume('bukan-angka'), pure.DEFAULT_VOLUME);
  assert.ok(pure.gainForVolume(30) < 0.1, 'volume bawaan harus kecil');
  assert.ok(pure.gainForVolume(100) <= 0.6, 'slider penuh pun tidak full-scale');
  assert.equal(pure.gainForVolume(0), 0);
});

test('pixel-bgm: preferensi bisu/volume persisten di localStorage', () => {
  const { sandbox, store } = loadBgm();
  assert.equal(sandbox.mkPixelBgm.getState().muted, false);
  assert.equal(sandbox.mkPixelBgm.getState().volume, 30);
  sandbox.togglePixelBgmMute();
  assert.equal(store.mk_pixel_bgm_muted, '1');
  assert.equal(sandbox.mkPixelBgm.getState().muted, true);
  sandbox.setPixelBgmVolume('55');
  assert.equal(store.mk_pixel_bgm_volume, '55');
  assert.equal(store.mk_pixel_bgm_muted, '0', 'menggeser volume dari bisu = ingin dengar');
  // Sesi berikutnya membaca preferensi yang sama.
  const again = loadBgm(store);
  assert.equal(again.sandbox.mkPixelBgm.getState().volume, 55);
  assert.equal(again.sandbox.mkPixelBgm.getState().muted, false);
});

test('pixel-bgm: aset terdaftar di build/precache, kontrol Pengaturan + i18n + CSP', () => {
  const build = fs.readFileSync('build.mjs', 'utf8');
  assert.match(build, /'ui-shell\.js',[\s\S]*?'ui-pixel-bgm\.js',\s*'ui-dashboard\.js'/,
    'ui-pixel-bgm.js harus terdaftar di UI_CORE setelah ui-shell');
  assert.match(build, /pixel-backsound\.mp3/, 'build harus memverifikasi aset backsound (gerbang vendor Pixel)');
  const asset = fs.statSync('web/pixel/pixel-backsound.mp3');
  assert.ok(asset.size > 100000 && asset.size < 1000000,
    `aset backsound wajar untuk APK/precache, ketemu ${asset.size} byte`);
  const bgm = fs.readFileSync('web/ui-pixel-bgm.js', 'utf8');
  assert.match(bgm, /vendor\/pixel\/pixel-backsound\.mp3/, 'aset dimuat lokal (bukan CDN)');
  assert.doesNotMatch(bgm, /https?:\/\//, 'tidak ada URL eksternal di modul backsound');
  assert.match(bgm, /decodeAudioData/, 'loop mulus via WebAudio');
  assert.match(bgm, /visibilitychange/, 'jeda saat tab disembunyikan');
  assert.match(bgm, /mkPinLockOverlay/, 'diam di layar kunci PIN');
  const settings = fs.readFileSync('src/settings.html', 'utf8');
  assert.match(settings, /id="pixelBgmMuteBtn"[^>]*data-action="togglePixelBgmMute"/);
  assert.match(settings, /id="pixelBgmVolume"[^>]*data-action="setPixelBgmVolume"/);
  const i18n = fs.readFileSync('src/i18n.html', 'utf8');
  assert.equal((i18n.match(/'settings\.pixel_bgm':/g) || []).length, 2, 'kunci i18n ID + EN');
  assert.match(fs.readFileSync('src/Index.html', 'utf8'), /media-src 'self'/, 'CSP mengizinkan media lokal saja');
  assert.match(fs.readFileSync('web/ui-shell.js', 'utf8'), /mkPixelBgm\.sync\(theme\)/,
    'ganti tema harus menyinkronkan backsound');
});

test('pixel-bgm v3.21.1: tiga lagu BERURUTAN, bukan mix menumpuk', () => {
  // Koreksi Liandi 8 Des 2026: mix lama mengaransemen tiga melodi
  // jadi satu (terasa menumpuk, tempo ngawur). Aset baru = tiga lagu
  // asli utuh bergantian, jeda 0,6 dtk, loop 47,8 dtk.
  const bgm = fs.readFileSync('web/ui-pixel-bgm.js', 'utf8');
  assert.match(bgm, /BERURUTAN satu per satu/);
  assert.match(bgm, /Kota Kecil Ceria → Warung Santai → Arcade Nabung/);
  assert.match(bgm, /47,8 detik/);
  assert.doesNotMatch(bgm, /46,5 detik/, 'komentar mix lama harus hilang');
  const asset = fs.statSync('web/pixel/pixel-backsound.mp3');
  assert.equal(asset.size, 574320, 'aset berurutan 47,78 dtk 96 kbps mono');
});

test('pixel-bgm v3.21.1: kontrol backsound terjangkau di demo tanpa membuka gerbang akun', () => {
  const shell = fs.readFileSync('web/ui-shell.js', 'utf8');
  assert.match(shell, /id="demoPixelBgmMuteBtn"[^>]*data-action="togglePixelBgmMute"/,
    'tombol Bunyi/Bisu di banner demo');
  assert.match(shell, /id="demoPixelBgmVolume"[^>]*data-action="setPixelBgmVolume"/,
    'slider volume di banner demo');
  assert.match(shell, /mkPixelBgm\.syncSettingsUi\(\)/, 'banner menyinkronkan label/volume tersimpan');
  // Gerbang demo TIDAK dilonggarkan: Pengaturan/akun tetap terkunci.
  const allowed = shell.match(/DEMO_ALLOWED_VIEWS = new Set\(\[([^\]]+)\]\)/);
  assert.ok(allowed && !allowed[1].includes("'settings'"), 'view settings tetap digerbang di demo');
  const bgm = fs.readFileSync('web/ui-pixel-bgm.js', 'utf8');
  assert.match(bgm, /demoPixelBgmMuteBtn/, 'syncSettingsUi menangani kontrol demo');
  assert.match(bgm, /demoPixelBgmVolume/, 'syncSettingsUi menangani slider demo');
});

// S1 penantang PR #91: pemanasan idle gagal sekali tidak boleh
// mematikan backsound se-sesi. Klik Pixel sesudahnya harus fetch
// biasa dan benar-benar playing; decode data pemanasan yang gagal
// (ArrayBuffer ter-detach oleh decodeAudioData) harus fetch ulang.
function fakeAudio(decodeImpl, sources) {
  return class FakeAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 0;
      this.destination = {};
    }
    createGain() {
      return {
        gain: {
          value: 0,
          cancelScheduledValues() {},
          setValueAtTime() {},
          linearRampToValueAtTime() {}
        },
        connect() {}
      };
    }
    decodeAudioData(data) { return decodeImpl(data); }
    createBufferSource() {
      const src = {
        buffer: null,
        loop: false,
        started: false,
        connect() {},
        start() { this.started = true; },
        stop() {}
      };
      sources.push(src);
      return src;
    }
  };
}

async function flushPromises() {
  for (let i = 0; i < 10; i += 1) await new Promise((r) => setImmediate(r));
}

test('S1 regresi: warmup gagal (null/menolak) -> klik Pixel fetch berhasil + playing', async () => {
  for (const makeWarmed of [() => Promise.resolve(null), () => Promise.reject(new Error('warmup gagal'))]) {
    const warmed = makeWarmed();
    const sources = [];
    let fetches = 0;
    const { sandbox, listeners } = loadBgm(null, {
      isDataReady: true,
      __mkPixelBgmDataPromise: warmed,
      fetch: () => {
        fetches += 1;
        return Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) });
      },
      AudioContext: fakeAudio(() => Promise.resolve({ duration: 47.8 }), sources)
    });
    listeners.pointerdown(); // klik/sentuhan pertama di tema Pixel
    await flushPromises();
    assert.equal(fetches, 1, 'fallback fetch biasa jalan sekali');
    assert.equal(sandbox.__mkPixelBgmDataPromise, null, 'janji pemanasan gagal dikosongkan');
    assert.equal(sources.length, 1);
    assert.equal(sources[0].started, true, 'source benar-benar start');
    assert.equal(sandbox.mkPixelBgm.getState().playing, true, 'backsound playing sesudah warmup gagal');
  }
});

test('S1 regresi: decode data pemanasan gagal -> fetch ulang, bukan pakai ArrayBuffer detach', async () => {
  const sources = [];
  let fetches = 0;
  let decodes = 0;
  const { sandbox, listeners } = loadBgm(null, {
    isDataReady: true,
    __mkPixelBgmDataPromise: Promise.resolve(new ArrayBuffer(8)),
    fetch: () => {
      fetches += 1;
      return Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) });
    },
    AudioContext: fakeAudio(() => {
      decodes += 1;
      // Decode pertama gagal (buffer pemanasan ter-detach/rusak),
      // decode hasil fetch ulang berhasil.
      return decodes === 1
        ? Promise.reject(new Error('decode gagal'))
        : Promise.resolve({ duration: 47.8 });
    }, sources)
  });
  listeners.pointerdown();
  await flushPromises();
  assert.equal(decodes, 2, 'decode dicoba lagi dari data segar');
  assert.equal(fetches, 1, 'fetch ulang sesudah decode gagal');
  assert.equal(sandbox.__mkPixelBgmDataPromise, null);
  assert.equal(sandbox.mkPixelBgm.getState().playing, true);
});
