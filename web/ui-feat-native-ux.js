/* global Swal, getSwalClass */
/* ============================================================
   FEATURES — NATIVE UX (PULL-TO-REFRESH, HAPTICS & BIOMETRIC)
   ============================================================ */
(function (root) {
  'use strict';

  const BIOMETRIC_ENABLED_KEY = 'mk_biometric_pin_enabled';
  const BIOMETRIC_CRED_KEY = 'mk_biometric_cred_id';
  // Gelombang 4 — pembatas percobaan biometrik (R): dulu
  // tryBiometricUnlock() menelan semua kegagalan dan tombol coba-lagi
  // bisa ditekan tanpa batas. Sekarang 5 kegagalan beruntun mengunci
  // biometrik 60 detik, lalu 5 -> 15 -> 60 menit (durasi yang sama
  // dengan lockout PIN supaya mudah diingat). State di localStorage:
  // throttle ini lapisan tambahan — pembatas utama tetap di
  // OS/authenticator (Android/iOS mengunci biometrik setelah ~5
  // gagal). Pengguna yang terkunci selalu bisa memakai PIN.
  const BIOMETRIC_LOCK_STATE_KEY = 'mk_biometric_lock_state_v1';
  const MAX_BIOMETRIC_ATTEMPTS = 5;
  const BIOMETRIC_LOCKOUT_DURATIONS_MS = [60000, 5 * 60000, 15 * 60000, 60 * 60000];

  function readBiometricLockState(store, now) {
    const storage = store || localStorage;
    let parsed = null;
    try { parsed = JSON.parse(storage.getItem(BIOMETRIC_LOCK_STATE_KEY) || 'null'); } catch (_) { parsed = null; }
    const v = parsed && typeof parsed === 'object' ? parsed : {};
    return {
      failures: Number(v.failures) || 0,
      lockedUntil: Number(v.lockedUntil) || 0,
      lockoutCount: Number(v.lockoutCount) || 0
    };
  }

  function writeBiometricLockState(state, store) {
    const storage = store || localStorage;
    const next = {
      failures: Number(state.failures) || 0,
      lockedUntil: Number(state.lockedUntil) || 0,
      lockoutCount: Number(state.lockoutCount) || 0
    };
    try { storage.setItem(BIOMETRIC_LOCK_STATE_KEY, JSON.stringify(next)); } catch (_) { /* abaikan */ }
    return next;
  }

  function biometricLockoutDurationMs(lockoutCount) {
    const idx = Math.max(0, Math.min(lockoutCount - 1, BIOMETRIC_LOCKOUT_DURATIONS_MS.length - 1));
    return BIOMETRIC_LOCKOUT_DURATIONS_MS[idx];
  }

  function getBiometricCooldownSeconds(now) {
    const t = typeof now === 'number' ? now : Date.now();
    const { lockedUntil } = readBiometricLockState();
    return lockedUntil > t ? Math.ceil((lockedUntil - t) / 1000) : 0;
  }

  function recordBiometricFailure(store, now) {
    const t = typeof now === 'number' ? now : Date.now();
    const prev = readBiometricLockState(store, t);
    let next = { failures: prev.failures + 1, lockedUntil: prev.lockedUntil, lockoutCount: prev.lockoutCount };
    if (next.failures >= MAX_BIOMETRIC_ATTEMPTS) {
      const lockoutCount = prev.lockoutCount + 1;
      next = { failures: 0, lockedUntil: t + biometricLockoutDurationMs(lockoutCount), lockoutCount };
    }
    return writeBiometricLockState(next, store);
  }

  function clearBiometricFailures(store) {
    return writeBiometricLockState({ failures: 0, lockedUntil: 0, lockoutCount: 0 }, store);
  }
  const PTR_VIEWS = ['view-dashboard', 'view-histori', 'view-laporan', 'view-aset', 'view-budgeting'];

  const isEn = () => typeof localStorage !== 'undefined' && localStorage.getItem('lang') === 'en';
  const msg = (idStr, enStr) => (isEn() ? enStr : idStr);

  function bytesToBase64Url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function base64UrlToBytes(b64) {
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const bin = atob(String(b64).replace(/-/g, '+').replace(/_/g, '/') + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function isNativePlatform() {
    return Boolean(root.Capacitor && typeof root.Capacitor.isNativePlatform === 'function' && root.Capacitor.isNativePlatform());
  }

  function getNativeBiometricPlugin() {
    const cap = root.Capacitor;
    if (!cap) return null;
    if (cap.Plugins && cap.Plugins.NativeBiometric) return cap.Plugins.NativeBiometric;
    if (isNativePlatform() && typeof cap.registerPlugin === 'function' &&
        (typeof cap.isPluginAvailable !== 'function' || cap.isPluginAvailable('NativeBiometric'))) {
      try {
        const plugin = cap.registerPlugin('NativeBiometric');
        if (plugin) {
          cap.Plugins = cap.Plugins || {};
          cap.Plugins.NativeBiometric = plugin;
          return plugin;
        }
      } catch (_) { /* ignore missing native registration */ }
    }
    return null;
  }

  function resolveWebAuthnRpId() {
    const host = (root.location && root.location.hostname) ? String(root.location.hostname).trim() : '';
    if (!host || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':')) return undefined;
    return host;
  }

  async function checkBiometricAvailability() {
    const isNative = isNativePlatform();
    const nativeBio = getNativeBiometricPlugin();
    if (nativeBio && typeof nativeBio.isAvailable === 'function') {
      try {
        const res = await nativeBio.isAvailable();
        if (res && res.isAvailable) return { supported: true, mode: 'native', reason: 'available', strongAvailable: typeof res.strongAvailable === 'boolean' ? res.strongAvailable : undefined, strongReason: res.strongReason || null };
        if (isNative) return { supported: false, mode: 'native', reason: (res && res.reason) || 'unavailable' };
      } catch (err) {
        if (isNative) return { supported: false, mode: 'native', reason: (err && (err.code || err.message)) || 'unavailable' };
      }
    }
    if (isNative) return { supported: false, mode: 'native_missing', reason: 'native_plugin_missing' };
    if (root.isSecureContext === false) return { supported: false, mode: 'web', reason: 'insecure_context' };
    if (!root.PublicKeyCredential || typeof root.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function') {
      return { supported: false, mode: 'web', reason: 'no_webauthn' };
    }
    try {
      const ok = await root.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      return { supported: Boolean(ok), mode: 'web', reason: ok ? 'available' : 'no_platform_authenticator' };
    } catch (_) {
      return { supported: false, mode: 'web', reason: 'no_platform_authenticator' };
    }
  }

  async function isBiometricUnlockSupported() {
    const res = await checkBiometricAvailability();
    return Boolean(res.supported);
  }

  function isBiometricUnlockEnabled() {
    try {
      return localStorage.getItem(BIOMETRIC_ENABLED_KEY) === '1';
    } catch (_) {
      return false;
    }
  }

  function formatBiometricFailureReason(reasonOrErr) {
    const code = String((reasonOrErr && (reasonOrErr.code || reasonOrErr.name)) || reasonOrErr || '');
    const rawMsg = String((reasonOrErr && reasonOrErr.message) || reasonOrErr || '');
    const map = {
      none_enrolled: msg('Belum ada sidik jari/biometrik terdaftar di pengaturan perangkat.', 'No fingerprint/biometric is enrolled in device settings.'),
      no_hardware: msg('Perangkat ini tidak memiliki sensor sidik jari atau biometrik.', 'This device has no biometric hardware.'),
      hw_unavailable: msg('Sensor biometrik sedang sibuk atau tidak tersedia sementara.', 'Biometric sensor is temporarily unavailable.'),
      native_plugin_missing: msg('Modul biometrik native belum aktif di build aplikasi ini. Perbarui APK terbaru.', 'Native biometric module is missing in this build. Install the latest APK.'),
      insecure_context: msg('Kunci sidik jari di web memerlukan koneksi HTTPS yang aman.', 'Web biometric unlock requires a secure HTTPS connection.'),
      no_webauthn: msg('Browser atau WebView ini belum mendukung kunci biometrik.', 'This browser or WebView does not support biometric unlock.'),
      no_platform_authenticator: msg('Perangkat atau browser belum mengaktifkan autentikator sidik jari/layar kunci.', 'Platform biometric authenticator is unavailable on this device.'),
      SecurityError: msg('Origin saat ini tidak diizinkan untuk kunci biometrik WebAuthn.', 'Current origin is not permitted for WebAuthn biometrics.'),
      // Gelombang 7c: error teknis supabase-js bila lolos dari
      // callWebAuthnFunction tanpa sempat diterjemahkan (mis. jalur
      // lain yang memanggil sb.functions.invoke langsung).
      FunctionsHttpError: msg('Verifikasi server gagal. Coba lagi atau gunakan password akun.', 'Server verification failed. Try again or use your account password.'),
      FunctionsFetchError: msg('Tidak dapat terhubung ke server. Periksa koneksi internet, lalu coba lagi atau gunakan password akun.', 'Cannot reach the server. Check your internet connection, then try again or use your account password.'),
      FunctionsRelayError: msg('Server sedang bermasalah. Coba lagi sebentar lagi atau gunakan password akun.', 'The server is having trouble. Try again shortly or use your account password.')
    };
    if (map[code]) return map[code];
    if (code === 'NotAllowedError' || code === '10' || code === '13' || /cancel|abort|timeout/i.test(rawMsg)) {
      return msg('Verifikasi biometrik dibatalkan atau waktu habis.', 'Biometric verification was cancelled or timed out.');
    }
    return rawMsg || msg('Gagal mengaktifkan kunci biometrik.', 'Failed to activate biometric unlock.');
  }

  async function waitSwalClosed() {
    if (typeof Swal === 'undefined' || typeof document === 'undefined') return;
    if (Swal.isVisible() || document.querySelector('.swal2-popup.swal2-hide')) {
      await new Promise((resolve) => setTimeout(resolve, 180));
    }
  }

  // ============================================================
  // Wave 3.1 / S1 — WebAuthn (web path), SERVER FLOW AKTIF
  // sejak Gelombang 7c (2026-11-28).
  //
  // Alur server (Terverifikasi — lihat anti-slop/audit-044):
  // challenge diterbitkan Edge Function `webauthn` (tabel
  // webauthn_challenges, sekali pakai, kedaluwarsa 5 menit), lalu
  // attestation/assertion diverifikasi di server (tanda tangan ECDSA
  // P-256, rpIdHash, flag UP+UV, counter anti-kloning) dan public key
  // disimpan di webauthn_credentials. Kunci privat tidak pernah
  // keluar dari authenticator; server hanya menyimpan JWK publik.
  //
  // Alur interim sisi-klien di bawah (challenge di sessionStorage,
  // verifikasi WebCrypto di browser) TETAP ADA sebagai kode, tetapi
  // TIDAK TERPAKAI selama WEBAUTHN_SERVER_ENABLED = true — ia hanya
  // jalan bila flag dimatikan lagi. Ia tidak bisa menggantikan server:
  // kunci, challenge store, dan verifikasi hidup di konteks JS yang
  // sama dengan penyerang level halaman. Jangan mengandalkannya.
  //
  // Bila server tidak bisa dihubungi saat unlock, alur mengembalikan
  // null (bukan gagal) — pengguna tetap bisa memakai PIN.
  // ============================================================
  const WEBAUTHN_CHALLENGE_KEY = 'mk_webauthn_challenge_v1';
  const WEBAUTHN_PUBKEY_KEY = 'mk_webauthn_pubkey_v1';
  const WEBAUTHN_COUNTER_KEY = 'mk_webauthn_counter_v1';
  const WEBAUTHN_LAST_SIG_KEY = 'mk_webauthn_last_sig_v1';
  const WEBAUTHN_SERVER_ENABLED = true;

  function webauthnStoreGet(key) {
    try { return sessionStorage.getItem(key); } catch (_) { return null; }
  }
  function webauthnStoreSet(key, value) {
    try { sessionStorage.setItem(key, value); } catch (_) { /* ignore */ }
  }
  function webauthnStoreRemove(key) {
    try { sessionStorage.removeItem(key); } catch (_) { /* ignore */ }
  }
  function webauthnLocalGet(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }
  function webauthnLocalSet(key, value) {
    try { localStorage.setItem(key, value); } catch (_) { /* ignore */ }
  }

  function newWebAuthnChallenge() {
    const challenge = new Uint8Array(32);
    crypto.getRandomValues(challenge);
    return bytesToBase64Url(challenge);
  }

  // Single-use challenge store: written BEFORE create()/get(), read
  // (and deleted) exactly once when the response is verified.
  function storeWebAuthnChallenge(challengeB64) {
    webauthnStoreSet(WEBAUTHN_CHALLENGE_KEY, JSON.stringify({ challenge: challengeB64, createdAt: Date.now() }));
  }
  function consumeWebAuthnChallenge() {
    let parsed = null;
    try { parsed = JSON.parse(webauthnStoreGet(WEBAUTHN_CHALLENGE_KEY) || 'null'); } catch (_) { parsed = null; }
    webauthnStoreRemove(WEBAUTHN_CHALLENGE_KEY);
    if (!parsed || typeof parsed.challenge !== 'string') return '';
    if (Date.now() - Number(parsed.createdAt || 0) > 5 * 60 * 1000) return '';
    return parsed.challenge;
  }

  // --- Minimal CBOR decoder (only what attestationObject needs) ---
  function cborDecode(bytes, offset) {
    const pos = offset || 0;
    if (pos >= bytes.length) throw new Error('CBOR tidak lengkap.');
    const initial = bytes[pos];
    const major = initial >> 5;
    const info = initial & 0x1f;
    let cursor = pos + 1;
    const readArg = () => {
      if (info < 24) return info;
      if (info === 24) return bytes[cursor++];
      if (info === 25) { const v = (bytes[cursor] << 8) | bytes[cursor + 1]; cursor += 2; return v; }
      if (info === 26) {
        const v = ((bytes[cursor] << 24) | (bytes[cursor + 1] << 16) | (bytes[cursor + 2] << 8) | bytes[cursor + 3]) >>> 0;
        cursor += 4; return v;
      }
      if (info === 27) {
        let v = 0;
        for (let i = 0; i < 8; i++) v = v * 256 + bytes[cursor++];
        return v;
      }
      throw new Error('CBOR indefinite length tidak didukung.');
    };
    if (major === 0) return { value: readArg(), next: cursor };
    if (major === 1) return { value: -1 - readArg(), next: cursor };
    if (major === 2) {
      const len = readArg();
      const value = bytes.slice(cursor, cursor + len);
      return { value, next: cursor + len };
    }
    if (major === 3) {
      const len = readArg();
      let str = '';
      for (let i = 0; i < len; i++) str += String.fromCharCode(bytes[cursor + i]);
      return { value: decodeURIComponent(escape(str)), next: cursor + len };
    }
    if (major === 4) {
      const len = readArg();
      const arr = [];
      for (let i = 0; i < len; i++) { const item = cborDecode(bytes, cursor); arr.push(item.value); cursor = item.next; }
      return { value: arr, next: cursor };
    }
    if (major === 5) {
      const len = readArg();
      const obj = {};
      for (let i = 0; i < len; i++) {
        const k = cborDecode(bytes, cursor); cursor = k.next;
        const v = cborDecode(bytes, cursor); cursor = v.next;
        obj[String(k.value)] = v.value;
      }
      return { value: obj, next: cursor };
    }
    if (major === 7) {
      if (info === 20) return { value: false, next: cursor };
      if (info === 21) return { value: true, next: cursor };
      if (info === 22) return { value: null, next: cursor };
      if (info === 23) return { value: undefined, next: cursor };
      if (info === 25) {
        const view = new DataView(bytes.buffer, bytes.byteOffset + cursor, 2);
        return { value: view.getFloat16 ? view.getFloat16(0) : 0, next: cursor + 2 };
      }
      if (info === 26) {
        const view = new DataView(bytes.buffer, bytes.byteOffset + cursor, 4);
        return { value: view.getFloat32(0), next: cursor + 4 };
      }
      if (info === 27) {
        const view = new DataView(bytes.buffer, bytes.byteOffset + cursor, 8);
        return { value: view.getFloat64(0), next: cursor + 8 };
      }
      throw new Error('CBOR simple value tidak didukung.');
    }
    throw new Error('CBOR major type tidak didukung.');
  }

  async function sha256Bytes(data) {
    const buf = await crypto.subtle.digest('SHA-256', data);
    return new Uint8Array(buf);
  }
  function bytesToHex(bytes) {
    return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  // Parse an attestationObject into { credIdB64, jwk, counter, fmt }.
  // Only EC2 P-256 keys (COSE kty 2, crv 1, alg -7) are accepted.
  function parseAttestationObject(attestationBytes) {
    const decoded = cborDecode(attestationBytes, 0).value;
    if (!decoded || typeof decoded !== 'object' || !decoded.authData) throw new Error('Attestation tidak valid.');
    const authData = decoded.authData instanceof Uint8Array ? decoded.authData : new Uint8Array(decoded.authData);
    if (authData.length < 37) throw new Error('authData terlalu pendek.');
    const flags = authData[32];
    if (!(flags & 0x40)) throw new Error('Attestation tanpa data kunci.');
    const counter = ((authData[33] << 24) | (authData[34] << 16) | (authData[35] << 8) | authData[36]) >>> 0;
    const credIdLen = (authData[53] << 8) | authData[54];
    const credId = authData.slice(55, 55 + credIdLen);
    if (credId.length !== credIdLen) throw new Error('credentialId tidak lengkap.');
    const cose = cborDecode(authData, 55 + credIdLen).value;
    if (!cose || cose[1] !== 2 || cose[3] !== -7 || cose[-1] !== 1) {
      throw new Error('Kunci kredensial bukan EC P-256.');
    }
    const x = cose[-2];
    const y = cose[-3];
    if (!(x instanceof Uint8Array) || x.length !== 32 || !(y instanceof Uint8Array) || y.length !== 32) {
      throw new Error('Koordinat kunci P-256 tidak valid.');
    }
    return {
      fmt: String(decoded.fmt || ''),
      credIdB64: bytesToBase64Url(credId),
      counter,
      jwk: { kty: 'EC', crv: 'P-256', x: bytesToBase64Url(x), y: bytesToBase64Url(y) }
    };
  }

  // Verify clientDataJSON: type, challenge (must equal the stored
  // single-use challenge) and origin (must equal location.origin).
  function verifyClientData(clientDataBytes, expectedType, expectedChallenge) {
    if (!clientDataBytes || !clientDataBytes.length || !expectedChallenge) return null;
    let parsed;
    try {
      parsed = JSON.parse(new TextDecoder().decode(clientDataBytes));
    } catch (_) { return null; }
    if (!parsed || parsed.type !== expectedType) return null;
    if (parsed.challenge !== expectedChallenge) return null;
    const expectedOrigin = (root.location && root.location.origin) || '';
    if (!expectedOrigin || parsed.origin !== expectedOrigin) return null;
    return parsed;
  }

  async function verifyRpIdHash(authData, rpId) {
    if (!rpId) return true; // no RP ID configured (IP/localhost): nothing to check
    const expected = await sha256Bytes(new TextEncoder().encode(rpId));
    const actual = authData.slice(0, 32);
    if (actual.length !== 32) return false;
    let diff = 0;
    for (let i = 0; i < 32; i++) diff |= expected[i] ^ actual[i];
    return diff === 0;
  }

  // Verify a WebAuthn assertion against the stored public key.
  // Returns true only when EVERY check passes: clientData (type /
  // challenge / origin), rpIdHash, user-presence + user-verification
  // flags, counter freshness, no signature replay, and a genuine
  // ECDSA P-256 signature. Never throws.
  async function verifyWebAuthnAssertion(assertion, opts) {
    try {
      const o = opts || {};
      if (!assertion || !assertion.response) return false;
      const resp = assertion.response;
      if (!resp.clientDataJSON || !resp.authenticatorData || !resp.signature) return false;
      const clientData = new Uint8Array(resp.clientDataJSON);
      const authData = new Uint8Array(resp.authenticatorData);
      const signature = new Uint8Array(resp.signature);
      if (!verifyClientData(clientData, 'webauthn.get', o.expectedChallenge)) return false;
      if (!o.publicKeyJwk) return false;
      if (!(await verifyRpIdHash(authData, o.rpId))) return false;
      const flags = authData[32];
      if (!(flags & 0x01) || !(flags & 0x04)) return false; // UP + UV required
      // Counter: authenticators that count must strictly increase.
      const counter = authData.length >= 37
        ? ((authData[33] << 24) | (authData[34] << 16) | (authData[35] << 8) | authData[36]) >>> 0
        : 0;
      const storedCounter = Number(o.storedCounter || 0);
      if (counter > 0 && storedCounter > 0 && counter <= storedCounter) return false;
      // Replay: the same assertion signature must never verify twice.
      const sigHash = bytesToHex(await sha256Bytes(signature));
      if (o.lastSignatureHash && sigHash === o.lastSignatureHash) return false;
      const key = await crypto.subtle.importKey(
        'jwk', o.publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']
      );
      const signedData = new Uint8Array(authData.length + 32);
      signedData.set(authData, 0);
      signedData.set(await sha256Bytes(clientData), authData.length);
      const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, signedData);
      if (!ok) return false;
      if (typeof o.onVerified === 'function') o.onVerified({ counter, signatureHash: sigHash });
      return true;
    } catch (_) {
      return false;
    }
  }

  // --- Server flow (aktif sejak Gelombang 7c — lihat catatan S1) ---
  // supabase-js v2 MELEMPAR (bukan mengembalikan { error }) saat Edge
  // Function mengembalikan non-2xx: FunctionsHttpError dengan
  // `.context` = Response mentah (lihat bundle web/vendor/supabase.js
  // — `if (!_.ok) throw new s(_)`). Pesan ramah berbahasa Indonesia
  // dari server hidup di body JSON `{ error }` respons itu, jadi
  // dibaca dulu di sini; bila body tidak terbaca, dipakai pesan
  // fallback yang tetap ramah untuk awam (bukan teks teknis Inggris
  // seperti "Edge Function returned a non-2xx status code").
  async function extractWebAuthnServerError(error) {
    const ctx = error && error.context;
    if (ctx && typeof ctx.json === 'function') {
      try {
        const parsed = await ctx.json();
        if (parsed && typeof parsed.error === 'string' && parsed.error) return parsed.error;
      } catch (_) { /* body tidak terbaca — pakai fallback */ }
    }
    if (ctx && typeof ctx === 'object' && typeof ctx.error === 'string' && ctx.error) return ctx.error;
    return '';
  }
  function webAuthnServerFailureMessage(error) {
    const name = String((error && (error.name || error.code)) || '');
    if (name === 'FunctionsFetchError') {
      return msg('Tidak dapat terhubung ke server. Periksa koneksi internet, lalu coba lagi atau gunakan password akun.', 'Cannot reach the server. Check your internet connection, then try again or use your account password.');
    }
    if (name === 'FunctionsRelayError') {
      return msg('Server sedang bermasalah. Coba lagi sebentar lagi atau gunakan password akun.', 'The server is having trouble. Try again shortly or use your account password.');
    }
    return msg('Verifikasi server gagal. Coba lagi atau gunakan password akun.', 'Server verification failed. Try again or use your account password.');
  }
  // Pesan penolakan server (HTTP 400 dari finish-assertion) — artinya
  // authenticator sudah dipanggil dan server menolak hasilnya (tanda
  // tangan/counter/challenge tidak valid). Itu percobaan GAGAL yang
  // dihitung pembatas percobaan, berbeda dengan server yang tidak
  // terjangkau (null — pengguna tetap bisa memakai PIN).
  const WEBAUTHN_SERVER_REJECTIONS = [
    'Challenge tidak valid atau sudah dipakai.',
    'Tanda tangan tidak valid.',
    'Kredensial tidak dikenal.',
    'Counter tidak naik',
    'clientData tidak valid.',
    'RP ID tidak cocok.',
    'Verifikasi pengguna (UV) wajib.',
    'Data assertion tidak lengkap.',
    'Assertion tidak dapat dibaca',
    'credentialId tidak cocok',
    'Kredensial gagal disimpan.'
  ];
  function isWebAuthnServerRejection(error) {
    const message = String((error && error.message) || '');
    return WEBAUTHN_SERVER_REJECTIONS.some((fragment) => message.includes(fragment));
  }
  async function callWebAuthnFunction(action, body) {
    const sb = (root.__mkSb && root.__mkSb.sb) || null;
    if (!sb || !sb.functions || typeof sb.functions.invoke !== 'function') {
      throw new Error('Klien Supabase belum siap untuk WebAuthn server.');
    }
    let res;
    try {
      res = await sb.functions.invoke('webauthn', { body: Object.assign({ action }, body || {}) });
    } catch (err) {
      const serverMessage = await extractWebAuthnServerError(err);
      throw new Error(serverMessage || webAuthnServerFailureMessage(err));
    }
    const data = (res && res.data) || {};
    const error = res && res.error;
    if (error) {
      const serverMessage = await extractWebAuthnServerError(error);
      throw new Error(serverMessage || webAuthnServerFailureMessage(error));
    }
    return data;
  }
  async function beginWebAuthnServerChallenge(purpose, extra) {
    return callWebAuthnFunction('begin', Object.assign({ purpose }, extra || {}));
  }
  // Audit F: enrollment passkey admin wajib bukti segar (server
  // memeriksa di begin + finish). Admin ber-password memasukkan
  // passwordnya; admin Google-only memakai token sesi Google yang
  // masih segar (amr+iat <=10 menit), selain itu diminta login ulang.
  async function collectAdminEnrollmentProof() {
    if (root.sessionRole !== 'admin') return {};
    const sb = (root.__mkSb && root.__mkSb.sb) || null;
    let providers = [];
    try {
      const { data } = await sb.auth.getUser();
      const meta = (data && data.user && data.user.app_metadata) || {};
      providers = Array.isArray(meta.providers) ? meta.providers : (meta.provider ? [meta.provider] : []);
    } catch (_) { /* server tetap penentu akhir */ }
    if (providers.length === 1 && providers[0] === 'google') {
      let token = '';
      try {
        const { data } = await sb.auth.getSession();
        token = (data && data.session && data.session.access_token) || '';
      } catch (_) { /* di bawah ditolak jelas */ }
      const freshCheck = root.__mkFeat && root.__mkFeat.isFreshGoogleSessionToken;
      if (!token || (typeof freshCheck === 'function' && !freshCheck(token))) {
        throw new Error(msg(
          'Pendaftaran passkey admin wajib login ulang Google yang segar. Keluar, masuk lagi dengan Google, lalu daftarkan passkey dalam 10 menit.',
          'Admin passkey enrollment needs a fresh Google sign-in. Sign out, sign in with Google again, then enroll within 10 minutes.'));
      }
      return { proofMethod: 'oauth', oauth_token: token };
    }
    const res = await Swal.fire({
      title: msg('Verifikasi Admin', 'Admin Verification'),
      text: msg('Masukkan password akun Anda untuk mendaftarkan passkey admin.',
        'Enter your account password to enroll an admin passkey.'),
      input: 'password',
      inputAttributes: { autocomplete: 'current-password' },
      showCancelButton: true,
      confirmButtonText: msg('Lanjut', 'Continue'),
      cancelButtonText: msg('Batal', 'Cancel'),
      customClass: { popup: getSwalClass() }
    });
    if (!res.isConfirmed || !res.value) {
      throw new Error(msg('Pendaftaran passkey dibatalkan.', 'Passkey enrollment cancelled.'));
    }
    return { proofMethod: 'password', password: String(res.value) };
  }
  async function finishWebAuthnServerEnrollment(payload) {
    return callWebAuthnFunction('finish-enrollment', payload);
  }
  async function finishWebAuthnServerAssertion(payload) {
    return callWebAuthnFunction('finish-assertion', payload);
  }

  // Gelombang 6: re-auth admin via passkey. Challenge diterbitkan
  // server terikat aksi+target+detail (purpose 'admin_reauth');
  // assertion yang lolos mengembalikan token bukti sekali pakai.
  // Melempar Error pada kegagalan apa pun — pemanggil (modal admin)
  // menampilkan jalur password sebagai cadangan, admin tidak
  // terkunci hanya karena passkey gagal/dibatalkan.
  async function adminReauthWithWebAuthn(adminAction, targetUserId, detail) {
    if (!WEBAUTHN_SERVER_ENABLED) throw new Error('WebAuthn server tidak aktif.');
    if (!navigator.credentials || typeof navigator.credentials.get !== 'function') {
      throw new Error('Browser ini belum mendukung passkey.');
    }
    const begun = await callWebAuthnFunction('begin', {
      purpose: 'admin_reauth', adminAction, targetUserId, detail: detail || ''
    });
    if (!begun || !begun.challenge) throw new Error('Challenge server tidak tersedia.');
    const publicKey = {
      challenge: base64UrlToBytes(begun.challenge),
      userVerification: 'required',
      timeout: 45000
    };
    const credId = localStorage.getItem(BIOMETRIC_CRED_KEY) || '';
    if (credId) {
      publicKey.allowCredentials = [{ type: 'public-key', id: base64UrlToBytes(credId), transports: ['internal'] }];
    }
    const serverRpId = (begun.rpId && String(begun.rpId)) || resolveWebAuthnRpId();
    if (serverRpId) publicKey.rpId = serverRpId;
    const assertion = await navigator.credentials.get({ publicKey });
    if (!assertion || !assertion.response) throw new Error('Verifikasi passkey dibatalkan.');
    const done = await finishWebAuthnServerAssertion({
      purpose: 'admin_reauth',
      credentialId: responseToBase64Url(assertion.rawId),
      clientDataJSON: responseToBase64Url(assertion.response.clientDataJSON),
      authenticatorData: responseToBase64Url(assertion.response.authenticatorData),
      signature: responseToBase64Url(assertion.response.signature),
      userHandle: responseToBase64Url(assertion.response.userHandle)
    });
    if (!done || !done.verified || !done.reauthToken) {
      throw new Error('Verifikasi passkey gagal.');
    }
    return done.reauthToken;
  }

  function responseToBase64Url(buf) {
    if (!buf) return '';
    return bytesToBase64Url(new Uint8Array(buf));
  }

  async function enrollWebAuthnCredential() {
    if (!navigator.credentials || typeof navigator.credentials.create !== 'function') return '';
    const rpId = resolveWebAuthnRpId();
    // Server flow (aktif Gelombang 7c): challenge datang dari Edge
    // Function; rpId server dipakai bila ada (server-lah yang
    // memverifikasi rpIdHash, jadi nilainya harus sama).
    if (WEBAUTHN_SERVER_ENABLED) {
      const proof = await collectAdminEnrollmentProof();
      const begun = await beginWebAuthnServerChallenge('enrollment', proof);
      if (!begun || !begun.challenge) throw new Error('Challenge server tidak tersedia.');
      const userBytes = new TextEncoder().encode(String(root.sessionUser || 'mykeuguech-user').slice(0, 48));
      const serverRpId = (begun.rpId && String(begun.rpId)) || rpId;
      const rp = serverRpId ? { name: 'MyKeuGuech', id: serverRpId } : { name: 'MyKeuGuech' };
      const cred = await navigator.credentials.create({
        publicKey: {
          challenge: base64UrlToBytes(begun.challenge),
          rp,
          user: { id: userBytes, name: String(root.sessionUser || 'user'), displayName: String(root.sessionUser || 'User') },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
          authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
          timeout: 45000
        }
      });
      if (!cred || !cred.rawId) return '';
      const done = await finishWebAuthnServerEnrollment(Object.assign({}, proof, {
        credentialId: responseToBase64Url(cred.rawId),
        attestationObject: responseToBase64Url(cred.response && cred.response.attestationObject),
        clientDataJSON: responseToBase64Url(cred.response && cred.response.clientDataJSON),
        transports: (cred.response && cred.response.getTransports && cred.response.getTransports()) || ['internal']
      }));
      if (!done || !done.verified) throw new Error('Verifikasi server gagal.');
      return bytesToBase64Url(new Uint8Array(cred.rawId));
    }
    // Interim (client-side): store the challenge BEFORE create(), then
    // verify the attestation response against it and persist the
    // public key — the old code stored nothing at all.
    const challengeB64 = newWebAuthnChallenge();
    storeWebAuthnChallenge(challengeB64);
    const userBytes = new TextEncoder().encode(String(root.sessionUser || 'mykeuguech-user').slice(0, 48));
    const rp = rpId ? { name: 'MyKeuGuech', id: rpId } : { name: 'MyKeuGuech' };
    const cred = await navigator.credentials.create({
      publicKey: {
        challenge: base64UrlToBytes(challengeB64),
        rp,
        user: { id: userBytes, name: String(root.sessionUser || 'user'), displayName: String(root.sessionUser || 'User') },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
        timeout: 45000
      }
    });
    if (!cred || !cred.rawId || !cred.response || !cred.response.attestationObject || !cred.response.clientDataJSON) {
      consumeWebAuthnChallenge();
      return '';
    }
    const expectedChallenge = consumeWebAuthnChallenge();
    const attestationBytes = new Uint8Array(cred.response.attestationObject);
    const clientDataBytes = new Uint8Array(cred.response.clientDataJSON);
    if (!verifyClientData(clientDataBytes, 'webauthn.create', expectedChallenge)) return '';
    let parsed;
    try {
      parsed = parseAttestationObject(attestationBytes);
    } catch (_) {
      return '';
    }
    // rpIdHash lives inside authData (first 32 bytes of attestation's
    // authData); verify it against the RP ID directly.
    const authData = parsed && cborDecode(attestationBytes, 0).value.authData;
    if (!authData || !(await verifyRpIdHash(new Uint8Array(authData), rpId))) return '';
    webauthnLocalSet(WEBAUTHN_PUBKEY_KEY, JSON.stringify(parsed.jwk));
    webauthnLocalSet(WEBAUTHN_COUNTER_KEY, String(parsed.counter || 0));
    webauthnStoreRemove(WEBAUTHN_LAST_SIG_KEY);
    return parsed.credIdB64;
  }

  // Hasil tri-state: true = terverifikasi, false = authenticator
  // dipanggil dan gagal, null = tidak sempat dicoba (nonaktif, tanpa
  // kredensial, tanpa plugin, atau server gagal) — null TIDAK dihitung
  // sebagai kegagalan oleh wrapper di bawah.
  async function tryBiometricUnlockInner() {
    if (!isBiometricUnlockEnabled()) return null;
    const isNative = isNativePlatform();
    const nativeBio = getNativeBiometricPlugin();
    if (nativeBio && typeof nativeBio.verifyIdentity === 'function') {
      try {
        await nativeBio.verifyIdentity({
          title: 'MyKeuGuech',
          subtitle: msg('Verifikasi sidik jari atau wajah', 'Verify fingerprint or face'),
          reason: msg('Buka kunci MyKeuGuech', 'Unlock MyKeuGuech'),
          negativeButtonText: msg('Gunakan password', 'Use password')
        });
        return true;
      } catch (_) {
        return false;
      }
    }
    if (isNative) return null;
    const credId = localStorage.getItem(BIOMETRIC_CRED_KEY) || '';
    if (!credId || !navigator.credentials || typeof navigator.credentials.get !== 'function') return null;
    const rpId = resolveWebAuthnRpId();
    // Server flow (aktif Gelombang 7c): Edge Function menerbitkan
    // challenge dan memverifikasi assertion di server. Gagal menghubungi
    // server -> null (bukan gagal): pengguna tetap bisa memakai PIN.
    if (WEBAUTHN_SERVER_ENABLED) {
      let begun = null;
      try { begun = await beginWebAuthnServerChallenge('assertion'); } catch (_) { begun = null; }
      if (!begun || !begun.challenge) return null;
      const publicKey = {
        challenge: base64UrlToBytes(begun.challenge),
        allowCredentials: [{ type: 'public-key', id: base64UrlToBytes(credId), transports: ['internal'] }],
        userVerification: 'required',
        timeout: 45000
      };
      const serverRpId = (begun.rpId && String(begun.rpId)) || rpId;
      if (serverRpId) publicKey.rpId = serverRpId;
      let assertion = null;
      try { assertion = await navigator.credentials.get({ publicKey }); } catch (_) { return false; }
      if (!assertion || !assertion.response) return false;
      let done = null;
      try {
        done = await finishWebAuthnServerAssertion({
          credentialId: responseToBase64Url(assertion.rawId),
          clientDataJSON: responseToBase64Url(assertion.response.clientDataJSON),
          authenticatorData: responseToBase64Url(assertion.response.authenticatorData),
          signature: responseToBase64Url(assertion.response.signature),
          userHandle: responseToBase64Url(assertion.response.userHandle)
        });
      } catch (err) {
        // Penolakan server (tanda tangan/counter/challenge tidak valid)
        // = percobaan gagal yang dihitung; server tidak terjangkau =
        // null (pengguna tetap bisa memakai PIN).
        return isWebAuthnServerRejection(err) ? false : null;
      }
      return Boolean(done && done.verified);
    }
    // Interim (client-side): challenge is stored BEFORE get(), and the
    // assertion is verified against the stored public key. A bare
    // truthy result (the old `Boolean(assertion)`) no longer unlocks.
    let storedJwk = null;
    try { storedJwk = JSON.parse(webauthnLocalGet(WEBAUTHN_PUBKEY_KEY) || 'null'); } catch (_) { storedJwk = null; }
    if (!storedJwk || storedJwk.kty !== 'EC') return null;
    try {
      const challengeB64 = newWebAuthnChallenge();
      storeWebAuthnChallenge(challengeB64);
      const publicKey = {
        challenge: base64UrlToBytes(challengeB64),
        allowCredentials: [{ type: 'public-key', id: base64UrlToBytes(credId), transports: ['internal'] }],
        userVerification: 'required',
        timeout: 45000
      };
      if (rpId) publicKey.rpId = rpId;
      const assertion = await navigator.credentials.get({ publicKey });
      const expectedChallenge = consumeWebAuthnChallenge();
      if (!assertion) return false;
      return verifyWebAuthnAssertion(assertion, {
        expectedChallenge,
        rpId,
        publicKeyJwk: storedJwk,
        storedCounter: Number(webauthnLocalGet(WEBAUTHN_COUNTER_KEY) || 0),
        lastSignatureHash: webauthnStoreGet(WEBAUTHN_LAST_SIG_KEY) || '',
        onVerified: ({ counter, signatureHash }) => {
          webauthnLocalSet(WEBAUTHN_COUNTER_KEY, String(counter || 0));
          webauthnStoreSet(WEBAUTHN_LAST_SIG_KEY, signatureHash);
        }
      });
    } catch (_) {
      consumeWebAuthnChallenge();
      return false;
    }
  }

  // Gelombang 4: wrapper pembatas percobaan. Cooldown aktif -> jangan
  // panggil authenticator sama sekali. Sukses menghapus counter
  // biometrik; gagal (false) menambah counter; null tidak dihitung.
  let unlocking = false;
  async function tryBiometricUnlock() {
    if (unlocking) return false;
    const owner = root.__mkAuthUserId;
    unlocking = true;
    try {
      return await verifySinglePrompt(owner);
    } finally {
      unlocking = false;
    }
  }

  async function verifySinglePrompt(owner) {
    if (getBiometricCooldownSeconds() > 0) return false;
    let result = null;
    try { result = await tryBiometricUnlockInner(); } catch (_) { result = false; }
    if (owner !== root.__mkAuthUserId) return false;
    if (result === true) { clearBiometricFailures(); return true; }
    if (result === false) recordBiometricFailure();
    return false;
  }

  async function toggleBiometricUnlock() {
    // Gelombang 7: jalur utama kunci biometrik tanpa PIN.
    const feat7 = root.__mkFeat || {};
    if (isBiolockEnrolled() && typeof feat7.disableBiolockFlow === 'function') { await feat7.disableBiolockFlow(); return; }
    if (!isBiolockEnrolled() && typeof feat7.enableBiolockFlow === 'function' && feat7.biolock) { await feat7.enableBiolockFlow(); return; }
    if (!localStorage.getItem('mk_app_pin_hash')) {
      await waitSwalClosed();
      Swal.fire({ icon: 'info', title: msg('Atur PIN Dulu', 'Set PIN First'), text: msg('Simpan PIN 4–6 digit terlebih dahulu sebelum mengaktifkan biometrik.', 'Save a 4–6 digit PIN before enabling biometrics.'), customClass: { popup: getSwalClass() } });
      return;
    }
    if (isBiometricUnlockEnabled()) {
      // Gelombang 4: mematikan biometrik wajib verifikasi ulang PIN —
      // sebelumnya satu ketukan langsung menghapus kunci tanpa bukti
      // kepemilikan (berbeda dengan "Hapus PIN" yang memang memverifikasi).
      const verifier = (root.__mkFeat && root.__mkFeat.promptVerifyCurrentPin) || null;
      if (typeof verifier !== 'function') {
        await waitSwalClosed();
        Swal.fire({ icon: 'warning', title: msg('Verifikasi Tidak Tersedia', 'Verification Unavailable'), text: msg('Verifikasi PIN tidak tersedia saat ini — biometrik tidak dimatikan.', 'PIN verification is unavailable right now — biometrics were not disabled.'), customClass: { popup: getSwalClass() } });
        return;
      }
      if (!(await verifier(msg('Verifikasi PIN untuk Mematikan Biometrik', 'Verify PIN to Disable Biometrics')))) return;
      localStorage.removeItem(BIOMETRIC_ENABLED_KEY);
      localStorage.removeItem(BIOMETRIC_CRED_KEY);
      clearBiometricFailures();
      await waitSwalClosed();
      Swal.fire({ icon: 'info', title: msg('Biometrik dimatikan', 'Biometrics disabled'), timer: 1200, showConfirmButton: false, customClass: { popup: getSwalClass() } });
      return;
    }
    const avail = await checkBiometricAvailability();
    if (!avail.supported) {
      await waitSwalClosed();
      Swal.fire({ icon: 'warning', title: msg('Tidak Didukung', 'Unsupported'), text: formatBiometricFailureReason(avail.reason), customClass: { popup: getSwalClass() } });
      return;
    }
    try {
      const nativeBio = getNativeBiometricPlugin();
      if (nativeBio && typeof nativeBio.verifyIdentity === 'function') {
        await nativeBio.verifyIdentity({
          title: 'MyKeuGuech',
          subtitle: msg('Aktifkan kunci biometrik', 'Enable biometric lock'),
          reason: msg('Tempelkan sidik jari untuk mengaktifkan buka kunci biometrik', 'Verify biometric to enable fingerprint unlock'),
          negativeButtonText: msg('Batal', 'Cancel')
        });
      } else {
        const credId = await enrollWebAuthnCredential();
        if (!credId) throw new Error(msg('Kredensial biometrik gagal dibuat.', 'Failed to create biometric credential.'));
        localStorage.setItem(BIOMETRIC_CRED_KEY, credId);
      }
      localStorage.setItem(BIOMETRIC_ENABLED_KEY, '1');
      if (typeof root.triggerHaptic === 'function') root.triggerHaptic('success');
      await waitSwalClosed();
      Swal.fire({ icon: 'success', title: msg('Biometrik Aktif!', 'Biometrics Enabled!'), timer: 1300, showConfirmButton: false, customClass: { popup: getSwalClass() } });
    } catch (err) {
      await waitSwalClosed();
      Swal.fire({ icon: 'warning', title: msg('Gagal Mengaktifkan', 'Activation Failed'), text: formatBiometricFailureReason(err), customClass: { popup: getSwalClass() } });
    }
  }

  function decoratePinModalBiometricButton(onSuccess) {
    if (!isBiometricUnlockEnabled() || typeof document === 'undefined' || typeof Swal === 'undefined') return;
    const popup = typeof Swal.getPopup === 'function' ? Swal.getPopup() : null;
    if (!popup || popup.querySelector('#mk-pin-bio-btn')) return;
    const wrap = document.createElement('div');
    wrap.id = 'mk-pin-bio-wrap';
    wrap.className = 'mt-3';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'mk-pin-bio-btn';
    btn.className = 'w-full min-h-10 py-2 px-3 rounded-xl bg-brand/10 text-brand dark:text-brand-ink text-xs font-bold inline-flex items-center justify-center gap-1.5';
    const icon = document.createElement('i');
    icon.className = 'ph ph-fingerprint text-base';
    icon.setAttribute('aria-hidden', 'true');
    const lbl = document.createElement('span');
    // Gelombang 6 (U13): bila DEK belum ada di memori, sidik jari saja
    // tidak cukup — PIN tetap diminta sekali untuk membuka kunci enkripsi.
    // Label menyebut itu secara eksplisit supaya tombol tidak menjanjikan
    // buka-kunci penuh. Bila DEK sudah ada (mis. verifikasi PIN di tengah
    // sesi), sidik jari saja memang cukup, jadi label tetap singkat.
    const dekInMemory = root.__mkFeat && typeof root.__mkFeat.hasPinDataKey === 'function'
      ? root.__mkFeat.hasPinDataKey()
      : false;
    lbl.textContent = dekInMemory
      ? msg('Buka dengan Sidik Jari', 'Unlock with Biometrics')
      : msg('Buka dengan Sidik Jari + PIN sekali', 'Unlock with Biometrics + PIN once');
    btn.append(icon, lbl);
    wrap.appendChild(btn);
    if (getBiometricCooldownSeconds() > 0) setBiometricButtonLocked(btn, getBiometricCooldownSeconds());
    const actions = popup.querySelector('.swal2-actions');
    if (actions) popup.insertBefore(wrap, actions);
    else popup.appendChild(wrap);
    bindPinModalBiometricRetry(onSuccess);
  }

  function setBiometricButtonLocked(btn, waitSec) {
    if (!btn) return;
    btn.disabled = true;
    const lbl = btn.querySelector('span');
    if (lbl) lbl.textContent = msg(`Biometrik terkunci — gunakan PIN (${waitSec} dtk)`, `Biometrics locked — use PIN (${waitSec}s)`);
  }

  function bindPinModalBiometricRetry(onSuccess) {
    const btn = typeof document !== 'undefined' ? document.getElementById('mk-pin-bio-btn') : null;
    if (!btn || btn.dataset.bound === '1') return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      // Gelombang 4: hormati cooldown percobaan biometrik.
      const waitSec = getBiometricCooldownSeconds();
      if (waitSec > 0) {
        setBiometricButtonLocked(btn, waitSec);
        await waitSwalClosed();
        Swal.fire({ icon: 'warning', title: msg('Biometrik Terkunci Sementara', 'Biometrics Temporarily Locked'), text: msg(`Terlalu banyak percobaan biometrik yang gagal. Coba lagi dalam ${waitSec} detik atau gunakan password akun.`, `Too many failed biometric attempts. Try again in ${waitSec} seconds or use your account password.`), customClass: { popup: getSwalClass() } });
        return;
      }
      btn.disabled = true;
      try {
        if (await tryBiometricUnlock()) {
          if (typeof onSuccess === 'function') onSuccess();
        } else if (getBiometricCooldownSeconds() > 0) {
          // Kegagalan ini baru saja memicu kunci: biarkan tombol
          // nonaktif sampai cooldown habis.
          setBiometricButtonLocked(btn, getBiometricCooldownSeconds());
        }
      } finally {
        if (document.body && document.body.contains(btn) && getBiometricCooldownSeconds() === 0) btn.disabled = false;
      }
    });
  }

  function decorateAccountBiometricRow(hasPin) {
    // Gelombang 7: Pengaturan merender seksi kunci biometrik sendiri
    // (ui-feat-account.js); baris lama berbasis input PIN pensiun.
    if (typeof document !== 'undefined' && document.getElementById('acc-biolock-section')) return;
    const pinInput = document.getElementById('acc-pin-input');
    if (!pinInput || !pinInput.parentElement) return;
    const container = pinInput.parentElement;
    if (container.querySelector('#acc-bio-row')) return;
    const row = document.createElement('div');
    row.id = 'acc-bio-row';
    row.className = 'mt-2.5 flex flex-wrap gap-2';

    const bioBtn = document.createElement('button');
    bioBtn.type = 'button';
    const bioOn = hasPin && isBiometricUnlockEnabled();
    bioBtn.className = 'flex-1 min-h-10 px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 ' +
      (bioOn ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300' : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200');
    const bioIcon = document.createElement('i');
    bioIcon.className = 'ph ph-fingerprint text-base';
    bioIcon.setAttribute('aria-hidden', 'true');
    const bioLabel = document.createElement('span');
    bioLabel.textContent = bioOn ? msg('Biometrik: Aktif', 'Biometrics: On') : msg('Aktifkan Sidik Jari', 'Enable Biometrics');
    bioBtn.append(bioIcon, bioLabel);
    bioBtn.addEventListener('click', async () => {
      const typedPin = String(pinInput.value || '').trim();
      const feat = root.__mkFeat || {};
      // S5: a new PIN must pass the shared PIN policy, not just the
      // 4-6 digit format (rejects 111111 / 123456).
      const pol = (feat.passwordPolicy) || root.__mkPasswordPolicy || null;
      const pinOk = pol && typeof pol.validatePin === 'function'
        ? pol.validatePin(typedPin).ok
        : /^\d{4,6}$/.test(typedPin);
      if (!localStorage.getItem('mk_app_pin_hash') && pinOk && typeof feat.saveInitialAppPin === 'function') {
        await feat.saveInitialAppPin(typedPin);
      }
      Swal.close();
      await toggleBiometricUnlock();
    });

    const guideBtn = document.createElement('button');
    guideBtn.type = 'button';
    guideBtn.className = 'min-h-10 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 text-xs font-bold inline-flex items-center justify-center gap-1.5';
    guideBtn.textContent = msg('Panduan Awal', 'Setup Wizard');
    guideBtn.addEventListener('click', () => {
      Swal.close();
      if (typeof root.openOnboardingWizard === 'function') root.openOnboardingWizard(true);
    });

    row.append(bioBtn, guideBtn);
    container.appendChild(row);
    // Gelombang 6 (U13): jelaskan di layar pengaturan biometrik bahwa
    // sidik jari tidak menggantikan PIN sepenuhnya — PIN tetap diminta
    // sekali setiap kali aplikasi dibuka dari nol (DEK harus dibuka PIN).
    const note = document.createElement('p');
    note.id = 'acc-bio-note';
    note.className = 'mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400';
    note.textContent = msg(
      'Sidik jari mempercepat buka kunci, tetapi PIN tetap diminta sekali setiap kali aplikasi dibuka dari nol.',
      'Biometrics speed up unlocking, but the PIN is still asked once every time the app is opened from scratch.'
    );
    container.appendChild(note);
  }

  function ensurePullRefreshPill() {
    let pill = document.getElementById('mkPullRefreshPill');
    if (!pill && document.body) {
      pill = document.createElement('div');
      pill.id = 'mkPullRefreshPill';
      pill.setAttribute('aria-live', 'polite');
      pill.className = 'hide fixed left-1/2 z-40 whitespace-nowrap px-4 py-2 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-lg text-xs font-bold text-brand dark:text-brand-ink flex items-center gap-2 pointer-events-none';
      pill.style.top = 'calc(4.1rem + var(--safe-area-inset-top, env(safe-area-inset-top, 0px)))';
      pill.style.transform = ptrTransform(0);
      pill.style.opacity = '0';
      const icon = document.createElement('i');
      icon.className = 'ph ph-arrows-clockwise mk-ptr-icon';
      icon.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.className = 'mk-ptr-label';
      pill.appendChild(icon);
      pill.appendChild(label);
      document.body.appendChild(pill);
    }
    return pill;
  }

  // Tarik-untuk-refresh elastis (Gelombang 1 v3.27): pil mengikuti
  // jari setengah jarak tarikan, sesudah ambang makin berat (redaman),
  // ikon berputar sebanding tarikan, lalu memantul balik saat dilepas.
  // Pil tersembunyi PTR_HIDE_PX di atas posisi diam; tepat di ambang
  // ia sampai di posisi diam. Hanya transform/opacity.
  const PTR_ARM_PX = 76;
  const PTR_HIDE_PX = PTR_ARM_PX * 0.5;
  function ptrOffset(dy) {
    const pull = Math.max(0, Number(dy) || 0) * 0.5;
    return pull <= PTR_HIDE_PX ? pull : PTR_HIDE_PX + (pull - PTR_HIDE_PX) * 0.35;
  }
  function ptrTransform(offset) {
    return 'translate(-50%, ' + (offset - PTR_HIDE_PX).toFixed(1) + 'px)';
  }

  function initPullToRefresh() {
    if (root.__mkPtrBound || typeof document === 'undefined') return;
    root.__mkPtrBound = true;
    let startY = 0;
    let tracking = false;
    let armed = false;
    let refreshing = false;
    let lastDy = 0;
    let frame = 0;
    let hideTimer = 0;

    const parts = (pill) => ({
      icon: pill.querySelector('.mk-ptr-icon'),
      label: pill.querySelector('.mk-ptr-label')
    });
    const paint = () => {
      frame = 0;
      const pill = document.getElementById('mkPullRefreshPill');
      if (!pill || !tracking) return;
      const off = ptrOffset(lastDy);
      pill.style.transform = ptrTransform(off);
      pill.style.opacity = String(Math.min(1, off / 24));
      const { icon } = parts(pill);
      if (icon) icon.style.transform = 'rotate(' + Math.round(off * 7) + 'deg)';
    };
    // Pantul balik ke posisi tersembunyi, lalu display:none supaya pil
    // tidak ikut dihitung saat diam.
    const resetPill = () => {
      const pill = document.getElementById('mkPullRefreshPill');
      tracking = false;
      armed = false;
      if (frame && typeof root.cancelAnimationFrame === 'function') root.cancelAnimationFrame(frame);
      frame = 0;
      if (!pill) return;
      const { icon } = parts(pill);
      if (icon) icon.classList.remove('mk-ptr-spin');
      delete pill.dataset.mkPtrLabel;
      pill.classList.add('mk-ptr-release');
      pill.style.transform = ptrTransform(0);
      pill.style.opacity = '0';
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        if (tracking || refreshing) return;
        pill.classList.add('hide');
        pill.classList.remove('mk-ptr-release');
      }, 340);
    };

    document.addEventListener('touchstart', (e) => {
      if (refreshing || !root.isDataReady || e.touches.length !== 1 || (root.scrollY || 0) > 2) return;
      if (typeof Swal !== 'undefined' && Swal.isVisible()) return;
      const sb = document.getElementById('sidebar');
      // Sidebar HP kini selalu `hidden` (navigasi lewat bilah bawah);
      // dulu cek -translate-x-full saja membuat tarik-refresh tidak
      // pernah aktif di HP. Hanya sidebar yang benar-benar tampil
      // yang menahan gestur.
      if (sb && root.innerWidth < 1024 && !sb.classList.contains('hidden') && !sb.classList.contains('-translate-x-full')) return;
      const t = e.target;
      if (t && t.closest && t.closest('.overflow-y-auto, .overflow-x-auto, .flatpickr-calendar, input, textarea, select')) return;
      const active = document.querySelector('.view-section:not(.hide)');
      if (!active || !PTR_VIEWS.includes(active.id)) return;
      startY = e.touches[0].clientY;
      tracking = true;
      armed = false;
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
      if (!tracking || e.touches.length !== 1) return;
      const dy = e.touches[0].clientY - startY;
      if (dy < 20) {
        if (dy < -12) resetPill();
        return;
      }
      const pill = ensurePullRefreshPill();
      if (!pill) return;
      if (pill.classList.contains('hide') || pill.classList.contains('mk-ptr-release')) {
        clearTimeout(hideTimer);
        pill.classList.remove('hide', 'mk-ptr-release');
      }
      const nowArmed = dy >= PTR_ARM_PX;
      if (nowArmed && !armed && typeof root.triggerHaptic === 'function') root.triggerHaptic('light');
      if (nowArmed !== armed || !pill.dataset.mkPtrLabel) {
        const { label } = parts(pill);
        const text = nowArmed ? msg('Lepas untuk menyegarkan...', 'Release to refresh...') : msg('Tarik ke bawah untuk refresh...', 'Pull down to refresh...');
        if (label) label.textContent = text;
        pill.dataset.mkPtrLabel = '1';
      }
      armed = nowArmed;
      lastDy = dy;
      if (!frame) frame = typeof root.requestAnimationFrame === 'function' ? root.requestAnimationFrame(paint) : (paint(), 0);
    }, { passive: true });

    document.addEventListener('touchend', async () => {
      if (!tracking) return;
      const shouldRefresh = armed && !refreshing;
      if (!shouldRefresh) { resetPill(); return; }
      refreshing = true;
      tracking = false;
      const pill = ensurePullRefreshPill();
      if (pill) {
        // Diam di posisi ambang sambil ikon berputar selama menyegarkan.
        const { icon, label } = parts(pill);
        pill.classList.remove('hide');
        pill.classList.add('mk-ptr-release');
        pill.style.transform = ptrTransform(PTR_HIDE_PX);
        pill.style.opacity = '1';
        if (icon) { icon.style.transform = ''; icon.classList.add('mk-ptr-spin'); }
        if (label) label.textContent = msg('Menyegarkan data...', 'Refreshing data...');
      }
      // Putaran tampil minimal 600 ms: muat ulang yang instan (cache/
      // demo) tidak boleh terlihat sebagai kedipan.
      const minShow = new Promise((r) => setTimeout(r, 600));
      try {
        if (navigator.onLine && typeof root.flushOfflineQueue === 'function') await root.flushOfflineQueue(true);
        if (typeof root.retryInitialAppLoad === 'function') await root.retryInitialAppLoad();
        await minShow;
        if (typeof root.triggerHaptic === 'function') root.triggerHaptic('success');
      } finally {
        refreshing = false;
        resetPill();
      }
    }, { passive: true });

    document.addEventListener('touchcancel', () => {
      if (tracking && !refreshing) resetPill();
    }, { passive: true });
  }

  // Sheet dialog di HP (<640px) bisa diseret ke bawah untuk ditutup.
  // Pointer events + transform saja. Seret hanya mulai dari pegangan/
  // tepi atas sheet, atau dari isi yang sudah di puncak gulirnya, jadi
  // menggulir isi panjang tetap normal. Saat dilepas: lewat ambang
  // jarak/kecepatan = ditutup lewat jalur ketuk latar Swal (dialog
  // allowOutsideClick:false tetap tidak bisa ditutup dan memantul
  // balik), selain itu memantul balik ke posisinya.
  const SHEET_SLOP_PX = 8;
  const SHEET_HANDLE_PX = 40;
  const SHEET_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
  // Tarikan ke atas teredam (rubber band), maks ±24px.
  function sheetRubberBand(dy) {
    const v = Number(dy) || 0;
    if (v >= 0) return v;
    const limit = 24;
    return -limit * (1 - 1 / (1 + (-v * 0.55) / limit));
  }
  // Tutup bila kibasan cepat ke bawah (>0,5 px/ms) atau seretan
  // melewati 30% tinggi sheet (maks 140px).
  function sheetShouldDismiss(y, velocity, height) {
    if (!(y > 0)) return false;
    if (velocity > 0.5 && y > 16) return true;
    const h = Number(height) > 0 ? Number(height) : 400;
    return y > Math.min(140, h * 0.3);
  }
  function sheetVelocity(samples) {
    if (!samples || samples.length < 2) return 0;
    const last = samples[samples.length - 1];
    let first = samples[0];
    for (let i = samples.length - 2; i >= 0; i--) {
      if (last.t - samples[i].t > 100) break;
      first = samples[i];
    }
    const dt = last.t - first.t;
    return dt > 0 ? (last.y - first.y) / dt : 0;
  }

  function initSheetDrag() {
    if (root.__mkSheetDragBound || typeof document === 'undefined' || !document.body) return;
    root.__mkSheetDragBound = true;
    const phone = typeof root.matchMedia === 'function' ? root.matchMedia('(max-width: 639px)') : null;
    const reduced = () => typeof root.matchMedia === 'function' && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let s = null;
    let frame = 0;

    // Gelombang 2 v3.28: laci aksi transaksi bersama (#mkTxActions,
    // web/ui-dashboard.js) dalam mode sheet ikut bisa diseret tutup.
    const sheetOf = (t) => (t && t.closest ? t.closest('.swal2-container.swal2-center > .swal2-popup:not(.swal2-toast), #mkTxActions[data-mode="sheet"]') : null);
    const scrolledAbove = (t, popup) => {
      for (let el = t; el && el !== popup.parentElement; el = el.parentElement) {
        if (el.scrollTop > 0) return true;
      }
      return false;
    };
    const setY = (popup, y) => popup.style.setProperty('transform', 'translateY(' + y.toFixed(1) + 'px)', 'important');
    const paint = () => { frame = 0; if (s && s.dragging) setY(s.popup, s.y); };
    // Posisi sheet saat disentuh lagi di tengah pantulan: seret
    // berlanjut dari situ, bukan melompat.
    const currentY = (popup) => {
      if (!popup.style.transform) return 0;
      const m = /matrix\(([^)]+)\)/.exec(getComputedStyle(popup).transform || '');
      return m ? Number(m[1].split(',')[5]) || 0 : 0;
    };

    const snapBack = (popup, y) => {
      if (reduced() || !y) {
        popup.style.removeProperty('transform');
        popup.style.removeProperty('transition');
        return;
      }
      popup.style.setProperty('transition', 'transform 300ms ' + SHEET_EASE, 'important');
      setY(popup, 0);
      const clear = () => {
        popup.removeEventListener('transitionend', clear);
        if (s && s.popup === popup && s.dragging) return;
        popup.style.removeProperty('transition');
        popup.style.removeProperty('transform');
      };
      popup.addEventListener('transitionend', clear);
      setTimeout(clear, 420);
    };

    // Tutup lewat klik latar (container) — jalur resmi Swal yang
    // menghormati allowOutsideClick. Klik kedua menutup kasus Swal
    // sedang mengabaikan satu klik latar (sisa mousedown di popup).
    const dismiss = (popup, y, velocity, height) => {
      const container = popup.parentElement;
      if (!container) return false;
      const ownDismiss = typeof popup.__mkDismiss === 'function' ? popup.__mkDismiss : null;
      const animate = !reduced();
      if (animate) {
        popup.style.setProperty('--mk-sheet-y', y.toFixed(1) + 'px');
        // Sisa jarak ditempuh secepat jari saat dilepas (140-280 ms).
        const rest = Math.max(0, (Number(height) || 400) + 32 - y);
        const ms = Math.round(Math.min(280, Math.max(140, rest / Math.max(velocity, 1.2))));
        popup.style.setProperty('--mk-sheet-ms', ms + 'ms');
        popup.classList.add('mk-sheet-out');
      }
      popup.style.removeProperty('transition');
      popup.style.removeProperty('transform');
      if (ownDismiss) {
        // Sheet milik aplikasi (bukan Swal): tutup lewat fungsinya sendiri.
        ownDismiss();
        if (typeof root.triggerHaptic === 'function') root.triggerHaptic('light');
        return true;
      }
      const closed = () => popup.classList.contains('swal2-hide') || !popup.isConnected;
      container.click();
      if (!closed()) container.click();
      if (closed()) {
        if (typeof root.triggerHaptic === 'function') root.triggerHaptic('light');
        return true;
      }
      popup.classList.remove('mk-sheet-out');
      setY(popup, y);
      return false;
    };

    document.addEventListener('pointerdown', (e) => {
      if (s || !phone || !phone.matches || e.button !== 0 || !e.isPrimary || e.pointerType === 'mouse') return;
      const popup = sheetOf(e.target);
      if (!popup || popup.classList.contains('swal2-hide') || popup.classList.contains('swal2-loading')) return;
      if (e.target.closest('input, textarea, select, [contenteditable="true"], .flatpickr-calendar')) return;
      const rect = popup.getBoundingClientRect();
      const onHandle = e.clientY - rect.top < SHEET_HANDLE_PX;
      if (!onHandle && scrolledAbove(e.target, popup)) return;
      s = { popup, id: e.pointerId, x0: e.clientX, y0: e.clientY, base: 0, y: 0, h: rect.height, dragging: false, samples: [] };
    }, { passive: true });

    document.addEventListener('pointermove', (e) => {
      if (!s || e.pointerId !== s.id) return;
      if (!s.dragging) {
        const dx = e.clientX - s.x0;
        const dy0 = e.clientY - s.y0;
        if (Math.abs(dy0) < SHEET_SLOP_PX && Math.abs(dx) < SHEET_SLOP_PX) return;
        // Ke atas/menyamping = gulir/geser biasa, bukan seret sheet.
        if (dy0 <= 0 || Math.abs(dx) > Math.abs(dy0)) { s = null; return; }
        s.dragging = true;
        s.y0 = e.clientY;
        s.base = currentY(s.popup);
        s.popup.style.setProperty('transition', 'none', 'important');
        s.popup.classList.add('mk-sheet-dragging');
      }
      s.y = sheetRubberBand(s.base + e.clientY - s.y0);
      s.samples.push({ t: e.timeStamp, y: e.clientY });
      if (s.samples.length > 6) s.samples.shift();
      if (!frame) frame = requestAnimationFrame(paint);
    }, { passive: true });

    const end = (e) => {
      if (!s || e.pointerId !== s.id) return;
      const cur = s;
      s = null;
      if (!cur.dragging) return;
      if (frame) { cancelAnimationFrame(frame); frame = 0; }
      cur.popup.classList.remove('mk-sheet-dragging');
      setY(cur.popup, cur.y);
      const v = sheetVelocity(cur.samples);
      if (e.type === 'pointerup' && sheetShouldDismiss(cur.y, v, cur.h) && dismiss(cur.popup, cur.y, v, cur.h)) return;
      snapBack(cur.popup, cur.y);
    };
    document.addEventListener('pointerup', end, { passive: true });
    document.addEventListener('pointercancel', end, { passive: true });

    // Selama seret aktif, gulir bawaan isi sheet dihentikan (kalau
    // tidak, browser mengambil alih gestur dan pointercancel). Listener
    // non-pasif dipasang hanya di container Swal, bukan dokumen —
    // gulir halaman lain tetap tidak menunggu JS.
    const bound = typeof WeakSet === 'function' ? new WeakSet() : null;
    const bindContainer = (c) => {
      if (!c || !bound || bound.has(c)) return;
      bound.add(c);
      c.addEventListener('touchmove', (e) => {
        if (s && s.dragging && e.cancelable) e.preventDefault();
      }, { passive: false });
    };
    if (typeof root.MutationObserver === 'function') {
      new root.MutationObserver((records) => {
        for (const r of records) {
          for (const n of r.addedNodes) {
            if (n.nodeType === 1 && n.classList.contains('swal2-container')) bindContainer(n);
          }
        }
      }).observe(document.body, { childList: true });
    }
    bindContainer(document.querySelector('.swal2-container'));
  }


  /* ============================================================
     GELOMBANG 7 — KUNCI APLIKASI BIOMETRIK TANPA PIN
     Rahasia kunci acak 256-bit (pengganti PIN sebagai bahan kunci
     internal DEK/sesi) TIDAK pernah disimpan plaintext. Ia hanya
     ada terbungkus:
       (a) biometrik terikat kripto — Android: kunci AES-GCM di
           Android Keystore yang wajib autentikasi biometrik per
           pemakaian (CryptoObject, plugin NativeBiometric
           wrapLockSecret/unwrapLockSecret); Web: WebAuthn PRF,
           output PRF -> HKDF -> KEK AES-GCM.
       (b) pemulihan password akun — PBKDF2 600rb -> AES-GCM,
           bisa dibuka OFFLINE (password benar = dekripsi berhasil).
     Assertion biometrik saja (verifyIdentity / WebAuthn server)
     TIDAK cukup membuka apa pun di jalur ini: tanpa sidik
     jari/wajah yang benar, kunci Keystore/PRF tidak menghasilkan
     rahasia, DEK dan sesi tetap terkunci. Bila platform tidak
     mendukung ikatan kripto (PRF tidak tersedia / plugin lama),
     pendaftaran GAGAL dan PIN lama dipertahankan — tidak ada
     penurunan diam-diam ke gerbang UI.
     ============================================================ */
  const BIOLOCK_KEY = 'mk_biolock_v1';
  const BIOLOCK_PBKDF2_ITERATIONS = 600000;

  function readBiolock() {
    try {
      const v = JSON.parse(localStorage.getItem(BIOLOCK_KEY) || 'null');
      return v && v.format === 'mk-biolock-v1' ? v : null;
    } catch (_) { return null; }
  }
  function isBiolockEnrolled() { return Boolean(readBiolock()); }
  function writeBiolock(blob) { localStorage.setItem(BIOLOCK_KEY, JSON.stringify(blob)); }
  function clearBiolock() { try { localStorage.removeItem(BIOLOCK_KEY); } catch (_) { /* abaikan */ } }

  function biolockRandomB64Url(n) {
    const b = new Uint8Array(n); crypto.getRandomValues(b);
    return bytesToBase64Url(b);
  }
  function biolockBytesToB64(bytes) {
    let bin = ''; for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function biolockB64ToBytes(b64) {
    const bin = atob(String(b64 || ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  async function biolockAesEncrypt(key, plaintext) {
    const iv = new Uint8Array(12); crypto.getRandomValues(iv);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(String(plaintext)));
    return { iv: biolockBytesToB64(iv), ct: biolockBytesToB64(new Uint8Array(ct)) };
  }
  async function biolockAesDecrypt(key, wrap) {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: biolockB64ToBytes(wrap.iv) }, key, biolockB64ToBytes(wrap.ct));
    return new TextDecoder().decode(plain);
  }
  async function biolockPasswordKek(password, saltBytes, iterations) {
    const mat = await crypto.subtle.importKey('raw',
      new TextEncoder().encode('mk-biolock-password:' + String(password || '')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: saltBytes, iterations: Number(iterations) > 0 ? Math.floor(Number(iterations)) : BIOLOCK_PBKDF2_ITERATIONS, hash: 'SHA-256' },
      mat, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function wrapSecretWithPassword(secret, password) {
    const salt = new Uint8Array(16); crypto.getRandomValues(salt);
    const kek = await biolockPasswordKek(password, salt, BIOLOCK_PBKDF2_ITERATIONS);
    const env = await biolockAesEncrypt(kek, secret);
    return { format: 'mk-biolock-password-wrap-v1', kdf: 'PBKDF2-SHA256', iterations: BIOLOCK_PBKDF2_ITERATIONS, salt: biolockBytesToB64(salt), iv: env.iv, ct: env.ct };
  }
  async function unwrapSecretWithPassword(blob, password) {
    const wrap = blob && blob.passwordWrap;
    if (!wrap || wrap.format !== 'mk-biolock-password-wrap-v1') return null;
    try {
      const kek = await biolockPasswordKek(password, biolockB64ToBytes(wrap.salt), wrap.iterations);
      return await biolockAesDecrypt(kek, wrap);
    } catch (_) { return null; }
  }
  // Audit 23 Des 2026 (X-7cf3101ae8 dan saudaranya): password akun
  // yang diganti tidak boleh tetap membuka kunci aplikasi di perangkat
  // ini. Dipanggil sesudah updateUser({password}) berhasil.
  //   * password lama diketahui dan membuka wrap -> wrap ulang dengan
  //     password baru (dibuktikan dulu sebelum ditulis).
  //   * selain itu (recovery link, wrap sudah basi) -> buang
  //     passwordWrap; wrap biometrik tetap ada.
  // Hasil: 'none' | 'rewrapped' | 'dropped'.
  async function rotateBiolockPasswordWrap(oldPassword, newPassword) {
    const blob = readBiolock();
    if (!blob || !blob.passwordWrap) return 'none';
    const secret = oldPassword ? await unwrapSecretWithPassword(blob, oldPassword) : null;
    if (secret && newPassword) {
      try {
        const next = Object.assign({}, blob, { passwordWrap: await wrapSecretWithPassword(secret, newPassword) });
        if (await unwrapSecretWithPassword(next, newPassword) === secret) {
          writeBiolock(next);
          return 'rewrapped';
        }
      } catch (_) { /* jatuh ke buang wrap */ }
    }
    const dropped = Object.assign({}, blob);
    delete dropped.passwordWrap;
    writeBiolock(dropped);
    return 'dropped';
  }
  async function biolockPrfKek(prfOutput, saltBytes) {
    const mat = await crypto.subtle.importKey('raw', prfOutput, 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: saltBytes, info: new TextEncoder().encode('mk-biolock-prf-v1') },
      mat, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  function prfOutputOf(cred) {
    try {
      const ext = cred && typeof cred.getClientExtensionResults === 'function' ? cred.getClientExtensionResults() : null;
      const first = ext && ext.prf && ext.prf.results && ext.prf.results.first;
      return first ? new Uint8Array(first) : null;
    } catch (_) { return null; }
  }
  async function prfAssertion(credIdB64, prfSaltBytes) {
    const publicKey = {
      challenge: (() => { const c = new Uint8Array(32); crypto.getRandomValues(c); return c; })(),
      allowCredentials: [{ type: 'public-key', id: base64UrlToBytes(credIdB64), transports: ['internal'] }],
      userVerification: 'required',
      timeout: 45000,
      extensions: { prf: { eval: { first: prfSaltBytes } } }
    };
    const rpId = resolveWebAuthnRpId();
    if (rpId) publicKey.rpId = rpId;
    const assertion = await navigator.credentials.get({ publicKey });
    return prfOutputOf(assertion);
  }
  // Pendaftaran web: buat kredensial platform dengan ekstensi PRF.
  // Mengembalikan { credId, prfSalt, wrap } atau melempar Error
  // berkode 'prf_unsupported' bila authenticator tidak memberi
  // output PRF — pemanggil WAJIB mempertahankan PIN lama.
  async function enrollPrfWrap(secret) {
    if (!navigator.credentials || typeof navigator.credentials.create !== 'function') {
      const e = new Error('prf_unsupported'); e.code = 'prf_unsupported'; throw e;
    }
    const prfSalt = new Uint8Array(32); crypto.getRandomValues(prfSalt);
    const challenge = new Uint8Array(32); crypto.getRandomValues(challenge);
    const rpId = resolveWebAuthnRpId();
    const rp = rpId ? { name: 'MyKeuGuech', id: rpId } : { name: 'MyKeuGuech' };
    const userBytes = new TextEncoder().encode(String(root.sessionUser || 'mykeuguech-user').slice(0, 48));
    const cred = await navigator.credentials.create({
      publicKey: {
        challenge, rp,
        user: { id: userBytes, name: String(root.sessionUser || 'user'), displayName: String(root.sessionUser || 'User') },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
        timeout: 45000,
        extensions: { prf: { eval: { first: prfSalt } } }
      }
    });
    if (!cred || !cred.rawId) { const e = new Error('prf_unsupported'); e.code = 'prf_unsupported'; throw e; }
    const credId = bytesToBase64Url(new Uint8Array(cred.rawId));
    let output = prfOutputOf(cred);
    if (!output) output = await prfAssertion(credId, prfSalt);
    if (!output || output.length < 16) { const e = new Error('prf_unsupported'); e.code = 'prf_unsupported'; throw e; }
    const kek = await biolockPrfKek(output, prfSalt);
    const env = await biolockAesEncrypt(kek, secret);
    return { credId, prfSalt: biolockBytesToB64(prfSalt), wrap: { format: 'mk-biolock-prf-wrap-v1', iv: env.iv, ct: env.ct } };
  }
  async function unwrapSecretPrf(blob) {
    const output = await prfAssertion(blob.credId, biolockB64ToBytes(blob.prfSalt));
    if (!output) return null;
    const kek = await biolockPrfKek(output, biolockB64ToBytes(blob.prfSalt));
    return biolockAesDecrypt(kek, blob.biometricWrap);
  }
  function nativeBiolockPlugin() {
    const plugin = getNativeBiometricPlugin();
    return plugin && typeof plugin.wrapLockSecret === 'function' && typeof plugin.unwrapLockSecret === 'function' ? plugin : null;
  }
  // Buat bungkus biometrik untuk rahasia. Native lebih dulu (APK),
  // lalu PRF (web). Melempar Error berkode bila tidak ada ikatan
  // kripto yang tersedia — tidak pernah pura-pura berhasil.
  async function createBiometricWrap(secret) {
    const plugin = nativeBiolockPlugin();
    if (plugin) {
      const res = await plugin.wrapLockSecret({
        secret, title: 'MyKeuGuech',
        subtitle: msg('Aktifkan kunci sidik jari / wajah', 'Enable fingerprint / face lock'),
        negativeButtonText: msg('Batal', 'Cancel')
      });
      if (!res || !res.iv || !res.ct) { const e = new Error('native_wrap_failed'); e.code = 'native_wrap_failed'; throw e; }
      return { method: 'native', biometricWrap: { format: 'mk-biolock-native-wrap-v1', iv: res.iv, ct: res.ct } };
    }
    if (isNativePlatform()) { const e = new Error('native_plugin_missing'); e.code = 'native_plugin_missing'; throw e; }
    const prf = await enrollPrfWrap(secret);
    return { method: 'prf', credId: prf.credId, prfSalt: prf.prfSalt, biometricWrap: prf.wrap };
  }
  // Buka rahasia dengan biometrik. Mengembalikan rahasia, atau null
  // bila gagal/dibatalkan/tidak tersedia. Cooldown percobaan yang
  // sama dengan biometrik lama berlaku; password selalu tersedia
  // sebagai jalan keluar sehingga tidak ada lockout permanen.
  async function unwrapSecretWithBiometric(blob) {
    const b = blob || readBiolock();
    if (!b) return null;
    if (getBiometricCooldownSeconds() > 0) return null;
    try {
      let secret = null;
      if (b.method === 'native') {
        const plugin = nativeBiolockPlugin();
        if (!plugin) return null;
        const res = await plugin.unwrapLockSecret({
          iv: b.biometricWrap.iv, ct: b.biometricWrap.ct, title: 'MyKeuGuech',
          subtitle: msg('Verifikasi sidik jari atau wajah', 'Verify fingerprint or face'),
          negativeButtonText: msg('Gunakan password', 'Use password')
        });
        secret = res && res.secret ? String(res.secret) : null;
      } else if (b.method === 'prf') {
        secret = await unwrapSecretPrf(b);
      }
      if (secret) { clearBiometricFailures(); return secret; }
      recordBiometricFailure();
      return null;
    } catch (err) {
      // Kunci Keystore tidak valid lagi (sidik jari baru ditambah)
      // bukan kegagalan percobaan pengguna — tandai supaya pemanggil
      // menawarkan pendaftaran ulang setelah password berhasil.
      if (err && (err.code === 'key_invalidated' || /key_invalidated/.test(String(err.message || '')))) {
        try { sessionStorage.setItem('mk_biolock_key_invalidated', '1'); } catch (_) { /* abaikan */ }
        return null;
      }
      recordBiometricFailure();
      return null;
    }
  }
  async function deleteNativeLockKey() {
    const plugin = nativeBiolockPlugin();
    if (plugin && typeof plugin.deleteLockKey === 'function') {
      try { await plugin.deleteLockKey(); } catch (_) { /* abaikan */ }
    }
  }
  async function checkBiolockAvailability() {
    if (nativeBiolockPlugin()) {
      const avail = await checkBiometricAvailability();
      // Kunci kripto native wajib biometrik kelas 3 (CryptoObject);
      // biometrik lemah saja tidak cukup — jujur tidak didukung,
      // pengguna jatuh ke password akun.
      if (avail.supported && avail.strongAvailable === false) {
        return { supported: false, method: 'native', reason: avail.strongReason || 'strong_unavailable' };
      }
      return { supported: Boolean(avail.supported), method: 'native', reason: avail.reason };
    }
    if (isNativePlatform()) return { supported: false, method: 'native', reason: 'native_plugin_missing' };
    const avail = await checkBiometricAvailability();
    if (!avail.supported) return { supported: false, method: 'prf', reason: avail.reason };
    // PRF tidak bisa dipastikan tanpa mencoba pendaftaran; laporkan
    // 'maybe' jujur — pendaftaran yang gagal mempertahankan PIN.
    let prf = null;
    try {
      if (root.PublicKeyCredential && typeof root.PublicKeyCredential.getClientCapabilities === 'function') {
        const caps = await root.PublicKeyCredential.getClientCapabilities();
        if (caps && typeof caps.prf === 'boolean') prf = caps.prf;
      }
    } catch (_) { prf = null; }
    return { supported: prf !== false, method: 'prf', reason: prf === false ? 'prf_unsupported' : 'available', prfKnown: prf !== null };
  }

  document.addEventListener('DOMContentLoaded', initPullToRefresh);
  document.addEventListener('DOMContentLoaded', initSheetDrag);
  document.addEventListener('click', (e) => {
    // Gelombang 4 (R17): selektor onclick lama sudah mati sejak Wave 2.4
    // (tombol kini memakai data-action) — diganti selektor data-action
    // yang hidup supaya haptic tetap berbunyi.
    const btn = e.target && e.target.closest ? e.target.closest('#mobileBottomNav button, [data-action="addQuickNominalAmount"]') : null;
    if (btn && typeof root.triggerHaptic === 'function') root.triggerHaptic('light');
  });

  Object.assign(root, {
    isBiometricUnlockSupported,
    checkBiometricAvailability,
    isBiometricUnlockEnabled,
    toggleBiometricUnlock,
    tryBiometricUnlock,
    resolveWebAuthnRpId,
    formatBiometricFailureReason
  });
  root.__mkFeat = root.__mkFeat || {};
  root.__mkFeat.tryBiometricUnlock = tryBiometricUnlock;
  // Gelombang 4: permukaan tes/diagnostik untuk pembatas percobaan.
  // Gelombang 1 v3.27: helper murni gestur sheet + tarik-refresh (tes).
  root.__mkFeat.gesture = { sheetRubberBand, sheetShouldDismiss, sheetVelocity, ptrOffset };
  root.__mkFeat.biometricLock = {
    readBiometricLockState,
    writeBiometricLockState,
    recordBiometricFailure,
    clearBiometricFailures,
    getBiometricCooldownSeconds,
    MAX_BIOMETRIC_ATTEMPTS,
    BIOMETRIC_LOCKOUT_DURATIONS_MS
  };
  root.__mkFeat.isBiometricUnlockEnabled = isBiometricUnlockEnabled;
  root.__mkFeat.checkBiometricAvailability = checkBiometricAvailability;
  root.__mkFeat.bindPinModalBiometricRetry = bindPinModalBiometricRetry;
  root.__mkFeat.decoratePinModalBiometricButton = decoratePinModalBiometricButton;
  root.__mkFeat.decorateAccountBiometricRow = decorateAccountBiometricRow;
  root.__mkFeat.biolock = {
    BIOLOCK_KEY, readBiolock, isBiolockEnrolled, writeBiolock, clearBiolock,
    randomSecret: () => biolockRandomB64Url(32),
    wrapSecretWithPassword, unwrapSecretWithPassword, rotateBiolockPasswordWrap,
    createBiometricWrap, unwrapSecretWithBiometric, deleteNativeLockKey,
    checkBiolockAvailability, enrollPrfWrap
  };
  // Wave 3.1 / S1 — test/diagnostic surface for the WebAuthn
  // verification (server flow aktif sejak Gelombang 7c; helper interim
  // sisi-klien tetap diekspos untuk tes — lihat catatan S1 di atas).
  root.__mkFeat.webauthn = {
    adminReauthWithWebAuthn,
    enrollWebAuthnCredential,
    verifyWebAuthnAssertion,
    verifyClientData,
    parseAttestationObject,
    cborDecode,
    storeWebAuthnChallenge,
    consumeWebAuthnChallenge,
    extractWebAuthnServerError,
    webAuthnServerFailureMessage,
    isWebAuthnServerRejection,
    WEBAUTHN_SERVER_ENABLED,
    WEBAUTHN_PUBKEY_KEY,
    WEBAUTHN_COUNTER_KEY
  };
})(typeof window !== 'undefined' ? window : globalThis);
