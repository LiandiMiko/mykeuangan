import { formatEdgeErrorAlert, type EdgeErrorAlert } from '../_shared/edge-error-log.ts';
import {
  Any, CRON_SECRET, CG_KEY, sb, esc, rp, today, safeEqual, fetchAll,
  isActiveUser, syncPeriod, send, TZ,
  clearBotTokenCache,
} from './core.ts';
import { runReminders, sendReminderTest } from './reminders-bot.ts';
import {
  FX_KEEP_DAYS, FX_SECOND_SOURCE, compareFxWithPrevious, crossCheckFx, fxCandidateDates, fxPreviousSince,
  fxSecondSourceUrl, fxSourceUrls, parseFxPayload, parseSecondSourcePayload,
} from './fx-rates.ts';
import type { FxRow } from './fx-rates.ts';

// --- CORS fail-closed (Gelombang 3.3, S14) ---------------------------------
// ALLOWED_ORIGIN wajib diisi (daftar origin dipisah koma, tanpa trailing
// slash). '*' di daftar DITOLAK — bukan wildcard. Origin request yang
// tidak ada di daftar TIDAK mendapat header Access-Control-Allow-Origin
// sama sekali (browser menolak). Request tanpa header Origin (cron /
// server-to-server) memakai origin pertama yang dikonfigurasi, atau
// default aman https://liandimiko.github.io bila env kosong.
// Pengecualian eksplisit & terdokumentasi: WebView native aplikasi
// (Capacitor) berjalan dari https://localhost / capacitor://localhost /
// http://localhost — origin-origin ini selalu diizinkan.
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

export function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = resolveAllowedOrigin(req);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
  if (origin) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

export const json = (req: Request, obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...buildCorsHeaders(req), 'content-type': 'application/json' } });

const CRYPTO_MAP: Record<string, string> = {
  BTC: 'bitcoin', ETH: 'ethereum', ONDO: 'ondo-finance', TAO: 'bittensor', SOL: 'solana', ADA: 'cardano',
  DOT: 'polkadot', MATIC: 'matic-network', POL: 'polygon-ecosystem-token', USDT: 'tether', USDC: 'usd-coin', BNB: 'binancecoin', XRP: 'ripple',
  DOGE: 'dogecoin', AVAX: 'avalanche-2', LINK: 'chainlink', PEPE: 'pepe', SHIB: 'shiba-inu', ARB: 'arbitrum', OP: 'optimism',
  SUI: 'sui', TON: 'the-open-network', LTC: 'litecoin', BCH: 'bitcoin-cash', NEAR: 'near', APT: 'aptos', RENDER: 'render-token',
  PAXG: 'pax-gold', TRX: 'tron', XLM: 'stellar', UNI: 'uniswap', AAVE: 'aave', ATOM: 'cosmos', FIL: 'filecoin',
  ICP: 'internet-computer', ETC: 'ethereum-classic', HBAR: 'hedera-hashgraph', VET: 'vechain', ALGO: 'algorand',
  INJ: 'injective-protocol', SEI: 'sei-network', TIA: 'celestia', STX: 'blockstack', WIF: 'dogwifcoin',
  BONK: 'bonk', FLOKI: 'floki', FET: 'fetch-ai', ENA: 'ethena', KAS: 'kaspa', BGB: 'bitget-token',
  OKB: 'okb', CRO: 'crypto-com-chain', MNT: 'mantle', WBTC: 'wrapped-bitcoin', XAUT: 'tether-gold',
  HYPE: 'hyperliquid', PI: 'pi-network',
};

async function chatsOf(uid?: string): Promise<{ chat_id: number; user_id: string }[]> {
  let q = sb.from('telegram_chats').select('chat_id,user_id');
  if (uid) q = q.eq('user_id', uid);
  const { data, error } = await q;
  if (error) throw error;
  return data ?? [];
}

async function getActiveUserIds(): Promise<Set<string>> {
  const { data, error } = await sb.from('profiles').select('id').eq('status', 'active');
  if (error) throw error;
  return new Set((data ?? []).map((p: { id: string }) => p.id));
}

// Versi currency-api yang di-pin (Gelombang 3.3, S14) — diverifikasi dari
// registry npm pada 2026-11-28: latest stabil = 2026.11.27. JANGAN pakai
// @latest: build/deploy di tanggal berbeda bisa menarik versi berbeda.
// Versi ini juga ditulis ke ~/workspace/wave3-currency-api-version.txt
// supaya web/supabase-portfolio.js memakai versi yang IDENTIK.
export const CURRENCY_API_VERSION = '2026.11.27';

