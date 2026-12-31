import {
  Any, Ctx, Tx, TOKEN, GEMINI_KEY, GEMINI_MODEL, GEMINI_INSIGHT_MODEL, MAX_NOMINAL,
  esc, rp, today, sleep, safeHtml, getCategories, normalizeCatKey, isFlow, loadCore,
  inPeriod, getTemp, setTemp, send, mainKb, isIdrTxBot, FOREIGN_WALLET_MSG, NO_IDR_WALLET_MSG, getSettings, sb,
} from './core.ts';
import { getWallets, matchWalletFromText, explicitForeignWallet, idrWallets } from './wallets.ts';
import { telegramFetch } from '../_shared/telegram-fetch.ts';

// Langkah 3 Catat Cepat (F5): aturan auto-kategori pengguna di bot.
// Aturan tersimpan sebagai JSON di settings per pengguna (key
// 'categoryRules', ditulis aplikasi web) — bot hanya MEMBACA milik
// pengguna itu sendiri. Deterministik, bukan AI: keterangan
// MENGANDUNG kata kunci (case-insensitive, alternatif '|') ->
// kategori tujuan, opsional dompet + pembatas jenis. Urutan daftar
// = prioritas; aturan nonaktif tidak pernah diterapkan. Hasilnya
// hanya mengisi pratinjau konfirmasi (berpenanda, tombol Ubah
// Kategori/Ganti Dompet tetap ada) — bot tidak mencatat sendiri
// tanpa pengguna menekan Simpan.

function parseCategoryRulesSetting(raw: unknown): Any[] {
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed.slice(0, 50) : [];
  } catch (_) {
    return [];
  }
}

function matchCategoryRule(
  description: string,
  tipe: string,
  rules: Any[],
  categories: string[],
): { keyword: string; kategori: string; walletId: string } | null {
  const text = String(description || '').toLowerCase();
  if (!text.trim()) return null;
  for (const raw of Array.isArray(rules) ? rules : []) {
    if (!raw || typeof raw !== 'object') continue;
    if (raw.active === false) continue;
    const ruleTipe = String(raw.tipe || '');
    if (ruleTipe && tipe && ruleTipe !== tipe) continue;
    const kategori = String(raw.kategori || raw.category || '').trim();
    if (!kategori) continue;
    const parts = String(raw.keyword || '').split('|')
      .map((x: string) => x.trim()).filter((x: string) => x.length >= 2);
    const hit = parts.find((kw: string) => text.includes(kw.toLowerCase()));
    if (!hit) continue;
    // Kategori tujuan harus kategori pengguna yang masih ada;
    // bila sudah dihapus, aturan dilewati (bukan mengarang kategori).
    const matched = (categories || []).find(
      (c) => String(c).trim().toLowerCase() === kategori.toLowerCase(),
    );
    if (categories && categories.length && !matched) continue;
    return {
      keyword: hit,
      kategori: matched || kategori,
      walletId: String(raw.walletId || ''),
    };
  }
  return null;
}

// --- Pembatas panggilan Gemini per pengguna (S15 + S2 15 Des 2026) -------
// Kuota per pengguna per jam: OCR/voice 10, parse teks 30, insight 3.
// Sejak S2 hitungannya PERSISTEN di Postgres (tabel
// gemini_quota_usage + RPC atomik consume_gemini_quota, migrasi
// 20261215090100), bukan lagi counter in-memory per instance yang
// kosong tiap restart dan berlipat tiap instance bersamaan.
// Bila kuota habis, pengguna mendapat pesan ramah "coba lagi
// nanti" — Gemini TIDAK dipanggil sama sekali. Bila database/RPC
// gagal (mis. migrasi belum terpasang), perlakukan sebagai kuota
// habis (fail-closed wajar): lebih baik AI istirahat sebentar
// daripada keran biaya terbuka tanpa batas.
export const GEMINI_OCR_LIMIT_PER_HOUR = 10;
export const GEMINI_PARSE_LIMIT_PER_HOUR = 30;
export const GEMINI_INSIGHT_LIMIT_PER_HOUR = 3;
export const GEMINI_QUOTA_WINDOW_MS = 60 * 60 * 1000;
// Maksimal model yang dicoba per satu request (primer + fallback).
// Sebelumnya daftar kandidat bisa tumbuh tanpa batas dari nama model
// yang disebut di pesan error Gemini.
export const GEMINI_MAX_MODEL_CANDIDATES = 4;
export const GEMINI_QUOTA_MESSAGE = '⏳ Kuota AI sudah habis untuk sementara. Coba lagi nanti, ya.';

