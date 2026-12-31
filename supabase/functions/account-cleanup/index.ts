// Authenticated daily cleanup. The database commits notices and lifecycle
// changes together; a failed claim never authorizes deletion.
import { createClient } from 'npm:@supabase/supabase-js@2.119.2';
import {
  APP_TIMEZONE, classifyUser, lastChangeAt, deletionNotification, localizeNotice, storedLang,
} from './logic.ts';
import type { AdminNotification, CleanupUser } from './logic.ts';

// Kunci Supabase format baru/legacy: helper bersama fail-closed
// (satu sumber untuk semua fungsi, B3 15 Des 2026).
import { supabaseSecretKey } from '../_shared/supabase-key-from-env.ts';


// --- CORS fail-closed (pola delete-account/index.ts) ----------------------
// ALLOWED_ORIGIN wajib diisi (daftar origin dipisah koma, tanpa trailing
// slash). '*' di daftar DITOLAK. Origin request yang tidak ada di daftar
// TIDAK mendapat header Access-Control-Allow-Origin sama sekali.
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

// --- Perbandingan constant-time (pola telegram-bot/core.ts:169) ------------
async function safeEqual(a: string, b: string): Promise<boolean> {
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

// --- Dekripsi token bot personal (pola delete-account/index.ts) ------------
// AES-GCM, kunci = SHA-256 dari TELEGRAM_TOKEN_ENCRYPTION_KEY. Dipakai
// untuk mencabut webhook bot pengguna sebelum akun dihapus (baris
// telegram_bots ikut terhapus lewat ON DELETE CASCADE, tetapi webhook
// di Telegram harus dicabut eksplisit).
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

// --- Log run cron (pola telegram-bot/jobs.ts:362-397) ----------------------
// Sengaja TIDAK mencatat percobaan yang ditolak autentikasi (403):
// pemanggilnya belum teridentifikasi, dan mencatatnya akan membiarkan
// siapa pun membanjiri tabel log hanya dengan mengirim secret salah.
type JobRunCounts = { created?: number; notified?: number; skipped?: number };

async function logJobRunStart(job: string, invokedBy: string): Promise<string | null> {
  try {
    const { data, error } = await getAdminClient().from('cron_job_runs').insert({
      job, invoked_by: invokedBy, started_at: new Date().toISOString(), status: 'running',
    }).select('id');
    if (error) { console.error('cron_job_runs insert', error); return null; }
    return (data?.[0] as { id?: string } | undefined)?.id ?? null;
  } catch (e) {
    console.error('cron_job_runs insert', e);
    return null;
  }
}

async function logJobRunFinish(
  runId: string | null, status: 'ok' | 'error', counts: JobRunCounts, error?: string,
): Promise<void> {
  if (!runId) return;
  try {
    const { error: updErr } = await getAdminClient().from('cron_job_runs').update({
      finished_at: new Date().toISOString(), status,
      created_count: counts.created ?? 0,
      notified_count: counts.notified ?? 0,
      skipped_count: counts.skipped ?? 0,
      error: error ?? null,
    }).eq('id', runId);
    if (updErr) console.error('cron_job_runs update', updErr);
  } catch (e) {
    console.error('cron_job_runs update', e);
  }
}

// --- Notifikasi in-app khusus admin ----------------------------------------
// Tulis satu baris ke public.admin_notifications lewat klien
// service_role (service_role bypass RLS; RLS tabel memang
// menutup akses klien). target_user_id sengaja TANPA FK — baris
// 'deletion_done' harus bertahan setelah akunnya dihapus.
// Insert gagal -> { ok: false } supaya pemanggil TIDAK menandai
// peringatan sebagai dibuat (fail-closed).
async function insertAdminNotification(
  client: ReturnType<typeof createCleanupClient>,
  user: CleanupUser,
  notif: AdminNotification,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const { error } = await client.from('admin_notifications').insert({
      type: notif.type,
      target_user_id: user.id,
      target_email: user.email,
      title: notif.title,
      body: notif.body,
    });
    if (error) {
      console.error('account-cleanup: gagal menulis notifikasi admin', user.id, error.message);
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (e) {
    console.error('account-cleanup: gagal menulis notifikasi admin', user.id, e);
    return { ok: false, error: String((e as Error).message || e) };
  }
}

// Peringatan lewat bot Telegram bila pengguna memasangkan bot:
// chat dari telegram_chats, token dari bot personal pengguna
// (didekripsi, pola revokeBotWebhook) atau fallback token env
// bersama bila belum memasang bot personal. Best-effort: gagal
// kirim dicatat, tetapi tidak membatalkan peringatan in-app yang
// sudah tertulis — pengguna tetap diperingatkan di aplikasi.
// K2 (gelombang 7): bahasa dari settings key 'lang' memilih satu
// bagian teks 'Indonesia / English'; gagal baca atau belum tersimpan
// = teks utuh dua bahasa.
async function readStoredLang(userId: string) {
  try {
    const { data, error } = await getAdminClient().from('settings')
      .select('value').eq('user_id', userId).eq('key', 'lang').maybeSingle();
    if (error) return null;
    return storedLang((data as { value?: string } | null)?.value);
  } catch {
    return null;
  }
}

async function sendTelegramWarning(user: CleanupUser, notice: string): Promise<boolean> {
  try {
    const client = getAdminClient();
    const { data: chatRow } = await client.from('telegram_chats')
      .select('chat_id').eq('user_id', user.id).maybeSingle();
    if (!chatRow) return false;
    const text = localizeNotice(notice, await readStoredLang(user.id));
    let token = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '';
    const { data: botRow } = await client.from('telegram_bots')
      .select('token_encrypted,token_iv').eq('user_id', user.id).maybeSingle();
    if (botRow) {
      // Bot personal ada: wajib tokennya sendiri, jangan diam-diam
      // memakai bot bersama (pesan dari bot yang salah).
      token = await decryptBotToken(botRow.token_iv, botRow.token_encrypted);
    }
    if (!token) return false;
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatRow.chat_id, text }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      console.error('account-cleanup: gagal kirim peringatan Telegram', user.id, res.status);
      return false;
    }
    return true;
  } catch (e) {
    // Error jaringan Deno memuat URL lengkap berisi token bot: catat nama errornya saja.
    console.error('account-cleanup: gagal kirim peringatan Telegram', user.id, (e as Error)?.name ?? 'Error');
    return false;
  }
}