export async function fetchCoinGeckoSimple(ids: string[], useKey: boolean): Promise<Record<string, { idr?: number; usd?: number }> | null> {
  // S14: kunci CoinGecko dikirim sebagai HEADER x-cg-demo-api-key (cara
  // auth yang didokumentasikan CoinGecko) — JANGAN PERNAH di query string,
  // karena URL tercatat di log/proxy dan membocorkan kunci.
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(',')}&vs_currencies=idr,usd`;
  const headers: Record<string, string> = {};
  if (useKey && CG_KEY) headers['x-cg-demo-api-key'] = CG_KEY;
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
  if (useKey && CG_KEY && (r.status === 401 || r.status === 403)) return fetchCoinGeckoSimple(ids, false);
  if (!r.ok) return null;
  return await r.json();
}

export async function fetchCurrencyApiIdr(): Promise<Record<string, number> | null> {
  const urls = [
    `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${CURRENCY_API_VERSION}/v1/currencies/idr.min.json`,
    'https://latest.currency-api.pages.dev/v1/currencies/idr.min.json',
  ];
  for (const url of urls) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) continue;
      const j = await r.json();
      if (j?.idr && typeof j.idr === 'object') return j.idr as Record<string, number>;
    } catch { /* try next mirror */ }
  }
  return null;
}

async function fetchBinanceUsdt(sym: string): Promise<number> {
  try {
    const r = await fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${encodeURIComponent(sym + 'USDT')}`, {
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) return 0;
    const j = await r.json();
    return Number(j?.price) || 0;
  } catch {
    return 0;
  }
}

async function fetchPricesIDR(symbols: string[]): Promise<Record<string, number>> {
  const reqSyms = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))];
  const wanted = reqSyms.filter((s) => CRYPTO_MAP[s]);
  const ids = [...new Set([...wanted.map((s) => CRYPTO_MAP[s]), 'tether', 'pax-gold'])];
  const out: Record<string, number> = {};
  let hasProvider = false;

  try {
    const cg = await fetchCoinGeckoSimple(ids, true);
    if (cg) {
      hasProvider = true;
      const usdIdr = Number(cg.tether?.idr) || 0;
      if (usdIdr > 0) out.USD = usdIdr;
      for (const s of [...wanted, 'PAXG']) {
        const d = cg[CRYPTO_MAP[s]];
        if (d?.idr) out[s] = Number(d.idr);
        else if (d?.usd && usdIdr > 0) out[s] = Math.round(Number(d.usd) * usdIdr);
      }
    }
  } catch { /* fallback below */ }

  const needFallback = !out.USD || !out.XAU || reqSyms.some((s) => !out[s]);
  if (needFallback) {
    const idrRates = await fetchCurrencyApiIdr();
    if (idrRates) {
      hasProvider = true;
      const rateToIdr = (code: string) => (Number(idrRates[code]) > 0 ? 1 / Number(idrRates[code]) : 0);
      if (!out.USD) { const u = rateToIdr('usd'); if (u > 0) out.USD = Math.round(u); }
      if (!out.XAU) { const g = rateToIdr('xau'); if (g > 0) out.XAU = g; }
      if (!out.PAXG) { const p = rateToIdr('paxg'); if (p > 0) out.PAXG = p; }
      for (const s of reqSyms) {
        if (!out[s]) { const v = rateToIdr(s.toLowerCase()); if (v > 0) out[s] = v; }
      }
    }
  }

  const missingSyms = reqSyms.filter((s) => s !== 'XAU' && s !== 'USD' && !out[s]).slice(0, 8);
  if (missingSyms.length > 0 && out.USD > 0) {
    const settled = await Promise.allSettled(missingSyms.map(async (s) => [s, await fetchBinanceUsdt(s)] as const));
    for (const res of settled) {
      if (res.status === 'fulfilled' && res.value[1] > 0) {
        hasProvider = true;
        out[res.value[0]] = Math.round(res.value[1] * out.USD);
      }
    }
  }

  if (!hasProvider) throw new Error('Layanan harga pasar tidak dapat dijangkau sementara. Coba lagi.');
  return out;
}

async function savePortfolioSnapshot(uid: string) {
  const assets = await fetchAll('assets', 'type,value', uid, ['id']);
  let total = 0, crypto = 0, cash = 0, other = 0;
  for (const a of assets) {
    const v = Number(a.value) || 0;
    total += v;
    const t = String(a.type || 'Other').toLowerCase();
    if (t === 'crypto') crypto += v; else if (t === 'cash') cash += v; else other += v;
  }
  const { error } = await sb.from('portfolio_snapshots').upsert(
    { user_id: uid, tanggal: today(), total_value: total, crypto_value: crypto, cash_value: cash, other_value: other },
    { onConflict: 'user_id,tanggal' },
  );
  if (error) throw error;
  return total;
}

