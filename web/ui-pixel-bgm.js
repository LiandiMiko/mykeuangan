// @depends-on: ui-state.js
/* ============================================================
   BACKSOUND TEMA PIXEL — v3.20.61 (permintaan Liandi 7 Des 2026)

   Musik chiptune orisinal buatan Paijo. Sejak v3.21.1 (8 Des 2026,
   koreksi Liandi): tiga lagu asli diputar BERURUTAN satu per satu
   utuh — Kota Kecil Ceria → Warung Santai → Arcade Nabung, jeda
   0,6 detik antarlagu, total loop 47,8 detik. Mix lama yang
   mengaransemen ulang tiga melodi jadi satu ditolak Liandi karena
   terasa menumpuk dan temponya ngawur. Aman lisensi, bukan karya
   pihak ketiga.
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

   EFEK SUARA + GETAR — Gelombang 8 update besar (8 Des 2026):
   klik 8-bit pada aksi utama saja (bukan semua sentuhan), bunyi
   koin saat transaksi tersimpan, bunyi beda untuk hapus dan
   gagal validasi/simpan, getar halus pada simpan/hapus/gagal.
   Suara orisinal disintesis lokal (oscillator square/triangle,
   tanpa berkas eksternal). Koreksi Liandi 8 Des 2026: bunyi
   pencet-pencet mengikuti volume HP saja — slider + tombol Bisu
   hanya mengatur backsound musik, SFX gain tetap dan yang
   mematikannya hanya sakelar efek terpisah yang persisten. Audit skill: motion-design
   (umpan balik mikro 80–120 md, sukses ringkas), UI/UX Pro Max
   (getar hanya konfirmasi penting, jangan tiap ketukan),
   GSAP/reduced-motion (getar mati, bunyi lembut tetap), agency
   reviewer (bunyi bukan satu-satunya umpan balik — toast/dialog/
   fokus tetap ada; throttle anti-spam; aria-pressed).
   ============================================================ */
