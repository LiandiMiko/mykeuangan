// @depends-on: ui-state.js, native-bridge.js, supabase-core.js
/* global Swal, escapeHtmlJS, getSwalClass, showActionError, localToday, t */
/* ============================================================
   EKSPOR DATA LENGKAP — hak portabilitas UU PDP (v3.40), dimuat
   malas dari Pengaturan > Privasi dan dari alur hapus akun.

   Berbeda dari Backup JSON (ui-feat-backup.js):
   - Backup = snapshot state aplikasi (DB di memori) untuk RESTORE ke
     akun MyKeuGuech. Format mengikuti kebutuhan restore.
   - Ekspor ini = salinan SEMUA baris milik pengguna yang bisa dibaca
     klien lewat RLS, dibaca langsung dari server per tabel (dengan
     paging), untuk disimpan atau dibawa ke layanan lain. Tidak bisa
     dipakai restore.

   Isi: { schema: 'mykeuguech-export', version: 1, exportedAt,
   user: { id, email }, data: {...}, counts, omitted }. Kolom rahasia
   (token, hash, terenkripsi, kode undangan/OTP) dibuang; tabel yang
   hanya bisa dibaca server atau berisi rahasia tercatat di
   PDP_EXCLUDED_TABLES beserta alasannya. Foto struk = daftar signed
   URL berlaku 7 hari (JSZip tidak tersedia di web/vendor, jadi foto
   tidak dibundel).

   Daftar tabel dikunci tes tests/v331-ekspor-pdp.test.js terhadap
   semua tabel ber-user_id di db/*.sql + supabase/migrations: tabel
   baru wajib masuk salah satu daftar di bawah.
   ============================================================ */