async function updateAssetGroup(rows: Any[], uid: string, unitRate: number, symKey: string, missing: Set<string>): Promise<number> {
  let count = 0;
  for (const row of rows) {
    if (!unitRate) { missing.add(symKey); continue; }
    const { error } = await sb.from('assets').update({ value: Math.round(Number(row.quantity || 0) * unitRate) }).eq('id', row.id).eq('user_id', uid);
    if (error) throw error;
    count++;
  }
  return count;
}

async function refreshPrices(uid: string) {
  const assets = await fetchAll('assets', 'id,type,symbol,quantity', uid, ['id']);
  const cryptos = assets.filter((a) => String(a.type).toLowerCase() === 'crypto' && a.symbol && Number(a.quantity) > 0);
  const golds = assets.filter((a) => String(a.type).toLowerCase() === 'emas' && Number(a.quantity) > 0);
  const usds = assets.filter((a) => String(a.type).toLowerCase() === 'usd' && Number(a.quantity) > 0);
  if (cryptos.length === 0 && golds.length === 0 && usds.length === 0) return { updated: 0, missing: [] as string[] };

  const prices = await fetchPricesIDR([...cryptos.map((a) => String(a.symbol)), ...(golds.length ? ['XAU', 'PAXG'] : [])]);
  let updated = 0;
  const missing = new Set<string>();
  for (const a of cryptos) {
    const sym = String(a.symbol).toUpperCase();
    updated += await updateAssetGroup([a], uid, prices[sym] || 0, sym, missing);
  }
  const goldOz = prices.XAU || prices.PAXG || 0;
  updated += await updateAssetGroup(golds, uid, goldOz ? goldOz / 31.1034768 : 0, 'XAU', missing);
  updated += await updateAssetGroup(usds, uid, prices.USD || 0, 'USD', missing);
  if (updated > 0) await savePortfolioSnapshot(uid);
  return { updated, missing: [...missing] };
}

// T9 (Gelombang 2.3): batas transaksi recurring yang boleh dibuat dalam
// satu run. Tanpa batas, satu pemanggilan cron memproses SEMUA baris
// jatuh tempo untuk SEMUA pengguna — bila bot lama tidak jalan (atau ada
// lonjakan baris jatuh tempo), satu run bisa membanjiri database dan
// notifikasi. 200 transaksi per run sudah jauh di atas kebutuhan harian
// normal, dan sisa baris TIDAK diklaim (last_run tidak diubah) sehingga
// diambil oleh run hari berikutnya.
const MAX_RECURRING_CREATED_PER_RUN = 200;

class RecurringPartialRun extends Error {
  counts: JobRunCounts;
  constructor(failed: number, counts: JobRunCounts) {
    super(`Recurring: ${failed} belum dikonfirmasi; ${counts.created} sudah disimpan.`);
    this.counts = counts;
  }
}

async function runRecurring() {
  const t = today();
  // PostgreSQL owns due dates and Asia/Jakarta cutover; no browser/bot
  // recalculation of frequency or unbounded table walk at the edge.
  const { data, error } = await sb.rpc('list_due_recurring_occurrences', {
    p_limit: MAX_RECURRING_CREATED_PER_RUN + 1
  });
  if (error) throw error;
  const byUser = new Map<string, string[]>();
  let created = 0;
  let skipped = 0;
  let failed = 0;
  const failedRules = new Set<string>();
  for (const r of data ?? []) {
    if (created >= MAX_RECURRING_CREATED_PER_RUN) { skipped++; continue; }
    // Do not advance last_run past a failed earlier occurrence of the
    // same rule. Apply successful, independent rules and surface failures.
    if (failedRules.has(r.rule_id)) { skipped++; continue; }
    const result = await sb.rpc('post_recurring_occurrence_v2', {
      p_rule_id: r.rule_id, p_occurrence_date: r.due_date, p_post_date: t, p_wallet_id: null
    });
    if (result.error) {
      console.error('recurring occurrence', result.error.code || 'unknown');
      failedRules.add(r.rule_id);
      failed++;
      continue;
    }
    if (!result.data?.created) continue;
    created++;
    try { await syncPeriod(r.user_id, t); }
    catch { console.error('recurring period refresh failed after commit'); }
    byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), `• ${esc(r.kategori)}: ${rp(Number(r.nominal))}`]);
  }
  for (const [uid, lines] of byUser) {
    for (const ch of await chatsOf(uid)) await send(ch.chat_id, `🔄 <b>Recurring hari ini</b>\n\n${lines.length} transaksi:\n\n${lines.join('\n')}`);
  }
  if (failed) throw new RecurringPartialRun(failed, { created, skipped, notified: byUser.size });
  return { created, skipped, notified: byUser.size };
}

