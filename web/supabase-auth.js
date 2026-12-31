// @depends-on: error-messages.js, password-policy.js
/* global Swal */
/* supabase-auth.js — session check, Google OAuth, password recovery & offline profile cache */
(function () {
  'use strict';
  // Q-29 (G7): id dan kunci dari MK_LOCAL_NOTIFICATIONS (error-messages.js).
  // Pengingat evaluasi (ui-budget.js) ikut dibatalkan: milik akun lama.
  function clearDueSchedule(owner) {
    const ids = window.MK_LOCAL_NOTIFICATIONS;
    if (!owner || !ids) return;
    try { localStorage.removeItem(ids.dueSoonSigKey + ':' + owner); } catch (_) {}
    try {
      const notifications = Array.from({ length: ids.dueSoonMax }, (_, i) => ({ id: ids.dueSoonBaseId + i }))
        .concat([{ id: ids.reviewReminderId }]);
      const plugin = window.Capacitor?.Plugins?.LocalNotifications;
      if (plugin?.cancel) window.__mkDueQueue = Promise.resolve(window.__mkDueQueue)
        .then(() => plugin.cancel({ notifications })).catch(() => {});
    } catch (_) {}
  }

  // Gelombang 5.3 (Q10): localToday() kanonis tinggal di
  // web/error-messages.js (dimuat pertama). Bila modul ini dimuat
  // sendiri tanpa itu (tes vm lama), sediakan implementasi lokal
  // yang sama — komponen lokal, JANGAN toISOString() (UTC, geser
  // hari di WIB). Di aplikasi ini no-op.
  if (typeof window !== 'undefined' && typeof window.localToday !== 'function') {
    window.localToday = function () {
      const d = new Date();
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    };
  }
  const core = window.__mkSb;
  if (!core) return;
  const { sb, fail, resolveReady, showCoreNotice } = core;

  const PROFILE_CACHE_KEY = 'mk_cached_profile_v1';
  // Admin — pencatatan aktivitas sendiri (touch_own_activity):
  // best-effort, tidak pernah memblokir login/sinkronisasi; throttle
  // maks. 1x per jam per perangkat supaya tidak membanjiri database.
  const ACTIVITY_TOUCH_KEY = 'mk_last_activity_touch_v1';
  const ACTIVITY_TOUCH_MIN_INTERVAL_MS = 60 * 60 * 1000;
  async function touchOwnActivity() {
    try {
      const last = Number(localStorage.getItem(ACTIVITY_TOUCH_KEY) || '0') || 0;
      if (Date.now() - last < ACTIVITY_TOUCH_MIN_INTERVAL_MS) return false;
      localStorage.setItem(ACTIVITY_TOUCH_KEY, String(Date.now()));
      const { error } = await sb.rpc('touch_own_activity');
      if (error) throw error;
      return true;
    } catch (_) {
      return false;
    }
  }
  // Diekspos supaya flush antrean offline (ui-feat-offline.js) bisa
  // memakainya tanpa mengakses `sb` langsung.
  window.__mkFeat = window.__mkFeat || {};
  window.__mkFeat.touchOwnActivity = touchOwnActivity;
  window.__mkFeat.ACTIVITY_TOUCH_KEY = ACTIVITY_TOUCH_KEY;
  window.__mkFeat.ACTIVITY_TOUCH_MIN_INTERVAL_MS = ACTIVITY_TOUCH_MIN_INTERVAL_MS;
  // Wave 3.1 / S3 — cached profiles expire after 24h. A stale cache must
  // never resurrect a role (especially admin) after it stopped being true.
  const PROFILE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
  const LOGOUT_STORAGE_KEYS = [
    'mk_gemini_api_key',
    'mk_gemini_model',
    'mk_gemini_thinking',
    'mk_app_pin_hash',
    'mk_app_pin_salt',
    'mk_pin_data_key_wrap',
    'mk_pin_lock_state_v1',
    // v3.20.30 (B1): flag ikatan sesi-PIN ikut terhapus saat logout
    // (envelope-nya sendiri terhapus oleh sapuan pola kunci token
    // GoTrue di bawah, karena envelope menempati kunci itu).
    'mk_session_pin_bound',
    'mk_cached_profile_v1',
    'mk_ai_analysis_cache_v1',
    'mk_ai_chat_history_v1',
    'mk_quick_templates_v1',
    'mk_autocat_rules_v1',
    'mk_rebalance_targets_v1',
    'mk_browser_notif_enabled',
    'mk_browser_notif_last_date',
    'mk_last_seen_release',
    // Admin: throttle pencatatan aktivitas ikut terhapus saat logout
    // supaya pengguna berikutnya di perangkat ini tidak tertunda
    // pencatatan aktivitasnya sampai 1 jam.
    'mk_last_activity_touch_v1',
    'mk_onboarding_done_v1',
    // FASE A2 (saran 11): status kartu "Mulai di sini" ikut terhapus
    // saat logout supaya akun berikutnya tidak mewarisinya.
    'mk_start_card_v1',
    'mk_auto_post_recurring',
    'mk_auto_post_last_date',
    'mk_native_notif_enabled',
    'mk_biometric_pin_enabled',
    'mk_biometric_cred_id',
    // Gelombang 4: kunci update yang ditunda (dibaca ui-feat-updates)
    // dan throttle biometrik ikut terhapus saat logout — setelah logout
    // data lokal dihapus dan masuk kembali wajib kata sandi akun,
    // sehingga lockout/throttle lokal tidak lagi melindungi apa pun
    // (pola yang sama dengan mk_pin_lock_state_v1 di atas).
    'mk_dismissed_update_version',
    'mk_biometric_lock_state_v1',
    // Gelombang 7: blob kunci biometrik ikut terhapus saat logout.
    'mk_biolock_v1',
    'mk_biolock_migration_snooze',
    // C2: pilihan eksplisit blokir screenshot ikut terhapus saat
    // logout — pilihan 'off' akun sebelumnya tidak boleh
    // melemahkan bawaan otomatis akun berikutnya di HP yang sama.
    'mk_screen_privacy'
  ];

  const showAuthNotice = (title, msg) => showCoreNotice(title, msg, { closable: true });
  const isAuthEn = () => localStorage.getItem('lang') === 'en';
  const authRedirectUrl = () => window.location.origin + window.location.pathname;

  // Defect QA-3 (v3.20.34, 30 Nov 22:00 WIB): signUp TANPA emailRedirectTo
  // membuat Supabase memakai Site URL dashboard sebagai redirect
  // konfirmasi email. Begitu Site URL kehilangan subpath /mykeuangan/,
  // pengguna baru yang mengklik link konfirmasi mendarat di GitHub 404
  // (root liandimiko.github.io tidak punya index). resetPasswordForEmail
  // dan Google OAuth sudah mengirim redirect eksplisit (authRedirectUrl);
  // samakan signUp — tapi hanya bila aplikasi berjalan di bawah subpath
  // (web PWA). Di origin root (aplikasi native Capacitor / dev lokal,
  // pathname '/') biarkan default Site URL supaya tidak mengirim
  // redirect_to yang tidak ada di allow list Supabase.
  function signupEmailRedirectTo() {
    const path = (typeof window !== 'undefined' && window.location && window.location.pathname) || '';
    if (!path || path === '/') return '';
    return authRedirectUrl();
  }

  function readCachedProfile(userId) {
    try {
      const raw = localStorage.getItem(PROFILE_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.userId !== userId) return null;
      // TTL (S3): ignore caches older than 24h, even offline.
      const savedAt = Date.parse(parsed.savedAt || '');
      if (!savedAt || Date.now() - savedAt > PROFILE_CACHE_TTL_MS) return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function saveCachedProfile(userId, displayName, role, status) {
    try {
      localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify({
        userId,
        displayName,
        role,
        status,
        savedAt: new Date().toISOString()
      }));
    } catch (_) { /* ignore */ }
  }

  function applySessionIdentity(displayName, role) {
    window.sessionUser = displayName || 'User';
    window.sessionRole = role || 'user';
    const uEl = document.getElementById('ui-username');
    const rEl = document.getElementById('ui-role');
    if (uEl) uEl.textContent = window.sessionUser;
    if (rEl) rEl.textContent = window.sessionRole.toUpperCase();
    // S3: admin nav is only ever revealed by a server-verified admin role;
    // any other identity explicitly hides it again (a cached admin role
    // must never leak through a later non-admin identity).
    const admNav = document.getElementById('nav-admin');
    if (admNav) admNav.style.display = window.sessionRole === 'admin' ? 'flex' : 'none';
  }

  const QUEUE_PIN_KEYS = ['mk_app_pin_hash','mk_app_pin_salt','mk_pin_data_key_wrap','mk_biolock_v1'];
  const queuePinArchiveKey = (uid) => 'mk_offline_pin_archive_v2:' + encodeURIComponent(uid || 'legacy');
  function archiveQueuePin(uid) {
    const saved = {};
    for (const k of QUEUE_PIN_KEYS) {
      const v=localStorage.getItem(k);
      if (v) saved[k]=v;
    }
    if (saved.mk_pin_data_key_wrap) {
      const key=queuePinArchiveKey(uid);
      const raw=JSON.stringify(saved);
      const prior=localStorage.getItem(key);
      if(prior && prior!==raw) {
        // Keep previous wrap versions; old ciphertext may still need them.
        const historyKey=key+':history:'+Date.now();
        localStorage.setItem(historyKey,prior);
        if(localStorage.getItem(historyKey)!==prior) throw new Error('Kunci lama belum terarsip.');
      }
      localStorage.setItem(key,raw);
      if (localStorage.getItem(key)!==raw) throw new Error('Tidak dapat menyimpan kunci pemulihan antrean.');
    }
  }
  window.__mkFeat=window.__mkFeat||{};
  window.__mkFeat.archiveQueuePin=archiveQueuePin;
  // K-1 audit penantang 10 Des 2026: kunci legacy global (template
  // + aturan kategori versi lama) hanya boleh dimigrasi ke akun
  // pemiliknya. Pemiliknya adalah mk_last_user_id SEBELUM ditimpa
  // di bawah — sesudah ditimpa, penjaga migrasi di ui-pro-quick
  // selalu melihat uid baru dan kebocoran antar akun tidak pernah
  // tertolak. Jadi nasib kunci legacy diputuskan DI SINI, di titik
  // pergantian identitas: pemilik lama beda (atau tidak diketahui)
  // = kunci dihapus tanpa migrasi; pemilik sama = dipertahankan
  // untuk dimigrasi ui-pro-quick ke settings akun itu.
  const LEGACY_OWNER_KEYS = ['mk_quick_templates_v1', 'mk_autocat_rules_v1'];
  function dropForeignLegacyKeys(prev, uid) {
    if (prev && prev === uid) return;
    for (const k of LEGACY_OWNER_KEYS) {
      try { localStorage.removeItem(k); } catch (_) { /* abaikan */ }
    }
  }
  async function switchQueueIdentity(uid) {
    const prev=localStorage.getItem('mk_last_user_id');
    dropForeignLegacyKeys(prev, uid);
    if (prev && prev!==uid) {
      // Keep encrypted old queue recoverable with its original PIN; never
      // use its key for the next account.
      archiveQueuePin(prev);
      const feat=window.__mkFeat||{};
      if (typeof feat.clearPinDataKey==='function') await feat.clearPinDataKey();
      if (typeof feat.clearPinSessionKey==='function') feat.clearPinSessionKey();
      for (const k of [...QUEUE_PIN_KEYS,'mk_session_pin_bound','mk_biometric_pin_enabled','mk_biometric_cred_id','mk_biometric_lock_state_v1','mk_pin_lock_state_v1','mk_biolock_migration_snooze']) localStorage.removeItem(k);
      sessionStorage.removeItem('mk_pin_unlocked');
    }
    if (!localStorage.getItem('mk_pin_data_key_wrap') && localStorage.getItem('mk_offline_pin_disabled_v2:'+encodeURIComponent(uid))!=='1') {
      const raw=localStorage.getItem(queuePinArchiveKey(uid));
      if (raw) {
        const saved=JSON.parse(raw);
        for (const k of QUEUE_PIN_KEYS) if (typeof saved[k]==='string') localStorage.setItem(k,saved[k]);
        sessionStorage.removeItem('mk_pin_unlocked');
      }
    }
    localStorage.setItem('mk_last_user_id',uid);
  }

  // K2/K5 (G7): teks siklus akun lewat kamus I18N (src/i18n.html), bukan
  // pasangan ID/EN lokal. Kamus EN dimuat malas, jadi ditunggu dulu.
  function authT(key) {
    return typeof t === 'function' ? t(key) : key;
  }
  async function ensureAuthDict() {
    try {
      if (typeof ensureLangDict === 'function') await ensureLangDict(isAuthEn() ? 'en' : 'id');
    } catch (_) { /* t() jatuh ke teks ID */ }
  }

  // G7 K2: simpan bahasa aplikasi ke settings ('lang' = 'id'/'en') untuk
  // pesan server (account-cleanup). Hanya akun asli yang masuk; gagal
  // tulis tidak memblokir ganti bahasa, cukup dilaporkan.
  async function persistLangSetting(lang) {
    if (lang !== 'id' && lang !== 'en') return false;
    if (!window.__mkAuthUserId || window.__mkDemoMode || typeof callServer !== 'function') return false;
    try {
      await callServer('api_saveLangSetting', lang);
      return true;
    } catch (err) {
      try {
        const reporter = window.__mkClientErrorReporter;
        if (reporter && typeof reporter.capture === 'function') {
          reporter.capture('error', 'lang setting: ' + ((err && err.message) || 'gagal'), err && err.stack, 'supabase-auth.js#persistLangSetting', null, null);
        }
      } catch (_) { /* pelapor tidak boleh memecah ganti bahasa */ }
      return false;
    }
  }
  window.persistLangSetting = persistLangSetting;

  // K6 (G7): tombol dialog memakai data-action (ui-delegated-actions.js),
  // bukan properti onclick. Satu dialog aktif; state-nya di sini.
  let dormantView = null;
  async function requestDormantReactivation() {
    const view = dormantView;
    if (!view || !view.submit || view.submit.disabled) return;
    const { submit, input, label, status, info, date } = view;
    submit.disabled = true;
    try {
      const {error: failed} = await sb.rpc('request_unsuspend',{p_reason:input.value.trim()});
      if (failed) throw failed;
      input.remove(); label.remove(); submit.remove();
      view.submit = null;
      status.textContent = authT('dormancy.request_sent').replace('{date}', () => date(info.cap));
    } catch (_) {
      status.textContent = authT('dormancy.request_failed');
      submit.disabled = false;
    }
  }
  function closeDormantDialog() {
    if (dormantView && dormantView.dialog && dormantView.dialog.open) dormantView.dialog.close();
  }
  window.requestDormantReactivation = requestDormantReactivation;
  window.closeDormantDialog = closeDormantDialog;

  async function showDormantAccount(userId) {
    await ensureAuthDict();
    const en = isAuthEn();
    const { data: info, error } = await sb.rpc('own_dormancy');
    if (error || !info || info.user_id !== userId) {
      await showAuthNotice(authT('dormancy.inactive_title'), authT('dormancy.inactive_text'));
      return;
    }
    const date = value => new Date(value).toLocaleDateString(en ? 'en-GB' : 'id-ID',
      { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });
    const fill = (key, name, value) => authT(key).replace('{' + name + '}', () => value);
    const pending = info.status === 'pending';
    const rejected = info.status === 'rejected';
    const dialog = document.createElement('dialog');
    dialog.lang = en ? 'en' : 'id';
    dialog.setAttribute('aria-labelledby','mk-hold-heading');
    dialog.style.cssText = 'width:min(92vw,440px);margin:auto;border:0;border-radius:24px;padding:24px;background:var(--mk-surface-canvas,#fff);color:inherit;box-shadow:0 18px 65px #0f172a33;max-height:90dvh;overflow:auto;text-align:left';
    const el = (tag, text, style) => {
      const node = document.createElement(tag);
      node.textContent = text;
      node.style.cssText = style || 'font-size:14px;line-height:1.6;margin:12px 0;overflow-wrap:anywhere';
      dialog.appendChild(node);
      return node;
    };
    el('p','MyKeuGuech','font-size:13px;font-weight:800;color:var(--color-brand-ink,#047857)');
    el('h2',authT(pending ? 'dormancy.pending_title' : 'dormancy.suspended_title'),
      'font-size:23px;font-weight:800;line-height:1.25;margin-top:10px').id='mk-hold-heading';
    el('p',fill('dormancy.suspended_since','date',date(info.suspended_at)));
    el('p',fill('dormancy.earliest_deletion','date',date(info.due)),
      'border-radius:12px;background:#fffbeb;color:#92400e;font-weight:700;font-size:14px;padding:14px;line-height:1.55');
    if (pending) el('p',fill('dormancy.pending_hold','date',date(info.cap)));
    if (rejected) el('p',fill('dormancy.rejected','note',info.note || ''));
    if (info.warning) el('p',authT('dormancy.final_warning'));
    const status = el('p','');
    status.setAttribute('role','status');
    const base = 'width:100%;padding:12px 14px;min-height:46px;border-radius:12px;cursor:pointer;font-weight:700;font-size:14px;margin-top:10px;';
    const view = { dialog, status, info, date, submit: null, input: null, label: null };
    if (!pending && info.can_request) {
      const label = el('label',authT('dormancy.reason_label'));
      const input = el('textarea','','width:100%;padding:12px;border-radius:12px;background:transparent;color:inherit;border:1px solid #94a3b8;margin-top:6px');
      label.htmlFor = input.id = 'mk-review-reason';
      input.maxLength = 400;
      input.rows = 3;
      const submit = el('button',authT('dormancy.request'),base+'background:#047857;color:white');
      submit.type = 'button';
      submit.dataset.action = 'requestDormantReactivation';
      Object.assign(view, { submit, input, label });
    } else if (!pending && !rejected) status.textContent = authT('dormancy.contact_admin');
    const exit = el('button',authT('dormancy.sign_out'),base+'background:transparent;color:inherit');
    exit.type = 'button';
    exit.dataset.action = 'closeDormantDialog';
    document.body.appendChild(dialog);
    dormantView = view;
    await new Promise(resolve => {
      dialog.addEventListener('close', resolve, { once: true });
      dialog.showModal();
    });
    if (dormantView === view) dormantView = null;
    dialog.remove();
  }

  async function finishLogin(session) {
    window.stopLocalRevision?.();
    const wasDataReady = window.isDataReady === true;
    if (window.__mkAuthUserId !== '') clearDueSchedule(window.__mkAuthUserId);
    window.__mkAuthUserId = '';
    const user = session && session.user;
    if (!user || !user.id) {
      if (window.mkMotion) window.mkMotion.hideBrandLoading();
      await showAuthNotice('Sesi Tidak Tersedia', 'Sesi tidak dapat dipulihkan. Muat ulang aplikasi dan masuk kembali.');
      return;
    }
    const email = (user && user.email) || '';
    const meta = (user && user.user_metadata) || {};
    const fallbackName = String(meta.full_name || meta.name || email.split('@')[0] || 'User').slice(0, 60);
    // S3: set when the server explicitly answered "no profile row".
    // That is different from a network/query error, and it is fail-closed.
    let profileMissing = false;
    // Langkah nyata sebelum query profil; juga memulai loading
    // untuk jalur yang belum menampilkannya (sesi dipulihkan,
    // kembali dari Google OAuth web/native).
    if (window.mkMotion) window.mkMotion.stepBrandLoading('Memeriksa profil akun', 'Masuk ke akunmu…');
    try {
      applySessionIdentity(fallbackName, 'user');
      if (user && user.id) {
        const { data: prof, error } = await sb.from('profiles').select('display_name,role,status').eq('id', user.id).maybeSingle();
        fail(error);
        if (!prof) {
          profileMissing = true;
          throw new Error('Profil akun belum tersedia. Hubungi administrator untuk menyelesaikan penyiapan akun.');
        }
        if (prof.status !== 'active') {
          if (window.mkMotion) window.mkMotion.hideBrandLoading();
          saveCachedProfile(user.id, '', 'user', 'suspended');
          try { await showDormantAccount(user.id); }
          finally {
            try { await sb.auth.signOut({scope:'local'}); } finally { location.reload(); }
          }
          return;
        }
        applySessionIdentity(prof.display_name || fallbackName, prof.role || 'user');
        saveCachedProfile(user.id, window.sessionUser, window.sessionRole, prof.status);
      }
    } catch (e) {
      const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
      // Online + server explicitly says "no profile": fail closed — show
      // the error, sign out, and do NOT resolveReady(). The app must not
      // start a session for an account the server does not recognise.
      if (profileMissing && online) {
        console.error('finishLogin', e);
        if (window.mkMotion) window.mkMotion.hideBrandLoading();
        await showAuthNotice('Profil Tidak Ditemukan', 'Profil akun belum tersedia. Hubungi administrator untuk menyelesaikan penyiapan akun.');
        try { await sb.auth.signOut(); } catch (_) { /* ignore sign-out failure */ }
        return;
      }
      // Cache is only a fallback while genuinely offline — and a cached
      // 'admin' role is NEVER trusted: offline identity is always 'user'.
      if (!online) {
        const cached = user && user.id ? readCachedProfile(user.id) : null;
        if (cached && cached.status === 'active') {
          applySessionIdentity(cached.displayName || fallbackName, 'user');
        } else {
          console.error('finishLogin', e);
          if (window.mkMotion) window.mkMotion.hideBrandLoading();
          await showAuthNotice('Gagal Memuat Profil', 'Profil offline tidak dapat diverifikasi. Sambungkan internet dan muat ulang aplikasi.');
          return;
        }
      } else {
        console.error('finishLogin', e);
        if (window.mkMotion) window.mkMotion.hideBrandLoading();
        await showAuthNotice('Gagal Memuat Profil', (typeof toUserErrorMessage === 'function' ? toUserErrorMessage(e) : 'Tidak dapat memverifikasi profil akun.') + ' Muat ulang aplikasi untuk mencoba lagi.');
        return;
      }
    }
    if (window.mkMotion) window.mkMotion.stepBrandLoading('Menyiapkan data lokal akunmu');
    try {
      const prev=localStorage.getItem('mk_last_user_id');
      if (prev && prev!==user.id) {
        const clearSnap=window.clearOfflineSnapshot || window.__mkFeat?.clearOfflineSnapshot;
        if (typeof clearSnap==='function') await clearSnap();
      }
      await switchQueueIdentity(user.id);
      if (window.__mkAuthUserId !== user.id) clearDueSchedule(window.__mkAuthUserId);
      window.__mkAuthUserId=user.id;
    } catch (error) {
      applySessionIdentity(fallbackName,'user');
      if (window.mkMotion) window.mkMotion.hideBrandLoading();
      await showAuthNotice('Pemulihan Antrean', 'Penyimpanan lokal belum dapat dipulihkan. Data dipertahankan; muat ulang aplikasi.');
      return;
    }
    // Report legacy queue existence only, never reveal or claim its payload.
    const legacyCount = window.__mkFeat?.getLegacyOfflineQueueCount;
    if (typeof legacyCount==='function') {
      legacyCount().then(count=>{
        if (count>0 && window.__mkAuthUserId===user.id) showAuthNotice('Antrean Lama Dipertahankan', 'Ada '+count+' item offline lama tanpa identitas akun. Item tidak dikirim otomatis. Jangan hapus data browser; pemulihan perlu verifikasi pemilik.');
      }).catch(()=>{});
    }
    // Setelah login/session restore berhasil: catat aktivitas
    // sendiri (best-effort, fire-and-forget — jangan tahan resolveReady).
    try { touchOwnActivity(); } catch (_) { /* abaikan */ }
    // Audit 10 Des 2026 Kritis 1: tampilkan peringatan penghapusan
    // akun yang belum dibaca. Pengguna yang masuk lagi sudah
    // membatalkan penghapusan (touchOwnActivity mereset flag di
    // server) — pesan ini memberi tahu bahwa akunnya sempat
    // terancam dan sekarang aman. Best-effort: tabel belum ada di
    // mode demo / migrasi belum terpasang -> diam saja.
    (async () => {
      try {
        const { data, error } = await sb.from('user_notifications')
          .select('id,type,title,body,created_at')
          .eq('user_id', user.id)
          .in('type', ['deletion_warning','dormant_reminder','account_suspended','unsuspend_approved','unsuspend_rejected'])
          .is('read_at', null)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error || !data) return;
        if (window.__mkAuthUserId !== user.id) return;
        const approved = data.type === 'unsuspend_approved';
        await ensureAuthDict();
        if (window.__mkAuthUserId !== user.id) return;
        const title = authT(approved ? 'dormancy.reactivated_title' : 'dormancy.active_title');
        const message = authT('dormancy.active_text');
        window.__mkAccountNotice = {owner:user.id, title, message};
        await showAuthNotice(title,message);
        await sb.from('user_notifications')
          .update({ read_at: new Date().toISOString() })
          .eq('user_id',user.id).in('type',['deletion_warning','dormant_reminder','account_suspended','unsuspend_approved','unsuspend_rejected']).lte('created_at',data.created_at);
      } catch (_) { /* abaikan — peringatan bukan jalur kritis login */ }
    })();
    if (window.mkMotion) window.mkMotion.stepBrandLoading('Mengambil dompet, transaksi, dan tema');
    resolveReady();
    if (wasDataReady) location.reload();
  }

  let activeCheckPromise = null;
  async function checkActiveSession() {
    if (activeCheckPromise) return activeCheckPromise;
    activeCheckPromise = (async () => {
      const { data: authData, error: authError } = await sb.auth.getUser();
      fail(authError);
      if (!authData.user || (window.__mkAuthUserId && authData.user.id!==window.__mkAuthUserId)) {
        if (window.__mkAuthUserId !== '') clearDueSchedule(window.__mkAuthUserId);
        window.__mkAuthUserId='';
        location.reload();
        return;
      }
      const { data: profile, error } = await sb.from('profiles').select('status').eq('id', authData.user.id).maybeSingle();
      fail(error);
      if (!profile || profile.status !== 'active') {
        saveCachedProfile(authData.user.id, '', 'user', 'suspended');
        await ensureAuthDict();
        await showAuthNotice(authT('dormancy.session_ended_title'), authT('dormancy.session_ended_text'));
        await sb.auth.signOut();
        location.reload();
        return;
      }
      // Hotfix Bug #1 — heartbeat aktivitas: sesi yang dibiarkan
      // terbuka berhari-hari tanpa reload tidak pernah melewati
      // finishLogin, jadi last_activity_at membeku dan cron
      // mk-account-cleanup bisa menganggap user AKTIF sebagai
      // dormant (mutasi online juga tidak menyentuh aktivitas —
      // hanya finishLogin + flush offline yang melakukannya).
      // checkActiveSession sudah berjalan tiap 60 detik saat tab
      // terlihat (+ saat tab kembali terlihat / online) dan hanya
      // sampai di sini bila sesi hidup + profil aktif — jadi ini
      // tempat yang tepat: best-effort, throttle 1x/jam di helper
      // (paling banyak satu RPC per jam), dan gagal tidak pernah
      // mengganggu pengecekan status (helper menelan error
      // sendiri; pemanggilan ini setelah semua fail()).
      try { touchOwnActivity(); } catch (_) { /* abaikan */ }
    })();
    try {
      await activeCheckPromise;
    } finally {
      activeCheckPromise = null;
    }
  }

  function refreshActiveSession() {
    if (!navigator.onLine) return;
    checkActiveSession().catch((error) => console.warn('Pengecekan status akun gagal:', error));
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshActiveSession();
  });
  // S3: re-validate the profile immediately when connectivity returns,
  // so an offline-downgraded identity does not linger.
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('online', () => { refreshActiveSession(); });
  }
  window.setInterval(() => {
    if (document.visibilityState === 'visible') refreshActiveSession();
  }, 60000);

  // Wave 3.1 / S5 — shared password policy (web/password-policy.js).
  // Falls back to the old length-only check when the policy file has
  // not been loaded (yet); returns the first error message or ''.
  function checkPasswordPolicy(pass, email, en) {
    const pol = (window.__mkFeat && window.__mkFeat.passwordPolicy) || window.__mkPasswordPolicy;
    if (pol && typeof pol.validatePassword === 'function') {
      const res = pol.validatePassword(pass, { email, lang: en ? 'en' : 'id' });
      return res.ok ? '' : (res.errors[0] && res.errors[0].message) || '';
    }
    if (typeof pass !== 'string' || pass.length < 8 || pass.length > 128) {
      return en ? 'Password must be 8 to 128 characters.' : 'Kata sandi harus terdiri dari 8 sampai 128 karakter.';
    }
    return '';
  }

  async function executeAuthSubmit(submitMode, el, errEl) {
    const authUi = window.__mkAuthUi || {};
    const en = isAuthEn();
    const email = el.querySelector('#mkEmail').value.trim();
    el.querySelectorAll('input').forEach((inp) => inp.removeAttribute('aria-invalid'));
    if (submitMode === 'login') {
      const pass = el.querySelector('#mkPass').value;
      if (window.mkMotion) window.mkMotion.showBrandLoading('Masuk ke akunmu…', 'Memverifikasi email dan kata sandi', true);
      const { data, error } = await sb.auth.signInWithPassword({ email, password: pass });
      if (error) {
        if (window.mkMotion) window.mkMotion.hideBrandLoading();
        errEl.textContent = toUserErrorMessage(error, en ? 'en' : 'id');
        authUi.focusAuthErrorField(el, 'mkPass', true);
        return;
      }
      el.remove();
      activeLoginEl = null;
      finishLogin(data.session);
    } else if (submitMode === 'register') {
      const pass = el.querySelector('#mkPass').value;
      const passConfirm = el.querySelector('#mkPassConfirm').value;
      const policyError = checkPasswordPolicy(pass, email, en);
      if (policyError) {
        errEl.textContent = policyError;
        authUi.focusAuthErrorField(el, 'mkPass', false);
        return;
      }
      if (pass !== passConfirm) {
        errEl.textContent = en ? 'Password confirmation does not match.' : 'Konfirmasi kata sandi tidak cocok.';
        authUi.focusAuthErrorField(el, 'mkPassConfirm', true);
        return;
      }
      // Defect QA-3: kirim redirect konfirmasi secara eksplisit (lihat
      // signupEmailRedirectTo) — tanpa ini Supabase memakai Site URL
      // dashboard dan pengguna baru bisa mendarat di GitHub 404.
      const signupRedirectTo = signupEmailRedirectTo();
      if (window.mkMotion) window.mkMotion.showBrandLoading('Membuat akunmu…', 'Mendaftarkan akun ke server', true);
      const { data, error } = await sb.auth.signUp({
        email,
        password: pass,
        ...(signupRedirectTo ? { options: { emailRedirectTo: signupRedirectTo } } : {})
      });
      if (error) {
        if (window.mkMotion) window.mkMotion.hideBrandLoading();
        errEl.textContent = toUserErrorMessage(error, en ? 'en' : 'id');
        authUi.focusAuthErrorField(el, 'mkEmail', false);
        return;
      }
      // Langkah 8: pendaftaran selesai (anonim, hanya nama langkah).
      try { if (window.mkActivation) window.mkActivation.countActivationStep('signup_done'); } catch (_) { /* abaikan */ }
      if (data.session) {
        el.remove();
        activeLoginEl = null;
        finishLogin(data.session);
      } else {
        if (window.mkMotion) window.mkMotion.hideBrandLoading();
        errEl.style.color = '#10b981';
        errEl.textContent = en ? 'Account created! Check your email or try signing in.' : 'Pendaftaran berhasil! Cek email untuk konfirmasi atau coba masuk.';
      }
    } else if (submitMode === 'forgot') {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: authRedirectUrl() });
      if (error) {
        errEl.textContent = toUserErrorMessage(error, en ? 'en' : 'id');
        authUi.focusAuthErrorField(el, 'mkEmail', false);
        return;
      }
      errEl.style.color = '#10b981';
      errEl.textContent = en ? 'Password reset link sent to your email.' : 'Link reset berhasil dikirim ke email Anda.';
    }
  }

  let activeLoginEl = null;

  function showLogin(initialMode = 'login') {
    const authUi = window.__mkAuthUi || {};
    const theme = authUi.createAuthTheme();
    if (activeLoginEl) return;
    const el = document.createElement('div');
    activeLoginEl = el;
    el.classList.add('mk-auth-entry');
    if (theme.savedTheme) el.classList.add(theme.savedTheme);
    el.classList.toggle('dark', theme.isDark);
    el.style.cssText = 'position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:max(20px,var(--safe-area-inset-top,env(safe-area-inset-top,20px))) 16px max(24px,var(--safe-area-inset-bottom,env(safe-area-inset-bottom,24px)));font-family:Inter,system-ui,sans-serif;overflow-y:auto;background:radial-gradient(circle at top,var(--color-brand-light),transparent 70%),var(--mk-surface-canvas);';
    let mode = initialMode;
    let tourStep = 0;
    let isSubmitting = false;
    let lastEmail = '';

    const bindFormEvents = () => {
      const langToggle = el.querySelector('#mkAuthLangToggle');
      if (langToggle) {
        langToggle.onclick = () => {
          if (isSubmitting) return;
          const nextLang = isAuthEn() ? 'id' : 'en';
          try {
            // Lewat setLang supaya currentLang ikut berubah dan
            // kamus EN yang malas termuat sebelum dashboard tampil
            // (dulu hanya localStorage: UI sesudah login tetap ID).
            if (typeof setLang === 'function') setLang(nextLang);
            else localStorage.setItem('lang', nextLang);
          } catch (_) { /* ignore */ }
          renderForm();
        };
      }
      if (mode === 'tour' && typeof authUi.bindTourInteractiveDemos === 'function') {
        authUi.bindTourInteractiveDemos(el, tourStep, isAuthEn());
      }
      if (mode !== 'tour') authUi.bindPassControls(el, isAuthEn, 'mkPass');
      const next = el.querySelector('#mkTourNext');
      const back = el.querySelector('#mkTourBack');
      if (next) next.onclick = () => { tourStep = Math.min((authUi.authTourLength || 4) - 1, tourStep + 1); renderForm(); };
      if (back) back.onclick = () => { if (!isSubmitting && tourStep > 0) { tourStep -= 1; renderForm(); } };
      if (typeof el.querySelectorAll === 'function') {
        el.querySelectorAll('[data-tour-step]').forEach((pill) => {
          pill.onclick = () => {
            if (isSubmitting) return;
            const targetStep = Number(pill.dataset.tourStep);
            if (Number.isFinite(targetStep) && targetStep >= 0 && targetStep < (authUi.authTourLength || 4) && targetStep !== tourStep) {
              tourStep = targetStep;
              renderForm();
            }
          };
        });
      }
      const demoBtn = el.querySelector('#mkDemoBtn');
      if (demoBtn) {
        demoBtn.onclick = (ev) => {
          ev.preventDefault();
          if (isSubmitting || typeof window.startDemoMode !== 'function') return;
          // Langkah 8: klik demo dihitung SEBELUM mode demo
          // menyala; dari dalam demo tidak ada kiriman apa pun.
          try { if (window.mkActivation) window.mkActivation.countActivationStep('demo_start'); } catch (_) { /* abaikan */ }
          window.startDemoMode();
        };
      }
      [['#mkRegisterLink', 'tour'], ['#mkLoginLink', 'login'], ['#mkForgotLink', 'forgot'],
        ['#mkTourEmail', 'register'], ['#mkTourOptions', 'tour']].forEach(([sel, nextMode]) => {
        const node = el.querySelector(sel);
        if (node) {
          node.onclick = (ev) => {
            ev.preventDefault();
            if (isSubmitting) return;
            lastEmail = (el.querySelector('#mkEmail') || {}).value || lastEmail;
            if (sel === '#mkRegisterLink') tourStep = 0;
            if (sel === '#mkTourOptions') tourStep = authUi.authTourLength - 1;
            mode = nextMode;
            renderForm();
          };
        }
      });
      const gBtn = el.querySelector('#mkGoogleBtn');
      if (gBtn) {
        gBtn.onclick = async () => {
          if (isSubmitting) return;
          isSubmitting = true;
          const errEl = el.querySelector('#mkErr');
          if (errEl) { errEl.textContent = ''; errEl.style.color = '#ef4444'; }
          gBtn.disabled = true;
          gBtn.style.opacity = '0.7';
          try {
            const useNativeOAuth = typeof window.isNativeApp === 'function' && window.isNativeApp() &&
              typeof window.startNativeOAuth === 'function';
            if (window.mkMotion) window.mkMotion.showBrandLoading('Masuk dengan Google…',
              useNativeOAuth ? 'Membuka halaman Google' : 'Mengalihkan ke Google', true);
            const { error } = useNativeOAuth
              ? await window.startNativeOAuth(sb, 'google')
              : await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: authRedirectUrl() } });
            if (error) {
              if (window.mkMotion) window.mkMotion.hideBrandLoading();
              if (errEl) errEl.textContent = toUserErrorMessage(error, isAuthEn() ? 'en' : 'id');
            }
          } catch (oauthErr) {
            if (window.mkMotion) window.mkMotion.hideBrandLoading();
            if (errEl) errEl.textContent = toUserErrorMessage(oauthErr, isAuthEn() ? 'en' : 'id');
          } finally {
            isSubmitting = false;
            gBtn.disabled = false;
            gBtn.style.opacity = '';
          }
        };
      }
      const form = el.querySelector('#mkAuthForm');
      if (!form) return;
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (isSubmitting) return;
        isSubmitting = true;
        const errEl = el.querySelector('#mkErr');
        const btn = el.querySelector('#mkSubmitBtn');
        const label = btn.textContent;
        errEl.textContent = '';
        errEl.style.color = '#ef4444';
        btn.disabled = true;
        btn.setAttribute('aria-busy', 'true');
        btn.style.opacity = '0.7';
        btn.textContent = isAuthEn() ? 'Processing...' : 'Memproses...';
        try {
          await executeAuthSubmit(mode, el, errEl);
        } catch (error) {
          if (window.mkMotion) window.mkMotion.hideBrandLoading();
          errEl.textContent = toUserErrorMessage(error, isAuthEn() ? 'en' : 'id');
        } finally {
          isSubmitting = false;
          const cur = el.querySelector('#mkSubmitBtn');
          if (cur) { cur.disabled = false; cur.removeAttribute('aria-busy'); cur.style.opacity = ''; cur.textContent = label; }
        }
      };
    };

    let swipeStartX = null;
    let swipeStartY = null;
    if (typeof el.addEventListener === 'function') {
      el.addEventListener('touchstart', (ev) => {
        if (mode !== 'tour' || !ev.touches || !ev.touches[0]) return;
        swipeStartX = ev.touches[0].clientX;
        swipeStartY = ev.touches[0].clientY;
      }, { passive: true });
      el.addEventListener('touchend', (ev) => {
        if (mode !== 'tour' || swipeStartX === null || !ev.changedTouches || !ev.changedTouches[0]) return;
        const dx = ev.changedTouches[0].clientX - swipeStartX;
        const dy = ev.changedTouches[0].clientY - swipeStartY;
        swipeStartX = null;
        swipeStartY = null;
        if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.4 || isSubmitting) return;
        const maxStep = (authUi.authTourLength || 4) - 1;
        if (dx < 0 && tourStep < maxStep) { tourStep += 1; renderForm(); }
        else if (dx > 0 && tourStep > 0) { tourStep -= 1; renderForm(); }
      }, { passive: true });
      el.addEventListener('keydown', (ev) => {
        if (mode !== 'tour' || isSubmitting) return;
        const tag = ev.target && ev.target.tagName;
        if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
        const maxStep = (authUi.authTourLength || 4) - 1;
        if (ev.key === 'ArrowRight' && tourStep < maxStep) {
          ev.preventDefault();
          tourStep += 1;
          renderForm();
        } else if (ev.key === 'ArrowLeft' && tourStep > 0) {
          ev.preventDefault();
          tourStep -= 1;
          renderForm();
        }
      });
    }

    function renderForm() {
      const tour = mode === 'tour';
      const en = isAuthEn();
      const content = tour ? authUi.buildAuthTour(tourStep, theme, en) : authUi.buildAuthModeFields(mode, theme, lastEmail, en);
      const fieldsTag = tour ? 'div' : 'form';
      el.classList.toggle('mk-auth-tour-overlay', tour);
      el.scrollTop = 0;
      const markup = `
        <div class="${tour ? 'mk-auth-tour-card' : 'mk-auth-card'}" style="background:${theme.cardBg};padding:24px 22px;border-radius:28px;width:min(92vw,410px);box-shadow:0 25px 60px -15px rgba(15,23,42,${theme.isDark ? '0.65' : '0.18'});border:1px solid ${theme.inputBorder}">
          <div class="mk-auth-header-row">
            <div style="display:flex;align-items:center;gap:12px">
              <div style="width:42px;height:42px;border-radius:14px;background:linear-gradient(135deg,var(--color-brand,#4f46e5) 0%,var(--color-brand-accent,#6366f1) 100%);display:flex;align-items:center;justify-content:center;color:#fff;box-shadow:0 10px 24px -10px rgb(var(--color-brand-rgb,79 70 229)/0.6)">
                <i class="ph ph-wallet" aria-hidden="true" style="font-size:21px"></i>
              </div>
              <div>
                <h1 style="margin:0;font-size:18px;line-height:1.1;color:${theme.textMain};font-weight:800;letter-spacing:-0.02em">MyKeu<span style="color:var(--color-brand-ink,#4f46e5)">Guech</span></h1>
                <p style="margin:3px 0 0;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.12em;color:${theme.textMuted}">Personal Finance</p>
              </div>
            </div>
            <button type="button" id="mkAuthLangToggle" class="mk-tour-lang" aria-label="${en ? 'Switch language to Indonesian' : 'Ganti bahasa ke Inggris'}">${en ? 'EN | ID' : 'ID | EN'}</button>
          </div>
          <${fieldsTag} id="${tour ? 'mkAuthTour' : 'mkAuthForm'}" style="display:grid;gap:9px">
            ${content}
            <p id="mkErr" role="status" aria-live="polite" style="margin:2px 0 0;color:#ef4444;font-size:12px;min-height:1em;text-align:center"></p>
          </${fieldsTag}>
        </div>`;
      authUi.safeReplaceHtml(el, markup);
      bindFormEvents();
      el.querySelector(tour ? '#mkTourTitle' : '#mkEmail')?.focus({ preventScroll: true });
    }

    document.body.appendChild(el);
    if (document.body.classList) document.body.classList.add('mk-auth-open');
    renderForm();
    if (typeof window.hideNativeSplash === 'function') window.hideNativeSplash();
  }

  window.__mkCloseAuthEntry = function () {
    if (activeLoginEl) {
      activeLoginEl.remove();
      activeLoginEl = null;
    }
    if (document.body.classList) document.body.classList.remove('mk-auth-open');
  };

  window.__mkApplySessionIdentity = applySessionIdentity;

  window.__mkHandleNativeAuthSession = function (session) {
    window.__mkCloseAuthEntry();
    finishLogin(session);
  };

  // Wave 3.1 / S3 — test/diagnostic surface for the login/profile flow.
  window.__mkAuthTest = {
    finishLogin,
    checkActiveSession,
    readCachedProfile,
    saveCachedProfile,
    signupEmailRedirectTo,
    PROFILE_CACHE_TTL_MS
  };

  /* ============================================================
     K3 — LOGOUT GUARD: never purge an unsynced offline queue.
     The queue lives in IndexedDB ('mykeuangan_offline_db') with a
     localStorage mirror ('mk_offline_tx_queue_v1'). Queue readers
     here are defensive: the K2 encrypted-queue APIs
     (__mkFeat.getOfflineQueueSummary / exportOfflineQueuePlaintext /
     clearPinDataKey) are used when present, otherwise the legacy
     readers below are used. NOTE: ui-feat-offline.js does NOT expose
     getOfflineQueueItems() on window, so the IndexedDB read goes
     through the exposed __mkFeat.openOfflineDb() instead.
     ============================================================ */
  const OFFLINE_IDB_NAME = 'mykeuangan_offline_db';
  const OFFLINE_QUEUE_STORE_FALLBACK = 'pending_transactions';

  function swalPopupClass() {
    return typeof window.getSwalClass === 'function' ? window.getSwalClass() : '';
  }

  function confirmNative(message) {
    try { return window.confirm(message); } catch (_) { return false; }
  }

  async function readOfflineQueueItems() {
    const feat = window.__mkFeat || {};
    if (typeof feat.getOwnedOfflineQueueItems==='function') return feat.getOwnedOfflineQueueItems();
    let idbItems = [];
    try {
      if (typeof feat.openOfflineDb === 'function' && 'indexedDB' in window) {
        const db = await feat.openOfflineDb();
        if (db) {
          const snapshotStore = feat.IDB_SNAPSHOT_STORE || 'offline_snapshot';
          const storeNames = Array.from(db.objectStoreNames || []);
          const storeName = storeNames.find((name) => name === OFFLINE_QUEUE_STORE_FALLBACK)
            || storeNames.find((name) => name !== snapshotStore)
            || OFFLINE_QUEUE_STORE_FALLBACK;
          idbItems = await new Promise((resolve) => {
            try {
              const tx = db.transaction(storeName, 'readonly');
              const req = tx.objectStore(storeName).getAll();
              req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
              req.onerror = () => resolve([]);
            } catch (_) { resolve([]); }
          });
        }
      }
    } catch (_) { /* fall through to the localStorage mirror */ }
    let localItems = [];
    try {
      localItems = typeof feat.readLocalQueue === 'function' ? feat.readLocalQueue() : [];
    } catch (_) { localItems = []; }
    if (!Array.isArray(localItems)) localItems = [];
    if (!idbItems.length) return localItems;
    const seen = new Set(idbItems.map((x) => x && x.localId));
    localItems.forEach((x) => { if (x && !seen.has(x.localId)) idbItems.push(x); });
    return idbItems;
  }

  function summarizeOfflineQueue(items) {
    const list = Array.isArray(items) ? items : [];
    const failed = list.filter((x) => x && x.failed).length;
    return { items: list, pending: list.length - failed, failed, total: list.length };
  }

  async function getOfflineQueueStatus() {
    const feat = window.__mkFeat || {};
    if (typeof feat.getOwnedOfflineQueueItems==='function') return summarizeOfflineQueue(await feat.getOwnedOfflineQueueItems());
    if (typeof feat.getOfflineQueueSummary === 'function') {
      try {
        const summary = await feat.getOfflineQueueSummary();
        if (summary && typeof summary === 'object'
          && (typeof summary.total === 'number' || typeof summary.pending === 'number')) {
          const pending = Math.max(0, Number(summary.pending) || 0);
          const failed = Math.max(0, Number(summary.failed) || 0);
          const total = typeof summary.total === 'number' ? Math.max(0, summary.total) : pending + failed;
          return { pending, failed, total, items: await readOfflineQueueItems() };
        }
      } catch (_) { /* fall through to the raw queue */ }
    }
    return summarizeOfflineQueue(await readOfflineQueueItems());
  }

  async function getOfflineQueueExportItems() {
    const feat = window.__mkFeat || {};
    if (typeof feat.exportOfflineQueuePlaintext === 'function') {
      try {
        const items = await feat.exportOfflineQueuePlaintext();
        if (Array.isArray(items)) return items;
        // A locked queue cannot be exported as plaintext. Keep it intact.
        if (typeof feat.getOwnedOfflineQueueItems==='function') throw new Error('Buka PIN untuk ekspor antrean.');
      } catch (err) {
        if (typeof feat.getOwnedOfflineQueueItems==='function') throw err;
      }
    }
    return readOfflineQueueItems();
  }

  function downloadOfflineQueueExport(items) {
    const payload = {
      exportedAt: new Date().toISOString(),
      user: window.sessionUser || '',
      items: Array.isArray(items) ? items : []
    };
    const json = JSON.stringify(payload, null, 2);
    // Gelombang 5.3 (Q10): nama file memakai tanggal lokal bersama,
    // bukan toISOString() (UTC, geser hari di WIB sebelum 07:00).
    const today = localToday();
    const filename = 'MyKeuGuech_OfflineQueue_Emergency_' + today + '.json';
    if (typeof window.saveOrShareFile === 'function') {
      window.saveOrShareFile(json, filename, 'application/json;charset=utf-8');
      return;
    }
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Emergency export, then ask once more before logout deletes the queue.
  // Returns true only when the user confirms logout after the export.
  async function confirmEmergencyExportAndLogout() {
    const en = isAuthEn();
    let items = [];
    try {
      items = await getOfflineQueueExportItems();
      downloadOfflineQueueExport(items);
    } catch (err) {
      console.warn('Gagal membuat ekspor darurat antrean offline:', err);
      if (typeof Swal !== 'undefined') {
        await Swal.fire({
          icon: 'error',
          title: en ? 'Export Failed' : 'Ekspor Gagal',
          text: en ? 'Could not create the emergency export. Logout was cancelled; nothing was deleted.' : 'Ekspor darurat gagal dibuat. Logout dibatalkan; tidak ada data yang dihapus.',
          customClass: { popup: swalPopupClass() }
        });
      }
      return false;
    }
    if (typeof Swal === 'undefined') {
      return confirmNative(en
        ? 'Emergency export downloaded. Continue logging out and keep the local queue for this account?'
        : 'Ekspor darurat sudah diunduh. Lanjutkan logout dan simpan antrean lokal untuk akun ini?');
    }
    const res = await Swal.fire({
      icon: 'question',
      title: en ? 'Export created' : 'Ekspor dibuat',
      text: en
        ? 'The emergency export was downloaded. Continue logging out and keep the local queue for this account?'
        : 'Ekspor darurat sudah diunduh. Lanjutkan logout dan simpan antrean lokal untuk akun ini?',
      showCancelButton: true,
      confirmButtonText: en ? 'Log Out & Keep Queue' : 'Logout & Simpan Antrean',
      cancelButtonText: en ? 'Cancel' : 'Batal',
      customClass: { popup: swalPopupClass() }
    });
    return !!res.isConfirmed;
  }

  // Shown when items remain after "Sync Now". Returns true when logout may proceed.
  async function handleRemainingQueueAfterSync(status) {
    const en = isAuthEn();
    // Gelombang 4: alasan gagal mentah (lastError) TIDAK ditampilkan ke
    // pengguna — detailnya tetap di console lewat pemanggil. Dialog hanya
    // menyebut jumlah antrean yang belum tersinkronisasi.
    if (typeof Swal === 'undefined') {
      return confirmNative(en
        ? `Sync did not finish: ${status.total} transaction(s) still unsynced. Logging out will keep them for this account. Continue?`
        : `Sinkronisasi belum selesai: ${status.total} transaksi masih belum tersinkronisasi. Logout akan mempertahankannya untuk akun ini. Lanjutkan?`);
    }
    const res = await Swal.fire({
      icon: 'warning',
      title: en ? `${status.total} transaction(s) still unsynced` : `${status.total} transaksi masih belum tersinkronisasi`,
      text: (en ? `Sync did not finish (${status.pending} pending, ${status.failed} failed). ` : `Sinkronisasi belum selesai (${status.pending} menunggu, ${status.failed} gagal). `)

        + (en ? 'Remaining items will be kept for this account.' : 'Item yang tersisa tetap disimpan untuk akun ini.'),
      showCancelButton: true,
      showDenyButton: true,
      confirmButtonText: en ? 'Emergency Export' : 'Ekspor Darurat',
      denyButtonText: en ? 'Discard Failed & Log Out' : 'Buang Item Gagal & Lanjutkan Logout',
      cancelButtonText: en ? 'Cancel' : 'Batal',
      customClass: { popup: swalPopupClass() }
    });
    if (res.isConfirmed) return confirmEmergencyExportAndLogout();
    if (res.isDenied) {
      // Discard ONLY failed items — pending items are never discarded here.
      if (status.failed > 0 && typeof window.discardFailedOfflineItems === 'function') {
        try { await window.discardFailedOfflineItems(); } catch (_) { /* purge below still needs consent, which was given */ }
      }
      return true;
    }
    return false;
  }

  // Returns true when logout may proceed, false when it must be cancelled.
  // Never deletes anything itself — it only reads the queue and asks the user.
  async function guardOfflineQueueBeforeLogout() {
    const status = await getOfflineQueueStatus();
    if (!status.total) return true;
    const en = isAuthEn();
    if (typeof Swal === 'undefined') {
      return confirmNative(en
        ? `You have ${status.total} unsynced offline transaction(s) (${status.pending} pending, ${status.failed} failed). Logging out will keep them for this account. Continue logging out?`
        : `Ada ${status.total} transaksi offline yang belum tersinkronisasi (${status.pending} menunggu, ${status.failed} gagal). Logout akan mempertahankannya untuk akun ini. Lanjutkan logout?`);
    }
    const res = await Swal.fire({
      icon: 'warning',
      title: en ? `${status.total} unsynced offline transaction(s)` : `${status.total} transaksi offline belum tersinkronisasi`,
      text: en
        ? 'Logging out will preserve these offline transactions for this account. Sync them now, export them first, or cancel.'
        : 'Logout akan mempertahankan transaksi offline ini untuk akun ini. Sinkronkan sekarang, ekspor dulu, atau batalkan.',
      showCancelButton: true,
      showDenyButton: true,
      confirmButtonText: en ? 'Sync Now' : 'Sinkronkan Sekarang',
      denyButtonText: en ? 'Emergency Export' : 'Ekspor Darurat',
      cancelButtonText: en ? 'Cancel' : 'Batal',
      customClass: { popup: swalPopupClass() }
    });
    if (res.isDenied) return confirmEmergencyExportAndLogout();
    if (!res.isConfirmed) return false;
    try {
      if (typeof window.flushOfflineQueue === 'function') await window.flushOfflineQueue(false);
    } catch (_) { /* re-check below decides */ }
    const after = await getOfflineQueueStatus();
    if (!after.total) return true;
    return handleRemainingQueueAfterSync(after);
  }

  async function purgeDeletedAccountLocalData(deletingUid) {
    try { localStorage.removeItem('mk_last_user_id'); } catch (_) { /* ignore */ }
    try { localStorage.removeItem('mk_widget_show_balance'); localStorage.removeItem('mk_widget_theme'); } catch (_) { /* ignore */ }
    if (deletingUid) {
      const encUid = encodeURIComponent(deletingUid);
      try {
        for (let i = localStorage.length - 1; i >= 0; i -= 1) {
          const k = localStorage.key(i);
          if (typeof k !== 'string') continue;
          if (k === 'mk_offline_pin_archive_v2:' + encUid
            || k.startsWith('mk_offline_pin_archive_v2:' + encUid + ':')
            || k.startsWith('mk_offline_pin_retired_v2:' + encUid + ':')
            || k === 'mk_offline_pin_disabled_v2:' + encUid
            || k === 'mk_offline_tx_journal_v1_' + encUid
            || k === 'mk_due_soon_dismissed:' + encUid
            || k === 'mk_bill_pattern_dismissed:' + encUid
            || k === (window.MK_LOCAL_NOTIFICATIONS || {}).dueSoonEnabledKey + ':' + encUid
            || k === (window.MK_LOCAL_NOTIFICATIONS || {}).dueSoonSigKey + ':' + encUid
            || k === 'mk_offline_tx_tombstones_v1_' + encUid) {
            localStorage.removeItem(k);
          }
        }
      } catch (_) { /* ignore */ }
      try {
        const rawQueue = localStorage.getItem('mk_offline_tx_queue_v1');
        if (rawQueue) {
          const parsed = JSON.parse(rawQueue);
          if (Array.isArray(parsed)) {
            const kept = parsed.filter((it) => it && it.ownerId !== deletingUid);
            if (kept.length) localStorage.setItem('mk_offline_tx_queue_v1', JSON.stringify(kept));
            else localStorage.removeItem('mk_offline_tx_queue_v1');
          }
        }
      } catch (_) { /* ignore */ }
    }
    try {
      const feat = window.__mkFeat || {};
      if (typeof feat.openOfflineDb === 'function') {
        const db = await feat.openOfflineDb();
        if (db && typeof db.transaction === 'function') {
          const storeNames = Array.from(db.objectStoreNames || []);
          if (deletingUid && storeNames.includes('pending_transactions')) {
            await new Promise((resolve) => {
              try {
                const tx = db.transaction('pending_transactions', 'readwrite');
                const store = tx.objectStore('pending_transactions');
                const req = store.getAll();
                req.onsuccess = () => {
                  const rows = Array.isArray(req.result) ? req.result : [];
                  rows.forEach((row) => {
                    if (row && row.ownerId === deletingUid && row.localId != null) store.delete(row.localId);
                  });
                  resolve();
                };
                req.onerror = () => resolve();
              } catch (_) { resolve(); }
            });
          }
          if (deletingUid !== window.__mkAuthUserId) return;
          if (storeNames.includes('pin_lock_state')) {
            await new Promise((resolve) => {
              try {
                const tx = db.transaction('pin_lock_state', 'readwrite');
                const store = tx.objectStore('pin_lock_state');
                if (typeof store.clear === 'function') {
                  const req = store.clear();
                  req.onsuccess = () => resolve();
                  req.onerror = () => resolve();
                } else {
                  const req = store.getAll();
                  req.onsuccess = () => {
                    const rows = Array.isArray(req.result) ? req.result : [];
                    rows.forEach((row) => {
                      if (row && row.key != null) store.delete(row.key);
                    });
                    resolve();
                  };
                  req.onerror = () => resolve();
                }
              } catch (_) { resolve(); }
            });
          }
        }
      }
    } catch (_) { /* best-effort cleanup */ }
  }

  // Gelombang 8: hasil "Keluar dari semua perangkat" dibawa melewati
  // reload lewat sessionStorage lalu diumumkan di layar login, supaya
  // pengguna tahu bila sesi di perangkat lain BELUM terputus.
  const LOGOUT_ALL_RESULT_KEY = 'mk_logout_all_result';

  // Gelombang 8: Pengaturan > Akun & Keamanan. signOut global mencabut
  // semua refresh token akun ini di server (HP hilang ikut keluar
  // begitu access token-nya habis, paling lama 1 jam). Data lokal
  // perangkat ini dibersihkan lewat jalur logout biasa.
  window.logoutAllDevices = async function () {
    await ensureAuthDict();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      await Swal.fire({ icon: 'warning', title: authT('security.logout_all_offline_title'), text: authT('security.logout_all_offline_text'), customClass: { popup: swalPopupClass() } });
      return false;
    }
    const res = await Swal.fire({
      icon: 'warning',
      title: authT('security.logout_all_title'),
      text: authT('security.logout_all_confirm'),
      showCancelButton: true,
      focusCancel: true,
      confirmButtonText: authT('security.logout_all_yes'),
      cancelButtonText: authT('btn.batal'),
      customClass: { popup: swalPopupClass() }
    });
    if (!res || !res.isConfirmed) return false;
    await window.logout({ scope: 'global' });
    return true;
  };

  // Gelombang 8: daftar periksa HP hilang. Tiap langkah membuka bagian
  // yang sudah ada (ganti password, bot Telegram) lewat data-action.
  window.openLostPhoneChecklist = async function () {
    await ensureAuthDict();
    const step = (n, titleKey, textKey, action) => `
      <li class="flex gap-2.5 py-2 border-t border-slate-200 dark:border-slate-700">
        <span class="w-6 h-6 rounded-full bg-brand/10 text-brand dark:text-brand-ink font-bold text-xs flex items-center justify-center shrink-0">${n}</span>
        <span class="flex-1 min-w-0">
          <span class="block font-bold text-slate-800 dark:text-white">${authT(titleKey)}</span>
          <span class="block text-xs text-slate-600 dark:text-slate-300 leading-relaxed mt-0.5">${authT(textKey)}</span>
          ${action}
        </span>
      </li>`;
    const btn = (actionName, labelKey) => `<button type="button" data-action="swalClose|${actionName}" class="mt-1.5 min-h-11 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200">${authT(labelKey)}</button>`;
    const html = `
      <div class="text-left text-sm space-y-2">
        <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">${authT('security.lost_phone_intro')}</p>
        <ol class="list-none">
          ${step(1, 'security.lost_phone_password', 'security.lost_phone_password_text', btn('changeOwnPassword', 'security.lost_phone_password_btn'))}
          ${step(2, 'security.lost_phone_telegram', 'security.lost_phone_telegram_text', btn('openTelegramPairingModal', 'security.lost_phone_telegram_btn'))}
          ${step(3, 'security.lost_phone_passkey', 'security.lost_phone_passkey_text', `<a href="https://passwords.google.com/" target="_blank" rel="noopener noreferrer" class="inline-flex mt-1.5 min-h-11 items-center text-xs font-bold text-brand dark:text-brand-ink underline">${authT('security.lost_phone_passkey_link')}</a>`)}
          ${step(4, 'security.lost_phone_logout_all', 'security.lost_phone_logout_all_text', btn('logoutAllDevices', 'security.logout_all'))}
        </ol>
        <p class="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">${authT('security.lost_phone_local_note')}</p>
      </div>`;
    await Swal.fire({
      title: authT('security.lost_phone_title'),
      html,
      confirmButtonText: authT('btn.tutup'),
      customClass: { popup: swalPopupClass() }
    });
  };

  async function announceLogoutAllResult() {
    let result = '';
    try {
      result = sessionStorage.getItem(LOGOUT_ALL_RESULT_KEY) || '';
      if (result) sessionStorage.removeItem(LOGOUT_ALL_RESULT_KEY);
    } catch (_) { return; }
    if (result !== 'ok' && result !== 'failed') return;
    await ensureAuthDict();
    await Swal.fire({
      icon: result === 'ok' ? 'success' : 'warning',
      title: authT(result === 'ok' ? 'security.logout_all_done_title' : 'security.logout_all_failed_title'),
      text: authT(result === 'ok' ? 'security.logout_all_done_text' : 'security.logout_all_failed_text'),
      customClass: { popup: swalPopupClass() }
    });
  }

  // K3: logout(opts) with opts = { force: false, purgeDeletedAccount: false }.
  // force: true skips the offline-queue guard and runs the legacy purge as-is.
  // Use it only after the server account is already gone (e.g. from
  // deleteOwnAccountFlow after api_deleteOwnAccount succeeds), where the
  // queue can never sync again. Normal logouts must go through the guard.
  window.logout = async function (opts) {
    window.stopLocalRevision?.();
    if (window.__mkDemoMode && typeof window.exitDemoMode === 'function') {
      await window.exitDemoMode('login');
      return;
    }
    const force = !!(opts && opts.force);
    const purgeDeleted = !!(opts && opts.purgeDeletedAccount);
    // Gelombang 8: logout biasa hanya menutup sesi perangkat ini
    // (supabase-js 2.x memakai scope 'global' bila tidak diisi, yang
    // diam-diam ikut mengeluarkan semua perangkat lain). Semua perangkat
    // hanya lewat logoutAllDevices (opts.scope = 'global').
    const scopeGlobal = !!(opts && opts.scope === 'global');
    let logoutAllResult = '';
    const deletingUid = window.__mkAuthUserId || (purgeDeleted ? '' : localStorage.getItem('mk_last_user_id') || '');
    if (purgeDeleted && !deletingUid) return;
    // Logout force (sesudah hapus akun) melewati pemeriksaan
    // antrean offline — labelnya tidak boleh mengklaim tahap
    // yang tidak jalan (temuan ringan penantang PR #94).
    if (window.mkMotion) window.mkMotion.showBrandLoading(
      force ? 'Keluar dari akun…' : 'Mengganti akun…',
      force ? (purgeDeleted ? 'Membersihkan data akun terhapus' : 'Mengamankan sesi dan data lokal')
        : 'Memeriksa antrean offline', true);
    if (!force) {
      let mayProceed = false;
      try {
        mayProceed = await guardOfflineQueueBeforeLogout();
      } catch (err) {
        // Fail closed: never purge when the queue state is unknown.
        console.warn('Pemeriksaan antrean offline sebelum logout gagal:', err);
        mayProceed = false;
      }
      if (!mayProceed) {
        if (window.mkMotion) window.mkMotion.hideBrandLoading();
        return;
      }
    }
    // Label purge tidak boleh tertimpa sinkron oleh langkah
    // "Mengamankan…" sebelum purge benar-benar jalan.
    if (window.mkMotion) window.mkMotion.stepBrandLoading(
      purgeDeleted ? 'Membersihkan data akun terhapus' : 'Mengamankan sesi dan data lokal');
    if (purgeDeleted) {
      if (deletingUid !== window.__mkAuthUserId) return;
      // Best-effort: purge yang melempar tidak boleh membuat
      // logout macet dengan kartu loading nyangkut — sesi tetap
      // ditutup dan halaman dimuat ulang di bawah.
      try {
        await purgeDeletedAccountLocalData(deletingUid);
      } catch (_) { console.warn('Purge data akun terhapus gagal; lanjut menutup sesi.'); }
    } else {
      try {
        archiveQueuePin(deletingUid);
      } catch (error) {
        if (window.mkMotion) window.mkMotion.hideBrandLoading();
        await showAuthNotice('Pemulihan Antrean', 'Kunci pemulihan belum tersimpan. Logout dibatalkan agar data tetap dapat dibuka.');
        return;
      }
      // K8/I2 (G7): salinan revisi terenkripsi milik akun ini ikut
      // dibersihkan. Hanya pemilik sesi aktif (dicek di dalam fungsi).
      try {
        const clearRevisions = window.__mkFeat && window.__mkFeat.clearOwnerRevisions;
        if (typeof clearRevisions === 'function' && deletingUid && deletingUid === window.__mkAuthUserId) {
          await clearRevisions(deletingUid);
        }
      } catch (_) { /* best-effort: logout tetap jalan */ }
    }
    if (purgeDeleted && deletingUid !== window.__mkAuthUserId) return;
    try {
      if (typeof window.pushWidgetSnapshot === 'function') {
        await window.pushWidgetSnapshot({ force: true, masked: true });
      }
    } catch (_) { /* widget best-effort, logout tetap jalan */ }
    if (purgeDeleted && deletingUid !== window.__mkAuthUserId) return;
    if (window.__mkAuthUserId !== '') clearDueSchedule(window.__mkAuthUserId);
    window.__mkAuthUserId='';
    if (window.mkMotion) window.mkMotion.stepBrandLoading('Menutup sesi di server');
    try {
      const res = await sb.auth.signOut({ scope: scopeGlobal ? 'global' : 'local' });
      if (scopeGlobal) logoutAllResult = res && res.error ? 'failed' : 'ok';
    } catch (_) {
      /* ignore signOut errors after account deletion or offline */
      if (scopeGlobal) logoutAllResult = 'failed';
    }
    // T4 — fail-closed untuk token lokal: bila signOut() ke server gagal
    // (offline / server error), sesi di perangkat ini tetap harus mati.
    // signOut({ scope: 'local' }) menghapus sesi lokal tanpa round-trip
    // server; sapuan kunci di bawah menutup celah bila penyimpanan memakai
    // kunci kustom — kunci token Supabase (`sb-<ref>-auth-token`) TIDAK ada
    // di LOGOUT_STORAGE_KEYS, jadi tanpa sapuan ini token lama bisa
    // dipakai bootAuth untuk masuk otomatis setelah reload.
    try {
      if (sb.auth && typeof sb.auth.signOut === 'function') await sb.auth.signOut({ scope: 'local' });
    } catch (_) { /* ignore: sapuan kunci di bawah tetap berjalan */ }
    if (window.mkMotion) window.mkMotion.stepBrandLoading('Membersihkan data lokal');
    try {
      for (let i = localStorage.length - 1; i >= 0; i -= 1) {
        const key = localStorage.key(i);
        if (typeof key === 'string' && /^sb-[^-]+-auth-token/.test(key)) localStorage.removeItem(key);
      }
    } catch (_) { /* ignore */ }
    LOGOUT_STORAGE_KEYS.forEach((k) => {
      try { localStorage.removeItem(k); } catch (_) { /* ignore */ }
    });
    // C2/S2 (penantang PR #89): pilihan blokir screenshot + PIN/
    // biometrik akun lama baru saja dihapus di atas — selaraskan
    // FLAG_SECURE sekarang juga, jangan biarkan flag akun lama
    // bertahan di layar login/akun berikutnya sampai restart atau
    // Pengaturan dibuka. Best-effort: kegagalan plugin tidak boleh
    // menggagalkan logout (reload di bawah tetap menyelaraskan).
    try {
      if (typeof window.applyScreenPrivacy === 'function') {
        await window.applyScreenPrivacy();
      }
    } catch (_) { /* ignore: logout tetap jalan */ }
    try {
      sessionStorage.removeItem('mk_pin_unlocked');
      sessionStorage.removeItem('mk_last_market_refresh_ts');
    } catch (_) { /* ignore */ }
    try {
      const feat = window.__mkFeat || {};
      if (typeof feat.clearPinDataKey === 'function') await feat.clearPinDataKey();
    } catch (_) { /* ignore */ }
    // v3.20.30 (B1): KEK sesi di memori ikut dihapus saat logout.
    try {
      const feat = window.__mkFeat || {};
      if (typeof feat.clearPinSessionKey === 'function') feat.clearPinSessionKey();
    } catch (_) { /* ignore */ }
    // Clear only disposable snapshots. Queue journals, tombstones, legacy
    // rows and wrapped recovery keys are retained across logout.
    try {
      const clearSnap=window.clearOfflineSnapshot || window.__mkFeat?.clearOfflineSnapshot;
      if (typeof clearSnap==='function') await clearSnap();
    } catch (_) { /* snapshot remains owner-checked */ }
    if ('caches' in window) {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.filter(key=>/^mykeuangan-[0-9a-f]{12}$/.test(key)).map(key=>caches.delete(key)));
      } catch (cacheErr) {
        console.warn('Gagal membersihkan cache logout:', cacheErr);
      }
    }
    if (logoutAllResult) {
      try { sessionStorage.setItem(LOGOUT_ALL_RESULT_KEY, logoutAllResult); } catch (_) { /* pengumuman hasil best-effort */ }
    }
    location.reload();
  };

  core.bootAuth = function () {
    const authUi = window.__mkAuthUi || {};
    if (sb.auth && typeof sb.auth.onAuthStateChange === 'function') {
      sb.auth.onAuthStateChange((event,session) => {
        if (event==='SIGNED_OUT' || (window.__mkAuthUserId && session?.user?.id && session.user.id!==window.__mkAuthUserId)) {
          window.stopLocalRevision?.();
          const wasActive=Boolean(window.__mkAuthUserId);
          if (wasActive && window.mkMotion) window.mkMotion.showBrandLoading('Mengganti akun…', 'Memuat sesi baru', true);
          if (window.__mkAuthUserId !== '') clearDueSchedule(window.__mkAuthUserId);
          window.__mkAuthUserId='';
          if (wasActive) setTimeout(()=>location.reload(),0);
        }
        if (event === 'PASSWORD_RECOVERY' && typeof authUi.showPasswordRecoveryModal === 'function') {
          authUi.showPasswordRecoveryModal(sb, isAuthEn, showAuthNotice);
        }
      });
    }
    const start = async () => {
      const feat = window.__mkFeat || {};
      setTimeout(() => { announceLogoutAllResult().catch(() => {}); }, 0);
      // v3.20.30 (B1): sesi terikat PIN tidak bisa dibaca dari storage
      // sebelum PIN dimasukkan (adapter mengembalikan null) — jadi
      // getSession() di bawah akan kosong walau pengguna sebenarnya
      // masih login. Dahulukan prompt PIN bila ada envelope sesi
      // terikat + hash PIN; pemulihan sesi lewat setSession().
      // Hash hilang + envelope ada = pemulihan lewat password: alur
      // normal di bawah (showLogin) yang menanganinya.
      try {
        const ps = (feat && feat.pinSession) || feat;
        if (typeof ps.hasPinBoundSession === 'function' && ps.hasPinBoundSession()
          && typeof ps.restorePinBoundSession === 'function'
          && typeof feat.verifyAppPinIfEnabled === 'function'
          && localStorage.getItem('mk_app_pin_hash')) {
          const unlocked = await feat.verifyAppPinIfEnabled();
          if (unlocked) {
            const restored = await ps.restorePinBoundSession();
            if (restored && restored.session) { finishLogin(restored.session); return; }
            // Gagal pulih (mis. token kedaluwarsa + offline): jatuh ke
            // layar login — pengguna masuk dengan password akun.
          }
          showLogin();
          return;
        }
      } catch (_) { /* abaikan: lanjut ke alur normal di bawah */ }
      try {
        const { data, error } = await sb.auth.getSession();
        fail(error);
        if (data && data.session) {
          await finishLogin(data.session);
        } else {
          let initialGuestMode = 'tour';
          try {
            const flag = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('mk_post_demo_auth') : '';
            if (flag === 'login' || flag === 'register') {
              initialGuestMode = flag;
              sessionStorage.removeItem('mk_post_demo_auth');
            }
          } catch (_) { /* ignore */ }
          showLogin(initialGuestMode);
        }
      } catch (error) {
        await showAuthNotice('Gagal Memulihkan Sesi', 'Sesi belum dapat dipulihkan. Coba masuk kembali ketika jaringan tersedia.');
        showLogin();
      }
    };
    let started = false;
    const runStart = () => {
      if (started) return;
      started = true;
      return start();
    };
    const waitingForDefer = document.readyState === 'interactive'
      && typeof document.addEventListener === 'function'
      && !(window.__mkFeat && window.__mkFeat.pinSession);
    if (document.readyState === 'loading' || waitingForDefer) {
      document.addEventListener('DOMContentLoaded', runStart, { once: true });
    } else {
      runStart();
    }
  };
})();
