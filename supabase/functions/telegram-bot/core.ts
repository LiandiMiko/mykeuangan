import { createClient } from 'npm:@supabase/supabase-js@2.119.2';

// Kunci Supabase format baru/legacy: helper bersama fail-closed
// (satu sumber untuk semua fungsi, B3 15 Des 2026).
import { supabaseSecretKey } from '../_shared/supabase-key-from-env.ts';


export const TOKEN = Deno.env.get('TELEGRAM_BOT_TOKEN')!;
export const SECRET = Deno.env.get('TELEGRAM_WEBHOOK_SECRET') ?? '';
export const GEMINI_KEY = Deno.env.get('GEMINI_API_KEY') ?? '';
export const GEMINI_MODEL = Deno.env.get('GEMINI_MODEL_PARSER') ?? 'gemini-4-hydrogen';
export const GEMINI_INSIGHT_MODEL = Deno.env.get('GEMINI_MODEL_INSIGHT') ?? 'gemini-4-hydrogen';
export const CRON_SECRET = Deno.env.get('CRON_SECRET') ?? '';
export const CG_KEY = Deno.env.get('COINGECKO_API_KEY') ?? '';
export const TZ = Deno.env.get('APP_TIMEZONE') ?? 'Asia/Jakarta';

export const sb = createClient(Deno.env.get('SUPABASE_URL')!, supabaseSecretKey()!, {
  auth: { persistSession: false },
});

// --- Bot personal (Gelombang 2.2) -------------------------------------------
// Token bot tiap pengguna tersimpan terenkripsi (AES-GCM, kunci dari secret
// TELEGRAM_TOKEN_ENCRYPTION_KEY) di tabel telegram_bots. Setiap request
// webhook memakai token bot pemiliknya; token env TELEGRAM_BOT_TOKEN hanya
// fallback transisi untuk bot lama yang belum dimigrasi ke bot personal.

const TOKEN_CACHE_TTL_MS = 60_000;
const tokenCache = new Map<string, { token: string; exp: number }>();