// Langkah 6 Catat Cepat (F2): pengingat lama 'daily' (streak
// 21:00) dan 'weekly' (laporan Minggu 20:00) dulu dikirim ke
// SEMUA chat terhubung tanpa opt-in. Itu bertabrakan dengan
// pagar pengingat opt-in (bawaan mati, anti-spam, mudah
// dimatikan): mematikan semua pengingat harus benar-benar
// menghentikan pesan terjadwal. Keduanya kini alias tergerbangi
// ke runReminders yang sama (opt-in per jenis + jam pilihan +
// penanda anti-dobel), jadi jadwal pg_cron lama yang belum
// diganti pun tidak lagi mengirim ke pengguna yang tidak
// menyalakan pengingat. Jadwal baru: job 'reminders' tiap jam
// (supabase/schedule.sql); daily/weekly boleh di-unschedule.
async function dailyReminder() {
  const r = await runReminders(new Date(), ['nudge']);
  return { sent: r.sent, skipped: r.skipped, errors: r.errors };
}

async function weeklyReport() {
  const r = await runReminders(new Date(), ['weekly']);
  return { sent: r.sent, skipped: r.skipped, errors: r.errors };
}

async function remindersJob() {
  const r = await runReminders(new Date());
  return { sent: r.sent, skipped: r.skipped, candidates: r.candidates, errors: r.errors };
}

async function snapshotAll() {
  const activeIds = await getActiveUserIds();
  const { data } = await sb.from('assets').select('user_id');
  const users = [...new Set((data ?? []).map((r: Any) => r.user_id as string))].filter((uid) => activeIds.has(uid));
  let done = 0;
  for (const uid of users) {
    try { await refreshPrices(uid); } catch (e) { console.error('refreshPrices', e); }
    try { await savePortfolioSnapshot(uid); done++; } catch (e) { console.error('snapshot', e); }
  }
  return { users: done };
}

// --- Watchdog cron (v3.28, migrasi 20261227130100) -------------------------
// Dipanggil pg_cron tiap jam (job 'cron_watchdog', hanya jalur x-cron-secret).
// cron_watchdog_claim_alerts() menilai cron_job_runs dan mengklaim baris
// anti-dobel per job per alasan per hari WIB; hanya klaim baru yang kembali.
// Pesan dikirim ke chat Telegram admin aktif yang sudah pairing lewat send()
// (bot personal admin bila ada). Bila tidak ada pesan yang pasti terkirim dan
// tidak ada kiriman yang nasibnya tak diketahui (timeout), klaim dilepas
// supaya run berikutnya mencoba lagi. RPC belum terpasang = error tercatat,
// tidak ada pesan (gagal tertutup, bukan spam).
export type CronAlert = {
  job: string;
  period_key: string;
  reason: 'stale' | 'failed';
  threshold: string | null;
  last_ok_at: string | null;
  last_status: string | null;
  last_error: string | null;
};

function thresholdHours(threshold: string | null): number | null {
  const m = /^(\d+):\d{2}:\d{2}$/.exec(String(threshold ?? ''));
  return m ? Number(m[1]) : null;
}

function formatWib(iso: string | null): string {
  if (!iso) return 'belum pernah';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'tidak diketahui';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(d) + ' WIB';
}

export function formatCronAlert(alerts: CronAlert[]): string {
  const lines = alerts.map((a) => {
    const hours = thresholdHours(a.threshold);
    // last_error (cron_job_runs.error, dipotong) ikut ke chat admin. Pesan error
    // job TIDAK BOLEH memuat email, user id, atau isi data pengguna; tulis
    // konteks umum saja (mis. 'recurring partial') saat melempar error job.
    const head = a.reason === 'failed'
      ? `run terakhir gagal${a.last_error ? ` (${esc(String(a.last_error).slice(0, 200))})` : ''}`
      : `tidak ada run sukses dalam ${hours ?? '?'} jam`;
    return `• <b>${esc(a.job)}</b>: ${head}. Sukses terakhir: ${esc(formatWib(a.last_ok_at))}.`;
  });
  return [
    '⚠️ <b>Cron MyKeuGuech bermasalah</b>',
    ...lines,
    '',
    'Cek Admin → Kesehatan Cron dan log Edge Function. Pesan ini paling banyak sekali per job per hari.',
  ].join('\n');
}

