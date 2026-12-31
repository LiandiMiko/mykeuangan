import { createClient } from 'npm:@supabase/supabase-js@2.119.2';

// Kunci Supabase format baru/legacy: helper bersama fail-closed
// (satu sumber untuk semua fungsi, B3 15 Des 2026).
import { supabasePublishableKey, supabaseSecretKey } from '../_shared/supabase-key-from-env.ts';


// --- CORS fail-closed (Gelombang 3.3, S14 — diperbaiki koordinator saat
// final assembly; sebelumnya fail-open seperti fungsi lain) ----------------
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
// Dipakai untuk mencabut webhook bot pengguna sebelum akun dihapus
// (baris telegram_bots ikut terhapus lewat ON DELETE CASCADE, tetapi
// webhook di Telegram harus dicabut eksplisit).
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

// --- Bukti OAuth segar (Gelombang 7c Item 3) ------------------------------
// Akun Google-only tidak punya password, jadi T4 (password) tidak bisa
// mereka penuhi. Jalur kedua: access token sesi yang BARU diterbitkan
// lewat login ulang Google. Token itu dibuktikan segar lewat klaim JWT:
//   * `amr` harus memuat { method: 'oauth', timestamp } ≤ 10 menit —
//     GoTrue mencatat timestamp ini per sesi (auth.mfa_amr_claims) dan
//     REFRESH TOKEN TIDAK MENGGESERNYA, hanya login baru yang bisa.
//     `iat` saja TIDAK cukup: refresh mencetak token baru dengan iat
//     baru, jadi sesi curian yang di-refresh akan tampak "segar".
//   * `iat` juga harus ≤ 10 menit (lapis kedua; token yang baru
//     diterbitkan lewat login selalu memenuhi keduanya).
// Tanda tangan token SUDAH divalidasi GoTrue lewat getUser() — dekode
// lokal hanya membaca klaim, bukan memverifikasi tanda tangan.
const OAUTH_FRESH_WINDOW_SECONDS = 600;
const OAUTH_CLOCK_SKEW_SECONDS = 60;