const b64ToBytes = (s: string) => {
  const bin = atob(s);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const bytesToB64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const bytesToHex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

/** SHA-256 hex — sama dengan encode(digest(p_otp, 'sha256'), 'hex') di SQL. */
export async function sha256Hex(input: string): Promise<string> {
  const data = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return bytesToHex(new Uint8Array(data));
}

/** Secret acak hex untuk webhook_secret / link_secret (aman di URL). */
export function randomSecretHex(bytes = 32): string {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function getTokenEncryptionKey(): Promise<CryptoKey> {
  const secret = Deno.env.get('TELEGRAM_TOKEN_ENCRYPTION_KEY') ?? '';
  if (!secret) throw new Error('TELEGRAM_TOKEN_ENCRYPTION_KEY belum dikonfigurasi.');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return crypto.subtle.importKey('raw', hash, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptBotToken(token: string): Promise<{ iv: string; cipher: string }> {
  const key = await getTokenEncryptionKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(token));
  return { iv: bytesToB64(iv.buffer), cipher: bytesToB64(cipher) };
}

export async function decryptBotToken(ivB64: string, cipherB64: string): Promise<string> {
  const key = await getTokenEncryptionKey();
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytes(ivB64) },
    key,
    b64ToBytes(cipherB64),
  );
  return new TextDecoder().decode(plain);
}

export type BotRow = {
  user_id: string;
  bot_username: string;
  bot_user_id: number;
  token_encrypted: string;
  token_iv: string;
  webhook_secret: string;
  link_secret: string;
};

const BOT_COLUMNS = 'user_id,bot_username,bot_user_id,token_encrypted,token_iv,webhook_secret,link_secret';

export async function getBotRowByUser(uid: string): Promise<BotRow | null> {
  const { data, error } = await sb.from('telegram_bots').select(BOT_COLUMNS).eq('user_id', uid).maybeSingle();
  if (error) throw error;
  return (data as BotRow | null) ?? null;
}

export async function getBotRowByLink(linkSecret: string): Promise<BotRow | null> {
  const { data, error } = await sb.from('telegram_bots').select(BOT_COLUMNS).eq('link_secret', linkSecret).maybeSingle();
  if (error) throw error;
  return (data as BotRow | null) ?? null;
}

/**
 * Token bot untuk satu chat. Alur: telegram_chats -> user_id ->
 * telegram_bots -> dekripsi. Cache 60 detik per user_id.
 * Bila pengguna belum memasang bot personal (atau chat belum terhubung),
 * kembali ke token env bersama (fallback transisi). Bila baris bot ada
 * tetapi dekripsi gagal, error dilempar — JANGAN diam-diam memakai bot
 * bersama, karena pesan akan terkirim dari bot yang salah.
 */
export async function resolveBotTokenForChat(chat: number): Promise<string> {
  const { data: reg } = await sb.from('telegram_chats').select('user_id').eq('chat_id', chat).maybeSingle();
  const uid = (reg as { user_id?: string } | null)?.user_id;
  if (!uid) return TOKEN;
  const cached = tokenCache.get(uid);
  if (cached && cached.exp > Date.now()) return cached.token;
  const row = await getBotRowByUser(uid);
  if (!row) return TOKEN;
  const token = await decryptBotToken(row.token_iv, row.token_encrypted);
  tokenCache.set(uid, { token, exp: Date.now() + TOKEN_CACHE_TTL_MS });
  return token;
}

export function clearBotTokenCache(uid?: string) {
  if (uid) tokenCache.delete(uid);
  else tokenCache.clear();
}

// deno-lint-ignore no-explicit-any
export type Any = any;
export type Ctx = { chat: number; uid: string; name: string; token?: string };
export type Tx = {
  tanggal: string; tipe: 'Pemasukan' | 'Pengeluaran'; kategori: string; nominal: number; keterangan?: string;
  wallet_id?: string | null; walletName?: string;
  // Langkah 3: penanda aturan pengguna yang mengisi kategori/dompet
  // di pratinjau konfirmasi (dihapus bila pengguna mengoreksinya).
  ruleNote?: string;
};
export type Wallet = { id: string; name: string; kind: string; currency: string; opening_balance: number; sort: number };

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
export const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const rp = (n: number) => (n < 0 ? '-' : '') + 'Rp ' + Math.abs(Math.round(n)).toLocaleString('id-ID');
// Audit pasca update besar (A): bot hanya mencatat Rupiah. Mata uang
// transaksi/dompet dibaca eksplisit; total bot tidak pernah mencampur
// valas ke angka Rp.
export const normCurrency = (v: unknown) => String(v || 'IDR').trim().toUpperCase() || 'IDR';
export const isIdrCurrency = (v: unknown) => normCurrency(v) === 'IDR';
export const isIdrTxBot = (t: Any) => isIdrCurrency(t && t.currency);
export const moneyBot = (n: number, currency: unknown) => {
  const cur = normCurrency(currency);
  if (cur === 'IDR') return rp(n);
  const v = Number(n) || 0;
  return `${cur} ${v.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
export const FOREIGN_WALLET_MSG = 'Dompet mata uang asing tidak bisa dicatat lewat bot Telegram (bot hanya Rupiah). Catat transaksi/transfer valas lewat aplikasi MyKeuGuech supaya nominal masuk dan kursnya tercatat benar.';
export const NO_IDR_WALLET_MSG = 'Belum ada dompet Rupiah (IDR), jadi bot tidak bisa mencatat. Buat dompet Rupiah dulu di aplikasi MyKeuGuech; dompet valas dicatat lewat aplikasi.';
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
export const pad = (n: number) => String(n).padStart(2, '0');
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const safeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/&lt;(\/?)(b|i|code)&gt;/g, '<$1$2>');

export function parseNominal(raw: string): number {
  const m = raw.trim().toLowerCase().replace(/^rp\.?\s*/, '').match(/^([\d.,]+)\s*(rb|ribu|k|jt|juta)?$/);
  if (!m) return 0;
  const mult = m[2] ? (m[2] === 'jt' || m[2] === 'juta' ? 1e6 : 1e3) : 1;
  const n = m[2] ? Number(m[1].replace(',', '.')) : Number(m[1].replace(/[.,]/g, ''));
  return Math.round(n * mult) || 0;
}

// --- Validasi nominal (Gelombang 3.3, S14) ---------------------------------
// SATU batas atas untuk semua nominal uang yang masuk lewat bot maupun
// web: Rp 999.999.999.999,99. Angka ini mengikuti preseden batas target
// planning di web (999999999999.99) dan jauh di atas transaksi harian
// normal, tapi menutup kolom nominal ~10^18 yang diizinkan DB hari ini.
// Semua titik masuk (tambah, batch, recurring, transfer/tarik, hasil
// parse AI) HARUS memanggil validateNominal; saveTx juga menolaknya
// sebagai pertahanan terakhir.
export const MAX_NOMINAL = 999_999_999_999.99;

export function validateNominal(n: unknown): { ok: true; value: number } | { ok: false; error: string } {
  const v = typeof n === 'number' ? n : Number(n);
  if (!Number.isFinite(v) || v <= 0) return { ok: false, error: 'Nominal harus lebih dari Rp 0.' };
  if (v > MAX_NOMINAL) return { ok: false, error: `Nominal melebihi batas maksimum ${rp(MAX_NOMINAL)}.` };
  return { ok: true, value: v };
}

/** Tanggal kalender valid? Tolak 2026-02-30 / 2026-13-01 yang lolos regex
 *  YYYY-MM-DD. Round-trip lewat Date (UTC) — tanggal yang tidak ada di
 *  kalender bergeser dan gagal dibandingkan dengan input. */
export function isValidCalendarDate(ymd: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
  const d = new Date(ymd + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === ymd;
}

// --- Batas ukuran body request (v3.28) ------------------------------------
// Update Telegram dan body job cron jauh di bawah 64 KB. Body lebih besar
// ditolak 413 tanpa di-parse: Content-Length dicek dulu, lalu stream
// dibaca dengan hitungan byte nyata (Content-Length bisa dipalsukan atau
// absen pada chunked transfer).
export const MAX_BODY_BYTES = 64 * 1024;

export type BodyRead =
  | { ok: true; value: unknown }
  | { ok: false; status: 400 | 413 };

export async function readJsonLimited(req: Request, maxBytes = MAX_BODY_BYTES): Promise<BodyRead> {
  const declared = Number(req.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > maxBytes) return { ok: false, status: 413 };
  if (!req.body) return { ok: false, status: 400 };
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return { ok: false, status: 413 };
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) { buf.set(c, offset); offset += c.byteLength; }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder().decode(buf)) };
  } catch {
    return { ok: false, status: 400 };
  }
}

export async function safeEqual(a: string, b: string): Promise<boolean> {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const va = new Uint8Array(ha);
  const vb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i];
  return diff === 0;
}

// Error jaringan Deno memuat URL lengkap, termasuk token bot di path.
// Lempar ulang tanpa URL dan tanpa cause supaya token tidak masuk log Edge.
export async function telegramFetch(url: string, init: RequestInit, label: string): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e) {
    throw new Error('telegram ' + label + ' network: ' + ((e as Error)?.name || 'Error'));
  }
}

export function redactBotToken(value: unknown): string {
  const e = value as { stack?: unknown; message?: unknown } | null;
  const text = typeof e === 'object' && e ? String(e.stack || e.message || e) : String(value);
  return text.replace(/\/bot[^/\s]+/g, '/bot<redacted>');
}

/**
 * Panggilan Telegram API dengan token eksplisit. Setiap pesan ke pengguna
 * HARUS lewat token bot miliknya (lihat resolveBotTokenForChat / send).
 * tg() lama dipertahankan hanya untuk jalur legacy bot bersama.
 */
/** Mengembalikan true bila Telegram menerima (HTTP ok). HTTP
 *  error (bot diblokir, chat hilang) = pesan PASTI tidak
 *  terkirim -> false, supaya pemanggil pengingat bisa melepas
 *  klaim anti-dobelnya (S-1 audit penantang). Kegagalan jaringan/
 *  timeout tetap melempar: nasib pesan tidak diketahui, pemanggil
 *  yang peduli anti-spam harus mempertahankan klaimnya. */
export async function tgWithToken(token: string, method: string, body: Record<string, unknown>): Promise<boolean> {
  const r = await telegramFetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  }, method);
  if (!r.ok) {
    console.error('telegram', method, r.status, await r.text());
    return false;
  }
  return true;
}

export async function tg(method: string, body: Record<string, unknown>) {
  return tgWithToken(TOKEN, method, body);
}

/** Kirim pesan ke chat — token bot pemilik chat di-resolve per chat (cache 60 dtk). */
export const send = (chat: number, text: string, kb?: unknown) =>
  resolveBotTokenForChat(chat).then((token) =>
    tgWithToken(token, 'sendMessage', { chat_id: chat, text, parse_mode: 'HTML', reply_markup: kb })
  );

/** Kirim pesan dengan token yang sudah di-resolve (mis. pairing, chat belum terhubung). */
export const sendWithToken = (token: string, chat: number, text: string, kb?: unknown) =>
  tgWithToken(token, 'sendMessage', { chat_id: chat, text, parse_mode: 'HTML', reply_markup: kb });

export const mainKb = () => ({
  keyboard: [
    [{ text: '🏠 Menu' }, { text: '➕ Catat' }],
    [{ text: '📊 Ringkasan' }, { text: '📜 Riwayat' }],
  ],
  resize_keyboard: true,
  is_persistent: true,
  input_field_placeholder: 'Ketik transaksi atau pilih menu...',
});

export const tambahKb = () => ({
  keyboard: [[{ text: '🟢 Pemasukan' }, { text: '🔴 Pengeluaran' }], [{ text: '🔙 Menu Utama' }]],
  resize_keyboard: true,
  is_persistent: true,
});

export const kategoriKb = () => ({
  keyboard: [[{ text: '📚 Lihat Kategori' }, { text: '➕ Tambah Kategori' }], [{ text: '🔙 Menu Utama' }]],
  resize_keyboard: true,
  is_persistent: true,
});

export const statusKb = () => ({
  inline_keyboard: [
    [{ text: '💰 Saldo', callback_data: 'cmd_saldo' }, { text: '📅 Bulan Ini', callback_data: 'cmd_bulan' }],
    [{ text: '📝 Tambah', callback_data: 'cmd_tambah' }, { text: '🏷️ Kategori', callback_data: 'cmd_kategori' }],
  ],
});

export async function fetchAll(
  table: string,
  cols: string,
  uid: string,
  order: string[],
  gteFilter?: [string, string],
  lteFilter?: [string, string],
): Promise<Any[]> {
  const out: Any[] = [];
  for (let from = 0; ; from += 1000) {
    let q = sb.from(table).select(cols).eq('user_id', uid).range(from, from + 999);
    if (gteFilter) q = q.gte(gteFilter[0], gteFilter[1]);
    if (lteFilter) q = q.lte(lteFilter[0], lteFilter[1]);
    for (const o of order) q = q.order(o);
    const { data, error } = await q;
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}

export async function isActiveUser(uid: string): Promise<boolean> {
  const { data, error } = await sb.from('profiles').select('status').eq('id', uid).maybeSingle();
  if (error) throw error;
  return data?.status === 'active';
}

export async function getSettings(uid: string): Promise<Record<string, string>> {
  const rows = await fetchAll('settings', 'key,value', uid, ['key']);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export async function setSetting(uid: string, key: string, value: string) {
  const { error } = await sb.from('settings').upsert({ user_id: uid, key, value }, { onConflict: 'user_id,key' });
  if (error) throw error;
}

export async function getCategories(uid: string, tipe: 'pemasukan' | 'pengeluaran'): Promise<string[]> {
  const rows = await fetchAll('categories', 'tipe,name', uid, ['tipe', 'name']);
  return rows.filter((r) => r.tipe === tipe).map((r) => r.name);
}

export function cycleFor(tanggal: string, payrollDay: number): string {
  const [y0, m0, d] = tanggal.slice(0, 10).split('-').map(Number);
  let y = y0, m = m0;
  if (payrollDay > 1 && d >= payrollDay) { m += 1; if (m > 12) { m = 1; y += 1; } }
  return `${y}-${pad(m)}`;
}

export function periodRange(period: string, pd: number) {
  const [y, m] = period.split('-').map(Number);
  if (pd <= 1) return { start: `${period}-01`, end: `${period}-${pad(new Date(y, m, 0).getDate())}` };
  const pm = m === 1 ? 12 : m - 1, py = m === 1 ? y - 1 : y;
  return { start: `${py}-${pad(pm)}-${pad(pd)}`, end: `${y}-${pad(m)}-${pad(pd - 1)}` };
}

export const inPeriod = (tgl: string, period: string, pd: number) => {
  const r = periodRange(period, pd);
  const t = tgl.slice(0, 10);
  return t >= r.start && t <= r.end;
};

export function periodLabel(period: string, pd: number) {
  const r = periodRange(period, pd);
  const [, sm, sd] = r.start.split('-').map(Number);
  const [ey, em, ed] = r.end.split('-').map(Number);
  return `${sd} ${MONTHS[sm - 1]} - ${ed} ${MONTHS[em - 1]} ${ey}`;
}

export async function syncPeriod(uid: string, tanggal: string) {
  const s = await getSettings(uid);
  const cyc = cycleFor(tanggal, Number(s.payrollDay) || 1);
  if (!s.currentPeriod || cyc > s.currentPeriod) await setSetting(uid, 'currentPeriod', cyc);
}

export const normalizeCatKey = (s: unknown) => String(s ?? '').trim().toLowerCase();

export async function resolveUserCategory(uid: string, tipe: Tx['tipe'], raw: string): Promise<string> {
  const clean = String(raw || '').trim();
  if (!clean) return 'Lainnya';
  const cats = await getCategories(uid, tipe === 'Pemasukan' ? 'pemasukan' : 'pengeluaran');
  return cats.find((c) => normalizeCatKey(c) === normalizeCatKey(clean)) ?? clean;
}

export const isPiutang = (k: unknown) => /^piutang/i.test(String(k ?? ''));
export const isUtang = (k: unknown) => /^utang/i.test(String(k ?? ''));
export const isFlow = (k: unknown) => !isUtang(normalizeCatKey(k)) && !isPiutang(normalizeCatKey(k)) &&
  normalizeCatKey(k) !== 'penyesuaian saldo';

export function balances(trx: Any[], assets: Any[]) {
  let kas = 0, utang = 0, piutang = 0;
  for (const t of trx) {
    if (!isIdrTxBot(t)) continue; // valas tidak masuk kas/utang/piutang IDR
    const n = Number(t.nominal) || 0;
    if (/^(?:Utang#[AU]|Piutang#P): .+$/.test(String(t.kategori))) {
      if (t.tipe === 'Pengeluaran') kas -= n;
      else if (isPiutang(t.kategori)) kas += n;
    } else if (isPiutang(t.kategori)) {
      if (t.tipe === 'Pengeluaran') { piutang += n; kas -= n; } else { piutang -= n; kas += n; }
    } else if (isUtang(t.kategori)) {
      if (t.tipe === 'Pemasukan') utang += n; else { utang -= n; kas -= n; }
    } else {
      kas += t.tipe === 'Pemasukan' ? n : -n;
    }
  }
  const investasi = assets.reduce((a, b) => a + Number(b.value || 0), 0);
  return { kas, utang, piutang, investasi, net: kas + investasi + piutang - utang };
}

export function streak(trx: Any[]): number {
  const dates = new Set(trx.map((t) => String(t.tanggal).slice(0, 10)));
  const cur = new Date(today() + 'T00:00:00Z');
  let s = 0;
  for (let i = 0; i < 365; i++) {
    const key = cur.toISOString().slice(0, 10);
    if (dates.has(key)) s++; else if (i > 0) break;
    cur.setUTCDate(cur.getUTCDate() - 1);
  }
  return s;
}

export const streakEmoji = (s: number) => (s >= 30 ? '🏆' : s >= 14 ? '🔥🔥' : s >= 7 ? '🔥' : s >= 3 ? '⭐' : s >= 1 ? '✨' : '💤');

// 'undo' tidak lagi dipakai (G8): /undo dihapus karena tidak ada jalur yang
// pernah mengisi slot itu. Nilai itu tetap sah di CHECK tabel; tipe di sini
// sengaja tidak menerimanya supaya kode baru tidak menghidupkannya diam-diam.
export type TempKind = 'pending' | 'lock' | 'batch' | 'confirm' | 'wizard';

export async function setTemp(chat: number, kind: TempKind, payload: unknown, seconds = 300) {
  const { error } = await sb.from('telegram_pending').upsert(
    { chat_id: chat, kind, payload, expires_at: new Date(Date.now() + seconds * 1000).toISOString() },
    { onConflict: 'chat_id,kind' },
  );
  if (error) throw error;
}

export async function getTemp(chat: number, kind: TempKind): Promise<Any | null> {
  const { data } = await sb.from('telegram_pending').select('payload')
    .eq('chat_id', chat).eq('kind', kind).gt('expires_at', new Date().toISOString()).maybeSingle();
  return data?.payload ?? null;
}

export const delTemp = (chat: number, kind: TempKind) =>
  sb.from('telegram_pending').delete().eq('chat_id', chat).eq('kind', kind);

// Klaim slot sementara secara atomik (G8, /batch). Baris kedaluwarsa milik
// chat ini dibuang dulu, lalu INSERT ... ON CONFLICT (chat_id, kind) DO
// NOTHING. Dua permintaan serentak sama-sama bisa membuang baris lama,
// tetapi primary key hanya meloloskan satu INSERT; yang kalah menerima
// nol baris. true = slot milik pemanggil, false = sudah dipegang.
export async function claimTemp(chat: number, kind: TempKind, payload: unknown, seconds: number): Promise<boolean> {
  const now = new Date();
  const purge = await sb.from('telegram_pending').delete()
    .eq('chat_id', chat).eq('kind', kind).lte('expires_at', now.toISOString());
  if (purge.error) throw purge.error;
  const { data, error } = await sb.from('telegram_pending').upsert(
    { chat_id: chat, kind, payload, expires_at: new Date(now.getTime() + seconds * 1000).toISOString() },
    { onConflict: 'chat_id,kind', ignoreDuplicates: true },
  ).select('chat_id');
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}

export async function saveTx(c: Ctx, p: Tx, idempotencyKey?: string) {
  // Pertahanan terakhir (S14): tolak nominal di luar batas sebelum insert,
  // supaya jalur yang lupa memvalidasi (mis. confirm_save) tidak
  // bisa menulis angka raksasa ke DB.
  const check = validateNominal(p.nominal);
  if (!check.ok) throw new Error(check.error);
  // Pertahanan terakhir mata uang: dompet tujuan wajib IDR. Ini
  // menutup semua jalur (tambah, AI, utang/piutang, confirm)
  // walau pemanggil lupa menyaring dompet valas.
  if (p.wallet_id) {
    const { data: w, error: wErr } = await sb.from('wallets')
      .select('currency').eq('id', p.wallet_id).eq('user_id', c.uid).maybeSingle();
    if (wErr) throw wErr;
    if (!w) throw new Error('Dompet tidak ditemukan.');
    if (!isIdrCurrency((w as Any).currency)) throw new Error(FOREIGN_WALLET_MSG);
  }
  const { data: inserted, error } = await sb.from('transactions').insert({
    user_id: c.uid, tanggal: p.tanggal, tipe: p.tipe, kategori: p.kategori,
    nominal: p.nominal, keterangan: p.keterangan || 'Via Telegram', source: 'telegram',
    wallet_id: p.wallet_id || null, ...(idempotencyKey ? {idempotency_key:idempotencyKey} : {}),
  }).select('id');
  if (error) throw error;
  await syncPeriod(c.uid, p.tanggal);
  return inserted?.[0]?.id;
}

export function receiptKb(id: unknown) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(String(id))) return mainKb();
  const url = 'https://liandimiko.github.io/mykeuangan/#histori/' + id;
  return { inline_keyboard: [[{ text: '🏷 Kategori', callback_data: 'mk:edit:' + id }], [{ text: '✏️ Edit / Hapus', url }, { text: '➕ Lagi', callback_data: 'mk:again' }]] };
}

export const savedMsg = (title: string, p: Tx) =>
  `${title}\n\n${p.tipe === 'Pemasukan' ? '🟢' : '🔴'} ${p.tipe}\n🏷️ ${esc(p.kategori)}\n💵 <b>${rp(p.nominal)}</b>\n📅 ${p.tanggal}` +
  (p.walletName ? `\n💳 ${esc(p.walletName)}` : '');

export async function loadCore(uid: string) {
  const [trx, st] = await Promise.all([
    fetchAll('transactions', 'tanggal,tipe,kategori,nominal,currency', uid, ['tanggal', 'id']),
    getSettings(uid),
  ]);
  const pd = Number(st.payrollDay) || 1;
  return { trx, pd, period: st.currentPeriod || cycleFor(today(), pd) };
}

export function actualFor(trx: Any[], kategori: string, period: string, pd: number): number {
  const targetKey = normalizeCatKey(kategori);
  return trx
    .filter((t) => isIdrTxBot(t) && t.tipe === 'Pengeluaran' && normalizeCatKey(t.kategori) === targetKey && isFlow(t.kategori) && inPeriod(String(t.tanggal), period, pd))
    .reduce((a, t) => a + Number(t.nominal), 0);
}

export async function getBudgets(uid: string, period: string): Promise<Any[]> {
  const rows = await fetchAll('budgets', 'id,kategori,bulan,jumlah', uid, ['kategori']);
  return rows.filter((b) => String(b.bulan).slice(0, 7) === period);
}