async function releaseCronAlerts(alerts: CronAlert[]): Promise<void> {
  for (const a of alerts) {
    const { error } = await sb.from('cron_alert_deliveries').delete().eq('job', a.job).eq('period_key', a.period_key);
    if (error) console.error('cron_alert_deliveries release', error.message);
  }
}

// Klaim Edge terpisah supaya gangguan pada salah satu alarm tidak
// menghentikan pemeriksaan yang lain. Hanya kirim ke chat pribadi admin.
async function sendEdgeAlerts() {
  const { data, error } = await sb.rpc('edge_errors_claim_alerts', {});
  if (error) throw new Error('edge_errors_claim_alerts gagal');
  const alerts = (Array.isArray(data) ? data : []) as EdgeErrorAlert[];
  if (!alerts.length) return { alerts: 0, sent: 0, skipped: 0 };
  return deliverAdminAlerts(alerts.length, formatEdgeErrorAlert(alerts), async () => {
    await Promise.all(alerts.map(async (a) => {
      const release = await sb.from('edge_error_alerts').delete().eq('fn', a.fn).eq('period_key', a.period_key);
      if (release.error) throw new Error('gagal melepas klaim alarm Edge');
    }));
  });
}

async function deliverAdminAlerts(count: number, text: string, release: () => Promise<void>) {
  let sent = 0;
  let unknown = 0;
  let skipped = 0;
  try {
    const admins = await sb.from('profiles').select('id').eq('role', 'admin').eq('status', 'active');
    if (admins.error || !admins.data?.length) throw new Error('admin aktif tidak tersedia');
    const ids = new Set(admins.data.map((a: Any) => String(a.id)));
    const chats = await sb.from('telegram_chats').select('chat_id,user_id').in('user_id', [...ids]);
    if (chats.error) throw new Error('chat admin tidak tersedia');
    const seen = new Set<number>();
    for (const row of chats.data ?? []) {
      const chat = Number(row.chat_id);
      if (!ids.has(String(row.user_id)) || !Number.isSafeInteger(chat) || chat <= 0 || seen.has(chat)) continue;
      seen.add(chat);
      try {
        if (await send(chat, text)) sent++;
        else skipped++;
      } catch {
        // Timeout bisa terjadi sesudah Telegram menerima pesan.
        unknown++;
        skipped++;
      }
    }
    if (!sent && !unknown) throw new Error('alarm admin tidak terkirim');
    return { alerts: count, sent, skipped };
  } finally {
    if (!sent && !unknown) await release();
  }
}

async function cronWatchdog() {
  const [cron, edge] = await Promise.allSettled([sendCronAlerts(), sendEdgeAlerts()]);
  if (cron.status === 'rejected') throw cron.reason;
  if (edge.status === 'rejected') throw edge.reason;
  return {
    alerts: cron.value.alerts + edge.value.alerts,
    sent: cron.value.sent + edge.value.sent,
    skipped: cron.value.skipped + edge.value.skipped,
  };
}

async function sendCronAlerts() {
  const { data, error } = await sb.rpc('cron_watchdog_claim_alerts', {});
  if (error) throw new Error(`cron_watchdog_claim_alerts: ${error.message}`);
  const alerts = (Array.isArray(data) ? data : []) as CronAlert[];
  if (!alerts.length) return { alerts: 0, sent: 0, skipped: 0 };

  return deliverAdminAlerts(alerts.length, formatCronAlert(alerts), () => releaseCronAlerts(alerts));
}

// --- Kurs valas harian (v3.40, migrasi 20261230130000) ----------------------
// Dipanggil pg_cron sekali sehari (job 'fx_rates', hanya jalur
// x-cron-secret). Mengambil payload currency-api bertanggal (hari ini,
// lalu kemarin), memvalidasi SEMUA mata uang lewat parseFxPayload, lalu
// menulis satu upsert ke fx_rates_daily. Sumber tidak tersedia atau
// satu nilai saja aneh = job error tanpa menulis apa pun (tercatat di
// cron_job_runs, dipantau watchdog). Respons HTTP gagal dari satu
// mirror/tanggal dilewati; payload yang terbaca tapi tidak lolos
// validasi TIDAK dilewati ke mirror lain (tidak memilih-milih data).
// Hasil job hanya usulan: tidak ada kurs pengguna atau transaksi yang
// ditulis di sini.
//
// G8: sebelum upsert, kurs dibandingkan dengan sumber kedua independen
// (ECB lewat Frankfurter, toleransi 2%). Beda lebih besar = run error
// tanpa tulis. Sumber kedua tidak tersedia (HTTP gagal, payload aneh,
// data terlalu lama) = run tetap jalan dengan fx_check 'unavailable' dan
// peringatan di hasil job; sumber pertama tetap dijaga rentang dan
// pembanding hari-ke-hari di atas.
type FxSecondCheck =
  | { status: 'ok'; compared: number; skipped: string[] }
  | { status: 'unavailable'; warning: string };

