// @depends-on: error-messages.js, password-policy.js
/* supabase-admin.js — admin RBAC, profile settings, Telegram OTP & debt due dates */
(function () {
  'use strict';
  const core = window.__mkSb;
  if (!core) return;
  const { sb, fail, fetchAll, setSetting } = core;

  function assertSettingOwner(owner) {
    if (!owner || owner !== window.__mkAuthUserId) throw new Error('Sesi berubah. Muat ulang aplikasi.');
  }

  async function saveSettingVersion(owner, key, row, map) {
    assertSettingOwner(owner);
    const value = JSON.stringify(map);
    // Trigger SQL hanya mencakup kredit dan arisan. Rotasi token daftar saat menulis.
    const fields = key === 'shoppingPlans' ? {value, write_token: window.crypto.randomUUID()} : {value};
    let query;
    if (!row) {
      query = sb.from('settings').insert({ user_id: owner, key, ...fields });
    } else {
      query = sb.from('settings').update(fields).eq('user_id', owner).eq('key', key);
      query = row.write_token ? query.eq('write_token', row.write_token) : query.is('write_token', null);
    }
    const { data, error } = await query.select('key').maybeSingle();
    assertSettingOwner(owner);
    if (error && error.code !== '23505') fail(error);
    if (!data || error) {
      throw Object.assign(new Error('Pengaturan berubah di perangkat lain. Muat ulang lalu coba lagi.'),
        { code: key === 'arisanGroups' ? 'MK_ARISAN_CONFLICT' : 'MK_SETTING_CONFLICT' });
    }
  }

  async function invokeEdgeFunction(fnName, body, fallbackErr) {
    const { data, error } = await sb.functions.invoke(fnName, { body });
    if (error) {
      let message = error.message || fallbackErr;
      const response = error.context;
      let code = '';
      if (response && typeof response.json === 'function') {
        try {
          const details = await response.json();
          if (details && typeof details.error === 'string') message = details.error;
          if (details && typeof details.code === 'string') code = details.code;
        } catch (parseError) {
          console.error(`Gagal membaca detail error ${fnName}:`, parseError);
        }
      }
      const err = new Error(message);
      if (code) err.code = code;
      throw err;
    }
    if (!data || data.success !== true) throw new Error((data && data.error) || fallbackErr);
    return data;
  }

  // Wave 3.1 / S5 — shared password policy (web/password-policy.js).
  // Throws the first policy error message. Falls back to the old
  // length-only check when the policy file has not been loaded (yet).
  function enforcePasswordPolicy(password, email) {
    const pol = (window.__mkFeat && window.__mkFeat.passwordPolicy) || window.__mkPasswordPolicy;
    if (pol && typeof pol.validatePassword === 'function') {
      const res = pol.validatePassword(password, { email });
      if (!res.ok) throw new Error((res.errors[0] && res.errors[0].message) || 'Password tidak memenuhi kebijakan keamanan.');
      return;
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      throw new Error('Password harus terdiri dari 8 sampai 128 karakter.');
    }
  }

  // Gelombang 6: logAdminActionSafe klien dihapus — audit hanya
  // dicatat server oleh Edge Function (dengan metode re-auth), dan
  // grant EXECUTE admin_log_action untuk authenticated dicabut di
  // migrasi 20261208040000 supaya sesi admin tidak bisa menyisipkan
  // baris audit palsu.

  // Admin — daftar pengguna beserta aktivitas terakhirnya (Gelombang
  // admin: kolom Perubahan Terakhir). Sumber TUNGGAL: RPC
  // get_admin_user_activity (migrasi 20261128100000) — JANGAN lagi
  // fetchAll('profiles'): tabel profiles tidak menyimpan aktivitas,
  // dan daftar tanpa data aktivitas akan menyesatkan (mis. semua
  // pengguna tampak aktif). Bila RPC gagal, lempar error yang jelas
  // supaya panel menampilkan pesan gagal, bukan daftar kosong data.
  async function api_getAdminActivity() {
    if (window.sessionRole !== 'admin') throw new Error('Hanya untuk administrator.');
    const { data, error } = await sb.rpc('get_admin_user_activity');
    if (error) {
      throw new Error('Gagal memuat data aktivitas pengguna (get_admin_user_activity): ' + (error.message || String(error)));
    }
    const rows = Array.isArray(data) ? data : (data ? [data] : []);
    // RPC mengembalikan user_id (bukan id) — normalisasi ke bentuk
    // yang dipakai panel admin (u.id) tanpa mengubah nama field RPC.
    return rows.map((r) => ({
      id: r.user_id,
      user_id: r.user_id,
      email: r.email,
      display_name: r.display_name,
      role: r.role,
      status: r.status,
      created_at: r.created_at,
      last_sign_in_at: r.last_sign_in_at,
      last_activity_at: r.last_activity_at,
      last_change_at: r.last_change_at,
      days_inactive: (r.days_inactive === null || r.days_inactive === undefined) ? null : Number(r.days_inactive),
      deletion_due_in_days: (r.deletion_due_in_days === null || r.deletion_due_in_days === undefined) ? null : Number(r.deletion_due_in_days),
      suspended_at: r.suspended_at, suspend_reason: r.suspend_reason,
      suspend_due_in_days: r.suspend_due_in_days, deletion_claimed_at: r.deletion_claimed_at,
      request_id: r.request_id, request_reason: r.request_reason, requested_at: r.requested_at,
      warning_sent_at: r.warning_sent_at
    }));
  }

  // Admin — notifikasi in-app auto-hapus akun dormant (pengganti
  // email Resend). Sumber TUNGGAL: RPC get_admin_notifications
  // (migrasi 20261128110000) — JANGAN ubah nama/kolom kontrak RPC.
  // Gagal RPC di sini DITELAN oleh api_getAdminData (fail-soft):
  // panel pengguna tetap jalan, hanya bagian notifikasi yang
  // menampilkan pesan gagal kecil.
  async function api_getAdminNotifications() {
    if (window.sessionRole !== 'admin') throw new Error('Hanya untuk administrator.');
    const { data, error } = await sb.rpc('get_admin_notifications');
    if (error) {
      throw new Error('Gagal memuat notifikasi admin (get_admin_notifications): ' + (error.message || String(error)));
    }
    const rows = Array.isArray(data) ? data : (data ? [data] : []);
    // Baris RPC dipertahankan apa adanya (jangan ubah nama field).
    return rows.map((r) => ({
      id: r.id,
      type: r.type,
      target_user_id: r.target_user_id,
      target_email: r.target_email,
      title: r.title,
      body: r.body,
      created_at: r.created_at,
      read_at: r.read_at
    }));
  }

  // Admin — status kesehatan 6 job cron terjadwal (v3.20.31).
  // Sumber TUNGGAL: RPC get_cron_job_health (migrasi
  // 20261130010000) — satu baris per job + run terbaru; job yang
  // belum pernah jalan tetap muncul dengan last_status null
  // ("Belum pernah jalan"). Gagal RPC di sini DITELAN oleh
  // loadCronHealth di ui-admin.js (fail-soft): panel pengguna tetap
  // jalan, hanya bagian cron yang menampilkan pesan gagal kecil.
  // Gate sesungguhnya server-side (RPC memeriksa is_admin()).
  async function api_getCronHealth() {
    if (window.sessionRole !== 'admin') throw new Error('Hanya untuk administrator.');
    const { data, error } = await sb.rpc('get_cron_job_health');
    if (error) {
      throw new Error('Gagal memuat status cron (get_cron_job_health): ' + (error.message || String(error)));
    }
    const rows = Array.isArray(data) ? data : (data ? [data] : []);
    // Baris RPC dipertahankan apa adanya (jangan ubah nama field).
    return rows.map((r) => ({
      seq: (r.seq === null || r.seq === undefined) ? null : Number(r.seq),
      job: r.job,
      schedule_wib: r.schedule_wib,
      last_started_at: r.last_started_at,
      last_finished_at: r.last_finished_at,
      last_status: r.last_status,
      last_error: r.last_error
    }));
  }

  async function api_markAdminNotificationRead(notificationId) {
    if (window.sessionRole !== 'admin') throw new Error('Hanya untuk administrator.');
    const { error } = await sb.rpc('mark_admin_notification_read', { p_notification_id: notificationId });
    if (error) {
      throw new Error('Gagal menandai notifikasi dibaca (mark_admin_notification_read): ' + (error.message || String(error)));
    }
    return true;
  }

  Object.assign(core.handlers, {
    async api_getAdminActivity() {
      return api_getAdminActivity();
    },

    async api_getAdminNotifications() {
      return api_getAdminNotifications();
    },

    async api_getCronHealth() {
      return api_getCronHealth();
    },

    async api_markAdminNotificationRead(notificationId) {
      return api_markAdminNotificationRead(notificationId);
    },

    // Langkah 8: funnel aktivasi agregat anonim (admin saja;
    // gate sesungguhnya RPC get_activation_funnel/is_admin).
    async api_getActivationFunnel() {
      if (window.sessionRole !== 'admin') throw new Error('Hanya untuk administrator.');
      const { data, error } = await sb.rpc('get_activation_funnel', { p_days: 30 });
      if (error) {
        throw new Error('Gagal memuat funnel aktivasi (get_activation_funnel): ' + (error.message || String(error)));
      }
      return (Array.isArray(data) ? data : []).map((r) => ({
        step: String(r.step || ''),
        total: Number(r.total) || 0
      }));
    },

    async api_getAdminData() {
      if (window.sessionRole !== 'admin') throw new Error('Akses ditolak: Hanya untuk administrator.');
      const { data: authData, error: authError } = await sb.auth.getUser();
      fail(authError);
      if (!authData.user) throw new Error('Sesi login tidak valid. Silakan masuk kembali.');
      const [profiles, statsRes, auditRes, notificationsRes] = await Promise.all([
        api_getAdminActivity(),
        sb.rpc('get_admin_platform_stats'),
        sb.from('admin_audit_logs').select('id,actor_email,action,target_email,details,created_at').order('created_at', { ascending: false }).limit(25),
        // Notifikasi fail-soft: RPC gagal JANGAN gagalkan seluruh panel —
        // kembalikan [] + penanda gagal, UI menampilkan pesan kecil saja.
        api_getAdminNotifications()
          .then((rows) => ({ ok: true, rows }))
          .catch((err) => { console.error('api_getAdminNotifications gagal:', err); return { ok: false, rows: [] }; })
      ]);

      let stats;
      if (!statsRes.error && Array.isArray(statsRes.data) && statsRes.data.length) {
        const s = statsRes.data[0];
        stats = {
          totalUsers: Number(s.total_users) || profiles.length,
          activeUsers: Number(s.active_users) || 0,
          suspendedUsers: Number(s.suspended_users) || 0,
          totalTelegramChats: Number(s.total_telegram_chats) || 0,
          totalTransactions: Number(s.total_transactions) || 0
        };
      } else {
        // Fallback bila RPC statistik gagal: jumlah chat Telegram platform
        // TIDAK bisa dihitung dari klien lagi — sejak Gelombang 2.2, policy
        // telegram_chats hanya mengizinkan SELECT baris sendiri, jadi query
        // langsung hanya mengembalikan chat milik admin sendiri (angka salah).
        // Tampilkan 0 daripada angka yang menyesatkan; angka benar hanya
        // dari RPC get_admin_platform_stats.
        stats = {
          totalUsers: profiles.length,
          activeUsers: profiles.filter((p) => p.status === 'active').length,
          suspendedUsers: profiles.filter((p) => p.status === 'suspended').length,
          totalTelegramChats: 0
        };
      }

      const auditLogs = !auditRes.error && Array.isArray(auditRes.data) ? auditRes.data : [];
      const notifications = Array.isArray(notificationsRes.rows) ? notificationsRes.rows : [];
      return { users: profiles, currentUserId: authData.user.id, stats, auditLogs, notifications, notificationsError: !notificationsRes.ok };
    },

    // Gelombang 6: bukti re-auth segar. Modal ui-admin memanggil
    // status dulu (metode tersedia), lalu issue dengan password
    // admin sendiri (atau passkey lewat fungsi webauthn). Token
    // bukti sekali pakai diteruskan ke operasi destruktif; server
    // yang memutuskan — klien tidak pernah menandai "sudah
    // terverifikasi" sendiri.
    async api_adminReauthStatus() {
      if (window.sessionRole !== 'admin') throw new Error('Hanya untuk administrator.');
      return invokeEdgeFunction('admin-reauth', { action: 'status' }, 'Status verifikasi ulang gagal dimuat.');
    },

    async api_adminReauthIssue(adminAction, targetUserId, detail, password) {
      if (window.sessionRole !== 'admin') throw new Error('Hanya untuk administrator.');
      if (typeof password !== 'string' || !password) throw new Error('Masukkan password akun admin Anda.');
      const res = await invokeEdgeFunction('admin-reauth', {
        action: 'issue', adminAction, targetUserId, detail: detail || '',
        method: 'password', password
      }, 'Verifikasi ulang gagal. Periksa kembali, lalu coba lagi.');
      if (!res.reauthToken) throw new Error('Verifikasi ulang gagal. Periksa kembali, lalu coba lagi.');
      return res.reauthToken;
    },

    async api_decideUnsuspend(userId, status, reauthToken, requestId, note) {
      if (window.sessionRole !== 'admin' || !requestId) throw new Error('Permintaan tidak valid.');
      return invokeEdgeFunction('admin-user-ops', {
        action: 'set_user_status', userId, status, reauthToken, requestId, note
      }, 'Gagal memproses permintaan.');
    },

    async api_setUserStatus(userId, status, reauthToken) {
      // Pre-check UX saja: window.sessionRole bisa diubah dari DevTools, jadi
      // otorisasi sesungguhnya ditegakkan server oleh edge function admin-user-ops.
      if (window.sessionRole !== 'admin') throw new Error('Hanya untuk administrator.');
      const { data: authData, error: authError } = await sb.auth.getUser();
      fail(authError);
      if (authData.user && authData.user.id === userId && status !== 'active') {
        throw new Error('Admin tidak dapat menonaktifkan akunnya sendiri.');
      }
      // Audit dicatat server oleh edge function (tidak lagi logAdminActionSafe di sini).
      await invokeEdgeFunction('admin-user-ops', { action: 'set_user_status', userId, status, reauthToken }, 'Gagal memperbarui status pengguna.');
      return true;
    },

    async api_setUserRole(userId, role, reauthToken) {
      // Pre-check UX saja: window.sessionRole bisa diubah dari DevTools, jadi
      // otorisasi sesungguhnya ditegakkan server oleh edge function admin-user-ops.
      if (window.sessionRole !== 'admin') throw new Error('Hanya untuk administrator.');
      const { data: authData, error: authError } = await sb.auth.getUser();
      fail(authError);
      if (authData.user && authData.user.id === userId && role !== 'admin') {
        throw new Error('Admin tidak dapat menurunkan role akunnya sendiri.');
      }
      // Audit dicatat server oleh edge function (tidak lagi logAdminActionSafe di sini).
      await invokeEdgeFunction('admin-user-ops', { action: 'set_user_role', userId, role, reauthToken }, 'Gagal memperbarui role pengguna.');
      return true;
    },

    // T3: ganti password wajib membuktikan password lama dulu, lalu cabut
    // semua sesi lain (scope 'others') agar sesi di perangkat lain / yang
    // dicuri tidak tetap hidup setelah password diganti. Sesi saat ini
    // tetap berjalan. Pesan error sengaja generik: jangan membocorkan
    // apakah akun ada atau password mana yang salah.
    async api_updateOwnPassword(oldPassword, newPassword) {
      if (typeof oldPassword !== 'string' || !oldPassword) {
        throw new Error('Masukkan password lama Anda saat ini.');
      }
      // Policy first (before any auth call), without the email rule —
      // the email is only known after getUser() below.
      enforcePasswordPolicy(newPassword, null);
      const { data: authData, error: authError } = await sb.auth.getUser();
      fail(authError);
      if (!authData.user || !authData.user.email) throw new Error('Sesi login tidak valid. Silakan masuk kembali.');
      // Email rule, now that the email is known.
      const pol = (window.__mkFeat && window.__mkFeat.passwordPolicy) || window.__mkPasswordPolicy;
      if (pol && typeof pol.containsEmailLocalPart === 'function'
        && pol.containsEmailLocalPart(newPassword, authData.user.email)) {
        throw new Error('Password tidak boleh mengandung bagian dari alamat email Anda.');
      }
      let verifyError = null;
      try {
        const res = await sb.auth.signInWithPassword({ email: authData.user.email, password: oldPassword });
        verifyError = res && res.error ? res.error : null;
      } catch (err) {
        verifyError = err;
      }
      if (verifyError) throw new Error('Password lama tidak valid.');
      const { error } = await sb.auth.updateUser({ password: newPassword });
      fail(error);
      // Audit 23 Des 2026: password lama jangan tetap membuka kunci
      // aplikasi di perangkat ini (wrap ulang, atau buang wrap password).
      try {
        const bio = window.__mkFeat && window.__mkFeat.biolock;
        if (bio && typeof bio.rotateBiolockPasswordWrap === 'function') {
          await bio.rotateBiolockPasswordWrap(oldPassword, newPassword);
        }
      } catch (_) { /* best-effort: password server sudah berganti */ }
      try {
        await sb.auth.signOut({ scope: 'others' });
      } catch (revokeError) {
        throw new Error('Password berhasil diubah, tetapi sesi lain gagal dicabut. Silakan logout lalu masuk kembali.');
      }
    },

    async api_updateOwnProfile(displayName) {
      const name = String(displayName || '').trim().slice(0, 60);
      if (name.length < 2) throw new Error('Nama tampilan minimal 2 karakter.');
      const { data, error } = await sb.rpc('update_own_display_name', { p_display_name: name });
      fail(error);
      window.sessionUser = data || name;
      return { displayName: window.sessionUser };
    },

    async api_adminSetPassword(userId, password, reauthToken) {
      if (window.sessionRole !== 'admin') throw new Error('Hanya untuk administrator.');
      enforcePasswordPolicy(password, null);
      // Audit dicatat server oleh admin-password (termasuk metode
      // re-auth) — logAdminActionSafe klien lama dihapus supaya
      // tidak ada baris audit ganda tanpa konteks verifikasi.
      await invokeEdgeFunction('admin-password', { userId, password, reauthToken }, 'Reset password gagal.');
    },

    async api_adminUnlinkTelegram(userId, reauthToken) {
      if (window.sessionRole !== 'admin') throw new Error('Hanya untuk administrator.');
      // Gelombang 6: fallback RPC admin_unlink_user_telegram
      // DIHAPUS — jalur itu melewati bukti re-auth segar (dan grant
      // EXECUTE-nya dicabut dari authenticated di migrasi
      // 20261208040000). Unlink hanya lewat Edge Function.
      return invokeEdgeFunction('admin-user-ops', { action: 'unlink_telegram', userId, reauthToken }, 'Gagal memutus tautan Telegram.');
    },

    async api_adminDeleteUser(userId, confirmation, reauthToken) {
      if (window.sessionRole !== 'admin') throw new Error('Hanya untuk administrator.');
      const token = String(confirmation || '').trim().toUpperCase();
      if (!['HAPUS', 'DELETE'].includes(token)) throw new Error('Ketik HAPUS untuk konfirmasi penghapusan akun.');
      return invokeEdgeFunction('admin-user-ops', { action: 'delete_user', userId, confirmation: token, reauthToken }, 'Penghapusan akun pengguna gagal.');
    },

    async api_generateTelegramOTP() {
      if (!window.crypto || !window.crypto.getRandomValues) {
        throw new Error('Browser ini tidak mendukung pembuatan kode pairing yang aman.');
      }
      const sample = new Uint32Array(1);
      const ceiling = Math.floor(0x100000000 / 100000000) * 100000000;
      let value;
      do {
        window.crypto.getRandomValues(sample);
        value = sample[0];
      } while (value >= ceiling);
      const otp = String(value % 100000000).padStart(8, '0');
      const { error } = await sb.rpc('replace_telegram_pairing', { p_otp: otp });
      fail(error);
      return otp;
    },

    // --- Bot Telegram personal (Gelombang 2.2: bring your own bot) --------
    // Token bot TIDAK PERNAH disimpan di perangkat: token dikirim sekali ke
    // Edge Function telegram-setup, divalidasi ke Telegram (getMe),
    // dienkripsi (AES-GCM) dan disimpan di server. Status yang dikembalikan
    // hanya berisi username bot — tanpa token.
    async api_getTelegramBotStatus() {
      const res = await invokeEdgeFunction('telegram-setup', { action: 'get_status' });
      // Langkah 8: transisi bot terhubung (baseline diam untuk
      // yang sudah terhubung sebelum fitur ini ada).
      try {
        if (window.mkActivation) {
          window.mkActivation.observeTelegramConnected(Boolean(res && res.connected));
        }
      } catch (_) { /* abaikan */ }
      return res; // { connected: boolean, bot_username?, bot_user_id?, created_at? }
    },

    async api_connectTelegramBot(token) {
      const t = String(token || '').trim();
      if (!t) throw new Error('Tempel token bot dari @BotFather terlebih dahulu.');
      if (!/^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(t)) {
        throw new Error('Format token tidak valid. Salin token lengkap dari @BotFather.');
      }
      const res = await invokeEdgeFunction('telegram-setup', { action: 'connect_bot', token: t });
      return res; // { bot_username, bot_user_id }
    },

    async api_disconnectTelegramBot() {
      await invokeEdgeFunction('telegram-setup', { action: 'disconnect_bot' });
      return true;
    },

    async api_rotateTelegramBotWebhook() {
      await invokeEdgeFunction('telegram-setup', { action: 'rotate_webhook' });
      return true;
    },

    // Wave 3.5 / S36 (§10): entri tidak valid DITOLAK dengan pesan yang
    // menyebut kuncinya — jangan lagi dibuang diam-diam lalu mengembalikan
    // sukses seolah semua tersimpan.
    async api_saveDebtDueDates(dueMap) {
      if (!dueMap || typeof dueMap !== 'object' || Array.isArray(dueMap)) {
        throw new Error('Data tanggal jatuh tempo tidak valid.');
      }
      const clean = {};
      const invalid = [];
      Object.keys(dueMap).forEach((k) => {
        const key = String(k).slice(0, 120);
        const v = String(dueMap[k] || '').slice(0, 10);
        // Format YYYY-MM-DD + tanggal kalender nyata (tolak 2026-02-30).
        // Gelombang 5.3 (Q10): validasi via isValidIsoDate() bersama
        // (komponen lokal) — menggantikan round-trip toISOString()
        // (UTC) yang dulu butuh parse 'Z' eksplisit agar tidak
        // menolak tanggal valid di zona waktu positif (WIB).
        const roundTrips = typeof isValidIsoDate === 'function'
          ? isValidIsoDate(v)
          : /^\d{4}-\d{2}-\d{2}$/.test(v)
            && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
        if (roundTrips) clean[key] = v;
        else invalid.push(key);
      });
      if (invalid.length) {
        throw new Error('Tanggal jatuh tempo tidak valid untuk: ' + invalid.slice(0, 5).join(', ') + (invalid.length > 5 ? ' …' : ''));
      }
      await setSetting('debtDueDates', JSON.stringify(clean));
      return { debtDueDates: clean };
    },

    // Langkah 2 Catat Cepat: simpan template transaksi ke settings
    // per pengguna (RLS own-rows tabel settings, tanpa migrasi).
    // Validasi ketat: entri tidak valid DITOLAK dengan alasan,
    // bukan dibuang diam-diam (pola api_saveDebtDueDates).
    async api_saveQuickTemplates(list) {
      const fp = window.FinancePro;
      if (!fp || typeof fp.normalizeQuickTemplates !== 'function') {
        throw new Error('Modul template belum siap. Muat ulang aplikasi.');
      }
      const { templates, errors } = fp.normalizeQuickTemplates(list, { strict: true });
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      await setSetting('quickTemplates', JSON.stringify(templates));
      return { quickTemplates: templates };
    },

    // Langkah 3 Catat Cepat: simpan aturan auto-kategori ke settings
    // per pengguna (RLS own-rows, tanpa migrasi). Validasi ketat:
    // entri rusak DITOLAK dengan alasan, bukan dibuang diam-diam.
    async api_saveCategoryRules(list) {
      const fp = window.FinancePro;
      if (!fp || typeof fp.normalizeCategoryRules !== 'function') {
        throw new Error('Modul aturan kategori belum siap. Muat ulang aplikasi.');
      }
      const { rules, errors } = fp.normalizeCategoryRules(list, { strict: true });
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      await setSetting('categoryRules', JSON.stringify(rules));
      return { categoryRules: rules };
    },

    // Gelombang 2 v3.28: ikon/emoji kategori ke settings per pengguna
    // (key 'categoryIcons', RLS own-rows, tanpa migrasi). Validasi ketat:
    // entri rusak DITOLAK dengan alasan.
    async api_saveCategoryIcons(map) {
      const fp = window.FinancePro;
      if (!fp || typeof fp.normalizeCategoryIcons !== 'function') {
        throw new Error('Modul ikon kategori belum siap. Muat ulang aplikasi.');
      }
      const { icons, errors } = fp.normalizeCategoryIcons(map, { strict: true });
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      await setSetting('categoryIcons', JSON.stringify(icons));
      return { categoryIcons: icons };
    },

    // v3.40 (review L2): baca peta gram target emas TERKINI saja.
    // Dipakai antrean offline untuk mencatat nilai server saat patch
    // gram ditahan bersama konflik goal, lalu membandingkannya lagi
    // saat konflik diputuskan (patch basi tidak menimpa gram baru).
    async api_getGoalGoldGrams() {
      const fp = window.FinancePro;
      const { data: row, error } = await sb.from('settings').select('value').eq('key', 'goalGoldGrams').maybeSingle();
      fail(error);
      let current = {};
      try { current = JSON.parse((row && row.value) || '{}'); } catch (_) { current = {}; }
      return { goalGoldGrams: fp && typeof fp.normalizeGoalGoldGrams === 'function' ? fp.normalizeGoalGoldGrams(current).map : current };
    },

    // v3.29: gram per target emas ke settings per pengguna (key
    // 'goalGoldGrams', RLS own-rows, tanpa migrasi). Menerima PATCH
    // { goalId, entry | null } atau { patches: [...] } (restore), bukan
    // peta utuh: peta TERKINI dibaca dari server, patch diterapkan,
    // entri goal yang sudah tidak ada dipangkas dari daftar goal
    // server, lalu seluruhnya divalidasi strict (gram > 0 dan
    // <= 100.000, harga wajar, tanggal nyata, ukuran) sebelum ditulis.
    // Perangkat basi / antrean offline tidak lagi mengembalikan gram
    // goal lain ke nilai lama. Baca-ubah-tulis ini tidak atomik;
    // jendela balapannya tinggal di antara dua permintaan.
    async api_saveGoalGoldGrams(patch) {
      const fp = window.FinancePro;
      if (!fp || typeof fp.normalizeGoalGoldPatch !== 'function') {
        throw new Error('Modul target emas belum siap. Muat ulang aplikasi.');
      }
      const { patches, errors } = fp.normalizeGoalGoldPatch(patch);
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      const { data: row, error } = await sb.from('settings').select('value').eq('key', 'goalGoldGrams').maybeSingle();
      fail(error);
      let current = {};
      try { current = JSON.parse((row && row.value) || '{}'); } catch (_) { current = {}; }
      let goalIds = null;
      try {
        const { data: goals, error: goalsError } = await sb.from('financial_goals').select('id');
        if (!goalsError && Array.isArray(goals)) goalIds = goals.map((g) => String(g.id));
      } catch (_) { goalIds = null; }
      const next = fp.pruneGoalGoldMap(fp.applyGoalGoldPatches(current, patches), goalIds);
      const { map: clean, errors: mapErrors } = fp.normalizeGoalGoldGrams(next, { strict: true });
      if (mapErrors.length) throw new Error(mapErrors.slice(0, 3).join(' '));
      await setSetting('goalGoldGrams', JSON.stringify(clean));
      return { goalGoldGrams: clean };
    },

    // v3.40: minimal bayar + bunga per dompet kartu kredit/PayLater
    // (key 'creditWalletMeta'), pola api_saveGoalGoldGrams: PATCH
    // { walletId, entry | null } atau { patches }, peta TERKINI dibaca
    // dari server, entri dompet yang sudah tidak ada dipangkas, lalu
    // seluruhnya divalidasi strict sebelum ditulis. G4-L2: patch restore
    // { patches, addOnly: true } hanya menambah; dompet yang sudah punya
    // pengaturan di peta terkini dilewati dan dilaporkan di
    // skippedWalletIds.
    async api_saveCreditWalletMeta(patch) {
      const fp = window.FinancePro;
      if (!fp || typeof fp.normalizeCreditMetaPatch !== 'function' || typeof fp.skippedCreditMetaPatches !== 'function') {
        throw new Error('Modul dompet kredit belum siap. Muat ulang aplikasi.');
      }
      const { patches, errors } = fp.normalizeCreditMetaPatch(patch);
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      const owner = window.__mkAuthUserId;
      assertSettingOwner(owner);
      const { data: row, error } = await sb.from('settings').select('value,write_token').eq('user_id', owner).eq('key', 'creditWalletMeta').maybeSingle();
      assertSettingOwner(owner);
      fail(error);
      // F3: bentuk yang tidak dikenal versi ini = batal, tidak ditimpa.
      const current = fp.readSettingMapForWrite(row && row.value, fp.normalizeCreditWalletMeta);
      const skippedWalletIds = fp.skippedCreditMetaPatches(current, patches);
      // Semua patch tambah-saja dilewati: tidak ada yang berubah, jangan tulis.
      if (skippedWalletIds.length === patches.length) return { creditWalletMeta: current, skippedWalletIds };
      let walletIds = null;
      try {
        const { data: wallets, error: walletsError } = await sb.from('wallets').select('id');
        if (!walletsError && Array.isArray(wallets)) walletIds = wallets.map((w) => String(w.id));
      } catch (_) { walletIds = null; }
      const next = fp.pruneGoalGoldMap(fp.applyCreditMetaPatches(current, patches), walletIds);
      const { map: clean, errors: mapErrors } = fp.normalizeCreditWalletMeta(next, { strict: true });
      if (mapErrors.length) throw new Error(mapErrors.slice(0, 3).join(' '));
      await saveSettingVersion(owner, 'creditWalletMeta', row, clean);
      return { creditWalletMeta: clean, skippedWalletIds };
    },

    // Daftar belanja memakai token versi per pengguna dan hash per kategori.
    async api_saveShoppingPlans(patch) {
      const fp = window.FinancePro;
      if (!fp || typeof fp.normalizeShoppingPatch !== 'function') {
        throw new Error('Modul belanja belum siap. Muat ulang aplikasi.');
      }
      const { patches, errors } = fp.normalizeShoppingPatch(patch);
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      const owner = window.__mkAuthUserId;
      assertSettingOwner(owner);
      const { data: row, error } = await sb.from('settings').select('value,write_token').eq('user_id', owner).eq('key', 'shoppingPlans').maybeSingle();
      assertSettingOwner(owner);
      fail(error);
      const current = fp.readSettingMapForWrite(row && row.value, fp.normalizeShoppingPlans);
      let next;
      try {
        next = fp.applyShoppingPatches(current, patches);
      } catch (e) {
        if (e && e.code === 'MK_SHOPPING_CONFLICT') e.shoppingPlans = current;
        throw e;
      }
      const { map: clean, errors: mapErrors } = fp.normalizeShoppingPlans(next, { strict: true });
      if (mapErrors.length) throw new Error(mapErrors.slice(0, 3).join(' '));
      await saveSettingVersion(owner, 'shoppingPlans', row, clean);
      return { shoppingPlans: clean };
    },
    // v3.40: pelacak arisan (key 'arisanGroups'). PATCH per grup:
    // { groupId, group | null, baseHash } (grup utuh; ditolak bila grup
    // di server sudah berubah sejak dibaca) atau { groupId, round }
    // (delta satu putaran, digabung di atas grup terkini), atau
    // { patches }. Bentuk data server yang tidak dikenal versi ini =
    // batal (F3). Konflik membawa peta terkini supaya klien bisa
    // menyegarkan tampilan tanpa muat ulang penuh.
    async api_saveArisanGroups(patch) {
      const fp = window.FinancePro;
      if (!fp || typeof fp.normalizeArisanPatch !== 'function') {
        throw new Error('Modul arisan belum siap. Muat ulang aplikasi.');
      }
      const { patches, errors } = fp.normalizeArisanPatch(patch);
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      const owner = window.__mkAuthUserId;
      assertSettingOwner(owner);
      const { data: row, error } = await sb.from('settings').select('value,write_token').eq('user_id', owner).eq('key', 'arisanGroups').maybeSingle();
      assertSettingOwner(owner);
      fail(error);
      const current = fp.readSettingMapForWrite(row && row.value, fp.normalizeArisanGroups);
      let next;
      try {
        next = fp.applyArisanPatches(current, patches);
      } catch (e) {
        if (e && e.code === 'MK_ARISAN_CONFLICT') e.arisanGroups = current;
        throw e;
      }
      const { map: clean, errors: mapErrors } = fp.normalizeArisanGroups(next, { strict: true });
      if (mapErrors.length) throw new Error(mapErrors.slice(0, 3).join(' '));
      await saveSettingVersion(owner, 'arisanGroups', row, clean);
      return { arisanGroups: clean };
    },

    // Langkah 4 Catat Cepat: simpan penanda langganan ke settings
    // per pengguna (RLS own-rows, tanpa migrasi). Validasi ketat:
    // entri rusak DITOLAK dengan alasan, bukan dibuang diam-diam.
    async api_saveSubscriptionTracker(tracker) {
      const fp = window.FinancePro;
      if (!fp || typeof fp.normalizeSubscriptionTracker !== 'function') {
        throw new Error('Modul langganan belum siap. Muat ulang aplikasi.');
      }
      const { tracker: clean, errors } = fp.normalizeSubscriptionTracker(tracker, { strict: true });
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      await setSetting('subscriptionTracker', JSON.stringify(clean));
      return { subscriptionTracker: clean };
    },

    // Langkah 5 Catat Cepat: simpan pengaturan zakat ke settings
    // per pengguna (RLS own-rows, tanpa migrasi). Validasi ketat:
    // nilai rusak DITOLAK dengan alasan, bukan dibuang diam-diam.
    // Harga emas/perak di sini SELALU isian manual pengguna.
    async api_saveZakatSettings(settings) {
      const fp = window.FinancePro;
      if (!fp || typeof fp.normalizeZakatSettings !== 'function') {
        throw new Error('Modul zakat belum siap. Muat ulang aplikasi.');
      }
      const { settings: clean, errors } = fp.normalizeZakatSettings(settings, { strict: true });
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      await setSetting('zakatSettings', JSON.stringify(clean));
      return { zakatSettings: clean };
    },

    // Langkah 6 Catat Cepat: simpan pengingat opt-in bot
    // Telegram ke settings per pengguna (RLS own-rows, tanpa
    // migrasi). Validasi ketat pola api_saveZakatSettings.
    async api_saveReminderSettings(settings) {
      const fp = window.FinancePro;
      if (!fp || typeof fp.normalizeReminderSettings !== 'function') {
        throw new Error('Modul pengingat belum siap. Muat ulang aplikasi.');
      }
      const { settings: clean, errors } = fp.normalizeReminderSettings(settings, { strict: true });
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      await setSetting('reminderSettings', JSON.stringify(clean));
      return { reminderSettings: clean };
    },

    // G7: mode privat bot Telegram (setting telegramPrivatePanel,
    // '1' aktif / '0' mati). Bot hanya bisa menyalakan; mematikan
    // hanya lewat aplikasi (keputusan pemilik 31 Des 2026).
    // G7 K2: bahasa pesan server (account-cleanup membaca settings.lang).
    async api_saveLangSetting(lang) {
      if (lang !== 'id' && lang !== 'en') throw new Error('Bahasa tidak valid.');
      await setSetting('lang', lang);
      return { lang };
    },

    async api_saveTelegramPrivatePanel(on) {
      if (on !== true && on !== false) throw new Error('Nilai mode privat Telegram tidak valid.');
      await setSetting('telegramPrivatePanel', on ? '1' : '0');
      return { telegramPrivatePanel: on };
    },

    // Langkah 6: uji kirim pengingat ke bot sendiri lewat edge
    // function telegram-bot (job reminder_test, JWT pengguna;
    // server hanya mengirim ke chat milik pengguna itu dan
    // membatasi 1x per 6 jam). Bukan jalur cron.
    async api_testTelegramReminder() {
      return invokeEdgeFunction('telegram-bot', { job: 'reminder_test' },
        'Uji kirim pengingat gagal.');
    },

    // T4: hapus akun wajib autentikasi ulang yang SEGAR. Dua jalur
    // (server `delete-account` yang memutuskan; klien hanya meneruskan
    // bukti yang diminta):
    //   (a) akun ber-password: password saat ini (perilaku lama).
    //   (b) akun Google-only: access token sesi yang baru diterbitkan
    //       lewat login ulang Google (oauthToken) — tanpa password.
    // Password diteruskan ke edge function, yang memverifikasinya di
    // server sebelum menghapus apa pun — klien hanya memeriksa format,
    // bukan kebenaran password. Token OAuth juga hanya diteruskan;
    // kesegarannya (amr/iat ≤ 10 menit) diperiksa server.
    async api_deleteOwnAccount(confirmation, password, oauthToken) {
      const confirmToken = String(confirmation || '').trim().toUpperCase();
      if (confirmToken !== 'HAPUS' && confirmToken !== 'DELETE') {
        throw new Error('Ketik HAPUS untuk mengonfirmasi penghapusan akun.');
      }
      if (typeof oauthToken === 'string' && oauthToken) {
        await invokeEdgeFunction('delete-account', { confirmation: confirmToken, oauth_token: oauthToken }, 'Penghapusan akun gagal.');
        return true;
      }
      if (typeof password !== 'string' || !password) {
        throw new Error('Masukkan password akun Anda saat ini untuk mengonfirmasi penghapusan akun.');
      }
      await invokeEdgeFunction('delete-account', { confirmation: confirmToken, password }, 'Penghapusan akun gagal.');
      return true;
    }
  });
})();
