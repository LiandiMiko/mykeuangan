// supabase/functions/_shared/edge-error-log.ts
//
// Pencatat error Edge Function ke public.edge_errors (Gelombang 8 paket C,
// migrasi supabase/migrations/20270101090300_g8_edge_errors.sql). Best-effort: tidak
// pernah melempar, tidak pernah menunda respons lebih dari timeoutMs, dan
// gagal mencatat hanya menghasilkan false.
//
// Yang disimpan hanya nama fungsi, kode pendek, dan pesan yang sudah
// disaring (maks 300 karakter). Jangan kirim objek request, body, user id,
// chat id, atau email ke sini; saringan di bawah dan trigger di database
// adalah jaring pengaman, bukan izin. Tabel menolak klien (RLS tanpa
// policy), jadi client wajib klien service_role milik fungsi.
//
export const EDGE_ERROR_FUNCTIONS = [
  'account-cleanup',
  'admin-password',
  'admin-reauth',
  'admin-user-ops',
  'delete-account',
  'telegram-bot',
  'telegram-setup',
  'webauthn',
] as const;

export type EdgeFunctionName = typeof EDGE_ERROR_FUNCTIONS[number];

export const EDGE_ERROR_MESSAGE_MAX = 300;
const CODE_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

// Urutan penting: URL Telegram dulu (token di path), lalu token mentah,
// lalu pola lain. Deret angka panjang (chat id, nomor HP) disaring
// terakhir supaya tidak memotong pola sebelumnya.
const REDACTIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/(api\.telegram\.org\/(?:file\/)?bot)[^/\s]+/gi, '$1[redacted]'],
  [/\d{5,}:[A-Za-z0-9_-]{20,}/g, '[token]'],
  [/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, '[jwt]'],
  [/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, '[key]'],
  [/(bearer)\s+\S+/gi, '$1 [redacted]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]'],
  [/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[id]'],
  [/(https?:\/\/[^?\s]*)\?\S*/gi, '$1?[redacted]'],
  [/-?\d{8,}/g, '[num]'],
];

export function sanitizeEdgeErrorMessage(input: unknown): string {
  let raw: string;
  if (input instanceof Error) raw = `${input.name}: ${input.message}`;
  else if (typeof input === 'string') raw = input;
  else if (input && typeof input === 'object' && typeof (input as { message?: unknown }).message === 'string') {
    raw = (input as { message: string }).message;
  } else raw = String(input ?? '');
  let out = raw;
  for (const [re, repl] of REDACTIONS) out = out.replace(re, repl);
  out = out.replace(/\s+/g, ' ').trim();
  return out.length > EDGE_ERROR_MESSAGE_MAX ? out.slice(0, EDGE_ERROR_MESSAGE_MAX) : out;
}

export function sanitizeEdgeErrorCode(code: unknown): string {
  const s = typeof code === 'string' ? code.trim() : '';
  return CODE_RE.test(s) ? s : 'unknown';
}

export function isEdgeFunctionName(fn: unknown): fn is EdgeFunctionName {
  return typeof fn === 'string' && (EDGE_ERROR_FUNCTIONS as readonly string[]).includes(fn);
}

// Bentuk minimal klien Supabase yang dipakai helper ini; createClient()
// memenuhinya, dan tes memakai tiruan sederhana.
export type EdgeErrorClient = {
  from: (table: string) => {
    insert: (row: { fn: string; code: string; message: string }) => PromiseLike<{ error: unknown }>;
  };
};

export async function logEdgeError(
  client: EdgeErrorClient | null | undefined,
  fn: EdgeFunctionName,
  code: string,
  err: unknown,
  opts: { timeoutMs?: number } = {},
): Promise<boolean> {
  if (!client || !isEdgeFunctionName(fn)) return false;
  const row = { fn, code: sanitizeEdgeErrorCode(code), message: sanitizeEdgeErrorMessage(err) };
  const timeoutMs = Math.min(Math.max(Number(opts.timeoutMs) || 2000, 100), 10000);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const insert = Promise.resolve(client.from('edge_errors').insert(row))
      .then((r) => !(r && r.error))
      .catch(() => false);
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    return await Promise.race([insert, timeout]);
  } catch {
    return false;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

// Baris dari edge_errors_claim_alerts(). Teks untuk chat admin; nama
// fungsi dan kode sudah dibatasi pola di database, tetap di-escape.
export type EdgeErrorAlert = {
  fn: string;
  period_key: string;
  error_count: number;
  top_code: string | null;
};

const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function formatEdgeErrorAlert(alerts: EdgeErrorAlert[], threshold = 20): string {
  const lines = alerts.map((a) => {
    const top = a.top_code ? `, terbanyak <code>${escHtml(String(a.top_code).slice(0, 64))}</code>` : '';
    return `• <b>${escHtml(String(a.fn).slice(0, 40))}</b>: ${Number(a.error_count) || 0} error dalam 60 menit${top}.`;
  });
  return [
    '⚠️ <b>Error Edge Function melewati ambang</b>',
    ...lines,
    '',
    `Ambang ${threshold} error per jam. Cek log Edge Function dan tabel edge_errors. Pesan ini paling banyak sekali per fungsi per jam.`,
  ].join('\n');
}

// Hanya kode tetap. Jangan membaca body, header, atau pesan exception.
// Di Edge Runtime, biarkan pekerjaan log selesai sesudah respons dikirim.
type LogClientFactory = () => EdgeErrorClient | Promise<EdgeErrorClient>;

export async function reportEdgeFailure(fn: EdgeFunctionName, getClient: LogClientFactory,
  code: 'exception' | 'webhook_failed' | 'http_5xx', status?: number): Promise<void> {
  const write = async () => {
    try {
      const message = code === 'http_5xx' ? 'HTTP ' + status : 'Handler gagal';
      await logEdgeError(await getClient(), fn, code, message);
    } catch { /* Pencatatan tidak boleh mengubah hasil permintaan. */ }
  };
  const task = write();
  const runtime = (globalThis as typeof globalThis & { EdgeRuntime?: { waitUntil(p: Promise<void>): void } }).EdgeRuntime;
  try {
    if (runtime?.waitUntil) runtime.waitUntil(task);
    else await task;
  } catch { /* Runtime ditutup. */ }
}

export function monitorEdge(fn: EdgeFunctionName, getClient: LogClientFactory,
  handle: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    try {
      const response = await handle(req);
      if (response.status >= 500) await reportEdgeFailure(fn, getClient, 'http_5xx', response.status);
      return response;
    } catch (error) {
      await reportEdgeFailure(fn, getClient, 'exception');
      throw error;
    }
  };
}