// --- Klien Supabase (dibuat sekali, sesudah env dicek di handler) ---------
function createCleanupClient() {
  return createClient(Deno.env.get('SUPABASE_URL')!,supabaseSecretKey()!,
    { auth: { persistSession: false, autoRefreshToken: false } });
}
let sb: ReturnType<typeof createCleanupClient>;

function getAdminClient() {
  if (!sb) {
    sb = createCleanupClient();
  }
  return sb;
}

// --- Pengambilan data -------------------------------------------------------
const PAGE_SIZE = 1000;

async function fetchProfiles(): Promise<CleanupUser[]> {
  const client = getAdminClient();
  const out: CleanupUser[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await client
      .from('profiles')
      .select('id,email,role,status,created_at,last_activity_at,deletion_warning_sent_at,suspended_at,suspend_reason,dormant_since,reminder_at,reminder_day,final_warning_at,deletion_claimed_at')
      .order('id').range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`gagal membaca profiles: ${error.message}`);
    const rows = (data ?? []) as CleanupUser[];
    out.push(...rows.map((r) => ({ ...r, last_sign_in_at: null as string | null })));
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return out;
}

async function fetchLastSignIns(): Promise<Map<string, string | null>> {
  const client = getAdminClient();
  const map = new Map<string, string | null>();
  let page = 1;
  for (;;) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: PAGE_SIZE });
    if (error) throw new Error(`gagal membaca daftar auth users: ${error.message}`);
    for (const u of data.users) map.set(u.id, u.last_sign_in_at ?? null);
    if (data.users.length < PAGE_SIZE) break;
    page++;
  }
  return map;
}

// I1 (audit 094): permintaan buka akun yang masih menunggu dibaca sekali
// per run, sebelum klasifikasi. Akun yang ditahan permintaan langsung
// di-skip classifyUser, jadi token bot-nya tidak ikut didekripsi.
// Gagal membaca = run gagal (fail-closed), bukan menganggap tidak ada
// permintaan.
async function fetchPendingRequestUserIds(): Promise<Set<string>> {
  const client = getAdminClient();
  const ids = new Set<string>();
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await client
      .from('unsuspend_requests')
      .select('user_id')
      .eq('status', 'pending')
      .order('user_id').range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`gagal membaca unsuspend_requests: ${error.message}`);
    const rows = (data ?? []) as { user_id: string }[];
    for (const r of rows) ids.add(r.user_id);
    if (rows.length < PAGE_SIZE) return ids;
  }
}

