// supabase/functions/webauthn/index.ts — WebAuthn server verification
// (Wave 3.1 / S1, diaktifkan Gelombang 7c).
//
// Status: TERVERIFIKASI Gelombang 7c (2026-11-28) — `deno check` lolos
// di Deno 2.9.8, unit test handler + verifikasi ada di
// tests/webauthn.test.js, migrasi 20261128070000_wave3_webauthn.sql
// diterapkan ke proyek Supabase `mykeu`. Klien memanggil function ini
// karena WEBAUTHN_SERVER_ENABLED = true di web/ui-feat-native-ux.js.
//
// Hotfix Bug #3 (2026-11-29): verifyAssertionSignature dulu mengoper
// tanda tangan DER authenticator langsung ke crypto.subtle.verify yang
// mengharapkan IEEE P1363 (raw r‖s) — verify SELALU false sehingga
// unlock biometrik TIDAK PERNAH berhasil (finish-assertion 400
// "Tanda tangan tidak valid."), padahal enrollment berhasil. Kini DER
// dikonversi dulu via derSignatureToP1363. Jalur enrollment TIDAK kena
// bug ini: ia tidak memverifikasi tanda tangan sama sekali (attStmt
// sengaja tidak dicek — lihat batasan di bawah), jadi tidak ada yang
// diperbaiki di sana.
//
// Batasan yang disengaja (bukan bug):
//   * Pernyataan attestation (attStmt) TIDAK diverifikasi rantai
//     kepercayaannya — fmt apa pun diterima selama authData +
//     clientData + rpIdHash + flag + kunci COSE-nya valid. Ini lazim
//     untuk login passkey: attestation membuktikan asal-usul
//     authenticator, bukan identitas pengguna; verifikasi kunci +
//     tanda tangan + challenge + counter-lah yang mengautentikasi.
//   * Import supabase-js sengaja dinamis (di dalam handler), bukan
//     statis di atas file seperti fungsi lain — supaya helper murni
//     di file ini tetap bisa diimpor langsung oleh node --test tanpa
//     resolver `npm:` (lihat tests/wave3-auth-profile.test.js §S1).
//     Deno tetap me-resolve-nya saat `deno check` / deploy.
//
// Alur:
//   * POST { action: 'begin', purpose: 'enrollment' | 'assertion' }
//     -> { challenge (base64url), rpId }. Challenge sekali pakai,
//     kedaluwarsa 5 menit, disimpan di webauthn_challenges.
//   * POST { action: 'finish-enrollment', credentialId,
//     attestationObject, clientDataJSON, transports }
//     -> memverifikasi challenge + clientData + rpIdHash + flag +
//     kunci COSE, lalu menyimpan public key (JWK EC P-256) di
//     webauthn_credentials. -> { verified: true, credentialId }
//   * POST { action: 'finish-assertion', credentialId, clientDataJSON,
//     authenticatorData, signature, userHandle }
//     -> memverifikasi challenge + clientData + rpIdHash + flag +
//     counter + tanda tangan ECDSA P-256 terhadap kunci tersimpan,
//     lalu memperbarui counter. -> { verified: true }
//
// Gelombang 6: purpose 'admin_reauth' pada begin mengikat challenge
// ke aksi admin destruktif + target + detail (divalidasi admin aktif
// + rate-limit percobaan gagal yang sama dengan admin-reauth);
// finish-assertion yang lolos menerbitkan bukti sekali pakai
// (admin_reauth_proofs, hash saja, TTL 5 menit) yang dikonsumsi
// admin-user-ops/admin-password. Ikatan diambil dari baris
// challenge server, BUKAN dari body finish — klien tidak bisa
// menukar aksi/target setelah menandatangani. Gagal assertion
// admin_reauth dicatat sebagai percobaan gagal + audit
// reauth_failed; password tetap jalur cadangan di modal klien,
// jadi passkey gagal tidak mengunci admin permanen.
//
// Keamanan: semua aksi butuh Bearer token pengguna yang valid
// Audit pasca update besar (F, P1): enrollment passkey akun ADMIN
// wajib bukti segar di begin DAN finish-enrollment — password admin
// sendiri terverifikasi server-side, atau (admin Google-only) token
// OAuth segar pola amr+iat admin-reauth. Tanpa itu, sesi admin yang
// dicuri bisa mendaftarkan passkey penyerang lalu memakainya untuk
// admin_reauth. Passkey lama TIDAK dipilih sebagai bukti enrollment:
// assertion dua tahap menambah kompleksitas dan admin yang kehilangan
// passkey lama tetap punya jalur password/Google. Non-admin tidak
// berubah. Kegagalan dicatat + lockout yang sama dengan re-auth.
//
// (verify_jwt tetap true di config); service role hanya dipakai untuk
// membaca/menulis tabel WebAuthn. Kunci privat tidak pernah menyentuh
// server — hanya JWK publik hasil parse attestation yang disimpan.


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
const NATIVE_WEBVIEW_ORIGINS = new Set(['https://localhost', 'capacitor://localhost', 'http://localhost']);

