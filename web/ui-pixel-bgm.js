// @depends-on: ui-state.js
/* ============================================================
   BACKSOUND TEMA PIXEL — v3.20.61 (permintaan Liandi 7 Des 2026)

   Musik chiptune orisinal buatan Paijo (mix tiga preview: Warung
   Santai + Kota Kecil Ceria + Arcade Nabung, diaransemen ulang jadi
   satu loop 46,5 detik; aman lisensi, bukan karya pihak ketiga).
   Berkas: web/pixel/pixel-backsound.mp3 → build menyalinnya ke
   dist/vendor/pixel/ dan service worker mem-precache-nya, jadi
   jalan offline di PWA + Capacitor tanpa CDN.

   Aturan main (dijanjikan ke Liandi, jangan dilonggarkan):
   - HANYA bunyi saat tema Pixel aktif; ganti tema = fade out berhenti.
   - Mulai hanya setelah sentuhan/klik pertama pengguna (aturan
     autoplay browser) — tidak pernah bunyi sendiri saat aplikasi
     dibuka, termasuk bila tema Pixel tersimpan dari sesi lalu.
   - Tombol bisu + volume di Pengaturan, persisten di localStorage,
     volume bawaan kecil.
   - Jeda saat tab/aplikasi disembunyikan dan saat terkunci PIN /
     belum masuk; lanjut lagi saat terlihat + Pixel + tidak bisu.
   - Loop mulus via WebAudio (decodeAudioData + buffer loop);
     gagal muat audio = aplikasi tetap jalan normal, tanpa error
     yang mengganggu pengguna.
   ============================================================ */
