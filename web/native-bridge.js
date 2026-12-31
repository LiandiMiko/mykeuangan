/* global Swal, closeCommandPalette, switchView */
/* ============================================================
   NATIVE CAPACITOR BRIDGE (ANDROID / WEB FALLBACK)
   ============================================================ */
(function (root) {
  'use strict';

  const NATIVE_AUTH_REDIRECT_URL = 'com.mykeuguech.app://auth-callback';
  const HOSTED_WEB_ORIGIN = 'https://liandimiko.github.io/mykeuangan';
  // The SDK binds the authorization code to its local PKCE verifier.
  // This timestamp limits how long the app accepts a pending browser return.
  const PENDING_LOGIN_KEY = 'mk_native_google_login_started';
  const LOGIN_TTL_MS = 10 * 60 * 1000;
  let openingLogin = false;
  const LEGAL_RELATIVE_PAGES = new Set(['privacy.html', 'terms.html', 'delete-account.html']);
  let lastBackPressedAt = 0;
  let lastHandledOAuthUrl = '';

  function isNativeApp() {
    return Boolean(root.Capacitor && typeof root.Capacitor.isNativePlatform === 'function' && root.Capacitor.isNativePlatform());
  }

  function getNativePlatform() {
    if (!isNativeApp() || typeof root.Capacitor.getPlatform !== 'function') return 'web';
    return String(root.Capacitor.getPlatform() || 'web');
  }

  function getCapPlugin(name) {
    return (root.Capacitor && root.Capacitor.Plugins && root.Capacitor.Plugins[name]) || null;
  }

  function toExportBlob(blobOrData, mimeType) {
    if (typeof Blob !== 'undefined' && blobOrData instanceof Blob) return blobOrData;
    return new Blob([String(blobOrData == null ? '' : blobOrData)], { type: mimeType || 'text/plain;charset=utf-8' });
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = String(reader.result || '');
        const commaIdx = result.indexOf('base64,');
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 7) : result);
      };
      reader.onerror = () => reject(reader.error || new Error('Gagal membaca data berkas.'));
      reader.readAsDataURL(blob);
    });
  }

  function triggerBrowserDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename || 'export.bin';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function saveOrShareFile(blobOrData, filename, mimeType) {
    const safeName = String(filename || 'export.bin').replace(/[^a-zA-Z0-9._-]/g, '_') || 'export.bin';
    const blob = toExportBlob(blobOrData, mimeType);
    const Filesystem = getCapPlugin('Filesystem');
    const Share = getCapPlugin('Share');
    if (isNativeApp() && Filesystem && Share) {
      try {
        const base64 = await blobToBase64(blob);
        await Filesystem.writeFile({ path: safeName, data: base64, directory: 'CACHE' });
        const uriRes = await Filesystem.getUri({ directory: 'CACHE', path: safeName });
        await Share.share({ title: safeName, files: [uriRes.uri], url: uriRes.uri, dialogTitle: safeName });
        return;
      } catch (err) {
        if (/cancel|abort/i.test(String((err && err.message) || err))) return;
        console.warn('Native share gagal, fallback ke download:', err);
      }
    }
    triggerBrowserDownload(blob, safeName);
  }

  // Gelombang 4 (R16): validasi skema URL eksternal — dulu
  // openExternalUrl meneruskan string apa pun ke Browser.open /
  // window.open, sehingga javascript:/data:/file: bisa lolos dari data
  // yang tidak tepercaya (mis. tautan di data impor). Hanya http/https
  // yang diizinkan; URL relatif dianggap aman (diselesaikan ke origin
  // https aplikasi).
  function isSafeExternalUrl(url) {
    const target = String(url || '').trim();
    if (!target) return false;
    let parsed;
    try {
      parsed = new URL(target, 'https://app.invalid/');
    } catch (_) {
      return false;
    }
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  }

  async function openExternalUrl(url) {
    const target = String(url || '').trim();
    if (!target || !isSafeExternalUrl(target)) return;
    const Browser = getCapPlugin('Browser');
    if (isNativeApp() && Browser && typeof Browser.open === 'function') {
      await Browser.open({ url: target });
      return;
    }
    root.open(target, '_blank', 'noopener,noreferrer');
  }

  async function syncNativeSystemBars(isDark) {
    if (!isNativeApp()) return;
    const style = isDark ? 'DARK' : 'LIGHT';
    const SystemBars = getCapPlugin('SystemBars');
    const StatusBar = getCapPlugin('StatusBar');
    try {
      if (SystemBars && typeof SystemBars.setStyle === 'function') await SystemBars.setStyle({ style });
      else if (StatusBar && typeof StatusBar.setStyle === 'function') await StatusBar.setStyle({ style });
    } catch (_) { /* ignore unsupported bar call */ }
  }

  // Tambal lag 2 langkah 3 (cold start APK): splash TIDAK lagi
  // ditahan durasi tetap (capacitor.config.json launchAutoHide:
  // false, launchShowDuration dicabut). Splash disembunyikan JS
  // sesudah render pertama (finishReadyUiState di ui-shell.js,
  // form auth di supabase-auth.js, overlay PIN di
  // ui-feat-account.js). Fallback di bawah adalah pengaman wajib:
  // bila render pertama macet/gagal (jaringan lambat, error boot),
  // splash tetap hilang sendiri — tidak boleh menggantung
  // selamanya menutupi aplikasi.
  const SPLASH_FALLBACK_MS = 4000;
  let splashHidden = false;
  let splashFallbackTimer = null;

  async function hideNativeSplash() {
    if (splashHidden) return;
    splashHidden = true;
    if (splashFallbackTimer !== null) {
      if (typeof clearTimeout === 'function') clearTimeout(splashFallbackTimer);
      splashFallbackTimer = null;
    }
    if (!isNativeApp()) return;
    const SplashScreen = getCapPlugin('SplashScreen');
    if (SplashScreen && typeof SplashScreen.hide === 'function') {
      try { await SplashScreen.hide(); } catch (_) { /* ignore */ }
    }
  }

  function armSplashFallback() {
    if (!isNativeApp() || splashHidden || splashFallbackTimer !== null) return;
    if (typeof setTimeout !== 'function') return;
    splashFallbackTimer = setTimeout(() => { hideNativeSplash(); }, SPLASH_FALLBACK_MS);
  }

  async function triggerHaptic(kind) {
    if (!isNativeApp()) return;
    const Haptics = getCapPlugin('Haptics');
    if (!Haptics) return;
    const tone = String(kind || 'light').toLowerCase();
    try {
      if (['success', 'warning', 'error'].includes(tone) && typeof Haptics.notification === 'function') {
        await Haptics.notification({ type: tone.toUpperCase() });
      } else if (typeof Haptics.impact === 'function') {
        await Haptics.impact({ style: tone === 'medium' ? 'MEDIUM' : 'LIGHT' });
      }
    } catch (_) { /* ignore unsupported haptics */ }
  }

  async function captureReceiptNative() {
    const Camera = getCapPlugin('Camera');
    if (!isNativeApp() || !Camera || typeof Camera.getPhoto !== 'function') return { unavailable: true };
    try {
      const photo = await Camera.getPhoto({
        quality: 82,
        width: 1280,
        allowEditing: false,
        resultType: 'base64',
        source: 'PROMPT',
        promptLabelHeader: 'Scan Struk AI',
        promptLabelPhoto: 'Pilih dari Galeri',
        promptLabelPicture: 'Ambil Foto'
      });
      if (!photo || !photo.base64String) return { cancelled: true };
      const fmt = String(photo.format || 'jpeg').toLowerCase() === 'png' ? 'image/png' : 'image/jpeg';
      return { mimeType: fmt, base64: photo.base64String };
    } catch (err) {
      const msg = String((err && err.message) || err || '');
      return /cancel/i.test(msg) ? { cancelled: true } : { unavailable: true };
    }
  }

  async function scheduleNativeDailyReminder(enabled, hour, minute) {
    const LocalNotifications = getCapPlugin('LocalNotifications');
    if (!isNativeApp() || !LocalNotifications) return { ok: false, granted: false };
    try {
      if (typeof LocalNotifications.cancel === 'function') {
        await LocalNotifications.cancel({ notifications: [{ id: 2001 }] });
      }
      if (!enabled) return { ok: true, granted: true };
      let granted = true;
      if (typeof LocalNotifications.requestPermissions === 'function') {
        const perm = await LocalNotifications.requestPermissions();
        granted = Boolean(perm && perm.display === 'granted');
      }
      if (!granted || typeof LocalNotifications.schedule !== 'function') return { ok: false, granted };
      await LocalNotifications.schedule({
        notifications: [{
          id: 2001,
          title: 'Pengingat Catat Keuangan',
          body: 'Sudah catat pemasukan dan pengeluaranmu hari ini di MyKeuGuech?',
          schedule: { on: { hour: Number(hour) || 20, minute: Number(minute) || 0 }, repeats: true, allowWhileIdle: true }
        }]
      });
      return { ok: true, granted: true };
    } catch (_) {
      return { ok: false, granted: false };
    }
  }

  function nominalHidden() {
    if (root.hideNominal === true) return true;
    try { return localStorage.getItem('hideNominal') === '1'; } catch (_) { return false; }
  }

  async function syncNativeBillReminders(dueBills) {
    const LocalNotifications = getCapPlugin('LocalNotifications');
    if (!isNativeApp() || !LocalNotifications || localStorage.getItem('mk_native_notif_enabled') !== '1') return;
    try {
      if (typeof LocalNotifications.checkPermissions === 'function') {
        const perm = await LocalNotifications.checkPermissions();
        if (!perm || perm.display !== 'granted') return;
      }
      const ids = [2101, 2102, 2103, 2104, 2105].map((id) => ({ id }));
      if (typeof LocalNotifications.cancel === 'function') await LocalNotifications.cancel({ notifications: ids });
      const items = (Array.isArray(dueBills) ? dueBills : []).slice(0, 5);
      if (!items.length || typeof LocalNotifications.schedule !== 'function') return;
      const fireAt = new Date(Date.now() + 8000);
      // C6: layar kunci tidak boleh membocorkan kategori/nominal saat
      // mode sembunyikan nominal aktif (sama dengan ui-jatuh-tempo.js).
      const hidden = nominalHidden();
      const label = (key) => (typeof root.t === 'function' ? root.t(key) : key);
      await LocalNotifications.schedule({
        notifications: items.map((b, idx) => ({
          id: 2101 + idx,
          title: hidden ? label('due.recurring_hidden_title') : `Tagihan Jatuh Tempo: ${String(b.kategori || 'Rutin')}`,
          body: hidden ? label('due.recurring_hidden_body') : `Nominal Rp ${Number(b.nominal || 0).toLocaleString('id-ID')} siap dicatat di MyKeuGuech.`,
          schedule: { at: new Date(fireAt.getTime() + idx * 1500) }
        }))
      });
    } catch (_) { /* ignore reminder scheduling errors */ }
  }

  function parseQuerySegment(segment) {
    const out = {};
    String(segment || '').replace(/^[?#]/, '').split('&').forEach((pair) => {
      if (!pair) return;
      const eqIdx = pair.indexOf('=');
      const rawKey = eqIdx >= 0 ? pair.slice(0, eqIdx) : pair;
      const rawVal = eqIdx >= 0 ? pair.slice(eqIdx + 1) : '';
      try {
        const key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
        if (key && key !== '__proto__' && key !== 'constructor' && key !== 'prototype') {
          out[key] = decodeURIComponent(rawVal.replace(/\+/g, ' '));
        }
      } catch (_) { /* ignore malformed segment */ }
    });
    return out;
  }

  function parseOAuthCallbackParams(rawUrl) {
    const str = String(rawUrl || '');
    const hashIdx = str.indexOf('#');
    const beforeHash = hashIdx >= 0 ? str.slice(0, hashIdx) : str;
    const hashPart = hashIdx >= 0 ? str.slice(hashIdx + 1) : '';
    const qIdx = beforeHash.indexOf('?');
    const queryPart = qIdx >= 0 ? beforeHash.slice(qIdx + 1) : '';
    const q = parseQuerySegment(queryPart);
    const h = parseQuerySegment(hashPart);
    return {
      code: q.code || h.code || '',
      accessToken: h.access_token || q.access_token || '',
      refreshToken: h.refresh_token || q.refresh_token || '',
      state: q.state || h.state || '',
      error: h.error_description || q.error_description || h.error || q.error || ''
    };
  }

  // Temuan penantang PR #94: startNativeOAuth selesai begitu
  // browser eksternal terbuka; bila pengguna menutup halaman
  // Google manual tanpa callback, kartu "Membuka halaman
  // Google" bertahan sampai failsafe 15 dtk. Watcher ini
  // mendeteksi kembali ke aplikasi tanpa sesi — event
  // browserFinished Capacitor Browser (tab kustom ditutup),
  // atau aplikasi terlihat/fokus/aktif lagi sesudah sempat
  // pergi — lalu menyembunyikan kartu seketika. Kunci pending
  // TIDAK dihapus: callback yang datang belakangan (balapan
  // urutan event) tetap diproses handleNativeAppUrlOpen dan
  // menampilkan kartu tukar kode; TTL 10 menit tetap menjaga.
  let oauthReturnGeneration = 0;
  let oauthReturnCleanup = null;
  function disarmNativeOAuthReturnWatcher() {
    oauthReturnGeneration += 1;
    if (oauthReturnCleanup) {
      try { oauthReturnCleanup(); } catch (_) { /* abaikan */ }
      oauthReturnCleanup = null;
    }
  }
  function armNativeOAuthReturnWatcher() {
    disarmNativeOAuthReturnWatcher();
    const generation = oauthReturnGeneration;
    let sawAway = false;
    const cleanups = [];
    const onReturn = () => {
      if (generation !== oauthReturnGeneration || !sawAway) return;
      disarmNativeOAuthReturnWatcher();
      if (root.mkMotion) root.mkMotion.hideBrandLoading();
    };
    const onAway = () => { if (generation === oauthReturnGeneration) sawAway = true; };
    const Browser = getCapPlugin('Browser');
    if (Browser && typeof Browser.addListener === 'function') {
      try {
        const handle = Browser.addListener('browserFinished', () => {
          // Tab kustom ditutup = pengguna sudah kembali; tidak
          // perlu menunggu sinyal pergi/terlihat.
          sawAway = true;
          onReturn();
        });
        if (handle && typeof handle.then === 'function') {
          handle.then((h) => {
            if (generation !== oauthReturnGeneration) { try { h && h.remove(); } catch (_) { /* abaikan */ } }
            else if (h && typeof h.remove === 'function') cleanups.push(() => h.remove());
          }).catch(() => { /* abaikan */ });
        } else if (handle && typeof handle.remove === 'function') {
          cleanups.push(() => handle.remove());
        }
      } catch (_) { /* plugin lama tanpa event: sinyal lain di bawah */ }
    }
    const App = getCapPlugin('App');
    if (App && typeof App.addListener === 'function') {
      try {
        const handle = App.addListener('appStateChange', (state) => {
          if (state && state.isActive) onReturn(); else onAway();
        });
        if (handle && typeof handle.then === 'function') {
          handle.then((h) => {
            if (generation !== oauthReturnGeneration) { try { h && h.remove(); } catch (_) { /* abaikan */ } }
            else if (h && typeof h.remove === 'function') cleanups.push(() => h.remove());
          }).catch(() => { /* abaikan */ });
        } else if (handle && typeof handle.remove === 'function') {
          cleanups.push(() => handle.remove());
        }
      } catch (_) { /* abaikan */ }
    }
    if (root.document && typeof root.document.addEventListener === 'function') {
      const onVisibility = () => {
        if (root.document.hidden) onAway(); else onReturn();
      };
      root.document.addEventListener('visibilitychange', onVisibility);
      cleanups.push(() => root.document.removeEventListener('visibilitychange', onVisibility));
    }
    if (typeof root.addEventListener === 'function') {
      root.addEventListener('blur', onAway);
      root.addEventListener('focus', onReturn);
      cleanups.push(() => {
        root.removeEventListener('blur', onAway);
        root.removeEventListener('focus', onReturn);
      });
    }
    oauthReturnCleanup = () => cleanups.forEach((fn) => { try { fn(); } catch (_) { /* abaikan */ } });
    return generation;
  }

  async function startNativeOAuth(sb, provider) {
    if (!sb || !sb.auth) return { error: new Error('Klien autentikasi belum siap.') };
    if (openingLogin) return { error: new Error('Login Google sedang dibuka.') };
    openingLogin = true;
    try {
      localStorage.setItem(PENDING_LOGIN_KEY, String(Date.now()));
      const { data, error } = await sb.auth.signInWithOAuth({
        provider: provider || 'google',
        options: { redirectTo: NATIVE_AUTH_REDIRECT_URL, skipBrowserRedirect: true }
      });
      if (error) throw error;
      if (!data || !data.url) throw new Error('Tautan autentikasi Google tidak tersedia.');
      // Pasang watcher SEBELUM tab dibuka supaya penutupan
      // manual yang sangat cepat pun tertangkap.
      const watcherGeneration = armNativeOAuthReturnWatcher();
      await openExternalUrl(data.url);
      // Tab Google terbuka: tahap nyata sekarang menunggu
      // pengguna selesai di sana, bukan lagi "membuka".
      // onlyIfActive: jalur reauth (hapus akun/reset biolock)
      // tidak pernah menampilkan kartu, jadi langkah ini tidak
      // boleh MEMULAI kartu "Masuk ke akunmu…" di sana; jalur
      // login berkartu tetap berubah label. Penjaga generasi:
      // bila watcher sudah menyembunyikan kartu (pengguna
      // menutup tab sangat cepat) sebelum openExternalUrl
      // resolve, langkah ini tidak menghidupkan kartu lagi.
      if (watcherGeneration === oauthReturnGeneration && root.mkMotion) {
        root.mkMotion.stepBrandLoading('Menunggu kamu selesai di Google', undefined, true);
      }
      return { data };
    } catch (error) {
      disarmNativeOAuthReturnWatcher();
      try { localStorage.removeItem(PENDING_LOGIN_KEY); } catch (_) { /* storage unavailable */ }
      return { error };
    } finally {
      openingLogin = false;
    }
  }

  async function handleNativeAppUrlOpen(rawUrl) {
    const url = String(rawUrl || '');
    if (url.split(/[?#]/, 1)[0] !== NATIVE_AUTH_REDIRECT_URL || url === lastHandledOAuthUrl) return;
    if (!root.__mkSb?.sb || typeof root.__mkHandleNativeAuthSession !== 'function') {
      if (root.document && root.document.readyState !== 'complete') {
        root.document.addEventListener('DOMContentLoaded', () => handleNativeAppUrlOpen(url), { once: true });
      }
      return;
    }
    lastHandledOAuthUrl = url;
    // Callback sungguhan datang: watcher batal tidak boleh
    // menyembunyikan kartu tukar kode (browserFinished akibat
    // Browser.close() di bawah harus jadi no-op).
    disarmNativeOAuthReturnWatcher();
    const Browser = getCapPlugin('Browser');
    if (Browser && typeof Browser.close === 'function') {
      try { await Browser.close(); } catch (_) { /* ignore */ }
    }
    const parsed = parseOAuthCallbackParams(url);
    if (parsed.error) {
      if (root.mkMotion) root.mkMotion.hideBrandLoading();
      const notice = root.__mkSb && root.__mkSb.showCoreNotice;
      if (typeof notice === 'function') notice('Login Google Gagal', parsed.error, { closable: true });
      return;
    }
    let started = 0;
    try { started = Number(localStorage.getItem(PENDING_LOGIN_KEY)); } catch (_) { /* unavailable */ }
    const age = Date.now() - started;
    if (!started || !Number.isFinite(age) || age < 0 || age > LOGIN_TTL_MS) {
      if (root.mkMotion) root.mkMotion.hideBrandLoading();
      root.__mkSb.showCoreNotice?.('Login Google Gagal', 'Mulai kembali login Google dari aplikasi.', { closable: true });
      return;
    }
    const sb = root.__mkSb && root.__mkSb.sb;
    if (!sb || !sb.auth) return;
    try {
      // Code + PKCE exchange ONLY. A URL carrying only raw
      // access_token/refresh_token is rejected: tokens in a URL can be
      // planted by any app that fires the custom scheme.
      if (!parsed.code || parsed.accessToken || parsed.refreshToken) {
        if (root.mkMotion) root.mkMotion.hideBrandLoading();
        const notice = root.__mkSb && root.__mkSb.showCoreNotice;
        if (typeof notice === 'function') {
          notice('Login Google Gagal',
            'Respons login tidak berisi kode otorisasi. Silakan coba masuk lagi.',
            { closable: true });
        }
        return;
      }
      localStorage.removeItem(PENDING_LOGIN_KEY);
      if (root.mkMotion) root.mkMotion.showBrandLoading('Masuk dengan Google…', 'Menukar kode Google menjadi sesi', true);
      const res = await sb.auth.exchangeCodeForSession(parsed.code);
      if (res && res.error) throw res.error;
      const session = res && res.data && res.data.session;
      if (session && typeof root.__mkHandleNativeAuthSession === 'function') {
        root.__mkHandleNativeAuthSession(session);
      } else if (root.mkMotion) {
        root.mkMotion.hideBrandLoading();
      }
    } catch (err) {
      if (root.mkMotion) root.mkMotion.hideBrandLoading();
      const notice = root.__mkSb && root.__mkSb.showCoreNotice;
      if (typeof notice === 'function') notice('Login Google Gagal', (err && err.message) || String(err), { closable: true });
    }
  }

  async function checkNativeLaunchUrl() {
    if (!isNativeApp()) return;
    const App = getCapPlugin('App');
    if (!App || typeof App.getLaunchUrl !== 'function') return;
    try {
      const launch = await App.getLaunchUrl();
      if (launch && launch.url) await handleNativeAppUrlOpen(launch.url);
    } catch (_) { /* ignore */ }
  }

  function showNativeExitToast() {
    if (document.getElementById('mkNativeExitToast')) return;
    const isEn = typeof localStorage !== 'undefined' && localStorage.getItem('lang') === 'en';
    const toast = document.createElement('div');
    toast.id = 'mkNativeExitToast';
    toast.setAttribute('role', 'status');
    toast.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(5.25rem + var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)));z-index:1300;background:rgba(15,23,42,0.92);color:#f8fafc;padding:10px 18px;border-radius:999px;font-size:12px;font-weight:700;box-shadow:0 10px 30px rgba(0,0,0,0.3);pointer-events:none;white-space:nowrap;';
    toast.textContent = isEn ? 'Press back again to exit' : 'Tekan kembali sekali lagi untuk keluar';
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 1900);
  }

  function handleAndroidBackButton() {
    const App = getCapPlugin('App');
    const recovery = document.getElementById('mkRecoveryOverlay');
    if (recovery) { recovery.remove(); return; }
    if (document.getElementById('mkCommandPalette') && typeof closeCommandPalette === 'function') {
      closeCommandPalette();
      return;
    }
    // Gelombang 3 v3.29: sheet Kilas Balik layar penuh (bukan Swal).
    if (document.getElementById('mkKilasBalikSheet') && typeof root.closeKilasBalik === 'function') {
      root.closeKilasBalik();
      return;
    }
    if (typeof Swal !== 'undefined' && Swal.isVisible()) {
      const mainEl = document.getElementById('mainContent');
      if (root.__mkForceUpdateActive || (mainEl && mainEl.classList.contains('blur-md'))) {
        if (App && typeof App.minimizeApp === 'function') App.minimizeApp();
        return;
      }
      const popup = typeof Swal.getPopup === 'function' ? Swal.getPopup() : null;
      if (popup && popup.classList.contains('swal2-hide')) {
        const container = typeof Swal.getContainer === 'function' ? Swal.getContainer() : null;
        if (container) container.remove();
        document.body.classList.remove('swal2-shown', 'swal2-height-auto');
        document.documentElement.classList.remove('swal2-shown', 'swal2-height-auto');
        return;
      }
      Swal.close();
      return;
    }
    const activeView = document.querySelector('.view-section:not(.hide)');
    if (activeView && activeView.id && activeView.id !== 'view-dashboard' && typeof switchView === 'function') {
      switchView('dashboard');
      return;
    }
    const now = Date.now();
    if (now - lastBackPressedAt < 2000 && App && typeof App.exitApp === 'function') {
      App.exitApp();
      return;
    }
    lastBackPressedAt = now;
    showNativeExitToast();
  }

  function bindNativeLinkInterceptor() {
    if (root.__mkNativeLinksBound) return;
    root.__mkNativeLinksBound = true;
    document.addEventListener('click', (ev) => {
      const anchor = ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('a[href]') : null;
      if (!anchor) return;
      const rawHref = (anchor.getAttribute('href') || '').trim();
      const targetUrl = LEGAL_RELATIVE_PAGES.has(rawHref) ? `${HOSTED_WEB_ORIGIN}/${rawHref}` : rawHref;
      const shouldIntercept = LEGAL_RELATIVE_PAGES.has(rawHref) ||
        (anchor.getAttribute('target') === '_blank' && /^https?:\/\//i.test(targetUrl));
      if (!shouldIntercept) return;
      ev.preventDefault();
      openExternalUrl(targetUrl);
    });
  }

  // --- C2: FLAG_SECURE / blokir screenshot Android -----------
  // Keputusan desain (15 Des 2026): sakelar Pengaturan > Privasi
  // + bawaan otomatis. Bila pengguna belum pernah memilih
  // eksplisit, blokir NYALA hanya bila kunci aplikasi
  // (PIN/biometrik) aktif — pengguna yang mengaktifkan kunci
  // sudah menyatakan niat privasi, sedangkan pengguna tanpa
  // kunci tidak tiba-tiba kehilangan screenshot sahnya.
  // Pilihan eksplisit ('on'/'off' di localStorage) selalu
  // menang, jadi selalu ada jalan keluar yang jelas.
  // Sinyal kunci di bawah hanya penentu bawaan, bukan gerbang
  // keamanan: FLAG_SECURE sendiri ditegakkan Android.
  const SCREEN_PRIVACY_KEY = 'mk_screen_privacy';

  function isAppLockActive() {
    // Sinyal kunci yang benar (penantang PR #89, S1):
    // - PIN: hash PIN ada (mk_app_pin_hash);
    // - biometrik lama: penanda aktif mk_biometric_pin_enabled
    //   === '1' (isBiometricUnlockEnabled di ui-feat-native-ux);
    // - biolock G7: blob mk_biolock_v1 berformat mk-biolock-v1
    //   (readBiolock/isBiolockEnrolled; pola sama widget-snapshot).
    // JANGAN pakai mk_biometric_lock_state_v1: itu state throttle
    // kegagalan, ditulis juga saat unlock sukses dan saat biometrik
    // dimatikan — memakainya membuat bawaan blokir screenshot tetap
    // nyala untuk pengguna yang sudah melepas kunci aplikasi.
    try {
      if (localStorage.getItem('mk_app_pin_hash')) return true;
      if (localStorage.getItem('mk_biometric_pin_enabled') === '1') return true;
      const blob = JSON.parse(localStorage.getItem('mk_biolock_v1') || 'null');
      return Boolean(blob && blob.format === 'mk-biolock-v1');
    } catch (_) {
      return false;
    }
  }

  function resolveScreenPrivacyEnabled(stored, lockActive) {
    if (stored === 'on') return true;
    if (stored === 'off') return false;
    return Boolean(lockActive);
  }

  function screenPrivacyEnabled() {
    let stored = null;
    try { stored = localStorage.getItem(SCREEN_PRIVACY_KEY); } catch (_) { /* abaikan */ }
    return resolveScreenPrivacyEnabled(stored, isAppLockActive());
  }

  async function applyScreenPrivacy() {
    if (!isNativeApp()) return { ok: false, enabled: false, reason: 'not_native' };
    const plugin = getCapPlugin('ScreenPrivacy');
    if (!plugin || typeof plugin.setSecure !== 'function') {
      return { ok: false, enabled: false, reason: 'plugin_unavailable' };
    }
    const enabled = screenPrivacyEnabled();
    try {
      const res = await plugin.setSecure({ enabled });
      return { ok: true, enabled: Boolean(res && res.enabled) };
    } catch (_) {
      return { ok: false, enabled: false, reason: 'apply_failed' };
    }
  }

  function renderScreenPrivacySettings() {
    const btn = root.document && root.document.getElementById('screenPrivacyToggleBtn');
    const label = root.document && root.document.getElementById('screenPrivacyLabel');
    if (!btn || !label) return;
    const tFn = typeof root.t === 'function' ? root.t : null;
    if (!isNativeApp()) {
      btn.disabled = true;
      btn.setAttribute('aria-pressed', 'false');
      label.textContent = tFn ? tFn('settings.screen_privacy_android_only') : 'Khusus Android';
      return;
    }
    btn.disabled = false;
    const enabled = screenPrivacyEnabled();
    btn.setAttribute('aria-pressed', String(enabled));
    label.textContent = tFn
      ? tFn(enabled ? 'settings.screen_privacy_on' : 'settings.screen_privacy_off')
      : (enabled ? 'Nyala' : 'Mati');
    // Buka Pengaturan = momen menyelaraskan flag dengan keadaan
    // kunci terkini (mis. PIN baru saja diaktifkan).
    applyScreenPrivacy();
  }

  async function toggleScreenPrivacy() {
    if (!isNativeApp()) return;
    const next = !screenPrivacyEnabled();
    try { localStorage.setItem(SCREEN_PRIVACY_KEY, next ? 'on' : 'off'); } catch (_) { /* abaikan */ }
    await applyScreenPrivacy();
    renderScreenPrivacySettings();
  }

  // Gelombang 8 — rahasia perangkat untuk PIN. Kunci HMAC-SHA256 di
  // Android Keystore (alias mk_pin_pepper_key_v1, tidak bisa diekspor,
  // tanpa syarat biometrik) dicampur ke turunan hash/KEK PIN oleh
  // ui-feat-account.js. Salinan localStorage saja tidak cukup untuk
  // menebak PIN 6 digit secara offline: tiap tebakan butuh Keystore HP
  // itu. Web/PWA tidak punya padanannya dan tetap memakai PIN polos.
  function getPinKeystorePlugin() {
    if (!isNativeApp()) return null;
    const plugin = getCapPlugin('NativeBiometric');
    return plugin && typeof plugin.pinKeyHmac === 'function' && typeof plugin.hasPinKey === 'function' ? plugin : null;
  }

  function isPinKeystoreAvailable() {
    return Boolean(getPinKeystorePlugin());
  }

  function pinKeystoreError(code, message) {
    const err = new Error(message || 'Kunci perangkat untuk PIN tidak tersedia.');
    err.code = code;
    return err;
  }

  // create=false dipakai saat memverifikasi: kunci yang hilang tidak
  // boleh diganti diam-diam, karena PIN lama tidak akan cocok lagi.
  async function pinKeystoreHmac(data, opts) {
    const plugin = getPinKeystorePlugin();
    if (!plugin) throw pinKeystoreError('pepper_unavailable');
    let res;
    try {
      res = await plugin.pinKeyHmac({ data: String(data), create: Boolean(opts && opts.create) });
    } catch (err) {
      const code = String((err && err.code) || '');
      throw pinKeystoreError(code === 'key_missing' ? 'key_missing' : 'pepper_failed', err && err.message);
    }
    const hex = String((res && res.hmac) || '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hex)) throw pinKeystoreError('pepper_invalid');
    return hex;
  }

  // false hanya bila plugin menjawab kunci tidak ada. Error Keystore
  // dilempar: pemanggil (isPinHwKeyMissing) menganggapnya "kunci ada",
  // supaya error sesaat tidak menghapus PIN aktif dan memaksa reset.
  async function hasPinKeystoreKey() {
    const plugin = getPinKeystorePlugin();
    if (!plugin) return false;
    let res;
    try {
      res = await plugin.hasPinKey();
    } catch (err) {
      throw pinKeystoreError('pepper_failed', err && err.message);
    }
    return Boolean(res && res.exists);
  }

  function initNativeBridge() {
    if (!isNativeApp()) return;
    // Pasang fallback splash sedini mungkin (modul ini defer urutan
    // awal): jam 4 detik berjalan sejak bridge dieksekusi, bukan
    // sejak render pertama yang mungkin macet.
    armSplashFallback();
    // C2: terapkan FLAG_SECURE sedini mungkin supaya layar
    // pertama (termasuk prompt PIN) sudah terlindungi bila
    // bawaan/pilihan pengguna menyalakannya.
    applyScreenPrivacy();
    const htmlEl = root.document && root.document.documentElement;
    if (htmlEl) htmlEl.classList.add('mk-native-app', `mk-platform-${getNativePlatform()}`);
    if (root.__mkNativeBridgeReady) return;
    root.__mkNativeBridgeReady = true;
    bindNativeLinkInterceptor();
    const isDark = (htmlEl && htmlEl.classList.contains('dark')) ||
      (typeof localStorage !== 'undefined' && localStorage.getItem('mode') === 'dark');
    syncNativeSystemBars(isDark);
    const App = getCapPlugin('App');
    if (App && typeof App.addListener === 'function') {
      App.addListener('backButton', handleAndroidBackButton);
      App.addListener('appUrlOpen', (ev) => {
        if (ev && ev.url) handleNativeAppUrlOpen(ev.url);
      });
    }
  }

  initNativeBridge();
  if (root.document && typeof root.document.addEventListener === 'function') {
    root.document.addEventListener('DOMContentLoaded', () => {
      initNativeBridge();
      checkNativeLaunchUrl();
      if (isNativeApp()) {
        root.document.getElementById('pwaInstallWrap')?.classList.add('hidden');
        syncNativeSystemBars(root.document.documentElement.classList.contains('dark'));
      }
    });
  }

  Object.assign(root, {
    NATIVE_AUTH_REDIRECT_URL,
    isNativeApp,
    getNativePlatform,
    saveOrShareFile,
    openExternalUrl,
    isSafeExternalUrl,
    syncNativeSystemBars,
    hideNativeSplash,
    armSplashFallback,
    SPLASH_FALLBACK_MS,
    triggerHaptic,
    captureReceiptNative,
    scheduleNativeDailyReminder,
    syncNativeBillReminders,
    parseOAuthCallbackParams,
    startNativeOAuth,
    disarmNativeOAuthReturnWatcher,
    handleNativeAppUrlOpen,
    checkNativeLaunchUrl,
    handleAndroidBackButton,
    SCREEN_PRIVACY_KEY,
    isAppLockActive,
    resolveScreenPrivacyEnabled,
    screenPrivacyEnabled,
    applyScreenPrivacy,
    renderScreenPrivacySettings,
    toggleScreenPrivacy,
    isPinKeystoreAvailable,
    pinKeystoreHmac,
    hasPinKeystoreKey
  });
})(typeof window !== 'undefined' ? window : globalThis);
