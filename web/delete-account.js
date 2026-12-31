// Skrip halaman web/delete-account.html (dipindah dari skrip inline,
// Gelombang 8) supaya halaman bisa memakai CSP script-src 'self'.
(function () {
  var cfg = window.APP_CONFIG || window.__MYKEU_CONFIG__ || {};
  var sbUrl = cfg.SUPABASE_URL || cfg.supabaseUrl || '';
  // Kunci publishable (format baru, web/config.js produksi) diutamakan;
  // anon legacy tetap diterima seperti web/supabase-core.js.
  var sbAnonKey = cfg.SUPABASE_PUBLISHABLE_KEY || cfg.SUPABASE_ANON_KEY || cfg.supabaseAnonKey || '';
  var statusEl = document.getElementById('delStatus');
  var form = document.getElementById('delForm');
  var btn = document.getElementById('delSubmitBtn');
  var sessionBanner = document.getElementById('sessionBanner');
  var activeEmail = document.getElementById('activeEmail');
  var emailFields = document.getElementById('emailFields');
  if (!window.supabase || !sbUrl || !sbAnonKey) {
    statusEl.textContent = 'Konfigurasi Supabase belum dimuat.';
    statusEl.className = 'status err';
    btn.disabled = true;
    return;
  }
  // Sesi halaman ini terpisah dari sesi aplikasi (kunci + sessionStorage
  // sendiri): login, signOut, atau hapus di sini tidak menimpa sesi
  // aplikasi di localStorage yang terikat PIN, dan sesi halaman hilang
  // saat tab ditutup.
  var sb = window.supabase.createClient(sbUrl, sbAnonKey, {
    auth: { storageKey: 'mk-delete-page-auth', storage: window.sessionStorage, persistSession: true }
  });
  var hasActiveSession = false;

  // Gelombang 7c Item 3 (lanjut di halaman standalone) — hapus akun
  // untuk akun Google-only. Alur yang SAMA seperti di aplikasi
  // (web/ui-feat-account.js): akun Google-only tidak punya password,
  // jadi bukti penggantinya adalah access token sesi yang baru
  // diterbitkan lewat login ulang Google. Server memeriksa klaim
  // `amr` (entri oauth) DAN `iat` ≤ 10 menit — lihat
  // supabase/functions/delete-account/index.ts. Klien hanya
  // memutuskan JALUR mana yang dipakai; server yang memutuskan
  // boleh/tidak. Akun ber-password tidak berubah sedikit pun.
  var DELETE_ACCOUNT_GOOGLE_PENDING_KEY = 'mk_delete_account_google_pending_v1';
  var GOOGLE_REAUTH_FRESH_MS = 10 * 60 * 1000;
  var deleteMode = 'password'; // 'password' | 'google-fresh' | 'google-reauth'
  var passFields = document.getElementById('passFields');
  var delPassInput = document.getElementById('delPass');
  var googleNote = document.getElementById('googleNote');
  var googleLoginBox = document.getElementById('googleLoginBox');
  var googleLoginBtn = document.getElementById('googleLoginBtn');

  function submitLabel() {
    return deleteMode === 'google-reauth' ? 'Lanjutkan dengan Google' : 'Hapus Akun Saya Secara Permanen';
  }

  // Daftar provider dari app_metadata (ditulis server GoTrue —
  // tidak bisa diubah pengguna). Fallback ke `provider` tunggal
  // bila array `providers` tidak ada. Sama seperti
  // authProvidersOf di web/ui-feat-account.js.
  function authProvidersOf(user) {
    if (!user || typeof user !== 'object') return [];
    var meta = user.app_metadata;
    if (!meta || typeof meta !== 'object') return [];
    if (Array.isArray(meta.providers)) return meta.providers.filter(function (p) { return typeof p === 'string'; });
    if (typeof meta.provider === 'string' && meta.provider) return [meta.provider];
    return [];
  }

  function isGoogleOnlyAccount(user) {
    var providers = authProvidersOf(user);
    return providers.length === 1 && providers[0] === 'google';
  }

  // Dekode payload JWT (base64url) — hanya untuk cek kesegaran
  // LOKAL (UX: perlu login ulang Google atau tidak). Keputusan
  // akhir di server.
  function decodeJwtPayloadLocal(token) {
    try {
      var parts = String(token || '').split('.');
      if (parts.length !== 3 || !parts[1]) return null;
      var b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      var padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
      var bin = atob(padded);
      var bytes = Uint8Array.from(bin, function (c) { return c.charCodeAt(0); });
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch (_) { return null; }
  }

  // true bila access token ini diterbitkan lewat login Google
  // < 10 menit lalu (entri amr `oauth`). Refresh token TIDAK
  // menggeser amr, jadi token hasil refresh sesi lama tetap basi
  // di sini — sama seperti pemeriksaan server.
  function isFreshGoogleSessionToken(accessToken) {
    var claims = decodeJwtPayloadLocal(accessToken);
    if (!claims || typeof claims !== 'object') return false;
    var nowSec = Math.floor(Date.now() / 1000);
    var amr = Array.isArray(claims.amr) ? claims.amr : [];
    var entry = null;
    for (var i = 0; i < amr.length; i++) {
      if (amr[i] && typeof amr[i] === 'object' && amr[i].method === 'oauth') { entry = amr[i]; break; }
    }
    if (!entry || typeof entry.timestamp !== 'number') return false;
    if (entry.timestamp > nowSec + 60 || nowSec - entry.timestamp > 600) return false;
    if (typeof claims.iat !== 'number') return false;
    return claims.iat <= nowSec + 60 && nowSec - claims.iat <= 600;
  }

  function readGoogleDeletePending() {
    try {
      var raw = sessionStorage.getItem(DELETE_ACCOUNT_GOOGLE_PENDING_KEY);
      if (!raw) return null;
      var pending = JSON.parse(raw);
      if (!pending || typeof pending !== 'object' || typeof pending.startedAt !== 'number') return null;
      if (Date.now() - pending.startedAt > GOOGLE_REAUTH_FRESH_MS) {
        try { sessionStorage.removeItem(DELETE_ACCOUNT_GOOGLE_PENDING_KEY); } catch (_) { /* ignore */ }
        return null;
      }
      return pending;
    } catch (_) { return null; }
  }

  // Atur tampilan form menurut jalur yang berlaku. Jalur password
  // (default) tidak berubah: kolom password tetap wajib diisi.
  // Jalur Google menyembunyikan kolom password (akun Google-only
  // tidak punya password) dan menonaktifkan `required`-nya supaya
  // validasi bawaan browser tidak menghalangi submit.
  function setDeleteMode(mode, noteText) {
    deleteMode = mode;
    if (mode === 'password') {
      passFields.classList.remove('hide');
      delPassInput.required = true;
      googleNote.classList.add('hide');
      googleNote.textContent = '';
    } else {
      passFields.classList.add('hide');
      delPassInput.required = false;
      googleNote.classList.remove('hide');
      if (noteText) googleNote.textContent = noteText;
    }
    btn.textContent = submitLabel();
  }

  // Lanjutan alur hapus akun Google-only setelah kembali dari
  // Google: penanda ada di sessionStorage → bila token sesi sudah
  // tidak segar, penanda kedaluwarsa (beri tahu, jangan hapus);
  // bila segar, penanda dibersihkan dan pengguna tinggal mengetik
  // HAPUS sekali lagi untuk menyelesaikan penghapusan.
  function maybeResumeGoogleDelete(sess) {
    var pending = readGoogleDeletePending();
    if (!pending) return;
    if (!sess || !sess.access_token || !isFreshGoogleSessionToken(sess.access_token)) {
      try { sessionStorage.removeItem(DELETE_ACCOUNT_GOOGLE_PENDING_KEY); } catch (_) { /* ignore */ }
      statusEl.textContent = 'Verifikasi Google kedaluwarsa (lebih dari 10 menit). Silakan ulangi hapus akun dari awal.';
      statusEl.className = 'status err';
      return;
    }
    try { sessionStorage.removeItem(DELETE_ACCOUNT_GOOGLE_PENDING_KEY); } catch (_) { /* ignore */ }
    statusEl.textContent = 'Login Google berhasil — ketik HAPUS sekali lagi untuk menyelesaikan penghapusan.';
    statusEl.className = 'status ok';
  }

  // Tentukan jalur dari jenis akun (app_metadata, ditulis server).
  // Google-only + sesi segar → langsung hapus via token; Google-only
  // + sesi basi → login ulang Google; ber-password / tidak diketahui
  // → jalur password lama (fail-closed).
  function applySessionMode(sess) {
    sb.auth.getUser().then(function (res) {
      var user = (res && res.data && res.data.user) || (sess && sess.user) || null;
      if (user && isGoogleOnlyAccount(user)) {
        var token = sess && sess.access_token;
        if (token && isFreshGoogleSessionToken(token)) {
          setDeleteMode('google-fresh', 'Akun ini masuk lewat Google dan tidak punya password. Identitas Anda baru saja dibuktikan dengan login ulang Google — bukti itu hanya berlaku 10 menit. Ketik HAPUS lalu tekan tombol hapus.');
        } else {
          setDeleteMode('google-reauth', 'Akun ini masuk lewat Google dan tidak punya password. Untuk memastikan yang menghapus akun benar-benar pemiliknya, Anda akan diminta login ulang dengan Google — setelah itu ketik HAPUS sekali lagi untuk menyelesaikan penghapusan.');
        }
        maybeResumeGoogleDelete(sess);
      } else {
        setDeleteMode('password');
      }
    }).catch(function () { setDeleteMode('password'); });
  }

  function applySession(sess) {
    hasActiveSession = true;
    sessionBanner.classList.remove('hide');
    emailFields.classList.add('hide');
    googleLoginBox.classList.add('hide');
    activeEmail.textContent = (sess.user && sess.user.email) || 'Pengguna Aktif';
    applySessionMode(sess);
  }

  // K3 — emergency-export helpers for the offline queue. This page is
  // standalone (no __mkFeat / Swal), so the queue is read directly from
  // its localStorage mirror and, when readable, from IndexedDB.
  // Never expose unowned legacy data or another account's queue.
  async function readLocalOfflineQueue(uid) {
    if (!uid) return [];
    const prefix='mk_offline_owned_v2:'+encodeURIComponent(uid)+':';
    const rows=new Map();
    function merge(row) {
      if (!row || row.ownerId!==uid || !row.key?.startsWith(prefix)) return;
      const previous=rows.get(row.key);
      if (!previous || row.revision>previous.revision) rows.set(row.key,row);
    }
    for (let i=0;i<localStorage.length;i++) {
      const key=localStorage.key(i);
      if (key?.startsWith(prefix)) merge(JSON.parse(localStorage.getItem(key)));
    }
    if ('indexedDB' in window) await new Promise(resolve=>{
      try {
        const req=window.indexedDB.open('mykeuangan_offline_db');
        req.onsuccess=()=>{
          const db=req.result;
          try {
            if (!db.objectStoreNames.contains('owned_pending_transactions')) { db.close(); resolve(); return; }
            const q=db.transaction('owned_pending_transactions','readonly').objectStore('owned_pending_transactions').getAll();
            q.onsuccess=()=>{ for (const row of q.result||[]) merge(row); db.close(); resolve(); };
            q.onerror=()=>{ db.close(); resolve(); };
          } catch (_) { db.close(); resolve(); }
        };
        req.onerror=req.onblocked=()=>resolve();
      } catch (_) { resolve(); }
      setTimeout(resolve,3000);
    });
    return [...rows.values()].filter(row=>!row.deleted&&row.item?.ownerId===uid).map(row=>row.item);
  }

  function downloadOfflineQueueExport(items) {
    var payload = {
      exportedAt: new Date().toISOString(),
      user: (activeEmail && activeEmail.textContent) || '',
      items: Array.isArray(items) ? items : []
    };
    var today = new Date().toISOString().slice(0, 10);
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'MyKeuGuech_OfflineQueue_Emergency_' + today + '.json';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  sb.auth.getSession().then(function (res) {
    var sess = res && res.data && res.data.session;
    if (sess && sess.user) {
      applySession(sess);
    } else {
      googleLoginBox.classList.remove('hide');
    }
  });

  // Kembali dari Google (login / login ulang): supabase-js
  // memulihkan sesi dari URL, lalu menembakkan SIGNED_IN. Jalur
  // yang sama seperti pemuatan awal — idempotent.
  var googleDeleteResumeScheduled = false;
  try {
    if (sb.auth.onAuthStateChange) {
      sb.auth.onAuthStateChange(function (event) {
        if (event === 'SIGNED_IN' && !googleDeleteResumeScheduled) {
          googleDeleteResumeScheduled = true;
          sb.auth.getSession().then(function (res) {
            var sess = res && res.data && res.data.session;
            if (sess && sess.user) applySession(sess);
          });
        }
      });
    }
  } catch (_) { /* resume best-effort */ }

  // Tanpa sesi: akun Google-only bisa masuk dulu lewat Google —
  // tanpa ini mereka mentok di form password (mereka tidak punya
  // password). Setelah kembali, sesi segar dan halaman beralih ke
  // jalur Google-only. Ini hanya login, bukan penghapusan.
  googleLoginBtn.addEventListener('click', function () {
    statusEl.textContent = '';
    statusEl.className = 'status';
    googleLoginBtn.disabled = true;
    googleLoginBtn.textContent = 'Membuka Google...';
    sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin + window.location.pathname, queryParams: { prompt: 'select_account' } }
    }).then(function (res) {
      if (res && res.error) throw res.error;
    }).catch(function (err) {
      statusEl.textContent = String((err && err.message) || err);
      statusEl.className = 'status err';
      googleLoginBtn.disabled = false;
      googleLoginBtn.textContent = 'Masuk dengan Google';
    });
  });

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    statusEl.textContent = '';
    statusEl.className = 'status err';
    var token = (document.getElementById('delConfirm').value || '').trim().toUpperCase();
    if (token !== 'HAPUS' && token !== 'DELETE') {
      statusEl.textContent = 'Ketik HAPUS terlebih dahulu untuk mengonfirmasi.';
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Memproses penghapusan...';
    try {
      // Jalur penghapusan tergantung jenis akun (deleteMode,
      // ditentukan saat sesi dimuat — lihat applySessionMode):
      //  * google-fresh: akun Google-only, sesi segar → kirim
      //    oauth_token (access token sesi), tanpa password. Server
      //    yang memeriksa kesegarannya (amr/iat ≤ 10 menit).
      //  * google-reauth: akun Google-only, sesi basi → simpan
      //    penanda resume lalu login ulang Google (prompt
      //    select_account). Setelah kembali, pengguna mengetik
      //    HAPUS sekali lagi untuk menyelesaikan penghapusan.
      //  * password: akun ber-password — perilaku lama, tidak
      //    berubah (Gelombang 4: server T4 mewajibkan kata sandi
      //    untuk verifikasi ulang — sebelumnya halaman ini tidak
      //    pernah mengirimkannya, sehingga dengan sesi aktif
      //    penghapusan berjalan tanpa verifikasi ulang sama sekali,
      //    dan tanpa sesi server menolak dengan 401).
      var invokeBody;
      if (deleteMode === 'google-fresh') {
        var freshRes = await sb.auth.getSession();
        var freshSess = freshRes && freshRes.data && freshRes.data.session;
        var accessToken = freshSess && freshSess.access_token;
        if (!accessToken || !isFreshGoogleSessionToken(accessToken)) {
          // Token keburu basi selagi pengguna mengetik HAPUS —
          // alihkan ke login ulang Google.
          setDeleteMode('google-reauth', 'Verifikasi Google sudah kedaluwarsa. Tekan "Lanjutkan dengan Google" untuk login ulang, lalu ketik HAPUS sekali lagi.');
          throw new Error('Verifikasi Google sudah kedaluwarsa. Tekan "Lanjutkan dengan Google" untuk login ulang.');
        }
        invokeBody = { confirmation: 'HAPUS', oauth_token: accessToken };
      } else if (deleteMode === 'google-reauth') {
        try {
          sessionStorage.setItem(DELETE_ACCOUNT_GOOGLE_PENDING_KEY, JSON.stringify({ confirmation: 'HAPUS', startedAt: Date.now() }));
        } catch (_) { /* tanpa penanda, resume tidak jalan — pengguna mengulang dari awal */ }
        var oauthRes = await sb.auth.signInWithOAuth({
          provider: 'google',
          options: { redirectTo: window.location.origin + window.location.pathname, queryParams: { prompt: 'select_account' } }
        });
        if (oauthRes.error) throw oauthRes.error;
        return; // redirect ke Google — halaman ditinggalkan
      } else {
        var password = document.getElementById('delPass').value || '';
        if (!password) throw new Error('Isi kata sandi akun untuk verifikasi ulang penghapusan.');
        if (!hasActiveSession) {
          var email = (document.getElementById('delEmail').value || '').trim();
          if (!email) throw new Error('Isi email dan kata sandi atau masuk terlebih dahulu di halaman utama.');
          var signRes = await sb.auth.signInWithPassword({ email: email, password: password });
          if (signRes.error) throw signRes.error;
        }
        invokeBody = { confirmation: 'HAPUS', password: password };
      }
      var ownerRes = await sb.auth.getSession();
      var deletedUid = ownerRes?.data?.session?.user?.id || '';
      var res = await sb.functions.invoke('delete-account', { body: invokeBody });
      if (res.error) {
        var msg = res.error.message || 'Penghapusan akun gagal.';
        if (res.error.context && typeof res.error.context.json === 'function') {
          try {
            var detail = await res.error.context.json();
            if (detail && detail.error) msg = detail.error;
          } catch (_) {}
        }
        throw new Error(msg);
      }
      if (!res.data || res.data.success !== true) throw new Error((res.data && res.data.error) || 'Penghapusan akun gagal.');
      // K3: the server account is already gone, so the offline queue can
      // never sync again. Offer an emergency export before wiping local
      // data; continuing without an export is an explicit, informed
      // choice (the dialog states the queue will be lost permanently).
      var queueItems = await readLocalOfflineQueue(deletedUid);
      if (queueItems.length) {
        var exportFirst = window.confirm('Akun Anda sudah terhapus di server dan ' + queueItems.length + ' transaksi offline yang belum tersinkronisasi tidak dapat dikirim lagi. Klik OK untuk mengunduh Ekspor Darurat terlebih dahulu. Antrean lokal tetap dipertahankan.');
        if (exportFirst) {
          downloadOfflineQueueExport(queueItems);
        }
      }
      // Do not wipe shared origin storage or the entire offline database.
      // Preserve recovery material before clearing this device's active PIN.
      try {
        if (localStorage.getItem('mk_last_user_id')===deletedUid) {
          const saved={};
          for (const key of ['mk_app_pin_hash','mk_app_pin_salt','mk_pin_data_key_wrap']) {
            const v=localStorage.getItem(key); if(v) saved[key]=v;
          }
          if (saved.mk_pin_data_key_wrap) localStorage.setItem('mk_offline_pin_archive_v2:'+encodeURIComponent(deletedUid),JSON.stringify(saved));
          for (const key of ['mk_app_pin_hash','mk_app_pin_salt','mk_pin_data_key_wrap','mk_session_pin_bound','mk_cached_profile_v1','mk_gemini_api_key','mk_ai_analysis_cache_v1','mk_ai_chat_history_v1','mk_biometric_pin_enabled','mk_biometric_cred_id','mk_last_user_id']) localStorage.removeItem(key);
        }
      } catch (_) { /* retain local data if recovery material cannot be saved */ }
      try { await sb.auth.signOut(); } catch (_) {}
      try { sessionStorage.clear(); } catch (_) {}
      statusEl.className = 'status ok';
      statusEl.textContent = 'Akun dan data di server telah dihapus. Antrean lokal dipertahankan untuk pemulihan.';
      btn.textContent = 'Selesai';
    } catch (err) {
      statusEl.className = 'status err';
      statusEl.textContent = String((err && err.message) || err);
      btn.disabled = false;
      btn.textContent = submitLabel();
    }
  });

  // Test/diagnostic surface (pola __mkFeat di aplikasi).
  window.__mkDeleteAccountPage = {
    isGoogleOnlyAccount: isGoogleOnlyAccount,
    isFreshGoogleSessionToken: isFreshGoogleSessionToken,
    decodeJwtPayloadLocal: decodeJwtPayloadLocal,
    authProvidersOf: authProvidersOf,
    pendingKey: DELETE_ACCOUNT_GOOGLE_PENDING_KEY,
    freshWindowMs: GOOGLE_REAUTH_FRESH_MS
  };
})();