function providersOf(user: unknown): string[] {
  if (!isRecord(user)) return [];
  const meta = user.app_metadata;
  if (!isRecord(meta)) return [];
  if (Array.isArray(meta.providers)) {
    return meta.providers.filter((p): p is string => typeof p === 'string');
  }
  if (typeof meta.provider === 'string' && meta.provider) return [meta.provider];
  return [];
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const parsed: unknown = JSON.parse(new TextDecoder().decode(b64ToBytes(padded)));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isFreshTimestamp(value: unknown, nowSeconds: number): boolean {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  return value <= nowSeconds + OAUTH_CLOCK_SKEW_SECONDS &&
    nowSeconds - value <= OAUTH_FRESH_WINDOW_SECONDS;
}

// Audit 23 Des 2026: sama persis dengan isPasswordProofBlocked di
// admin-reauth (null = belum pernah diganti; nilai tak terbaca = tolak).
const PASSWORD_CHANGE_COOLDOWN_MS = 24 * 60 * 60 * 1000;
function isPasswordRecentlyChanged(passwordChangedAt: unknown, nowMs: number): boolean {
  if (passwordChangedAt === null || passwordChangedAt === undefined || passwordChangedAt === '') return false;
  const changedMs = typeof passwordChangedAt === 'string' ? Date.parse(passwordChangedAt) : NaN;
  if (!Number.isFinite(changedMs)) return true;
  return nowMs - changedMs < PASSWORD_CHANGE_COOLDOWN_MS;
}

// v3.27: hasil RPC delete_account_begin_password_attempt (RETURNS TABLE
// -> array satu baris). Bentuk tak dikenal / error = null (fail-closed).
async function readPasswordAttemptGate(
  client: any,
  userId: string,
): Promise<{ allowed: boolean; retryAfterSeconds: number } | null> {
  try {
    const { data, error } = await client.rpc('delete_account_begin_password_attempt', { p_user_id: userId });
    if (error) {
      console.error('delete-account: gerbang percobaan password gagal', error.message);
      return null;
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (!isRecord(row) || typeof row.allowed !== 'boolean') return null;
    const retry = Number(row.retry_after_seconds);
    return { allowed: row.allowed, retryAfterSeconds: Number.isFinite(retry) && retry > 0 ? retry : 0 };
  } catch (e) {
    console.error('delete-account: gerbang percobaan password gagal', e);
    return null;
  }
}

// Gelombang 2: berkas foto struk di bucket privat TIDAK ikut cascade
// saat akun dihapus (hanya baris metadata). Hapus berkasnya eksplisit
// SEBELUM deleteUser. Best-effort: kegagalan tidak menggagalkan
// penghapusan akun, tapi dicatat di log.
async function removeReceiptFiles(client: any, userId: string): Promise<void> {
  try {
    const { data: rows, error } = await client
      .from('transaction_attachments')
      .select('storage_path')
      .eq('user_id', userId)
      .limit(1000);
    if (error || !rows || rows.length === 0) return;
    const paths = rows.map((r: any) => r.storage_path).filter(Boolean);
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
    console.error('delete-account: required Supabase environment is missing');
    return jsonResponse(req, { error: 'Fungsi hapus akun belum dikonfigurasi.' }, 500);
  }

  const authorization = req.headers.get('authorization') || '';
  const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
  if (!tokenMatch) return jsonResponse(req, { error: 'Sesi login tidak valid.' }, 401);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonResponse(req, { error: 'Permintaan tidak valid.' }, 400);
  }

  if (!isRecord(body) || typeof body.confirmation !== 'string' ||
      !['HAPUS', 'DELETE'].includes(body.confirmation.trim().toUpperCase())) {
    return jsonResponse(req, { error: 'Ketik HAPUS atau DELETE untuk mengonfirmasi penghapusan akun.' }, 400);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: authData, error: authError } = await userClient.auth.getUser(tokenMatch[1]);
  if (authError || !authData.user) return jsonResponse(req, { error: 'Sesi login tidak valid.' }, 401);
  const userId = authData.user.id;

  // T4: autentikasi ulang — penghapusan akun wajib membuktikan identitas
  // SEGAR. Dua jalur:
  //   (a) akun ber-password: password saat ini via signInWithPassword
  //       (perilaku lama, tidak berubah).
  //   (b) akun Google-only (providers tepat ['google']): access token
  //       sesi yang baru diterbitkan lewat login ulang Google
  //       (body.oauth_token), diverifikasi di bawah.
  // Pesan sengaja generik ("Kata sandi tidak valid." / "Verifikasi ulang
  // gagal.") agar tidak membocorkan cek mana yang gagal maupun apakah
  // akun punya password. signInWithPassword di sini memakai klien anon
  // tanpa persistSession, jadi tidak ada sesi baru yang tersimpan di
  // server fungsi ini.
  const oauthToken = isRecord(body) && typeof body.oauth_token === 'string' && body.oauth_token
    ? body.oauth_token
    : null;
  if (oauthToken) {
    // Jalur (b) — hanya untuk akun Google-only. Akun yang punya
    // kredensial password (providers memuat 'email'/'phone') DITOLAK di
    // sini: mereka wajib memakai jalur password, supaya OAuth tidak
    // menjadi jalan pintas melewati password.
    const requesterProviders = providersOf(authData.user);
    const isGoogleOnly = requesterProviders.length === 1 && requesterProviders[0] === 'google';
    if (!isGoogleOnly) {
      return jsonResponse(req, { error: 'Verifikasi ulang gagal.' }, 401);
    }
    const { data: oauthData, error: oauthError } = await userClient.auth.getUser(oauthToken);
    if (oauthError || !oauthData.user || oauthData.user.id !== userId) {
      return jsonResponse(req, { error: 'Verifikasi ulang gagal.' }, 401);
    }
    if (!providersOf(oauthData.user).includes('google')) {
      return jsonResponse(req, { error: 'Verifikasi ulang gagal.' }, 401);
    }
    const claims = decodeJwtPayload(oauthToken);
    if (!claims || claims.sub !== userId) {
      return jsonResponse(req, { error: 'Verifikasi ulang gagal.' }, 401);
    }
    const nowSeconds = Math.floor(Date.now() / 1000);
    const amr = Array.isArray(claims.amr) ? claims.amr : [];
    const oauthEntry = amr.find((e) => isRecord(e) && e.method === 'oauth');
    const oauthAt = isRecord(oauthEntry) ? oauthEntry.timestamp : undefined;
    if (!isFreshTimestamp(oauthAt, nowSeconds) || !isFreshTimestamp(claims.iat, nowSeconds)) {
      return jsonResponse(req, { error: 'Verifikasi ulang gagal.' }, 401);
    }
  } else {
    if (typeof body.password !== 'string' || !body.password) {
      return jsonResponse(req, { error: 'Kata sandi tidak valid.' }, 401);
    }
    // Audit 23 Des 2026: password yang baru diganti bisa saja dipilih
    // oleh pemegang sesi curian (PUT /auth/v1/user langsung ke GoTrue),
    // jadi tidak sah sebagai bukti untuk menghapus akun. Kolom diisi
    // trigger auth.users (migrasi 20261223120000). Gagal baca = tolak.
    const { data: pwRow, error: pwError } = await adminClient
      .from('profiles').select('password_changed_at').eq('id', userId).maybeSingle();
    if (pwError) {
      console.error('delete-account: failed to load password_changed_at', pwError.message);
      return jsonResponse(req, { error: 'Tidak dapat memverifikasi profil pengguna.' }, 500);
    }
    if (isPasswordRecentlyChanged(pwRow && pwRow.password_changed_at, Date.now())) {
      return jsonResponse(req, {
        error: 'Kata sandi baru saja diganti. Demi keamanan, penghapusan akun bisa dilakukan 24 jam setelahnya.',
        code: 'password_recently_changed',
      }, 403);
    }
    // v3.27: batas tebakan password, kebijakan sama dengan admin-reauth
    // (5 gagal / 15 menit per pengguna, migrasi 20261227090100). RPC
    // mencatat satu kegagalan SEBELUM signInWithPassword (atomik, aman
    // untuk request paralel) dan menghapus catatan bila password benar.
    // RPC gagal/tak terbaca = tolak (fail-closed), password tidak dicoba.
    const gate = await readPasswordAttemptGate(adminClient, userId);
    if (!gate) {
      return jsonResponse(req, { error: 'Verifikasi kata sandi sedang tidak tersedia. Coba lagi sebentar lagi.' }, 500);
    }
    if (!gate.allowed) {
      const minutes = Math.max(1, Math.ceil(gate.retryAfterSeconds / 60));
      return jsonResponse(req, {
        error: `Terlalu banyak percobaan kata sandi yang salah. Coba lagi dalam ${minutes} menit.`,
        code: 'delete_account_locked',
        retry_after_seconds: gate.retryAfterSeconds,
      }, 429);
    }
    if (!authData.user.email) return jsonResponse(req, { error: 'Email akun tidak tersedia.' }, 400);
    const { error: passwordError } = await userClient.auth.signInWithPassword({
      email: authData.user.email,
      password: body.password,
    });
    if (passwordError) return jsonResponse(req, { error: 'Kata sandi tidak valid.' }, 401);
    const { error: clearError } = await adminClient.rpc('delete_account_clear_password_attempts', {
      p_user_id: userId,
    });
    if (clearError) console.error('delete-account: gagal menghapus catatan percobaan', clearError.message);
  }

  const { data: profile, error: profileError } = await adminClient
    .from('profiles')
    .select('role,status')
    .eq('id', userId)
    .maybeSingle();
  if (profileError) {
    console.error('delete-account: failed to load requester profile', profileError.message);
    return jsonResponse(req, { error: 'Tidak dapat memverifikasi profil pengguna.' }, 500);
  }

  if (profile && profile.role === 'admin' && profile.status === 'active') {
    const { data: otherAdmins, error: adminCheckErr } = await adminClient
      .from('profiles')
      .select('id')
      .neq('id', userId)
      .eq('role', 'admin')
      .eq('status', 'active')
      .limit(1);
    if (adminCheckErr) {
      console.error('delete-account: failed to check remaining admins', adminCheckErr.message);
      return jsonResponse(req, { error: 'Gagal memeriksa daftar administrator.' }, 500);
    }
    if (!otherAdmins || otherAdmins.length === 0) {
      return jsonResponse(req, {
        error: 'Anda adalah satu-satunya administrator aktif. Promosikan admin lain terlebih dahulu sebelum menghapus akun.',
      }, 400);
    }
  }

  // Bot personal: cabut webhook bot pengguna SEBELUM akun dihapus
  // (baris telegram_bots ikut terhapus via ON DELETE CASCADE, tetapi
  // webhook di Telegram harus dicabut eksplisit). Best-effort: kegagalan
  // di sini tidak boleh menggagalkan penghapusan akun.
  try {
    const { data: botRow } = await adminClient.from('telegram_bots')
      .select('token_encrypted,token_iv').eq('user_id', userId).maybeSingle();
    if (botRow) {
      const token = await decryptBotToken(botRow.token_iv, botRow.token_encrypted);
      await telegramFetch(`https://api.telegram.org/bot${token}/deleteWebhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ drop_pending_updates: true }),
        signal: AbortSignal.timeout(10000),
      }, 'deleteWebhook');
    }
  } catch (e) {
    console.error('delete-account: gagal mencabut webhook bot', (e as Error)?.message ?? 'Error');
  }

  await removeReceiptFiles(adminClient, userId);

  const { error: deleteError } = await adminClient.auth.admin.deleteUser(userId);
  if (deleteError) {
    // Review akatsuki v3.27: pesan error GoTrue mentah tidak diteruskan ke
    // klien (pola C4 admin-user-ops); detailnya tetap di log server.
    console.error('delete-account: deleteUser failed', deleteError.message);
    return jsonResponse(req, { error: 'Gagal menghapus akun. Coba lagi beberapa saat lagi.', code: 'user_delete_failed' }, 500);
  }

  return jsonResponse(req, { success: true });
});