// --- Baca ulang satu pengguna untuk revalidasi (S2) ------------------------
// Tepat sebelum deleteUser: profil segar + last_sign_in_at segar.
// Gagal membaca = THROW, dan pemanggil membatalkan penghapusan
// pengguna itu (fail-closed) — tidak pernah menghapus berdasarkan
// snapshot basi. Profil yang sudah tidak ada mengembalikan null,
// yang juga membatalkan penghapusan.
async function fetchFreshUser(userId: string): Promise<CleanupUser | null> {
  const client = getAdminClient();
  const { data: profile, error: profileErr } = await client
    .from('profiles')
    .select('id,email,role,status,created_at,last_activity_at,deletion_warning_sent_at,suspended_at,suspend_reason,dormant_since,reminder_at,reminder_day,final_warning_at,deletion_claimed_at')
    .eq('id', userId)
    .maybeSingle();
  if (profileErr) throw new Error(`gagal membaca ulang profil: ${profileErr.message}`);
  if (!profile) return null;
  const { data: authData, error: authErr } = await client.auth.admin.getUserById(userId);
  if (authErr) throw new Error(`gagal membaca ulang auth user: ${authErr.message}`);
  if (!authData?.user) throw new Error('auth user tidak ditemukan saat revalidasi');
  // SQL memeriksa ulang permintaan di bawah kunci profil ketika mengklaim.
  const {data: request, error: requestErr} = await client.from('unsuspend_requests')
    .select('user_id').eq('user_id',userId).eq('status','pending').limit(1).maybeSingle();
  if (requestErr) throw requestErr;
  return {
    ...(profile as CleanupUser),
    pending: Boolean(request),
    last_sign_in_at: authData.user.last_sign_in_at ?? null,
  };
}

// --- Token bot personal: tangkap sebelum, cabut sesudah (S2) ---------------
// Baris telegram_bots ikut ON DELETE CASCADE, jadi token harus
// ditangkap (baca + dekripsi, tanpa efek samping) SEBELUM deleteUser.
// Pencabutan webhook dilakukan SESUDAH penghapusan sukses: bila
// revalidasi membatalkan, bot pengguna yang ternyata masih aktif
// tidak ikut rusak. Best-effort di kedua tahap.
async function captureBotToken(userId: string): Promise<string | null> {
  try {
    const { data: botRow } = await getAdminClient().from('telegram_bots')
      .select('token_encrypted,token_iv').eq('user_id', userId).maybeSingle();
    if (!botRow) return null;
    return await decryptBotToken(botRow.token_iv, botRow.token_encrypted);
  } catch (e) {
    console.error('account-cleanup: gagal menangkap token bot', userId, e);
    return null;
  }
}

async function revokeBotWebhook(userId: string, token: string | null): Promise<void> {
  if (!token) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/deleteWebhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ drop_pending_updates: true }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) {
    console.error('account-cleanup: gagal mencabut webhook bot', userId, (e as Error)?.name ?? 'Error');
  }
}

// --- Handler ----------------------------------------------------------------
// Gelombang 2: berkas foto struk di bucket privat TIDAK ikut cascade
// saat akun dihapus (hanya baris metadata). Path-nya ditangkap
// (baca saja) SEBELUM deleteUser, berkasnya dihapus SESUDAH
// penghapusan sukses — pembatalan revalidasi (S2) tidak boleh
// menghilangkan berkas pengguna yang masih hidup. Best-effort:
// kegagalan tidak menggagalkan penghapusan akun, tapi dicatat.
async function listReceiptPaths(client: any, userId: string): Promise<string[]> {
  const paths: string[] = [];
  for (let from=0; ; from+=PAGE_SIZE) {
    const { data, error } = await client.from('transaction_attachments')
      .select('storage_path').eq('user_id',userId).order('id').range(from,from+PAGE_SIZE-1);
    if (error || !data) throw new Error('receipt list failed');
    paths.push(...data.map((r: any) => r.storage_path).filter(Boolean));
    if (data.length < PAGE_SIZE) return paths;
  }
}

