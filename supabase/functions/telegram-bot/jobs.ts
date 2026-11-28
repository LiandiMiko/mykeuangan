import {
  Any, CRON_SECRET, CG_KEY, sb, esc, rp, today, safeEqual, fetchAll,
  isActiveUser, isFlow, normalizeCatKey, syncPeriod, streak, streakEmoji, send, mainKb,
  clearBotTokenCache,
} from './core.ts';
import { getWallets } from './wallets.ts';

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

async function runRecurring() {
  const t = today();
  const [yearStr, monthStr, dayStr] = t.split('-');
  const day = Number(dayStr);
  const lastDay = new Date(Number(yearStr), Number(monthStr), 0).getDate();
  const q = sb.from('recurring').select('*').eq('active', true);
  const { data, error } = day === lastDay ? await q.gte('day_of_month', day) : await q.eq('day_of_month', day);
  if (error) throw error;
  const activeIds = await getActiveUserIds();
  const byUser = new Map<string, string[]>();
  let created = 0;
  let skipped = 0;
  const defaultWalletCache = new Map<string, string | null>();
  for (const r of data ?? []) {
    if (!activeIds.has(r.user_id)) continue;
    // Batas per-run (T9): begitu `created` mencapai batas, baris jatuh
    // tempo yang tersisa TIDAK diproses dan TIDAK diklaim — pengecekan
    // ini harus terjadi SEBELUM update last_run di bawah, supaya
    // last_run baris yang dilewati tetap lama dan run berikutnya
    // mengambilnya. Baris yang dilewati dihitung sebagai `skipped`.
    if (created >= MAX_RECURRING_CREATED_PER_RUN) { skipped++; continue; }
    const claim = await sb.from('recurring').update({ last_run: t }).eq('id', r.id).or(`last_run.is.null,last_run.neq.${t}`).select('id');
    if (claim.error) throw claim.error;
    if (!claim.data || claim.data.length === 0) continue;
    if (!defaultWalletCache.has(r.user_id)) {
      const ws = await getWallets(r.user_id);
      defaultWalletCache.set(r.user_id, ws[0]?.id ?? null);
    }
    const cleanNote = String(r.keterangan || '').trim();
    const ins = await sb.from('transactions').insert({
      user_id: r.user_id, tanggal: t, tipe: r.tipe, kategori: r.kategori, nominal: r.nominal,
      keterangan: cleanNote ? `${cleanNote} (recurring)` : 'Recurring', source: 'recurring',
      wallet_id: defaultWalletCache.get(r.user_id) ?? null,
    });
    if (ins.error) { await sb.from('recurring').update({ last_run: r.last_run }).eq('id', r.id); console.error('recurring insert', ins.error); continue; }
    await syncPeriod(r.user_id, t);
    created++;
    byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), `• ${esc(r.kategori)}: ${rp(Number(r.nominal))}`]);
  }
  for (const [uid, lines] of byUser) {
    for (const ch of await chatsOf(uid)) await send(ch.chat_id, `🔄 <b>Recurring hari ini</b>\n\n${lines.length} transaksi:\n\n${lines.join('\n')}`);
  }
  return { created, skipped, notified: byUser.size };
}

async function dailyReminder() {
  const end = today();
  const cutoff = new Date(end + 'T00:00:00Z');
  cutoff.setUTCDate(cutoff.getUTCDate() - 366);
  const cutoff366 = cutoff.toISOString().slice(0, 10);
  const activeIds = await getActiveUserIds();
  let sent = 0;
  for (const ch of await chatsOf()) {
    if (!activeIds.has(ch.user_id)) continue;
    const trx = await fetchAll('transactions', 'tanggal,tipe,kategori,nominal', ch.user_id, ['tanggal', 'id'], ['tanggal', cutoff366]);
    const todayTx = trx.filter((x) => String(x.tanggal).slice(0, 10) === end);
    const st = streak(trx);
    const total = todayTx.filter((x) => x.tipe === 'Pengeluaran' && isFlow(x.kategori)).reduce((a, x) => a + Number(x.nominal), 0);
    const msg = todayTx.length === 0
      ? `⏰ <b>Pengingat Malam</b>\n\nBelum ada catatan hari ini.\n🔥 Streak: <b>${st} hari</b> ${streakEmoji(st)}`
      : `✅ <b>Rekap Hari Ini</b>\n\n📝 Transaksi: <b>${todayTx.length}</b> · 💵 Pengeluaran: <b>${rp(total)}</b>\n🔥 Streak: <b>${st} hari</b> ${streakEmoji(st)}`;
    await send(ch.chat_id, msg, mainKb());
    sent++;
  }
  return { sent };
}

async function weeklyReport() {
  const end = today();
  const d = new Date(end + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 7);
  const start = d.toISOString().slice(0, 10);
  const activeIds = await getActiveUserIds();
  let sent = 0;
  for (const ch of await chatsOf()) {
    if (!activeIds.has(ch.user_id)) continue;
    const trx = await fetchAll('transactions', 'tanggal,tipe,kategori,nominal', ch.user_id, ['tanggal', 'id'], ['tanggal', start]);
    const weekTx = trx.filter((x) => { const t = String(x.tanggal).slice(0, 10); return t >= start && t <= end; });
    if (weekTx.length === 0) continue;
    let tIn = 0, tOut = 0;
    const byCat = new Map<string, { label: string; total: number }>();
    for (const x of weekTx) {
      if (!isFlow(x.kategori)) continue;
      const n = Number(x.nominal);
      if (x.tipe === 'Pemasukan') tIn += n;
      else {
        tOut += n;
        const clean = String(x.kategori || '').trim() || 'Lainnya';
        const key = normalizeCatKey(clean);
        const prev = byCat.get(key);
        if (prev) {
          prev.total += n;
          if (prev.label === prev.label.toLowerCase() && clean !== clean.toLowerCase()) prev.label = clean;
        } else {
          byCat.set(key, { label: clean, total: n });
        }
      }
    }
    const top = Array.from(byCat.values()).sort((a, b) => b.total - a.total).slice(0, 5);
    const sel = tIn - tOut;
    const msg = `📊 <b>Laporan Minggu Ini</b> (${start.slice(5)}..${end.slice(5)})\n📥 ${rp(tIn)} · 📤 ${rp(tOut)} · 💵 ${sel >= 0 ? '+' : ''}${rp(sel)}\n` +
      (top.length ? '\n🔝 ' + top.map((it) => `${esc(it.label)} (${rp(it.total)})`).join(', ') : '');
    await send(ch.chat_id, msg, mainKb());
    sent++;
  }
  return { sent };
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
  if (job === 'daily' || job === 'weekly') return { notified: Number(result.sent) || 0 };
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
    if (!uid || job !== 'refresh_prices' || !await isActiveUser(uid)) return json(req, { error: 'forbidden' }, 403);
  }
  const invokedBy = cron ? 'cron' : 'user';
  const runId = await logJobRunStart(job, invokedBy);
  if (cron) await purgeExpiredPairings();
  try {
    let result: Record<string, unknown>;
    let counts: JobRunCounts = {};
    if (job === 'refresh_prices' && uid) {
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
      const jobs: Record<string, () => Promise<unknown>> = { daily: dailyReminder, weekly: weeklyReport, recurring: runRecurring, snapshot: snapshotAll };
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
    await logJobRunFinish(runId, 'error', {}, msg);
    console.error('job', job, e);
    return json(req, { error: msg }, 500);
  }
}
