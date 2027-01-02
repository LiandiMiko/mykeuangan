/* supabase-core.js — client init, query helpers & initial payload assembly */
(function () {
  'use strict';

  function showCoreNotice(title, msg, options) {
    const opts = options || {};
    if (opts.preferSwal !== false && window.Swal && typeof window.Swal.fire === 'function') {
      const dark = document.documentElement.classList.contains('dark');
      return window.Swal.fire({
        icon: opts.icon || 'error',
        title,
        text: msg,
        customClass: { popup: dark ? 'dark-swal' : '' }
      });
    }
    return new Promise((resolve) => {
      const render = () => {
        const wrap = document.createElement('div');
        wrap.setAttribute('role', 'alertdialog');
        wrap.setAttribute('aria-modal', 'true');
        wrap.style.cssText = 'position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(15,23,42,0.8);font-family:Inter,system-ui,sans-serif;';
        const card = document.createElement('div');
        card.style.cssText = 'max-width:400px;width:100%;background:#fff;color:#0f172a;padding:22px;border-radius:20px;text-align:center;box-shadow:0 20px 50px rgba(0,0,0,0.3);';
        const h = document.createElement('h2');
        h.style.cssText = 'margin:0 0 8px;font-size:17px;font-weight:800;color:#e11d48;';
        h.textContent = title;
        const p = document.createElement('p');
        p.style.cssText = 'margin:0;font-size:13px;line-height:1.5;color:#475569;';
        p.textContent = msg;
        card.append(h, p);
        if (opts.closable) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = 'OK';
          btn.style.cssText = 'margin-top:16px;padding:9px 20px;border:0;border-radius:10px;background:#4f46e5;color:#fff;font-weight:700;cursor:pointer;';
          btn.onclick = () => { wrap.remove(); resolve(); };
          card.appendChild(btn);
        }
        wrap.appendChild(card);
        document.body.appendChild(wrap);
      };
      if (document.body) render();
      else document.addEventListener('DOMContentLoaded', render, { once: true });
    });
  }

  if (!window.supabase || !window.supabase.createClient) {
    showCoreNotice('Jaringan / Library Bermasalah', 'Library Supabase gagal dimuat (jaringan atau ad-blocker memblokir CDN). Muat ulang halaman dengan Ctrl+F5.', { preferSwal: false });
    return;
  }
  const cfg = window.APP_CONFIG || {};
  // Kesiapan kunci format baru (rotasi K1, 15 Des 2026): utamakan
  // publishable key (sb_publishable_...) bila config sudah memuatnya;
  // selama belum, anon key legacy tetap dipakai apa adanya. Kode ini
  // TIDAK mengganti kunci aktif sendiri — penggantian terjadi saat
  // web/config.js diperbarui sesudah kunci baru dibuat Liandi.
  // supabase-js 2.119.2 yang ter-bundle mengirim kunci sb_ hanya
  // lewat header apikey (bukan Authorization Bearer).
  const publicKey = cfg.SUPABASE_PUBLISHABLE_KEY || cfg.SUPABASE_ANON_KEY;
  // Pagar salah tempel (S-4): secret key tidak pernah dipakai
  // klien, apa pun isi config. Build juga menolaknya
  // (build.mjs); ini pertahanan kedua bila config diganti
  // sesudah build. Nilai kunci tidak ditampilkan.
  if (publicKey && String(publicKey).indexOf('sb_secret_') === 0) {
    showCoreNotice('Konfigurasi Salah', 'Kunci di web/config.js adalah kunci rahasia server, bukan kunci publik. Aplikasi dihentikan demi keamanan; hubungi pengelola.', { preferSwal: false });
    return;
  }
  if (!cfg.SUPABASE_URL || !publicKey) {
    showCoreNotice('Konfigurasi Belum Diisi', 'web/config.js belum diisi (SUPABASE_URL & SUPABASE_PUBLISHABLE_KEY/SUPABASE_ANON_KEY).', { preferSwal: false });
    return;
  }
  /* ============================================================
     v3.20.30 (B1) — STORAGE ADAPTER TERIKAT PIN
     Token sesi Supabase TIDAK LAGI tersimpan plaintext di
     localStorage bila PIN aktif. Adapter ini membungkus localStorage
     untuk klien auth (opsi `auth.storage` — didukung async oleh
     @supabase/auth-js 2.119.2 yang dipakai aplikasi: `getItem` /
     `setItem` di-`await`, terverifikasi dari bundle vendor
     `web/vendor/supabase.js`, helper `U`/`H`):
     - Sesi terikat PIN = nilai tersimpan berawalan
       `mk-pin-session-v1:` (atau flag `mk_session_pin_bound` =
       '1'). getItem mendekripsi envelope AES-GCM dengan KEK sesi
       yang HANYA ada di memori (diatur modul PIN setelah PIN benar
       lewat `setPinSessionKey`); tanpa KEK, getItem mengembalikan
       null — klien mengira belum ada sesi. setItem mengenkripsi bila
       KEK ada; bila KEK belum ada (mis. login password segar sebelum
       prompt PIN), tulisan DIBUANG supaya token plaintext tidak
       pernah mendarat di disk — sesi di memori tetap jalan, dan
       pengikatan terjadi setelah PIN benar (bindCurrentSessionToPin
       di ui-feat-account.js).
     - Bila PIN tidak aktif: passthrough localStorage seperti dulu.
     - Kunci lain (PKCE verifier, dsb.) TIDAK dienkripsi: verifier
       berumur pendek dan hanya berguna dalam alur OAuth yang sama;
       mengenkripsinya akan merusak login Google saat KEK belum ada.
     - KEK sesi SENGAJA dipertahankan di memori melewati idle-lock
       (hanya dihapus saat logout / PIN dihapus / tab ditutup):
       refresh token di latar belakang harus tetap bisa menulis token
       hasil rotasi — auth-js membuang token rotasi bila bacaan
       storage berubah di tengah refresh (commit guard).
     - PBKDF2 (600.000 iterasi) hanya berjalan sekali per unlock
       (saat KEK diturunkan); getItem/setItem hanya AES-GCM dengan
       KEK di memori, jadi tidak ada jank di tiap baca storage.
     ============================================================ */
  const PIN_SESSION_ENVELOPE_PREFIX = 'mk-pin-session-v1:';
  const PIN_SESSION_BOUND_KEY = 'mk_session_pin_bound';
  // KEK sesi + salt envelope-nya, HANYA di memori. Tidak pernah
  // ditulis ke localStorage/IndexedDB (salt-nya tersimpan di dalam
  // envelope sesi, bukan kuncinya).
  // `pepper` menandai KEK yang diturunkan dengan rahasia Keystore
  // Android (Gelombang 8); ikut ditulis ke envelope supaya unlock
  // berikutnya tahu cara menurunkan KEK yang sama.
  const pinSessionKeyHolder = { kek: null, saltB64: null, iterations: 0, pepper: '' };
  function computeAuthStorageKey(url) {
    // Tanpa `new URL` (tidak tersedia di konteks vm tes, dan
    // dihindari demi WebView sangat lama): ambil label pertama
    // hostname dari string URL. GoTrue memakai rumus yang sama
    // (`sb-<ref>-auth-token`).
    try {
      const raw = String(url || '').replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
      const host = raw.split('/')[0].split(':')[0].split('?')[0];
      const ref = (host.split('.')[0] || '').trim();
      return ref ? 'sb-' + ref + '-auth-token' : '';
    } catch (_) { return ''; }
  }
  const authStorageKey = computeAuthStorageKey(cfg.SUPABASE_URL);
  function isAuthSessionKey(key) {
    if (typeof key !== 'string' || !key) return false;
    if (authStorageKey && (key === authStorageKey || key === authStorageKey + '-user')) return true;
    return /^sb-[^-]+-auth-token(-user)?$/.test(key);
  }
  function getPinCryptoForSession() {
    try { return (window.__mkFeat && window.__mkFeat.pinCrypto) || null; } catch (_) { return null; }
  }
  function readRawStorage(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }
  function isPinSessionBound() {
    try { if (localStorage.getItem(PIN_SESSION_BOUND_KEY) === '1') return true; } catch (_) { /* ignore */ }
    try {
      if (authStorageKey) {
        const raw = localStorage.getItem(authStorageKey);
        if (typeof raw === 'string' && raw.indexOf(PIN_SESSION_ENVELOPE_PREFIX) === 0) return true;
      }
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (typeof k === 'string' && /^sb-[^-]+-auth-token$/.test(k)) {
          const raw = localStorage.getItem(k);
          if (typeof raw === 'string' && raw.indexOf(PIN_SESSION_ENVELOPE_PREFIX) === 0) return true;
        }
      }
    } catch (_) { /* ignore */ }
    return false;
  }
  async function encryptPinSessionValue(plaintext) {
    const pc = getPinCryptoForSession();
    const holder = pinSessionKeyHolder;
    if (!pc || !holder.kek || typeof pc.encryptWithKey !== 'function') return null;
    try {
      const env = await pc.encryptWithKey(holder.kek, String(plaintext));
      const envelope = {
        format: 'mk-pin-session-v1',
        kdf: 'PBKDF2-SHA256',
        iterations: holder.iterations || 600000,
        salt: holder.saltB64,
        iv: env.iv,
        ct: env.ct
      };
      if (holder.pepper) envelope.pepper = holder.pepper;
      return PIN_SESSION_ENVELOPE_PREFIX + btoa(JSON.stringify(envelope));
    } catch (_) { return null; }
  }
  async function decryptPinSessionValue(stored) {
    const pc = getPinCryptoForSession();
    const holder = pinSessionKeyHolder;
    if (!pc || !holder.kek || typeof pc.decryptWithKey !== 'function') return null;
    try {
      const parsed = JSON.parse(atob(String(stored).slice(PIN_SESSION_ENVELOPE_PREFIX.length)));
      if (!parsed || parsed.format !== 'mk-pin-session-v1' || !parsed.iv || !parsed.ct) return null;
      return await pc.decryptWithKey(holder.kek, { iv: parsed.iv, ct: parsed.ct });
    } catch (_) { return null; }
  }
  // Adapter storage untuk GoTrue: getItem/setItem BOLEH async
  // (auth-js meng-await keduanya). Tidak pernah throw.
  const pinAwareStorage = {
    async getItem(key) {
      const raw = readRawStorage(key);
      if (!isAuthSessionKey(key)) return raw;
      if (typeof raw === 'string' && raw.indexOf(PIN_SESSION_ENVELOPE_PREFIX) === 0) {
        if (!pinSessionKeyHolder.kek) return null;
        return decryptPinSessionValue(raw);
      }
      return raw;
    },
    async setItem(key, value) {
      if (!isAuthSessionKey(key)) {
        try { localStorage.setItem(key, String(value)); } catch (_) { /* ignore */ }
        return;
      }
      if (isPinSessionBound()) {
        if (!pinSessionKeyHolder.kek) return; // BUANG: jangan tulis plaintext saat terikat PIN
        const enc = await encryptPinSessionValue(String(value));
        if (enc === null) return;
        try { localStorage.setItem(key, enc); } catch (_) { /* ignore */ }
        return;
      }
      try { localStorage.setItem(key, String(value)); } catch (_) { /* ignore */ }
    },
    async removeItem(key) {
      try { localStorage.removeItem(key); } catch (_) { /* ignore */ }
    }
  };
  const authOptions = { storage: pinAwareStorage };
  if (window.isNativeApp?.()) {
    authOptions.flowType = 'pkce';
    authOptions.detectSessionInUrl = false;
  }
  // The SDK may refresh/switch its session between handler dispatch and fetch.
  // During queue replay every data request must carry the original owner's JWT.
  function guardedQueueFetch(input, init) {
    const owner = window.__mkQueueDispatchOwner;
    if (owner) {
      const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
      if (url.origin === new URL(cfg.SUPABASE_URL).origin && !url.pathname.startsWith('/auth/v1/')) {
        const headers = new Headers(init?.headers || (typeof input === 'object' && input.headers) || {});
        let sub = '';
        try {
          const token = (headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
          const base = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
          sub = JSON.parse(atob(base.padEnd(Math.ceil(base.length / 4) * 4, '='))).sub;
        } catch (_) { /* no verifiable identity */ }
        if (sub !== owner || window.__mkAuthUserId !== owner) {
          const error = new Error('Sesi berubah saat sinkronisasi. Antrean dipertahankan.');
          error.code = 'session_not_found';
          return Promise.reject(error);
        }
      }
    }
    return window.fetch(input, init);
  }
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, publicKey, { auth: authOptions, global: { fetch: guardedQueueFetch } });

  const fail = (error) => { if (error) throw Object.assign(new Error(error.message || String(error)), { code: error.code, status: error.status }); };
  const num = (v) => Number(v) || 0;
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());

  let readyResolve;
  const ready = new Promise((resolve) => { readyResolve = resolve; });

  async function fetchAll(table, columns, orderCols) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      let q = sb.from(table).select(columns).range(from, from + 999);
      (orderCols || []).forEach((c) => { q = q.order(c, { ascending: true }); });
      const { data, error } = await q;
      fail(error);
      out.push(...data);
      if (data.length < 1000) break;
    }
    return out;
  }

  async function fetchAllOptionalCols(table, extendedCols, baseCols, orderCols) {
    try {
      return await fetchAll(table, extendedCols, orderCols);
    } catch (err) {
      if (err && /column|does not exist|schema cache|PGRST/i.test(String(err.message || err))) {
        return fetchAll(table, baseCols, orderCols);
      }
      throw err;
    }
  }

  const budgetFromRow = (b) => ({
    id: b.id,
    kategori: b.kategori,
    bulan: b.bulan,
    jumlah: num(b.jumlah),
    rolloverEnabled: Boolean(b.rollover_enabled),
    rolloverCap: (b.rollover_cap !== null && b.rollover_cap !== undefined && b.rollover_cap !== '') ? num(b.rollover_cap) : null,
    version: num(b.version) || 1
  });

  const normalizeRecurringFreq = (f) => {
    const v = String(f || 'monthly').toLowerCase();
    return (v === 'weekly' || v === 'biweekly' || v === 'yearly') ? v : 'monthly';
  };

  const recurringFromRow = (r) => ({
    id: r.id,
    tipe: r.tipe,
    kategori: r.kategori,
    nominal: num(r.nominal),
    keterangan: r.keterangan || '',
    dayOfMonth: r.day_of_month,
    frequency: normalizeRecurringFreq(r.frequency),
    isSubscription: Boolean(r.is_subscription),
    anchorDate: r.anchor_date ? String(r.anchor_date).slice(0, 10) : '',
    intervalCount: Math.max(1, Math.min(12, Math.trunc(Number(r.interval_count) || 1))),
    endsOn: r.ends_on ? String(r.ends_on).slice(0, 10) : '',
    skippedDates: Array.isArray(r.skipped_dates)
      ? r.skipped_dates.map((d) => String(d).slice(0, 10)) : [],
    postingStartsOn: r.posting_starts_on || '',
    lastRun: r.last_run || '',
    active: String(r.active),
    version: num(r.version) || 1
  });

  async function getSettings() {
    const rows = await fetchAll('settings', 'key,value', ['key']);
    const out = {};
    rows.forEach((r) => { out[r.key] = r.value; });
    return out;
  }

  async function setSetting(key, value) {
    const { error } = await sb.from('settings').upsert({ key, value: String(value) }, { onConflict: 'user_id,key' });
    fail(error);
  }

  function cycleFor(tanggal, payrollDay) {
    const pd = Number(payrollDay) || 1;
    const p = String(tanggal).slice(0, 10).split('-').map(Number);
    if (p.length !== 3) return '';
    let [y, m, d] = p;
    if (pd > 1 && d >= pd) { m += 1; if (m > 12) { m = 1; y += 1; } }
    return y + '-' + pad(m);
  }

  async function syncPeriod(tanggal) {
    const s = await getSettings();
    const cyc = cycleFor(tanggal, s.payrollDay);
    if (cyc && (!s.currentPeriod || cyc > s.currentPeriod)) {
      await setSetting('currentPeriod', cyc);
      return cyc;
    }
    return s.currentPeriod || '';
  }

  function parseDebtDueDatesSetting(rawValue) {
    try {
      const parsed = JSON.parse(rawValue || '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  // Langkah 2 Catat Cepat: template transaksi tersimpan sebagai JSON
  // di settings per pengguna (key 'quickTemplates', RLS own-rows di
  // tabel settings) — tanpa tabel/migrasi baru. Baca longgar: JSON
  // rusak/entri rusak = daftar bersih, aplikasi tetap jalan.
  function parseQuickTemplatesSetting(rawValue) {
    try {
      const parsed = JSON.parse(rawValue || '[]');
      const fp = window.FinancePro;
      if (fp && typeof fp.normalizeQuickTemplates === 'function') {
        return fp.normalizeQuickTemplates(parsed).templates;
      }
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) { return []; }
  }

  // Langkah 3 Catat Cepat: aturan auto-kategori pengguna, pola sama
  // persis dengan template (settings per pengguna, RLS own-rows,
  // tanpa migrasi). Baca longgar.
  function parseCategoryRulesSetting(rawValue) {
    try {
      const parsed = JSON.parse(rawValue || '[]');
      const fp = window.FinancePro;
      if (fp && typeof fp.normalizeCategoryRules === 'function') {
        return fp.normalizeCategoryRules(parsed).rules;
      }
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) { return []; }
  }

  // Gelombang 2 v3.28: ikon/emoji kategori pilihan pengguna, pola sama
  // (settings per pengguna, RLS own-rows, tanpa migrasi). Baca longgar.
  function parseCategoryIconsSetting(rawValue) {
    try {
      const parsed = JSON.parse(rawValue || '{}');
      const fp = window.FinancePro;
      if (fp && typeof fp.normalizeCategoryIcons === 'function') return fp.normalizeCategoryIcons(parsed).icons;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) { return { pengeluaran: {}, pemasukan: {} }; }
  }

  // v3.29: gram per target emas (key 'goalGoldGrams'), pola sama
  // dengan categoryIcons (settings per pengguna, RLS own-rows, tanpa
  // migrasi). Baca longgar; tanpa normalizer = peta kosong, bukan
  // data mentah yang belum divalidasi.
  function parseGoalGoldGramsSetting(rawValue) {
    try {
      const parsed = JSON.parse(rawValue || '{}');
      const fp = window.FinancePro;
      if (fp && typeof fp.normalizeGoalGoldGrams === 'function') return fp.normalizeGoalGoldGrams(parsed).map;
      return {};
    } catch (_) { return {}; }
  }

  // v3.40: minimal bayar/bunga dompet kredit (key 'creditWalletMeta')
  // dan pelacak arisan (key 'arisanGroups'), pola goalGoldGrams.
  // Baca longgar; tanpa normalizer = peta kosong.
  function parseCreditWalletMetaSetting(rawValue) {
    try {
      const parsed = JSON.parse(rawValue || '{}');
      const fp = window.FinancePro;
      if (fp && typeof fp.normalizeCreditWalletMeta === 'function') return fp.normalizeCreditWalletMeta(parsed).map;
      return {};
    } catch (_) { return {}; }
  }
  function parseShoppingPlansSetting(rawValue) {
    try {
      const parsed = JSON.parse(rawValue || '{}');
      const fp = window.FinancePro;
      if (fp && typeof fp.normalizeShoppingPlans === 'function') return fp.normalizeShoppingPlans(parsed).map;
      return {};
    } catch (_) { return {}; }
  }
  function parseArisanGroupsSetting(rawValue) {
    try {
      const parsed = JSON.parse(rawValue || '{}');
      const fp = window.FinancePro;
      if (fp && typeof fp.normalizeArisanGroups === 'function') return fp.normalizeArisanGroups(parsed).map;
      return {};
    } catch (_) { return {}; }
  }

  // Langkah 4 Catat Cepat: penanda langganan (pola terkonfirmasi
  // + usulan ditolak), pola sama persis dengan template/aturan
  // (settings per pengguna, RLS own-rows, tanpa migrasi).
  function parseSubscriptionTrackerSetting(rawValue) {
    try {
      const parsed = JSON.parse(rawValue || '{}');
      const fp = window.FinancePro;
      if (fp && typeof fp.normalizeSubscriptionTracker === 'function') {
        return fp.normalizeSubscriptionTracker(parsed).tracker;
      }
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? { confirmed: Array.isArray(parsed.confirmed) ? parsed.confirmed : [],
            dismissed: Array.isArray(parsed.dismissed) ? parsed.dismissed : [] }
        : { confirmed: [], dismissed: [] };
    } catch (_) { return { confirmed: [], dismissed: [] }; }
  }

  // Langkah 5 Catat Cepat: pengaturan zakat (harga emas/perak
  // manual, bruto/neto, haul + opt-in, input maal), pola sama
  // persis (settings per pengguna, RLS own-rows, tanpa migrasi).
  // Baca longgar: JSON rusak = pengaturan bawaan, aplikasi jalan.
  function parseZakatSettingsSetting(rawValue) {
    try {
      const parsed = JSON.parse(rawValue || '{}');
      const fp = window.FinancePro;
      if (fp && typeof fp.normalizeZakatSettings === 'function') {
        return fp.normalizeZakatSettings(parsed).settings;
      }
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) { return {}; }
  }

  // Langkah 6 Catat Cepat: pengingat opt-in bot Telegram
  // (settings per pengguna, RLS own-rows, tanpa migrasi).
  // Baca longgar: JSON rusak = semua mati, aplikasi jalan.
  function parseReminderSettingsSetting(rawValue) {
    try {
      const parsed = JSON.parse(rawValue || '{}');
      const fp = window.FinancePro;
      if (fp && typeof fp.normalizeReminderSettings === 'function') {
        return fp.normalizeReminderSettings(parsed).settings;
      }
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) { return {}; }
  }

  function parseCurrencyRatesSetting(rawValue) {
    try {
      const parsed = JSON.parse(rawValue || '{}');
      if (window.FinanceAnalysisCore && typeof window.FinanceAnalysisCore.normalizeManualRates === 'function') {
        return window.FinanceAnalysisCore.normalizeManualRates(parsed);
      }
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) { return {}; }
  }

  const MAX_NOMINAL = 999999999999.99;

  const trxRow = (d) => {
    if (!d || typeof d !== 'object') throw new Error('Data transaksi tidak valid.');
    const date = String(d.tanggal || '').slice(0, 10);
    const dateValue = new Date(date + 'T00:00:00');
    const amount = Number(d.nominal);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(dateValue.getTime()) || ymd(dateValue) !== date) {
      throw new Error('Tanggal transaksi tidak valid.');
    }
    if (d.tipe !== 'Pemasukan' && d.tipe !== 'Pengeluaran') {
      throw new Error('Tipe transaksi tidak valid.');
    }
    if (typeof d.kategori !== 'string' || !d.kategori.trim()) {
      throw new Error('Kategori transaksi wajib diisi.');
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error('Nominal transaksi harus lebih dari 0.');
    }
    if (amount > MAX_NOMINAL) {
      throw new Error('Nominal transaksi tidak boleh melebihi Rp 999.999.999.999,99.');
    }
    const row = { tanggal: date, tipe: d.tipe, kategori: d.kategori.trim(), nominal: amount, keterangan: d.keterangan || '' };
    if (d.walletId) row.wallet_id = d.walletId;
    // Id stabil dibawa sebagai legacy_id (§4): dedup berbasis id di
    // jalur impor/restore, dan retry yang sama tidak duplikat.
    const stableId = String(d.legacyId || d.legacy_id || d.id || '').trim();
    if (stableId) row.legacy_id = stableId;
    if (d.splitGroupId && /^[0-9a-f-]{36}$/i.test(String(d.splitGroupId))) {
      row.split_group_id = String(d.splitGroupId);
    }
    return row;
  };

  const trxFromRow = (row) => ({
    id: row.id,
    ...(row.legacy_id ? { legacyId: row.legacy_id } : {}),
    ...(row.split_group_id ? { splitGroupId: row.split_group_id } : {}),
    tanggal: row.tanggal,
    tipe: row.tipe,
    kategori: row.kategori,
    nominal: num(row.nominal),
    keterangan: row.keterangan || '',
    walletId: row.wallet_id || '',
    currency: String(row.currency || 'IDR').toUpperCase(),
    // Optimistic locking (Gelombang 7c): versi baris saat dibaca dari
    // server. 1 bila sumbernya belum membawa versi (server lama / RPC
    // lama seperti search/contribute) — handler mengambil versi segar
    // dari server bila pemanggil tidak menyertakannya (fetch-first).
    version: num(row.version) || 1
  });

  const fetchCategoriesOnly = async () => {
    const cats = await fetchAll('categories', 'tipe,name', ['tipe', 'name']);
    return {
      categories: {
        pemasukan: cats.filter((c) => c.tipe === 'pemasukan').map((c) => c.name),
        pengeluaran: cats.filter((c) => c.tipe === 'pengeluaran').map((c) => c.name)
      }
    };
  };

  const fetchEntitiesOnly = async () => {
    const ents = await fetchAll('entities', 'grp,name', ['grp', 'name']);
    return {
      entities: {
        UtangApp: ents.filter((e) => e.grp === 'UtangApp').map((e) => e.name),
        UtangPerson: ents.filter((e) => e.grp === 'UtangPerson').map((e) => e.name),
        Piutang: ents.filter((e) => e.grp === 'Piutang').map((e) => e.name)
      }
    };
  };

  const fetchBudgetsOnly = async () => {
    const budgets = await fetchAllOptionalCols(
      'budgets',
      'id,kategori,bulan,jumlah,rollover_enabled,rollover_cap,version',
      'id,kategori,bulan,jumlah,version',
      ['bulan', 'kategori']
    );
    return { budgets: budgets.map(budgetFromRow) };
  };

  const toOptDayInt = (v) => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))) ? Math.trunc(Number(v)) : null;

  const walletFromRow = (w) => ({
    id: w.id,
    name: w.name,
    kind: w.kind,
    currency: String(w.currency || 'IDR').toUpperCase(),
    openingBalance: num(w.opening_balance),
    creditLimit: (w.credit_limit !== null && w.credit_limit !== undefined && w.credit_limit !== '') ? num(w.credit_limit) : null,
    billingDay: toOptDayInt(w.billing_day),
    dueDay: toOptDayInt(w.due_day),
    sort: w.sort,
    version: num(w.version) || 1
  });

  // Bertingkat: currency (G5) -> kredit -> dasar, supaya jendela
  // pra-migrasi G5 tidak kehilangan metadata kredit.
  const fetchWalletRows = async () => {
    try {
      return await fetchAll('wallets',
        'id,name,kind,currency,opening_balance,credit_limit,billing_day,due_day,sort,version', ['sort', 'name']);
    } catch (err) {
      if (!/currency|column|schema cache|PGRST/i.test(String(err.message || err))) throw err;
    }
    return fetchAllOptionalCols('wallets',
      'id,name,kind,opening_balance,credit_limit,billing_day,due_day,sort,version',
      'id,name,kind,opening_balance,sort,version', ['sort', 'name']);
  };
  const fetchWalletsOnly = async () => {
    const wallets = await fetchWalletRows();
    return { wallets: wallets.map(walletFromRow) };
  };

  const transferFromRow = (x) => ({
    id: x.id, ...(x.legacy_id ? { legacyId: x.legacy_id } : {}), tanggal: x.tanggal, kind: x.kind,
    fromWallet: x.from_wallet || '', toWallet: x.to_wallet || '',
    nominal: num(x.nominal), fee: num(x.fee), keterangan: x.keterangan || '',
    // Gelombang 5: nominal sisi masuk + mata uang kedua sisi + kurs
    // tersirat tercatat. Baris lama: toNominal null (= nominal).
    toNominal: (x.to_nominal !== null && x.to_nominal !== undefined && x.to_nominal !== '') ? num(x.to_nominal) : null,
    fromCurrency: String(x.from_currency || 'IDR').toUpperCase(),
    toCurrency: String(x.to_currency || x.from_currency || 'IDR').toUpperCase(),
    exchangeRate: (x.exchange_rate !== null && x.exchange_rate !== undefined && x.exchange_rate !== '') ? num(x.exchange_rate) : null
  });
  const TRANSFER_COLS = 'id,tanggal,kind,from_wallet,to_wallet,nominal,fee,keterangan,legacy_id,to_nominal,from_currency,to_currency,exchange_rate';
  const TRANSFER_COLS_BASE = 'id,tanggal,kind,from_wallet,to_wallet,nominal,fee,keterangan,legacy_id';
  const fetchTransfersAll = () => fetchAllOptionalCols('transfers', TRANSFER_COLS, TRANSFER_COLS_BASE, ['tanggal', 'id']);

  const fetchWalletsAndTransfers = async () => {
    const [walletsRes, transfers] = await Promise.all([
      fetchWalletsOnly(),
      fetchTransfersAll()
    ]);
    return { ...walletsRes, transfers: transfers.map(transferFromRow) };
  };

  async function fetchAssetHistorySafe() {
    try {
      const res = await sb.from('asset_value_history')
        .select('id,asset_id,asset_name,source,old_quantity,new_quantity,old_buy_price,new_buy_price,old_value,new_value,wallet_id,created_at,realized_pnl,cost_basis,proceeds')
        .order('created_at', { ascending: false }).limit(100);
      if (res && !res.error && Array.isArray(res.data)) return res.data;
      const fallback = await sb.from('asset_value_history')
        .select('id,asset_id,asset_name,source,old_quantity,new_quantity,old_buy_price,new_buy_price,old_value,new_value,wallet_id,created_at')
        .order('created_at', { ascending: false }).limit(100);
      return (fallback && !fallback.error && Array.isArray(fallback.data)) ? fallback.data : [];
    } catch (_) { return []; }
  }

  async function fetchGoalHistorySafe() {
    try {
      const res = await sb.from('financial_goal_history')
        .select('id,goal_id,goal_name,source,old_target_amount,new_target_amount,old_current_amount,new_current_amount,created_at')
        .order('created_at', { ascending: false }).limit(100);
      return (res && !res.error && Array.isArray(res.data)) ? res.data : [];
    } catch (_) { return []; }
  }

  const fetchAssetsOnly = async () => {
    const [assets, assetHistory] = await Promise.all([
      fetchAll('assets', 'id,name,type,symbol,quantity,buy_price,value,version', ['name', 'id']),
      fetchAssetHistorySafe()
    ]);
    return {
      assets: assets.map((a) => ({
        id: a.id, name: a.name, type: a.type, symbol: a.symbol,
        quantity: num(a.quantity), buyPrice: num(a.buy_price), value: num(a.value),
        version: num(a.version) || 1
      })),
      assetHistory
    };
  };

  const recurringFields = 'id,tipe,kategori,nominal,keterangan,day_of_month,frequency,is_subscription,anchor_date,last_run,active,version';
  async function loadRecurringRows() {
    // Bertingkat: kolom Gelombang 4 -> posting_starts_on -> dasar,
    // supaya jendela pra-migrasi tidak kehilangan frequency/anchor.
    try {
      return await fetchAll('recurring',
        recurringFields + ',posting_starts_on,interval_count,ends_on,skipped_dates', ['id']);
    } catch (error) {
      if (!/interval_count|ends_on|skipped_dates|column|schema cache|PGRST/i.test(String(error.message || error))) throw error;
    }
    try { return await fetchAllOptionalCols('recurring', recurringFields + ',posting_starts_on', recurringFields, ['id']); }
    catch (error) {
      if (!/frequency|is_subscription|anchor_date|column|schema cache|PGRST/i.test(String(error.message || error))) throw error;
      return fetchAll('recurring', 'id,tipe,kategori,nominal,keterangan,day_of_month,last_run,active,version', ['id']);
    }
  }
  const fetchRecurringOnly = async () => ({ recurring: (await loadRecurringRows()).map(recurringFromRow) });

  const goalFromRow = (goal) => ({
    id: goal.id,
    name: goal.name,
    targetAmount: num(goal.target_amount),
    currentAmount: num(goal.current_amount),
    targetDate: goal.target_date || '',
    version: num(goal.version) || 1
  });

  function formatInitialDataPayload(raw, includeTransactions, payrollDay) {
    const { trx, cats, ents, assets, assetHistory, budgets, recurring, settings, snapData, wallets, transfers, goalRows, goalHistory, receiptAttachments } = raw;
    return {
      ...(includeTransactions ? { transactions: trx.map(trxFromRow) } : {}),
      wallets: wallets.map(walletFromRow),
      transfers: transfers.map(transferFromRow),
      categories: {
        pemasukan: cats.filter((c) => c.tipe === 'pemasukan').map((c) => c.name),
        pengeluaran: cats.filter((c) => c.tipe === 'pengeluaran').map((c) => c.name)
      },
      entities: {
        UtangApp: ents.filter((e) => e.grp === 'UtangApp').map((e) => e.name),
        UtangPerson: ents.filter((e) => e.grp === 'UtangPerson').map((e) => e.name),
        Piutang: ents.filter((e) => e.grp === 'Piutang').map((e) => e.name)
      },
      assets: assets.map((a) => ({
        id: a.id, name: a.name, type: a.type, symbol: a.symbol,
        quantity: num(a.quantity), buyPrice: num(a.buy_price), value: num(a.value),
        version: num(a.version) || 1
      })),
      budgets: budgets.map(budgetFromRow),
      goals: goalRows.map(goalFromRow),
      assetHistory: Array.isArray(assetHistory) ? assetHistory : [],
      goalHistory: Array.isArray(goalHistory) ? goalHistory : [],
      snapshots: snapData.map((s) => ({
        tanggal: s.tanggal, total: num(s.total_value), crypto: num(s.crypto_value),
        cash: num(s.cash_value), other: num(s.other_value)
      })),
      recurring: recurring.map(recurringFromRow),
      // Gelombang 2: metadata lampiran foto struk (berkasnya di bucket
      // privat; URL bertanda tangan dibuat saat ditampilkan).
      receiptAttachments: Array.isArray(receiptAttachments) ? receiptAttachments : [],
      debtDueDates: parseDebtDueDatesSetting(settings.debtDueDates),
      quickTemplates: parseQuickTemplatesSetting(settings.quickTemplates),
      categoryRules: parseCategoryRulesSetting(settings.categoryRules),
      categoryIcons: parseCategoryIconsSetting(settings.categoryIcons),
      goalGoldGrams: parseGoalGoldGramsSetting(settings.goalGoldGrams),
      creditWalletMeta: parseCreditWalletMetaSetting(settings.creditWalletMeta),
      shoppingPlans: parseShoppingPlansSetting(settings.shoppingPlans),
      arisanGroups: parseArisanGroupsSetting(settings.arisanGroups),
      subscriptionTracker: parseSubscriptionTrackerSetting(settings.subscriptionTracker),
      zakatSettings: parseZakatSettingsSetting(settings.zakatSettings),
      reminderSettings: parseReminderSettingsSetting(settings.reminderSettings),
      // Mode privat bot Telegram: '1' aktif. Hanya bisa dimatikan dari aplikasi.
      telegramPrivatePanel: settings.telegramPrivatePanel === '1',
      // G7 K2: bahasa tersimpan di server ('' = belum pernah disimpan).
      langSetting: settings.lang === 'en' || settings.lang === 'id' ? settings.lang : '',
      currentPeriod: /^\d{4}-(0[1-9]|1[0-2])$/.test(settings.currentPeriod)
        ? settings.currentPeriod
        : cycleFor(ymd(new Date()), payrollDay),
      primaryBankWalletId: settings.primaryBankWalletId || '',
      currencyRates: parseCurrencyRatesSetting(settings.currencyRatesManual),
      payrollDay
    };
  }

  // Tambal lag putaran 2 langkah 4: muat awal satu RPC
  // get_initial_data (1 round-trip ke Sydney, bukan 14 query).
  // RPC mengembalikan baris mentah persis yang 14 query lama ambil;
  // pemformatan tetap formatInitialDataPayload yang sama, jadi
  // bentuk data ke aplikasi tidak berubah sama sekali. Migrasi RPC
  // dipasang manual SESUDAH web baru live — selama belum terpasang
  // (atau RPC gagal/bentuknya tidak dikenal) jalur lama di bawah
  // yang jalan, aplikasi tidak pecah di jendela deploy.
  const INITIAL_RPC_KEYS = ['transactions', 'categories', 'entities', 'assets',
    'budgets', 'recurring', 'settings', 'snapshots', 'wallets', 'transfers',
    'goals', 'asset_history', 'goal_history', 'receipt_attachments'];
  const mapReceiptAttachmentRow = (r) => ({
    id: r.id, transactionId: r.transaction_id, storagePath: r.storage_path,
    mimeType: r.mime_type || 'image/jpeg', sizeBytes: num(r.size_bytes),
    width: num(r.width), height: num(r.height), createdAt: r.created_at || ''
  });
  async function loadInitialRawViaRpc() {
    try {
      const { data, error } = await sb.rpc('get_initial_data');
      if (error || !data || typeof data !== 'object' || Array.isArray(data)) return null;
      if (!INITIAL_RPC_KEYS.every((k) => Array.isArray(data[k]))) return null;
      const settings = {};
      data.settings.forEach((r) => { if (r && r.key) settings[r.key] = r.value; });
      return {
        trx: data.transactions, cats: data.categories, ents: data.entities,
        assets: data.assets, budgets: data.budgets, recurring: data.recurring,
        settings, snapData: data.snapshots, wallets: data.wallets,
        transfers: data.transfers, goalRows: data.goals,
        assetHistory: data.asset_history, goalHistory: data.goal_history,
        receiptAttachments: data.receipt_attachments.map(mapReceiptAttachmentRow)
      };
    } catch (_) {
      return null;
    }
  }

  async function getInitialData(options) {
    const includeTransactions = !options || options.includeTransactions !== false;
    const cutoff = new Date();
    cutoff.setFullYear(cutoff.getFullYear() - 5);
    const fetchReceiptAttachmentsSafe = async () => {
      // Tabel lampiran mungkin belum terpasang di produksi (migrasi
      // dipasang manual setelah merge): gagal = daftar kosong, aplikasi
      // jalan persis seperti sebelumnya.
      try {
        const rows = await fetchAll('transaction_attachments',
          'id,transaction_id,storage_path,mime_type,size_bytes,width,height,created_at', ['created_at', 'id']);
        return rows.map(mapReceiptAttachmentRow);
      } catch (_) { return []; }
    };
    // Jalur RPC dulu (satu round-trip); null = belum terpasang /
    // gagal / bentuk tidak dikenal -> 14 query lama persis seperti
    // sebelum langkah ini.
    let raw = await loadInitialRawViaRpc();
    if (!raw) {
    const [trx, cats, ents, assets, budgets, recurring, settings, snapRes, walletsRaw, transfers, goalRows, assetHistory, goalHistory, receiptAttachments] = await Promise.all([
      includeTransactions ? fetchAllOptionalCols('transactions', 'id,tanggal,tipe,kategori,nominal,keterangan,wallet_id,version,legacy_id,split_group_id,currency',
        'id,tanggal,tipe,kategori,nominal,keterangan,wallet_id,version,legacy_id', ['tanggal', 'id']) : Promise.resolve([]),
      fetchAll('categories', 'tipe,name', ['tipe', 'name']),
      fetchAll('entities', 'grp,name', ['grp', 'name']),
      fetchAll('assets', 'id,name,type,symbol,quantity,buy_price,value,version', ['name', 'id']),
      fetchAllOptionalCols('budgets', 'id,kategori,bulan,jumlah,rollover_enabled,rollover_cap,version', 'id,kategori,bulan,jumlah,version', ['bulan', 'kategori']),
      loadRecurringRows(),
      getSettings(),
      sb.from('portfolio_snapshots').select('tanggal,total_value,crypto_value,cash_value,other_value').gte('tanggal', ymd(cutoff)).order('tanggal', { ascending: true }),
      fetchWalletRows(),
      fetchTransfersAll(),
      fetchAll('financial_goals', 'id,name,target_amount,current_amount,target_date,created_at,version', ['created_at', 'id']),
      fetchAssetHistorySafe(),
      fetchGoalHistorySafe(),
      fetchReceiptAttachmentsSafe()
    ]);
    fail(snapRes.error);
    raw = { trx, cats, ents, assets, assetHistory, budgets, recurring, settings, snapData: snapRes.data, wallets: walletsRaw, transfers, goalRows, goalHistory, receiptAttachments };
    }

    // Pengguna baru tanpa dompet: buat dua dompet bawaan (perilaku
    // lama, berlaku di kedua jalur).
    if (raw.wallets.length === 0) {
      const { error: wErr } = await sb.from('wallets').insert([
        { name: 'BCA (m-banking)', kind: 'bank', sort: 1 },
        { name: 'Cash', kind: 'cash', sort: 2 }
      ]);
      fail(wErr);
      raw.wallets = await fetchAll('wallets', 'id,name,kind,opening_balance,sort,version', ['sort', 'name']);
    }

    const payrollDay = Number(raw.settings.payrollDay) || 1;
    return formatInitialDataPayload(raw, includeTransactions, payrollDay);
  }

  /* ============================================================
     OPTIMISTIC LOCKING (Gelombang 7c Item 2)
     - createConflictError(kind, details): error terstruktur untuk
       konflik tulis. `.code === 'MK_CONFLICT'`, `.conflict` membawa
       { kind, id, operation, mine, current, base, deletedByOther }.
       Pesan `.message` TIDAK PERNAH ditampilkan mentah ke pengguna
       — dialog di web/sync-conflict.js membaca `.conflict`, dan
       toUserErrorMessage memetakan kode ini ke kalimat umum sebagai
       jaring pengaman.
     - isConflictError(err): pengenal konflik (dipakai flush antrean
       offline + call-site, supaya konflik tidak diperlakukan sebagai
       kegagalan transient / error biasa).
     - loadVersionedRow(table, id, columns): baca SATU baris beserta
       `version`-nya — dipakai pola fetch-first handler: bila
       pemanggil tidak menyertakan expectedVersion, versi kini
       diambil dari server lalu update tetap bersyarat
       (WHERE version = ...), jadi pemanggil lama otomatis
       terlindungi tanpa perubahan.
     Helper ini tinggal di core (dimuat sebelum modul fitur) supaya
     handler supabase-* bisa memakainya tanpa bergantung pada urutan
     muat web/sync-conflict.js.
     ============================================================ */
  function createConflictError(kind, details) {
    const err = new Error('CONFLICT:' + String(kind || 'record'));
    err.code = 'MK_CONFLICT';
    err.conflict = Object.assign({ kind: String(kind || 'record') }, details || {});
    return err;
  }

  function isConflictError(err) {
    if (!err || typeof err !== 'object') return false;
    if (err.code === 'MK_CONFLICT') return true;
    return Boolean(err.conflict && typeof err.conflict === 'object' && err.conflict.kind);
  }

  async function loadVersionedRow(table, id, columns) {
    const { data, error } = await sb.from(table).select(columns).eq('id', id).maybeSingle();
    fail(error);
    return data || null;
  }

  // Menyelesaikan expectedVersion untuk satu operasi tulis:
  // 'force' = timpa yang disetujui pengguna (ambil versi kini);
  // angka = pakai apa adanya; undefined = fetch-first dari server.
  // Mengembalikan { expected, current } — current null bila baris
  // tidak ada (sudah dihapus di server).
  async function resolveExpectedVersion(table, id, columns, expectedVersion) {
    if (expectedVersion === 'force') {
      const current = await loadVersionedRow(table, id, columns);
      return { expected: current ? (Number(current.version) || 1) : null, current, force: true };
    }
    if (typeof expectedVersion === 'number' && Number.isFinite(expectedVersion)) {
      return { expected: expectedVersion, current: null, force: false };
    }
    const current = await loadVersionedRow(table, id, columns);
    return { expected: current ? (Number(current.version) || 1) : null, current, force: false };
  }

  window.__mkSb = {
    sb, fail, num, pad, ymd, ready, resolveReady: () => readyResolve(), showCoreNotice,
    fetchAll, getSettings, setSetting, cycleFor, syncPeriod, trxRow, trxFromRow,
    fetchCategoriesOnly, fetchEntitiesOnly, fetchBudgetsOnly, fetchWalletsOnly, transferFromRow, parseCurrencyRatesSetting,
    fetchWalletsAndTransfers, fetchAssetsOnly, fetchRecurringOnly, goalFromRow,
    createConflictError, isConflictError, loadVersionedRow, resolveExpectedVersion,
    MAX_NOMINAL,
    handlers: {
      getInitialData,
      // Gelombang 1 muat bertahap: agregat all-time server sebagai
      // pembanding bayangan. Migrasi RPC mungkin belum terpasang di
      // produksi (deploy web tidak menerapkan migrasi) — gagal =
      // null, aplikasi jalan persis seperti sebelumnya.
      getFinancialAggregates: async () => {
        try {
          const { data, error } = await sb.rpc('get_financial_aggregates');
          if (error) return null;
          return data || null;
        } catch (_) {
          return null;
        }
      }
    },
    // v3.20.30 (B1) — test/diagnostic surface sesi terikat PIN:
    // holder KEK sesi (memori saja) + kunci storage auth + adapter.
    // Dipakai modul PIN (ui-feat-account.js) dan tes
    // tests/pin-session-binding.test.js. KEK TIDAK PERNAH
    // diserialisasi — getter mengembalikan objek CryptoKey.
    setPinSessionKey: (kek, saltB64, iterations, pepper) => {
      pinSessionKeyHolder.kek = kek || null;
      pinSessionKeyHolder.saltB64 = saltB64 || null;
      pinSessionKeyHolder.iterations = Number(iterations) > 0 ? Math.floor(Number(iterations)) : 0;
      pinSessionKeyHolder.pepper = typeof pepper === 'string' ? pepper : '';
    },
    getPinSessionKey: () => pinSessionKeyHolder.kek,
    hasPinSessionKey: () => Boolean(pinSessionKeyHolder.kek),
    clearPinSessionKey: () => {
      pinSessionKeyHolder.kek = null;
      pinSessionKeyHolder.saltB64 = null;
      pinSessionKeyHolder.iterations = 0;
      pinSessionKeyHolder.pepper = '';
    },
    getAuthStorageKey: () => authStorageKey,
    pinSessionStorage: pinAwareStorage
  };
})();
