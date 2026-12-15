// supabase/functions/admin-reauth/index.ts — penerbit bukti re-auth
// segar untuk operasi admin destruktif (Gelombang 6 update besar).
//
// Masalah yang ditutup: sesi login admin yang dicuri/ditinggal
// terbuka sebelumnya cukup untuk menghapus user, mengubah role,
// suspend, unlink Telegram, dan reset password user lain. Kini
// operasi-operasi itu (admin-user-ops, admin-password) mewajibkan
// BUKTI SEGAR sekali pakai yang hanya diterbitkan fungsi ini (atau
// fungsi webauthn untuk assertion passkey) setelah admin
// membuktikan ulang identitasnya:
//   * method 'password' — password admin SENDIRI, diverifikasi
//     server-side via signInWithPassword (sesi segar hasil
//     verifikasi langsung dicabut scope 'local', tidak disimpan).
//   * method 'oauth' — khusus admin Google-only (tanpa password):
//     access token hasil login ulang Google dengan klaim amr oauth
//     + iat ≤10 menit (pola delete-account; refresh token tidak
//     menggeser amr, jadi sesi curian tidak bisa tampak segar).
//   * passkey/WebAuthn diterbitkan fungsi webauthn (purpose
//     'admin_reauth'), bukan di sini — verifikasi assertion hanya
//     hidup di satu tempat.
//
// Bukti terikat actor + aksi + target + detail (nilai role/status
// baru; hash SHA-256 password baru untuk reset_password; kosong
// untuk delete/unlink), kedaluwarsa 5 menit, sekali pakai
// (dikonsumsi atomik oleh fungsi operasi), dan hanya HASH-nya yang
// disimpan (admin_reauth_proofs). Token mentah tidak pernah
// di-log. Percobaan gagal dicatat (admin_reauth_attempts + audit
// reauth_failed); ≥5 gagal dalam 15 menit mengunci penerbitan
// sampai jendela lewat (429) — kunci sementara, tidak pernah
// permanen, dan percobaan selama terkunci tidak memperpanjang
// jendela. Pesan error generik: tidak membedakan password salah /
// token OAuth basi / metode tidak cocok.
//
// verify_jwt tetap true (config.toml) + handler memverifikasi JWT
// dan role admin aktif sendiri (defense in depth, pola fungsi
// admin lain). Import supabase-js dinamis seperti webauthn supaya
// helper murni bisa diuji node --test tanpa resolver npm:.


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

/* ---------- konstanta + validasi murni (bisa diuji tanpa Deno) ---------- */

export const ADMIN_REAUTH_ACTIONS = [
  'delete_user', 'set_user_role', 'set_user_status', 'unlink_telegram', 'reset_password',
] as const;

export const REAUTH_PROOF_TTL_MS = 5 * 60 * 1000;
export const REAUTH_MAX_FAILURES = 5;
export const REAUTH_FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const OAUTH_FRESH_WINDOW_SECONDS = 600;
const OAUTH_CLOCK_SKEW_SECONDS = 60;
const UUID_RE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

// Detail mengikat bukti pada VARIAN operasi, bukan hanya jenisnya:
// bukti "set_user_role → user" tidak bisa dipakai untuk
// "set_user_role → admin", dan bukti reset_password hanya berlaku
// untuk password baru yang hash-nya sama persis.
export function isValidReauthBinding(action: unknown, targetUserId: unknown, detail: unknown): boolean {
  if (typeof action !== 'string' || !(ADMIN_REAUTH_ACTIONS as readonly string[]).includes(action)) return false;
  if (typeof targetUserId !== 'string' || !UUID_RE.test(targetUserId)) return false;
  const d = typeof detail === 'string' ? detail : '';
  if (action === 'set_user_role') return d === 'user' || d === 'admin';
  if (action === 'set_user_status') return d === 'active' || d === 'suspended';
  if (action === 'reset_password') return /^[0-9a-f]{64}$/.test(d);
  return d === '';
}

export function isReauthLockedOut(recentFailureCount: number): boolean {
  return recentFailureCount >= REAUTH_MAX_FAILURES;
}

