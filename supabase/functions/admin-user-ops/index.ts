import { createClient } from 'npm:@supabase/supabase-js@2.119.2';

// Kunci Supabase format baru/legacy: helper bersama fail-closed
// (satu sumber untuk semua fungsi, B3 15 Des 2026).
import { supabasePublishableKey, supabaseSecretKey } from '../_shared/supabase-key-from-env.ts';


// --- CORS fail-closed (Gelombang 3.3, S14) ---------------------------------
// ALLOWED_ORIGIN wajib diisi (daftar origin dipisah koma, tanpa trailing
// slash). '*' di daftar DITOLAK — bukan wildcard. Origin request yang
// tidak ada di daftar TIDAK mendapat header Access-Control-Allow-Origin
// sama sekali (browser menolak). Request tanpa header Origin memakai
// origin pertama yang dikonfigurasi, atau default aman
// https://liandimiko.github.io bila env kosong. Set secret-nya eksplisit
// per environment saat deploy (lihat supabase/README.md).
const DEFAULT_ALLOWED_ORIGIN = 'https://liandimiko.github.io';

function resolveAllowedOrigin(req: Request): string | null {
  const raw = Deno.env.get('ALLOWED_ORIGIN') ?? '';
  const list = raw.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter((s) => s && s !== '*');
  const reqOrigin = (req.headers.get('origin') || '').trim().replace(/\/+$/, '');
  if (reqOrigin) return list.includes(reqOrigin) ? reqOrigin : null;
  return list[0] ?? DEFAULT_ALLOWED_ORIGIN;
}

function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = resolveAllowedOrigin(req);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
  if (origin) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function jsonResponse(req: Request, body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...buildCorsHeaders(req), 'Content-Type': 'application/json' },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// --- Dekripsi token bot personal (Gelombang 2.2) ----------------------------
// Desain sama dengan telegram-bot/core.ts dan telegram-setup/index.ts
// (AES-GCM, kunci = SHA-256 dari TELEGRAM_TOKEN_ENCRYPTION_KEY).
// Dipakai unlink_telegram untuk memanggil deleteWebhook pada bot pengguna.
const b64ToBytes = (s: string) => {
  const bin = atob(s);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

async function decryptBotToken(ivB64: string, cipherB64: string): Promise<string> {
  const secret = Deno.env.get('TELEGRAM_TOKEN_ENCRYPTION_KEY') ?? '';
  if (!secret) throw new Error('TELEGRAM_TOKEN_ENCRYPTION_KEY belum dikonfigurasi.');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  const key = await crypto.subtle.importKey('raw', hash, 'AES-GCM', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytes(ivB64) },
    key,
    b64ToBytes(cipherB64),
  );
  return new TextDecoder().decode(plain);
}