/** Konsumsi 1 kuota untuk uid+kind secara atomik di Postgres.
 *  true = masih boleh (kuota terpakai), false = kuota habis atau
 *  database tidak bisa memastikan — jangan panggil Gemini. */
export async function consumeGeminiQuota(
  uid: string,
  kind: 'ocr' | 'insight' | 'parse',
): Promise<boolean> {
  const limit = kind === 'ocr'
    ? GEMINI_OCR_LIMIT_PER_HOUR
    : kind === 'parse'
      ? GEMINI_PARSE_LIMIT_PER_HOUR
      : GEMINI_INSIGHT_LIMIT_PER_HOUR;
  try {
    const { data, error } = await sb.rpc('consume_gemini_quota', {
      p_user_id: uid,
      p_kind: kind,
      p_limit: limit,
    });
    if (error) {
      console.error('consume_gemini_quota', error.code || 'rpc_error');
      return false;
    }
    return data === true;
  } catch (e) {
    console.error('consume_gemini_quota', (e as Error)?.name || 'error');
    return false;
  }
}

const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';
const TX_AI_SCHEMA = {
  type: 'object',
  properties: {
    tipe: { type: 'string', enum: ['Pemasukan', 'Pengeluaran'] },
    kategori: { type: 'string' },
    nominal: { type: 'number' },
    keterangan: { type: 'string' },
    tanggal: { type: 'string' },
  },
  required: ['tipe', 'kategori', 'nominal', 'keterangan', 'tanggal'],
};
const GEMINI_FALLBACK_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-4-argon'];

function normalizeBotGeminiModel(modelName: string): string {
  const clean = String(modelName || '').replace(/^models\//i, '').trim();
  if (!clean) return 'gemini-4-hydrogen';
  const lower = clean.toLowerCase();
  if (lower === 'gemini-4-hydrogen' || lower === 'gemini-4-argon' || lower === 'gemini-4-neon' || lower === 'gemini-4-carbon' || lower === 'gemini-3.5-flash-lite') {
    return lower;
  }
  if (/^gemini-(2\.0|2\.5|3\.1)-flash-lite/i.test(clean)) return 'gemini-3.5-flash-lite';
  if (/^gemini-(1\.5|2\.5|3(?:\.1)?)-pro/i.test(clean)) return 'gemini-4-argon';
  if (/^gemini-(1\.5|2\.0|2\.5|3\.[5-8]|3-flash)/i.test(clean)) return 'gemini-4-hydrogen';
  return clean;
}

function extractInteractionText(j: Any): string {
  if (typeof j?.output_text === 'string' && j.output_text.trim()) return j.output_text.trim();
  if (Array.isArray(j?.steps)) {
    const out: string[] = [];
    for (const step of j.steps) {
      if (step?.type !== 'model_output' || !Array.isArray(step.content)) continue;
      for (const part of step.content) {
        if (typeof part?.text === 'string' && (!part.type || part.type === 'text')) out.push(part.text);
      }
    }
    if (out.length) return out.join('').trim();
  }
  const legacy = j?.candidates?.[0]?.content?.parts;
  return Array.isArray(legacy) ? legacy.map((p: Any) => p?.text || '').join('').trim() : '';
}

function toInteractionInput(blocks: Any[]) {
  const out = blocks.map((b) => {
    if (b?.type) return b;
    if (typeof b?.text === 'string') return { type: 'text', text: b.text };
    if (b?.inlineData?.data) {
      const mime = String(b.inlineData.mimeType || 'image/jpeg');
      return { type: mime.startsWith('audio/') ? 'audio' : 'image', data: b.inlineData.data, mime_type: mime };
    }
    return b;
  }).filter(Boolean);
  return out.length === 1 && out[0]?.type === 'text' ? out[0].text : out;
}

export async function callGeminiJson(parts: Any[], responseSchema: Any, systemInstruction?: string): Promise<Any> {
  if (!GEMINI_KEY) throw new Error('GEMINI_API_KEY belum diatur.');
  const raw = await callInteractions(
    GEMINI_MODEL,
    GEMINI_FALLBACK_MODELS,
    toInteractionInput(parts),
    'low',
    systemInstruction,
    responseSchema,
  );
  return JSON.parse(raw);
}

function buildParsedTx(parsed: Any, inc: string[], exp: string[], fallbackNote: string, invalidAmtMsg: string): Tx & { keterangan: string } {
  const nominal = Math.round(Number(parsed?.nominal));
  if (!nominal || nominal <= 0) throw new Error(invalidAmtMsg);
  // S14: hasil parse AI juga tunduk pada batas nominal yang sama.
  if (nominal > MAX_NOMINAL) throw new Error(`Nominal melebihi batas maksimum ${rp(MAX_NOMINAL)}.`);
  const tipe: 'Pemasukan' | 'Pengeluaran' = parsed?.tipe === 'Pemasukan' ? 'Pemasukan' : 'Pengeluaran';
  const cats = tipe === 'Pemasukan' ? inc : exp;
  const rawCat = String(parsed?.kategori || '').trim();
  const matchedCat = cats.find((c) => normalizeCatKey(c) === normalizeCatKey(rawCat));
  const kategori = matchedCat ?? (cats.find((c) => normalizeCatKey(c) === 'lainnya') ?? (rawCat || 'Lainnya'));
  return {
    tipe, kategori, nominal,
    keterangan: String(parsed?.keterangan || fallbackNote),
    tanggal: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed?.tanggal || '')) ? parsed.tanggal : today(),
  };
}