(function (root) {
  'use strict';

  var ASSET_URL = './vendor/pixel/pixel-backsound.mp3';
  var MUTE_KEY = 'mk_pixel_bgm_muted';
  var VOLUME_KEY = 'mk_pixel_bgm_volume';
  var DEFAULT_VOLUME = 30; // skala slider 0–100, sengaja kecil
  var FADE_SECONDS = 0.6;

  // --- Helper murni (diuji di tests/pixel-backsound.test.js) ---
  function clampVolume(v) {
    var n = Number(v);
    if (!Number.isFinite(n)) return DEFAULT_VOLUME;
    return Math.min(100, Math.max(0, Math.round(n)));
  }
  // Slider 100 pun tidak full-scale: backsound tidak boleh mengalahkan
  // suara lain. Kurva kuadratik supaya ujung bawah slider terasa halus.
  function gainForVolume(v) {
    var f = clampVolume(v) / 100;
    return f * f * 0.6;
  }
  function shouldPlay(state) {
    return Boolean(state)
      && state.theme === 'theme-pixel'
      && !state.muted
      && state.interacted === true
      && state.visible !== false
      && !state.locked
      && state.ready === true;
  }
  root.__mkPixelBgmPure = {
    ASSET_URL: ASSET_URL,
    MUTE_KEY: MUTE_KEY,
    VOLUME_KEY: VOLUME_KEY,
    DEFAULT_VOLUME: DEFAULT_VOLUME,
    clampVolume: clampVolume,
    gainForVolume: gainForVolume,
    shouldPlay: shouldPlay
  };

  function storageGet(key) {
    try { return root.localStorage ? root.localStorage.getItem(key) : null; } catch (_) { return null; }
  }
  function storageSet(key, value) {
    try { if (root.localStorage) root.localStorage.setItem(key, value); } catch (_) { /* abaikan */ }
  }

  var muted = storageGet(MUTE_KEY) === '1';
  var volume = clampVolume(storageGet(VOLUME_KEY) === null ? DEFAULT_VOLUME : storageGet(VOLUME_KEY));
  var interacted = false;
  var ctx = null;
  var gainNode = null;
  var source = null;
  var buffer = null;
  var bufferPromise = null;
  var playing = false;
  var starting = false;
  var stopTimer = null;

  function currentTheme() {
    try {
      var cls = root.document && root.document.documentElement && root.document.documentElement.classList;
      if (cls && typeof cls.contains === 'function') {
        return cls.contains('theme-pixel') ? 'theme-pixel' : (storageGet('theme') || '');
      }
    } catch (_) { /* abaikan */ }
    return storageGet('theme') || '';
  }

  function isLocked() {
    try {
      var doc = root.document;
      if (doc && typeof doc.getElementById === 'function' && doc.getElementById('mkPinLockOverlay')) return true;
      var hasPin = Boolean(storageGet('mk_app_pin_hash'));
      var unlocked = false;
      try { unlocked = Boolean(root.sessionStorage) && root.sessionStorage.getItem('mk_pin_unlocked') === '1'; } catch (_) { /* abaikan */ }
      return hasPin && !unlocked;
    } catch (_) { return false; }
  }

  function desiredState(themeOverride) {
    var doc = root.document;
    return {
      theme: typeof themeOverride === 'string' ? themeOverride : currentTheme(),
      muted: muted,
      interacted: interacted,
      visible: !doc || doc.visibilityState === undefined || doc.visibilityState === 'visible',
      locked: isLocked(),
      ready: Boolean(root.isDataReady || root.__mkDemoMode)
    };
  }

  function ensureContext() {
    if (ctx) return ctx;
    var AC = root.AudioContext || root.webkitAudioContext;
    if (typeof AC !== 'function') return null;
    ctx = new AC();
    gainNode = ctx.createGain();
    gainNode.gain.value = 0;
    gainNode.connect(ctx.destination);
    return ctx;
  }

  function loadBuffer() {
    if (buffer) return Promise.resolve(buffer);
    if (bufferPromise) return bufferPromise;
    var context = ensureContext();
    if (!context || typeof root.fetch !== 'function') return Promise.resolve(null);
    bufferPromise = root.fetch(ASSET_URL)
      .then(function (res) {
        if (!res || !res.ok) throw new Error('backsound tidak ditemukan');
        return res.arrayBuffer();
      })
      .then(function (data) { return context.decodeAudioData(data); })
      .then(function (decoded) { buffer = decoded; return buffer; })
      .catch(function (err) {
        // Gagal muat = diam saja; aplikasi tidak boleh terganggu.
        if (root.console && root.console.warn) root.console.warn('[pixel-bgm] gagal memuat backsound:', err);
        bufferPromise = null;
        return null;
      });
    return bufferPromise;
  }

  function rampGain(target, seconds) {
    if (!ctx || !gainNode) return;
    var now = ctx.currentTime;
    try {
      gainNode.gain.cancelScheduledValues(now);
      gainNode.gain.setValueAtTime(gainNode.gain.value, now);
      gainNode.gain.linearRampToValueAtTime(target, now + seconds);
    } catch (_) {
      gainNode.gain.value = target;
    }
  }

  function startPlayback() {
    if (playing || starting) return;
    var context = ensureContext();
    if (!context) return;
    starting = true;
    var resume = context.state === 'suspended' && typeof context.resume === 'function'
      ? context.resume().catch(function () { /* abaikan */ })
      : Promise.resolve();
    Promise.all([resume, loadBuffer()]).then(function (results) {
      starting = false;
      var decoded = results[1];
      if (!decoded || playing) return;
      // Keadaan bisa berubah selama fetch/decode (ganti tema, bisu,
      // tab disembunyikan, terkunci) — periksa ulang sebelum bunyi.
      if (!shouldPlay(desiredState())) return;
      if (stopTimer) { root.clearTimeout(stopTimer); stopTimer = null; }
      source = context.createBufferSource();
      source.buffer = decoded;
      source.loop = true;
      source.connect(gainNode);
      source.start(0);
      playing = true;
      rampGain(gainForVolume(volume), FADE_SECONDS);
    }).catch(function () { starting = false; });
  }

  function stopPlayback(immediate) {
    if (!playing || !source) { playing = false; return; }
    var src = source;
    source = null;
    playing = false;
    if (immediate || !ctx) {
      try { src.stop(0); } catch (_) { /* abaikan */ }
      if (gainNode) gainNode.gain.value = 0;
      return;
    }
    rampGain(0, FADE_SECONDS);
    stopTimer = root.setTimeout(function () {
      stopTimer = null;
      try { src.stop(0); } catch (_) { /* abaikan */ }
    }, FADE_SECONDS * 1000 + 60);
  }

  function sync(themeOverride) {
    syncSettingsUi();
    if (shouldPlay(desiredState(themeOverride))) startPlayback();
    else stopPlayback(false);
  }

  function markInteracted() {
    if (interacted) return;
    interacted = true;
    sync();
  }

  function setMuted(next) {
    muted = Boolean(next);
    storageSet(MUTE_KEY, muted ? '1' : '0');
    sync();
  }

  function setVolume(next) {
    volume = clampVolume(next);
    storageSet(VOLUME_KEY, String(volume));
    if (volume > 0 && muted) {
      // Menggeser volume dari keadaan bisu = pengguna ingin dengar.
      muted = false;
      storageSet(MUTE_KEY, '0');
    }
    if (playing) rampGain(gainForVolume(volume), 0.15);
    sync();
  }

  function syncSettingsUi() {
    var doc = root.document;
    if (!doc || typeof doc.getElementById !== 'function') return;
    var btn = doc.getElementById('pixelBgmMuteBtn');
    if (btn) {
      btn.setAttribute('aria-pressed', String(muted));
      var label = doc.getElementById('pixelBgmMuteLabel');
      if (label) {
        var key = muted ? 'settings.pixel_bgm_off' : 'settings.pixel_bgm_on';
        label.textContent = typeof root.t === 'function' ? root.t(key) : (muted ? 'Bisu' : 'Bunyi');
      }
      var icon = doc.getElementById('pixelBgmMuteIcon');
      if (icon) icon.className = 'ph ' + (muted ? 'ph-speaker-slash' : 'ph-speaker-high') + ' text-lg';
    }
    var slider = doc.getElementById('pixelBgmVolume');
    if (slider && doc.activeElement !== slider && Number(slider.value) !== volume) {
      slider.value = String(volume);
    }
  }

  // --- Pemasangan listener (sekali, idempotent) ---
  if (root.document && typeof root.document.addEventListener === 'function'
    && !root.__mkPixelBgmInstalled) {
    root.__mkPixelBgmInstalled = true;
    var doc = root.document;
    doc.addEventListener('pointerdown', markInteracted, { passive: true });
    doc.addEventListener('keydown', markInteracted);
    doc.addEventListener('visibilitychange', function () {
      if (doc.visibilityState !== 'visible') stopPlayback(true);
      else sync();
    });
    if (typeof root.addEventListener === 'function') {
      root.addEventListener('pagehide', function () { stopPlayback(true); });
    }
    // Layar kunci PIN muncul/hilang sebagai overlay di DOM: amati
    // supaya musik berhenti saat terkunci dan lanjut setelah dibuka
    // (klik membuka PIN sudah terhitung interaksi pertama).
    if (typeof root.MutationObserver === 'function' && doc.body) {
      var observer = new root.MutationObserver(function () { sync(); });
      observer.observe(doc.body, { childList: true });
    }
    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', function () { syncSettingsUi(); });
    } else {
      syncSettingsUi();
    }
  }

  root.mkPixelBgm = {
    sync: sync,
    setMuted: setMuted,
    setVolume: setVolume,
    getState: function () {
      return {
        muted: muted,
        volume: volume,
        interacted: interacted,
        playing: playing,
        contextState: ctx ? ctx.state : 'none',
        desired: shouldPlay(desiredState())
      };
    }
  };
  // Aksi delegasi dari Pengaturan (data-action di src/settings.html).
  root.togglePixelBgmMute = function () { markInteracted(); setMuted(!muted); };
  root.setPixelBgmVolume = function (value) { markInteracted(); setVolume(value); };
})(typeof window !== 'undefined' ? window : globalThis);
