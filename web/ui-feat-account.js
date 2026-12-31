// @depends-on: ui-state.js, password-policy.js
/* global Swal, callServer, getSwalClass, escapeHtmlJS, showActionError, updateDashboardTitle, openForm, openTransferModal, triggerReceiptOcr, switchView, t */
/* ============================================================
   FEATURES — ACCOUNT SETTINGS, PIN LOCK, QUICK MENU & PWA INSTALL
   ============================================================ */
(function (root) {
  'use strict';

  const PIN_LOCK_STATE_KEY = 'mk_pin_lock_state_v1';
  const MAX_PIN_ATTEMPTS = 5;
  // Durasi lockout bertingkat (T2) berdasarkan jumlah lockout yang sudah terjadi.
  // Lockout ke-1 = 60 detik, ke-2 = 5 menit, ke-3 = 15 menit, ke-4+ = 60 menit.
  // Setelah 3 lockout (atau 15 kegagalan kumulatif), PIN terkunci sampai pengguna
  // verifikasi ulang password akun (lihat promptAccountPasswordReverify).
  const PIN_LOCKOUT_DURATIONS_MS = [60000, 5 * 60000, 15 * 60000, 60 * 60000];
  const PIN_LOCKOUT_PASSWORD_RESET_AFTER = 3;
  const PIN_FAILURES_PASSWORD_RESET_AFTER = 15;
  const AUTO_LOCK_IDLE_MS = 120000;
  // Wave 3.1 / S4 — visible-tab idle auto-lock. The old code only locked
  // when the tab was hidden for >= AUTO_LOCK_IDLE_MS; a visible idle tab
  // never locked. lastActivityAt is updated (throttled to 1/s) on user
  // input, and an interval checks for idleness.
  const AUTO_LOCK_CHECK_MS = 20000;
  let lastActivityAt = Date.now();
  let lastActivityRecordAt = 0;
  let autoLockBound = false;

  function noteActivity(now) {
    const t = typeof now === 'number' ? now : Date.now();
    if (t - lastActivityRecordAt < 1000) return;
    lastActivityRecordAt = t;
    lastActivityAt = t;
  }

  function getPasswordPolicy() {
    return (root.__mkFeat && root.__mkFeat.passwordPolicy) || root.__mkPasswordPolicy || null;
  }

  // First PIN-policy error message, or '' when the PIN is acceptable.
  // Falls back to the old format-only check when the policy file has
  // not been loaded (yet).
  function checkPinPolicy(pin) {
    const pol = getPasswordPolicy();
    if (pol && typeof pol.validatePin === 'function') {
      const res = pol.validatePin(pin);
      return res.ok ? '' : (res.errors[0] && res.errors[0].message) || '';
    }
    return /^\d{4,6}$/.test(String(pin || '')) ? '' : t('pin.must_be_4_6');
  }

  function isPinFormatValid(pin) {
    return checkPinPolicy(pin) === '';
  }
  let pinPromptShown = false;
  // Single-flight verifikasi PIN: saat boot, ui-shell
  // (loadInitialAppData) DAN supabase-auth (bootAuth) memanggil
  // verifyAppPinIfEnabled bersamaan. Tanpa single-flight, panggilan
  // kedua bisa (a) return true padahal PIN belum dimasukkan
  // (pinPromptShown) sehingga bootAuth menyerah ke layar login dan
  // core.ready tidak pernah resolve -> skeleton abadi, atau
  // (b) membuka prompt PIN kedua yang menggantikan prompt pertama
  // -> prompt pertama ter-dismiss, dihitung PIN salah, dan satu
  // pemanggil menggantung meminta PIN lagi. Semua pemanggil
  // bersamaan kini berbagi satu prompt + satu hasil.
  let pinVerifyInFlight = null;
  let pinLastHiddenAt = 0;
  // Mirror state cooldown di memori agar pembacaan cepat (getPinCooldownSeconds
  // tetap sinkron); sumber kebenaran adalah IndexedDB (store `pin_lock_state`).
  let pinLockStateCache = { attempts: 0, lockedUntil: 0, lockoutCount: 0, failuresTotal: 0, passwordResetRequired: false };
  let pinLockStateLoaded = false;
  // PIN terakhir yang berhasil diverifikasi (di memori saja) — dipakai sekali
  // untuk rewrap DEK saat PIN diubah, lalu dibersihkan. Tidak pernah disimpan.
  let lastVerifiedPin = '';

  const isEn = () => localStorage.getItem('lang') === 'en';

  function normalizePinLockState(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    return {
      attempts: Number(s.attempts) || 0,
      lockedUntil: Number(s.lockedUntil) || 0,
      lockoutCount: Number(s.lockoutCount) || 0,
      failuresTotal: Number(s.failuresTotal) || 0,
      passwordResetRequired: Boolean(s.passwordResetRequired)
    };
  }

  function pinLockoutDurationMs(lockoutCount) {
    const idx = Math.max(0, Math.min(lockoutCount - 1, PIN_LOCKOUT_DURATIONS_MS.length - 1));
    return PIN_LOCKOUT_DURATIONS_MS[idx];
  }

  function formatLockoutDuration(ms) {
    const sec = Math.max(1, Math.ceil(Number(ms || 0) / 1000));
    if (sec < 60) return t('pin.lock_secs').replace('{n}', sec);
    return t('pin.lock_mins').replace('{n}', Math.round(sec / 60));
  }

  async function ensurePinLockStateLoaded() {
    if (pinLockStateLoaded) return pinLockStateCache;
    const feat = root.__mkFeat || {};
    let stored = null;
    try {
      if (typeof feat.readPinLockStateIdb === 'function') stored = await feat.readPinLockStateIdb();
    } catch (_) { /* ignore: fallback ke localStorage di bawah */ }
    if (!stored) {
      // Fallback: localStorage `mk_pin_lock_state_v1` HANYA dipakai bila
      // IndexedDB tidak tersedia (mis. mode privat / IDB diblokir). State
      // di localStorage mudah dihapus pengguna, jadi bukan sumber utama.
      try { stored = JSON.parse(localStorage.getItem(PIN_LOCK_STATE_KEY) || 'null'); } catch (_) { stored = null; }
    }
    pinLockStateCache = normalizePinLockState(stored);
    pinLockStateLoaded = true;
    return pinLockStateCache;
  }

  // Async: sumber kebenaran di IndexedDB (`pin_lock_state`, key 'state').
  async function readPinLockState() {
    return normalizePinLockState(await ensurePinLockStateLoaded());
  }

  // Sinkron: baca dari mirror memori (dimuat saat verifikasi PIN pertama).
  function getPinLockStateSync() {
    return normalizePinLockState(pinLockStateCache);
  }

  async function writePinLockState(state) {
    const next = normalizePinLockState(state);
    pinLockStateCache = next;
    pinLockStateLoaded = true;
    const feat = root.__mkFeat || {};
    let saved = false;
    try {
      if (typeof feat.writePinLockStateIdb === 'function') saved = await feat.writePinLockStateIdb(next);
    } catch (_) { /* ignore: fallback ke localStorage di bawah */ }
    if (!saved) {
      try { localStorage.setItem(PIN_LOCK_STATE_KEY, JSON.stringify(next)); } catch (_) { /* ignore */ }
    }
    return next;
  }

  async function markPinUnlocked() {
    await writePinLockState({ attempts: 0, lockedUntil: 0, lockoutCount: 0, failuresTotal: 0, passwordResetRequired: false });
    try { sessionStorage.setItem('mk_pin_unlocked', '1'); } catch (_) { /* ignore */ }
  }

  // Gelombang 4: sukses biometrik HANYA menandai sesi unlocked — TIDAK
  // mereset state lockout PIN. Sebelumnya kedua jalur sukses biometrik
  // di bawah memanggil markPinUnlocked(), sehingga PIN yang sedang
  // terkunci (cooldown / wajib verifikasi password akun) bisa dilewati
  // lewat biometrik dan lockout-nya hilang.
  async function markBiometricUnlocked() {
    try { sessionStorage.setItem('mk_pin_unlocked', '1'); } catch (_) { /* ignore */ }
  }

  async function recordFailedPinAttempt() {
    const prev = await readPinLockState();
    const failuresTotal = prev.failuresTotal + 1;
    const attempts = prev.attempts + 1;
    let next = { attempts, lockedUntil: prev.lockedUntil, lockoutCount: prev.lockoutCount, failuresTotal, passwordResetRequired: prev.passwordResetRequired };
    if (attempts >= MAX_PIN_ATTEMPTS) {
      const lockoutCount = prev.lockoutCount + 1;
      next = {
        attempts: 0,
        lockedUntil: Date.now() + pinLockoutDurationMs(lockoutCount),
        lockoutCount,
        failuresTotal,
        passwordResetRequired: lockoutCount >= PIN_LOCKOUT_PASSWORD_RESET_AFTER || failuresTotal >= PIN_FAILURES_PASSWORD_RESET_AFTER
      };
    } else if (failuresTotal >= PIN_FAILURES_PASSWORD_RESET_AFTER) {
      next.passwordResetRequired = true;
    }
    await writePinLockState(next);
    return next;
  }

  function getPinCooldownSeconds() {
    const { lockedUntil } = getPinLockStateSync();
    return lockedUntil > Date.now() ? Math.ceil((lockedUntil - Date.now()) / 1000) : 0;
  }

  function isPinPasswordResetRequired() {
    return getPinLockStateSync().passwordResetRequired;
  }

  // Setelah 3 lockout / 15 kegagalan kumulatif, PIN terkunci sampai pengguna
  // membuktikan kepemilikan akun dengan password akun (Supabase Auth).
  // Bila berhasil, semua counter direset; bila batal/gagal, tetap terkunci.
  async function promptAccountPasswordReverify() {
    // Dialog verifikasi bisa jadi layar pertama (pemulihan PIN) —
    // splash native tidak boleh menutupinya.
    if (typeof root.hideNativeSplash === 'function') root.hideNativeSplash();
    const sb = (root.__mkSb && root.__mkSb.sb) || root.sb || null;
    if (!sb || !sb.auth || typeof sb.auth.signInWithPassword !== 'function' || typeof sb.auth.getUser !== 'function') {
      await Swal.fire({
        icon: 'warning',
        title: t('pin.pw_unavailable_title'),
        text: t('pin.pw_unavailable_offline'),
        customClass: { popup: getSwalClass() }
      });
      return false;
    }
    let email = '';
    try {
      const { data } = await sb.auth.getUser();
      email = (data && data.user && data.user.email) || '';
    } catch (_) { /* ignore */ }
    if (!email) {
      await Swal.fire({ icon: 'warning', title: t('pin.session_not_found'), text: t('pin.session_not_found_text'), customClass: { popup: getSwalClass() } });
      return false;
    }
    const res = await Swal.fire({
      title: t('pin.verify_password_title'),
      html: `<p class="text-xs text-left">${t('pin.verify_password_text')}</p>`,
      input: 'password',
      inputAttributes: { autocomplete: 'current-password' },
      inputPlaceholder: t('akun.password'),
      showCancelButton: true,
      confirmButtonText: t('pin.verify'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    });
    if (!res.isConfirmed || !res.value) return false;
    try {
      const { error } = await sb.auth.signInWithPassword({ email, password: String(res.value) });
      if (error) {
        await Swal.fire({ icon: 'error', title: t('pin.wrong_password'), text: toUserErrorMessage(error, isEn() ? 'en' : 'id'), customClass: { popup: getSwalClass() } });
        return false;
      }
    } catch (err) {
      await Swal.fire({ icon: 'error', title: t('pin.verify_failed'), text: toUserErrorMessage(err, isEn() ? 'en' : 'id'), customClass: { popup: getSwalClass() } });
      return false;
    }
    await writePinLockState({ attempts: 0, lockedUntil: 0, lockoutCount: 0, failuresTotal: 0, passwordResetRequired: false });
    return true;
  }

  // Wave 3.1 / S6 — legacy unsalted PIN hashes stop being accepted once
  // the app reaches v3.20.7. The version comes from the
  // <meta name="app-version"> tag (or a root.__mkAppVersion override);
  // when it cannot be read, legacy hashes keep migrating (fail-open
  // towards usability for old cached builds, never towards acceptance
  // after the cut-off is known).
  const LEGACY_PIN_CUTOFF_VERSION = '3.20.7';
  function getAppVersion() {
    if (typeof root.__mkAppVersion === 'string' && root.__mkAppVersion) return root.__mkAppVersion;
    try {
      const meta = typeof document !== 'undefined' && document.querySelector
        ? document.querySelector('meta[name="app-version"]') : null;
      if (meta && typeof meta.getAttribute === 'function') return meta.getAttribute('content') || '';
    } catch (_) { /* ignore */ }
    return '';
  }
  function compareSemver(a, b) {
    const pa = String(a || '').split('.').map((x) => Number(x) || 0);
    const pb = String(b || '').split('.').map((x) => Number(x) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d !== 0) return d;
    }
    return 0;
  }
  function isLegacyPinCutoffPassed() {
    const v = getAppVersion();
    return Boolean(v) && compareSemver(v, LEGACY_PIN_CUTOFF_VERSION) >= 0;
  }
  function isLegacyPinHash(savedHash) {
    return Boolean(savedHash) && !String(savedHash).startsWith('pbkdf2$');
  }

  async function promptVerifyCurrentPin(title) {
    // Gelombang 7: kunci biometrik terdaftar -> re-auth sidik
    // jari/wajah, cadangan password akun. PIN tidak lagi ditanya.
    if (getBiolock()) {
      const secret = await reauthLockSecret(title);
      if (!secret) return false;
      lastVerifiedPin = secret;
      return true;
    }
    const savedHash = localStorage.getItem('mk_app_pin_hash');
    if (!savedHash) return true;
    // S6: after the cut-off, a legacy hash can no longer be "verified"
    // with the PIN — the user must re-verify the account password
    // instead, then set a fresh PIN.
    if (isLegacyPinHash(savedHash) && isLegacyPinCutoffPassed()) {
      return promptAccountPasswordReverify();
    }
    await ensurePinLockStateLoaded();
    if (isPinPasswordResetRequired()) {
      return promptAccountPasswordReverify();
    }
    const waitSec = getPinCooldownSeconds();
    if (waitSec > 0) {
      await Swal.fire({
        icon: 'warning',
        title: t('pin.locked_temp'),
        text: t('pin.retry_wait').replace('{n}', waitSec),
        customClass: { popup: getSwalClass() }
      });
      return false;
    }
    const res = await Swal.fire({
      title,
      input: 'password',
      inputAttributes: { inputmode: 'numeric', maxlength: '6', autocomplete: 'off' },
      inputPlaceholder: t('pin.enter_current'),
      showCancelButton: true,
      confirmButtonText: t('pin.verify'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    });
    if (!res.isConfirmed) return false;
    const pin = String(res.value || '').trim();
    if (await verifyPinMatches(pin, savedHash)) {
      lastVerifiedPin = pin;
      await writePinLockState({ attempts: 0, lockedUntil: 0, lockoutCount: 0, failuresTotal: 0, passwordResetRequired: false });
      return true;
    }
    if (pinHwState.lostKey || pinHwState.transient) {
      await Swal.fire({
        icon: 'error',
        title: t('pin.verify_failed'),
        text: t(pinHwState.lostKey ? 'security.pin_device_key_lost_text' : 'security.pin_device_key_error'),
        customClass: { popup: getSwalClass() }
      });
      return false;
    }
    const next = await recordFailedPinAttempt();
    const left = Math.max(0, MAX_PIN_ATTEMPTS - next.attempts);
    const hint = next.passwordResetRequired
      ? t('pin.locked_until_pw')
      : next.lockedUntil
        ? t('pin.locked_wrong').replace('{n}', formatLockoutDuration(next.lockedUntil - Date.now()))
        : t('pin.wrong_left').replace('{n}', left);
    await Swal.fire({ icon: 'error', title: t('pin.verify_failed'), text: hint, customClass: { popup: getSwalClass() } });
    return false;
  }

  function createPinSalt() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  // Gelombang 7b — hash verifikasi PIN memakai PBKDF2 600.000 iterasi
  // (OWASP, PBKDF2-HMAC-SHA256). Format baru membawa jumlah iterasi:
  // `pbkdf2$600000$<hex>`; format lama `pbkdf2$<hex>` berarti 100.000
  // iterasi dan dimigrasi transparan saat PIN benar (lihat
  // verifyPinMatches — pola yang sama dengan migrasi legacy S6).
  const PIN_PBKDF2_ITERATIONS = 600000;
  const PIN_PBKDF2_LEGACY_ITERATIONS = 100000;

  /* ============================================================
     GELOMBANG 8 — RAHASIA PERANGKAT ANDROID UNTUK PIN
     PIN 6 digit hanya punya sejuta kemungkinan. Dengan salinan
     localStorage saja (hash + salt), PBKDF2 600.000 iterasi tetap
     bisa ditebak habis di GPU. Di APK, PIN dicampur dulu dengan
     HMAC-SHA256 dari kunci Android Keystore yang tidak bisa diekspor
     (native-bridge.js -> NativeBiometric.pinKeyHmac). Bahan hasil
     campuran (`mkhw1:<hex>`) menggantikan PIN polos di ketiga
     turunan: hash verifikasi, KEK DEK, dan KEK sesi. Tiap tebakan
     kini butuh Keystore HP itu sendiri.
     - Tiap artefak menandai dirinya sendiri: hash `pbkdf2$<iter>$ks1$<hex>`,
       wrap DEK `pepper: 'ks-hmac-v1'`, envelope sesi `pepper`. Artefak
       tanpa tanda dibuka dengan PIN polos, jadi campuran lama/baru
       (mis. crash di tengah migrasi) tetap terbuka.
     - Migrasi transparan: PIN benar + artefak tanpa tanda + Keystore
       tersedia -> artefak ditulis ulang bertanda, fail-soft seperti
       migrasi iterasi 7b. PIN salah tidak memigrasi apa pun.
     - Kunci Keystore hilang (key_missing) -> PIN tidak mungkin cocok
       lagi; pengguna diarahkan ke verifikasi password akun lalu
       membuat PIN baru, tanpa dihitung sebagai PIN salah.
     - Web/PWA tidak punya Keystore: PIN tetap polos seperti dulu,
       dan UI mengatakannya terus terang (security.pin_binding_web).
     - Hanya PIN angka yang dicampur. Rahasia kunci biometrik G7
       (256-bit acak) sudah tidak bisa ditebak, dan dibiarkan polos
       supaya jalur pemulihan biolock tidak bergantung pada kunci ini.
     ============================================================ */
  const PIN_HW_PEPPER = 'ks-hmac-v1';
  const PIN_HW_HASH_TAG = 'ks1';
  const PIN_HW_MATERIAL_PREFIX = 'mkhw1:';
  const PIN_HW_HMAC_DOMAIN = 'mk-pin-pepper-v1:';
  // Hasil kegagalan Keystore terakhir: lostKey = kunci pasti tidak
  // ada (atau artefak bertanda dibuka di luar APK); transient =
  // Keystore error sesaat. Dibaca pemanggil sesudah verifikasi gagal.
  const pinHwState = { lostKey: false, transient: false };

  function resetPinHwState() { pinHwState.lostKey = false; pinHwState.transient = false; }

  function isPinHwPepperAvailable() {
    try {
      return typeof root.isPinKeystoreAvailable === 'function'
        && typeof root.pinKeystoreHmac === 'function'
        && Boolean(root.isPinKeystoreAvailable());
    } catch (_) { return false; }
  }

  function pinHwError(code) {
    const err = new Error('Kunci perangkat untuk PIN tidak tersedia.');
    err.code = code;
    return err;
  }

  function notePinHwFailure(err) {
    const code = String((err && err.code) || '');
    if (code === 'key_missing' || code === 'pepper_unavailable' || code === 'pepper_unknown') pinHwState.lostKey = true;
    else pinHwState.transient = true;
  }

  async function pinHwHmac(pin, create) {
    const hex = String(await root.pinKeystoreHmac(PIN_HW_HMAC_DOMAIN + String(pin), { create: Boolean(create) }) || '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hex)) throw pinHwError('pepper_invalid');
    return PIN_HW_MATERIAL_PREFIX + hex;
  }

  // Bahan rahasia untuk membuka artefak yang SUDAH ada. Tidak pernah
  // membuat kunci Keystore baru: kunci baru tidak akan cocok.
  async function pinSecretMaterial(pin, pepper) {
    if (!pepper) return String(pin);
    if (pepper !== PIN_HW_PEPPER) throw pinHwError('pepper_unknown');
    if (!isPinHwPepperAvailable()) throw pinHwError('pepper_unavailable');
    return pinHwHmac(pin, false);
  }

  function shouldPepperPin(pin) {
    return /^\d{4,6}$/.test(String(pin || '')) && isPinHwPepperAvailable();
  }

  // Bahan rahasia untuk artefak BARU. Keystore gagal -> PIN polos
  // (tetap berfungsi; dimigrasi lagi saat unlock berikutnya).
  async function newPinSecretMaterial(pin) {
    if (shouldPepperPin(pin)) {
      try {
        return { pepper: PIN_HW_PEPPER, material: await pinHwHmac(pin, true) };
      } catch (_) { /* jatuh ke PIN polos */ }
    }
    return { pepper: '', material: String(pin) };
  }

  // true hanya bila kunci PASTI tidak ada. Error plugin sesaat
  // dianggap "ada" supaya pengguna tidak dipaksa reset PIN.
  async function isPinHwKeyMissing() {
    if (!isPinHwPepperAvailable()) return true;
    if (typeof root.hasPinKeystoreKey !== 'function') return false;
    try { return (await root.hasPinKeystoreKey()) === false; } catch (_) { return false; }
  }

  function parsePinHash(savedHash) {
    const s = String(savedHash || '');
    let m = /^pbkdf2\$(\d+)\$ks1\$([0-9a-f]+)$/i.exec(s);
    if (m) return { iterations: Number(m[1]), pepper: PIN_HW_PEPPER, hex: m[2].toLowerCase() };
    m = /^pbkdf2\$(\d+)\$([0-9a-f]+)$/i.exec(s);
    if (m) return { iterations: Number(m[1]), pepper: '', hex: m[2].toLowerCase() };
    m = /^pbkdf2\$([0-9a-f]+)$/i.exec(s);
    if (m) return { iterations: PIN_PBKDF2_LEGACY_ITERATIONS, pepper: '', hex: m[1].toLowerCase() };
    return null;
  }

  function parsePinHashIterations(savedHash) {
    const parsed = parsePinHash(savedHash);
    return parsed ? parsed.iterations : null;
  }

  function isHwBoundPinHash(savedHash) {
    const parsed = parsePinHash(savedHash);
    return Boolean(parsed && parsed.pepper);
  }

  // PIN lama 4-5 digit tetap membuka kunci, lalu diminta ganti ke 6.
  function isShortLegacyPin(pin) {
    return /^\d{4,5}$/.test(String(pin || ''));
  }

  async function derivePinHashHex(pin, saltHex, iterations) {
    const enc = new TextEncoder();
    const iters = Number(iterations) > 0 ? Math.floor(Number(iterations)) : PIN_PBKDF2_ITERATIONS;
    if (root.crypto && root.crypto.subtle && typeof root.crypto.subtle.deriveBits === 'function') {
      const keyMat = await crypto.subtle.importKey('raw', enc.encode(String(pin)), 'PBKDF2', false, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt: enc.encode(String(saltHex || '')), iterations: iters, hash: 'SHA-256' },
        keyMat,
        256
      );
      return Array.from(new Uint8Array(bits)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    // S6 (latent bug): the old fallback returned a bare hex SHA-256
    // hash with NO pbkdf2$ prefix, so a freshly created hash was
    // misclassified as legacy on the next read. PBKDF2 is required now:
    // when it is unavailable we throw instead of minting a hash that
    // looks legacy.
    throw new Error('PBKDF2 tidak tersedia pada perangkat ini, PIN tidak dapat dibuat dengan aman.');
  }

  async function derivePinHash(pin, saltHex, iterations) {
    const iters = Number(iterations) > 0 ? Math.floor(Number(iterations)) : PIN_PBKDF2_ITERATIONS;
    return 'pbkdf2$' + iters + '$' + (await derivePinHashHex(pin, saltHex, iters));
  }

  // Salt baru baru ditulis SESUDAH hash selesai dihitung: bila
  // Keystore/PBKDF2 gagal di tengah, salt lama tetap berpasangan
  // dengan hash lama. Pemanggil wajib langsung menyimpan hasilnya.
  async function hashPin(pin) {
    const salt = createPinSalt();
    const { pepper, material } = await newPinSecretMaterial(pin);
    const hex = await derivePinHashHex(material, salt, PIN_PBKDF2_ITERATIONS);
    localStorage.setItem('mk_app_pin_salt', salt);
    return 'pbkdf2$' + PIN_PBKDF2_ITERATIONS + '$' + (pepper ? PIN_HW_HASH_TAG + '$' : '') + hex;
  }

  async function verifyPinMatches(pin, savedHash) {
    resetPinHwState();
    if (String(savedHash).startsWith('pbkdf2$')) {
      const salt = localStorage.getItem('mk_app_pin_salt') || '';
      const parsed = parsePinHash(savedHash);
      if (!parsed) return false;
      const storedIters = parsed.iterations;
      let material;
      try { material = await pinSecretMaterial(pin, parsed.pepper); } catch (err) { notePinHwFailure(err); return false; }
      const hex = await derivePinHashHex(material, salt, storedIters);
      if (hex !== parsed.hex) return false;
      // Gelombang 7b: PIN benar + hash masih format/iterasi lama ->
      // migrasi transparan ke 600.000 (salt baru via hashPin, seperti
      // migrasi legacy S6 di bawah). PIN salah tidak pernah sampai ke
      // sini, jadi tidak ada yang dimigrasi. Migrasi dibungkus
      // try/catch: bila penyimpanan gagal, hash lama tetap valid dan
      // migrasi dicoba lagi saat unlock berikutnya — PIN yang benar
      // tidak boleh gagal verifikasi gara-gara migrasi.
      // Gelombang 8: hash tanpa rahasia perangkat ikut dimigrasi saat
      // Keystore tersedia, dengan aturan fail-soft yang sama.
      if (storedIters < PIN_PBKDF2_ITERATIONS || (!parsed.pepper && shouldPepperPin(pin))) {
        try { localStorage.setItem('mk_app_pin_hash', await hashPin(pin)); } catch (_) { /* migrasi tertunda, hash lama tetap berlaku */ }
      }
      return true;
    }
    // S6: legacy unsalted SHA-256('mkpin:'+pin). Before the v3.20.7
    // cut-off, a correct PIN still migrates the hash to PBKDF2 (as
    // before). AFTER the cut-off, legacy hashes are rejected outright —
    // the caller routes the user to a PIN reset via account-password
    // re-verification (promptAccountPasswordReverify), never a silent
    // accept. A wrong PIN never migrates anything.
    if (isLegacyPinCutoffPassed()) return false;
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('mkpin:' + String(pin)));
    const legacyHex = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    if (legacyHex === savedHash) {
      localStorage.setItem('mk_app_pin_hash', await hashPin(pin));
      return true;
    }
    return false;
  }

  /* ============================================================
     KUNCI ENKRIPSI DATA LOKAL / DEK (K2)
     - DEK: kunci AES-GCM 256-bit acak, dibuat saat PIN pertama diset.
     - KEK: PBKDF2(PIN ber-domain `mk-data-key:`, salt acak 16 byte,
       600.000 iterasi, SHA-256) — lihat `pinCrypto` di ui-feat-offline.js
       (implementasi kanonis; domain berbeda dari hash verifikasi PIN).
       Gelombang 7b: wrap lama 100.000 iterasi tetap bisa dibuka
       (`unwrapPinDataKey` menghormati `wrap.iterations`) dan dibungkus
       ulang ke 600.000 dengan DEK YANG SAMA saat unlock berikutnya
       (`migratePinDataKeyWrapIterations`, fail-soft — wrap lama tidak
       pernah dihapus sebelum penggantinya aman tersimpan).
     - DEK dibungkus KEK (AES-GCM, IV acak 12 byte); hasil wrap + salt +
       IV disimpan di localStorage `mk_pin_data_key_wrap`. DEK hasil
       unwrap HANYA di memori (`pinDataKey`), tidak pernah di
       localStorage/IndexedDB; dibersihkan saat lock/logout lewat
       `clearPinDataKey()` (diekspor di `window.__mkFeat`).
     - PIN diubah: DEK sama, bungkus ulang dengan PIN baru (data tidak
       perlu dienkripsi ulang). PIN dihapus: data didekripsi kembali ke
       plaintext, lalu wrap dihapus.
     ============================================================ */
  const PIN_DATA_KEY_WRAP_KEY = 'mk_pin_data_key_wrap';
  let pinDataKey = null;

  function getPinDataKey() { return pinDataKey; }
  function hasPinDataKey() { return Boolean(pinDataKey); }
  function clearPinDataKey() { pinDataKey = null; lastVerifiedPin = ''; }

  function getPinCrypto() {
    const feat = root.__mkFeat || {};
    return feat.pinCrypto || null;
  }

  async function createPinDataKey(pin) {
    const pc = getPinCrypto();
    if (!pc) throw new Error('Modul kripto PIN belum tersedia.');
    const subtle = root.crypto && root.crypto.subtle;
    if (!subtle) throw new Error('Web Crypto tidak tersedia pada perangkat ini.');
    const dek = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    const wrap = await wrapDataKeyForPin(pc, dek, pin);
    if (localStorage.getItem(PIN_DATA_KEY_WRAP_KEY)) throw new Error('Kunci lama masih ada; tidak boleh ditimpa.');
    const raw=JSON.stringify(wrap);
    localStorage.setItem(PIN_DATA_KEY_WRAP_KEY,raw);
    if(localStorage.getItem(PIN_DATA_KEY_WRAP_KEY)!==raw) throw new Error('Kunci pemulihan belum tersimpan.');
    pinDataKey = dek;
    return dek;
  }

  // Gelombang 8: wrap baru membawa tanda pepper bila dibungkus
  // dengan bahan rahasia perangkat.
  async function wrapDataKeyForPin(pc, dek, pin) {
    const { pepper, material } = await newPinSecretMaterial(pin);
    const wrap = await pc.wrapPinDataKey(dek, material);
    if (pepper) wrap.pepper = pepper;
    return wrap;
  }

  async function unwrapPinDataKey(pin) {
    const pc = getPinCrypto();
    if (!pc) return false;
    let wrap = null;
    try { wrap = JSON.parse(localStorage.getItem(PIN_DATA_KEY_WRAP_KEY) || 'null'); } catch (_) { wrap = null; }
    if (!wrap) return false;
    let material;
    try { material = await pinSecretMaterial(pin, wrap.pepper || ''); } catch (err) {
      notePinHwFailure(err);
      pinDataKey = null;
      return false;
    }
    try {
      pinDataKey = await pc.unwrapPinDataKey(wrap, material);
      return true;
    } catch (_) {
      pinDataKey = null;
      return false;
    }
  }

  async function rewrapPinDataKey(oldPin, newPin) {
    const pc = getPinCrypto();
    if (!pc) return false;
    if (!pinDataKey && !(await unwrapPinDataKey(oldPin))) return false;
    try {
      const wrap = await wrapDataKeyForPin(pc, pinDataKey, newPin);
      localStorage.setItem(PIN_DATA_KEY_WRAP_KEY, JSON.stringify(wrap));
      return true;
    } catch (_) {
      return false;
    }
  }

  async function migrateLocalDataToEncrypted() {
    const feat = root.__mkFeat || {};
    let migrated = 0;
    try { if (typeof feat.migrateSnapshotToEncrypted === 'function') migrated += await feat.migrateSnapshotToEncrypted(); } catch (_) { /* ignore */ }
    try { if (typeof feat.migrateQueueToEncrypted === 'function') migrated += await feat.migrateQueueToEncrypted(); } catch (_) { /* ignore */ }
    return migrated;
  }

  async function migrateLocalDataToPlaintext() {
    const feat = root.__mkFeat || {};
    let migrated = 0;
    try { if (typeof feat.migrateSnapshotToPlaintext === 'function') migrated += await feat.migrateSnapshotToPlaintext(); } catch (_) { /* ignore */ }
    if (typeof feat.migrateQueueToPlaintext === 'function') migrated += await feat.migrateQueueToPlaintext();
    return migrated;
  }

  // Gelombang 7b: bungkus ulang DEK yang sama ke 600.000 iterasi bila
  // wrap yang tersimpan masih di bawah target. Fail-soft: wrap baru
  // dihitung PENUH dulu (salt + IV baru), baru disimpan — wrap lama
  // tidak pernah dihapus/di-overwrite sebelum penggantinya aman
  // tersimpan. Bila re-wrap gagal (mis. Web Crypto error), fungsi
  // mengembalikan false dan aplikasi tetap jalan dengan wrap lama;
  // migrasi dicoba lagi saat unlock berikutnya. Tidak pernah mengunci
  // pengguna keluar dan tidak pernah membuat DEK baru.
  async function migratePinDataKeyWrapIterations(pin) {
    const pc = getPinCrypto();
    if (!pc || !pinDataKey) return false;
    const target = Number(pc.KEK_ITERATIONS) > 0 ? Number(pc.KEK_ITERATIONS) : PIN_PBKDF2_ITERATIONS;
    let wrap = null;
    try { wrap = JSON.parse(localStorage.getItem(PIN_DATA_KEY_WRAP_KEY) || 'null'); } catch (_) { wrap = null; }
    if (!wrap || typeof wrap !== 'object') return false;
    const stored = Number(wrap.iterations) > 0 ? Number(wrap.iterations) : PIN_PBKDF2_LEGACY_ITERATIONS;
    const needsIterations = stored < target;
    // Gelombang 8: wrap tanpa rahasia perangkat ikut dibungkus ulang
    // (DEK sama) saat Keystore tersedia.
    const needsPepper = !wrap.pepper && shouldPepperPin(pin);
    if (!needsIterations && !needsPepper) return false;
    try {
      const newWrap = await wrapDataKeyForPin(pc, pinDataKey, pin);
      if (!needsIterations && !newWrap.pepper) return false;
      localStorage.setItem(PIN_DATA_KEY_WRAP_KEY, JSON.stringify(newWrap));
      return true;
    } catch (_) {
      return false;
    }
  }

  // Dipanggil setelah PIN terverifikasi benar. Bila wrap sudah ada, unwrap
  // DEK; bila belum ada (PIN dibuat sebelum enkripsi ini), buat DEK baru
  // lalu enkripsi ulang data lokal lama (migrasi). Bila wrap rusak (unwrap
  // gagal padahal PIN benar), buat DEK baru agar aplikasi tetap bisa jalan —
  // data lokal lama yang terenkripsi dengan kunci lama menjadi tidak bisa
  // dibaca dan akan dilewati/ditandai gagal, bukan di-crash.
  async function ensurePinDataKeyAfterUnlock(pin) {
    let wrapExists = false;
    try { wrapExists = Boolean(localStorage.getItem(PIN_DATA_KEY_WRAP_KEY)); } catch (_) { wrapExists = false; }
    if (wrapExists) {
      if (await unwrapPinDataKey(pin)) {
        // Gelombang 7b: unwrap berhasil — migrasikan wrap lama (100rb)
        // ke 600rb dengan DEK yang sama. Fail-soft: gagal re-wrap tidak
        // mengganggu unlock (lihat migratePinDataKeyWrapIterations).
        await migratePinDataKeyWrapIterations(pin);
        return true;
      }
      // Never replace the only key that may decrypt retained financial data.
      console.warn('[PIN] Kunci lama tidak dapat dibuka; dipertahankan untuk pemulihan.');
      return false;
    }
    await createPinDataKey(pin);
    await migrateLocalDataToEncrypted();
    return true;
  }

  /* ============================================================
     SESI TERIKAT PIN (B1, v3.20.30) — pendekatan (a) dari audit
     ulang v3.20.29: token sesi Supabase dienkripsi dengan kunci
     turunan PIN (pola yang sama dengan DEK kunci Gemini, tapi
     domain KEK berbeda — `mk-session-key:` — lihat pinCrypto di
     ui-feat-offline.js). Pendekatan (b) — flag "PIN aktif" di
     server + paksa login ulang bila hash lokal hilang — DITOLAK
     sebagai satu-satunya pertahanan: token tetap plaintext di
     localStorage, jadi penyerang dengan DevTools/USB debugging bisa
     menyalin token lalu memanggil Supabase langsung, melewati
     aplikasi sepenuhnya. (a) menutup itu: tanpa PIN, token tidak
     bisa dibaca dari storage mana pun.
     - Envelope `mk-pin-session-v1:` (salt+IV+ciphertext, AES-GCM
       256-bit, PBKDF2 600.000) MENGGANTIKAN nilai kunci token
       `sb-<ref>-auth-token` di localStorage. Adapter storage di
       web/supabase-core.js mendekripsi saat KEK ada di memori dan
       mengembalikan null saat tidak ada — jadi klien Supabase
       mengira belum ada sesi sebelum PIN dimasukkan.
     - KEK sesi HANYA di memori (holder di `__mkSb`), diturunkan
       sekali per unlock; dipertahankan melewati idle-lock supaya
       refresh token di latar belakang tetap bisa menulis token
       hasil rotasi (commit guard auth-js membuang token rotasi bila
       bacaan storage berubah di tengah refresh). Dihapus saat
       logout / PIN dihapus / tab ditutup.
     - Migrasi pengguna lama: PIN lama tetap berlaku — saat unlock
       pertama setelah update, sesi di memori diikat (envelope
       ditulis, plaintext dihapus). TIDAK ADA reset paksa.
     - Jalur pemulihan (tidak ada jalan buntu): lupa PIN → alur yang
       sudah ada (3 lockout / 15 gagal → verifikasi password akun);
       hash lokal hilang tapi envelope ada → aplikasi TIDAK terbuka,
       boot mengarah ke login password, lalu password re-verify
       menghapus ikatan dan pengguna membuat PIN baru; envelope
       rusak/hilang → sesi hilang → login password biasa. Data di
       server tidak dienkripsi PIN, jadi password akun selalu bisa
       memulihkan akses.
     - Yang MASIH TIDAK dilindungi: sesi di memori selama tab hidup
       (batas screen-lock — sama seperti data di DOM); penyerang
       yang tahu PIN; counter lockout IndexedDB masih bisa dihapus
       (residual yang sudah ada, di luar B1); token yang dicuri dari
       memori proses via debugging aktif.
     ============================================================ */
  const PIN_SESSION_BOUND_KEY = 'mk_session_pin_bound';
  const PIN_SESSION_ENVELOPE_PREFIX = 'mk-pin-session-v1:';
  const PIN_SESSION_KEK_ITERATIONS = 600000;

  function getPinSessionSb() {
    return (root.__mkSb && root.__mkSb.sb) || root.sb || null;
  }
  function getPinSessionStore() {
    return root.__mkSb || null;
  }
  function getAuthStorageKeyForPin() {
    const store = getPinSessionStore();
    if (store && typeof store.getAuthStorageKey === 'function') {
      try { return store.getAuthStorageKey() || ''; } catch (_) { return ''; }
    }
    // Fallback: rumus GoTrue yang sama (sb-<ref>-auth-token), tanpa
    // `new URL` (tidak tersedia di konteks vm tes).
    try {
      const raw = String((root.APP_CONFIG && root.APP_CONFIG.SUPABASE_URL) || '').replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
      const host = raw.split('/')[0].split(':')[0].split('?')[0];
      return 'sb-' + (host.split('.')[0] || '') + '-auth-token';
    } catch (_) { return ''; }
  }
  function readStoredSessionRaw() {
    const key = getAuthStorageKeyForPin();
    try {
      if (key) {
        const v = localStorage.getItem(key);
        if (v !== null) return v;
      }
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (typeof k === 'string' && /^sb-[^-]+-auth-token$/.test(k)) return localStorage.getItem(k);
      }
    } catch (_) { /* ignore */ }
    return null;
  }
  function hasPinBoundSession() {
    try {
      const raw = readStoredSessionRaw();
      return typeof raw === 'string' && raw.indexOf(PIN_SESSION_ENVELOPE_PREFIX) === 0;
    } catch (_) { return false; }
  }
  function parsePinSessionEnvelope(raw) {
    try {
      const parsed = JSON.parse(atob(String(raw).slice(PIN_SESSION_ENVELOPE_PREFIX.length)));
      if (!parsed || parsed.format !== 'mk-pin-session-v1' || !parsed.salt || !parsed.iv || !parsed.ct) return null;
      return parsed;
    } catch (_) { return null; }
  }
  function setPinSessionKeyHolder(kek, saltB64, iterations, pepper) {
    const store = getPinSessionStore();
    if (store && typeof store.setPinSessionKey === 'function') {
      try { store.setPinSessionKey(kek, saltB64, iterations, pepper || ''); } catch (_) { /* ignore */ }
    }
  }
  function hasPinSessionKey() {
    const store = getPinSessionStore();
    if (store && typeof store.hasPinSessionKey === 'function') {
      try { return Boolean(store.hasPinSessionKey()); } catch (_) { return false; }
    }
    return false;
  }
  function clearPinSessionKey() {
    const store = getPinSessionStore();
    if (store && typeof store.clearPinSessionKey === 'function') {
      try { store.clearPinSessionKey(); } catch (_) { /* ignore */ }
    }
  }
  function clearPinSessionBinding() {
    try { localStorage.removeItem(PIN_SESSION_BOUND_KEY); } catch (_) { /* ignore */ }
    try {
      const key = getAuthStorageKeyForPin();
      if (key) {
        const raw = localStorage.getItem(key);
        if (typeof raw === 'string' && raw.indexOf(PIN_SESSION_ENVELOPE_PREFIX) === 0) localStorage.removeItem(key);
      }
    } catch (_) { /* ignore */ }
    clearPinSessionKey();
  }
  async function derivePinSessionKekFor(pin, saltB64, iterations, pepper) {
    const pc = getPinCrypto();
    if (!pc || typeof pc.derivePinSessionKek !== 'function') throw new Error('Modul kripto PIN belum tersedia.');
    const material = await pinSecretMaterial(pin, pepper || '');
    return pc.derivePinSessionKek(material, pc.b64ToBytes(saltB64), iterations);
  }
  // Enkripsi JSON sesi dengan KEK baru (salt baru) dan kembalikan
  // envelope + KEK-nya. TIDAK menulis apa pun: pemanggil yang
  // memutuskan kapan aman menyimpan.
  async function sealSessionForPin(pc, plainJson, pin) {
    const { pepper, material } = await newPinSecretMaterial(pin);
    const saltBytes = pc.randomBytes(16);
    const saltB64 = pc.bytesToB64(saltBytes);
    const kek = await pc.derivePinSessionKek(material, saltBytes, PIN_SESSION_KEK_ITERATIONS);
    const env = await pc.encryptWithKey(kek, plainJson);
    const body = {
      format: 'mk-pin-session-v1',
      kdf: 'PBKDF2-SHA256',
      iterations: PIN_SESSION_KEK_ITERATIONS,
      salt: saltB64,
      iv: env.iv,
      ct: env.ct
    };
    if (pepper) body.pepper = pepper;
    return { envelope: PIN_SESSION_ENVELOPE_PREFIX + btoa(JSON.stringify(body)), kek, saltB64, pepper };
  }
  // Ikat sesi di memori ke PIN: enkripsi pasangan token sekarang dan
  // tulis envelope menggantikan plaintext. Mengembalikan status:
  //   'bound'      — sesi berhasil diikat;
  //   'no-session' — TIDAK ADA klien Supabase / sesi sama sekali, jadi
  //                  tidak ada token yang perlu dilindungi (keadaan
  //                  sandbox tes tanpa `__mkSb`; di produksi tidak
  //                  terjangkau — login sendiri butuh `__mkSb`, dan
  //                  pengikatan dicoba lagi saat unlock pertama
  //                  setelah login);
  //   'failed'     — klien ADA tapi sesi tidak bisa dibaca / kripto
  //                  gagal. Pemanggil (set/ubah PIN) WAJIB fail-closed
  //                  pada status ini: jangan tulis hash bila bind gagal.
  async function bindCurrentSessionToPin(pin) {
    const sb = getPinSessionSb();
    if (!sb || !sb.auth || typeof sb.auth.getSession !== 'function') return 'no-session';
    const pc = getPinCrypto();
    if (!pc || typeof pc.derivePinSessionKek !== 'function' || typeof pc.encryptWithKey !== 'function' || typeof pc.randomBytes !== 'function') return 'failed';
    let session = null;
    try {
      const res = await sb.auth.getSession();
      session = res && res.data && res.data.session;
    } catch (_) { return 'failed'; }
    if (!session || !session.access_token || !session.refresh_token) return 'failed';
    const key = getAuthStorageKeyForPin();
    if (!key) return 'failed';
    try {
      const sealed = await sealSessionForPin(pc, JSON.stringify(session), pin);
      localStorage.setItem(key, sealed.envelope);
      localStorage.setItem(PIN_SESSION_BOUND_KEY, '1');
      setPinSessionKeyHolder(sealed.kek, sealed.saltB64, PIN_SESSION_KEK_ITERATIONS, sealed.pepper);
      return 'bound';
    } catch (_) {
      return 'failed';
    }
  }
  // Dipanggil setelah PIN terverifikasi benar. Dua kasus:
  // (1) envelope sudah ada -> turunkan KEK dari PIN + salt envelope,
  //     verifikasi dengan mendekripsi, simpan KEK di memori.
  //     Gagal dekripsi (envelope rusak) -> hapus ikatan (fail-closed
  //     ke login password di reload berikut; sesi di memori tetap
  //     jalan di tab ini).
  // (2) belum ada envelope (migrasi pengguna lama / PIN baru) -> ikat
  //     sesi di memori sekarang. Tanpa sesi di memori -> lewati
  //     diam-diam (pengikatan dicoba lagi saat unlock berikut).
  async function unlockPinSession(pin) {
    const pc = getPinCrypto();
    if (!pc) return false;
    const raw = readStoredSessionRaw();
    if (typeof raw === 'string' && raw.indexOf(PIN_SESSION_ENVELOPE_PREFIX) === 0) {
      const env = parsePinSessionEnvelope(raw);
      if (!env) { clearPinSessionBinding(); return false; }
      // Gelombang 8: Keystore error sesaat tidak boleh menghapus ikatan
      // sesi; kunci yang pasti hilang membuat envelope mustahil dibuka.
      let material;
      try { material = await pinSecretMaterial(pin, env.pepper || ''); } catch (err) {
        notePinHwFailure(err);
        if (pinHwState.lostKey) clearPinSessionBinding();
        return false;
      }
      try {
        const kek = await pc.derivePinSessionKek(material, pc.b64ToBytes(env.salt), env.iterations);
        const plain = await pc.decryptWithKey(kek, { iv: env.iv, ct: env.ct });
        const parsed = JSON.parse(plain);
        if (!parsed || !parsed.access_token || !parsed.refresh_token) throw new Error('Envelope sesi tidak berisi token.');
        setPinSessionKeyHolder(kek, env.salt, env.iterations, env.pepper || '');
        if (!env.pepper && shouldPepperPin(pin)) await migrateSessionEnvelopeToDevice(pc, raw, plain, pin);
        return true;
      } catch (_) {
        clearPinSessionBinding();
        try { console.warn('[PIN] Envelope sesi tidak bisa dibuka — ikatan sesi dihapus; masuk ulang dengan password bila sesi berakhir.'); } catch (_) { /* ignore */ }
        return false;
      }
    }
    // 'no-session' (tidak ada klien/sesi) bukan gagal: tidak ada token
    // yang perlu dilindungi di titik ini; pengikatan dicoba lagi saat
    // unlock berikut. PENTING: bindCurrentSessionToPin async — HARUS
    // di-await; membandingkan Promise dengan string selalu true dan
    // bind berjalan di latar belakang setelah pemanggil lanjut.
    return (await bindCurrentSessionToPin(pin)) !== 'failed';
  }
  // Gelombang 8: envelope lama (tanpa rahasia perangkat) dienkripsi
  // ulang dengan bahan bertanda. Fail-soft: gagal = envelope lama
  // tetap dipakai. Envelope hanya ditimpa bila isinya belum berubah
  // sejak dibaca; token hasil rotasi tidak boleh tertimpa token lama
  // (refresh token bekas bisa membuat Supabase mencabut sesi).
  async function migrateSessionEnvelopeToDevice(pc, raw, plain, pin) {
    const key = getAuthStorageKeyForPin();
    if (!key) return false;
    try {
      const sealed = await sealSessionForPin(pc, plain, pin);
      if (!sealed.pepper) return false;
      if (localStorage.getItem(key) !== raw) return false;
      localStorage.setItem(key, sealed.envelope);
      setPinSessionKeyHolder(sealed.kek, sealed.saltB64, PIN_SESSION_KEK_ITERATIONS, sealed.pepper);
      return true;
    } catch (_) {
      return false;
    }
  }
  // Boot: setelah PIN benar (KEK di memori atau lastVerifiedPin),
  // pulihkan sesi ke klien Supabase via setSession(). Mengembalikan
  // { session } atau null. setSession() sendiri me-refresh token
  // kedaluwarsa bila online; offline + kedaluwarsa -> error -> null
  // (pengguna diarahkan ke layar login — sama seperti perilaku hari
  // ini untuk sesi plaintext kedaluwarsa saat offline).
  async function restorePinBoundSession() {
    const sb = getPinSessionSb();
    if (!sb || !sb.auth || typeof sb.auth.setSession !== 'function') return null;
    const raw = readStoredSessionRaw();
    if (typeof raw !== 'string' || raw.indexOf(PIN_SESSION_ENVELOPE_PREFIX) !== 0) return null;
    const env = parsePinSessionEnvelope(raw);
    const pc = getPinCrypto();
    if (!env || !pc || typeof pc.decryptWithKey !== 'function') return null;
    try {
      let kek = null;
      const store = getPinSessionStore();
      if (store && typeof store.getPinSessionKey === 'function') kek = store.getPinSessionKey() || null;
      if (!kek) {
        if (!lastVerifiedPin) return null;
        kek = await derivePinSessionKekFor(lastVerifiedPin, env.salt, env.iterations, env.pepper);
        setPinSessionKeyHolder(kek, env.salt, env.iterations, env.pepper || '');
      }
      const plain = await pc.decryptWithKey(kek, { iv: env.iv, ct: env.ct });
      const session = JSON.parse(plain);
      if (!session || !session.access_token || !session.refresh_token) return null;
      const res = await sb.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
      if (res && res.error) return null;
      return (res && res.data) || { session };
    } catch (_) {
      return null;
    }
  }
  // PIN dihapus: sesi kembali plaintext (seperti sebelum PIN ada).
  // Urutan penting: hapus flag DULU supaya adapter tidak mengenkripsi
  // ulang tulisan plaintext di bawah; KEK dihapus setelahnya.
  // Bila tidak ada sesi di memori, envelope (bila ada) dihapus saja.
  async function unbindSessionFromPin() {
    const sb = getPinSessionSb();
    let session = null;
    try {
      if (sb && sb.auth && typeof sb.auth.getSession === 'function') {
        const res = await sb.auth.getSession();
        session = res && res.data && res.data.session;
      }
    } catch (_) { session = null; }
    try { localStorage.removeItem(PIN_SESSION_BOUND_KEY); } catch (_) { /* ignore */ }
    clearPinSessionKey();
    const key = getAuthStorageKeyForPin();
    if (!key) return;
    try {
      if (session && session.access_token) {
        localStorage.setItem(key, JSON.stringify(session));
      } else {
        const raw = localStorage.getItem(key);
        if (typeof raw === 'string' && raw.indexOf(PIN_SESSION_ENVELOPE_PREFIX) === 0) localStorage.removeItem(key);
      }
      const userKey = key + '-user';
      const userRaw = localStorage.getItem(userKey);
      if (typeof userRaw === 'string' && userRaw.indexOf(PIN_SESSION_ENVELOPE_PREFIX) === 0) localStorage.removeItem(userKey);
    } catch (_) { /* ignore */ }
  }
  // A1: setelah PIN berubah / aplikasi terkunci, dorong snapshot
  // widget terbaru — isinya otomatis termask ("••••") bila terkunci
  // atau saldo widget dimatikan (lihat web/widget-snapshot.js),
  // sehingga snapshot lama yang berisi saldo tidak terus tampil.
  function pushWidgetSnapshotAfterPinChange() {
    try { if (typeof root.pushWidgetSnapshot === 'function') root.pushWidgetSnapshot({ force: true }); } catch (_) { /* abaikan: widget fail-soft */ }
  }

  function buildAccountSettingsHtml(hasPin) {
    // A1: saklar "Tampilkan saldo di widget". Default-nya mengikuti
    // aturan widget-snapshot.js (tampil bila tanpa PIN, sembunyi bila
    // PIN aktif) bila pengguna belum pernah memilih.
    const widgetBalanceShown = (() => {
      const ws = root.__mkWidgetSnapshot || {};
      if (typeof ws.isWidgetBalanceShown === 'function') {
        try { return ws.isWidgetBalanceShown(); } catch (_) { /* ignore */ }
      }
      try {
        const v = localStorage.getItem('mk_widget_show_balance');
        if (v === '1') return true;
        if (v === '0') return false;
      } catch (_) { /* ignore */ }
      return !hasPin;
    })();
    // G9: pemilih tema widget (5 tema resmi). Meta warna dari
    // widget-snapshot.js supaya swatch Pengaturan = warna widget.
    const widgetTheme = (() => {
      const ws = root.__mkWidgetSnapshot || {};
      try { return typeof ws.getWidgetTheme === 'function' ? ws.getWidgetTheme() : 'forest'; }
      catch (_) { return 'forest'; }
    })();
    const widgetThemeMeta = (root.__mkWidgetSnapshot || {}).WIDGET_THEME_META || {
      forest: { label: 'Forest', bg: '#F2F7F3', accent: '#176B4D', ink: '#17241E' },
      pink: { label: 'Pink', bg: '#FFF5F9', accent: '#BE185D', ink: '#422338' },
      blue: { label: 'Blue', bg: '#F2F8FE', accent: '#2563EB', ink: '#172F4B' },
      pixel: { label: 'Pixel', bg: '#E7EDCF', accent: '#306230', ink: '#0F380F' },
      ramp: { label: 'Ramp', bg: '#FFFFFF', accent: '#E4F222', ink: '#0C0A08' }
    };
    const widgetThemeOptions = ['forest', 'pink', 'blue', 'pixel', 'ramp'].map((key) => {
      const meta = widgetThemeMeta[key];
      const checked = widgetTheme === key;
      return `<label class="flex-1 cursor-pointer" style="min-width:56px">
          <input type="radio" name="acc-widget-theme" value="${key}" class="sr-only" ${checked ? 'checked' : ''}>
          <span class="block rounded-xl border-2 px-2 py-2 text-center font-bold ${checked ? 'border-brand' : 'border-slate-200 dark:border-slate-700'}" style="background:${meta.bg};color:${meta.ink}">
            <span class="mx-auto mb-1 block w-8 rounded-full" style="height:12px;background:${meta.accent};border:1px solid rgba(0,0,0,0.12)"></span>${meta.label}
          </span>
        </label>`;
    }).join('');
    return `
      <div class="text-left space-y-3 text-xs">
        <div>
          <label for="acc-display-name" class="block font-bold text-slate-500 dark:text-slate-400 mb-1">${t('akun.display_name')}</label>
          <input id="acc-display-name" class="swal2-input" style="margin:0;width:100%" maxlength="60" value="${escapeHtmlJS(root.sessionUser || '')}">
        </div>
        <div class="pt-2 border-t border-slate-200 dark:border-slate-700" id="acc-biolock-section">
          <span class="block font-bold text-slate-500 dark:text-slate-400 mb-1">${t('biolock.settings_label')} (${getBiolock() ? t('biolock.status_on') : hasPin ? t('biolock.status_pin') : t('biolock.status_off')})</span>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">${t('biolock.settings_hint')}</p>
          <p id="acc-pin-device-binding" class="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">${t(isPinHwPepperAvailable() ? 'security.pin_binding_android' : 'security.pin_binding_web')}</p>
          <div class="flex flex-wrap gap-2 mt-2.5">
            ${getBiolock()
              ? `<button type="button" id="acc-biolock-disable-btn" class="flex-1 min-h-11 py-2.5 px-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 font-bold inline-flex items-center justify-center gap-1.5"><i class="ph ph-lock-open" aria-hidden="true"></i> <span>${t('biolock.disable')}</span></button>`
              : `<button type="button" id="acc-biolock-enable-btn" class="flex-1 min-h-11 py-2.5 px-3 rounded-xl bg-brand/10 text-brand dark:text-brand-ink font-bold inline-flex items-center justify-center gap-1.5"><i class="ph ph-fingerprint" aria-hidden="true"></i> <span>${hasPin ? t('biolock.migrate_yes') : t('biolock.enable')}</span></button>`}
            <button type="button" id="acc-biolock-guide-btn" class="min-h-11 py-2.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 font-bold inline-flex items-center justify-center gap-1.5">${t('biolock.guide')}</button>
          </div>
        </div>
        <div class="pt-2 border-t border-slate-200 dark:border-slate-700">
          <label for="acc-widget-balance" class="flex items-start gap-2 cursor-pointer">
            <input id="acc-widget-balance" type="checkbox" class="mt-0.5 accent-emerald-600" ${widgetBalanceShown ? 'checked' : ''}>
            <span>
              <span class="block font-bold text-slate-500 dark:text-slate-400">${t('widget.show_balance')}</span>
              <span class="block text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">${t('widget.show_balance_hint')}</span>
            </span>
          </label>
          <span class="block font-bold text-slate-500 dark:text-slate-400 mt-3 mb-1.5">${t('widget.theme')}</span>
          <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label="${t('widget.theme')}">${widgetThemeOptions}</div>
          <span class="block text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">${t('widget.theme_hint')}</span>
        </div>
        <div class="flex flex-wrap gap-2 pt-2">
          <button type="button" data-action="swalClose|changeOwnPassword" class="flex-1 min-h-11 py-2.5 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5"><i class="ph ph-key" aria-hidden="true"></i> <span>${t('akun.change_password')}</span></button>
          ${hasPin && !getBiolock() ? `<button type="button" id="acc-clear-pin-btn" class="min-h-11 py-2.5 px-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 font-bold inline-flex items-center justify-center gap-1.5"><i class="ph ph-lock-open" aria-hidden="true"></i> <span>${t('pin.remove')}</span></button>` : ''}
        </div>
        <div class="pt-3 border-t border-slate-200 dark:border-slate-700 space-y-2">
          <p class="text-xs text-slate-500 dark:text-slate-400">
            ${t('akun.legal')}
            <a href="privacy.html" target="_blank" rel="noopener noreferrer" class="text-brand dark:text-brand-ink font-semibold underline">${t('akun.privacy')}</a> ·
            <a href="terms.html" target="_blank" rel="noopener noreferrer" class="text-brand dark:text-brand-ink font-semibold underline">${t('akun.terms')}</a>
          </p>
          <button type="button" id="acc-delete-account-btn" class="w-full min-h-11 py-2 px-3 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 font-bold inline-flex items-center justify-center gap-1.5 hover:bg-rose-100 dark:hover:bg-rose-950/50 transition-colors">
            <i class="ph ph-trash" aria-hidden="true"></i> <span>${t('akun.delete_permanent')}</span>
          </button>
        </div>
      </div>`;
  }

  function bindAccountModalEvents() {
    // G9: sorot tema widget terpilih seketika (tanpa class peer-*).
    document.querySelectorAll('input[name="acc-widget-theme"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        document.querySelectorAll('input[name="acc-widget-theme"]').forEach((r) => {
          const card = r.nextElementSibling;
          if (card) card.style.borderColor = r.checked ? '' : 'transparent';
          if (card) card.classList.toggle('border-brand', r.checked);
        });
      });
    });
    const clr = document.getElementById('acc-clear-pin-btn');
    if (clr) {
      clr.addEventListener('click', async () => {
        Swal.close();
        if (!(await promptVerifyCurrentPin(t('pin.verify_to_remove')))) return;
        // PIN dihapus: kembalikan data lokal ke plaintext selagi DEK masih
        // di memori, baru hapus kunci wrap + hash + salt.
        try { await migrateLocalDataToPlaintext(); } catch (err) {
          if(typeof showActionError==='function') showActionError(err);
          return;
        }
        // Retain old wraps for legacy data, but mark PIN explicitly disabled.
        const feat=root.__mkFeat||{};
        if(typeof feat.archiveQueuePin==='function') feat.archiveQueuePin(root.__mkAuthUserId);
        if(root.__mkAuthUserId) localStorage.setItem('mk_offline_pin_disabled_v2:'+encodeURIComponent(root.__mkAuthUserId),'1');
        localStorage.removeItem('mk_app_pin_hash');
        localStorage.removeItem('mk_app_pin_salt');
        localStorage.removeItem(PIN_DATA_KEY_WRAP_KEY);
        localStorage.removeItem('mk_biometric_pin_enabled');
        localStorage.removeItem('mk_biometric_cred_id');
        clearPinDataKey();
        // v3.20.30 (B1): sesi kembali plaintext (seperti sebelum PIN ada).
        await unbindSessionFromPin();
        await writePinLockState({ attempts: 0, lockedUntil: 0, lockoutCount: 0, failuresTotal: 0, passwordResetRequired: false });
        sessionStorage.removeItem('mk_pin_unlocked');
        pushWidgetSnapshotAfterPinChange();
        Swal.fire({ icon: 'info', title: t('pin.removed'), timer: 1200, showConfirmButton: false, customClass: { popup: getSwalClass() } });
      });
    }
    const bioEnable = document.getElementById('acc-biolock-enable-btn');
    if (bioEnable) bioEnable.addEventListener('click', async () => { Swal.close(); await enableBiolockFlow(); });
    const bioDisable = document.getElementById('acc-biolock-disable-btn');
    if (bioDisable) bioDisable.addEventListener('click', async () => { Swal.close(); await disableBiolockFlow(); });
    const bioGuide = document.getElementById('acc-biolock-guide-btn');
    if (bioGuide) bioGuide.addEventListener('click', () => { Swal.close(); if (typeof root.openOnboardingWizard === 'function') root.openOnboardingWizard(true); });
    const delBtn = document.getElementById('acc-delete-account-btn');
    if (delBtn) delBtn.addEventListener('click', () => { Swal.close(); deleteOwnAccountFlow(); });
    if (root.__mkFeat && typeof root.__mkFeat.decorateAccountBiometricRow === 'function') {
      root.__mkFeat.decorateAccountBiometricRow(Boolean(localStorage.getItem('mk_app_pin_hash')));
    }
  }

  async function openAccountSettingsModal() {
    const hasPin = Boolean(localStorage.getItem('mk_app_pin_hash'));
    const res = await Swal.fire({
      title: t('akun.settings_title'),
      html: buildAccountSettingsHtml(hasPin),
      showCancelButton: true,
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      didOpen: bindAccountModalEvents,
      preConfirm: () => {
        const displayName = (document.getElementById('acc-display-name').value || '').trim();
        const pinEl = document.getElementById('acc-pin-input');
        const pin = pinEl ? (pinEl.value || '').trim() : '';
        const widgetBalanceEl = document.getElementById('acc-widget-balance');
        if (displayName.length < 2) {
          Swal.showValidationMessage(t('akun.name_min'));
          return false;
        }
        if (pin && checkPinPolicy(pin) !== '') {
          Swal.showValidationMessage(checkPinPolicy(pin));
          return false;
        }
        const widgetThemeEl = document.querySelector('input[name="acc-widget-theme"]:checked');
        return { displayName, pin, widgetBalance: widgetBalanceEl ? Boolean(widgetBalanceEl.checked) : null, widgetTheme: widgetThemeEl ? widgetThemeEl.value : null };
      }
    });
    if (!res.isConfirmed || !res.value) return;
    if (res.value.pin && hasPin && !(await promptVerifyCurrentPin(t('pin.verify_current')))) return;
    await applyAccountSettingsUpdate(res.value);
  }

  async function applyAccountSettingsUpdate(val) {
    try {
      // Hotfix P0 (2026-11-28): hasPin DULU hanya didefinisikan di
      // openAccountSettingsModal(); fungsi ini memakainya di cabang PIN
      // sehingga setiap set/ubah PIN melempar ReferenceError.
      // Hitung di sini supaya selalu dalam scope.
      const hasPin = Boolean(localStorage.getItem('mk_app_pin_hash'));
      // A verified old PIN is required even when the DEK is already in memory.
      // Reject before changing the profile, binding the session or writing any keys.
      if (val.pin && hasPin && !lastVerifiedPin) throw new Error('Verifikasi PIN lama diperlukan.');
      if (val.displayName !== root.sessionUser) {
        const out = await callServer('api_updateOwnProfile', val.displayName);
        if (out && out.displayName) {
          root.sessionUser = out.displayName;
          const uEl = document.getElementById('ui-username');
          if (uEl) uEl.innerText = root.sessionUser;
          if (typeof updateDashboardTitle === 'function') updateDashboardTitle();
        }
      }
      if (val.pin) {
        const oldPin = lastVerifiedPin;
        if(hasPin && localStorage.getItem(PIN_DATA_KEY_WRAP_KEY) && !pinDataKey && (!oldPin || !(await unwrapPinDataKey(oldPin)))) throw new Error('Kunci PIN lama tidak dapat dipulihkan.');
        // v3.20.30 (B1): ikat sesi ke PIN BARU dulu — bila gagal,
        // JANGAN lanjut (fail-closed): hash tanpa ikatan = celah
        // bypass kembali. DEK belum diutak-atik di titik ini, jadi
        // gagal bind tidak meninggalkan state setengah jalan.
        // 'no-session' (tidak ada klien/sesi) bukan gagal: tidak ada
        // token yang perlu dilindungi, pengikatan dicoba lagi saat
        // unlock pertama setelah login.
        if ((await bindCurrentSessionToPin(val.pin)) === 'failed') {
          throw new Error(t('pin.session_bind_failed_text'));
        }
        if (hasPin) {
          // PIN diubah: DEK sama, bungkus ulang dengan PIN baru — data lokal
          // tidak perlu dienkripsi ulang. Gelombang 7b: rewrap memakai
          // wrapPinDataKey (600.000 iterasi) dan hashPin di bawah juga
          // 600.000, jadi hasil ganti PIN selalu format baru.
          let rewrapped = false;
          if (oldPin) rewrapped = await rewrapPinDataKey(oldPin, val.pin);
          if (!rewrapped) {
            if(localStorage.getItem(PIN_DATA_KEY_WRAP_KEY)) throw new Error('Kunci PIN lama dipertahankan; perubahan PIN gagal.');
            await createPinDataKey(val.pin);
            await migrateLocalDataToEncrypted();
          }
        } else {
          // PIN baru dibuat saat data lama masih plaintext: buat DEK +
          // bungkus, lalu enkripsi data lama.
          await createPinDataKey(val.pin);
          await migrateLocalDataToEncrypted();
        }
        localStorage.setItem('mk_app_pin_hash', await hashPin(val.pin));
        if(root.__mkAuthUserId) localStorage.removeItem('mk_offline_pin_disabled_v2:'+encodeURIComponent(root.__mkAuthUserId));
        lastVerifiedPin = '';
        await markPinUnlocked();
        pushWidgetSnapshotAfterPinChange();
      }
      // A1: saklar saldo widget — disimpan eksplisit ('1'/'0') supaya
      // default "mati bila PIN aktif" tidak menimpa pilihan pengguna.
      if (typeof val.widgetBalance === 'boolean') {
        try { localStorage.setItem('mk_widget_show_balance', val.widgetBalance ? '1' : '0'); } catch (_) { /* ignore */ }
        pushWidgetSnapshotAfterPinChange();
      }
      // G9: tema widget persisten; snapshot berikutnya membawanya ke
      // native (push paksa supaya widget langsung berganti tema).
      if (typeof val.widgetTheme === 'string') {
        const ws = root.__mkWidgetSnapshot || {};
        if (typeof ws.setWidgetTheme === 'function') ws.setWidgetTheme(val.widgetTheme);
        else {
          try { localStorage.setItem('mk_widget_theme', val.widgetTheme); } catch (_) { /* ignore */ }
        }
        pushWidgetSnapshotAfterPinChange();
      }
      Swal.fire({ icon: 'success', title: t('akun.saved'), timer: 1300, showConfirmButton: false, customClass: { popup: getSwalClass() } });
    } catch (err) {
      if (typeof showActionError === 'function') showActionError(err);
    }
  }

  // Gelombang 7c Item 3 — hapus akun untuk akun Google-only.
  // Akun Google-only tidak punya password, jadi T4 password tidak bisa
  // mereka penuhi. Bukti penggantinya adalah autentikasi SEGAR lewat
  // Google: access token sesi yang baru diterbitkan lewat login ulang
  // Google (server memeriksa amr/iat ≤ 10 menit — lihat
  // supabase/functions/delete-account/index.ts). Klien hanya memutuskan
  // JALUR mana yang ditampilkan; server yang memutuskan boleh/tidak.
  const DELETE_ACCOUNT_GOOGLE_PENDING_KEY = 'mk_delete_account_google_pending_v1';
  const BIOLOCK_GOOGLE_RESET_PENDING_KEY = 'mk_biolock_google_reset_pending_v1';
  const GOOGLE_REAUTH_FRESH_MS = 10 * 60 * 1000;

  function getAuthClient() {
    return (root.__mkSb && root.__mkSb.sb) || root.sb || null;
  }

  // Daftar provider dari app_metadata (ditulis server GoTrue — tidak
  // bisa diubah pengguna, berbeda dengan user_metadata). Fallback ke
  // `provider` tunggal bila array `providers` tidak ada.
  function authProvidersOf(user) {
    if (!user || typeof user !== 'object') return [];
    const meta = user.app_metadata;
    if (!meta || typeof meta !== 'object') return [];
    if (Array.isArray(meta.providers)) return meta.providers.filter((p) => typeof p === 'string');
    if (typeof meta.provider === 'string' && meta.provider) return [meta.provider];
    return [];
  }

  function isGoogleOnlyAccount(user) {
    const providers = authProvidersOf(user);
    return providers.length === 1 && providers[0] === 'google';
  }

  // Dekode payload JWT (base64url) — hanya untuk cek kesegaran LOKAL
  // (UX: perlu redirect Google atau tidak). Keputusan akhir di server.
  function decodeJwtPayloadLocal(token) {
    try {
      const parts = String(token || '').split('.');
      if (parts.length !== 3 || !parts[1]) return null;
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
      const bin = atob(padded);
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch (_) { return null; }
  }

  // true bila access token ini diterbitkan lewat login Google < 10 menit
  // lalu (entri amr `oauth`). Refresh token TIDAK menggeser amr, jadi
  // token hasil refresh sesi lama tetap basi di sini — sama seperti
  // pemeriksaan server.
  function isFreshGoogleSessionToken(accessToken, nowMs) {
    const claims = decodeJwtPayloadLocal(accessToken);
    if (!claims || typeof claims !== 'object') return false;
    const nowSec = Math.floor((typeof nowMs === 'number' ? nowMs : Date.now()) / 1000);
    const amr = Array.isArray(claims.amr) ? claims.amr : [];
    const entry = amr.find((e) => e && typeof e === 'object' && e.method === 'oauth');
    if (!entry || typeof entry.timestamp !== 'number') return false;
    if (entry.timestamp > nowSec + 60 || nowSec - entry.timestamp > 600) return false;
    if (typeof claims.iat !== 'number') return false;
    return claims.iat <= nowSec + 60 && nowSec - claims.iat <= 600;
  }

  async function readGoogleDeletePending() {
    try {
      const raw = sessionStorage.getItem(DELETE_ACCOUNT_GOOGLE_PENDING_KEY);
      if (!raw) return null;
      const pending = JSON.parse(raw);
      if (!pending || typeof pending !== 'object' || typeof pending.startedAt !== 'number') return null;
      if (Date.now() - pending.startedAt > GOOGLE_REAUTH_FRESH_MS) {
        try { sessionStorage.removeItem(DELETE_ACCOUNT_GOOGLE_PENDING_KEY); } catch (_) { /* ignore */ }
        return null;
      }
      return pending;
    } catch (_) { return null; }
  }

  // Dialog akhir jalur Google-only: ketik HAPUS (sesudah autentikasi
  // segar) → kirim oauth_token. Dipakai baik saat sesi sudah segar
  // maupun saat resume setelah kembali dari Google.
  // Salinan revisi lokal milik pemilik sesi aktif. K8/I2 (G7): dipanggil
  // sesudah server mengonfirmasi penghapusan akun DAN saat logout biasa.
  // Jangan pernah memakai id akun terakhir; akun lain di perangkat ini
  // tidak disentuh.
  async function clearOwnerRevisions(owner) {
    if (!owner || owner !== root.__mkAuthUserId || !root.indexedDB) return;
    root.stopLocalRevision?.();
    try {
      await new Promise((resolve, reject) => {
        const open = root.indexedDB.open('mk-personal-revisions', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('copies');
        open.onerror = () => reject(open.error);
        open.onblocked = () => reject(new Error('IndexedDB blocked'));
        open.onsuccess = () => {
          const db = open.result;
          try {
            const tx = db.transaction('copies','readwrite');
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error);
            tx.objectStore('copies').delete(owner);
          } catch (error) { reject(error); }
          finally { db.close(); }
        };
      });
    } catch (_) {
      console.warn('Cadangan perangkat akun terhapus belum dapat dibersihkan.');
    }
  }

  async function deleteOwnAccountGoogleConfirm(email, accessToken) {
    const keyword = t('akun.delete_keyword');
    const confirmRes = await Swal.fire({
      icon: 'warning',
      title: t('akun.delete_title'),
      html: `
        <div class="text-left text-xs space-y-2 text-slate-600 dark:text-slate-300">
          <p>${t('akun.delete_warn')}</p>
          <p>${t('akun.google_no_password_10min')}</p>
          ${email ? `<p>${t('akun.google_account')} <strong>${escapeHtmlJS(email)}</strong></p>` : ''}
          <label for="del-acc-confirm" class="block font-bold pt-1">${t('akun.delete_type')} <span class="text-rose-600">${keyword}</span> ${t('akun.delete_type_suffix')}</label>
          <input id="del-acc-confirm" type="text" autocomplete="off" class="swal2-input" style="margin:0;width:100%" placeholder="${keyword}">
        </div>`,
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      confirmButtonText: t('akun.delete_permanent_btn'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      preConfirm: () => {
        const v = String((document.getElementById('del-acc-confirm') || {}).value || '').trim().toUpperCase();
        if (v !== 'HAPUS' && v !== 'DELETE') {
          Swal.showValidationMessage(t('akun.type_delete_first'));
          return false;
        }
        return { confirmation: v };
      }
    });
    if (!confirmRes.isConfirmed || !confirmRes.value) return false;
    Swal.fire({ title: t('akun.deleting'), text: t('akun.deleting_wait'), allowOutsideClick: false, didOpen: () => Swal.showLoading(), customClass: { popup: getSwalClass() } });
    try {
      const deletedOwner = root.__mkAuthUserId;
      await callServer('api_deleteOwnAccount', confirmRes.value.confirmation, null, accessToken);
      if (deletedOwner !== root.__mkAuthUserId) return;
      await clearOwnerRevisions(deletedOwner);
      if (deletedOwner !== root.__mkAuthUserId) return;
      await Swal.fire({ icon: 'success', title: t('akun.deleted'), text: t('akun.deleted_text'), timer: 1400, showConfirmButton: false, customClass: { popup: getSwalClass() } });
      // Akun sudah terhapus di server: antrean offline tidak mungkin lagi
      // tersinkronisasi, jadi lewati penjaga antrean & bersihkan sisa lokal.
      if (deletedOwner === root.__mkAuthUserId && typeof root.logout === 'function') await root.logout({ force: true, purgeDeletedAccount: true });
      return true;
    } catch (err) {
      if (typeof showActionError === 'function') showActionError(err);
      else Swal.fire({ icon: 'error', title: t('akun.delete_failed'), text: toUserErrorMessage(err, isEn() ? 'en' : 'id'), customClass: { popup: getSwalClass() } });
      return false;
    }
  }

  // Dialog awal jalur Google-only saat sesi basi: ketik HAPUS + tombol
  // "Lanjutkan dengan Google" → simpan penanda resume → login ulang
  // Google (redirect; `prompt: 'select_account'` memaksa pemilih akun
  // supaya re-autentikasi eksplisit dan terlihat — penting untuk aksi
  // destruktif). Setelah kembali, resume otomatis menampilkan dialog
  // akhir (deleteOwnAccountGoogleConfirm).
  async function deleteOwnAccountGoogleReauth() {
    const keyword = t('akun.delete_keyword');
    const confirmRes = await Swal.fire({
      icon: 'warning',
      title: t('akun.delete_title'),
      html: `
        <div class="text-left text-xs space-y-2 text-slate-600 dark:text-slate-300">
          <p>${t('akun.delete_warn')}</p>
          <p>${t('akun.google_no_password_relogin')}</p>
          <label for="del-acc-confirm" class="block font-bold pt-1">${t('akun.delete_type')} <span class="text-rose-600">${keyword}</span> ${t('akun.delete_type_suffix')}</label>
          <input id="del-acc-confirm" type="text" autocomplete="off" class="swal2-input" style="margin:0;width:100%" placeholder="${keyword}">
        </div>`,
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      confirmButtonText: t('akun.continue_google'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      preConfirm: () => {
        const v = String((document.getElementById('del-acc-confirm') || {}).value || '').trim().toUpperCase();
        if (v !== 'HAPUS' && v !== 'DELETE') {
          Swal.showValidationMessage(t('akun.type_delete_first'));
          return false;
        }
        return { confirmation: v };
      }
    });
    if (!confirmRes.isConfirmed || !confirmRes.value) return;
    try {
      try {
        sessionStorage.setItem(DELETE_ACCOUNT_GOOGLE_PENDING_KEY, JSON.stringify({ confirmation: confirmRes.value.confirmation, startedAt: Date.now() }));
      } catch (_) { /* tanpa penanda, resume tidak jalan — pengguna mengulang dari awal */ }
      const sb = getAuthClient();
      if (!sb || !sb.auth || typeof sb.auth.signInWithOAuth !== 'function') {
        throw new Error(t('akun.google_unavailable'));
      }
      // redirectTo = halaman ini (rumus yang sama dengan authRedirectUrl
      // di supabase-auth.js) — supaya kembali ke aplikasi setelah Google.
      const redirectTo = window.location.origin + window.location.pathname;
      const useNativeOAuth = typeof root.isNativeApp === 'function' && root.isNativeApp() &&
        typeof root.startNativeOAuth === 'function';
      if (useNativeOAuth) {
        const { error } = await root.startNativeOAuth(sb, 'google');
        if (error) throw error;
      } else {
        const { error } = await sb.auth.signInWithOAuth({
          provider: 'google',
          options: { redirectTo, queryParams: { prompt: 'select_account' } }
        });
        if (error) throw error;
      }
    } catch (err) {
      try { sessionStorage.removeItem(DELETE_ACCOUNT_GOOGLE_PENDING_KEY); } catch (_) { /* ignore */ }
      if (typeof showActionError === 'function') showActionError(err);
      else Swal.fire({ icon: 'error', title: t('akun.google_start_failed'), text: toUserErrorMessage(err, isEn() ? 'en' : 'id'), customClass: { popup: getSwalClass() } });
    }
  }

  let googleDeleteResumeScheduled = false;
  let googleDeleteResumeRunning = false;

  // Lanjutan alur hapus akun Google-only setelah kembali dari Google:
  // penanda ada di sessionStorage → tunggu PIN terbuka dulu (bila PIN
  // diset) supaya dialog tidak menimpa layar kunci PIN → dialog akhir
  // (ketik HAPUS lagi, sesudah autentikasi segar) → kirim oauth_token.
  // Best-effort: gagal di sini tidak boleh merusak pemuatan aplikasi;
  // pengguna bisa mengulang dari Pengaturan Akun.
  async function maybeResumeGoogleDeleteAccount() {
    if (googleDeleteResumeRunning) return;
    googleDeleteResumeRunning = true;
    try {
      const pending = await readGoogleDeletePending();
      if (!pending) return;
      const sb = getAuthClient();
      if (!sb || !sb.auth || typeof sb.auth.getSession !== 'function') return;
      while (typeof localStorage !== 'undefined' && localStorage.getItem('mk_app_pin_hash') &&
          sessionStorage.getItem('mk_pin_unlocked') !== '1') {
        if (Date.now() - pending.startedAt > GOOGLE_REAUTH_FRESH_MS) return;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      const { data } = await sb.auth.getSession();
      const session = (data && data.session) || null;
      if (!session || !session.user || !isGoogleOnlyAccount(session.user)) {
        try { sessionStorage.removeItem(DELETE_ACCOUNT_GOOGLE_PENDING_KEY); } catch (_) { /* ignore */ }
        return;
      }
      if (!isFreshGoogleSessionToken(session.access_token)) {
        try { sessionStorage.removeItem(DELETE_ACCOUNT_GOOGLE_PENDING_KEY); } catch (_) { /* ignore */ }
        await Swal.fire({
          icon: 'info',
          title: t('akun.google_expired'),
          text: t('akun.google_expired_text'),
          customClass: { popup: getSwalClass() }
        });
        return;
      }
      // Penanda dibersihkan sekarang — dialog akhir yang tampil sudah
      // cukup; reload di tengah dialog tidak boleh memutar ulang alur.
      try { sessionStorage.removeItem(DELETE_ACCOUNT_GOOGLE_PENDING_KEY); } catch (_) { /* ignore */ }
      await deleteOwnAccountGoogleConfirm(session.user.email || '', session.access_token);
    } catch (_) {
      // Best-effort (lihat komentar di atas).
    } finally {
      googleDeleteResumeRunning = false;
    }
  }

  // v3.40: tawaran ekspor data lengkap (hak portabilitas UU PDP)
  // sebelum konfirmasi akhir hapus akun. Dialog + ekspornya ada di
  // ui-ekspor-pdp.js (lazy). Modul gagal dimuat = alur hapus tetap
  // lanjut; konfirmasi akhir (ketik HAPUS + bukti login) tetap wajib.
  async function offerPdpExportFirst() {
    try {
      if (typeof root.offerPdpExportBeforeDelete !== 'function' && root.mkLazy &&
          typeof root.mkLazy.ensureAction === 'function') {
        await root.mkLazy.ensureAction('offerPdpExportBeforeDelete');
      }
    } catch (err) {
      console.warn('Tawaran ekspor data tidak bisa dimuat:', err);
    }
    if (typeof root.offerPdpExportBeforeDelete !== 'function') return true;
    return Boolean(await root.offerPdpExportBeforeDelete());
  }

  async function deleteOwnAccountFlow() {
    if (!(await offerPdpExportFirst())) return;
    // Tentukan dulu jenis akun dari provider (app_metadata, ditulis
    // server). Google-only → bukti OAuth segar; ber-password → dialog
    // lama (password). Bila jenis akun tidak bisa ditentukan
    // (sesi/metadata hilang) → fallback ke dialog password.
    const sb = getAuthClient();
    let user = null;
    try {
      if (sb && sb.auth && typeof sb.auth.getUser === 'function') {
        const { data } = await sb.auth.getUser();
        user = (data && data.user) || null;
      }
    } catch (_) { user = null; }
    if (user && isGoogleOnlyAccount(user)) {
      // Sesi sudah segar (baru login Google < 10 menit)? Langsung ke
      // dialog akhir tanpa redirect. Kalau tidak, minta login ulang.
      let freshToken = null;
      try {
        if (sb && sb.auth && typeof sb.auth.getSession === 'function') {
          const { data } = await sb.auth.getSession();
          const token = (data && data.session && data.session.access_token) || null;
          if (token && isFreshGoogleSessionToken(token)) freshToken = token;
        }
      } catch (_) { freshToken = null; }
      if (freshToken) {
        await deleteOwnAccountGoogleConfirm(user.email || '', freshToken);
      } else {
        await deleteOwnAccountGoogleReauth();
      }
      return;
    }
    const keyword = t('akun.delete_keyword');
    const confirmRes = await Swal.fire({
      icon: 'warning',
      title: t('akun.delete_title'),
      html: `
        <div class="text-left text-xs space-y-2 text-slate-600 dark:text-slate-300">
          <p>${t('akun.delete_warn')}</p>
          <label for="del-acc-confirm" class="block font-bold pt-1">${t('akun.delete_type')} <span class="text-rose-600">${keyword}</span> ${t('akun.delete_type_suffix')}</label>
          <input id="del-acc-confirm" type="text" autocomplete="off" class="swal2-input" style="margin:0;width:100%" placeholder="${keyword}">
          <label for="del-acc-password" class="block font-bold pt-1">${t('akun.current_password')}</label>
          <input id="del-acc-password" type="password" autocomplete="current-password" class="swal2-input" style="margin:0;width:100%" placeholder="${t('akun.password')}">
          <p class="text-xs text-slate-500 dark:text-slate-400">${t('akun.password_again_why')}</p>
        </div>`,
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      confirmButtonText: t('akun.delete_permanent_btn'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      preConfirm: () => {
        const v = String((document.getElementById('del-acc-confirm') || {}).value || '').trim().toUpperCase();
        if (v !== 'HAPUS' && v !== 'DELETE') {
          Swal.showValidationMessage(t('akun.type_delete_first'));
          return false;
        }
        const password = String((document.getElementById('del-acc-password') || {}).value || '');
        if (!password) {
          Swal.showValidationMessage(t('akun.enter_current_password'));
          return false;
        }
        return { confirmation: v, password };
      }
    });
    if (!confirmRes.isConfirmed || !confirmRes.value) return;
    Swal.fire({ title: t('akun.deleting'), text: t('akun.deleting_wait'), allowOutsideClick: false, didOpen: () => Swal.showLoading(), customClass: { popup: getSwalClass() } });
    try {
      const deletedOwner = root.__mkAuthUserId;
      await callServer('api_deleteOwnAccount', confirmRes.value.confirmation, confirmRes.value.password);
      if (deletedOwner !== root.__mkAuthUserId) return;
      await clearOwnerRevisions(deletedOwner);
      if (deletedOwner !== root.__mkAuthUserId) return;
      await Swal.fire({ icon: 'success', title: t('akun.deleted'), text: t('akun.deleted_text'), timer: 1400, showConfirmButton: false, customClass: { popup: getSwalClass() } });
      // Akun sudah terhapus di server: antrean offline tidak mungkin lagi
      // tersinkronisasi, jadi lewati penjaga antrean & bersihkan sisa lokal.
      if (deletedOwner === root.__mkAuthUserId && typeof root.logout === 'function') await root.logout({ force: true, purgeDeletedAccount: true });
    } catch (err) {
      if (typeof showActionError === 'function') showActionError(err);
      else Swal.fire({ icon: 'error', title: t('akun.delete_failed'), text: toUserErrorMessage(err, isEn() ? 'en' : 'id'), customClass: { popup: getSwalClass() } });
    }
  }

  const basePinLockAlertOpts = () => ({
    allowOutsideClick: false,
    allowEscapeKey: false,
    showDenyButton: true,
    denyButtonText: t('akun.sign_out'),
    denyButtonColor: '#64748b',
    customClass: { popup: getSwalClass() }
  });

  function showPinCooldownAlert(waitSec) {
    return Swal.fire({
      ...basePinLockAlertOpts(),
      icon: 'warning',
      title: t('pin.locked_temp'),
      text: t('pin.locked_retry').replace('{n}', waitSec),
      confirmButtonText: t('pin.retry')
    });
  }

  function promptAppPinInput(onBiometricSuccess) {
    const feat = root.__mkFeat || {};
    return Swal.fire({
      ...basePinLockAlertOpts(),
      title: t('pin.enter_app'),
      input: 'password',
      inputAttributes: { inputmode: 'numeric', maxlength: '6', autocomplete: 'off' },
      inputPlaceholder: t('pin.digits_placeholder'),
      confirmButtonText: t('pin.unlock'),
      didOpen: () => {
        if (typeof feat.decoratePinModalBiometricButton === 'function') feat.decoratePinModalBiometricButton(onBiometricSuccess);
      }
    });
  }

  // Gelombang 6 (U27): layar kunci penuh saat re-lock — overlay opaque
  // yang MENUTUPI seluruh konten (logo + "Aplikasi Terkunci"), sebagai
  // ganti mengandalkan blur saja: angka keuangan tidak boleh terlihat
  // samar di balik blur saat HP ditinggal terbuka. Overlay dibuat sekali
  // dan dipakai ulang; DOM konten TIDAK dihapus, jadi setelah PIN benar
  // data kembali tampil seperti semula. z-90 menutupi sidebar/header/
  // bottom-nav (z-30/40) tetapi berada di bawah modal PIN SweetAlert2
  // (z-1060), jadi prompt PIN tetap tampil di atasnya.
  let pinLockOverlayEl = null;
  // v3.29 (review keamanan): layar penuh modul lazy yang memuat angka
  // (sheet Kilas Balik, web/ui-kilas-balik.js) DITUTUP saat terkunci,
  // bukan sekadar ditimpa overlay — DOM-nya hilang dan listener
  // keyboard-nya lepas sebelum prompt PIN/biometrik tampil.
  function closeSensitiveSheets() {
    try {
      if (typeof root.closeKilasBalik === 'function') root.closeKilasBalik();
    } catch (_) { /* kunci tetap jalan walau penutupan gagal */ }
    // v3.40: modal Swal berangka (detail dompet, dompet kredit, arisan;
    // ditandai kelas mk-sensitive-swal) ikut ditutup. Jalur PIN
    // menggantinya dengan Swal PIN, tetapi jalur biometrik tidak.
    try {
      const S = root.Swal;
      if (S && typeof S.isVisible === 'function' && S.isVisible() && typeof S.getPopup === 'function') {
        const popup = S.getPopup();
        if (popup && popup.classList && popup.classList.contains('mk-sensitive-swal')) S.close();
      }
    } catch (_) { /* kunci tetap jalan walau penutupan gagal */ }
  }
  function showPinLockOverlay() {
    if (typeof document === 'undefined' || !document.body) return;
    closeSensitiveSheets();
    if (!pinLockOverlayEl) {
      const ov = document.createElement('div');
      ov.id = 'mkPinLockOverlay';
      ov.className = 'fixed inset-0 z-[90] bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center gap-4 p-6';
      ov.setAttribute('role', 'status');
      ov.setAttribute('aria-label', t('pin.app_locked_aria'));
      ov.innerHTML =
        '<div class="w-16 h-16 brand-gradient brand-border-glow rounded-3xl flex items-center justify-center shrink-0">' +
        '<i class="ph ph-wallet text-3xl text-white" aria-hidden="true"></i></div>' +
        '<p class="font-extrabold text-lg text-slate-900 dark:text-white tracking-tight">' + t('pin.app_locked') + '</p>' +
        '<p class="text-xs font-semibold text-slate-500 dark:text-slate-400 text-center leading-relaxed">' + (getBiolock() ? t('biolock.enter_to_continue') : t('pin.enter_to_continue')) + '</p>';
      pinLockOverlayEl = ov;
    }
    if (!document.body.contains(pinLockOverlayEl)) document.body.appendChild(pinLockOverlayEl);
    pinLockOverlayEl.classList.remove('hide');
    // Tambal lag 2 langkah 3: overlay kunci adalah layar pertama
    // yang harus dilihat pengguna — splash native (launchAutoHide
    // false) wajib hilang di sini, bukan menunggu dashboard.
    if (typeof root.hideNativeSplash === 'function') root.hideNativeSplash();
  }
  function hidePinLockOverlay() {
    if (pinLockOverlayEl) pinLockOverlayEl.classList.add('hide');
  }

  // Mengembalikan `true` bila sesi unlocked / PIN tidak diset, `false` bila
  // pengguna memilih keluar (logout) atau verifikasi dibatalkan saat terkunci.
  // Pemanggil (mis. loadInitialAppData) JANGAN merender data bila hasilnya false.
  // Retired wraps are recovery material, never an authentication credential.
  // Before verified login, ownership is unknown: quarantine rather than claim.
  function preservePinBeforeReset(owner) {
    if ((root.__mkAuthUserId || '') !== owner) throw new Error('Akun berubah selama pemulihan PIN.');
    const saved={};
    for(const key of ['mk_app_pin_hash','mk_app_pin_salt','mk_pin_data_key_wrap']) {
      const value=localStorage.getItem(key);
      if(value!==null) saved[key]=value;
    }
    if(saved.mk_pin_data_key_wrap) {
      const raw=JSON.stringify(saved);
      const prefix='mk_offline_pin_retired_v2:'+encodeURIComponent(owner||'legacy')+':';
      // Do not overwrite any prior retired material.
      let key=prefix+Date.now(),n=0;
      while(localStorage.getItem(key)!==null) key=prefix+Date.now()+':'+(++n);
      localStorage.setItem(key,raw);
      if(localStorage.getItem(key)!==raw) throw new Error('Kunci pemulihan belum tersimpan.');
    }
    if(owner) {
      const key='mk_offline_pin_disabled_v2:'+encodeURIComponent(owner);
      localStorage.setItem(key,'1');
      if(localStorage.getItem(key)!=='1') throw new Error('Status pemulihan PIN belum tersimpan.');
    }
  }

  // Pengguna membuktikan kepemilikan akun dengan password, wrap lama
  // diarsipkan sebagai bahan pemulihan, lalu PIN aktif dihapus supaya
  // pengguna membuat PIN baru. Batal/gagal = tetap terkunci (false).
  async function resetPinAfterPasswordReverify(titleKey, textKey) {
    const owner=root.__mkAuthUserId||'';
    const pwOk = await promptAccountPasswordReverify();
    if (!pwOk) return false;
    try { preservePinBeforeReset(owner); }
    catch (_) {
      await Swal.fire({icon:'error',title:'Pemulihan PIN ditunda',text:'Kunci lama belum dapat diarsipkan. Data dan PIN lama dipertahankan.'});
      return false;
    }
    localStorage.removeItem('mk_app_pin_hash');
    localStorage.removeItem('mk_app_pin_salt');
    localStorage.removeItem(PIN_DATA_KEY_WRAP_KEY);
    clearPinDataKey();
    // v3.20.30 (B1): PIN lama mati -> ikatan sesinya ikut dihapus
    // (KEK-nya turunan PIN lama, tidak bisa dibuka PIN baru).
    clearPinSessionBinding();
    try { sessionStorage.setItem('mk_pin_unlocked', '1'); } catch (_) { /* ignore */ }
    await Swal.fire({
      icon: 'info',
      title: t(titleKey),
      text: t(textKey),
      customClass: { popup: getSwalClass() }
    });
    return true;
  }

  // Gelombang 8: PIN lama 4-5 digit diminta diganti ke 6 digit sesudah
  // berhasil membuka kunci. "Nanti" boleh; pertanyaan muncul lagi di
  // unlock berikutnya. Penggantian memakai jalur ubah PIN yang sama
  // dengan Pengaturan Akun (ikat sesi, bungkus ulang DEK, hash baru).
  async function promptShortPinUpgrade() {
    try {
      if (getBiolock() || !isShortLegacyPin(lastVerifiedPin)) return false;
      const res = await Swal.fire({
        icon: 'info',
        title: t('security.pin_upgrade_title'),
        html: `<p class="text-xs text-left">${t('security.pin_upgrade_text')}</p>`,
        input: 'password',
        inputAttributes: { inputmode: 'numeric', maxlength: '6', autocomplete: 'off' },
        inputPlaceholder: t('security.pin_upgrade_placeholder'),
        showCancelButton: true,
        confirmButtonText: t('security.pin_upgrade_save'),
        cancelButtonText: t('security.pin_upgrade_later'),
        customClass: { popup: getSwalClass() },
        preConfirm: (value) => {
          const next = String(value || '').trim();
          const err = checkPinPolicy(next);
          if (err) { Swal.showValidationMessage(err); return false; }
          return next;
        }
      });
      if (!res || !res.isConfirmed || !res.value) return false;
      const next = String(res.value).trim();
      if (checkPinPolicy(next) !== '') return false;
      await applyAccountSettingsUpdate({ displayName: root.sessionUser, pin: next });
      return !isShortLegacyPin(lastVerifiedPin);
    } catch (_) {
      return false;
    }
  }

  async function verifyAppPinIfEnabledInner() {
    // Gelombang 7: kunci biometrik terdaftar = jalur utama. PIN
    // tidak ditanya lagi; gagal biometrik -> password akun.
    if (getBiolock()) {
      const bioResult = await verifyBiolockIfEnrolled();
      if (bioResult !== null) return bioResult;
    }
    const savedHash = localStorage.getItem('mk_app_pin_hash');
    // v3.20.30 (B1): JANGAN langsung return true bila hash hilang.
    // Hash hilang + sesi terikat PIN = persis bypass audit B1 (hapus
    // kunci -> aplikasi terbuka). PIN memang belum pernah diset hanya
    // bila TIDAK ADA ikatan sesi: baru boleh return true. Bila ada
    // ikatan, paksa pemulihan lewat password akun; batal / gagal ->
    // tetap terkunci (false). Sesi di server tidak hilang — password
    // akun selalu bisa memulihkan akses.
    if (!savedHash) {
      if (!hasPinBoundSession()) return true;
      const pwOk = await promptAccountPasswordReverify();
      if (!pwOk) return false;
      clearPinSessionBinding();
      await Swal.fire({
        icon: 'info',
        title: t('pin.pin_reset_needed'),
        text: t('pin.pin_reset_needed_text'),
        customClass: { popup: getSwalClass() }
      });
      return true;
    }
    // Hash ada. Shortcut sessionStorage 'mk_pin_unlocked' TIDAK BOLEH
    // melewati gerbang ini bila sesi terikat PIN tapi KEK belum ada di
    // memori: sessionStorage bertahan melewati reload tab, KEK tidak —
    // tanpa PIN ulang, envelope sesi tidak bisa dibuka.
    if (sessionStorage.getItem('mk_pin_unlocked') === '1' && (!hasPinBoundSession() || hasPinSessionKey())) return true;
    await ensurePinLockStateLoaded();
    // S6: after the v3.20.7 cut-off, a legacy PIN hash is dead. The user
    // proves account ownership with the password. Retire the old wrap
    // into a verified recovery archive before clearing the active PIN. A failed or
    // cancelled re-verification keeps the app locked (returns false).
    if (isLegacyPinHash(savedHash) && isLegacyPinCutoffPassed()) {
      return resetPinAfterPasswordReverify('pin.old_reset', 'pin.old_reset_text');
    }
    // Gelombang 8: hash terikat Keystore tetapi kuncinya pasti tidak
    // ada (data disalin ke HP lain / Keystore dihapus). PIN apa pun
    // tidak akan cocok; jangan minta PIN, langsung pemulihan password.
    if (isHwBoundPinHash(savedHash) && (await isPinHwKeyMissing())) {
      return resetPinAfterPasswordReverify('security.pin_device_key_lost_title', 'security.pin_device_key_lost_text');
    }
    pinPromptShown = true;
    const mainEl = document.getElementById('mainContent');
    if (mainEl) mainEl.classList.add('blur-md', 'pointer-events-none');
    // Gelombang 6 (U27): blur saja tidak cukup — tutup konten dengan
    // layar kunci penuh yang opaque (blur dipertahankan sebagai lapisan
    // kedua bila overlay gagal tampil).
    showPinLockOverlay();
    try {
      // Biometrik TIDAK bisa menurunkan DEK dari PIN: bila DEK belum ada di
      // memori (buka aplikasi baru / setelah re-lock), unlock biometrik saja
      // tidak cukup — alur jatuh kembali ke memasukkan PIN sekali untuk
      // unwrap DEK, baru setelah itu sesi dianggap unlocked.
      // v3.20.30 (B1): hal yang sama berlaku untuk KEK sesi — biometrik
      // hanya cukup bila sesi TIDAK terikat PIN, atau KEK sudah ada di
      // memori (unlock PIN sebelumnya di tab yang sama).
      if (root.__mkFeat && typeof root.__mkFeat.tryBiometricUnlock === 'function') {
        let bioOk = false;
        try { bioOk = await root.__mkFeat.tryBiometricUnlock(); } catch (_) { bioOk = false; }
        if (bioOk && hasPinDataKey() && (!hasPinBoundSession() || hasPinSessionKey())) {
          await markBiometricUnlocked();
          return true;
        }
        // bioOk tapi DEK/KEK belum tersedia -> lanjut ke prompt PIN di bawah.
      }
      while (true) {
        const state = await readPinLockState();
        if (state.passwordResetRequired) {
          const pwOk = await promptAccountPasswordReverify();
          if (!pwOk) {
            const res = await Swal.fire({
              ...basePinLockAlertOpts(),
              icon: 'warning',
              title: t('pin.still_locked'),
              text: t('pin.still_locked_text'),
              confirmButtonText: t('pin.retry')
            });
            if (res.isDenied) { if (typeof root.logout === 'function') root.logout(); return false; }
            continue;
          }
        }
        const waitSec = getPinCooldownSeconds();
        if (waitSec > 0) {
          const waitRes = await showPinCooldownAlert(waitSec);
          if (waitRes.isDenied) { if (typeof root.logout === 'function') root.logout(); return false; }
          continue;
        }
        let unlockedByBio = false;
        const res = await promptAppPinInput(() => { unlockedByBio = true; Swal.close(); });
        if (unlockedByBio) {
          if (hasPinDataKey() && (!hasPinBoundSession() || hasPinSessionKey())) { await markBiometricUnlocked(); break; }
          await Swal.fire({
            icon: 'info',
            title: t('pin.required_once'),
            text: t('pin.required_once_text'),
            customClass: { popup: getSwalClass() }
          });
          continue;
        }
        if (res.isDenied) { if (typeof root.logout === 'function') root.logout(); return false; }
        // Review keamanan v3.30 (F7): prompt PIN tidak punya tombol batal,
        // Esc, atau klik luar. Dismiss hanya terjadi bila Swal lain
        // (mis. toast "tersimpan" dari simpan yang selesai sesudah app
        // terkunci) menggantikannya — tampilkan prompt lagi, JANGAN
        // dihitung PIN salah. Keluar (isDenied) tetap ditangani di atas.
        if (res.isDismissed) continue;
        const pin = String(res.value || '').trim();
        if (await verifyPinMatches(pin, savedHash)) {
          // PIN benar: simpan di memori sekali (dipakai rewrap DEK saat
          // PIN diubah + pemulihan sesi terikat di boot) lalu buka DEK
          // dan ikat sesi ke PIN (migrasi pengguna lama: bind pertama).
          lastVerifiedPin = pin;
          if (!(await ensurePinDataKeyAfterUnlock(pin))) {
            // Keystore error sesaat saat membuka wrap DEK bukan alasan
            // menahan aplikasi di layar pemulihan: coba lagi.
            if (pinHwState.transient) {
              await Swal.fire({ icon: 'error', title: t('pin.verify_failed'), text: t('security.pin_device_key_error'), customClass: { popup: getSwalClass() } });
              continue;
            }
            await Swal.fire({icon:'error',title:'Pemulihan PIN diperlukan',text:'Kunci lama dipertahankan. Jangan hapus penyimpanan lokal.'});
            return false;
          }
          await unlockPinSession(pin);
          await markPinUnlocked();
          // PIN 4-5 digit: minta ganti ke 6 digit dulu. Selain itu,
          // tawaran pindah ke biometrik sesudah masuk (tidak memblokir
          // boot; ditunda 7 hari bila ditolak).
          if (isShortLegacyPin(pin)) setTimeout(() => { promptShortPinUpgrade(); }, 600);
          else setTimeout(() => { maybeOfferBiolockMigration(); }, 600);
          break;
        }
        // Gelombang 8: kegagalan Keystore bukan PIN salah, jadi tidak
        // dihitung sebagai percobaan.
        if (pinHwState.lostKey) {
          return resetPinAfterPasswordReverify('security.pin_device_key_lost_title', 'security.pin_device_key_lost_text');
        }
        if (pinHwState.transient) {
          await Swal.fire({ icon: 'error', title: t('pin.verify_failed'), text: t('security.pin_device_key_error'), customClass: { popup: getSwalClass() } });
          continue;
        }
        const st = await recordFailedPinAttempt();
        const left = Math.max(0, MAX_PIN_ATTEMPTS - st.attempts);
        const msg = st.passwordResetRequired
          ? t('pin.locked_until_pw')
          : st.lockedUntil
            ? t('pin.limit_reached').replace('{n}', formatLockoutDuration(st.lockedUntil - Date.now()))
            : t('pin.attempts_left').replace('{n}', left);
        await Swal.fire({ icon: 'error', title: t('pin.wrong'), text: msg, timer: 1300, showConfirmButton: false, customClass: { popup: getSwalClass() } });
      }
      return true;
    } finally {
      pinPromptShown = false;
      hidePinLockOverlay();
      if (mainEl) mainEl.classList.remove('blur-md', 'pointer-events-none');
    }
  }

  // Wrapper single-flight (lihat pinVerifyInFlight di atas): pemanggil
  // bersamaan menerima promise yang sama — satu prompt PIN, satu hasil,
  // tidak ada yang dianggap "sudah unlock" sebelum PIN benar.
  function verifyAppPinIfEnabled() {
    if (pinVerifyInFlight) return pinVerifyInFlight;
    pinVerifyInFlight = (async () => {
      try {
        return await verifyAppPinIfEnabledInner();
      } finally {
        pinVerifyInFlight = null;
      }
    })();
    return pinVerifyInFlight;
  }

  function buildQuickMenuCard(id, cardCls, iconCls, iconName, title, sub) {
    return `<button type="button" id="${id}" class="p-4 rounded-2xl border flex flex-col items-center justify-center gap-1.5 hover:shadow-sm transition-colors ${cardCls}">` +
      `<span class="w-10 h-10 rounded-xl flex items-center justify-center ${iconCls}"><i class="ph-bold ph-${iconName} text-xl" aria-hidden="true"></i></span>` +
      `<span>${title}</span><span class="text-xs font-medium opacity-80">${sub}</span></button>`;
  }

  async function openQuickAddMenu() {
    const cards = [
      buildQuickMenuCard('fab-out', 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-900/40', 'bg-rose-100 dark:bg-rose-500/20', 'minus-circle', t('dash.btn_pengeluaran'), t('quick.expense_desc')),
      buildQuickMenuCard('fab-in', 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-900/40', 'bg-emerald-100 dark:bg-emerald-500/20', 'plus-circle', t('dash.btn_pemasukan'), t('quick.income_desc')),
      buildQuickMenuCard('fab-ocr', 'bg-brand/10 text-brand dark:text-brand-ink border-brand/25', 'bg-brand/15', 'camera', t('quick.scan_title'), t('quick.scan_desc')),
      buildQuickMenuCard('fab-tf', 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700', 'bg-slate-200/80 dark:bg-slate-700', 'arrows-left-right', t('quick.transfer_title'), t('quick.transfer_desc'))
    ].join('');
    return Swal.fire({
      title: t('quick.title'),
      html: `<div class="grid grid-cols-2 gap-3 text-xs font-bold">${cards}</div>`,
      showConfirmButton: false,
      showCancelButton: true,
      cancelButtonText: t('btn.tutup'),
      customClass: { popup: getSwalClass() },
      didOpen: (popup) => {
        // Audit+rombak 7 Des 2026: FAB + berputar jadi x dan 4 kartu
        // Catat Kilat masuk berurutan (WAAPI, hormat reduced-motion).
        const fabIcon = document.querySelector('#mobileFabBtn i');
        if (root.mkMotion) {
          root.mkMotion.armUserMotion();
          root.mkMotion.fabSpin(fabIcon, true);
          root.mkMotion.staggerIn(popup, '#fab-out, #fab-in, #fab-ocr, #fab-tf');
        }
        document.getElementById('fab-out')?.addEventListener('click', () => { Swal.close(); openForm('Pengeluaran'); });
        document.getElementById('fab-in')?.addEventListener('click', () => { Swal.close(); openForm('Pemasukan'); });
        document.getElementById('fab-ocr')?.addEventListener('click', () => { Swal.close(); openForm('Pengeluaran'); setTimeout(() => triggerReceiptOcr(), 120); });
        document.getElementById('fab-tf')?.addEventListener('click', () => { Swal.close(); openTransferModal('transfer'); });
      },
      didClose: () => {
        const fabIcon = document.querySelector('#mobileFabBtn i');
        if (root.mkMotion) root.mkMotion.fabSpin(fabIcon, false);
      }
    });
  }

  async function installPwaApp() {
    const promptEvt = root._deferredPwaPrompt;
    if (promptEvt && typeof promptEvt.prompt === 'function') {
      promptEvt.prompt();
      try {
        const choice = await promptEvt.userChoice;
        if (choice && choice.outcome === 'accepted') {
          root._deferredPwaPrompt = null;
          document.getElementById('pwaInstallWrap')?.classList.add('hidden');
        }
      } catch (_) { /* ignore */ }
      return;
    }
    // Gelombang 6 (U30): Firefox Android tidak punya beforeinstallprompt —
    // beri petunjuk manual yang sesuai browser itu (Menu ⋮ → Tambahkan
    // ke Layar Utama), mengikuti pola iOS di bawah.
    if (/android/i.test(navigator.userAgent || '') && /firefox/i.test(navigator.userAgent || '')) {
      Swal.fire({
        icon: 'info',
        title: t('pwa.install_title'),
        html: `<p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">${t('pwa.install_firefox')}</p>`,
        confirmButtonText: t('pwa.got_it'),
        customClass: { popup: getSwalClass() }
      });
      return;
    }
    Swal.fire({
      icon: 'info',
      title: t('pwa.install_title'),
      html: `<p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">${t('pwa.install_ios')}</p>`,
      confirmButtonText: t('pwa.got_it'),
      customClass: { popup: getSwalClass() }
    });
  }

  function isPinLockedForShortcut() {
    try {
      const hasPin = Boolean(localStorage.getItem('mk_app_pin_hash') || hasPinBoundSession());
      return hasPin && sessionStorage.getItem('mk_pin_unlocked') !== '1';
    } catch (_) { return false; }
  }

  function handlePwaShortcutAction() {
    if (root._pwaShortcutHandled || !root.isDataReady || isPinLockedForShortcut()) return;
    const action = (new URLSearchParams(root.location.search || '').get('action') || '').toLowerCase();
    if (!action) return;
    root._pwaShortcutHandled = true;
    try {
      root.history.replaceState({}, document.title, root.location.pathname + root.location.hash);
    } catch (_) { /* ignore */ }
    setTimeout(() => {
      if (action === 'pengeluaran' && typeof openForm === 'function') openForm('Pengeluaran');
      else if (action === 'pemasukan' && typeof openForm === 'function') openForm('Pemasukan');
      else if (action === 'scan' && typeof openForm === 'function') {
        openForm('Pengeluaran');
        setTimeout(() => { if (typeof triggerReceiptOcr === 'function') triggerReceiptOcr(); }, 180);
      } else if (action === 'budgeting' && typeof switchView === 'function') switchView('budgeting');
    }, 120);
  }

  // S4: the exact re-lock sequence, shared by the hidden-tab rule and
  // the visible-tab idle timer. Re-locking drops the DEK from memory,
  // so the next unlock needs the PIN once to unwrap it (biometrics
  // alone are not enough). Gelombang 6 (U27): data yang sudah dirender
  // tetap ada di DOM, tetapi verifyAppPinIfEnabled kini menutupinya
  // dengan layar kunci penuh yang opaque (mkPinLockOverlay) + blur
  // sebagai lapisan kedua — angka tidak lagi terlihat samar.
  function lockForIdle() {
    root.stopLocalRevision?.();
    try { sessionStorage.removeItem('mk_pin_unlocked'); } catch (_) { /* ignore */ }
    closeSensitiveSheets();
    clearPinDataKey();
    // v3.20.30 (A1): begitu terkunci, dorong snapshot termask supaya
    // saldo lama tidak terus tampil di widget layar utama.
    pushWidgetSnapshotAfterPinChange();
    verifyAppPinIfEnabled();
  }

  // S4: returns true when an idle lock was triggered. `now` is
  // injectable for tests; defaults to Date.now().
  function checkIdleLock(now) {
    let pinSet = false;
    try { pinSet = Boolean(localStorage.getItem('mk_app_pin_hash')); } catch (_) { pinSet = false; }
    if (!pinSet || pinPromptShown) return false;
    if (typeof document !== 'undefined' && document.visibilityState && document.visibilityState !== 'visible') return false;
    const t = typeof now === 'number' ? now : Date.now();
    if (t - lastActivityAt < AUTO_LOCK_IDLE_MS) return false;
    lockForIdle();
    return true;
  }

  function bindAutoLockListeners() {
    if (autoLockBound || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
    autoLockBound = true;
    ['pointerdown', 'keydown', 'touchstart', 'scroll', 'wheel'].forEach((evt) => {
      document.addEventListener(evt, () => noteActivity(), { passive: true });
    });
    if (typeof setInterval === 'function') {
      setInterval(() => { checkIdleLock(); }, AUTO_LOCK_CHECK_MS);
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      pinLastHiddenAt = Date.now();
    } else if (document.visibilityState === 'visible' && pinLastHiddenAt > 0) {
      const elapsed = Date.now() - pinLastHiddenAt;
      pinLastHiddenAt = 0;
      if (elapsed >= AUTO_LOCK_IDLE_MS && localStorage.getItem('mk_app_pin_hash') && !pinPromptShown) {
        lockForIdle();
      }
    }
  });
  bindAutoLockListeners();

  async function saveInitialAppPin(pin) {
    if (localStorage.getItem('mk_app_pin_hash') || checkPinPolicy(pin) !== '') return false;
    // v3.20.30 (B1): ikat sesi dulu — bila gagal, PIN tidak jadi
    // dibuat (fail-closed, seperti applyAccountSettingsUpdate).
    if ((await bindCurrentSessionToPin(String(pin))) === 'failed') return false;
    localStorage.setItem('mk_app_pin_hash', await hashPin(String(pin)));
    try { await createPinDataKey(String(pin)); } catch (_) { /* without DEK, protected queue writes fail closed */ }
    if(root.__mkAuthUserId) localStorage.removeItem('mk_offline_pin_disabled_v2:'+encodeURIComponent(root.__mkAuthUserId));
    await markPinUnlocked();
    pushWidgetSnapshotAfterPinChange();
    return true;
  }


  /* ============================================================
     GELOMBANG 7 — ORKESTRASI KUNCI BIOMETRIK TANPA PIN
     Bahan kunci internal (hash verifikasi, wrap DEK, envelope
     sesi) memakai rahasia acak 256-bit menggantikan PIN, sehingga
     seluruh enkripsi lokal existing (snapshot, antrean offline,
     kunci Gemini, sesi, widget termask) tetap berlaku persis.
     Rahasia hanya bisa dibuka biometrik terikat kripto atau
     password akun (lihat ui-feat-native-ux.js __mkFeat.biolock).
     ============================================================ */
  function getBiolock() {
    const feat = root.__mkFeat || {};
    return feat.biolock && typeof feat.biolock.readBiolock === 'function' ? feat.biolock.readBiolock() : null;
  }
  function biolockApi() { return (root.__mkFeat && root.__mkFeat.biolock) || null; }

  // Buka DEK + sesi dengan rahasia. Hash yang belum sempat diganti
  // (crash di tengah migrasi) diperbaiki di sini bila DEK terbukti
  // bisa dibuka rahasia — pemulihan mandiri, bukan jalan buntu.
  async function unlockWithLockSecret(secret) {
    if (!secret) return false;
    lastVerifiedPin = secret;
    if (!(await ensurePinDataKeyAfterUnlock(secret))) return false;
    await unlockPinSession(secret);
    const savedHash = localStorage.getItem('mk_app_pin_hash');
    if (!savedHash || !(await verifyPinMatches(secret, savedHash))) {
      try { localStorage.setItem('mk_app_pin_hash', await hashPin(secret)); } catch (_) { /* diperbaiki unlock berikut */ }
    }
    await markPinUnlocked();
    return true;
  }

  async function promptBiolockPassword(blob) {
    if (!blob || !blob.passwordWrap) return null;
    const res = await Swal.fire({
      ...basePinLockAlertOpts(),
      title: t('biolock.password_title'),
      html: `<p class="text-xs text-left">${t('biolock.password_text')}</p>`,
      input: 'password',
      inputAttributes: { autocomplete: 'current-password' },
      inputPlaceholder: t('akun.password'),
      showCancelButton: true,
      confirmButtonText: t('pin.unlock'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    });
    if (res.isDenied) return 'signout';
    if (!res.isConfirmed || !res.value) return null;
    const api = biolockApi();
    const secret = api ? await api.unwrapSecretWithPassword(blob, String(res.value)) : null;
    if (!secret) {
      await recordFailedPinAttempt();
      await Swal.fire({ icon: 'error', title: t('pin.wrong_password'), text: t('biolock.password_wrong'), customClass: { popup: getSwalClass() } });
      return null;
    }
    return secret;
  }

  // Re-auth untuk aksi sensitif di Pengaturan (matikan kunci dll):
  // biometrik dulu, password akun sebagai cadangan. Tidak pernah
  // mengunci permanen: password selalu bisa dicoba lagi.
  async function reauthLockSecret(title) {
    const blob = getBiolock();
    const api = biolockApi();
    if (!blob || !api) return null;
    const secret = await api.unwrapSecretWithBiometric(blob);
    if (secret) return secret;
    const res = await Swal.fire({
      title: title || t('biolock.reauth_title'),
      text: t('biolock.reauth_text'),
      showCancelButton: Boolean(blob.passwordWrap),
      confirmButtonText: blob.passwordWrap ? t('biolock.use_password') : t('btn.tutup'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    });
    if (!res.isConfirmed || !blob.passwordWrap) return null;
    const pw = await promptBiolockPassword(blob);
    return pw && pw !== 'signout' ? pw : null;
  }

  // Audit G (P1): akun Google-only tanpa passwordWrap yang kunci
  // biometriknya rusak tidak punya jalan pulang (tidak ada password
  // akun untuk dibuka). Jalan pulangnya: login ulang Google segar
  // (amr+iat), lalu reset bahan kunci LOKAL. Data server utuh;
  // antrean offline lokal yang terenkripsi DEK lama bisa hilang.
  function shouldOfferBiolockGoogleReset(blob, googleOnly) {
    return Boolean(blob && !blob.passwordWrap && googleOnly);
  }
  function resetLocalBiolockMaterial(storage, uid) {
    const encUid = encodeURIComponent(uid || '');
    const keys = ['mk_biolock_v1', 'mk_app_pin_hash', 'mk_app_pin_salt',
      'mk_pin_data_key_wrap', 'mk_session_pin_bound', 'mk_biometric_pin_enabled',
      'mk_biometric_cred_id', 'mk_biometric_lock_state_v1', 'mk_pin_lock_state_v1',
      'mk_biolock_migration_snooze'];
    keys.forEach((k) => storage.removeItem(k));
    if (uid) {
      for (let i = storage.length - 1; i >= 0; i -= 1) {
        const k = storage.key(i);
        if (typeof k !== 'string') continue;
        if (k === 'mk_offline_pin_archive_v2:' + encUid
          || k.startsWith('mk_offline_pin_archive_v2:' + encUid + ':')
          || k.startsWith('mk_offline_pin_retired_v2:' + encUid + ':')) {
          storage.removeItem(k);
        }
      }
      // Cegah switchQueueIdentity memulihkan arsip/blob rusak saat
      // login berikutnya.
      storage.setItem('mk_offline_pin_disabled_v2:' + encUid, '1');
    }
  }
  async function performBiolockGoogleReset(uid) {
    const api = biolockApi();
    resetLocalBiolockMaterial(localStorage, uid);
    try { sessionStorage.removeItem('mk_pin_unlocked'); } catch (_) { /* abaikan */ }
    try { sessionStorage.removeItem(BIOLOCK_GOOGLE_RESET_PENDING_KEY); } catch (_) { /* abaikan */ }
    clearPinDataKey();
    if (api && typeof api.clearBiolock === 'function') api.clearBiolock();
    if (api && typeof api.deleteNativeLockKey === 'function') {
      try { await api.deleteNativeLockKey(); } catch (_) { /* best-effort */ }
    }
    await Swal.fire({
      icon: 'success', title: t('biolock.google_reset_done_title'),
      text: t('biolock.google_reset_done_text'),
      customClass: { popup: getSwalClass() }
    });
    return true;
  }
  // Dipanggil di awal gerbang kunci: kembali dari redirect Google.
  async function maybeResumeBiolockGoogleReset() {
    let pending = null;
    try {
      const raw = sessionStorage.getItem(BIOLOCK_GOOGLE_RESET_PENDING_KEY);
      pending = raw ? JSON.parse(raw) : null;
    } catch (_) { pending = null; }
    if (!pending || !pending.uid || typeof pending.startedAt !== 'number') return null;
    if (Date.now() - pending.startedAt > 30 * 60 * 1000) {
      try { sessionStorage.removeItem(BIOLOCK_GOOGLE_RESET_PENDING_KEY); } catch (_) { /* abaikan */ }
      return null;
    }
    const sb = getAuthClient();
    if (!sb || !sb.auth || typeof sb.auth.getSession !== 'function') return null;
    let session = null;
    try {
      const { data } = await sb.auth.getSession();
      session = (data && data.session) || null;
    } catch (_) { session = null; }
    if (!session || !session.user || String(session.user.id) !== String(pending.uid)
      || !isGoogleOnlyAccount(session.user)
      || !isFreshGoogleSessionToken(session.access_token)) {
      // Belum segar / akun beda: jangan reset; dialog kunci akan
      // menawarkan jalan ini lagi.
      return null;
    }
    return performBiolockGoogleReset(String(pending.uid));
  }
  async function startBiolockGoogleReset() {
    const sb = getAuthClient();
    let user = null; let session = null;
    try {
      const { data } = await sb.auth.getSession();
      session = (data && data.session) || null;
      user = session && session.user;
    } catch (_) { /* di bawah ditolak jelas */ }
    if (!user || !isGoogleOnlyAccount(user)) return null;
    const confirmRes = await Swal.fire({
      icon: 'warning',
      title: t('biolock.google_reset_title'),
      html: `<div class="text-left text-xs space-y-2"><p>${t('biolock.google_reset_text')}</p><p><strong>${t('biolock.google_reset_queue_warn')}</strong></p></div>`,
      showCancelButton: true,
      confirmButtonText: t('biolock.google_reset_btn'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    });
    if (!confirmRes.isConfirmed) return null;
    if (session && isFreshGoogleSessionToken(session.access_token)) {
      return performBiolockGoogleReset(String(user.id));
    }
    try {
      sessionStorage.setItem(BIOLOCK_GOOGLE_RESET_PENDING_KEY,
        JSON.stringify({ uid: String(user.id), startedAt: Date.now() }));
    } catch (_) { /* tanpa penanda, resume tidak jalan */ }
    const redirectTo = window.location.origin + window.location.pathname;
    const useNativeOAuth = typeof root.isNativeApp === 'function' && root.isNativeApp() &&
      typeof root.startNativeOAuth === 'function';
    try {
      if (useNativeOAuth) {
        const { error } = await root.startNativeOAuth(sb, 'google');
        if (error) throw error;
      } else {
        const { error } = await sb.auth.signInWithOAuth({
          provider: 'google',
          options: { redirectTo, queryParams: { prompt: 'select_account' } }
        });
        if (error) throw error;
      }
    } catch (err) {
      try { sessionStorage.removeItem(BIOLOCK_GOOGLE_RESET_PENDING_KEY); } catch (_) { /* abaikan */ }
      await Swal.fire({ icon: 'error', title: t('akun.google_start_failed'), text: toUserErrorMessage(err, isEn() ? 'en' : 'id'), customClass: { popup: getSwalClass() } });
      return null;
    }
    return 'redirect';
  }

  // Layar kunci biometrik. Urutan: overlay opaque tampil DULU,
  // prompt biometrik sesudahnya (animasi masuk/boot tidak menutupi
  // prompt — lihat ui-shell showPixelBootScreen). Gagal/batal ->
  // dialog pilihan coba lagi / password / keluar, berulang tanpa
  // lockout permanen.
  async function verifyBiolockIfEnrolled() {
    const resumed = await maybeResumeBiolockGoogleReset();
    if (resumed === true) return true;
    const blob = getBiolock();
    const api = biolockApi();
    if (!blob || !api) return null;
    const offerGoogleReset = shouldOfferBiolockGoogleReset(blob, await currentAccountIsGoogleOnly());
    if (sessionStorage.getItem('mk_pin_unlocked') === '1' && hasPinDataKey() && (!hasPinBoundSession() || hasPinSessionKey())) return true;
    pinPromptShown = true;
    const mainEl = document.getElementById('mainContent');
    if (mainEl) mainEl.classList.add('blur-md', 'pointer-events-none');
    showPinLockOverlay();
    try {
      let firstTry = true;
      while (true) {
        if (firstTry) {
          firstTry = false;
          const secret = await api.unwrapSecretWithBiometric(blob);
          if (secret && (await unlockWithLockSecret(secret))) return true;
          if (secret) {
            await Swal.fire({ icon: 'error', title: t('biolock.recovery_title'), text: t('biolock.recovery_text'), customClass: { popup: getSwalClass() } });
            return false;
          }
        }
        const waitSec = api && root.__mkFeat.biometricLock ? root.__mkFeat.biometricLock.getBiometricCooldownSeconds() : 0;
        const res = await Swal.fire({
          ...basePinLockAlertOpts(),
          icon: 'info',
          title: t('biolock.locked_title'),
          text: waitSec > 0 ? t('biolock.cooldown_text').replace('{n}', waitSec) : t('biolock.locked_text'),
          showCancelButton: Boolean(blob.passwordWrap) || offerGoogleReset,
          confirmButtonText: t('biolock.retry_biometric'),
          cancelButtonText: blob.passwordWrap ? t('biolock.use_password') : t('biolock.google_reset_btn'),
          customClass: { popup: getSwalClass() }
        });
        if (res.isDenied) { if (typeof root.logout === 'function') root.logout(); return false; }
        if (offerGoogleReset && (res.dismiss === (Swal.DismissReason && Swal.DismissReason.cancel) || !res.isConfirmed)) {
          const reset = await startBiolockGoogleReset();
          if (reset === true) return true;
          if (reset === 'redirect') return false; // halaman beralih ke Google
          continue;
        }
        if (res.dismiss === (Swal.DismissReason && Swal.DismissReason.cancel) || (!res.isConfirmed && blob.passwordWrap)) {
          const pw = await promptBiolockPassword(blob);
          if (pw === 'signout') { if (typeof root.logout === 'function') root.logout(); return false; }
          if (pw && (await unlockWithLockSecret(pw))) {
            // Kunci biometrik lama tidak valid (mis. sidik jari baru
            // ditambah): tawarkan pendaftaran ulang sesudah masuk,
            // tanpa memblokir pemulihan.
            try {
              if (sessionStorage.getItem('mk_biolock_key_invalidated') === '1') {
                sessionStorage.removeItem('mk_biolock_key_invalidated');
                sessionStorage.setItem('mk_biolock_reenroll_offer', '1');
              }
            } catch (_) { /* abaikan */ }
            return true;
          }
          continue;
        }
        const secret = await api.unwrapSecretWithBiometric(blob);
        if (secret && (await unlockWithLockSecret(secret))) return true;
      }
    } finally {
      pinPromptShown = false;
      hidePinLockOverlay();
      if (mainEl) mainEl.classList.remove('blur-md', 'pointer-events-none');
    }
  }

  async function currentAccountIsGoogleOnly() {
    const sb = getAuthClient();
    try {
      if (sb && sb.auth && typeof sb.auth.getUser === 'function') {
        const { data } = await sb.auth.getUser();
        return Boolean(data && data.user && isGoogleOnlyAccount(data.user));
      }
    } catch (_) { /* abaikan */ }
    return false;
  }

  // Aktifkan / migrasi ke kunci biometrik. Pengguna ber-PIN:
  // verifikasi PIN lama SEKALI (di pemanggil / di sini), lalu PIN
  // pensiun. Pengguna tanpa kunci: hanya atas persetujuan eksplisit
  // di Pengaturan/onboarding, tidak pernah dipaksa tiba-tiba.
  // Semua bungkus dibuat + DIBUKTIKAN bisa dibuka sebelum bahan
  // kunci diganti; gagal di titik mana pun sebelum commit =
  // keadaan lama utuh.
  async function enableBiolockFlow() {
    const api = biolockApi();
    if (!api) return false;
    const avail = await api.checkBiolockAvailability();
    if (!avail.supported) {
      await Swal.fire({ icon: 'warning', title: t('biolock.unsupported_title'), text: t('biolock.unsupported_text'), customClass: { popup: getSwalClass() } });
      return false;
    }
    const hasPin = Boolean(localStorage.getItem('mk_app_pin_hash')) && !getBiolock();
    let oldPin = lastVerifiedPin || '';
    if (hasPin && !oldPin) {
      if (!(await promptVerifyCurrentPin(t('biolock.verify_pin_once')))) return false;
      oldPin = lastVerifiedPin;
    }
    const googleOnly = await currentAccountIsGoogleOnly();
    let password = '';
    if (!googleOnly) {
      const res = await Swal.fire({
        title: t('biolock.setup_password_title'),
        html: `<p class="text-xs text-left">${t('biolock.setup_password_text')}</p>`,
        input: 'password',
        inputAttributes: { autocomplete: 'current-password' },
        inputPlaceholder: t('akun.password'),
        showCancelButton: true,
        confirmButtonText: t('btn.lanjut'),
        cancelButtonText: t('btn.batal'),
        customClass: { popup: getSwalClass() }
      });
      if (!res.isConfirmed || !res.value) return false;
      password = String(res.value);
      // Password pemulihan WAJIB terbukti benar sekarang (online
      // sekali); bungkus dari password salah = jalan pulang palsu.
      const sb = getAuthClient();
      let email = '';
      try { const { data } = await sb.auth.getUser(); email = (data && data.user && data.user.email) || ''; } catch (_) { /* abaikan */ }
      if (!sb || !email) {
        await Swal.fire({ icon: 'warning', title: t('pin.pw_unavailable_title'), text: t('biolock.setup_needs_online'), customClass: { popup: getSwalClass() } });
        return false;
      }
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) {
        await Swal.fire({ icon: 'error', title: t('pin.wrong_password'), text: t('biolock.setup_password_wrong'), customClass: { popup: getSwalClass() } });
        return false;
      }
    } else {
      const res = await Swal.fire({
        icon: 'warning', title: t('biolock.google_only_title'), text: t('biolock.google_only_text'),
        showCancelButton: true, confirmButtonText: t('btn.lanjut'), cancelButtonText: t('btn.batal'),
        customClass: { popup: getSwalClass() }
      });
      if (!res.isConfirmed) return false;
    }
    const secret = api.randomSecret();
    let bioPart;
    try {
      bioPart = await api.createBiometricWrap(secret);
    } catch (err) {
      const code = String((err && err.code) || '');
      await Swal.fire({
        icon: 'warning',
        title: code === 'prf_unsupported' || code === 'native_plugin_missing' ? t('biolock.unsupported_title') : t('biolock.setup_failed_title'),
        text: code === 'prf_unsupported' || code === 'native_plugin_missing' ? t('biolock.unsupported_text') : t('biolock.setup_failed_text'),
        customClass: { popup: getSwalClass() }
      });
      return false;
    }
    const passwordWrap = password ? await api.wrapSecretWithPassword(secret, password) : null;
    const blob = Object.assign({ format: 'mk-biolock-v1', createdAt: Date.now(), passwordWrap }, bioPart);
    // Buktikan kedua jalan bisa membuka rahasia SEBELUM commit.
    const provenBio = await api.unwrapSecretWithBiometric(blob);
    const provenPw = passwordWrap ? await api.unwrapSecretWithPassword(blob, password) : secret;
    if (provenBio !== secret || provenPw !== secret) {
      await Swal.fire({ icon: 'error', title: t('biolock.setup_failed_title'), text: t('biolock.setup_failed_text'), customClass: { popup: getSwalClass() } });
      return false;
    }
    // Commit: blob dulu (jalan pemulihan bila crash di tengah),
    // arsip bahan lama, ikat sesi, bungkus ulang DEK yang sama,
    // hash terakhir. Unlock biometrik memperbaiki hash bila perlu.
    const feat = root.__mkFeat || {};
    try { if (typeof feat.archiveQueuePin === 'function') feat.archiveQueuePin(root.__mkAuthUserId); } catch (_) { /* arsip best-effort */ }
    api.writeBiolock(blob);
    if ((await bindCurrentSessionToPin(secret)) === 'failed') {
      await Swal.fire({ icon: 'error', title: t('biolock.setup_failed_title'), text: t('pin.session_bind_failed_text'), customClass: { popup: getSwalClass() } });
      return false;
    }
    if (localStorage.getItem(PIN_DATA_KEY_WRAP_KEY)) {
      if (!pinDataKey && oldPin) await unwrapPinDataKey(oldPin);
      if (!pinDataKey || !(await rewrapPinDataKey(oldPin, secret))) {
        await Swal.fire({ icon: 'error', title: t('biolock.recovery_title'), text: t('biolock.recovery_text'), customClass: { popup: getSwalClass() } });
        return false;
      }
    } else {
      await createPinDataKey(secret);
      await migrateLocalDataToEncrypted();
    }
    localStorage.setItem('mk_app_pin_hash', await hashPin(secret));
    if (root.__mkAuthUserId) localStorage.removeItem('mk_offline_pin_disabled_v2:' + encodeURIComponent(root.__mkAuthUserId));
    try { localStorage.removeItem('mk_biolock_migration_snooze'); } catch (_) { /* abaikan */ }
    lastVerifiedPin = secret;
    await markPinUnlocked();
    pushWidgetSnapshotAfterPinChange();
    await Swal.fire({ icon: 'success', title: t('biolock.enabled_title'), text: t('biolock.enabled_text'), customClass: { popup: getSwalClass() } });
    return true;
  }

  // Matikan kunci: re-auth biometrik/password, data lokal kembali
  // plaintext, sesi kembali plaintext, semua bahan kunci dihapus.
  async function disableBiolockFlow() {
    const api = biolockApi();
    const secret = await reauthLockSecret(t('biolock.disable_title'));
    if (!secret) return false;
    if (!pinDataKey && !(await unwrapPinDataKey(secret))) {
      await Swal.fire({ icon: 'error', title: t('biolock.recovery_title'), text: t('biolock.recovery_text'), customClass: { popup: getSwalClass() } });
      return false;
    }
    try { await migrateLocalDataToPlaintext(); } catch (err) {
      if (typeof showActionError === 'function') showActionError(err);
      return false;
    }
    const feat = root.__mkFeat || {};
    if (typeof feat.archiveQueuePin === 'function') feat.archiveQueuePin(root.__mkAuthUserId);
    if (root.__mkAuthUserId) localStorage.setItem('mk_offline_pin_disabled_v2:' + encodeURIComponent(root.__mkAuthUserId), '1');
    localStorage.removeItem('mk_app_pin_hash');
    localStorage.removeItem('mk_app_pin_salt');
    localStorage.removeItem(PIN_DATA_KEY_WRAP_KEY);
    localStorage.removeItem('mk_biometric_pin_enabled');
    localStorage.removeItem('mk_biometric_cred_id');
    if (api) { api.clearBiolock(); await api.deleteNativeLockKey(); }
    clearPinDataKey();
    await unbindSessionFromPin();
    await writePinLockState({ attempts: 0, lockedUntil: 0, lockoutCount: 0, failuresTotal: 0, passwordResetRequired: false });
    sessionStorage.removeItem('mk_pin_unlocked');
    pushWidgetSnapshotAfterPinChange();
    await Swal.fire({ icon: 'info', title: t('biolock.disabled_title'), timer: 1400, showConfirmButton: false, customClass: { popup: getSwalClass() } });
    return true;
  }

  // Tawaran migrasi untuk pengguna PIN lama: sesudah PIN benar,
  // tidak memblokir masuk, bisa ditunda 7 hari.
  async function maybeOfferBiolockMigration() {
    try {
      if (getBiolock() || !localStorage.getItem('mk_app_pin_hash')) return;
      const snooze = Number(localStorage.getItem('mk_biolock_migration_snooze') || 0);
      if (snooze && Date.now() - snooze < 7 * 24 * 60 * 60 * 1000) return;
      const api = biolockApi();
      if (!api) return;
      const avail = await api.checkBiolockAvailability();
      if (!avail.supported) return;
      const res = await Swal.fire({
        icon: 'info', title: t('biolock.migrate_title'), text: t('biolock.migrate_text'),
        showCancelButton: true, confirmButtonText: t('biolock.migrate_yes'), cancelButtonText: t('biolock.migrate_later'),
        customClass: { popup: getSwalClass() }
      });
      if (!res.isConfirmed) {
        try { localStorage.setItem('mk_biolock_migration_snooze', String(Date.now())); } catch (_) { /* abaikan */ }
        return;
      }
      await enableBiolockFlow();
    } catch (_) { /* tawaran best-effort, tidak boleh merusak masuk */ }
  }

  /* ============================================================
     GELOMBANG 8 — KEAMANAN PERANGKAT (Pengaturan > Akun & Keamanan)
     logoutAllDevices: signOut scope global mencabut semua refresh
     token akun ini di server; HP yang hilang berhenti begitu access
     token-nya habis. Data lokal perangkat ini dibersihkan lewat
     root.logout (jalur yang sama dengan logout biasa, termasuk
     penjaga antrean offline). Hasil server diumumkan sesudah reload
     oleh supabase-auth.js.
     ============================================================ */
  async function logoutAllDevices() {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      await Swal.fire({ icon: 'warning', title: t('security.logout_all_offline_title'), text: t('security.logout_all_offline_text'), customClass: { popup: getSwalClass() } });
      return false;
    }
    const res = await Swal.fire({
      icon: 'warning',
      title: t('security.logout_all_title'),
      text: t('security.logout_all_confirm'),
      showCancelButton: true,
      focusCancel: true,
      confirmButtonText: t('security.logout_all_yes'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    });
    if (!res || !res.isConfirmed) return false;
    if (typeof root.logout !== 'function') return false;
    await root.logout({ scope: 'global' });
    return true;
  }

  // Daftar periksa HP hilang. Tiap langkah membuka bagian yang sudah
  // ada (ganti password, bot Telegram) lewat data-action.
  async function openLostPhoneChecklist() {
    const step = (n, titleKey, textKey, action) => `
      <li class="flex gap-2.5 py-2 border-t border-slate-200 dark:border-slate-700">
        <span class="w-6 h-6 rounded-full bg-brand/10 text-brand dark:text-brand-ink font-bold text-xs flex items-center justify-center shrink-0">${n}</span>
        <span class="flex-1 min-w-0">
          <span class="block font-bold text-slate-800 dark:text-white">${t(titleKey)}</span>
          <span class="block text-xs text-slate-600 dark:text-slate-300 leading-relaxed mt-0.5">${t(textKey)}</span>
          ${action}
        </span>
      </li>`;
    const btn = (actionName, labelKey) => `<button type="button" data-action="swalClose|${actionName}" class="mt-1.5 min-h-11 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200">${t(labelKey)}</button>`;
    const html = `
      <div class="text-left text-sm space-y-2">
        <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">${t('security.lost_phone_intro')}</p>
        <ol class="list-none">
          ${step(1, 'security.lost_phone_password', 'security.lost_phone_password_text', btn('changeOwnPassword', 'security.lost_phone_password_btn'))}
          ${step(2, 'security.lost_phone_telegram', 'security.lost_phone_telegram_text', btn('openTelegramPairingModal', 'security.lost_phone_telegram_btn'))}
          ${step(3, 'security.lost_phone_passkey', 'security.lost_phone_passkey_text', `<a href="https://passwords.google.com/" target="_blank" rel="noopener noreferrer" class="inline-flex mt-1.5 min-h-11 items-center text-xs font-bold text-brand dark:text-brand-ink underline">${t('security.lost_phone_passkey_link')}</a>`)}
          ${step(4, 'security.lost_phone_logout_all', 'security.lost_phone_logout_all_text', btn('logoutAllDevices', 'security.logout_all'))}
        </ol>
        <p class="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">${t('security.lost_phone_local_note')}</p>
      </div>`;
    await Swal.fire({
      title: t('security.lost_phone_title'),
      html,
      confirmButtonText: t('btn.tutup'),
      customClass: { popup: getSwalClass() }
    });
  }

  Object.assign(root, { openAccountSettingsModal, deleteOwnAccountFlow, openQuickAddMenu, installPwaApp, logoutAllDevices, openLostPhoneChecklist });
  root.__mkFeat = root.__mkFeat || {};
  root.__mkFeat.saveInitialAppPin = saveInitialAppPin;
  root.__mkFeat.clearOwnerRevisions = clearOwnerRevisions;
  root.__mkFeat.enableBiolockFlow = enableBiolockFlow;
  root.__mkFeat.disableBiolockFlow = disableBiolockFlow;
  root.__mkFeat.maybeOfferBiolockMigration = maybeOfferBiolockMigration;
  root.__mkFeat.biolockFlow = { getBiolock, unlockWithLockSecret, verifyBiolockIfEnrolled, reauthLockSecret, promptBiolockPassword };
  // Hotfix P0: dipakai tests/hotfix-p0-ambiguous-id.test.js (regresi hasPin).
  root.__mkFeat.applyAccountSettingsUpdate = applyAccountSettingsUpdate;
  // Gelombang 4: dipakai toggleBiometricUnlock() saat mematikan biometrik.
  root.__mkFeat.promptVerifyCurrentPin = promptVerifyCurrentPin;
  root.__mkFeat.verifyAppPinIfEnabled = verifyAppPinIfEnabled;
  root.__mkFeat.handlePwaShortcutAction = handlePwaShortcutAction;
  // K2: DEK hanya di memori — dibersihkan saat lock/logout. `getPinDataKey`
  // dipakai ui-feat-cache.js / ui-feat-offline.js untuk enkripsi lokal.
  root.__mkFeat.getPinDataKey = getPinDataKey;
  root.__mkFeat.hasPinDataKey = hasPinDataKey;
  root.__mkFeat.clearPinDataKey = clearPinDataKey;
  // Gelombang 7b — test/diagnostic surface: siklus hidup DEK + migrasi
  // iterasi PBKDF2 (dipakai tests/pin-encryption-gating.test.js).
  root.__mkFeat.pinDataKey = {
    createPinDataKey,
    unwrapPinDataKey,
    rewrapPinDataKey,
    ensurePinDataKeyAfterUnlock,
    migratePinDataKeyWrapIterations
  };
  // v3.20.30 (B1) — test/diagnostic surface: siklus hidup sesi
  // terikat PIN (dipakai tests/pin-session-binding.test.js).
  // `clearPinSessionKey` dipakai logout (web/supabase-auth.js).
  root.__mkFeat.clearPinSessionKey = clearPinSessionKey;
  root.__mkFeat.pinSession = {
    hasPinBoundSession,
    bindCurrentSessionToPin,
    unlockPinSession,
    restorePinBoundSession,
    unbindSessionFromPin,
    clearPinSessionBinding,
    clearPinSessionKey,
    hasPinSessionKey
  };
  // T2: state cooldown (IndexedDB) untuk tes / diagnostik.
  root.__mkFeat.pinLock = {
    readPinLockState,
    writePinLockState,
    recordFailedPinAttempt,
    getPinLockStateSync,
    getPinCooldownSeconds,
    isPinPasswordResetRequired,
    lockoutDurationMs: pinLockoutDurationMs
  };
  // Wave 3.1 — test/diagnostic surface: PIN verification (S6), idle
  // auto-lock (S4) and PIN policy (S5).
  root.__mkFeat.wave3Auth = {
    verifyPinMatches,
    derivePinHash,
    derivePinHashHex,
    hashPin,
    parsePinHashIterations,
    parsePinHash,
    isHwBoundPinHash,
    isShortLegacyPin,
    promptShortPinUpgrade,
    PIN_HW_PEPPER,
    PIN_PBKDF2_ITERATIONS,
    PIN_PBKDF2_LEGACY_ITERATIONS,
    isLegacyPinHash,
    isLegacyPinCutoffPassed,
    LEGACY_PIN_CUTOFF_VERSION,
    checkPinPolicy,
    AUTO_LOCK_IDLE_MS,
    autoLock: {
      noteActivity,
      checkIdleLock,
      lockForIdle,
      getLastActivityAt: () => lastActivityAt,
      setLastActivityAt: (ms) => { lastActivityAt = Number(ms) || 0; lastActivityRecordAt = 0; }
    }
  };
  // Gelombang 7c Item 3 — test/diagnostic surface + resume hapus akun
  // Google-only setelah kembali dari Google. `__mkSb` sudah ada saat
  // modul ini dimuat (supabase-core.js dimuat sebelum features-v21 di
  // build.mjs). Cek saat modul dimuat (sesi sudah dipulihkan supabase-js
  // saat ini) + dengarkan SIGNED_IN (callback yang selesai belakangan,
  // mis. deep link native). Sekali-jalan dijaga
  // maybeResumeGoogleDeleteAccount (flag + penanda dibersihkan saat resume).
  root.__mkFeat.biolockGoogleReset = {
    shouldOfferBiolockGoogleReset,
    resetLocalBiolockMaterial,
    maybeResumeBiolockGoogleReset,
    pendingKey: BIOLOCK_GOOGLE_RESET_PENDING_KEY
  };
  root.__mkFeat.googleDelete = {
    isGoogleOnlyAccount,
    isFreshGoogleSessionToken,
    decodeJwtPayloadLocal,
    authProvidersOf,
    maybeResumeGoogleDeleteAccount,
    pendingKey: DELETE_ACCOUNT_GOOGLE_PENDING_KEY,
    freshWindowMs: GOOGLE_REAUTH_FRESH_MS
  };
  try {
    const resumeSb = getAuthClient();
    if (resumeSb && resumeSb.auth && typeof resumeSb.auth.onAuthStateChange === 'function') {
      resumeSb.auth.onAuthStateChange((event) => {
        if (event === 'SIGNED_IN' && !googleDeleteResumeScheduled) {
          googleDeleteResumeScheduled = true;
          maybeResumeGoogleDeleteAccount();
        }
      });
    }
  } catch (_) { /* resume best-effort — pengguna bisa mengulang dari Pengaturan Akun */ }
  maybeResumeGoogleDeleteAccount();
})(typeof window !== 'undefined' ? window : globalThis);