async function fxSecondOpinion(rows: FxRow[], date: string): Promise<FxSecondCheck> {
  const url = fxSecondSourceUrl(date);
  if (!url) return { status: 'unavailable', warning: `${FX_SECOND_SOURCE}: tanggal tidak valid` };
  let payload: unknown;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) return { status: 'unavailable', warning: `${FX_SECOND_SOURCE}: HTTP ${r.status}` };
    payload = await r.json();
  } catch {
    return { status: 'unavailable', warning: `${FX_SECOND_SOURCE}: fetch gagal` };
  }
  const second = parseSecondSourcePayload(payload, { expectedDate: date });
  if (!second.ok) return { status: 'unavailable', warning: `${FX_SECOND_SOURCE}: ${second.error}` };
  const cross = crossCheckFx(rows, second);
  if (!cross.ok) throw new Error(`fx_rates: ${cross.error}`);
  if (!cross.compared.length) return { status: 'unavailable', warning: `${FX_SECOND_SOURCE}: tidak ada mata uang yang bisa dibandingkan` };
  return { status: 'ok', compared: cross.compared.length, skipped: cross.skipped };
}

async function fxRatesDaily() {
  const todayIso = today();
  const fetchedAt = new Date().toISOString();
  let lastFetchError = 'tidak ada URL';
  for (const date of fxCandidateDates(todayIso)) {
    for (const url of fxSourceUrls(date)) {
      let payload: unknown;
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
        if (!r.ok) { lastFetchError = `HTTP ${r.status}`; continue; }
        payload = await r.json();
      } catch {
        lastFetchError = 'fetch gagal';
        continue;
      }
      const parsed = parseFxPayload(payload, { todayIso, fetchedAt, expectedDate: date });
      if (!parsed.ok) throw new Error(`fx_rates: ${parsed.error}`);
      // Review L1: pembanding hari-ke-hari. Baca kurs tersimpan terakhir
      // (sebelum tanggal ini, maks 30 hari); gagal baca atau lompatan
      // > 10% = run error tanpa tulis. Alasannya ada di cron_job_runs.
      const since = fxPreviousSince(date) || date;
      const prev = await sb.from('fx_rates_daily')
        .select('currency,rate_idr,rate_date')
        .in('currency', parsed.rows.map((r) => r.currency))
        .lt('rate_date', date)
        .gte('rate_date', since)
        .order('rate_date', { ascending: false })
        .limit(400);
      if (prev.error) throw new Error(`fx_rates baca kurs lama: ${prev.error.message}`);
      const jump = compareFxWithPrevious(parsed.rows, prev.data ?? []);
      if (!jump.ok) throw new Error(`fx_rates: ${jump.error}`);
      const second = await fxSecondOpinion(parsed.rows, date);
      if (second.status === 'unavailable') console.warn('fx_rates sumber kedua', second.warning);
      const { error } = await sb.from('fx_rates_daily').upsert(parsed.rows, { onConflict: 'currency,rate_date' });
      if (error) throw new Error(`fx_rates upsert: ${error.message}`);
      // Retensi sesudah kurs baru tersimpan: gagal purge tetap membuat
      // run error (watchdog mengabarkan), kurs hari ini tidak dibatalkan.
      const cutoff = new Date(Date.parse(todayIso + 'T00:00:00Z') - FX_KEEP_DAYS * 86400000).toISOString().slice(0, 10);
      const purge = await sb.from('fx_rates_daily').delete({ count: 'exact' }).lt('rate_date', cutoff);
      if (purge.error) throw new Error(`fx_rates purge: ${purge.error.message}`);
      return {
        written: parsed.rows.length, rate_date: date, purged: Number(purge.count) || 0,
        fx_check: second.status,
        ...(second.status === 'ok'
          ? { fx_compared: second.compared, fx_skipped: second.skipped }
          : { warning: second.warning }),
      };
    }
  }
  throw new Error(`fx_rates: sumber kurs tidak tersedia (${lastFetchError})`);
}

// --- Pencatatan pemanggilan job (Gelombang 2.3, T9) -----------------------
// Setiap pemanggilan yang lolos autentikasi dicatat di tabel
// `cron_job_runs` (lihat migrasi 20261128010000): satu baris saat job
// mulai (status 'running'), diperbarui saat selesai (status 'ok' /
// 'error' + hitungan created/notified/skipped + pesan error bila gagal).
// Pencatatan TIDAK BOLEH merusak job itu sendiri: semua pemanggilan ke
// tabel log dibungkus try/catch dan gagalnya hanya masuk console.error.
// Bila insert awal gagal, runId null dan job tetap jalan tanpa log.
//
// Sengaja TIDAK mencatat percobaan yang ditolak autentikasi (403):
// pemanggilnya belum teridentifikasi, dan mencatatnya akan membiarkan
// siapa pun membanjiri tabel log hanya dengan mengirim secret salah.
type JobRunCounts = { created?: number; notified?: number; skipped?: number };

