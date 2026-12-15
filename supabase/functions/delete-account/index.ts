import { createClient } from 'npm:@supabase/supabase-js@2.119.2';

// Kesiapan kunci format baru (rotasi K1, 15 Des 2026): runtime Edge
// menyuntikkan SUPABASE_PUBLISHABLE_KEYS / SUPABASE_SECRET_KEYS
// sebagai JSON per nama kunci ({"default": "sb_..."}) sesudah kunci
// baru dibuat di dashboard. Utamakan kunci baru itu; selama belum
// ada, jatuh ke env legacy SUPABASE_ANON_KEY /
// SUPABASE_SERVICE_ROLE_KEY supaya deploy kode ini tidak mengubah
// kunci aktif sebelum Liandi membuat kunci baru. Nilai kunci tidak
// pernah di-log. Lihat docs/ROTASI-KUNCI.md.
function supabaseKeyFromEnv(jsonName: string, legacyName: string, expectedPrefix: string): string | undefined {
  const raw = Deno.env.get(jsonName);
  if (raw) {
    let candidate: string | undefined;
    try {
      const parsed = JSON.parse(raw);
      // Hanya nama terdaftar "default"; jangan pernah memilih
      // kunci sembarang (Object.values) bila default tidak ada.
      if (parsed && typeof parsed === 'object' && typeof parsed.default === 'string') {
        candidate = parsed.default;
      }
    } catch (_) {
      if (/^sb_(publishable|secret)_/.test(raw)) candidate = raw;
    }
    if (candidate) {
      // Prefix tertukar = salah pasang: gagal tertutup, JANGAN
      // jatuh ke kunci legacy (bisa menghidupkan kunci bocor).
      return candidate.startsWith(expectedPrefix) ? candidate : undefined;
    }
    // Env kunci baru ADA tapi isinya tidak valid/tanpa
    // "default": gagal tertutup, jangan menebak dan jangan
    // jatuh ke legacy.
    return undefined;
  }
  const legacy = Deno.env.get(legacyName) || undefined;
  if (!legacy) return undefined;
  if (legacy.startsWith('sb_')) {
    return legacy.startsWith(expectedPrefix) ? legacy : undefined;
  }
  // JWT legacy: periksa klaim role bila terbaca; anon di
  // tempat secret (atau sebaliknya) ditolak.
  const parts = legacy.split('.');
  if (parts.length === 3 && parts[0].startsWith('eyJ')) {
    try {
      const payload = JSON.parse(
        atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
      const expectedRole = expectedPrefix === 'sb_secret_' ? 'service_role' : 'anon';
      if (payload && typeof payload.role === 'string' && payload.role !== expectedRole) {
        return undefined;
      }
    } catch (_) { /* bukan JWT terbaca: platform yang menolak */ }
  }
  return legacy;
}
const supabasePublishableKey = () =>
  supabaseKeyFromEnv('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY', 'sb_publishable_');
const supabaseSecretKey = () =>
  supabaseKeyFromEnv('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY', 'sb_secret_');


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
    const { error: passwordError } = await userClient.auth.signInWithPassword({
      email: authData.user.email,
      password: body.password,
    });
    if (passwordError) return jsonResponse(req, { error: 'Kata sandi tidak valid.' }, 401);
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
      await fetch(`https://api.telegram.org/bot${token}/deleteWebhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ drop_pending_updates: true }),
        signal: AbortSignal.timeout(10000),
      });
    }
  } catch (e) {
    console.error('delete-account: gagal mencabut webhook bot', e);
  }

  await removeReceiptFiles(adminClient, userId);

  const { error: deleteError } = await adminClient.auth.admin.deleteUser(userId);
  if (deleteError) {
    console.error('delete-account: deleteUser failed', deleteError.message);
    return jsonResponse(req, { error: deleteError.message || 'Gagal menghapus akun.' }, 500);
  }

  return jsonResponse(req, { success: true });
});