export function isFreshOauthTimestamp(value: unknown, nowSeconds: number): boolean {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  return value <= nowSeconds + OAUTH_CLOCK_SKEW_SECONDS &&
    nowSeconds - value <= OAUTH_FRESH_WINDOW_SECONDS;
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Detail tidak disimpan mentah: untuk reset_password detail adalah
// hash SHA-256 password baru — hash polos di tabel yang bocor bisa
// di-brute-force offline. Yang disimpan turunan ber-pepper kunci
// service role (tidak ada di DB); fungsi operasi mentransformasi
// detail request dengan cara yang sama sebelum mencocokkan.
export async function transformReauthDetail(
  detail: string, actorUserId: string, pepper: string,
): Promise<string> {
  return sha256Hex(detail + ':' + actorUserId + ':' + pepper);
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function providersOf(user: unknown): string[] {
  if (!isRecord(user)) return [];
  const meta = user.app_metadata;
  if (!isRecord(meta)) return [];
  if (Array.isArray(meta.providers)) return meta.providers.filter((p): p is string => typeof p === 'string');
  if (typeof meta.provider === 'string' && meta.provider) return [meta.provider];
  return [];
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const bin = atob(padded);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/* ---------- HTTP handler (Deno only) ---------- */

const GENERIC_FAIL = 'Verifikasi ulang gagal. Periksa kembali, lalu coba lagi.';

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: buildCorsHeaders(req) });
  if (req.method !== 'POST') return jsonResponse(req, { error: 'Method not allowed.' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = supabasePublishableKey();
  const serviceRoleKey = supabaseSecretKey();
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error('admin-reauth: required Supabase environment is missing');
    return jsonResponse(req, { error: 'Fungsi verifikasi ulang belum dikonfigurasi.' }, 500);
  }

  const tokenMatch = (req.headers.get('authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (!tokenMatch) return jsonResponse(req, { error: 'Sesi login tidak valid.' }, 401);

  let body: unknown;
  try { body = await req.json(); } catch { return jsonResponse(req, { error: 'Permintaan tidak valid.' }, 400); }
  if (!isRecord(body)) return jsonResponse(req, { error: 'Permintaan tidak valid.' }, 400);

  const { createClient } = await import('npm:@supabase/supabase-js@2.119.2');
  const userClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const adminClient = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: authData, error: authError } = await userClient.auth.getUser(tokenMatch[1]);
  if (authError || !authData.user) return jsonResponse(req, { error: 'Sesi login tidak valid.' }, 401);
  const actorId = authData.user.id as string;

  const { data: requester } = await adminClient.from('profiles').select('role,status,email').eq('id', actorId).maybeSingle();
  if (!requester || requester.role !== 'admin' || requester.status !== 'active') {
    return jsonResponse(req, { error: 'Akses ditolak: hanya administrator aktif.' }, 403);
  }

  async function recentFailureCount(): Promise<number> {
    const since = new Date(Date.now() - REAUTH_FAILURE_WINDOW_MS).toISOString();
    const { data, error } = await adminClient.from('admin_reauth_attempts')
      .select('id').eq('actor_user_id', actorId).eq('success', false).gte('created_at', since);
    if (error) {
      // Fail-closed: tabel percobaan tidak terbaca = jangan terbitkan
      // bukti tanpa rate-limit. Pemanggil mengubahnya jadi 500.
      throw new Error('attempts_unavailable');
    }
    return Array.isArray(data) ? data.length : 0;
  }

  // --- status: modal klien memilih metode yang tersedia ---
  if (body.action === 'status') {
    const { data: creds } = await adminClient.from('webauthn_credentials')
      .select('credential_id').eq('user_id', actorId).limit(1);
    let lockedOut = false;
    try { lockedOut = isReauthLockedOut(await recentFailureCount()); } catch { lockedOut = true; }
    const providers = providersOf(authData.user);
    return jsonResponse(req, {
      success: true,
      hasWebAuthn: Array.isArray(creds) && creds.length > 0,
      hasPassword: providers.includes('email') || providers.includes('phone'),
      isGoogleOnly: providers.length === 1 && providers[0] === 'google',
      lockedOut,
    });
  }

  if (body.action !== 'issue') return jsonResponse(req, { error: 'Aksi tidak dikenal.' }, 400);

  const adminAction = typeof body.adminAction === 'string' ? body.adminAction.trim() : '';
  const targetUserId = typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';
  const detail = typeof body.detail === 'string' ? body.detail.trim() : '';
  const method = body.method === 'oauth' ? 'oauth' : body.method === 'password' ? 'password' : '';
  if (!method || !isValidReauthBinding(adminAction, targetUserId, detail)) {
    return jsonResponse(req, { error: 'Permintaan verifikasi tidak valid.' }, 400);
  }

  const { data: target } = await adminClient.from('profiles').select('id,email').eq('id', targetUserId).maybeSingle();
  if (!target) return jsonResponse(req, { error: 'Akun pengguna tidak ditemukan.' }, 404);

  let failuresBefore: number;
  try {
    failuresBefore = await recentFailureCount();
  } catch {
    return jsonResponse(req, { error: 'Verifikasi ulang sedang tidak tersedia. Coba lagi sebentar lagi.' }, 500);
  }
  if (isReauthLockedOut(failuresBefore)) {
    return jsonResponse(req, {
      error: 'Terlalu banyak percobaan verifikasi gagal. Tunggu beberapa menit, lalu coba lagi.',
      code: 'reauth_locked',
    }, 429);
  }

  async function recordAttempt(success: boolean): Promise<void> {
    const { error } = await adminClient.from('admin_reauth_attempts').insert({
      actor_user_id: actorId, method, success, action: adminAction, target_user_id: targetUserId,
    });
    if (error) console.error('admin-reauth: gagal mencatat percobaan', error.message);
  }

  async function auditFailure(): Promise<void> {
    // Audit admin untuk kegagalan; best-effort di sini karena respons
    // generik tidak boleh berubah hanya karena audit gagal, tetapi
    // kegagalan audit dicatat di log server + attempts tetap ada.
    const reachedLockout = failuresBefore + 1 >= REAUTH_MAX_FAILURES;
    const { error } = await adminClient.rpc('admin_log_action', {
      p_action: reachedLockout ? 'reauth_lockout' : 'reauth_failed',
      p_target_user_id: targetUserId,
      p_target_email: target.email || '',
      p_details: { method, admin_action: adminAction },
      p_actor_user_id: actorId,
      p_actor_email: requester.email || '',
    });
    if (error) console.error('admin-reauth: audit kegagalan gagal', error.message);
  }

  let verified = false;
  if (method === 'password') {
    const password = typeof body.password === 'string' ? body.password : '';
    if (password && authData.user.email) {
      const { error: passwordError } = await userClient.auth.signInWithPassword({
        email: authData.user.email, password,
      });
      verified = !passwordError;
      if (verified) {
        // Cabut sesi segar hasil verifikasi (scope local = sesi ini
        // saja; sesi admin di perangkat lain tidak disentuh).
        try { await userClient.auth.signOut({ scope: 'local' }); } catch { /* best-effort */ }
      }
    }
  } else {
    // OAuth segar hanya untuk admin Google-only: akun ber-password
    // wajib jalur password/passkey, OAuth bukan jalan pintas.
    const providers = providersOf(authData.user);
    const oauthToken = typeof body.oauth_token === 'string' ? body.oauth_token : '';
    if (providers.length === 1 && providers[0] === 'google' && oauthToken) {
      const { data: oauthData, error: oauthError } = await userClient.auth.getUser(oauthToken);
      const claims = decodeJwtPayload(oauthToken);
      const nowSeconds = Math.floor(Date.now() / 1000);
      const amr = claims && Array.isArray(claims.amr) ? claims.amr : [];
      const oauthEntry = amr.find((e) => isRecord(e) && e.method === 'oauth');
      verified = !oauthError && !!oauthData.user && oauthData.user.id === actorId &&
        providersOf(oauthData.user).includes('google') &&
        !!claims && claims.sub === actorId &&
        isFreshOauthTimestamp(isRecord(oauthEntry) ? oauthEntry.timestamp : undefined, nowSeconds) &&
        isFreshOauthTimestamp(claims.iat, nowSeconds);
    }
  }

  if (!verified) {
    await recordAttempt(false);
    await auditFailure();
    return jsonResponse(req, { error: GENERIC_FAIL, code: 'reauth_failed' }, 401);
  }

  const tokenBytes = new Uint8Array(32);
  crypto.getRandomValues(tokenBytes);
  const proofToken = base64UrlEncode(tokenBytes);
  const expiresAt = new Date(Date.now() + REAUTH_PROOF_TTL_MS).toISOString();
  const { error: insertError } = await adminClient.from('admin_reauth_proofs').insert({
    token_hash: await sha256Hex(proofToken),
    actor_user_id: actorId,
    action: adminAction,
    target_user_id: targetUserId,
    detail: await transformReauthDetail(detail, actorId, serviceRoleKey),
    method,
    expires_at: expiresAt,
  });
  if (insertError) {
    console.error('admin-reauth: gagal menerbitkan bukti', insertError.message);
    return jsonResponse(req, { error: 'Verifikasi ulang sedang tidak tersedia. Coba lagi sebentar lagi.' }, 500);
  }
  await recordAttempt(true);
  return jsonResponse(req, { success: true, reauthToken: proofToken, expiresAt });
}

if (typeof Deno !== 'undefined') {
  Deno.serve(handleRequest);
}