async function logJobRunStart(job: string, invokedBy: string): Promise<string | null> {
  try {
    const { data, error } = await sb.from('cron_job_runs').insert({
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
    const { error: updErr } = await sb.from('cron_job_runs').update({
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

// Petakan hasil tiap job ke kolom hitungan cron_job_runs. Job yang tidak
// membuat transaksi / tidak mengirim notifikasi (snapshot, refresh_prices)
// mengembalikan hitungan kosong — angka users/updated-nya tetap ada di
// respons JSON, hanya tidak dipaksakan ke kolom yang bukan maknanya.
function countsFromJobResult(job: string, result: Record<string, unknown>): JobRunCounts {
  if (job === 'recurring') {
    return {
      created: Number(result.created) || 0,
      skipped: Number(result.skipped) || 0,
      notified: Number(result.notified) || 0,
    };
  }
  if (job === 'daily' || job === 'weekly' || job === 'reminders' || job === 'cron_watchdog') {
    return { notified: Number(result.sent) || 0, skipped: Number(result.skipped) || 0 };
  }
  if (job === 'fx_rates') return { created: Number(result.written) || 0 };
  return {};
}

// --- Purge pairing OTP kedaluwarsa (Gelombang 3.3) ------------------------
// Fungsi DB purge_expired_telegram_pairings() (migrasi Gelombang 3) dihapus
// baris telegram_pairings yang kedaluwarsa. Dipanggil sekali di awal
// setiap pemanggilan cron — best-effort: bila fungsi belum ada di DB
// (migrasi belum diterapkan) atau RPC gagal, error hanya masuk log dan
// job tetap jalan. JANGAN biarkan purge merusak job.
async function purgeExpiredPairings(): Promise<void> {
  try {
    const { error } = await sb.rpc('purge_expired_telegram_pairings');
    if (error) console.error('purge_expired_telegram_pairings', error.message);
  } catch (e) {
    console.error('purge_expired_telegram_pairings', e);
  }
}

export async function handleJob(req: Request, job: string, body: Any = {}): Promise<Response> {
  const cron = await safeEqual(req.headers.get('x-cron-secret') ?? '', CRON_SECRET);

  // --- Invalidasi cache token bot (hotfix kecil 6) -------------------------
  // tokenCache hidup di memori isolate telegram-bot (core.ts) — fungsi
  // LAIN (telegram-setup, admin-user-ops) TIDAK BISA memanggil
  // clearBotTokenCache() secara langsung: import ke sana hanya
  // membersihkan Map di isolate pemanggil, bukan di sini. Satu-satunya
  // jalur yang benar adalah panggilan HTTP ke fungsi ini, memakai pola
  // yang sama dengan job cron (header x-cron-secret, tanpa JWT —
  // lihat schedule.sql). HANYA pemanggil server-dengan-secret yang
  // boleh memakai job ini: tidak ada jalur JWT pengguna (berbeda dengan
  // refresh_prices). Sengaja TANPA log cron_job_runs: ini bukan job
  // cron, melainkan invalidasi sinkron saat token dicabut/diganti.
  // Tanpa ini, token bot lama tetap dipakai send()/jobs sampai TTL
  // 60 detik habis — sesudah disconnect, atau sesudah connect_bot
  // mengganti bot lama dengan bot baru (token lama = bot yang salah).
  if (job === 'clear_bot_token_cache') {
    if (!cron) return json(req, { error: 'forbidden' }, 403);
    const targetUid = typeof body?.user_id === 'string' ? body.user_id.trim() : '';
    if (!targetUid) return json(req, { error: 'user_id wajib diisi' }, 400);
    clearBotTokenCache(targetUid);
    return json(req, { cleared: true, user_id: targetUid });
  }

  let uid: string | null = null;
  if (!cron) {
    const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const { data } = token ? await sb.auth.getUser(token) : { data: null };
    uid = data?.user?.id ?? null;
    if (!uid || !['refresh_prices', 'reminder_test'].includes(job) || !await isActiveUser(uid)) return json(req, { error: 'forbidden' }, 403);
  }
  const invokedBy = cron ? 'cron' : 'user';
  const runId = await logJobRunStart(job, invokedBy);
  if (cron) await purgeExpiredPairings();
  try {
    let result: Record<string, unknown>;
    let counts: JobRunCounts = {};
    if (job === 'reminder_test' && uid) {
      // Uji kirim ke bot sendiri dari Pengaturan. success:true
      // mengikuti kontrak invokeEdgeFunction di web.
      const r = await sendReminderTest(uid);
      if (!r.ok) {
        const msg = r.error === 'no_chat'
          ? 'Chat Telegram belum terhubung. Hubungkan bot dan pairing dulu, lalu coba lagi.'
          : r.error === 'send_failed'
            ? 'Telegram menolak pesan uji (bot mungkin diblokir atau chat tidak ditemukan). Periksa botmu, lalu coba lagi.'
            : 'Uji kirim dibatasi 1x per 6 jam supaya tidak spam. Coba lagi nanti.';
        await logJobRunFinish(runId, 'error', {}, r.error || 'reminder_test');
        return json(req, { success: false, error: msg, code: r.error }, 400);
      }
      result = { success: true, sent: 1 };
      counts = { notified: 1 };
    } else if (job === 'refresh_prices' && uid) {
      // S1 (15 Des 2026): klaim slot 1x/5 menit per pengguna secara
      // atomik di Postgres (migrasi 20261215090000) SEBELUM fetch
      // harga apa pun. Jalur cron di bawah tidak dibatasi. RPC
      // gagal (mis. migrasi belum terpasang) = fail-closed 503:
      // jangan diam-diam membuka keran tanpa batas. Web menghormati
      // 429 ini dan tidak jatuh ke refresh langsung di browser.
      const claim = await sb.rpc('claim_refresh_prices_slot', { p_user_id: uid });
      const slot = Array.isArray(claim.data) ? claim.data[0] : claim.data;
      if (claim.error || !slot || typeof slot.allowed !== 'boolean') {
        console.error('claim_refresh_prices_slot', claim.error?.code || 'respons tidak valid');
        await logJobRunFinish(runId, 'error', {}, 'rate_limit_unavailable');
        return json(req, {
          error: 'Pembatas refresh harga sedang tidak tersedia. Coba lagi sebentar lagi.',
          code: 'rate_limit_unavailable',
        }, 503);
      }
      if (!slot.allowed) {
        const retry = Math.min(300, Math.max(1, Number(slot.retry_after_seconds) || 300));
        const waitText = retry >= 60
          ? `${Math.ceil(retry / 60)} menit lagi`
          : `${retry} detik lagi`;
        await logJobRunFinish(runId, 'error', { skipped: 1 }, 'rate_limited');
        return json(req, {
          error: `Harga baru saja diperbarui. Demi kuota bersama, refresh manual dibatasi 1x per 5 menit — coba lagi ${waitText}.`,
          code: 'rate_limited',
          retry_after_seconds: retry,
        }, 429);
      }
      const r = await refreshPrices(uid);
      result = { updated: r.updated, missing: r.missing };
    } else if (job === 'refresh_prices') {
      const activeIds = await getActiveUserIds();
      const { data } = await sb.from('assets').select('user_id');
      const users = [...new Set((data ?? []).map((r: Any) => r.user_id as string))].filter((u) => activeIds.has(u));
      let done = 0;
      for (const u of users) { try { await refreshPrices(u); done++; } catch (e) { console.error('refreshPrices', u, e); } }
      result = { users: done };
    } else {
      const jobs: Record<string, () => Promise<unknown>> = {
        daily: dailyReminder, weekly: weeklyReport, reminders: remindersJob, recurring: runRecurring, snapshot: snapshotAll,
        cron_watchdog: cronWatchdog, fx_rates: fxRatesDaily,
      };
      const fn = jobs[job];
      if (!fn) {
        await logJobRunFinish(runId, 'error', {}, `unknown job: ${job}`);
        return json(req, { error: 'unknown job' }, 400);
      }
      const r = await fn() as Record<string, unknown>;
      result = { ...r };
      counts = countsFromJobResult(job, r);
    }
    await logJobRunFinish(runId, 'ok', counts);
    return json(req, { ...result, ...counts, run_id: runId });
  } catch (e) {
    const msg = String((e as Error).message || e);
    const counts = e instanceof RecurringPartialRun ? e.counts : {};
    await logJobRunFinish(runId, 'error', counts, msg);
    console.error('job', job, e);
    // C4/R2: pemanggil HTTP hanya menerima pesan umum + kode;
    // detail mentah tetap di log server + cron_job_runs.
    return json(req, { error: 'Job gagal dijalankan. Detail ada di log server.', code: 'job_failed', ...counts }, 500);
  }
}