export async function parseWithAI(c: Ctx, text: string): Promise<Tx & { keterangan: string }> {
  const [inc, exp] = await Promise.all([getCategories(c.uid, 'pemasukan'), getCategories(c.uid, 'pengeluaran')]);
  const now = today();
  const prompt = `Ekstrak 1 transaksi keuangan dari kalimat bahasa Indonesia berikut.
ATURAN:
1. "tipe": "Pemasukan" atau "Pengeluaran".
2. "kategori" WAJIB salah satu dari: PEMASUKAN [${inc.join(', ') || 'Lainnya'}], PENGELUARAN [${exp.join(', ') || 'Lainnya'}]. Jika tidak cocok, pilih "Lainnya".
3. "nominal": angka murni IDR (mis. 50rb->50000, 1,5jt->1500000).
4. "keterangan": ringkasan singkat.
5. "tanggal": YYYY-MM-DD (default ${now}).
INPUT USER: ${JSON.stringify(text)}`;
  const sys = 'Kamu adalah parser transaksi keuangan bahasa Indonesia berpresisi tinggi. Kembalikan hanya JSON terstruktur sesuai skema.';
  return buildParsedTx(await callGeminiJson([{ type: 'text', text: prompt }], TX_AI_SCHEMA, sys), inc, exp, 'Via AI', 'Nominal tidak terbaca');
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function parseMediaWithAI(c: Ctx, mimeType: string, base64: string, caption: string): Promise<Tx & { keterangan: string }> {
  const [inc, exp] = await Promise.all([getCategories(c.uid, 'pemasukan'), getCategories(c.uid, 'pengeluaran')]);
  const prompt = `Ekstrak 1 transaksi dari foto struk/bukti transfer atau voice note bahasa Indonesia.
ATURAN:
1. "tipe": "Pemasukan" atau "Pengeluaran".
2. "kategori" WAJIB dari PEMASUKAN [${inc.join(', ') || 'Lainnya'}] atau PENGELUARAN [${exp.join(', ') || 'Lainnya'}].
3. "nominal": angka bulat IDR (ambil Grand Total/Total Bayar, bukan subtotal atau kembalian; titik = pemisah ribuan).
4. "keterangan": merchant/item singkat. 5. "tanggal": YYYY-MM-DD (default ${today()}).
${caption ? 'CATATAN PENGIRIM: ' + JSON.stringify(caption) : ''}`;
  const sys = 'Kamu parser OCR struk belanja, bukti transfer, dan voice note keuangan Indonesia yang akurat.';
  const mediaType = mimeType.startsWith('audio/') ? 'audio' : 'image';
  const parsed = await callGeminiJson([
    { type: 'text', text: prompt },
    { type: mediaType, data: base64, mime_type: mimeType },
  ], TX_AI_SCHEMA, sys);
  return buildParsedTx(parsed, inc, exp, 'Via Media AI', 'Nominal tidak terbaca dari media');
}

// Langkah 3 Catat Cepat: terapkan aturan kategori pengguna pada
// hasil parse (teks bebas / foto struk / voice) SEBELUM pratinjau
// konfirmasi. Kategori aturan menang atas tebakan AI; dompet aturan
// hanya mengisi bila pengguna tidak menyebut dompet eksplisit di
// teks. Penanda ruleNote tampil di pratinjau; tombol Ubah Kategori
// / Ganti Dompet tetap jalan. Gagal membaca aturan = pratinjau
// berjalan seperti biasa (aturan tidak boleh memblokir pencatatan).
export async function applyUserCategoryRule(c: Ctx, pend: Any, sourceText: string, ws: Any[]): Promise<Any> {
  try {
    const settings = await getSettings(c.uid);
    const rules = parseCategoryRulesSetting(settings.categoryRules);
    if (!rules.length) return pend;
    const cats = await getCategories(c.uid, pend.tipe === 'Pemasukan' ? 'pemasukan' : 'pengeluaran');
    const hit = matchCategoryRule(
      `${sourceText || ''} ${pend.keterangan || ''}`, pend.tipe, rules, cats);
    if (!hit) return pend;
    pend.kategori = hit.kategori;
    let walletNote = '';
    if (hit.walletId) {
      const ruleWallet = idrWallets(ws).find((w: Any) => String(w.id) === String(hit.walletId));
      const words = String(sourceText || '').toLowerCase().split(/\s+/).filter(Boolean);
      const explicit = idrWallets(ws).some((w: Any) => {
        const full = String(w.name || '').trim().toLowerCase();
        const short = full.split(/[\s(/]+/)[0];
        return words.some((tok: string) => tok.length >= 2 && (tok === full || tok === short));
      });
      if (ruleWallet && !explicit) {
        pend.wallet_id = ruleWallet.id;
        pend.walletName = ruleWallet.name;
        walletNote = ' + dompet dari aturan yang sama';
      }
    }
    pend.ruleNote = `Kategori dari aturanmu: keterangan mengandung "${hit.keyword}"${walletNote}. Bisa diganti lewat tombol di bawah.`;
  } catch (_) { /* aturan gagal dibaca: pratinjau tetap jalan */ }
  return pend;
}

export async function startPreview(c: Ctx, p: Tx) {
  const nonce = crypto.randomUUID();
  await setTemp(c.chat, 'pending', { ...p, uid:c.uid, nonce });
  return confirmPreview(c.chat, p, nonce);
}

export function confirmPreview(chat: number, p: Tx, nonce: string) {
  const text = `📝 <b>Saya pahami:</b>\n\n${p.tipe === 'Pemasukan' ? '🟢' : '🔴'} <b>${p.tipe}</b>\n` +
    `🏷️ Kategori: <b>${esc(p.kategori)}</b>\n💵 Nominal: <b>${rp(p.nominal)}</b>\n📅 Tanggal: <b>${p.tanggal}</b>` +
    (p.walletName ? `\n💳 Dompet: <b>${esc(p.walletName)}</b>` : '') +
    (p.keterangan ? `\n📝 <i>${esc(p.keterangan)}</i>` : '') +
    (p.ruleNote ? `\n🧩 <i>${esc(p.ruleNote)}</i>` : '') + '\n\n<b>Simpan transaksi ini?</b>';
  return send(chat, text, {
    inline_keyboard: [
      [{ text: '✅ Simpan', callback_data: `confirm_save:${nonce}` }, { text: '❌ Batal', callback_data: `confirm_cancel:${nonce}` }],
      [{ text: '✏️ Ubah Kategori', callback_data: `confirm_edit_cat:${nonce}` }, ...(p.walletName ? [{ text: '🔁 Ganti Dompet', callback_data: `confirm_wallet:${nonce}` }] : [])],
    ],
  });
}

export async function handleMediaMessage(c: Ctx, msg: Any) {
  if (msg.document) {
    return send(c.chat, '📄 Upload CSV & bank statement dapat dilakukan melalui menu <b>Laporan → Impor CSV</b> di web MyKeuGuech.', mainKb());
  }
  const photo = Array.isArray(msg.photo) && msg.photo.length ? msg.photo[msg.photo.length - 1] : null;
  const voice = msg.voice ?? null;
  const fileId = photo?.file_id ?? voice?.file_id;
  if (!fileId) return;

  // S15: kuota OCR dicek SEBELUM getFile/unduh/panggil Gemini — bila
  // habis, kirim pesan ramah dan berhenti (tidak ada fetch Gemini).
  if (!await consumeGeminiQuota(c.uid, 'ocr')) {
    return send(c.chat, `${GEMINI_QUOTA_MESSAGE}\n\nBatas: ${GEMINI_OCR_LIMIT_PER_HOUR} foto/voice note per jam.`, mainKb());
  }

  // File media milik bot yang menerima pesan: getFile + unduhan HARUS
  // memakai token bot pemilik request (c.token), bukan token bersama —
  // file_id hanya berlaku di bot yang menerimanya (Gelombang 2.2).
  const botToken = c.token ?? TOKEN;
  await send(c.chat, photo ? '📸 Membaca foto struk dengan Gemini 4 AI...' : '🎙️ Memahami voice note dengan Gemini 4 AI...');
  const metaJson = await (await telegramFetch(`https://api.telegram.org/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`, { signal: AbortSignal.timeout(12000) }, 'getFile')).json();
  const filePath = metaJson?.result?.file_path;
  if (!filePath) throw new Error('Gagal mengambil file dari Telegram.');
  if (Number(metaJson?.result?.file_size || 0) > 4 * 1024 * 1024) throw new Error('Ukuran media melebihi batas 4 MB.');

  const fileRes = await telegramFetch(`https://api.telegram.org/file/bot${botToken}/${filePath}`, { signal: AbortSignal.timeout(20000) }, 'file');
  if (!fileRes.ok) throw new Error('Gagal mengunduh file media Telegram.');
  const base64 = bytesToBase64(new Uint8Array(await fileRes.arrayBuffer()));
  const caption = String(msg.caption || '').trim();
  const p = await parseMediaWithAI(c, photo ? 'image/jpeg' : (voice?.mime_type || 'audio/ogg'), base64, caption);
  const ws = await getWallets(c.uid);
  if (explicitForeignWallet(ws, caption + ' ' + p.keterangan)) return send(c.chat, `❌ ${FOREIGN_WALLET_MSG}`, mainKb());
  const w = matchWalletFromText(ws, caption + ' ' + p.keterangan);
  if (!w) return send(c.chat, `❌ ${NO_IDR_WALLET_MSG}`, mainKb());
  const pend = await applyUserCategoryRule(c,
    { ...p, originalText: caption || '[Media AI]', wallet_id: w?.id ?? null, walletName: w?.name ?? '' },
    caption, ws);
  await startPreview(c, pend);
}

async function askInsight(sum: { period: string; totalIn: number; totalOut: number; n: number; top: string }): Promise<string> {
  if (!GEMINI_KEY) throw new Error('GEMINI_API_KEY belum diatur.');
  const net = sum.totalIn - sum.totalOut;
  const savingsPct = sum.totalIn > 0 ? ((net / sum.totalIn) * 100).toFixed(1) : '0.0';
  const prompt = `Analisis data keuangan bulan ${sum.period}:
- Pemasukan: ${rp(sum.totalIn)}, Pengeluaran: ${rp(sum.totalOut)}, Saldo bersih: ${rp(net)} (Savings rate: ${savingsPct}%), Transaksi: ${sum.n}.
- Pengeluaran Terbesar:\n${sum.top || 'Belum ada'}
Format: Bahasa Indonesia santai profesional, HTML Telegram (<b>, <i>, <code>), max 200 kata, bullet •, sertakan 2 saran penghematan spesifik.`;
  const sys = 'Kamu penasihat keuangan pribadi MyKeuGuech yang ringkas, akurat, dan memberi angka konkret tanpa mengarang data.';

  const text = await callInteractions(GEMINI_INSIGHT_MODEL, GEMINI_FALLBACK_MODELS, prompt, 'medium', sys);
  return text.replace(/\*\*/g, '').replace(/^#+\s*/gm, '').replace(/^\*\s+/gm, '• ').trim();
}

async function callInteractions(
  primaryModel: string,
  candidatesFallback: string[],
  input: Any,
  thinkingLevel: 'low' | 'medium' | 'high',
  systemInstruction?: string,
  responseSchema?: Any,
): Promise<string> {
  const candidates: string[] = [];
  const addCandidate = (modelName: string) => {
    const clean = normalizeBotGeminiModel(modelName);
    if (clean && !candidates.includes(clean) && candidates.length < GEMINI_MAX_MODEL_CANDIDATES) candidates.push(clean);
  };
  [primaryModel, ...candidatesFallback].forEach(addCandidate);

  let lastErr = '';
  for (let i = 0; i < candidates.length; i++) {
    const body: Record<string, unknown> = {
      model: candidates[i],
      input,
      store: false,
      generation_config: { thinking_level: thinkingLevel },
    };
    if (systemInstruction) body.system_instruction = systemInstruction;
    if (responseSchema) body.response_format = { type: 'text', mime_type: 'application/json', schema: responseSchema };

    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await fetch(GEMINI_INTERACTIONS_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': GEMINI_KEY,
          'Api-Revision': '2026-05-20',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(25000),
      });
      const j = await r.json().catch(() => ({}));
      if (!j?.error && r.ok) {
        const text = extractInteractionText(j);
        if (!text) throw new Error('Gemini tidak mengembalikan hasil (Respons kosong)');
        return text;
      }
      const msg = String(j?.error?.message || `HTTP ${r.status}`);
      lastErr = msg;
      for (const m of msg.matchAll(/models\/([a-z0-9._-]+)/gi)) addCandidate(m[1]);
      if (attempt < 2 && (r.status === 429 || r.status === 503 || /high demand|overloaded|rate limit/i.test(msg))) {
        await sleep(2 ** attempt * 1000);
        continue;
      }
      if (r.status === 404 || r.status === 403 || /not found|no longer available|not supported|deprecated|billing|paid tier/i.test(msg)) break;
      throw new Error('Gemini: ' + msg);
    }
  }
  throw new Error('Gemini: ' + (lastErr || 'Semua model AI gagal diakses'));
}

export async function handleInsight(c: Ctx) {
  if (await getTemp(c.chat, 'lock')) return send(c.chat, '⏳ Sabar ya, insight sebelumnya masih diproses.\nTunggu ~30 detik lagi.', mainKb());
  await setTemp(c.chat, 'lock', { at: Date.now() }, 30);

  const { trx, pd, period } = await loadCore(c.uid);
  const monthTx = trx.filter((t) => isIdrTxBot(t) && inPeriod(String(t.tanggal), period, pd));
  if (monthTx.length === 0) return send(c.chat, '📭 Belum ada transaksi bulan ini untuk dianalisis.', mainKb());

  // S15: kuota insight dicek SETELAH terbukti ada data untuk dianalisis
  // (supaya insight kosong tidak membakar kuota) dan SEBELUM Gemini
  // dipanggil. Lock 30 detik di atas tetap dipertahankan.
  if (!await consumeGeminiQuota(c.uid, 'insight')) {
    return send(c.chat, `${GEMINI_QUOTA_MESSAGE}\n\nBatas: ${GEMINI_INSIGHT_LIMIT_PER_HOUR} insight per jam.`, mainKb());
  }
  await send(c.chat, '🤖 <b>Menganalisis data keuangan...</b>\n\nMohon tunggu ~5 detik ⏳');

  let totalIn = 0, totalOut = 0;
  const byCat = new Map<string, { label: string; total: number }>();
  for (const t of monthTx) {
    if (!isFlow(t.kategori)) continue;
    const n = Number(t.nominal);
    if (t.tipe === 'Pemasukan') totalIn += n;
    else {
      totalOut += n;
      const clean = String(t.kategori || '').trim() || 'Lainnya';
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
  let body: string;
  try {
    const topStr = top.map((it) => {
      const share = totalOut > 0 ? Math.round((it.total / totalOut) * 100) : 0;
      return `• ${it.label}: ${rp(it.total)} (${share}%)`;
    }).join('\n');
    body = safeHtml(await askInsight({ period, totalIn, totalOut, n: monthTx.length, top: topStr }));
  } catch (e) {
    console.error('insight', e);
    const sel = totalIn - totalOut;
    body = (sel > 0 ? `🎉 <b>Surplus ${rp(sel)}!</b>` : sel < 0 ? `⚠️ <b>Defisit ${rp(-sel)}.</b>` : '⚖️ Seimbang!') +
      `\n\n📥 Masuk: <b>${rp(totalIn)}</b> · 📤 Keluar: <b>${rp(totalOut)}</b>`;
  }
  await send(c.chat, `💡 <b>Insight Bulan ${period}</b>\n\n${body}`, mainKb());
}