async function removeReceiptFiles(client: any, paths: string[]): Promise<void> {
  try {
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
  const serviceRoleKey = supabaseSecretKey();
  const cronSecret = Deno.env.get('CRON_SECRET') ?? '';
  if (!supabaseUrl || !serviceRoleKey) {
    console.error('account-cleanup: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi');
    return jsonResponse(req, { error: 'Fungsi account-cleanup belum dikonfigurasi.' }, 500);
  }
  if (!cronSecret) {
    console.error('account-cleanup: CRON_SECRET belum dikonfigurasi');
    return jsonResponse(req, { error: 'Fungsi account-cleanup belum dikonfigurasi.' }, 500);
  }
  if (!await safeEqual(req.headers.get('x-cron-secret') ?? '', cronSecret)) {
    return jsonResponse(req, { error: 'forbidden' }, 403);
  }

  const runId = await logJobRunStart('account-cleanup', 'cron');
  const now = new Date();
  const errors: string[] = [];
  let warned = 0;
  let telegramWarned = 0;
  let deleted = 0;
  let revalidationCancelled = 0;
  let notificationsSent = 0;
  let skipped = 0;

  try {
    const profiles = await fetchProfiles();
    const signIns = await fetchLastSignIns();
    const pendingIds = await fetchPendingRequestUserIds();
    const users: CleanupUser[] = profiles.map((p) => ({
      ...p,
      last_sign_in_at: signIns.get(p.id) ?? null,
      pending: pendingIds.has(p.id),
    }));
    const preview = req.headers.get('x-dry-run') === 'true' ||
      Deno.env.get('DORMANCY_ENABLED') !== 'true';
    const counts: Record<string,number> = {};
    for (const user of users) {
      const { action, days } = classifyUser(user, now);
      if (action === 'skip') { skipped++; continue; }
      try {
        const advance = () => getAdminClient().rpc('advance_dormancy', {
          p_user:user.id, p_day:days, p_action:action, p_preview:preview,
        });
        if (preview || action !== 'delete') {
          const {data, error} = await advance();
          if (error) throw error;
          if (!data) { skipped++; continue; }
          counts[action]=(counts[action] || 0)+1;
          if (!preview) {
            notificationsSent++;
            if (action==='warn') warned++;
            if (await sendTelegramWarning(user,String(data))) telegramWarned++;
          }
          continue;
        }
          // Teks notifikasi memakai aktivitas nyata. Untuk akun suspended,
          // lastChangeAt(user) mengembalikan dormant_since, yang bisa
          // dimajukan ke hari ke-20 oleh D1-sisa (audit 094, review L1).
          // last_activity_at dibekukan trigger dormancy_transition selama
          // suspend, jadi nilai di bawah adalah aktivitas terakhir sebenarnya.
          const lastChange = lastChangeAt({ ...user, status: 'active' });
          if (!lastChange) { skipped++; continue; } // tidak mungkin, jaga-jaga
          // user.email sudah ada di memori (dibaca SEBELUM penghapusan)
          // dan dipakai deletionNotification — setelah deleteUser,
          // alamat ini sudah tidak ada di database.
          // Tangkap token bot + path struk dulu (baca saja, tanpa efek
          // samping) karena barisnya ikut cascade; pembersihannya
          // sesudah deleteUser sukses (lihat captureBotToken).
          const botToken = await captureBotToken(user.id);
          const receiptPaths = await listReceiptPaths(getAdminClient(), user.id);
          // REVALIDASI (S2) tepat sebelum deleteUser: baca ulang profil
          const fresh = await fetchFreshUser(user.id);
          if (!fresh || classifyUser(fresh,new Date()).action!=='delete' ||
              fresh.suspended_at !== user.suspended_at || fresh.final_warning_at !== user.final_warning_at) {
            revalidationCancelled++; skipped++; continue;
          }
          const {data: claim, error: claimError} = await advance();
          if (claimError) throw claimError;
          if (claim !== 'claimed') { revalidationCancelled++; skipped++; continue; }
          const { error: deleteErr } = await getAdminClient().auth.admin.deleteUser(user.id);
          if (deleteErr) {
            // Idempotent: user sudah tidak ada (mis. dihapus admin manual
            // di antara pembacaan daftar dan penghapusan) -> lewati saja.
            if (/not found|user not found|no user/i.test(deleteErr.message)) {
              skipped++;
              continue;
            }
            errors.push(`hapus ${user.id}: ${deleteErr.message}`);
            continue;
          }
          deleted++;
          // Pembersihan sesudah hapus sukses (best-effort): cabut webhook
          // bot personal + hapus berkas struk dari path yang ditangkap.
          await revokeBotWebhook(user.id, botToken);
          await removeReceiptFiles(getAdminClient(), receiptPaths);
          // Notifikasi konfirmasi adalah pemberitahuan; kegagalannya
          // dicatat tetapi TIDAK membatalkan penghapusan yang sudah
          // terjadi. target_user_id tanpa FK — baris ini bertahan
          // sebagai bukti meski akun sudah terhapus.
          const made = await insertAdminNotification(
            getAdminClient(), user,
            deletionNotification(user, lastChange),
          );
          if (made.ok) notificationsSent++;
          else errors.push(`konfirmasi-hapus ${user.id}: ${made.error ?? 'gagal-tulis-notifikasi'}`);
      } catch (e) {
        errors.push(user.id + ': ' + String((e as Error).message || e));
      }
    }
    const status = errors.length > 0 ? 'error' : 'ok';
    await logJobRunFinish(runId, status, { created: deleted, notified: notificationsSent, skipped },
      errors.length > 0 ? errors.join(' | ').slice(0, 500) : undefined);
    return jsonResponse(req, {
      success: true,
      job: 'account-cleanup',
      timezone: APP_TIMEZONE,
      preview, counts, warned,
      telegram_warned: telegramWarned,
      deleted,
      revalidation_cancelled: revalidationCancelled,
      skipped,
      notifications_sent: notificationsSent,
      errors,
      run_id: runId,
    });
  } catch (e) {
    const msg = String((e as Error).message || e);
    await logJobRunFinish(runId, 'error', { created: deleted, notified: notificationsSent, skipped }, msg.slice(0, 500));
    console.error('account-cleanup', e);
    return jsonResponse(req, { error: msg }, 500);
  }
});