(function (root) {
  'use strict';

  var ASSET_URL = './vendor/pixel/pixel-backsound.mp3';
  var MUTE_KEY = 'mk_pixel_bgm_muted';
  var VOLUME_KEY = 'mk_pixel_bgm_volume';
  var SFX_KEY = 'mk_pixel_sfx_enabled';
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
  // --- Efek suara (helper murni, diuji di tests/pixel-sfx.test.js) ---
  // Nada orisinal chiptune: [frekuensi Hz, mulai detik, durasi detik].
  // Klik sangat pendek (umpan balik mikro), koin dua nada naik,
  // hapus turun lembut, gagal dua nada rendah. Total < 350 md.
  var SFX_NOTES = {
    click: { type: 'square', notes: [[880, 0, 0.035], [1319, 0.035, 0.05]] },
    coin: { type: 'square', notes: [[988, 0, 0.07], [1319, 0.07, 0.24]] },
    delete: { type: 'triangle', notes: [[392, 0, 0.07], [262, 0.07, 0.09], [196, 0.16, 0.12]] },
    error: { type: 'square', notes: [[220, 0, 0.09], [185, 0.1, 0.14]] }
  };
  // Jeda minimum antar bunyi sejenis: klik cepat beruntun tidak
  // menumpuk jadi berisik; koin/hapus/gagal tidak berulang rapat.
  var SFX_THROTTLE_MS = { click: 90, coin: 400, delete: 400, error: 400 };
  // Getar hanya untuk konfirmasi penting (bukan klik): pola web
  // fallback dalam md; native memakai Capacitor Haptics.
  var HAPTIC_PATTERNS = { coin: [12], delete: [18], error: [15, 60, 15] };
  var HAPTIC_NATIVE_KIND = { coin: 'success', delete: 'light', error: 'warning' };
  // Aksi utama yang boleh berbunyi klik. Sengaja daftar pendek:
  // chip kategori, kalkulator nominal, geser volume, ganti tema,
  // dan sentuhan lain TIDAK berbunyi. Elemen lain bisa ikut lewat
  // atribut data-sfx="click" secara eksplisit.
  var CLICK_ACTIONS = {
    switchView: true, openForm: true, openTransferModal: true,
    openQuickAddMenu: true, openCommandPalette: true
  };
  // Gain SFX tetap (bukan ikut slider musik): keras-lembutnya
  // mengikuti volume HP/sistem. 0,08 terbukti wajar di PR #80.
  var SFX_GAIN = 0.08;
  function shouldPlaySfx(state) {
    return Boolean(state)
      && state.theme === 'theme-pixel'
      && state.sfxEnabled !== false
      && state.interacted === true
      && state.visible !== false
      && !state.locked
      && state.ready === true;
  }
  function shouldHaptic(state) {
    // Getar bukan bunyi: tidak ikut tombol Bisu/slider musik, tetapi ikut
    // sakelar efek, tema Pixel, layar kunci, dan reduced-motion.
    return Boolean(state)
      && state.theme === 'theme-pixel'
      && state.sfxEnabled !== false
      && state.visible !== false
      && !state.locked
      && state.ready === true
      && state.reducedMotion !== true;
  }
  root.__mkPixelBgmPure = {
    ASSET_URL: ASSET_URL,
    MUTE_KEY: MUTE_KEY,
    VOLUME_KEY: VOLUME_KEY,
    SFX_KEY: SFX_KEY,
    DEFAULT_VOLUME: DEFAULT_VOLUME,
    SFX_NOTES: SFX_NOTES,
    SFX_THROTTLE_MS: SFX_THROTTLE_MS,
    HAPTIC_PATTERNS: HAPTIC_PATTERNS,
    CLICK_ACTIONS: CLICK_ACTIONS,
    clampVolume: clampVolume,
    gainForVolume: gainForVolume,
    SFX_GAIN: SFX_GAIN,
    shouldPlay: shouldPlay,
    shouldPlaySfx: shouldPlaySfx,
    shouldHaptic: shouldHaptic
  };

  function storageGet(key) {
    try { return root.localStorage ? root.localStorage.getItem(key) : null; } catch (_) { return null; }
  }
  function storageSet(key, value) {
    try { if (root.localStorage) root.localStorage.setItem(key, value); } catch (_) { /* abaikan */ }
  }

  var muted = storageGet(MUTE_KEY) === '1';
  var sfxEnabled = storageGet(SFX_KEY) !== '0'; // bawaan nyala
  var lastSfxAt = {}; // kind -> timestamp md, untuk throttle
  var duckTimer = null;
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
    function fetchFresh() {
      return root.fetch(ASSET_URL).then(function (res) {
        if (!res || !res.ok) throw new Error('backsound tidak ditemukan');
        return res.arrayBuffer();
      });
    }
    function fetchAndDecode() {
      return fetchFresh().then(function (data) { return context.decodeAudioData(data); });
    }
    // P1: pakai hasil pemanasan idle (scheduleThemeAssetWarmup)
    // bila sudah ada — klik Pixel tidak fetch lagi. S1 penantang:
    // pemanasan gagal sekali (janji null/menolak) tidak boleh
    // mematikan backsound se-sesi — kosongkan janjinya lalu fetch
    // biasa sekarang juga. Decode data pemanasan gagal pun fetch
    // ulang: decodeAudioData men-detach ArrayBuffer, jadi buffer
    // lama tidak bisa dipakai ulang untuk percobaan berikutnya.
    var warmed = root.__mkPixelBgmDataPromise;
    var attempt = warmed
      ? Promise.resolve(warmed).then(function (data) {
          if (root.__mkPixelBgmDataPromise === warmed) root.__mkPixelBgmDataPromise = null;
          if (!data) return fetchAndDecode();
          return context.decodeAudioData(data).catch(function () { return fetchAndDecode(); });
        }, function () {
          if (root.__mkPixelBgmDataPromise === warmed) root.__mkPixelBgmDataPromise = null;
          return fetchAndDecode();
        })
      : fetchAndDecode();
    bufferPromise = attempt
      .then(function (decoded) { buffer = decoded; return buffer; })
      .catch(function (err) {
        // Gagal muat = diam saja; aplikasi tidak boleh terganggu.
        // bufferPromise dikosongkan supaya klik/sync berikutnya
        // mencoba fetch lagi, bukan mengulang kegagalan yang sama.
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

  // Lag menetap sesudah ganti tema di APK (27 Des 2026): AudioContext
  // dulu dibiarkan "running" selamanya sesudah musik/efek berhenti.
  // Di Android itu menjalankan thread audio prioritas tinggi (memproses
  // hening) terus-menerus sampai aplikasi ditutup. Kini konteks
  // di-suspend begitu tidak ada suara, dan dibangunkan lagi saat perlu
  // (startPlayback/playSfx sudah memanggil resume bila suspended).
  var suspendTimer = null;
  function cancelIdleSuspend() {
    if (suspendTimer) { root.clearTimeout(suspendTimer); suspendTimer = null; }
  }
  function scheduleIdleSuspend(delayMs) {
    cancelIdleSuspend();
    if (!ctx || typeof ctx.suspend !== 'function' || typeof root.setTimeout !== 'function') return;
    suspendTimer = root.setTimeout(function () {
      suspendTimer = null;
      if (playing || starting || !ctx || ctx.state !== 'running') return;
      try { ctx.suspend().catch(function () { /* abaikan */ }); } catch (_) { /* abaikan */ }
    }, Math.max(0, delayMs || 0));
  }

  function startPlayback() {
    if (playing || starting) return;
    var context = ensureContext();
    if (!context) return;
    cancelIdleSuspend();
    starting = true;
    var resume = context.state === 'suspended' && typeof context.resume === 'function'
      ? context.resume().catch(function () { /* abaikan */ })
      : Promise.resolve();
    Promise.all([resume, loadBuffer()]).then(function (results) {
      starting = false;
      var decoded = results[1];
      if (!decoded || playing) { if (!playing) scheduleIdleSuspend(250); return; }
      // Keadaan bisa berubah selama fetch/decode (ganti tema, bisu,
      // tab disembunyikan, terkunci) — periksa ulang sebelum bunyi.
      if (!shouldPlay(desiredState())) { scheduleIdleSuspend(250); return; }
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
    if (!playing || !source) {
      playing = false;
      if (!starting) scheduleIdleSuspend(250);
      return;
    }
    var src = source;
    source = null;
    playing = false;
    if (immediate || !ctx) {
      try { src.stop(0); } catch (_) { /* abaikan */ }
      if (gainNode) gainNode.gain.value = 0;
      scheduleIdleSuspend(250);
      return;
    }
    rampGain(0, FADE_SECONDS);
    stopTimer = root.setTimeout(function () {
      stopTimer = null;
      try { src.stop(0); } catch (_) { /* abaikan */ }
      scheduleIdleSuspend(250);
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

  function reducedMotion() {
    try {
      return typeof root.matchMedia === 'function'
        && root.matchMedia('(prefers-reduced-motion: reduce)').matches === true;
    } catch (_) { return false; }
  }

  function sfxState() {
    var state = desiredState();
    state.sfxEnabled = sfxEnabled;
    state.reducedMotion = reducedMotion();
    return state;
  }

  // Turunkan backsound sebentar supaya efek terdengar jelas tanpa
  // menaikkan volume efek; pulihkan ke volume pengguna sesudahnya.
  function duckBacksound(seconds) {
    if (!playing || !ctx || !gainNode) return;
    rampGain(gainForVolume(volume) * 0.35, 0.03);
    if (duckTimer) root.clearTimeout(duckTimer);
    duckTimer = root.setTimeout(function () {
      duckTimer = null;
      if (playing && !muted) rampGain(gainForVolume(volume), 0.18);
    }, Math.max(120, seconds * 1000 + 60));
  }

  function playSfx(kind) {
    var spec = SFX_NOTES[kind];
    if (!spec || !shouldPlaySfx(sfxState())) return false;
    var nowMs = Date.now();
    var throttle = SFX_THROTTLE_MS[kind] || 250;
    if (lastSfxAt[kind] && nowMs - lastSfxAt[kind] < throttle) return false;
    // Klik tidak boleh menimpa bunyi penting yang baru saja bunyi.
    if (kind === 'click') {
      for (var other in lastSfxAt) {
        if (other !== 'click' && nowMs - lastSfxAt[other] < 120) return false;
      }
    }
    var context = ensureContext();
    if (!context || typeof context.createOscillator !== 'function') return false;
    cancelIdleSuspend();
    if (context.state === 'suspended' && typeof context.resume === 'function') {
      context.resume().catch(function () { /* abaikan */ });
    }
    lastSfxAt[kind] = nowMs;
    var peak = SFX_GAIN;
    var startAt = context.currentTime;
    var total = 0;
    try {
      spec.notes.forEach(function (note) {
        var osc = context.createOscillator();
        var env = context.createGain();
        osc.type = spec.type;
        osc.frequency.value = note[0];
        var t0 = startAt + note[1];
        var t1 = t0 + note[2];
        total = Math.max(total, note[1] + note[2]);
        // Envelope pendek: serang 5 md, lepas eksponensial — bunyi
        // 8-bit yang halus, bukan dengung keras yang terpotong.
        env.gain.setValueAtTime(0.0001, t0);
        env.gain.exponentialRampToValueAtTime(peak, t0 + 0.005);
        env.gain.exponentialRampToValueAtTime(0.0001, t1);
        osc.connect(env);
        env.connect(context.destination);
        osc.start(t0);
        osc.stop(t1 + 0.02);
      });
    } catch (_) { return false; }
    duckBacksound(total);
    // Tanpa musik latar: tidurkan konteks lagi sesudah efek selesai.
    if (!playing && !starting) scheduleIdleSuspend(total * 1000 + 400);
    return true;
  }

  function playHaptic(kind) {
    if (!HAPTIC_PATTERNS[kind] || !shouldHaptic(sfxState())) return false;
    var nowMs = Date.now();
    if (lastSfxAt['haptic:' + kind] && nowMs - lastSfxAt['haptic:' + kind] < 400) return false;
    lastSfxAt['haptic:' + kind] = nowMs;
    try {
      var native = Boolean(root.Capacitor
        && typeof root.Capacitor.isNativePlatform === 'function'
        && root.Capacitor.isNativePlatform());
      if (native && typeof root.triggerHaptic === 'function') {
        root.triggerHaptic(HAPTIC_NATIVE_KIND[kind]);
        return true;
      }
      var nav = root.navigator;
      if (nav && typeof nav.vibrate === 'function') {
        return nav.vibrate(HAPTIC_PATTERNS[kind].slice()) !== false;
      }
    } catch (_) { /* getar tidak didukung: diam saja */ }
    return false;
  }

  // Satu pintu umpan balik untuk pemanggil (form transaksi dll):
  // kind = 'click' | 'coin' | 'delete' | 'error'. Bunyi dan getar
  // masing-masing dijaga aturannya sendiri; kegagalan apa pun di
  // sini tidak boleh mengganggu alur aplikasi.
  function feedback(kind) {
    var heard = false;
    var felt = false;
    try { heard = playSfx(kind); } catch (_) { /* abaikan */ }
    try { felt = playHaptic(kind); } catch (_) { /* abaikan */ }
    return { heard: heard, felt: felt };
  }

  function setSfxEnabled(next) {
    sfxEnabled = Boolean(next);
    storageSet(SFX_KEY, sfxEnabled ? '1' : '0');
    syncSettingsUi();
    // Menyalakan efek = pratinjau klik sekali,
    // supaya pengguna langsung tahu bunyinya seperti apa.
    if (sfxEnabled) { markInteracted(); feedback('click'); }
  }

  function syncSettingsUi() {
    var doc = root.document;
    if (!doc || typeof doc.getElementById !== 'function') return;
    // Dua set kontrol: Pengaturan + banner demo (v3.21.1, supaya
    // pengguna demo bisa mengatur bunyi tanpa membuka gerbang akun).
    [['pixelBgmMuteBtn', 'pixelBgmMuteLabel', 'pixelBgmMuteIcon'],
     ['demoPixelBgmMuteBtn', 'demoPixelBgmMuteLabel', 'demoPixelBgmMuteIcon']].forEach(function (ids) {
      var btn = doc.getElementById(ids[0]);
      if (!btn) return;
      btn.setAttribute('aria-pressed', String(muted));
      var label = doc.getElementById(ids[1]);
      if (label) {
        var key = muted ? 'settings.pixel_bgm_off' : 'settings.pixel_bgm_on';
        label.textContent = typeof root.t === 'function' ? root.t(key) : (muted ? 'Bisu' : 'Bunyi');
      }
      var icon = doc.getElementById(ids[2]);
      if (icon) icon.className = 'ph ' + (muted ? 'ph-speaker-slash' : 'ph-speaker-high') + ' text-lg';
    });
    ['pixelBgmVolume', 'demoPixelBgmVolume'].forEach(function (id) {
      var slider = doc.getElementById(id);
      if (slider && doc.activeElement !== slider && Number(slider.value) !== volume) {
        slider.value = String(volume);
      }
    });
    var sfxBtn = doc.getElementById('pixelSfxToggleBtn');
    if (sfxBtn) {
      sfxBtn.setAttribute('aria-pressed', String(sfxEnabled));
      var sfxLabel = doc.getElementById('pixelSfxLabel');
      if (sfxLabel) {
        var sfxKey = sfxEnabled ? 'settings.pixel_sfx_on' : 'settings.pixel_sfx_off';
        sfxLabel.textContent = typeof root.t === 'function' ? root.t(sfxKey) : (sfxEnabled ? 'Nyala' : 'Mati');
      }
      // Ikon tetap ph-coins (ada di subset Phosphor); keadaan
      // dibawa label Nyala/Mati + aria-pressed, bukan ikon saja.
      var sfxIcon = doc.getElementById('pixelSfxIcon');
      if (sfxIcon) sfxIcon.className = 'ph ph-coins text-lg' + (sfxEnabled ? '' : ' opacity-40');
    }
  }

  // --- Pemasangan listener (sekali, idempotent) ---
  if (root.document && typeof root.document.addEventListener === 'function'
    && !root.__mkPixelBgmInstalled) {
    root.__mkPixelBgmInstalled = true;
    var doc = root.document;
    doc.addEventListener('pointerdown', markInteracted, { passive: true });
    doc.addEventListener('keydown', markInteracted);
    // Klik 8-bit hanya pada aksi utama (daftar pendek CLICK_ACTIONS
    // atau data-sfx="click" eksplisit), bukan semua sentuhan.
    doc.addEventListener('click', function (event) {
      try {
        var target = event && event.target;
        if (!target || typeof target.closest !== 'function') return;
        var el = target.closest('[data-action], [data-sfx="click"]');
        if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
        var action = el.getAttribute('data-action') || '';
        if (CLICK_ACTIONS[action] || el.getAttribute('data-sfx') === 'click') feedback('click');
      } catch (_) { /* abaikan */ }
    });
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
    setSfxEnabled: setSfxEnabled,
    syncSettingsUi: syncSettingsUi,
    playSfx: playSfx,
    feedback: feedback,
    getState: function () {
      return {
        muted: muted,
        volume: volume,
        sfxEnabled: sfxEnabled,
        interacted: interacted,
        playing: playing,
        contextState: ctx ? ctx.state : 'none',
        desired: shouldPlay(desiredState())
      };
    }
  };
  // Pintu umpan balik global untuk form transaksi dll.
  root.mkPixelFeedback = feedback;
  // Aksi delegasi dari Pengaturan (data-action di src/settings.html).
  root.togglePixelBgmMute = function () { markInteracted(); setMuted(!muted); };
  root.setPixelBgmVolume = function (value) { markInteracted(); setVolume(value); };
  root.togglePixelSfx = function () { markInteracted(); setSfxEnabled(!sfxEnabled); };
})(typeof window !== 'undefined' ? window : globalThis);