(function (root) {
  'use strict';

  const PDP_EXPORT_SCHEMA = 'mykeuguech-export';
  const PDP_EXPORT_VERSION = 1;
  const RECEIPT_BUCKET = 'receipt-attachments';
  const RECEIPT_URL_TTL_SECONDS = 7 * 24 * 60 * 60;
  const PAGE_SIZE = 1000;
  const SIGN_BATCH = 100;

  // Tabel milik pengguna yang diekspor. userColumn = filter eksplisit
  // (RLS tetap penegak utamanya); order = urutan stabil untuk paging.
  const PDP_EXPORT_TABLES = [
    { key: 'transactions', table: 'transactions', userColumn: 'user_id', order: ['tanggal', 'id'] },
    { key: 'wallets', table: 'wallets', userColumn: 'user_id', order: ['id'] },
    { key: 'transfers', table: 'transfers', userColumn: 'user_id', order: ['id'] },
    { key: 'categories', table: 'categories', userColumn: 'user_id', order: ['id'] },
    { key: 'entities', table: 'entities', userColumn: 'user_id', order: ['id'] },
    { key: 'assets', table: 'assets', userColumn: 'user_id', order: ['id'] },
    { key: 'asset_history', table: 'asset_value_history', userColumn: 'user_id', order: ['created_at', 'id'] },
    { key: 'portfolio_snapshots', table: 'portfolio_snapshots', userColumn: 'user_id', order: ['tanggal'] },
    { key: 'financial_goals', table: 'financial_goals', userColumn: 'user_id', order: ['id'] },
    { key: 'goal_history', table: 'financial_goal_history', userColumn: 'user_id', order: ['created_at', 'id'] },
    { key: 'budgets', table: 'budgets', userColumn: 'user_id', order: ['id'] },
    { key: 'recurring', table: 'recurring', userColumn: 'user_id', order: ['id'] },
    { key: 'settings', table: 'settings', userColumn: 'user_id', order: ['key'], select: 'key,value' },
    { key: 'receipt_attachments', table: 'transaction_attachments', userColumn: 'user_id', order: ['created_at', 'id'] },
    { key: 'notifications', table: 'user_notifications', userColumn: 'user_id', order: ['created_at', 'id'] },
    { key: 'telegram_chats', table: 'telegram_chats', userColumn: 'user_id', order: ['chat_id'] },
    // Kunci publik / credential_id / counter tidak ikut: cukup metadata
    // perangkat passkey yang terdaftar.
    { key: 'passkeys', table: 'webauthn_credentials', userColumn: 'user_id', order: ['created_at', 'id'], select: 'id,transports,created_at,last_used_at' },
    // v3.30.0 (dormancy): permintaan buka penangguhan milik pengguna.
    // RLS hanya membukanya saat akun ditangguhkan otomatis (akun aktif
    // = kosong). decided_by (id admin) dan decision_note (catatan
    // keputusan admin) tidak ikut.
    { key: 'unsuspend_requests', table: 'unsuspend_requests', userColumn: 'user_id', order: ['created_at', 'id'], select: 'id,reason,status,created_at,decided_at' }
  ];

  // Workspace (pemilik atau anggota). Baris dibaca lewat RLS
  // keanggotaan; id pengguna LAIN diganti penanda milik-saya.
  const PDP_WORKSPACE_TABLES = ['workspaces', 'workspace_members', 'workspace_transactions', 'workspace_invites'];

  // Tabel ber-user_id yang SENGAJA tidak diekspor (alasan ditampilkan
  // di berkas, kunci omitted.tables).
  const PDP_EXCLUDED_TABLES = {
    client_errors: 'log diagnostik teknis; hanya admin yang bisa membaca',
    delete_account_password_failures: 'penghitung keamanan hapus akun; hanya server',
    gemini_quota_usage: 'kuota teknis fitur AI; hanya server',
    receipt_purge_queue: 'antrean teknis penghapusan berkas struk yang sudah dilepas, hanya dapat diakses server',
    refresh_prices_rate_limits: 'pembatas laju refresh harga; hanya server',
    reminder_deliveries: 'catatan anti-dobel pengingat; hanya server',
    split_transaction_receipts: 'kuitansi idempotensi split; tidak bisa dibaca klien',
    telegram_bots: 'token bot terenkripsi (rahasia); hanya server',
    telegram_otp_creation_attempts: 'pembatas laju OTP; hanya server',
    telegram_pairings: 'kode OTP pairing sekali pakai (rahasia)',
    webauthn_challenges: 'tantangan login sekali pakai; hanya server'
  };

  // Nama kolom/kunci yang tidak boleh keluar dari aplikasi walau
  // terbaca (pertahanan kedua; kolom seperti ini tidak ada di tabel
  // yang diekspor saat ditulis).
  const SECRET_KEY_RE = /(^|_)(token|secret|password|passcode|pin|otp|api_?key|private_?key|encrypted|cipher(text)?|iv|salt|invite_code)(_|$)|hash$|^(access|refresh)_?token$|^apikey$/i;
  // Kunci camelCase di dalam nilai JSON settings (pinHash, apiKey,
  // botToken). Peka huruf besar supaya 'pinned'/'apiary' tidak kena.
  const SECRET_CAMEL_RE = /^(pin|api|otp)[A-Z]|(Token|Secret|Password|Hash|ApiKey|PrivateKey)$/;
  // Kunci settings yang rahasia/terenkripsi tidak diekspor.
  const SECRET_SETTING_KEY_RE = /pin|secret|token|password|api_?key|apikey|gemini|encrypt|cipher|hash|otp/i;

  function isSecretKey(name) {
    const s = String(name || '');
    // Kolom waktu (password_changed_at) hanya stempel, bukan rahasia.
    if (/_at$/i.test(s)) return false;
    return SECRET_KEY_RE.test(s) || SECRET_CAMEL_RE.test(s);
  }

  function stripSecretFields(value) {
    if (Array.isArray(value)) return value.map(stripSecretFields);
    if (!value || typeof value !== 'object') return value;
    const out = {};
    Object.keys(value).forEach((k) => {
      if (isSecretKey(k)) return;
      out[k] = stripSecretFields(value[k]);
    });
    return out;
  }

  // Nilai yang tampak terenkripsi (amplop AES-GCM aplikasi / awalan
  // enc:) tidak diekspor walau kuncinya tidak tampak rahasia.
  function looksEncrypted(raw, parsed) {
    if (/^(enc|aes|v\d+):[A-Za-z0-9+/=_-]{16,}/.test(String(raw || ''))) return true;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    const keys = Object.keys(parsed).map((k) => k.toLowerCase());
    return keys.includes('ciphertext') || keys.includes('cipher') || (keys.includes('iv') && (keys.includes('data') || keys.includes('ct')));
  }

  // settings (baris key/value) -> { key: nilai } + daftar kunci yang
  // dibuang. Nilai JSON diurai supaya mudah dibaca layanan lain.
  function settingsForExport(rows) {
    const values = {};
    const omitted = [];
    (Array.isArray(rows) ? rows : []).forEach((r) => {
      if (!r || typeof r.key !== 'string') return;
      const raw = r.value == null ? '' : String(r.value);
      let parsed = raw;
      try { parsed = JSON.parse(raw); } catch (_) { parsed = raw; }
      if (SECRET_SETTING_KEY_RE.test(r.key) || looksEncrypted(raw, parsed)) {
        omitted.push(r.key);
        return;
      }
      values[r.key] = stripSecretFields(parsed);
    });
    return { values, omitted: omitted.sort() };
  }

  function getSb() {
    return (root.__mkSb && root.__mkSb.sb) || null;
  }

  // Teks penjelasan di dalam berkas mengikuti bahasa aplikasi.
  function fileText(key) {
    return typeof t === 'function' ? t(key) : key;
  }

  function checkOwner(uid) {
    if (root.__mkDemoMode || String(root.__mkAuthUserId || '') !== uid) throw new Error(t('pdp.failed'));
  }
  async function verifyOwner(sb, uid) {
    checkOwner(uid);
    const { data, error } = await sb.auth.getUser();
    if (error || data?.user?.id !== uid) throw new Error(t('pdp.failed'));
    checkOwner(uid);
  }

  async function fetchAllRows(sb, spec, uid) {
    const out = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      checkOwner(uid);
      let q = sb.from(spec.table).select(spec.select || '*');
      if (spec.userColumn) q = q.eq(spec.userColumn, uid);
      (spec.order || []).forEach((c) => { q = q.order(c, { ascending: true }); });
      const { data, error } = await q.range(from, from + PAGE_SIZE - 1);
      checkOwner(uid);
      if (error) {
        throw Object.assign(new Error('Gagal membaca ' + spec.key + ': ' + (error.message || String(error))), { code: error.code });
      }
      const rows = Array.isArray(data) ? data : [];
      out.push(...rows);
      if (rows.length < PAGE_SIZE) break;
    }
    return out;
  }

  async function fetchWorkspaces(sb, uid) {
    const read = (spec) => fetchAllRows(sb, spec, uid);
    const memberships = await read({ key: 'workspace_members', table: 'workspace_members', userColumn: 'user_id', order: ['workspace_id'] });
    const workspaces = await read({ key: 'workspaces', table: 'workspaces', order: ['created_at', 'id'] });
    const transactions = await read({ key: 'workspace_transactions', table: 'workspace_transactions', order: ['tanggal', 'id'] });
    // Kode undangan = token akses: tidak ikut; used_by = id orang lain.
    const invites = await read({ key: 'workspace_invites', table: 'workspace_invites', order: ['created_at', 'id'], select: 'id,workspace_id,role,expires_at,used_at,created_at' });
    const roleById = {};
    memberships.forEach((m) => { roleById[String(m.workspace_id)] = m.role; });
    return {
      list: workspaces.map((w) => {
        const row = Object.assign({}, w, { owned_by_me: String(w.owner_id || '') === String(uid), my_role: roleById[String(w.id)] || null });
        delete row.owner_id;
        return row;
      }),
      memberships: memberships.map((m) => ({ workspace_id: m.workspace_id, role: m.role, joined_at: m.joined_at })),
      transactions: transactions.map((tx) => {
        const row = Object.assign({}, tx, { created_by_me: String(tx.created_by || '') === String(uid) });
        delete row.created_by;
        return row;
      }),
      invites
    };
  }

  async function signReceiptPhotos(sb, attachments, nowMs) {
    const items = [];
    const paths = attachments.map((a) => String(a.storage_path || '')).filter(Boolean);
    const urlByPath = {};
    let failed = 0;
    for (let i = 0; i < paths.length; i += SIGN_BATCH) {
      const chunk = paths.slice(i, i + SIGN_BATCH);
      try {
        const { data, error } = await sb.storage.from(RECEIPT_BUCKET).createSignedUrls(chunk, RECEIPT_URL_TTL_SECONDS);
        if (error) throw error;
        (Array.isArray(data) ? data : []).forEach((d) => {
          if (d && d.path && d.signedUrl && !d.error) urlByPath[d.path] = d.signedUrl;
        });
      } catch (_) { /* foto batch ini tanpa tautan; data transaksinya tetap utuh */ }
    }
    attachments.forEach((a) => {
      const url = urlByPath[String(a.storage_path || '')] || null;
      if (!url) failed += 1;
      items.push({ attachment_id: a.id, transaction_id: a.transaction_id, url });
    });
    return {
      valid_days: 7,
      expires_at: new Date(nowMs + RECEIPT_URL_TTL_SECONDS * 1000).toISOString(),
      note: fileText('pdp.file_photos_note'),
      failed,
      items
    };
  }

  // Membangun objek ekspor lengkap. Melempar error bila satu saja
  // tabel gagal dibaca: ekspor setengah jadi lebih buruk daripada
  // pesan "coba lagi".
  async function buildPdpExport(opts) {
    const o = opts || {};
    const owner = o.owner || root.__mkAuthUserId;
    const sb = o.sb || getSb();
    if (!sb || !sb.auth || typeof sb.auth.getUser !== 'function') throw new Error('Klien Supabase belum siap.');
    const nowMs = typeof o.nowMs === 'number' ? o.nowMs : Date.now();
    const { data: userData, error: userErr } = await sb.auth.getUser();
    const user = userData && userData.user;
    if (userErr || !user || !user.id) throw new Error('Sesi login tidak ditemukan. Masuk lagi lalu ulangi ekspor.');
    const uid = String(user.id);
    if (owner !== uid) throw new Error(t('pdp.failed'));
    checkOwner(uid);
    const data = {};
    const counts = {};
    for (const spec of PDP_EXPORT_TABLES) {
      const rows = await fetchAllRows(sb, spec, uid);
      counts[spec.key] = rows.length;
      data[spec.key] = rows;
    }
    const settings = settingsForExport(data.settings);
    data.settings = settings.values;
    counts.settings = Object.keys(settings.values).length;
    const profileRes = await sb.from('profiles').select('*').eq('id', uid).maybeSingle();
    if (profileRes.error) throw new Error('Gagal membaca profil: ' + (profileRes.error.message || String(profileRes.error)));
    data.profile = profileRes.data || null;
    await verifyOwner(sb, uid);
    data.workspaces = await fetchWorkspaces(sb, uid);
    await verifyOwner(sb, uid);
    counts.workspaces = data.workspaces.list.length;
    counts.workspace_transactions = data.workspaces.transactions.length;
    data.receipt_photos = await signReceiptPhotos(sb, data.receipt_attachments, nowMs);
    await verifyOwner(sb, uid);
    const cleanData = stripSecretFields(data);
    // Daftar tautan foto dikembalikan sesudah pembersihan: signed URL
    // memuat token terbatas (satu objek, 7 hari) yang memang fungsinya.
    cleanData.receipt_photos = data.receipt_photos;
    return {
      schema: PDP_EXPORT_SCHEMA,
      version: PDP_EXPORT_VERSION,
      exportedAt: new Date(nowMs).toISOString(),
      user: { id: uid, email: String(user.email || '') },
      about: fileText('pdp.file_about'),
      data: cleanData,
      counts,
      omitted: {
        tables: Object.assign({}, PDP_EXCLUDED_TABLES),
        setting_keys: settings.omitted,
        columns: fileText('pdp.file_columns')
      }
    };
  }

  function pdpExportFilename(todayIso) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(todayIso || '')) ? todayIso : new Date().toISOString().slice(0, 10);
    return 'MyKeuGuech_Ekspor_PDP_' + day + '.json';
  }

  function swalClass() {
    return { popup: typeof getSwalClass === 'function' ? getSwalClass() : '' };
  }

  function esc(v) { return escapeHtmlJS(v == null ? '' : String(v)); }

  // Pintu masuk Pengaturan > Privasi. opts.skipIntro dipakai alur hapus
  // akun (penjelasan sudah tampil di dialog tawarannya).
  async function exportAllDataPdp(opts) {
    const o = opts && typeof opts === 'object' && !opts.type ? opts : {};
    if (root.__mkDemoMode) {
      await Swal.fire({ icon: 'info', title: t('pdp.title'), text: t('pdp.demo'), customClass: swalClass() });
      return false;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      await Swal.fire({ icon: 'warning', title: t('pdp.title'), text: t('pdp.offline'), customClass: swalClass() });
      return false;
    }
    const owner = root.__mkAuthUserId;
    if (!o.skipIntro) {
      const intro = await Swal.fire({
        title: t('pdp.title'),
        html: '<div class="text-left text-sm space-y-2">'
          + '<p>' + esc(t('pdp.intro')) + '</p>'
          + '<p>' + esc(t('pdp.vs_backup')) + '</p>'
          + '<p>' + esc(t('pdp.photos')) + '</p>'
          + '<p class="font-bold">' + esc(t('pdp.unencrypted')) + '</p>'
          + '</div>',
        showCancelButton: true,
        confirmButtonText: t('pdp.export_now'),
        cancelButtonText: t('btn.batal'),
        customClass: swalClass()
      });
      if (!intro || !intro.isConfirmed) return false;
    }
    Swal.fire({ title: t('pdp.preparing'), text: t('pdp.preparing_text'), allowOutsideClick: false, didOpen: () => Swal.showLoading(), customClass: swalClass() });
    try {
      checkOwner(owner);
      const payload = await buildPdpExport({ owner });
      await verifyOwner(getSb(), owner);
      checkOwner(owner);
      const today = typeof localToday === 'function' ? localToday() : '';
      if (typeof root.saveOrShareFile !== 'function') throw new Error('Fitur simpan berkas tidak tersedia.');
      await root.saveOrShareFile(JSON.stringify(payload, null, 2), pdpExportFilename(today), 'application/json;charset=utf-8');
      const failed = payload.data.receipt_photos.failed;
      const photos = payload.data.receipt_photos.items.length;
      // Alur hapus akun menampilkan pesan foto sendiri (lalu membatalkan
      // hapus), jadi dialog sukses biasa cukup untuk pintu Pengaturan.
      if (!o.quietSuccess || !photos) {
        await Swal.fire({
          icon: 'success',
          title: t('pdp.done'),
          text: t('pdp.done_text').replace('{tx}', String(payload.counts.transactions || 0))
            + (failed ? ' ' + t('pdp.photos_failed').replace('{n}', String(failed)) : ''),
          customClass: swalClass()
        });
      }
      return { exported: true, photos };
    } catch (e) {
      if (typeof showActionError === 'function') showActionError(e);
      else await Swal.fire({ icon: 'error', title: t('pdp.failed'), customClass: swalClass() });
      return false;
    }
  }

  // Tawaran di alur hapus akun, SEBELUM dialog konfirmasi akhir.
  // true = lanjut ke konfirmasi hapus; false = batal (termasuk bila
  // ekspor yang dipilih gagal, supaya pengguna bisa mengulang dulu).
  // Berkas memuat foto struk = hapus akun DIBATALKAN: delete-account
  // menghapus semua berkas bucket receipt-attachments sebelum
  // deleteUser, jadi signed URL di berkas langsung mati. Pengguna
  // mengunduh fotonya dulu, lalu memulai hapus akun lagi.
  async function offerPdpExportBeforeDelete() {
    const res = await Swal.fire({
      icon: 'info',
      title: t('pdp.offer_title'),
      html: '<div class="text-left text-sm space-y-2"><p>' + esc(t('pdp.offer_text')) + '</p><p>' + esc(t('pdp.vs_backup')) + '</p></div>',
      showDenyButton: true,
      showCancelButton: true,
      confirmButtonText: t('pdp.offer_export'),
      denyButtonText: t('pdp.offer_skip'),
      cancelButtonText: t('btn.batal'),
      customClass: swalClass()
    });
    if (res && res.isDenied) return true;
    if (!res || !res.isConfirmed) return false;
    const exported = await exportAllDataPdp({ skipIntro: true, quietSuccess: true });
    if (!exported) return false;
    if (exported.photos > 0) {
      await Swal.fire({
        icon: 'warning',
        title: t('pdp.photos_first_title'),
        text: t('pdp.photos_first_text').replace('{n}', String(exported.photos)),
        confirmButtonText: t('btn.tutup'),
        customClass: swalClass()
      });
      return false;
    }
    return true;
  }

  root.mkEksporPdp = {
    PDP_EXPORT_SCHEMA,
    PDP_EXPORT_VERSION,
    PDP_EXPORT_TABLES,
    PDP_WORKSPACE_TABLES,
    PDP_EXCLUDED_TABLES,
    RECEIPT_URL_TTL_SECONDS,
    isSecretKey,
    stripSecretFields,
    settingsForExport,
    buildPdpExport,
    pdpExportFilename
  };
  Object.assign(root, { exportAllDataPdp, offerPdpExportBeforeDelete });
})(typeof window !== 'undefined' ? window : globalThis);