// --- Invalidasi cache token bot (hotfix kecil 6) ---------------------------
// tokenCache hidup di memori isolate telegram-bot (core.ts) — fungsi ini
// TIDAK BISA memanggil clearBotTokenCache() secara langsung (tidak ada
// memori bersama antar edge function). Invalidasi dikirim sebagai job
// internal 'clear_bot_token_cache' ke telegram-bot, diautentikasi header
// x-cron-secret (CRON_SECRET — pola yang dipakai pg_cron di
// schedule.sql). Best-effort: kegagalan di sini TIDAK BOLEH menggagalkan
// unlink. Diduplikasi dengan sengaja seperti helper enkripsi di atas —
// fungsi-fungsi ini TIDAK berbagi kode (deploy Edge Function per direktori).
async function invalidateBotTokenCache(supabaseUrl: string, uid: string): Promise<void> {
  const cronSecret = Deno.env.get('CRON_SECRET') ?? '';
  if (!supabaseUrl || !uid || !cronSecret) return;
  try {
    const r = await fetch(`${supabaseUrl}/functions/v1/telegram-bot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-cron-secret': cronSecret },
      body: JSON.stringify({ job: 'clear_bot_token_cache', user_id: uid }),
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) console.error('invalidateBotTokenCache gagal', uid, r.status);
  } catch (e) {
    console.error('invalidateBotTokenCache gagal', uid, e);
  }
}

// --- Audit lewat RPC (Gelombang 3.3, S14) -----------------------------------
// Migrasi Gelombang 3 (20261128040000_wave3_database.sql) mencabut
// INSERT langsung ke admin_audit_logs; semua pencatatan HARUS lewat
// admin_log_action() dengan allowlist aksi. Bentuk panggilan edge
// function menurut migrasi itu: adminClient (service_role) dengan actor
// eksplisit (p_actor_user_id/p_actor_email) — JWT service_role tidak
// membawa auth.uid(), jadi tanpa actor RPC menolak. Sprint 1 (migrasi
// 20261130120000) menambahkan validasi actor di DALAM fungsi: actor
// harus admin aktif di profiles, email diambil dari profiles.
//
// KEBIJAKAN KEGAGALAN AUDIT — DISATUKAN (Sprint 1 item 8): audit gagal
// = respons 500, aksi dianggap GAGAL dari sisi API — sama seperti
// admin-password. Sebelumnya fungsi ini best-effort (gagal audit hanya
// console.error) sementara admin-password 500 — inkonsisten. Catatan
// jujur: untuk set_user_role/set_user_status/unlink_telegram, mutasi
// profil SUDAH ter-commit sebelum audit dipanggil, jadi 500 di sini
// berarti "aksi jalan, audit gagal — admin wajib memeriksa dan
// mencatat manual" (pesan respons menyatakan itu). Untuk delete_user,
// audit dipanggil SEBELUM penghapusan, jadi 500 berarti akun belum
// dihapus. Mengembalikan pesan error (string) atau null bila sukses.
// Audit I: hapus berkas foto struk target sebelum akun dihapus
// (pola delete-account) — baris transaction_attachments ikut cascade,
// tetapi objek storage tidak; tanpa ini berkas yatim tertinggal.
// Best-effort + log, sama seperti delete-account.
async function removeReceiptFiles(
  client: ReturnType<typeof createOpsClient>, userId: string,
): Promise<void> {
  try {
    const { data: rows, error } = await client
      .from('transaction_attachments')
      .select('storage_path')
      .eq('user_id', userId)
      .limit(1000);
    if (error || !rows || rows.length === 0) return;
    const paths = rows.map((r: { storage_path?: string }) => r.storage_path).filter(Boolean) as string[];
    for (let i = 0; i < paths.length; i += 100) {
      const { error: removeError } = await client.storage
        .from('receipt-attachments')
        .remove(paths.slice(i, i + 100));
      if (removeError) console.error('receipt cleanup failed', removeError.message);
    }
  } catch (e) {
    console.error('receipt cleanup failed', e);
  }
}

async function logAdminAction(
  adminClient: ReturnType<typeof createOpsClient>,
  action: string,
  targetUserId: string,
  targetEmail: string,
  details: Record<string, unknown>,
  actorUserId: string,
  actorEmail: string,
): Promise<string | null> {
  const { error } = await adminClient.rpc('admin_log_action', {
    p_action: action,
    p_target_user_id: targetUserId,
    p_target_email: targetEmail,
    p_details: details,
    p_actor_user_id: actorUserId,
    p_actor_email: actorEmail,
  });
  if (error) {
    // C4: detail error DB hanya di log server; pemanggil hanya
    // menerima penanda gagal generik (respons klien sudah generik).
    console.error('admin-user-ops: audit log gagal', action, error.message);
    return 'audit_log_failed';
  }
  return null;
}

// --- Notifikasi pemilik akun via Telegram (Gelombang 3.3, S14) -------------
// Best-effort, mekanisme sama seperti admin-password/index.ts: bot
// personal pemilik akun dulu, fallback token env bersama. Bila tidak ada
// chat tertaut / token, kembalikan alasan — dicatat di audit.
function createOpsClient(supabaseUrl: string, serviceRoleKey: string) {
  return createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function notifyUserByTelegram(
  adminClient: ReturnType<typeof createOpsClient>,
  userId: string,
  message: string,
): Promise<{ notified: boolean; reason: string }> {
  try {
    const { data: chats } = await adminClient.from('telegram_chats').select('chat_id').eq('user_id', userId);
    if (!chats?.length) return { notified: false, reason: 'no_linked_chat' };
    let token = '';
    try {
      const { data: botRow } = await adminClient.from('telegram_bots')
        .select('token_encrypted,token_iv').eq('user_id', userId).maybeSingle();
      if (botRow) token = await decryptBotToken(botRow.token_iv, botRow.token_encrypted);
    } catch { /* fallback ke token env di bawah */ }
    if (!token) token = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '';
    if (!token) return { notified: false, reason: 'no_bot_token' };
    let ok = false;
    for (const ch of chats as { chat_id: number }[]) {
      try {
        const r = await telegramFetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ chat_id: ch.chat_id, text: message, parse_mode: 'HTML' }),
          signal: AbortSignal.timeout(10000),
        }, 'sendMessage');
        if (r.ok) ok = true;
      } catch { /* coba chat berikutnya */ }
    }
    return ok ? { notified: true, reason: 'sent' } : { notified: false, reason: 'send_failed' };
  } catch (e) {
    console.error('admin-user-ops: notify telegram gagal', (e as Error)?.message ?? 'Error');
    return { notified: false, reason: 'error' };
  }
}

// --- Bukti re-auth segar (Gelombang 6) ----------------------------------
// Operasi destruktif wajib bukti sekali pakai dari admin-reauth /
// webauthn (purpose admin_reauth): terikat actor+aksi+target+detail,
// kedaluwarsa 5 menit, hanya hash-nya tersimpan. Konsumsi ATOMIK:
// satu UPDATE ... WHERE used_at IS NULL AND expires_at > now()
// AND ikatan cocok — replay, bukti kedaluwarsa, beda aksi/target/
// detail, dan bukti admin lain semuanya menghasilkan 0 baris dan
// ditolak dengan pesan generik yang sama (tidak membocorkan cek
// mana yang gagal). Diduplikasi di admin-password dengan sengaja
// (fungsi tidak berbagi kode; deploy per direktori).
async function consumeReauthProof(
  adminClient: ReturnType<typeof createOpsClient>,
  proofToken: unknown,
  actorUserId: string,
  action: string,
  targetUserId: string,
  detail: string,
  pepper: string,
): Promise<string | null> {
  if (typeof proofToken !== 'string' || proofToken.length < 20 || proofToken.length > 200) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(proofToken));
  const tokenHash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  // Detail tersimpan ber-pepper (lihat admin-reauth) — transformasi
  // yang sama di sini supaya hash password baru tidak pernah
  // dibandingkan/dicari dalam bentuk polos.
  const detailDigest = await crypto.subtle.digest(
    'SHA-256', new TextEncoder().encode(detail + ':' + actorUserId + ':' + pepper));
  const storedDetail = Array.from(new Uint8Array(detailDigest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  const { data, error } = await adminClient.from('admin_reauth_proofs')
    .update({ used_at: new Date().toISOString() })
    .eq('token_hash', tokenHash)
    .eq('actor_user_id', actorUserId)
    .eq('action', action)
    .eq('target_user_id', targetUserId)
    .eq('detail', storedDetail)
    .is('used_at', null)
    .gt('expires_at', new Date().toISOString())
    .select('method');
  if (error) {
    console.error('konsumsi bukti re-auth gagal', error.message);
    return null;
  }
  return Array.isArray(data) && data.length === 1 ? String(data[0].method || '') : null;
}

const REAUTH_REQUIRED_BODY = {
  error: 'Verifikasi ulang diperlukan untuk aksi ini. Konfirmasi identitas Anda, lalu coba lagi.',
  code: 'reauth_required',
};

// S2 (audit v3.30-3.42): error jaringan Deno memuat URL lengkap, termasuk
// token bot di path. Lempar ulang tanpa URL supaya token tidak masuk log Edge.
async function telegramFetch(url: string, init: RequestInit, label: string): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e) {
    throw new Error('telegram ' + label + ' network: ' + ((e as Error)?.name || 'Error'));
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: buildCorsHeaders(req) });
  if (req.method !== 'POST') return jsonResponse(req, { error: 'Method not allowed.' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = supabasePublishableKey();
  const serviceRoleKey = supabaseSecretKey();
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return jsonResponse(req, { error: 'Fungsi operasi admin belum dikonfigurasi.' }, 500);
  }

  const tokenMatch = (req.headers.get('authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (!tokenMatch) return jsonResponse(req, { error: 'Sesi login tidak valid.' }, 401);

  let body: unknown;
  try { body = await req.json(); } catch { return jsonResponse(req, { error: 'Permintaan tidak valid.' }, 400); }
  if (!isRecord(body)) return jsonResponse(req, { error: 'Permintaan tidak valid.' }, 400);

  const action = typeof body.action === 'string' ? body.action.trim() : '';
  const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
  if (!['delete_user', 'unlink_telegram', 'set_user_role', 'set_user_status'].includes(action) ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(userId)) {
    return jsonResponse(req, { error: 'Aksi atau ID pengguna tidak valid.' }, 400);
  }

  const userClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const adminClient = createOpsClient(supabaseUrl, serviceRoleKey);

  const { data: authData, error: authError } = await userClient.auth.getUser(tokenMatch[1]);
  if (authError || !authData.user) return jsonResponse(req, { error: 'Sesi login tidak valid.' }, 401);

  const { data: requester } = await adminClient.from('profiles').select('role,status,email').eq('id', authData.user.id).maybeSingle();
  if (!requester || requester.role !== 'admin' || requester.status !== 'active') {
    return jsonResponse(req, { error: 'Akses ditolak: hanya administrator aktif.' }, 403);
  }

  const { data: target, error: targetErr } = await adminClient.from('profiles').select('id,email,role,status').eq('id', userId).maybeSingle();
  if (targetErr) {
    console.error('admin-user-ops: baca akun tujuan gagal', targetErr.message);
    return jsonResponse(req, { error: 'Gagal memeriksa akun tujuan. Coba lagi nanti.', code: 'target_lookup_failed' }, 500);
  }
  if (!target) return jsonResponse(req, { error: 'Akun pengguna tidak ditemukan.' }, 404);

  if (action === 'set_user_role' || action === 'set_user_status') {
    const isRoleChange = action === 'set_user_role';
    const newValue = isRoleChange
      ? (typeof body.role === 'string' ? body.role.trim() : '')
      : (typeof body.status === 'string' ? body.status.trim() : '');
    const allowedValues = isRoleChange ? ['user', 'admin'] : ['active', 'suspended'];
    if (!allowedValues.includes(newValue)) {
      return jsonResponse(req, { error: isRoleChange ? 'Role tidak valid.' : 'Status tidak valid.' }, 400);
    }

    // Admin tidak boleh mendemosi/menonaktifkan akunnya sendiri. Cek ini harus
    // di server: trigger DB prevent_admin_lockout mengandalkan auth.uid() yang
    // bernilai null untuk service_role, jadi tidak menangkap kasus ini.
    const selfDemotes = userId === authData.user.id &&
      ((isRoleChange && newValue !== 'admin') || (!isRoleChange && newValue !== 'active'));
    if (selfDemotes) {
      return jsonResponse(req, {
        error: isRoleChange
          ? 'Admin tidak dapat menurunkan role akunnya sendiri.'
          : 'Admin tidak dapat menonaktifkan akunnya sendiri.',
      }, 400);
    }

    // Jangan sampai sistem kehabisan admin aktif (cermin logika delete_user).
    const removesActiveAdmin = target.role === 'admin' && target.status === 'active' &&
      ((isRoleChange && newValue !== 'admin') || (!isRoleChange && newValue !== 'active'));
    if (removesActiveAdmin) {
      const { data: otherAdmins } = await adminClient.from('profiles').select('id').neq('id', userId).eq('role', 'admin').eq('status', 'active').limit(1);
      if (!otherAdmins || !otherAdmins.length) {
        return jsonResponse(req, {
          error: isRoleChange
            ? 'Tidak dapat menurunkan role satu-satunya admin aktif.'
            : 'Tidak dapat menonaktifkan satu-satunya admin aktif.',
        }, 400);
      }
    }

    // Gelombang 6: bukti segar terikat aksi+target+nilai baru,
    // dikonsumsi sebelum mutasi (validasi murah di atas tidak
    // membakar bukti).
    const reauthMethod = await consumeReauthProof(
      adminClient, body.reauthToken, authData.user.id, action, userId, newValue, serviceRoleKey);
    if (!reauthMethod) return jsonResponse(req, REAUTH_REQUIRED_BODY, 401);

    // A decision uses the same single-use proof as the corresponding
    // status operation. The RPC locks the exact pending request.
    if (!isRoleChange && body.requestId !== undefined) {
      if (typeof body.requestId !== 'string' || typeof body.note !== 'string' ||
          body.note.length > 400 || target.status !== 'suspended') {
        return jsonResponse(req, { error: 'Permintaan tidak valid.' }, 400);
      }
      const approve = newValue === 'active';
      const { error } = await adminClient.rpc('decide_unsuspend_request', {
        p_actor: authData.user.id, p_user: userId, p_request: body.requestId,
        p_approve: approve, p_note: body.note.trim(),
      });
      if (error) return jsonResponse(req, { error: 'Muat ulang permintaan dan coba lagi.' }, 409);
      await notifyUserByTelegram(adminClient, userId, approve
        ? 'Permintaan disetujui. Akun aktif kembali.'
        : 'Permintaan ditolak. Masuk untuk melihat catatan admin dan batas waktu.');
      return jsonResponse(req, { success: true });
    }
    const patch = isRoleChange ? { role: newValue } :
      { status: newValue, suspend_reason: newValue === 'suspended' ? 'manual' : null };
    const { error: updateError } = await adminClient.from('profiles').update(patch).eq('id', userId);
    if (updateError) {
      // C4: jangan bocorkan pesan DB mentah ke klien.
      console.error('admin-user-ops: update profiles gagal', action, updateError.message);
      return jsonResponse(req, { error: 'Gagal memperbarui akun pengguna. Coba lagi nanti.', code: 'profile_update_failed' }, 500);
    }

    // S14: beri tahu pemilik akun, lalu audit lewat RPC (bukan INSERT
    // langsung — dicabut migrasi Gelombang 3).
    const notify = await notifyUserByTelegram(
      adminClient,
      userId,
      isRoleChange
        ? `⚠️ <b>Role akun Anda diubah oleh admin.</b>\n\nRole baru: <b>${newValue}</b>\n\nBila ini bukan permintaan Anda, segera hubungi admin MyKeuGuech.`
        : `⚠️ <b>Status akun Anda diubah oleh admin.</b>\n\nStatus baru: <b>${newValue}</b>\n\nBila ini bukan permintaan Anda, segera hubungi admin MyKeuGuech.`,
    );
    const auditError = await logAdminAction(
      adminClient,
      isRoleChange ? `role_${newValue}` : `status_${newValue}`,
      userId,
      target.email || '',
      isRoleChange
        ? { old_role: target.role, new_role: newValue, reauth_method: reauthMethod, telegram_notified: notify.notified, telegram_reason: notify.reason }
        : { old_status: target.status, new_status: newValue, reauth_method: reauthMethod, telegram_notified: notify.notified, telegram_reason: notify.reason },
      authData.user.id,
      requester.email || '',
    );
    if (auditError) {
      return jsonResponse(req, { error: 'Perubahan berhasil disimpan, tetapi pencatatan audit gagal. Hubungi admin — kejadian ini harus dicatat manual.' }, 500);
    }
    return jsonResponse(req, { success: true });
  }

  if (action === 'unlink_telegram') {
    const reauthMethod = await consumeReauthProof(
      adminClient, body.reauthToken, authData.user.id, action, userId, '', serviceRoleKey);
    if (!reauthMethod) return jsonResponse(req, REAUTH_REQUIRED_BODY, 401);
    // Ambil baris bot personal SEBELUM dihapus, supaya webhook bot itu
    // bisa dicabut (deleteWebhook). Tanpa ini, webhook tetap terpasang
    // di Telegram dan update-nya terus datang (ditolak 404) setelah unlink.
    const { data: botRow } = await adminClient.from('telegram_bots')
      .select('token_encrypted,token_iv').eq('user_id', userId).maybeSingle();
    const { data: deletedChats, error: chatErr } = await adminClient.from('telegram_chats').delete().eq('user_id', userId).select('chat_id');
    if (chatErr) {
      console.error('admin-user-ops: hapus telegram_chats gagal', chatErr.message);
      return jsonResponse(req, { error: 'Gagal memutus tautan Telegram. Coba lagi nanti.', code: 'telegram_unlink_failed' }, 500);
    }
    await adminClient.from('telegram_pairings').delete().eq('user_id', userId);
    await adminClient.from('telegram_bots').delete().eq('user_id', userId);
    if (botRow) {
      try {
        const token = await decryptBotToken(botRow.token_iv, botRow.token_encrypted);
        await telegramFetch(`https://api.telegram.org/bot${token}/deleteWebhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ drop_pending_updates: true }),
          signal: AbortSignal.timeout(10000),
        }, 'deleteWebhook');
      } catch { /* best-effort: token bisa sudah dicabut via BotFather */ }
    }
    // unlink_telegram: tidak ada notifikasi — chat target baru saja
    // dihapus, jadi tidak ada lagi jalur Telegram ke pemilik akun.
    // Token dicabut: bersihkan cache token di isolate telegram-bot
    // supaya instance edge tidak lagi memegang token lama s.d. 60 dtk
    // (pengguna masih bisa connect bot BARU; tanpa ini token lama yang
    // ter-cache akan dipakai untuk kiriman berikutnya).
    await invalidateBotTokenCache(supabaseUrl, userId);
    const auditError = await logAdminAction(adminClient, 'unlink_telegram', userId, target.email || '', {
      chats_removed: (deletedChats || []).length, bots_removed: botRow ? 1 : 0, reauth_method: reauthMethod,
    }, authData.user.id, requester.email || '');
    if (auditError) {
      return jsonResponse(req, { error: 'Tautan Telegram berhasil diputus, tetapi pencatatan audit gagal. Hubungi admin — kejadian ini harus dicatat manual.' }, 500);
    }
    return jsonResponse(req, { success: true, unlinkedCount: (deletedChats || []).length });
  }

  if (userId === authData.user.id) {
    return jsonResponse(req, { error: 'Gunakan fitur Hapus Akun Saya pada Pengaturan Akun.' }, 400);
  }
  const confirmToken = typeof body.confirmation === 'string' ? body.confirmation.trim().toUpperCase() : '';
  if (!['HAPUS', 'DELETE'].includes(confirmToken)) {
    return jsonResponse(req, { error: 'Konfirmasi HAPUS diperlukan.' }, 400);
  }
  if (target.role === 'admin' && target.status === 'active') {
    const { data: otherAdmins } = await adminClient.from('profiles').select('id').neq('id', userId).eq('role', 'admin').eq('status', 'active').limit(1);
    if (!otherAdmins || !otherAdmins.length) {
      return jsonResponse(req, { error: 'Tidak dapat menghapus satu-satunya admin aktif.' }, 400);
    }
  }
  const reauthMethod = await consumeReauthProof(
    adminClient, body.reauthToken, authData.user.id, action, userId, '', serviceRoleKey);
  if (!reauthMethod) return jsonResponse(req, REAUTH_REQUIRED_BODY, 401);
  // S14: beri tahu pemilik akun DAHULU — telegram_chats ikut terhapus
  // (ON DELETE CASCADE) begitu auth user dihapus, jadi setelah delete
  // tidak ada lagi jalur notifikasi. Lalu audit lewat RPC, baru hapus.
  // Audit di sini dipanggil SEBELUM penghapusan: bila audit gagal,
  // akun BELUM dihapus (kebijakan Sprint 1: audit gagal = 500).
  const notify = await notifyUserByTelegram(
    adminClient,
    userId,
    '🗑️ <b>Akun Anda telah dihapus oleh admin.</b>\n\nBila ini bukan permintaan Anda, segera hubungi admin MyKeuGuech.',
  );
  const auditError = await logAdminAction(adminClient, 'delete_user', userId, target.email || '', {
    target_role: target.role, reauth_method: reauthMethod, telegram_notified: notify.notified, telegram_reason: notify.reason,
  }, authData.user.id, requester.email || '');
  if (auditError) {
    return jsonResponse(req, { error: 'Pencatatan audit gagal. Akun belum dihapus.' }, 500);
  }

  await removeReceiptFiles(adminClient, userId);
  const { error: deleteError } = await adminClient.auth.admin.deleteUser(userId);
  if (deleteError) {
    console.error('admin-user-ops: hapus pengguna gagal', deleteError.message);
    return jsonResponse(req, { error: 'Gagal menghapus pengguna. Coba lagi nanti.', code: 'user_delete_failed' }, 500);
  }
  return jsonResponse(req, { success: true });
});