function resolveAllowedOrigin(req: Request): string | null {
  const reqOrigin = (req.headers.get('origin') || '').trim().replace(/\/+$/, '');
  if (reqOrigin && NATIVE_WEBVIEW_ORIGINS.has(reqOrigin)) return reqOrigin;
  const raw = Deno.env.get('ALLOWED_ORIGIN') ?? '';
  const list = raw.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter((s) => s && s !== '*');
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

/* ---------- base64url ---------- */

export function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(b64: string): Uint8Array<ArrayBuffer> {
  const normalized = String(b64 || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const bin = atob(normalized + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sha256Bytes(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}

/* ---------- minimal CBOR decoder (untuk attestationObject) ---------- */

export function cborDecode(bytes: Uint8Array, offset: number): { value: unknown; next: number } {
  const pos = offset || 0;
  if (pos >= bytes.length) throw new Error('CBOR tidak lengkap.');
  const initial = bytes[pos];
  const major = initial >> 5;
  const info = initial & 0x1f;
  let cursor = pos + 1;
  const readArg = (): number => {
    if (info < 24) return info;
    if (info === 24) return bytes[cursor++];
    if (info === 25) { const v = (bytes[cursor] << 8) | bytes[cursor + 1]; cursor += 2; return v; }
    if (info === 26) {
      const v = ((bytes[cursor] << 24) | (bytes[cursor + 1] << 16) | (bytes[cursor + 2] << 8) | bytes[cursor + 3]) >>> 0;
      cursor += 4; return v;
    }
    if (info === 27) {
      let v = 0;
      for (let i = 0; i < 8; i++) v = v * 256 + bytes[cursor++];
      return v;
    }
    throw new Error('CBOR indefinite length tidak didukung.');
  };
  if (major === 0) return { value: readArg(), next: cursor };
  if (major === 1) return { value: -1 - readArg(), next: cursor };
  if (major === 2) {
    const len = readArg();
    return { value: bytes.slice(cursor, cursor + len), next: cursor + len };
  }
  if (major === 3) {
    const len = readArg();
    let str = '';
    for (let i = 0; i < len; i++) str += String.fromCharCode(bytes[cursor + i]);
    return { value: decodeURIComponent(escape(str)), next: cursor + len };
  }
  if (major === 4) {
    const len = readArg();
    const arr: unknown[] = [];
    for (let i = 0; i < len; i++) { const item = cborDecode(bytes, cursor); arr.push(item.value); cursor = item.next; }
    return { value: arr, next: cursor };
  }
  if (major === 5) {
    const len = readArg();
    const obj: Record<string, unknown> = {};
    for (let i = 0; i < len; i++) {
      const k = cborDecode(bytes, cursor); cursor = k.next;
      const v = cborDecode(bytes, cursor); cursor = v.next;
      obj[String(k.value)] = v.value;
    }
    return { value: obj, next: cursor };
  }
  if (major === 7) {
    if (info === 20) return { value: false, next: cursor };
    if (info === 21) return { value: true, next: cursor };
    if (info === 22) return { value: null, next: cursor };
    if (info === 23) return { value: undefined, next: cursor };
    if (info === 26) return { value: new DataView(bytes.buffer, bytes.byteOffset + cursor, 4).getFloat32(0), next: cursor + 4 };
    if (info === 27) return { value: new DataView(bytes.buffer, bytes.byteOffset + cursor, 8).getFloat64(0), next: cursor + 8 };
    throw new Error('CBOR simple value tidak didukung.');
  }
  throw new Error('CBOR major type tidak didukung.');
}

/* ---------- WebAuthn verification (pure — bisa diuji tanpa Deno) ---------- */

export interface ParsedAttestation {
  fmt: string;
  credIdB64: string;
  counter: number;
  authData: Uint8Array;
  jwk: Record<string, string>;
}

export function parseAttestationObject(attestationBytes: Uint8Array): ParsedAttestation {
  const decoded = cborDecode(attestationBytes, 0).value;
  if (!isRecord(decoded) || !decoded.authData) throw new Error('Attestation tidak valid.');
  const authData = decoded.authData instanceof Uint8Array
    ? decoded.authData
    : new Uint8Array(decoded.authData as ArrayBuffer);
  if (authData.length < 37) throw new Error('authData terlalu pendek.');
  const flags = authData[32];
  if (!(flags & 0x40)) throw new Error('Attestation tanpa data kunci.');
  const counter = ((authData[33] << 24) | (authData[34] << 16) | (authData[35] << 8) | authData[36]) >>> 0;
  const credIdLen = (authData[53] << 8) | authData[54];
  const credId = authData.slice(55, 55 + credIdLen);
  if (credId.length !== credIdLen) throw new Error('credentialId tidak lengkap.');
  const cose = cborDecode(authData, 55 + credIdLen).value;
  if (!isRecord(cose) || cose[1] !== 2 || cose[3] !== -7 || cose[-1] !== 1) {
    throw new Error('Kunci kredensial bukan EC P-256.');
  }
  const x = cose[-2];
  const y = cose[-3];
  if (!(x instanceof Uint8Array) || x.length !== 32 || !(y instanceof Uint8Array) || y.length !== 32) {
    throw new Error('Koordinat kunci P-256 tidak valid.');
  }
  return {
    fmt: String(decoded.fmt || ''),
    credIdB64: base64UrlEncode(credId),
    counter,
    authData,
    jwk: { kty: 'EC', crv: 'P-256', x: base64UrlEncode(x), y: base64UrlEncode(y) },
  };
}

export function parseClientData(clientDataBytes: Uint8Array): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(clientDataBytes)) as Record<string, unknown>;
}

export function verifyClientDataFields(
  clientData: Record<string, unknown>,
  expectedType: string,
  expectedChallenge: string,
  expectedOrigin: string,
): boolean {
  if (!clientData || clientData.type !== expectedType) return false;
  if (clientData.challenge !== expectedChallenge) return false;
  if (!expectedOrigin || clientData.origin !== expectedOrigin) return false;
  return true;
}

export async function verifyRpIdHash(authData: Uint8Array, rpId: string): Promise<boolean> {
  if (!rpId) return true;
  const expected = await sha256Bytes(new TextEncoder().encode(rpId));
  const actual = authData.slice(0, 32);
  if (actual.length !== 32) return false;
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= expected[i] ^ actual[i];
  return diff === 0;
}

// Konversi tanda tangan ECDSA ASN.1 DER -> IEEE P1363 (raw r‖s, 64 byte
// untuk P-256). Authenticator WebAuthn mengembalikan tanda tangan
// assertion berformat DER — SEQUENCE { INTEGER r, INTEGER s } —
// sedangkan WebCrypto subtle.verify mengharapkan 64 byte mentah r‖s.
// Tanpa konversi ini verify SELALU false (Hotfix Bug #3).
// Melempar Error bila DER tidak valid; pemanggil mengubahnya jadi false.
// Edge case yang ditangani: INTEGER dengan satu byte 0x00 di depan
// (DER wajib begitu bila bit tertinggi nilai 1), INTEGER lebih pendek
// dari 32 byte (dipad 0x00 di kiri), dan panjang SEQUENCE bentuk pendek
// maupun panjang 0x81/0x82 (defensif; DER P-256 asli hanya 70-72 byte
// sehingga bentuk pendek sudah cukup). Byte sisa setelah SEQUENCE
// ditolak — DER yang terpotong atau ditempeli sampah tidak lolos.
export function derSignatureToP1363(signature: Uint8Array): Uint8Array {
  const bytes = signature;
  let pos = 0;
  const need = (n: number): void => {
    if (pos + n > bytes.length) throw new Error('Tanda tangan DER tidak lengkap.');
  };
  need(2);
  if (bytes[pos++] !== 0x30) throw new Error('Tanda tangan bukan DER (SEQUENCE).');
  let seqLen = bytes[pos++];
  if (seqLen & 0x80) {
    const lenBytes = seqLen & 0x7f;
    if (lenBytes === 0 || lenBytes > 2) throw new Error('Panjang DER tidak didukung.');
    need(lenBytes);
    seqLen = 0;
    for (let i = 0; i < lenBytes; i++) seqLen = (seqLen << 8) | bytes[pos++];
  }
  const seqEnd = pos + seqLen;
  if (seqEnd > bytes.length) throw new Error('Tanda tangan DER tidak lengkap.');
  const readInteger = (): Uint8Array => {
    need(2);
    if (bytes[pos++] !== 0x02) throw new Error('Tanda tangan bukan DER (INTEGER).');
    const len = bytes[pos++];
    if (len === 0 || len > 33) throw new Error('INTEGER DER tidak valid.');
    need(len);
    const raw = bytes.slice(pos, pos + len);
    pos += len;
    // Buang leading 0x00 (satu byte 0x00 wajib ada bila bit tertinggi 1).
    let start = 0;
    while (start < raw.length - 1 && raw[start] === 0x00) start++;
    const value = raw.slice(start);
    if (value.length > 32) throw new Error('INTEGER DER terlalu besar untuk P-256.');
    return value;
  };
  const r = readInteger();
  const s = readInteger();
  if (pos !== seqEnd || pos !== bytes.length) {
    throw new Error('Tanda tangan DER mengandung byte sisa.');
  }
  const out = new Uint8Array(64);
  out.set(r, 32 - r.length);
  out.set(s, 64 - s.length);
  return out;
}

// Verifikasi tanda tangan assertion terhadap JWK publik tersimpan.
// Tanda tangan authenticator berformat DER — dikonversi dulu ke P1363
// (derSignatureToP1363) sebelum subtle.verify; DER yang rusak -> false.
export async function verifyAssertionSignature(
  publicKeyJwk: Record<string, unknown>,
  authenticatorData: Uint8Array<ArrayBuffer>,
  clientDataJSON: Uint8Array<ArrayBuffer>,
  signature: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  let rawSignature: Uint8Array;
  try {
    rawSignature = derSignatureToP1363(signature);
  } catch {
    return false;
  }
  const key = await crypto.subtle.importKey(
    'jwk',
    publicKeyJwk as JsonWebKey,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  );
  const clientHash = await sha256Bytes(clientDataJSON);
  const signed = new Uint8Array(authenticatorData.length + clientHash.length);
  signed.set(authenticatorData, 0);
  signed.set(clientHash, authenticatorData.length);
  return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, rawSignature, signed);
}

/* ---------- re-auth admin (Gelombang 6) ---------- */

const ADMIN_REAUTH_ACTIONS = ['delete_user', 'set_user_role', 'set_user_status', 'unlink_telegram', 'reset_password'];
const REAUTH_MAX_FAILURES = 5;
const REAUTH_FAILURE_WINDOW_MS = 15 * 60 * 1000;

export function isValidAdminReauthBinding(action: unknown, targetUserId: unknown, detail: unknown): boolean {
  if (typeof action !== 'string' || !ADMIN_REAUTH_ACTIONS.includes(action)) return false;
  if (typeof targetUserId !== 'string' ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(targetUserId)) return false;
  const d = typeof detail === 'string' ? detail : '';
  if (action === 'set_user_role') return d === 'user' || d === 'admin';
  if (action === 'set_user_status') return d === 'active' || d === 'suspended';
  if (action === 'reset_password') return /^[0-9a-f]{64}$/.test(d);
  return d === '';
}

export const OAUTH_FRESH_WINDOW_SECONDS = 600;
const OAUTH_CLOCK_SKEW_SECONDS = 60;

export function isFreshOauthTimestamp(value: unknown, nowSeconds: number): boolean {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  return value <= nowSeconds + OAUTH_CLOCK_SKEW_SECONDS &&
    nowSeconds - value <= OAUTH_FRESH_WINDOW_SECONDS;
}

export function providersOfUser(user: unknown): string[] {
  if (!isRecord(user)) return [];
  const meta = user.app_metadata;
  if (!isRecord(meta)) return [];
  if (Array.isArray(meta.providers)) return meta.providers.filter((p): p is string => typeof p === 'string');
  if (typeof meta.provider === 'string' && meta.provider) return [meta.provider];
  return [];
}

// Bukti segar yang wajib untuk enrollment: 'none' non-admin,
// 'oauth' admin Google-only, 'password' admin lainnya.
export function enrollmentProofRequirement(
  role: unknown, providers: string[],
): 'none' | 'password' | 'oauth' {
  if (role !== 'admin') return 'none';
  return providers.length === 1 && providers[0] === 'google' ? 'oauth' : 'password';
}

export function decodeJwtPayload(token: string): Record<string, unknown> | null {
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

// Klaim token OAuth segar untuk user yang sama (pola admin-reauth).
export function hasFreshOauthClaims(
  claims: Record<string, unknown> | null, userId: string, nowSeconds: number,
): boolean {
  if (!claims || claims.sub !== userId) return false;
  const amr = Array.isArray(claims.amr) ? claims.amr : [];
  const entry = amr.find((e) => isRecord(e) && e.method === 'oauth');
  return isFreshOauthTimestamp(isRecord(entry) ? entry.timestamp : undefined, nowSeconds) &&
    isFreshOauthTimestamp(claims.iat, nowSeconds);
}

export async function sha256HexText(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ---------- HTTP handler (Deno only) ---------- */

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: buildCorsHeaders(req) });
  if (req.method !== 'POST') return jsonResponse(req, { error: 'Method not allowed.' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = supabasePublishableKey();
  const serviceRoleKey = supabaseSecretKey();
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error('webauthn: Supabase belum dikonfigurasi.');
    return jsonResponse(req, { error: 'Fungsi WebAuthn belum dikonfigurasi.' }, 500);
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
  if (!isRecord(body)) return jsonResponse(req, { error: 'Permintaan tidak valid.' }, 400);

  const { createClient } = await import('npm:@supabase/supabase-js@2.119.2');
  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: authData, error: authError } = await userClient.auth.getUser(tokenMatch[1]);
  if (authError || !authData.user) return jsonResponse(req, { error: 'Sesi login tidak valid.' }, 401);
  const userId = authData.user.id as string;

  const reqOrigin = (req.headers.get('origin') || '').trim().replace(/\/+$/, '');
  const allowedOrigin = resolveAllowedOrigin(req);
  if (!reqOrigin || !allowedOrigin || reqOrigin !== allowedOrigin) {
    return jsonResponse(req, { error: 'Origin tidak diizinkan.' }, 403);
  }
  let rpId = Deno.env.get('WEBAUTHN_RP_ID') || '';
  if (!rpId) {
    try {
      rpId = new URL(allowedOrigin).hostname;
    } catch {
      return jsonResponse(req, { error: 'Origin tidak valid.' }, 400);
    }
  }
  if (!rpId) return jsonResponse(req, { error: 'Origin tidak valid.' }, 400);

  const action = body.action;

  // Rate-limit re-auth admin (sama dengan admin-reauth): >=5 gagal
  // dalam 15 menit mengunci penerbitan bukti sampai jendela lewat.
  async function adminReauthLockedOut(): Promise<boolean> {
    const since = new Date(Date.now() - REAUTH_FAILURE_WINDOW_MS).toISOString();
    const { data, error } = await adminClient.from('admin_reauth_attempts')
      .select('id').eq('actor_user_id', userId).eq('success', false).gte('created_at', since);
    if (error) return true; // fail-closed
    return Array.isArray(data) && data.length >= REAUTH_MAX_FAILURES;
  }

  async function recordAdminReauthAttempt(
    success: boolean, adminAction: string, targetUserId: string, method = 'webauthn',
  ): Promise<void> {
    const { error } = await adminClient.from('admin_reauth_attempts').insert({
      actor_user_id: userId, method, success,
      action: adminAction, target_user_id: targetUserId,
    });
    if (error) console.error('webauthn: gagal mencatat percobaan re-auth', error.message);
    if (!success) {
      const { data: actor } = await adminClient.from('profiles')
        .select('email').eq('id', userId).maybeSingle();
      const { data: target } = await adminClient.from('profiles')
        .select('email').eq('id', targetUserId).maybeSingle();
      const { error: auditError } = await adminClient.rpc('admin_log_action', {
        p_action: 'reauth_failed',
        p_target_user_id: targetUserId,
        p_target_email: (target && target.email) || '',
        p_details: { method, admin_action: adminAction },
        p_actor_user_id: userId,
        p_actor_email: (actor && actor.email) || '',
      });
      if (auditError) console.error('webauthn: audit reauth_failed gagal', auditError.message);
    }
  }

  // Bukti segar enrollment admin (F). Mengembalikan Response error
  // bila wajib tapi tidak lolos; null bila boleh lanjut.
  async function verifyEnrollmentProof(): Promise<Response | null> {
    const { data: profile, error: profileError } = await adminClient.from('profiles')
      .select('role,status').eq('id', userId).maybeSingle();
    if (profileError) {
      console.error('webauthn: gagal membaca profil', profileError.message);
      return jsonResponse(req, { error: 'Tidak dapat memverifikasi pendaftaran.' }, 500);
    }
    const requirement = enrollmentProofRequirement(
      profile && profile.role, providersOfUser(authData.user));
    if (requirement === 'none') return null;
    if (await adminReauthLockedOut()) {
      return jsonResponse(req, {
        error: 'Terlalu banyak percobaan verifikasi gagal. Tunggu beberapa menit, lalu coba lagi.',
        code: 'reauth_locked',
      }, 429);
    }
    let verified = false;
    if (requirement === 'password') {
      const password = typeof body.password === 'string' ? body.password : '';
      if (body.proofMethod === 'password' && password && authData.user.email) {
        const { error: passwordError } = await userClient.auth.signInWithPassword({
          email: authData.user.email, password,
        });
        verified = !passwordError;
        if (verified) {
          try { await userClient.auth.signOut({ scope: 'local' }); } catch { /* best-effort */ }
        }
      }
    } else {
      const oauthToken = typeof body.oauth_token === 'string' ? body.oauth_token : '';
      if (body.proofMethod === 'oauth' && oauthToken) {
        const { data: oauthData, error: oauthError } = await userClient.auth.getUser(oauthToken);
        verified = !oauthError && !!oauthData.user && oauthData.user.id === userId &&
          providersOfUser(oauthData.user).includes('google') &&
          hasFreshOauthClaims(decodeJwtPayload(oauthToken), userId, Math.floor(Date.now() / 1000));
      }
    }
    await recordAdminReauthAttempt(verified, 'enroll_passkey', userId, requirement);
    if (!verified) {
      return jsonResponse(req, {
        error: requirement === 'oauth'
          ? 'Pendaftaran passkey admin wajib login ulang Google yang segar. Keluar, masuk lagi dengan Google, lalu daftarkan passkey dalam 10 menit.'
          : 'Pendaftaran passkey admin wajib verifikasi password akun Anda terlebih dahulu.',
        code: 'enrollment_proof_required',
        proofMethod: requirement,
      }, 403);
    }
    return null;
  }

  // --- begin: terbitkan challenge sekali pakai (5 menit) ---
  if (action === 'begin') {
    const purpose = body.purpose === 'enrollment' ? 'enrollment'
      : body.purpose === 'admin_reauth' ? 'admin_reauth' : 'assertion';
    let binding: Record<string, unknown> = {};
    if (purpose === 'enrollment') {
      const proofError = await verifyEnrollmentProof();
      if (proofError) return proofError;
    }
    if (purpose === 'admin_reauth') {
      const adminAction = typeof body.adminAction === 'string' ? body.adminAction.trim() : '';
      const targetUserId = typeof body.targetUserId === 'string' ? body.targetUserId.trim() : '';
      const detail = typeof body.detail === 'string' ? body.detail.trim() : '';
      if (!isValidAdminReauthBinding(adminAction, targetUserId, detail)) {
        return jsonResponse(req, { error: 'Permintaan verifikasi tidak valid.' }, 400);
      }
      const { data: requester } = await adminClient.from('profiles')
        .select('role,status').eq('id', userId).maybeSingle();
      if (!requester || requester.role !== 'admin' || requester.status !== 'active') {
        return jsonResponse(req, { error: 'Akses ditolak: hanya administrator aktif.' }, 403);
      }
      const { data: target } = await adminClient.from('profiles')
        .select('id').eq('id', targetUserId).maybeSingle();
      if (!target) return jsonResponse(req, { error: 'Akun pengguna tidak ditemukan.' }, 404);
      if (await adminReauthLockedOut()) {
        return jsonResponse(req, {
          error: 'Terlalu banyak percobaan verifikasi gagal. Tunggu beberapa menit, lalu coba lagi.',
          code: 'reauth_locked',
        }, 429);
      }
      binding = { admin_action: adminAction, target_user_id: targetUserId, detail };
    }
    const challengeBytes = new Uint8Array(32);
    crypto.getRandomValues(challengeBytes);
    const challenge = base64UrlEncode(challengeBytes);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const { error } = await adminClient.from('webauthn_challenges').insert({
      user_id: userId, challenge, purpose, expires_at: expiresAt, ...binding,
    });
    if (error) {
      console.error('webauthn: gagal menyimpan challenge', error.message);
      return jsonResponse(req, { error: 'Tidak dapat memulai WebAuthn.' }, 500);
    }
    return jsonResponse(req, { challenge, rpId });
  }

  // Konsumsi challenge secara atomik (sekali pakai): hanya baris yang
  // belum dipakai dan belum kedaluwarsa yang bisa ditandai.
  async function consumeChallenge(
    challenge: string, purpose: string,
  ): Promise<Record<string, unknown> | null> {
    const { data, error } = await adminClient
      .from('webauthn_challenges')
      .update({ used_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('challenge', challenge)
      .eq('purpose', purpose)
      .is('used_at', null)
      .gt('expires_at', new Date().toISOString())
      .select('id, admin_action, target_user_id, detail');
    if (error) {
      console.error('webauthn: gagal memakai challenge', error.message);
      return null;
    }
    return Array.isArray(data) && data.length === 1 ? data[0] : null;
  }

  // --- finish-enrollment: verifikasi attestation, simpan public key ---
  if (action === 'finish-enrollment') {
    const credentialId = body.credentialId;
    const attestationObject = body.attestationObject;
    const clientDataJSON = body.clientDataJSON;
    const transports = Array.isArray(body.transports)
      ? (body.transports as unknown[]).map((t) => String(t)).slice(0, 8)
      : ['internal'];
    if (typeof credentialId !== 'string' || !credentialId
      || typeof attestationObject !== 'string' || !attestationObject
      || typeof clientDataJSON !== 'string' || !clientDataJSON) {
      return jsonResponse(req, { error: 'Data pendaftaran tidak lengkap.' }, 400);
    }
    const proofError = await verifyEnrollmentProof();
    if (proofError) return proofError;
    let parsed: ParsedAttestation;
    let clientData: Record<string, unknown>;
    try {
      const attBytes = base64UrlDecode(attestationObject);
      const clientBytes = base64UrlDecode(clientDataJSON);
      parsed = parseAttestationObject(attBytes);
      clientData = parseClientData(clientBytes);
    } catch (e) {
      return jsonResponse(req, { error: 'Attestation tidak dapat dibaca: ' + (e as Error).message }, 400);
    }
    if (parsed.credIdB64 !== credentialId) {
      return jsonResponse(req, { error: 'credentialId tidak cocok dengan attestation.' }, 400);
    }
    // Challenge harus yang diterbitkan server untuk enrollment ini.
    const challenge = String(clientData.challenge || '');
    if (!challenge || !(await consumeChallenge(challenge, 'enrollment'))) {
      return jsonResponse(req, { error: 'Challenge tidak valid atau sudah dipakai.' }, 400);
    }
    if (!verifyClientDataFields(clientData, 'webauthn.create', challenge, allowedOrigin)) {
      return jsonResponse(req, { error: 'clientData tidak valid.' }, 400);
    }
    if (!(await verifyRpIdHash(parsed.authData, rpId))) {
      return jsonResponse(req, { error: 'RP ID tidak cocok.' }, 400);
    }
    const flags = parsed.authData[32];
    if (!(flags & 0x01) || !(flags & 0x04)) {
      return jsonResponse(req, { error: 'Verifikasi pengguna (UV) wajib untuk pendaftaran.' }, 400);
    }
    const { error: insertError } = await adminClient.from('webauthn_credentials').insert({
      user_id: userId,
      credential_id: parsed.credIdB64,
      public_key: parsed.jwk,
      counter: parsed.counter,
      transports,
    });
    if (insertError) {
      console.error('webauthn: gagal menyimpan kredensial', insertError.message);
      return jsonResponse(req, { error: 'Kredensial gagal disimpan.' }, 500);
    }
    return jsonResponse(req, { verified: true, credentialId: parsed.credIdB64 });
  }

  // --- finish-assertion: verifikasi tanda tangan + counter ---
  if (action === 'finish-assertion') {
    const credentialId = body.credentialId;
    const clientDataJSON = body.clientDataJSON;
    const authenticatorData = body.authenticatorData;
    const signature = body.signature;
    if (typeof credentialId !== 'string' || !credentialId
      || typeof clientDataJSON !== 'string' || !clientDataJSON
      || typeof authenticatorData !== 'string' || !authenticatorData
      || typeof signature !== 'string' || !signature) {
      return jsonResponse(req, { error: 'Data assertion tidak lengkap.' }, 400);
    }
    const { data: cred, error: credError } = await adminClient
      .from('webauthn_credentials')
      .select('credential_id, public_key, counter')
      .eq('user_id', userId)
      .eq('credential_id', credentialId)
      .maybeSingle();
    if (credError) {
      console.error('webauthn: gagal memuat kredensial', credError.message);
      return jsonResponse(req, { error: 'Tidak dapat memverifikasi.' }, 500);
    }
    if (!cred) return jsonResponse(req, { error: 'Kredensial tidak dikenal.' }, 404);
    let clientData: Record<string, unknown>;
    let authDataBytes: Uint8Array<ArrayBuffer>;
    let clientBytes: Uint8Array<ArrayBuffer>;
    let sigBytes: Uint8Array<ArrayBuffer>;
    try {
      clientBytes = base64UrlDecode(clientDataJSON);
      authDataBytes = base64UrlDecode(authenticatorData);
      sigBytes = base64UrlDecode(signature);
      clientData = parseClientData(clientBytes);
    } catch (e) {
      return jsonResponse(req, { error: 'Assertion tidak dapat dibaca: ' + (e as Error).message }, 400);
    }
    // Purpose dari body hanya PETUNJUK baris challenge mana yang
    // dikonsumsi; ikatan aksi/target/detail diambil dari baris itu.
    const purpose = body.purpose === 'admin_reauth' ? 'admin_reauth' : 'assertion';
    const challenge = String(clientData.challenge || '');
    const challengeRow = challenge ? await consumeChallenge(challenge, purpose) : null;
    if (!challengeRow) {
      return jsonResponse(req, { error: 'Challenge tidak valid atau sudah dipakai.' }, 400);
    }
    const boundAction = typeof challengeRow.admin_action === 'string' ? challengeRow.admin_action : '';
    const boundTarget = typeof challengeRow.target_user_id === 'string' ? challengeRow.target_user_id : '';
    const boundDetail = typeof challengeRow.detail === 'string' ? challengeRow.detail : '';
    async function assertionFailed(message: string): Promise<Response> {
      if (purpose === 'admin_reauth') {
        await recordAdminReauthAttempt(false, boundAction, boundTarget);
      }
      return jsonResponse(req, { error: message }, 400);
    }
    if (!verifyClientDataFields(clientData, 'webauthn.get', challenge, allowedOrigin)) {
      return assertionFailed('clientData tidak valid.');
    }
    if (authDataBytes.length < 37) return assertionFailed('authenticatorData tidak valid.');
    if (!(await verifyRpIdHash(authDataBytes, rpId))) {
      return assertionFailed('RP ID tidak cocok.');
    }
    const flags = authDataBytes[32];
    if (!(flags & 0x01) || !(flags & 0x04)) {
      return assertionFailed('Verifikasi pengguna (UV) wajib.');
    }
    const counter = ((authDataBytes[33] << 24) | (authDataBytes[34] << 16) | (authDataBytes[35] << 8) | authDataBytes[36]) >>> 0;
    const storedCounter = Number((cred as Record<string, unknown>).counter || 0);
    if (counter > 0 && storedCounter > 0 && counter <= storedCounter) {
      return assertionFailed('Counter tidak naik — kemungkinan kredensial terkloning.');
    }
    let signatureOk = false;
    try {
      signatureOk = await verifyAssertionSignature(
        (cred as Record<string, unknown>).public_key as Record<string, unknown>,
        authDataBytes, clientBytes, sigBytes,
      );
    } catch (e) {
      console.error('webauthn: verifikasi tanda tangan gagal', (e as Error).message);
      return assertionFailed('Tanda tangan tidak valid.');
    }
    if (!signatureOk) return assertionFailed('Tanda tangan tidak valid.');
    const { error: updateError } = await adminClient
      .from('webauthn_credentials')
      .update({ counter, last_used_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('credential_id', credentialId);
    if (updateError) {
      console.error('webauthn: gagal memperbarui counter', updateError.message);
      return jsonResponse(req, { error: 'Tidak dapat menyelesaikan verifikasi.' }, 500);
    }
    if (purpose === 'admin_reauth') {
      // Admin bisa saja dicabut perannya antara begin dan finish —
      // cek ulang sebelum menerbitkan bukti.
      const { data: requester } = await adminClient.from('profiles')
        .select('role,status').eq('id', userId).maybeSingle();
      if (!requester || requester.role !== 'admin' || requester.status !== 'active' ||
          !isValidAdminReauthBinding(boundAction, boundTarget, boundDetail)) {
        return jsonResponse(req, { error: 'Akses ditolak: hanya administrator aktif.' }, 403);
      }
      const tokenBytes = new Uint8Array(32);
      crypto.getRandomValues(tokenBytes);
      const proofToken = base64UrlEncode(tokenBytes);
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
      const { error: proofError } = await adminClient.from('admin_reauth_proofs').insert({
        token_hash: await sha256HexText(proofToken),
        actor_user_id: userId,
        action: boundAction,
        target_user_id: boundTarget,
        // Detail ber-pepper seperti admin-reauth (hash password
        // baru tidak disimpan polos di tabel bukti).
        detail: await sha256HexText(boundDetail + ':' + userId + ':' + serviceRoleKey),
        method: 'webauthn',
        expires_at: expiresAt,
      });
      if (proofError) {
        console.error('webauthn: gagal menerbitkan bukti re-auth', proofError.message);
        return jsonResponse(req, { error: 'Tidak dapat menyelesaikan verifikasi.' }, 500);
      }
      await recordAdminReauthAttempt(true, boundAction, boundTarget);
      return jsonResponse(req, { verified: true, reauthToken: proofToken, expiresAt });
    }
    return jsonResponse(req, { verified: true });
  }

  return jsonResponse(req, { error: 'Aksi tidak dikenal.' }, 400);
}

if (typeof Deno !== 'undefined') {
  Deno.serve(handleRequest);
}
