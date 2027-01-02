// @depends-on: error-messages.js, sync-conflict.js
/* global DB, Swal, refreshFromServer, getSwalClass, refreshNotificationBell, toUserErrorMessage, t */
/* ============================================================
   FEATURES — OFFLINE QUEUE & CALLSERVER WRAPPER
   ============================================================ */
(function (root) {
  'use strict';

  // Gelombang 5.3 (Q10): localToday() kanonis tinggal di
  // web/error-messages.js (dimuat pertama). Bila modul ini dimuat
  // sendiri tanpa itu (tes vm lama), sediakan implementasi lokal
  // yang sama agar modul tetap jalan — komponen lokal, JANGAN
  // toISOString() (UTC, geser hari di WIB). Di aplikasi ini
  // no-op karena error-messages.js sudah dimuat pertama.
  if (typeof root.localToday !== 'function') {
    root.localToday = function () {
      const d = new Date();
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    };
  }

  const LEGACY_QUEUE_KEY = 'mk_offline_tx_queue_v1';
  const OWNED_QUEUE_PREFIX = 'mk_offline_owned_v2:';
  const IDB_NAME = 'mykeuangan_offline_db';
  const IDB_VERSION = 4;
  const LEGACY_IDB_STORE = 'pending_transactions';
  const IDB_STORE = 'owned_pending_transactions';
  const IDB_SNAPSHOT_STORE = 'offline_snapshot';
  // Store baru (v3) untuk state cooldown/lockout PIN (T2). Sebelumnya state ini hanya
  // di localStorage (`mk_pin_lock_state_v1`) sehingga bisa dihapus dari DevTools dan
  // percobaan PIN menjadi tanpa batas. localStorage kini hanya fallback bila
  // IndexedDB tidak tersedia — lihat read/writePinLockState di ui-feat-account.js.
  const IDB_PIN_LOCK_STORE = 'pin_lock_state';
  const MAX_OFFLINE_RETRIES = 3;
  // Wave 3.5 §7: nomor urut monoton antrean (disimpan di localStorage
  // agar monoton lintas reload). Flush mengurutkan berdasarkan ini,
  // bukan berdasarkan getAll() IndexedDB (urut string localId) atau
  // mirror localStorage yang tidak berurutan.
  const OFFLINE_SEQ_KEY = 'mk_offline_seq_v1';
  function nextOfflineSeq() {
    try {
      const cur = Number(localStorage.getItem(OFFLINE_SEQ_KEY) || '0') || 0;
      const next = cur + 1;
      localStorage.setItem(OFFLINE_SEQ_KEY, String(next));
      return next;
    } catch (_) {
      return Date.now();
    }
  }
  function ensureOfflineSeq(item) {
    if (item && (item.seq === undefined || item.seq === null)) item.seq = nextOfflineSeq();
    return item;
  }
  function sortOfflineQueue(items) {
    return (items || []).slice().sort((a, b) => {
      const sa = (a && typeof a.seq === 'number') ? a.seq : Infinity;
      const sb = (b && typeof b.seq === 'number') ? b.seq : Infinity;
      if (sa !== sb) return sa - sb;
      const ca = Date.parse((a && a.createdAt) || '') || 0;
      const cb = Date.parse((b && b.createdAt) || '') || 0;
      if (ca !== cb) return ca - cb;
      return String((a && a.localId) || '') < String((b && b.localId) || '') ? -1 : 1;
    });
  }
  // Kunci ordering per target: update/delete atas transaksi yang sama,
  // transfer yang sama, dsb. Item gagal memblokir item lain dengan
  // kunci yang sama di flush yang sama (bukan seluruh antrean).
  function offlineTargetKey(item) {
    if (!item) return '';
    return String(item.targetId || item.localId || '');
  }
  // --- Optimistic locking (Gelombang 7c) ------------------------------
  // Tangkap versi + snapshot record saat edit DIBUAT (enqueue) — BUKAN
  // saat flush. Versi saat flush adalah versi kini server dan selalu
  // lolos (timpa diam-diam lagi). Bila record tidak ada di state lokal
  // DB (mis. konteks tes / record belum dimuat), kembalikan undefined
  // — handler memakai jalur fetch-first (perilaku lama untuk item
  // antrean peninggalan klien lama; item baru selalu membawa base).
  function findDbRecord(kind, key) {
    try {
      if (typeof DB === 'undefined' || !DB) return null;
      if (kind === 'transaction') return (DB.transactions || []).find((x) => String(x.id) === String(key)) || null;
      if (kind === 'goal') return (DB.goals || []).find((x) => String(x.id) === String(key)) || null;
      if (kind === 'recurring') return (DB.recurring || []).find((x) => String(x.id) === String(key)) || null;
      if (kind === 'wallet') return (DB.wallets || []).find((x) => String(x.id) === String(key)) || null;
      if (kind === 'budget') {
        return (DB.budgets || []).find((x) => String(x.kategori) === String(key && key.kategori) && String(x.bulan) === String(key && key.bulan)) || null;
      }
    } catch (_) { return null; }
    return null;
  }

  function captureBase(kind, key) {
    const rec = findDbRecord(kind, key);
    if (!rec) return { baseVersion: undefined, base: undefined };
    return {
      baseVersion: (typeof rec.version === 'number' ? rec.version : undefined),
      base: Object.assign({}, rec)
    };
  }

  // Argumen _rawCallServer untuk satu item antrean, TANPA versi
  // (dipakai saat konflik diparkir — resolver menambahkan 'force'
  // sendiri) dan DENGAN versi (dipakai flush normal).
  function queueCallArgs(op, item, payload) {
    if (op === 'api_updateTransaction') {
      return [item.targetId, Object.assign({}, payload, item.base ? { __base: item.base } : {})];
    }
    if (op === 'api_deleteTransaction') return [item.targetId];
    if (payload && Array.isArray(payload.args)) {
      const args = payload.args.slice();
      if (op === 'api_saveGoal' || op === 'api_saveRecurring') {
        const first = Object.assign({}, args[0] || {}, item.base ? { __base: item.base } : {});
        return [first].concat(args.slice(1));
      }
      return args;
    }
    return [Object.assign({}, payload)];
  }

  function queueCallArgsWithVersion(op, item, payload) {
    const args = queueCallArgs(op, item, payload);
    if (op === 'api_updateTransaction' || op === 'api_deleteTransaction') return args.concat([item.baseVersion]);
    if (op === 'api_saveBudget') return args.concat([item.baseVersion, item.base]);
    if (op === 'api_saveGoal' || op === 'api_saveRecurring') return args.concat([item.baseVersion]);
    return args;
  }

  function getSyncConflictApi() {
    const feat = root.__mkFeat || {};
    return feat.syncConflict || null;
  }

  // Menerapkan pilihan pengguna atas SATU konflik terparkir (dipakai
  // promptParkedSyncConflicts setelah flush). Mengembalikan payload
  // refresh dari handler (atau null bila pilihan = pakai versi terbaru).
  async function resolveParkedSyncConflict(conflict, choice) {
    const owner=requireQueueOwner(conflict?.ownerId);
    if (conflict?.ownerId!==owner) throw new Error('Pemilik konflik tidak cocok.');
    const sc = getSyncConflictApi();
    if (!sc) return null;
    const built = sc.buildForceArgs(conflict, choice);
    if (!built) return null;
    if(root.__mkSb?.sb?.auth?.getSession){
      const {data,error}=await root.__mkSb.sb.auth.getSession();
      if(error||data?.session?.user?.id!==owner) throw new Error('Sesi konflik berubah.');
    }
    requireQueueOwner(owner);
    root.__mkQueueDispatchOwner=owner;
    try {
      // Review L2: peta gram server terkini dibaca SEBELUM tulis apa pun
      // (gagal baca = konflik tetap terparkir, tidak ada yang berubah).
      // Patch gram yang base-nya sudah tidak sama dengan server dilewati.
      const hasFollowUps = Array.isArray(conflict && conflict.followUps) && conflict.followUps.length > 0
        && (choice === 'mine' || choice === 'merge');
      let currentGrams = null;
      if (hasFollowUps) {
        const g = await root._rawCallServer('api_getGoalGoldGrams');
        requireQueueOwner(owner);
        currentGrams = (g && g.goalGoldGrams && typeof g.goalGoldGrams === 'object') ? g.goalGoldGrams : {};
      }
      let res=await root._rawCallServer(built.callOp,...built.callArgs);
      requireQueueOwner(owner);
      // v3.40 (R2): patch gram yang ditahan bersama konflik goal-nya
      // dikirim sesudah goal tersimpan, hanya untuk pilihan yang
      // mempertahankan perubahan pengguna. Gagal = konflik tetap
      // terparkir; ulang 'mine' aman (goal force + patch gram idempoten).
      const followUps = hasFollowUps && typeof sc.buildFollowUpCalls === 'function'
        ? sc.buildFollowUpCalls(conflict, choice, currentGrams) : [];
      for (const f of followUps) {
        const extra=await root._rawCallServer(f.callOp,...f.callArgs);
        requireQueueOwner(owner);
        if (extra && typeof extra === 'object') res = Object.assign({}, res || {}, extra);
      }
      return res||null;
    } finally {root.__mkQueueDispatchOwner='';}
  }

  // v3.40 (R2): saat api_saveGoal dari antrean konflik, patch gram
  // target emas (api_saveGoalGoldGrams) untuk goal yang sama — target
  // 'goal:<id>' — yang mengantre SESUDAHNYA ditahan dari flush ini dan
  // dibawa konfliknya sebagai followUps, sampai api_saveGoal berikutnya
  // untuk goal itu (patch sesudahnya milik simpanan goal itu). Payload
  // yang gagal didekripsi tidak bisa dibawa: itemnya tetap di antrean,
  // targetnya diblokir di flush ini.
  async function holdGoalGoldPatchesForConflict(pendingItems, goalItem, heldLocalIds, blockedTargets) {
    const target = offlineTargetKey(goalItem);
    const held = [];
    if (!target) return held;
    const start = pendingItems.indexOf(goalItem);
    for (const queued of pendingItems.slice(start + 1)) {
      const queuedOp = queued.op || 'api_addTransaction';
      if (offlineTargetKey(queued) !== target) continue;
      if (queuedOp === 'api_saveGoal') break;
      if (queuedOp !== 'api_saveGoalGoldGrams' || heldLocalIds.has(queued.localId)) continue;
      const queuedPayload = await decryptQueuePayload(queued);
      if (!queuedPayload) { blockedTargets.add(target); continue; }
      heldLocalIds.add(queued.localId);
      held.push({
        item: queued,
        followUp: { op: queuedOp, args: queueCallArgs(queuedOp, queued, queuedPayload) }
      });
    }
    // Review L2: catat entri gram server goal ini sebagai `base` di
    // follow-up pertama. Gagal baca = base tidak tercatat, dan saat
    // konflik diputuskan patch ini dilewati (tidak menimpa buta).
    if (held.length) {
      try {
        const g = await root._rawCallServer('api_getGoalGoldGrams');
        const map = g && g.goalGoldGrams && typeof g.goalGoldGrams === 'object' ? g.goalGoldGrams : {};
        const goalId = target.slice('goal:'.length);
        held[0].followUp.base = Object.prototype.hasOwnProperty.call(map, goalId) ? map[goalId] : null;
      } catch (err) {
        console.warn('Gram server untuk konflik goal tidak terbaca:', err);
      }
    }
    return held;
  }

  let isFlushingOffline = false;
  let offlineDbPromise = null;

  // Owner comes from the verified login flow, never the last-used account in storage.
  function queueOwner() {
    return typeof root.__mkAuthUserId === 'string' ? root.__mkAuthUserId : '';
  }
  function requireQueueOwner(expected = queueOwner()) {
    if (!expected || queueOwner() !== expected) throw new Error('Sesi antrean offline tidak tersedia atau berubah. Data tidak dikirim.');
    return expected;
  }
  function queueKey(owner, localId) {
    return OWNED_QUEUE_PREFIX + encodeURIComponent(owner) + ':' + encodeURIComponent(localId);
  }
  function validEnvelope(row, owner) {
    return row && row.ownerId === owner && typeof row.localId === 'string' &&
      row.key === queueKey(owner,row.localId) && Number.isSafeInteger(row.revision) &&
      (row.deleted === true || (row.item && row.item.ownerId === owner && row.item.localId === row.localId));
  }
  function readJournal(owner) {
    if (!owner) return [];
    const prefix = OWNED_QUEUE_PREFIX + encodeURIComponent(owner) + ':';
    const rows = [];
    for (let i=0; i<localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(prefix)) continue;
      const row = JSON.parse(localStorage.getItem(key));
      if (!validEnvelope(row,owner) || row.key !== key) throw new Error('Antrean offline rusak; data dipertahankan untuk pemulihan.');
      rows.push(row);
    }
    return rows;
  }
  function persistJournal(row) {
    const value = JSON.stringify(row);
    const prior=localStorage.getItem(row.key);
    if(prior){
      const existing=JSON.parse(prior);
      if(existing.revision>row.revision || (existing.revision===row.revision && prior!==value)) throw new Error('Konflik penyimpanan antrean offline. Data dipertahankan untuk pemulihan.');
    }
    localStorage.setItem(row.key,value);
    if (localStorage.getItem(row.key) !== value) throw new Error('Penyimpanan antrean offline gagal.');
  }
  function mergeQueueRecords(a,b) {
    const rows = new Map();
    for (const row of [...a,...b]) {
      const prev = rows.get(row.key);
      if (!prev || row.revision > prev.revision) rows.set(row.key,row);
      else if (row.revision === prev.revision && JSON.stringify(prev) !== JSON.stringify(row)) {
        // Do not select a financial payload arbitrarily.
        throw new Error('Konflik penyimpanan antrean offline. Data dipertahankan untuk pemulihan.');
      }
    }
    return [...rows.values()];
  }
  function activeQueue(rows) {
    return sortOfflineQueue(rows.filter(x=>!x.deleted).map(x=>x.item));
  }
  function readLocalQueue() {
    try { return activeQueue(readJournal(queueOwner())); } catch (_) { return []; }
  }

  function openOfflineDb() {
    if (!root.indexedDB) return Promise.resolve(null);
    if (offlineDbPromise) return offlineDbPromise;
    offlineDbPromise = new Promise((resolve) => {
      try {
        const req = root.indexedDB.open(IDB_NAME, IDB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(LEGACY_IDB_STORE)) db.createObjectStore(LEGACY_IDB_STORE, { keyPath: 'localId' });
          if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE, { keyPath: 'key' });
          if (!db.objectStoreNames.contains(IDB_SNAPSHOT_STORE)) {
            db.createObjectStore(IDB_SNAPSHOT_STORE, { keyPath: 'key' });
          }
          if (!db.objectStoreNames.contains(IDB_PIN_LOCK_STORE)) {
            db.createObjectStore(IDB_PIN_LOCK_STORE, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            try { db.close(); } catch (_) { /* ignore */ }
            offlineDbPromise = null;
          };
          db.onclose = () => { offlineDbPromise = null; };
          resolve(db);
        };
        req.onerror = () => {
          offlineDbPromise = null;
          resolve(null);
        };
        req.onblocked = () => { offlineDbPromise = null; resolve(null); };
      } catch (_) {
        offlineDbPromise = null;
        resolve(null);
      }
    });
    return offlineDbPromise;
  }

  /* ============================================================
     KRIPTO PIN / DEK (K2) — satu-satunya implementasi kanonis.
     Dipakai ui-feat-account.js (pembuatan/unwrap DEK) dan
     ui-feat-cache.js (snapshot) lewat `__mkFeat.pinCrypto`.
     Desain envelope (ikuti persis, jangan diubah sepihak):
     - DEK: kunci AES-GCM 256-bit acak, dibuat saat PIN pertama diset.
     - KEK: PBKDF2(PIN ber-domain `mk-data-key:`, salt acak 16 byte,
       600.000 iterasi, SHA-256) -> AES-GCM 256. Domain berbeda dari
       hash verifikasi PIN (`derivePinHash`), jadi KEK != hash PIN.
       Gelombang 7b: 600.000 iterasi mengikuti rekomendasi OWASP
       (PBKDF2-HMAC-SHA256); wrap lama 100.000 iterasi tetap bisa
       dibuka (`unwrapPinDataKey` memakai `wrap.iterations`) dan
       dibungkus ulang ke 600.000 saat unlock berikutnya
       (lihat `migratePinDataKeyWrapIterations` di ui-feat-account.js).
     - DEK dibungkus (wrap) dengan KEK via AES-GCM (IV acak 12 byte);
       hasil wrap + salt + IV disimpan di localStorage
       `mk_pin_data_key_wrap` (lihat ui-feat-account.js). DEK hasil
       unwrap HANYA di memori, tidak pernah di localStorage/IndexedDB.
     - Data (snapshot/antrean) dienkripsi dengan DEK, AES-GCM,
       IV acak per simpan/per item; envelope `{iv, ct}` base64.
     ============================================================ */
  function pinCryptoBytesToB64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function pinCryptoB64ToBytes(b64) {
    const bin = atob(String(b64 || ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function pinCryptoSubtle() {
    const subtle = root.crypto && root.crypto.subtle;
    if (!subtle) throw new Error('Web Crypto tidak tersedia pada perangkat ini.');
    return subtle;
  }

  function pinCryptoRandomBytes(n) {
    const bytes = new Uint8Array(n);
    root.crypto.getRandomValues(bytes);
    return bytes;
  }

  // Gelombang 7b: KEK PBKDF2 600.000 iterasi (OWASP, PBKDF2-HMAC-SHA256).
  // Wrap lama menyimpan `iterations: 100000`; unwrap menghormati angka
  // itu agar data lama tetap bisa dibuka, wrap baru selalu 600.000.
  const PIN_KEK_PBKDF2_ITERATIONS = 600000;
  const PIN_KEK_PBKDF2_LEGACY_ITERATIONS = 100000;

  async function derivePinKek(pin, saltBytes, iterations) {
    const subtle = pinCryptoSubtle();
    const iters = Number(iterations) > 0 ? Math.floor(Number(iterations)) : PIN_KEK_PBKDF2_ITERATIONS;
    const keyMat = await subtle.importKey('raw', new TextEncoder().encode('mk-data-key:' + String(pin || '')), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey(
      { name: 'PBKDF2', salt: saltBytes, iterations: iters, hash: 'SHA-256' },
      keyMat,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  // v3.20.30 (B1) — KEK SESI: turunan PIN yang sama kuatnya dengan KEK
  // data (PBKDF2 600.000, SHA-256) tapi domain BERBEDA
  // (`mk-session-key:` vs `mk-data-key:`), supaya kunci yang
  // mengenkripsi token sesi Supabase tidak pernah sama dengan kunci
  // yang mengenkripsi data lokal / kunci Gemini, walau PIN-nya sama.
  // Dipakai storage adapter Supabase (web/supabase-core.js) lewat
  // `__mkSb.setPinSessionKey`, dan pengikat sesi di
  // web/ui-feat-account.js. KEK sesi hanya di memori; salt-nya
  // tersimpan di dalam envelope sesi (`mk-pin-session-v1:`).
  async function derivePinSessionKek(pin, saltBytes, iterations) {
    const subtle = pinCryptoSubtle();
    const iters = Number(iterations) > 0 ? Math.floor(Number(iterations)) : PIN_KEK_PBKDF2_ITERATIONS;
    const keyMat = await subtle.importKey('raw', new TextEncoder().encode('mk-session-key:' + String(pin || '')), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey(
      { name: 'PBKDF2', salt: saltBytes, iterations: iters, hash: 'SHA-256' },
      keyMat,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function wrapPinDataKey(dek, pin) {
    const salt = pinCryptoRandomBytes(16);
    const iv = pinCryptoRandomBytes(12);
    const kek = await derivePinKek(pin, salt);
    const rawDek = await pinCryptoSubtle().exportKey('raw', dek);
    const wrapped = await pinCryptoSubtle().encrypt({ name: 'AES-GCM', iv }, kek, rawDek);
    return {
      format: 'mk-pin-dek-wrap-v1',
      kdf: 'PBKDF2-SHA256',
      iterations: PIN_KEK_PBKDF2_ITERATIONS,
      salt: pinCryptoBytesToB64(salt),
      iv: pinCryptoBytesToB64(iv),
      wrappedKey: pinCryptoBytesToB64(new Uint8Array(wrapped))
    };
  }

  async function unwrapPinDataKey(wrap, pin) {
    const w = wrap && typeof wrap === 'object' ? wrap : {};
    if (w.format !== 'mk-pin-dek-wrap-v1') throw new Error('Format wrap kunci PIN tidak dikenali.');
    const salt = pinCryptoB64ToBytes(w.salt);
    const iv = pinCryptoB64ToBytes(w.iv);
    const wrapped = pinCryptoB64ToBytes(w.wrappedKey);
    // Gelombang 7b: hormati iterasi yang tersimpan di wrap. Wrap lama
    // (100.000, atau tanpa field `iterations` sama sekali) dibuka dengan
    // 100.000 — migrasi ke 600.000 dilakukan pemanggil setelah unwrap
    // berhasil, bukan di sini.
    const iterations = Number(w.iterations) > 0 ? Math.floor(Number(w.iterations)) : PIN_KEK_PBKDF2_LEGACY_ITERATIONS;
    const kek = await derivePinKek(pin, salt, iterations);
    const rawDek = await pinCryptoSubtle().decrypt({ name: 'AES-GCM', iv }, kek, wrapped);
    return pinCryptoSubtle().importKey('raw', rawDek, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  }

  async function encryptWithPinDek(dek, plaintext) {
    const iv = pinCryptoRandomBytes(12);
    const ct = await pinCryptoSubtle().encrypt({ name: 'AES-GCM', iv }, dek, new TextEncoder().encode(String(plaintext)));
    return { iv: pinCryptoBytesToB64(iv), ct: pinCryptoBytesToB64(new Uint8Array(ct)) };
  }

  async function decryptWithPinDek(dek, envelope) {
    const env = envelope && typeof envelope === 'object' ? envelope : {};
    const plainBuf = await pinCryptoSubtle().decrypt(
      { name: 'AES-GCM', iv: pinCryptoB64ToBytes(env.iv) },
      dek,
      pinCryptoB64ToBytes(env.ct)
    );
    return new TextDecoder().decode(plainBuf);
  }

  const pinCrypto = {
    bytesToB64: pinCryptoBytesToB64,
    b64ToBytes: pinCryptoB64ToBytes,
    randomBytes: pinCryptoRandomBytes,
    derivePinKek,
    // v3.20.30 (B1): KEK sesi terpisah domain (lihat derivePinSessionKek).
    derivePinSessionKek,
    wrapPinDataKey,
    unwrapPinDataKey,
    encryptWithDek: encryptWithPinDek,
    decryptWithDek: decryptWithPinDek,
    // v3.20.30 (B1): alias generik — encryptWithPinDek/decryptWithPinDek
    // menerima CryptoKey apa pun; alias ini dipakai pengikat sesi supaya
    // nama tidak menyesatkan (kuncinya KEK sesi, bukan DEK).
    encryptWithKey: encryptWithPinDek,
    decryptWithKey: decryptWithPinDek,
    // Gelombang 7b: target iterasi KEK (dipakai migrasi wrap di
    // ui-feat-account.js); wrap baru selalu memakai angka ini.
    KEK_ITERATIONS: PIN_KEK_PBKDF2_ITERATIONS,
    KEK_LEGACY_ITERATIONS: PIN_KEK_PBKDF2_LEGACY_ITERATIONS,
    // v3.20.30 (B1): target iterasi KEK sesi (sama dengan KEK data).
    SESSION_KEK_ITERATIONS: PIN_KEK_PBKDF2_ITERATIONS
  };

  // DEK tinggal di memori di ui-feat-account.js; file ini hanya mengaksesnya
  // lewat getter agar tidak ada salinan kunci di tempat lain.
  function getPinDataKey() {
    const feat = root.__mkFeat || {};
    return typeof feat.getPinDataKey === 'function' ? feat.getPinDataKey() : null;
  }

  function isPinSet() {
    try { return Boolean(localStorage.getItem('mk_app_pin_hash')); } catch (_) { return false; }
  }

  // State cooldown PIN (T2) di IndexedDB, store `pin_lock_state`, record key 'state'.
  async function readPinLockStateIdb() {
    const db = await openOfflineDb();
    if (!db || !db.objectStoreNames.contains(IDB_PIN_LOCK_STORE)) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_PIN_LOCK_STORE, 'readonly');
        const req = tx.objectStore(IDB_PIN_LOCK_STORE).get('state');
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function writePinLockStateIdb(state) {
    const db = await openOfflineDb();
    if (!db || !db.objectStoreNames.contains(IDB_PIN_LOCK_STORE)) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_PIN_LOCK_STORE, 'readwrite');
        tx.objectStore(IDB_PIN_LOCK_STORE).put(Object.assign({ key: 'state' }, state || {}));
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  // --- Enkripsi payload antrean (K2) -------------------------------------
  // Hanya field `payload` tiap item yang dienkripsi (AES-GCM + DEK, IV acak
  // per item, disimpan sebagai `{__enc: 1, iv, ct}` base64). Field envelope
  // (`localId`, `op`, `targetId`, `failed`, `retryCount`, `createdAt`,
  // `lastError`) tetap plaintext agar penghitung antrean, pill status, dan
  // logika flush tetap bekerja tanpa dekripsi.
  function isEncryptedPayload(p) {
    return Boolean(p && typeof p === 'object' && p.__enc === 1 && typeof p.iv === 'string' && typeof p.ct === 'string');
  }

  async function encryptQueuePayload(payload) {
    if (!payload || typeof payload !== 'object') return payload;
    if (isEncryptedPayload(payload)) return payload;
    const dek = getPinDataKey();
    if (!dek) return payload; // Belum ada PIN / masih terkunci: tetap plaintext,
    // dimigrasikan ke terenkripsi saat unlock (migrateQueueToEncrypted).
    try {
      const env = await encryptWithPinDek(dek, JSON.stringify(payload));
      return { __enc: 1, iv: env.iv, ct: env.ct };
    } catch (_) {
      return payload;
    }
  }

  // Mengembalikan objek payload terdekripsi, atau `null` bila payload
  // terenkripsi tapi DEK tidak tersedia / dekripsi gagal. Payload plaintext
  // lama dikembalikan apa adanya.
  async function decryptQueuePayload(item) {
    if (item?.ownerId && item.ownerId!==queueOwner()) return null;
    const p = item && item.payload;
    if (!p) return null;
    if (!isEncryptedPayload(p)) return p;
    const dek = getPinDataKey();
    if (!dek) return null;
    try {
      return JSON.parse(await decryptWithPinDek(dek, p));
    } catch (_) {
      return null;
    }
  }

  // The per-item local journal is written and verified first. IDB is a
  // second durable copy; never acknowledge a write before its transaction settles.
  // A failed IDB transaction leaves the verified journal intact.
  async function putQueueRecord(db,row) {
    if (!db) return false;
    return new Promise(resolve=>{
      try {
        const tx=db.transaction(IDB_STORE,'readwrite');
        tx.oncomplete=()=>resolve(true);
        tx.onabort=tx.onerror=()=>resolve(false);
        tx.objectStore(IDB_STORE).put(row);
      } catch (_) { resolve(false); }
    });
  }
  async function readIdbQueue(db,owner) {
    if (!db) return [];
    return new Promise((resolve,reject)=>{
      try {
        const tx=db.transaction(IDB_STORE,'readonly');
        const req=tx.objectStore(IDB_STORE).getAll();
        req.onsuccess=()=>{
          const rows=(req.result||[]).filter(x=>x?.ownerId===owner);
          if (rows.some(x=>!validEnvelope(x,owner))) reject(new Error('Antrean IndexedDB rusak; data dipertahankan.'));
          else resolve(rows);
        };
        req.onerror=()=>reject(new Error('Antrean IndexedDB tidak dapat dibaca.'));
      } catch (e) { reject(e); }
    });
  }
  const queueStoreChains=new Map();
  async function queueStoreLock(owner,fn) {
    if (navigator.locks?.request) return navigator.locks.request('mykeuangan-queue-store:'+owner,fn);
    const previous=queueStoreChains.get(owner)||Promise.resolve();
    const next=previous.catch(()=>{}).then(fn);
    queueStoreChains.set(owner,next);
    try { return await next; } finally {
      if(queueStoreChains.get(owner)===next) queueStoreChains.delete(owner);
    }
  }
  async function writeQueueRecord(owner,localId,item,deleted) {
    return queueStoreLock(owner,async()=>{
      requireQueueOwner(owner);
      const db=await openOfflineDb();
      requireQueueOwner(owner);
      const key=queueKey(owner,localId);
      const local=readJournal(owner);
      const remote=await readIdbQueue(db,owner);
      requireQueueOwner(owner);
      const prior=mergeQueueRecords(local,remote).find(x=>x.key===key);
      // A tombstone is retained in both stores. No stale copy can revive it.
      const row={key,ownerId:owner,localId,revision:Math.max(Date.now(),(prior?.revision||0)+1),deleted:!!deleted,item:deleted?null:item};
      persistJournal(row);
      const committed=await putQueueRecord(db,row);
      return {row,committed:!root.indexedDB || committed};
    });
  }
  async function saveOfflineQueueItemRaw(item,owner=queueOwner()) {
    requireQueueOwner(owner);
    if (item.ownerId && item.ownerId!==owner) throw new Error('Pemilik antrean tidak cocok.');
    return writeQueueRecord(owner,item.localId,{...item,ownerId:owner},false);
  }
  async function saveOfflineQueueItem(item,owner=queueOwner()) {
    requireQueueOwner(owner);
    const stored=ensureOfflineSeq({...item,ownerId:owner});
    if (item.ownerId && item.ownerId!==owner) throw new Error('Pemilik antrean tidak cocok.');
    if (stored.payload) {
      const protectedPayload=await encryptQueuePayload(stored.payload);
      if (isPinSet() && !isEncryptedPayload(protectedPayload)) throw new Error('Buka PIN sebelum menyimpan perubahan offline.');
      stored.payload=protectedPayload;
    }
    requireQueueOwner(owner);
    await saveOfflineQueueItemRaw(stored,owner);
  }
  async function removeOfflineQueueItem(localId,owner=queueOwner()) {
    requireQueueOwner(owner);
    return writeQueueRecord(owner,localId,null,true);
  }
  async function getOfflineQueueItems(owner=queueOwner(),requireReconciled=false) {
    if (!owner) return [];
    return queueStoreLock(owner,async()=>{
      requireQueueOwner(owner);
      const db=await openOfflineDb();
      if(requireReconciled && root.indexedDB && !db) throw new Error('IndexedDB belum tersedia; sinkronisasi ditunda.');
      const rows=mergeQueueRecords(readJournal(owner),await readIdbQueue(db,owner));
      requireQueueOwner(owner);
      // Reconcile in both directions. Retain tombstones and do not overwrite
      // unrelated accounts or unowned legacy queues.
      for (const row of rows) {
        requireQueueOwner(owner);
        if (localStorage.getItem(row.key)!==JSON.stringify(row)) persistJournal(row);
        const committed=await putQueueRecord(db,row);
        if(requireReconciled && db && !committed) throw new Error('Rekonsiliasi IndexedDB belum berhasil; sinkronisasi ditunda.');
      }
      requireQueueOwner(owner);
      return activeQueue(rows);
    });
  }
  async function getLegacyQueueCount() {
    const ids=new Set();
    try {
      const local=JSON.parse(localStorage.getItem(LEGACY_QUEUE_KEY)||'[]');
      if (Array.isArray(local)) for (const item of local) if (item?.localId) ids.add(item.localId);
    } catch (_) { return null; }
    const db=await openOfflineDb();
    if (db) {
      const items=await new Promise(resolve=>{
        try {
          const req=db.transaction(LEGACY_IDB_STORE,'readonly').objectStore(LEGACY_IDB_STORE).getAll();
          req.onsuccess=()=>resolve(req.result||[]);
          req.onerror=()=>resolve(null);
        } catch (_) { resolve(null); }
      });
      if (!items) return null;
      for (const item of items) if (item?.localId) ids.add(item.localId);
    }
    return ids.size;
  }

  // Expired or missing session is recoverable; preserve queued items and retry budget.
  function isSessionUnavailable(err) {
    const code = String(err?.code || '');
    return err?.status === 401 || ['PGRST301','PGRST302','PGRST303','session_not_found','refresh_token_not_found'].includes(code);
  }

  function isNetworkOfflineError(err) {
    if (!navigator.onLine) return true;
    const msg = String((err && err.message) || err || '').toLowerCase();
    return msg.includes('failed to fetch') || msg.includes('networkerror') || msg.includes('load failed');
  }

  // Gelombang 6 (U14): pil "Offline" di header tidak menjelaskan apa-apa
  // (penjelasan hanya di atribut title yang tak muncul saat disentuh di
  // HP). Saat pertama kali masuk mode offline, tampilkan toast sekali per
  // sesi offline — pola .mk-toast yang sama seperti toast pembaruan PWA
  // (ui-pro-quick.js): tombol tutup + hilang otomatis. Sekali per sesi
  // supaya tidak spam tiap perubahan status; flag direset saat online.
  let offlineToastShown = false;
  function showOfflineToastOnce() {
    if (offlineToastShown || typeof document === 'undefined') return;
    offlineToastShown = true;
    if (document.getElementById('mkOfflineToast')) return;
    const toast = document.createElement('div');
    toast.id = 'mkOfflineToast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('data-open', 'false');
    toast.className = 'mk-toast fixed left-4 right-4 sm:left-auto sm:right-4 z-50 sm:max-w-sm bg-slate-900 dark:bg-white text-white dark:text-slate-900 rounded-2xl shadow-2xl p-3.5 flex items-center gap-3 border border-slate-700 dark:border-slate-200';
    const icon = document.createElement('i');
    icon.className = 'ph ph-wifi-slash text-xl text-amber-400 dark:text-amber-700 shrink-0';
    icon.setAttribute('aria-hidden', 'true');
    const body = document.createElement('div');
    body.className = 'min-w-0 flex-1 text-xs';
    const title = document.createElement('p');
    title.className = 'font-bold';
    title.textContent = 'Anda offline';
    const sub = document.createElement('p');
    sub.className = 'opacity-80 text-xs';
    sub.textContent = 'Transaksi tersimpan di perangkat dan akan terkirim otomatis saat online.';
    body.append(title, sub);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Tutup');
    closeBtn.className = 'w-8 h-8 rounded-lg opacity-75 hover:opacity-100 flex items-center justify-center shrink-0';
    const closeIcon = document.createElement('i');
    closeIcon.className = 'ph ph-x';
    closeIcon.setAttribute('aria-hidden', 'true');
    closeBtn.appendChild(closeIcon);
    toast.append(icon, body, closeBtn);
    document.body.appendChild(toast);
    if (typeof root.requestAnimationFrame === 'function') {
      root.requestAnimationFrame(() => toast.setAttribute('data-open', 'true'));
    } else {
      toast.setAttribute('data-open', 'true');
    }
    const dismiss = () => {
      toast.setAttribute('data-open', 'false');
      root.setTimeout(() => toast.remove(), 190);
    };
    closeBtn.addEventListener('click', dismiss);
    root.setTimeout(dismiss, 6000);
  }

  function handleOfflineEvent() {
    updateNetworkStatusPill();
    showOfflineToastOnce();
  }

  function handleOnlineEvent() {
    offlineToastShown = false;
    updateNetworkStatusPill();
  }

  function updateNetworkStatusPill() {
    const pill = document.getElementById('networkStatusPill');
    if (!pill) return;
    let queue;
    try { queue=activeQueue(readJournal(queueOwner())); }
    catch (_) {
      pill.classList.remove('hide');
      pill.textContent='Antrean perlu pemulihan';
      pill.setAttribute('aria-label', pill.textContent);
      pill.title='Data tetap disimpan; jangan hapus storage browser.';
      return;
    }
    const pendingCount = queue.filter((x) => !x.failed).length;
    const failedCount = queue.filter((x) => x.failed).length;
    const offline = !navigator.onLine;
    if (!offline && pendingCount === 0 && failedCount === 0) {
      pill.classList.add('hide');
      pill.textContent = '';
      pill.removeAttribute('title');
      return;
    }
    pill.classList.remove('hide');
    pill.textContent = '';
    const icon = document.createElement('i');
    icon.className = offline
      ? 'ph-bold ph-wifi-slash text-sm'
      : (failedCount > 0 ? 'ph-bold ph-warning-circle text-sm' : 'ph-bold ph-arrows-clockwise text-sm');
    icon.setAttribute('aria-hidden', 'true');
    const txt = document.createElement('span');
    if (offline) {
      const total = pendingCount + failedCount;
      txt.textContent = total > 0 ? `Offline (${total})` : 'Offline';
    } else if (failedCount > 0) {
      txt.textContent = pendingCount > 0 ? `Gagal (${failedCount}) · ${pendingCount}` : `Gagal (${failedCount})`;
    } else {
      txt.textContent = `Sync (${pendingCount})`;
    }
    const toneClass = offline
      ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
      : (failedCount > 0
        ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
        : 'border-brand/40 bg-brand/10 text-brand dark:text-brand-ink');
    pill.className = 'inline-flex items-center gap-1 h-11 px-2.5 rounded-xl border text-xs font-bold transition-colors shrink-0 ' + toneClass;
    pill.title = offline
      ? 'Mode offline aktif — transaksi baru tersimpan lokal'
      : (failedCount > 0 ? 'Ada transaksi offline gagal sinkronisasi — klik untuk kelola' : 'Klik untuk menyinkronkan antrean offline');
    pill.setAttribute('aria-label', txt.textContent);
    pill.append(icon, txt);
  }

  async function recordOfflineFailure(item, err) {
    const nextRetry = (Number(item.retryCount) || 0) + 1;
    const isFailed = nextRetry >= MAX_OFFLINE_RETRIES;
    const errMsg = (typeof toUserErrorMessage === 'function' ? toUserErrorMessage(err) : String((err && err.message) || err || 'Ditolak server')).slice(0, 180);
    await saveOfflineQueueItem(Object.assign({}, item, {
      retryCount: nextRetry,
      failed: isFailed,
      lastError: errMsg,
      lastTriedAt: new Date().toISOString()
    }));
    return { isFailed, errMsg };
  }

  async function promptFailedOfflineQueue(failedCount, sampleError) {
    if (typeof Swal === 'undefined' || failedCount <= 0) return;
    const owner=queueOwner();
    const res = await Swal.fire({
      icon: 'warning',
      title: `${failedCount} transaksi offline gagal`,
      text: sampleError
        ? `Server menolak sinkronisasi: ${sampleError}. Coba ulang sekarang atau buang item bermasalah?`
        : 'Sebagian antrean offline ditolak server berulang kali. Coba ulang sekarang atau buang item bermasalah?',
      showCancelButton: true,
      showDenyButton: true,
      confirmButtonText: 'Coba Ulang',
      denyButtonText: 'Hapus yang Gagal',
      cancelButtonText: 'Tutup',
      customClass: { popup: getSwalClass() }
    });
    if (queueOwner()!==owner) return;
    if (res.isConfirmed) await retryFailedOfflineItems();
    else if (res.isDenied) await discardFailedOfflineItems();
  }

  async function retryFailedOfflineItems() {
    const owner=queueOwner();
    const queue = await getOfflineQueueItems(owner);
    const failed = queue.filter((x) => x.failed);
    for (const item of failed) {
      await saveOfflineQueueItem(Object.assign({}, item, { retryCount: 0, failed: false, lastError: '' }),owner);
    }
    updateNetworkStatusPill();
    return flushOfflineQueue(false);
  }

  async function discardFailedOfflineItems() {
    const owner=queueOwner();
    const queue = await getOfflineQueueItems(owner);
    const failed = queue.filter((x) => x.failed);
    for (const item of failed) {
      await removeOfflineQueueItem(item.localId,owner);
      if (typeof DB !== 'undefined' && Array.isArray(DB.transactions)) {
        DB.transactions = DB.transactions.filter((tx) => tx.id !== item.localId);
      }
    }
    updateNetworkStatusPill();
    if (typeof refreshNotificationBell === 'function') refreshNotificationBell();
    if (typeof root.renderAll === 'function' && root.isDataReady) root.renderAll();
    return failed.length;
  }

  async function flushOfflineQueue(silent, delivery) {
    if (isFlushingOffline || queueMutating || !navigator.onLine) return 0;
    // Acquire before the first await. Web Locks also coordinates supported
    // browsers across tabs; unsupported browsers still get a per-tab guard.
    isFlushingOffline = true;
    let result = 0;
    const owner=queueOwner();
    let deferredPrompt = null;
    const deferPrompt = (...args) => { deferredPrompt = args; };
    try {
      if (navigator.locks && typeof navigator.locks.request === 'function') {
        result = await navigator.locks.request('mykeuangan-offline-flush', { ifAvailable: true },
          lock => lock && queueOwner()===owner ? flushOfflineQueueLocked(silent, deferPrompt, delivery) : 0);
      } else {
        result = await flushOfflineQueueLocked(silent, deferPrompt, delivery);
      }
    } finally {
      isFlushingOffline = false;
    }
    // Dialog may call retryFailedOfflineItems, so it must run outside the lock.
    if (deferredPrompt && queueOwner()===owner) await promptFailedOfflineQueue(...deferredPrompt);
    return result;
  }

  async function flushOfflineQueueLocked(silent, deferPrompt, delivery) {
    const owner=queueOwner();
    if (!owner) return 0;
    let queue;
    try { queue=await getOfflineQueueItems(owner,true); }
    catch (err) { console.warn('Sinkronisasi ditunda: antrean belum dapat direkonsiliasi.',err); return 0; }
    if (!queue.length) return 0;
    const pendingItems = queue.filter((x) => !x.failed);
    const prevFailed = queue.filter((x) => x.failed);

    if (!pendingItems.length) {
      if (!silent && prevFailed.length) {
        deferPrompt(prevFailed.length, prevFailed[0].lastError);
      }
      return 0;
    }

    let synced = 0;
    let newlyFailed = 0;
    let newlyConflicted = 0;
    let lastErrMsg = '';
    const addedTransactions = [];
    const deletedTransactionIds = [];
    let latestTransfers = null;
    let latestWallets = null;
    let latestPeriod = '';
    const extraRefresh = {};
    const flushedReceiptAttachments = [];
    const flushedDeletedReceiptIds = [];
    // §7b: item yang gagal (server menolak / dekripsi gagal setelah
    // retry habis) memblokir item lain untuk TARGET YANG SAMA di flush
    // ini — update/delete tidak boleh menyalip add yang gagal untuk
    // transaksi yang sama. Target lain tetap jalan.
    const blockedTargets = new Set(prevFailed.map(offlineTargetKey));
    // v3.40 (R2): item yang sudah ikut diparkir bersama konflik di
    // flush ini (patch gram goal) — jangan dikirim lagi.
    const heldLocalIds = new Set();
    try {
      for (const item of pendingItems) {
        if (queueOwner()!==owner) break;
        const op = item.op || 'api_addTransaction';
        if (heldLocalIds.has(item.localId)) continue;
        if (blockedTargets.has(offlineTargetKey(item))) continue;
        // Dekripsi payload sebelum dikirim (K2). Bila dekripsi gagal,
        // JANGAN langsung failed: catat lewat penghitung retry yang
        // sama seperti penolakan server (§7c) — hanya gagal permanen
        // setelah MAX_OFFLINE_RETRIES percobaan.
        let payload = null;
        if (op !== 'api_deleteTransaction' && item.payload) {
          payload = await decryptQueuePayload(item);
          if (queueOwner()!==owner) break;
          if (payload === null) {
            const recorded = await recordOfflineFailure(item, new Error('Gagal mendekripsi antrean offline (kunci PIN tidak tersedia atau data rusak). Item dipertahankan.'));
            // Sekali ditolak di flush ini, item lain untuk target yang
            // sama tidak boleh menyalip — walau retry item ini belum habis.
            blockedTargets.add(offlineTargetKey(item));
            if (recorded.isFailed) {
              newlyFailed += 1;
              lastErrMsg = recorded.errMsg;
            }
            continue;
          }
        }
        try {
          // Recheck the live Supabase session immediately before dispatch.
          if (root.__mkSb?.sb?.auth?.getSession) {
            const {data,error}=await root.__mkSb.sb.auth.getSession();
            if (error || data?.session?.user?.id!==owner) break;
          }
          if (queueOwner()!==owner) break;
          let res = null;
          root.__mkQueueDispatchOwner=owner;
          try {
          if (op === 'api_updateTransaction' || op === 'api_deleteTransaction' ||
              op === 'api_saveBudget' || op === 'api_saveGoal' || op === 'api_saveRecurring') {
            // Jalur berversi (Gelombang 7c): kirim baseVersion dari
            // saat edit dibuat — handler menolaknya bila server sudah
            // berubah (MK_CONFLICT), bukan menimpa diam-diam.
            res = await root._rawCallServer(op, ...queueCallArgsWithVersion(op, item, payload));
          }
          else if (op === 'api_addTransfer') res = await root._rawCallServer('api_addTransfer', Object.assign({}, payload));
          else if (op === 'api_addTransaction') res = await root._rawCallServer('api_addTransaction', Object.assign({}, payload));
          else if (payload && Array.isArray(payload.args)) {
            const args = payload.args.slice();
            if (op === 'api_addAssetV2' && args[0]?.walletId && !args[0].idempotencyKey && item.idempotencyKey) {
              args[0] = { ...args[0], idempotencyKey: item.idempotencyKey, tanggal: args[0].tanggal || item.createdAt.slice(0, 10) };
            }
            res = await root._rawCallServer(op, ...args);
          }
          else res = await root._rawCallServer(op, Object.assign({}, payload));
          } finally { root.__mkQueueDispatchOwner=''; }

          if (queueOwner()!==owner) break;
          if (res && res.transaction) addedTransactions.push(res.transaction);
          if (op === 'api_addSplitTransaction' && res && Array.isArray(res.addedTransactions)) {
            addedTransactions.push(...res.addedTransactions);
          }
          if (res && res.deletedTransactionId) deletedTransactionIds.push(res.deletedTransactionId);
          if (res && res.transfers) latestTransfers = res.transfers;
          if (res && res.wallets) latestWallets = res.wallets;
          if (res && res.currentPeriod && (!latestPeriod || res.currentPeriod > latestPeriod)) latestPeriod = res.currentPeriod;
          if (res) {
            ['budgets', 'goals', 'recurring', 'categories', 'assets', 'debtDueDates', 'quickTemplates', 'categoryRules', 'categoryIcons', 'goalGoldGrams', 'creditWalletMeta', 'arisanGroups', 'subscriptionTracker', 'shoppingPlans', 'zakatSettings', 'reminderSettings'].forEach((k) => {
              if (res[k] !== undefined) extraRefresh[k] = res[k];
            });
            if (res.receiptAttachment) flushedReceiptAttachments.push(res.receiptAttachment);
            if (res.deletedReceiptAttachmentId) flushedDeletedReceiptIds.push(String(res.deletedReceiptAttachmentId));
          }
          // Gelombang 2: transaksi offline baru saja dapat id asli —
          // unggahan foto yang mengantre dengan localId-nya ditulis
          // ulang ke id asli (persisten + salinan di memori flush ini),
          // supaya foto menempel ke transaksi yang benar walau flush
          // terputus di tengah.
          const realTxId = (op === 'api_addTransaction' && res && res.transaction && res.transaction.id)
            || (op === 'api_addSplitTransaction' && res && Array.isArray(res.addedTransactions) &&
                res.addedTransactions[0] && res.addedTransactions[0].id) || '';
          if (realTxId && String(realTxId) !== String(item.localId)) {
            for (const queued of pendingItems) {
              if (queued.op !== 'api_uploadReceiptAttachment' || !queued.payload) continue;
              const queuedPayload = await decryptQueuePayload(queued);
              if (!queuedPayload || !Array.isArray(queuedPayload.args) || !queuedPayload.args[0] ||
                  String(queuedPayload.args[0].transactionId) !== String(item.localId)) continue;
              const rewritten = { args: [Object.assign({}, queuedPayload.args[0], { transactionId: String(realTxId) })] };
              queued.payload = rewritten;
              queued.targetId = String(realTxId);
              try { await saveOfflineQueueItem(queued, owner); } catch (_) { /* salinan memori tetap dipakai flush ini */ }
            }
          }
          try {
            const ack=await removeOfflineQueueItem(item.localId,owner);
            if (!ack.committed) { console.warn('Tombstone saved locally; reconciliation required before further replay.'); break; }
          } catch (storageError) {
            console.warn('Offline queue acknowledgement failed; retained for recovery.');
            break;
          }
          if (delivery && delivery.localId === item.localId) delivery.committed = res;
          if (typeof DB !== 'undefined' && Array.isArray(DB.transactions) && op === 'api_addTransaction') {
            DB.transactions = DB.transactions.filter((tx) => tx.id !== item.localId);
          }
          if (typeof DB !== 'undefined' && Array.isArray(DB.transfers) && op === 'api_addTransfer') {
            DB.transfers = DB.transfers.filter((tr) => tr.id !== item.localId);
          }
          synced += 1;
        } catch (err) {
          if (queueOwner()!==owner || isNetworkOfflineError(err) || isSessionUnavailable(err) || /Sesi berubah saat sinkronisasi/.test(String(err?.message||''))) break;
          // Konflik optimistic locking (Gelombang 7c) BUKAN kegagalan
          // transient: jangan habiskan retry (MAX_OFFLINE_RETRIES)
          // dan jangan masuk daftar "Gagal". Hapus item dari antrean
          // (nasibnya sudah diputuskan — jangan diulang), parkir
          // konfliknya untuk diputuskan pengguna setelah flush, lalu
          // LANJUT ke item lain (tiap item membawa baseVersion-nya
          // sendiri, jadi tidak perlu memblokir target yang sama).
          const sc = getSyncConflictApi();
          if (sc && sc.isSyncConflictError(err) && err.conflict) {
            const conflict = Object.assign({}, err.conflict);
            if (!conflict.op) conflict.op = op;
            if (!conflict.args) conflict.args = queueCallArgs(op, item, payload);
            const held = op === 'api_saveGoal'
              ? await holdGoalGoldPatchesForConflict(pendingItems, item, heldLocalIds, blockedTargets)
              : [];
            if (held.length) conflict.followUps = held.map((h) => h.followUp);
            sc.parkSyncConflict({...conflict,ownerId:owner});
            newlyConflicted += 1;
            await removeOfflineQueueItem(item.localId,owner);
            // Patch yang ikut diparkir keluar dari antrean SESUDAH
            // konfliknya tersimpan. Aplikasi mati di antaranya = patch
            // masih di antrean (bisa terkirim di flush berikutnya seperti
            // perilaku lama), tidak pernah hilang.
            for (const h of held) await removeOfflineQueueItem(h.item.localId,owner);
            continue;
          }
          if (delivery && delivery.localId === item.localId) delivery.retainedAfterRejection = true;
          const recorded = await recordOfflineFailure(item, err);
          // Sekali ditolak di flush ini, item lain untuk target yang
          // sama tidak boleh menyalip — walau retry item ini belum habis.
          blockedTargets.add(offlineTargetKey(item));
          if (recorded.isFailed) {
            newlyFailed += 1;
            lastErrMsg = recorded.errMsg;
          }
        }
      }
      if (queueOwner()===owner && synced > 0 && typeof refreshFromServer === 'function') {
        if (flushedReceiptAttachments.length || flushedDeletedReceiptIds.length) {
          const byId = new Map(((typeof DB !== 'undefined' && DB.receiptAttachments) || []).map((a) => [String(a.id), a]));
          flushedReceiptAttachments.forEach((a) => byId.set(String(a.id), a));
          flushedDeletedReceiptIds.forEach((id) => byId.delete(id));
          extraRefresh.receiptAttachments = Array.from(byId.values());
        }
        await refreshFromServer({
          addedTransactions,
          deletedTransactionIds,
          ...(latestTransfers ? { transfers: latestTransfers } : {}),
          ...(latestWallets ? { wallets: latestWallets } : {}),
          ...(latestPeriod ? { currentPeriod: latestPeriod } : {}),
          ...extraRefresh
        });
      }
      // Admin — antrean offline berhasil tersinkronisasi: catat
      // aktivitas sendiri (best-effort, throttled 1x/jam di helper;
      // jangan pernah gagalkan flush bila RPC gagal).
      if (synced > 0) {
        try {
          const feat = root.__mkFeat || {};
          if (typeof feat.touchOwnActivity === 'function') feat.touchOwnActivity();
        } catch (_) { /* abaikan */ }
      }
      if (synced > 0 && !silent && typeof Swal !== 'undefined') {
        Swal.fire({
          icon: 'success',
          title: synced + ' perubahan offline tersinkronisasi',
          timer: 1600,
          showConfirmButton: false,
          customClass: { popup: getSwalClass() }
        });
      } else if (newlyFailed > 0 && !silent) {
        deferPrompt(newlyFailed + prevFailed.length, lastErrMsg);
      }
      // Konflik baru di flush ini SELALU ditawarkan (walau silent —
      // pengguna harus tahu ada yang bentrok). Konflik lama yang
      // ditunda pengguna ("Nanti Saja") hanya ditawarkan lagi pada
      // flush manual (silent=false, mis. ketuk pil antrean), supaya
      // flush otomatis (online/load) tidak mengganggu tiap kali.
      const scAfter = getSyncConflictApi();
      if (scAfter) {
        const parkedCount = scAfter.getParkedSyncConflicts().length;
        if (newlyConflicted > 0 || (parkedCount > 0 && !silent)) {
          try {
            scAfter.registerSyncConflictResolver(resolveParkedSyncConflict);
            await scAfter.promptParkedSyncConflicts(resolveParkedSyncConflict);
          } catch (_) { /* jangan gagalkan flush karena dialog */ }
        }
      }
      // Setelah konflik diputuskan (apa pun pilihannya — termasuk
      // "Pakai versi terbaru" / "Nanti Saja"), state lokal bisa basi:
      // refreshFromServer di atas hanya jalan bila synced > 0. Muat
      // ulang state dari server supaya layar menampilkan kebenaran
      // server; item antrean yang masih tertunda tetap di-hydrate
      // lewat callServer yang sudah dibungkus (bukan _rawCallServer).
      if (newlyConflicted > 0 && typeof refreshFromServer === 'function') {
        try {
          const fresh = typeof root.callServer === 'function'
            ? await root.callServer('getInitialData')
            : await root._rawCallServer('getInitialData');
          await refreshFromServer(fresh);
        } catch (_) { /* jangan gagalkan flush karena refresh */ }
      }
    } finally {
      updateNetworkStatusPill();
      if (typeof refreshNotificationBell === 'function') refreshNotificationBell();
    }
    return synced;
  }

  // Wave 3.5 §7d: dulu hanya 4 op yang diantrekan; sisanya hilang
  // begitu saja saat offline (kecuali api_savePeriod yang lebih parah:
  // berpura-pura sukses). Operasi generik diantrekan dengan argumen
  // lengkapnya dan di-flush lewat _rawCallServer(op, ...args).
  const OFFLINE_MUTATIONS = new Set([
    'api_addTransaction', 'api_updateTransaction', 'api_deleteTransaction', 'api_addTransfer',
    'api_addSplitTransaction',
    'api_addWallet', 'api_addCategory', 'api_saveBudget', 'api_saveGoal',
    'api_saveRecurring', 'api_addAssetV2', 'api_deleteTransfer',
    'api_saveDebtDueDates', 'api_savePayrollDay', 'api_savePrimaryBankWallet', 'api_saveQuickTemplates', 'api_saveCategoryRules',
    // Gelombang 2 v3.28: ikon/emoji kategori ikut antrean offline.
    'api_saveCategoryIcons',
    // v3.29: gram per target emas ikut antrean (pola ikon kategori).
    'api_saveGoalGoldGrams',
    // v3.40: minimal bayar/bunga dompet kredit + pelacak arisan,
    // PATCH per entri seperti gram emas.
    'api_saveCreditWalletMeta', 'api_saveArisanGroups', 'api_saveShoppingPlans',
    // Langkah 4-5: penanda langganan + pengaturan zakat ikut
    // antrean (derive/apply-nya sudah ada; set ini yang membuat
    // simpan offline benar-benar mengantre, bukan gagal).
    'api_saveSubscriptionTracker', 'api_saveZakatSettings', 'api_saveReminderSettings',
    'api_savePeriod',
    // Gelombang 2: unggah/hapus foto struk ikut antrean (payload foto
    // terenkripsi PIN sama seperti mutasi lain).
    'api_uploadReceiptAttachment', 'api_deleteReceiptAttachment'
  ]);

  // Kunci ordering untuk op generik (dipakai pemblokiran per-target
  // saat flush): perubahan atas objek yang sama berbagi kunci.
  function deriveGenericTargetId(op, args) {
    const a = args || [];
    if (op === 'api_deleteTransfer') return String(a[0] || '');
    if (op === 'api_saveBudget') return 'budget:' + String(a[0] || '') + ':' + String(a[1] || '');
    if (op === 'api_saveGoal') return 'goal:' + String((a[0] && (a[0].id || a[0].name)) || '');
    if (op === 'api_saveRecurring') return 'recurring:' + String((a[0] && (a[0].id || a[0].kategori)) || '');
    if (op === 'api_addCategory') return 'category:' + String(a[0] || '') + ':' + String(a[1] || '');
    if (op === 'api_saveDebtDueDates') return 'debtDueDates';
    if (op === 'api_saveQuickTemplates') return 'quickTemplates';
    if (op === 'api_saveCategoryRules') return 'categoryRules';
    if (op === 'api_saveCategoryIcons') return 'categoryIcons';
    // v3.29: patch gram satu goal berbagi target dengan api_saveGoal
    // goal itu — tertahan bersama bila simpan goal-nya gagal/konflik.
    // Patch gabungan (restore) memakai target sendiri.
    if (op === 'api_saveGoalGoldGrams') {
      const p = a[0];
      return p && typeof p === 'object' && typeof p.goalId === 'string' && p.goalId ? 'goal:' + p.goalId : 'goalGoldGrams';
    }
    // v3.40: target per entri; patch gabungan (restore) memakai target
    // peta utuh supaya tertahan bersama bila salah satu gagal.
    if (op === 'api_saveCreditWalletMeta') {
      const p = a[0];
      return p && typeof p === 'object' && typeof p.walletId === 'string' && p.walletId ? 'creditMeta:' + p.walletId : 'creditWalletMeta';
    }
    if (op === 'api_saveShoppingPlans') {
      const p = a[0];
      return p && typeof p === 'object' && typeof p.planId === 'string' && p.planId ? 'belanja:' + p.planId : 'shoppingPlans';
    }
    if (op === 'api_saveArisanGroups') {
      const p = a[0];
      return p && typeof p === 'object' && typeof p.groupId === 'string' && p.groupId ? 'arisan:' + p.groupId : 'arisanGroups';
    }
    if (op === 'api_saveSubscriptionTracker') return 'subscriptionTracker';
    if (op === 'api_saveZakatSettings') return 'zakatSettings';
    if (op === 'api_saveReminderSettings') return 'reminderSettings';
    if (op === 'api_savePayrollDay') return 'payrollDay';
    if (op === 'api_savePrimaryBankWallet') return 'primaryBankWallet';
    if (op === 'api_savePeriod') return 'period';
    // Target unggah foto = id transaksinya: bila add transaksi offline
    // gagal di flush, unggahnya ikut terblokir (tidak menyalip).
    if (op === 'api_uploadReceiptAttachment') return String((a[0] && a[0].transactionId) || '');
    if (op === 'api_deleteReceiptAttachment') return 'receipt:' + String(a[0] || '');
    return '';
  }

  function buildOfflineTransactionResponse(localId, txPayload) {
    return {
      _offlineQueued: true,
      transaction: {
        id: localId, tanggal: txPayload.tanggal, tipe: txPayload.tipe, kategori: txPayload.kategori,
        nominal: Number(txPayload.nominal) || 0,
        keterangan: (txPayload.keterangan ? txPayload.keterangan + ' ' : '') + '[Offline Queue]',
        walletId: txPayload.walletId || ''
      }
    };
  }

  function bumpOfflineBadgeRefresh() {
    setTimeout(() => {
      updateNetworkStatusPill();
      if (typeof refreshNotificationBell === 'function') refreshNotificationBell();
    }, 40);
  }

  /* ============================================================
     IDEMPOTENCY KEY ANTREAN OFFLINE (T13, Gelombang 2.5)
     - Kunci dibuat SEKALI saat item masuk antrean (enqueue),
       TIDAK PERNAH dibuat ulang saat flush/retry — kalau dibuat
       ulang, retry tetap akan menduplikat di server.
     - Kunci disimpan di DUA tempat: di dalam `payload` (ikut
       terenkripsi K2, ikut terkirim saat flush, dan menjadi
       `idempotency_key` di server) dan sebagai field top-level
       item (debugging + cadangan bila payload diganti, mis.
       update yang menimpa antrean add yang masih tertunda).
     - Item lama (sebelum 2.5) tanpa kunci tetap jalan: kunci
       opsional di server, insert tanpa kunci berperilaku lama.
     ============================================================ */
  function generateIdempotencyKey() {
    const cryptoObj = root.crypto || (typeof crypto !== 'undefined' ? crypto : null);
    if (cryptoObj && typeof cryptoObj.randomUUID === 'function') return cryptoObj.randomUUID();
    // Fallback untuk browser tanpa randomUUID — pola yang sama seperti
    // generator OTP di web/supabase-admin.js: getRandomValues + format
    // UUID v4 manual (16 byte acak, bit versi & varian disetel).
    if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      cryptoObj.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
    }
    throw new Error('Browser ini tidak mendukung pembuatan kunci idempotensi yang aman.');
  }

  // Menempelkan kunci idempotensi pada item antrean BARU. Bila item
  // sudah membawa kunci (mis. update menimpa antrean add yang masih
  // tertunda), kunci lama DIPERTAHANKAN — jangan pernah diganti.
  function attachIdempotencyKey(item) {
    const existing = (item.payload && item.payload.idempotencyKey) || item.idempotencyKey || '';
    const key = existing || generateIdempotencyKey();
    const payload = item.payload ? Object.assign({}, item.payload, { idempotencyKey: key }) : item.payload;
    return Object.assign({}, item, { idempotencyKey: key, payload });
  }

  let queueMutating=false;
  async function queueOfflineMutation(op,args,owner=queueOwner()) {
    requireQueueOwner(owner);
    if(isFlushingOffline || queueMutating) throw new Error('Antrean sedang diproses. Coba lagi setelah sinkronisasi selesai.');
    queueMutating=true;
    try {
      if(navigator.locks?.request) return await navigator.locks.request('mykeuangan-offline-flush',{ifAvailable:true},lock=>{
        if(!lock) throw new Error('Antrean sedang diproses di tab lain.');
        return queueOfflineMutationLocked(op,args,owner);
      });
      return await queueOfflineMutationLocked(op,args,owner);
    } finally {queueMutating=false;}
  }
  async function queueOfflineMutationLocked(op, args, owner) {
    requireQueueOwner(owner);
    const stamp = () => 'offline-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    if (op === 'api_addSplitTransaction') {
      const payload = args[0];
      const key = payload && payload.splitGroupId;
      if (typeof key !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key)) {
        throw new Error('Kunci split kategori tidak valid.');
      }
      const localId = 'offline-split-' + key;
      // All split rows go into a single durable, PIN-aware queue record
      // before the first network attempt. No optimistic partial entries.
      const items = await getOfflineQueueItems(owner);
      requireQueueOwner(owner);
      if (!items) throw new Error('Antrean belum bisa diverifikasi. Coba lagi dengan data split yang sama.');
      const sameRequest = ({ splitGroupId, ...data }) => JSON.stringify(data);
      const fingerprint = sameRequest(payload);
      for (const item of items) {
        if (item.op !== op) continue;
        const prior = await decryptQueuePayload(item);
        requireQueueOwner(owner);
        if (!prior || (item.localId === localId && sameRequest(prior) !== fingerprint)) {
          throw new Error('Antrean split belum dapat dibuka atau kuncinya sudah digunakan.');
        }
        // If the app closed before the write result returned, reopening
        // an identical form must resume the in-flight operation, not add
        // a second group. This only applies while that item is pending.
        if (sameRequest(prior) === fingerprint) return { _offlineQueued: true, queuedOp: op, localId: item.localId, failed: Boolean(item.failed) };
      }
      await saveOfflineQueueItem({ localId, op, targetId: localId, payload, createdAt: new Date().toISOString() }, owner);
      bumpOfflineBadgeRefresh();
      return { _offlineQueued: true, queuedOp: op, localId };
    }
    if (op === 'api_addTransaction') {
      const payload = Object.assign({}, args[0] || {});
      const localId = stamp();
      await saveOfflineQueueItem(attachIdempotencyKey({ localId, op, payload, createdAt: new Date().toISOString() }),owner);
      bumpOfflineBadgeRefresh();
      return buildOfflineTransactionResponse(localId, payload);
    }
    if (op === 'api_updateTransaction') {
      const id = String(args[0] || '');
      const payload = Object.assign({}, args[1] || {});
      const queued = id.startsWith('offline-') ? readLocalQueue().find((x) => x.localId === id && (x.op || 'api_addTransaction') === 'api_addTransaction') : null;
      if (id.startsWith('offline-') && !queued) throw new Error('Item offline tidak ditemukan untuk akun ini.');
      const itemId = queued ? id : ('offline-upd-' + id);
      const prevUpd = !queued ? readLocalQueue().find((x) => x.localId === itemId) : null;
      const updBase = (prevUpd && (prevUpd.baseVersion !== undefined || prevUpd.base))
        ? { baseVersion: prevUpd.baseVersion, base: prevUpd.base }
        : captureBase('transaction', id);
      const nextItem = queued
        ? attachIdempotencyKey(Object.assign({}, queued, { payload }))
        // Edit atas record server: tangkap versi + snapshot saat ini
        // (Gelombang 7c) — inilah yang dicek handler saat flush, dan
        // pertahankan base asli bila sudah ada edit antrean sebelumnya.
        : attachIdempotencyKey(Object.assign(
          { localId: itemId, op, targetId: id, payload, createdAt: new Date().toISOString() },
          updBase
        ));
      await saveOfflineQueueItem(nextItem,owner);
      bumpOfflineBadgeRefresh();
      const txResp = {
        id, tanggal: payload.tanggal, tipe: payload.tipe, kategori: payload.kategori,
        nominal: Number(payload.nominal) || 0, keterangan: payload.keterangan || '', walletId: payload.walletId || ''
      };
      if (!queued && updBase.baseVersion !== undefined) txResp.version = updBase.baseVersion;
      return { _offlineQueued: true, transaction: txResp };
    }
    if (op === 'api_deleteTransaction') {
      const id = String(args[0] || '');
      if (id.startsWith('offline-')) {
        if (!readLocalQueue().some(x=>x.localId===id)) throw new Error('Item offline tidak ditemukan untuk akun ini.');
        await removeOfflineQueueItem(id,owner);
        bumpOfflineBadgeRefresh();
        return { _offlineQueued: true, deletedTransactionId: id };
      }
      // Hapus menimpa update yang masih mengantre untuk record yang
      // sama — versi dasar hapusan ini = versi dasar update itu (versi
      // server belum bergerak, karena update-nya belum tersinkronisasi).
      const prevUpd = readLocalQueue().find((x) => x.localId === 'offline-upd-' + id);
      const delBase = (prevUpd && (prevUpd.baseVersion !== undefined || prevUpd.base))
        ? { baseVersion: prevUpd.baseVersion, base: prevUpd.base }
        : captureBase('transaction', id);
      await saveOfflineQueueItem(Object.assign(
        { localId: 'offline-del-' + id, op, targetId: id, createdAt: new Date().toISOString() },
        delBase
      ),owner);
      if (prevUpd) await removeOfflineQueueItem('offline-upd-' + id,owner);
      bumpOfflineBadgeRefresh();
      return { _offlineQueued: true, deletedTransactionId: id };
    }
    if (op === 'api_addTransfer') {
      const trPayload = Object.assign({}, args[0] || {});
      const localId = stamp();
      await saveOfflineQueueItem(attachIdempotencyKey({ localId, op: 'api_addTransfer', payload: trPayload, createdAt: new Date().toISOString() }),owner);
      const optimistic = {
        // Gelombang 5.3 (Q10): tanggal antrean memakai localToday()
        // bersama (lokal), bukan toISOString() (UTC, geser hari di WIB).
        id: localId, tanggal: trPayload.tanggal || localToday(),
        kind: trPayload.kind || 'transfer', fromWallet: trPayload.fromWallet || '', toWallet: trPayload.toWallet || '',
        nominal: Number(trPayload.nominal) || 0, fee: Math.max(0, Number(trPayload.fee) || 0), keterangan: (trPayload.keterangan ? trPayload.keterangan + ' ' : '') + '[Offline Queue]'
      };
      bumpOfflineBadgeRefresh();
      return { _offlineQueued: true, transfers: [...((typeof DB !== 'undefined' && Array.isArray(DB.transfers)) ? DB.transfers : []), optimistic] };
    }
    // v3.40: patch dompet kredit / arisan divalidasi strict SEBELUM
    // masuk antrean (aturan yang sama dengan handler server): patch
    // rusak ditolak sekarang, bukan gagal permanen saat flush. Respons
    // antrean membawa peta lokal yang sudah dipatch supaya layar
    // langsung menampilkan perubahannya.
    const settingPatch = queuedSettingPatch(op, args);
    if (settingPatch && settingPatch.errors.length) throw new Error(settingPatch.errors.slice(0, 3).join(' '));
    // Tolak konflik sebelum menulis antrean, termasuk edit dengan baseHash lama.
    const projectedSetting = settingPatch && settingPatch.apply();
    if (settingPatch && settingPatch.key === 'shoppingPlans') {
      const checked = root.FinancePro.normalizeShoppingPlans(projectedSetting, { strict: true });
      if (checked.errors.length) throw new Error(checked.errors.slice(0, 3).join(' '));
    }
    if (settingPatch && settingPatch.key === 'arisanGroups') {
      const checked = root.FinancePro.normalizeArisanGroups(projectedSetting, { strict: true });
      if (checked.errors.length) throw new Error(checked.errors.slice(0, 3).join(' '));
    }
    // Op generik (§7d): antrekan argumen lengkap; flush memanggil
    // _rawCallServer(op, ...args). Kunci idempotensi ditempel bila
    // op memakai insert (addWallet/addCategory/addAssetV2).
    const genericIdempotent = ['api_addWallet', 'api_addCategory', 'api_addAssetV2'].includes(op);
    // Operasi berversi (Gelombang 7c): tangkap versi + snapshot saat
    // edit dibuat — inilah yang dicek handler saat flush.
    const genericBase = op === 'api_saveBudget'
      ? captureBase('budget', { kategori: args[0], bulan: args[1] })
      : op === 'api_saveGoal'
        ? captureBase('goal', (args[0] && args[0].id) || '')
        : op === 'api_saveRecurring'
          ? captureBase('recurring', (args[0] && args[0].id) || '')
          : { baseVersion: undefined, base: undefined };
    const genericItem = Object.assign(
      {
        localId: stamp(), op,
        targetId: deriveGenericTargetId(op, args) || undefined,
        payload: { args: Array.isArray(args) ? args : [] },
        createdAt: new Date().toISOString()
      },
      genericBase
    );
    await saveOfflineQueueItem(genericIdempotent ? attachIdempotencyKey(genericItem) : genericItem,owner);
    bumpOfflineBadgeRefresh();
    if (settingPatch) return { _offlineQueued: true, queuedOp: op, [settingPatch.key]: projectedSetting };
    return { _offlineQueued: true, queuedOp: op };
  }

  // Patch setting per entri v3.40 (null = bukan op ini). apply()
  // menerapkan patch di atas peta lokal DB saat ini.
  function queuedSettingPatch(op, args) {
    const fp = root.FinancePro;
    const raw = Array.isArray(args) ? args[0] : undefined;
    const db = typeof DB !== 'undefined' && DB ? DB : (root.DB || {});
    if (op === 'api_saveCreditWalletMeta' && fp && typeof fp.normalizeCreditMetaPatch === 'function') {
      const { patches, errors } = fp.normalizeCreditMetaPatch(raw);
      return { key: 'creditWalletMeta', errors, apply: () => fp.applyCreditMetaPatches(db.creditWalletMeta || {}, patches) };
    }
    if (op === 'api_saveShoppingPlans' && fp && typeof fp.normalizeShoppingPatch === 'function') {
      const { patches, errors } = fp.normalizeShoppingPatch(raw);
      return { key: 'shoppingPlans', errors, apply: () => fp.applyShoppingPatches(db.shoppingPlans || {}, patches) };
    }
    if (op === 'api_saveArisanGroups' && fp && typeof fp.normalizeArisanPatch === 'function') {
      const { patches, errors } = fp.normalizeArisanPatch(raw);
      return { key: 'arisanGroups', errors, apply: () => fp.applyArisanPatches(db.arisanGroups || {}, patches) };
    }
    return null;
  }

  async function hydrateInitialOfflineData(res) {
    if (typeof DB !== 'undefined') DB.debtDueDates = res.debtDueDates || {};
    const owner=queueOwner();
    const pending = await getOfflineQueueItems(owner);
    if (!pending.length) return;
    for (const item of pending) {
      // Payload antrean mungkin terenkripsi (K2): dekripsi dulu; bila belum
      // bisa didekripsi (masih terkunci), lewati item itu — jangan bocorkan
      // atau merusak data dengan payload terenkripsi mentah.
      const payload = item.payload ? await decryptQueuePayload(item) : null;
      if (queueOwner()!==owner) return;
      if (item.payload && payload === null) continue;
      const op = item.op || 'api_addTransaction';
      if (op === 'api_addTransaction' && Array.isArray(res.transactions) && !res.transactions.some((x) => x.id === item.localId)) {
        res.transactions.push(buildOfflineTransactionResponse(item.localId, payload).transaction);
      } else if (op === 'api_updateTransaction' && Array.isArray(res.transactions)) {
        const idx = res.transactions.findIndex((x) => String(x.id) === String(item.targetId));
        if (idx !== -1 && payload) Object.assign(res.transactions[idx], payload);
      } else if (op === 'api_deleteTransaction' && Array.isArray(res.transactions)) {
        res.transactions = res.transactions.filter((x) => String(x.id) !== String(item.targetId));
      } else if (op === 'api_uploadReceiptAttachment' && payload && Array.isArray(payload.args) && payload.args[0]) {
        // Foto yang masih mengantre tampil sebagai "menunggu sinkron"
        // dengan thumbnail lokalnya, bukan hilang dari pandangan.
        res.receiptAttachments = Array.isArray(res.receiptAttachments) ? res.receiptAttachments : [];
        const a = payload.args[0];
        if (!res.receiptAttachments.some((x) => String(x.id) === String(a.attachmentId))) {
          res.receiptAttachments.push({
            id: a.attachmentId, transactionId: String(a.transactionId || ''), storagePath: '',
            mimeType: 'image/jpeg', sizeBytes: 0, width: Number(a.width) || 0,
            height: Number(a.height) || 0, pending: true, dataUrl: String(a.dataUrl || '')
          });
        }
      } else if (op === 'api_deleteReceiptAttachment' && payload && Array.isArray(payload.args) && Array.isArray(res.receiptAttachments)) {
        res.receiptAttachments = res.receiptAttachments.filter((x) => String(x.id) !== String(payload.args[0]));
      } else if (op === 'api_saveQuickTemplates' && payload && Array.isArray(payload.args) && Array.isArray(payload.args[0])) {
        res.quickTemplates = payload.args[0];
      } else if (op === 'api_saveCategoryRules' && payload && Array.isArray(payload.args) && Array.isArray(payload.args[0])) {
        res.categoryRules = payload.args[0];
      } else if (op === 'api_saveCategoryIcons' && payload && Array.isArray(payload.args) &&
          payload.args[0] && typeof payload.args[0] === 'object') {
        res.categoryIcons = payload.args[0];
      } else if (op === 'api_saveGoalGoldGrams' && payload && Array.isArray(payload.args) &&
          payload.args[0] && typeof payload.args[0] === 'object' && root.FinancePro &&
          typeof root.FinancePro.normalizeGoalGoldPatch === 'function') {
        // Antrean menyimpan PATCH (bukan snapshot): diterapkan berurutan
        // di atas peta terbaru dari server.
        const { patches } = root.FinancePro.normalizeGoalGoldPatch(payload.args[0]);
        res.goalGoldGrams = root.FinancePro.applyGoalGoldPatches(res.goalGoldGrams || {}, patches);
      } else if (op === 'api_saveCreditWalletMeta' && payload && Array.isArray(payload.args) &&
          payload.args[0] && typeof payload.args[0] === 'object' && root.FinancePro &&
          typeof root.FinancePro.normalizeCreditMetaPatch === 'function') {
        // v3.40: PATCH di atas peta server, entri dompet lain utuh.
        const { patches } = root.FinancePro.normalizeCreditMetaPatch(payload.args[0]);
        res.creditWalletMeta = root.FinancePro.applyCreditMetaPatches(res.creditWalletMeta || {}, patches);
      } else if (op === 'api_saveShoppingPlans' && payload && Array.isArray(payload.args) &&
          payload.args[0] && typeof payload.args[0] === 'object' && root.FinancePro &&
          typeof root.FinancePro.normalizeShoppingPatch === 'function') {
        const { patches } = root.FinancePro.normalizeShoppingPatch(payload.args[0]);
        try {
          res.shoppingPlans = root.FinancePro.applyShoppingPatches(res.shoppingPlans || {}, patches);
        } catch (err) {
          // Snapshot sudah lebih baru. Biarkan antrean utuh untuk rekonsiliasi.
          if (!err || err.code !== 'MK_SHOPPING_CONFLICT') throw err;
        }
      } else if (op === 'api_saveArisanGroups' && payload && Array.isArray(payload.args) &&
          payload.args[0] && typeof payload.args[0] === 'object' && root.FinancePro &&
          typeof root.FinancePro.normalizeArisanPatch === 'function') {
        const { patches } = root.FinancePro.normalizeArisanPatch(payload.args[0]);
        try {
          res.arisanGroups = root.FinancePro.applyArisanPatches(res.arisanGroups || {}, patches);
        } catch (err) {
          // Snapshot sudah lebih baru. Biarkan antrean utuh untuk rekonsiliasi.
          if (!err || err.code !== 'MK_ARISAN_CONFLICT') throw err;
        }
      } else if (op === 'api_saveSubscriptionTracker' && payload && Array.isArray(payload.args) &&
          payload.args[0] && typeof payload.args[0] === 'object') {
        res.subscriptionTracker = payload.args[0];
      } else if (op === 'api_saveZakatSettings' && payload && Array.isArray(payload.args) &&
          payload.args[0] && typeof payload.args[0] === 'object') {
        res.zakatSettings = payload.args[0];
      } else if (op === 'api_saveReminderSettings' && payload && Array.isArray(payload.args) &&
          payload.args[0] && typeof payload.args[0] === 'object') {
        res.reminderSettings = payload.args[0];
      } else if (op === 'api_addTransfer' && Array.isArray(res.transfers) && !res.transfers.some((x) => x.id === item.localId)) {
        res.transfers.push({ id: item.localId, ...payload, keterangan: ((payload && payload.keterangan) || '') + ' [Offline Queue]' });
      }
    }
  }

  function waitAndWrapCallServer() {
    if (typeof root.callServer !== 'function' || root._rawCallServer) return;
    root._rawCallServer = root.callServer;
    root.callServer = async function (fn, ...args) {
      if (root.__mkDemoMode) return root._rawCallServer(fn, ...args);
      const owner=queueOwner();
      if (fn === 'api_addSplitTransaction') {
        const queued = await queueOfflineMutation(fn, args, owner);
        if (!navigator.onLine || queued.failed) return queued;
        const delivery = { localId: queued.localId };
        try { await flushOfflineQueue(true, delivery); }
        catch (_) { /* a post-commit display or replay failure never discards the operation */ }
        requireQueueOwner(owner);
        return delivery.committed || { ...queued, retainedAfterRejection: delivery.retainedAfterRejection };
      }
      // Assign before the first network attempt, not only after a lost response.
      // The same key is then preserved if the request falls back to the queue.
      if ((fn === 'api_addTransaction' || fn === 'api_addTransfer') && args[0] && typeof args[0] === 'object') {
        const payload = args[0];
        const key = typeof payload.idempotencyKey === 'string' ? payload.idempotencyKey.trim() : '';
        args[0] = { ...payload, idempotencyKey: key || generateIdempotencyKey() };
      }
      const financialIndex = fn === 'api_topUpAsset' || fn === 'api_withdrawAsset' ? 1
        : fn === 'api_contributeGoal' || (fn === 'api_addAssetV2' && args[0]?.walletId) ? 0 : -1;
      if (financialIndex >= 0 && args[financialIndex] && typeof args[financialIndex] === 'object') {
        const d = args[financialIndex];
        args[financialIndex] = { ...d, idempotencyKey: d.idempotencyKey || generateIdempotencyKey(),
          tanggal: d.tanggal || localToday() };
      }
      if (OFFLINE_MUTATIONS.has(fn) && !navigator.onLine) return queueOfflineMutation(fn, args, owner);
      try {
        const res = await root._rawCallServer(fn, ...args);
        if (fn === 'getInitialData' && res && typeof res === 'object') await hydrateInitialOfflineData(res);
        return res;
      } catch (err) {
        if (OFFLINE_MUTATIONS.has(fn) && isNetworkOfflineError(err)) return queueOfflineMutation(fn, args, owner);
        // Non-queued financial mutations: retry a lost response once
        // with exactly the same key and payload; never retry a business error.
        if (financialIndex >= 0 && owner && queueOwner()===owner && navigator.onLine && isNetworkOfflineError(err)) {
          return root._rawCallServer(fn, ...args);
        }
        // Wave 3.5 §7e: api_savePeriod TIDAK BOLEH lagi berpura-pura
        // sukses saat offline — dulu `return args[0]` membuat UI
        // percaya periode tersimpan padahal hilang. Sekarang periode
        // masuk antrean (OFFLINE_MUTATIONS) seperti perubahan lain;
        // error non-jaringan tetap dilempar apa adanya.
        throw err;
      }
    };
  }

  /* ============================================================
     HELPER UNTUK AGEN K3 (diekspor di `window.__mkFeat`, lihat bawah).
     - getOfflineQueueSummary(): ringkasan `{pending, failed, total}`
       dari field envelope plaintext SAJA — sengaja bekerja walau
       aplikasi terkunci / DEK belum ada di memori.
     - exportOfflineQueuePlaintext(): array item antrean dengan payload
       terdekripsi (untuk penghapusan akun / ekspor). Mengembalikan
       `null` bila PIN diset tapi DEK tidak tersedia (terkunci) atau ada
       item yang gagal didekripsi — pemanggil JANGAN menganggap antrean
       kosong dalam kasus ini.
     - migrateQueueToEncrypted() / migrateQueueToPlaintext(): dipakai
       ui-feat-account.js saat PIN dibuat/diubah/dihapus.
     ============================================================ */
  function getOfflineQueueSummary() {
    const queue = activeQueue(readJournal(queueOwner()));
    return {
      pending: queue.filter((x) => !x.failed).length,
      failed: queue.filter((x) => Boolean(x.failed)).length,
      total: queue.length
    };
  }

  async function exportOfflineQueuePlaintext() {
    const owner=queueOwner();
    const items = await getOfflineQueueItems(owner);
    if (isPinSet() && !getPinDataKey()) return null;
    const out = [];
    for (const item of items) {
      if (!item.payload) { out.push(Object.assign({}, item)); continue; }
      const payload = await decryptQueuePayload(item);
      if (payload === null || queueOwner()!==owner) return null;
      out.push(Object.assign({}, item, { payload }));
    }
    return out;
  }

  async function migrateQueueToEncrypted() {
    const owner=queueOwner();
    const dek = getPinDataKey();
    if (!dek) return 0;
    const items = await getOfflineQueueItems();
    let migrated = 0;
    for (const item of items) {
      if (item.payload && !isEncryptedPayload(item.payload)) {
        await saveOfflineQueueItem(item,owner);
        migrated += 1;
      }
    }
    return migrated;
  }

  async function migrateQueueToPlaintext() {
    const owner=queueOwner();
    const items = await getOfflineQueueItems();
    let migrated = 0;
    for (const item of items) {
      if (item.payload && isEncryptedPayload(item.payload)) {
        const payload = await decryptQueuePayload(item);
        if (payload === null) throw new Error('Antrean terenkripsi belum dapat dibuka. PIN lama dipertahankan.');
        await saveOfflineQueueItemRaw(Object.assign({}, item, { payload }),owner);
        migrated += 1;
      }
    }
    return migrated;
  }

  root.addEventListener('online', handleOnlineEvent);
  root.addEventListener('offline', handleOfflineEvent);
  document.addEventListener('DOMContentLoaded', () => {
    updateNetworkStatusPill();
    // Buka aplikasi dalam keadaan sudah offline: beri tahu sekali.
    if (!navigator.onLine) showOfflineToastOnce();
  });

  root.flushOfflineQueue = flushOfflineQueue;
  root.retryFailedOfflineItems = retryFailedOfflineItems;
  root.discardFailedOfflineItems = discardFailedOfflineItems;
  root.updateNetworkStatusPill = updateNetworkStatusPill;
  root.__mkFeat = root.__mkFeat || {};
  root.__mkFeat.showOfflineToastOnce = showOfflineToastOnce;
  root.__mkFeat.readLocalQueue = readLocalQueue;
  root.__mkFeat.getOwnedOfflineQueueItems = getOfflineQueueItems;
  root.__mkFeat.getLegacyOfflineQueueCount = getLegacyQueueCount;
  root.__mkFeat.openOfflineDb = openOfflineDb;
  root.__mkFeat.IDB_SNAPSHOT_STORE = IDB_SNAPSHOT_STORE;
  root.__mkFeat.IDB_VERSION = IDB_VERSION;
  root.__mkFeat.IDB_PIN_LOCK_STORE = IDB_PIN_LOCK_STORE;
  root.__mkFeat.readPinLockStateIdb = readPinLockStateIdb;
  root.__mkFeat.writePinLockStateIdb = writePinLockStateIdb;
  root.__mkFeat.pinCrypto = pinCrypto;
  root.__mkFeat.isEncryptedPayload = isEncryptedPayload;
  root.__mkFeat.encryptQueuePayload = encryptQueuePayload;
  root.__mkFeat.decryptQueuePayload = decryptQueuePayload;
  root.__mkFeat.saveOfflineQueueItem = saveOfflineQueueItem;
  root.__mkFeat.sortOfflineQueue = sortOfflineQueue;
  root.__mkFeat.offlineTargetKey = offlineTargetKey;
  root.__mkFeat.deriveGenericTargetId = deriveGenericTargetId;
  root.__mkFeat.OFFLINE_MUTATIONS = OFFLINE_MUTATIONS;
  root.__mkFeat.MAX_OFFLINE_RETRIES = MAX_OFFLINE_RETRIES;
  root.__mkFeat.generateIdempotencyKey = generateIdempotencyKey;
  root.__mkFeat.getOfflineQueueSummary = getOfflineQueueSummary;
  root.__mkFeat.exportOfflineQueuePlaintext = exportOfflineQueuePlaintext;
  root.__mkFeat.migrateQueueToEncrypted = migrateQueueToEncrypted;
  root.__mkFeat.migrateQueueToPlaintext = migrateQueueToPlaintext;
  root.__mkFeat.buildOfflineTransactionResponse = buildOfflineTransactionResponse;
  root.__mkFeat.waitAndWrapCallServer = waitAndWrapCallServer;
})(typeof window !== 'undefined' ? window : globalThis);
