import { monitorEdge, reportEdgeFailure } from '../_shared/edge-error-log.ts';
import {
  Any, Ctx, Tx, TOKEN, SECRET, sb, safeEqual, getCategories, isActiveUser,
  getTemp, saveTx, savedMsg, receiptKb, tgWithToken, send, sendWithToken, mainKb, tambahKb, kategoriKb,
  decryptBotToken, getBotRowByLink, readJsonLimited, redactBotToken,
} from './core.ts';
import { getWallets, idrWallets, handleTarik, handleTransfer, handleUtang, handlePiutang } from './wallets.ts';
import { confirmPreview, handleMediaMessage, handleInsight } from './ai.ts';
import { handleBudget, checkBudgetAlert, handleRecurring } from './planning.ts';
import {
  handleStatus, handleSaldo, handleBulan, handleTambah, handleFreeText,
  handleKategori, handleHapus, handleBatch, handleCari,
} from './commands.ts';
import { buildCorsHeaders, handleJob } from './jobs.ts';
import { handlePengingat, handleReminderCallback } from './reminders-bot.ts';

import { navigate, privatePanel } from './navigation.ts';


function acknowledge(c: Ctx, cbq: Any) {
  const data = String(cbq.data || '');
  const slow = /^mk:(balance|summary|chart|today|tips|month|budget|repeat|day:)/.test(data);
  return tgWithToken(c.token ?? TOKEN, 'answerCallbackQuery', {
    callback_query_id: cbq.id, ...(slow ? {text:'⏳ …'} : {})
  }).catch(() => false);
}

// Ganti pratinjau hanya jika versi, pemilik dan masa berlaku masih sama.
async function claimPreview(c:Ctx, nonce:string, replacement?:Any) {
  const table = sb.from('telegram_pending');
  const query = replacement ? table.update({payload:replacement}) : table.delete();
  const {data,error} = await query.eq('chat_id',c.chat).eq('kind','pending')
    .eq('payload->>uid',c.uid).eq('payload->>nonce',nonce)
    .gt('expires_at',new Date().toISOString()).select('payload').maybeSingle();
  if (error) throw error;
  return data?.payload ?? null;
}

// Gelombang 8: chat yang belum terpasang dibalas paling banyak sekali per
// chat per jam; pesan berikutnya dalam jam yang sama diam. Penanda di
// telegram_pending kind 'unpaired' (migrasi g8_telegram_unpaired):
// penanda kedaluwarsa dibuang dulu, lalu insert atomik lewat kunci
// primer (chat_id, kind). Insert gagal karena alasan apa pun = diam
// (fail-closed: bot tidak boleh jadi corong spam).
const UNPAIRED_REPLY_MS = 3_600_000;
async function claimUnpairedReply(chat: number): Promise<boolean> {
  const now = Date.now();
  await sb.from('telegram_pending').delete().eq('chat_id', chat).eq('kind', 'unpaired')
    .lt('expires_at', new Date(now).toISOString());
  const { error } = await sb.from('telegram_pending').insert({
    chat_id: chat, kind: 'unpaired', payload: {}, expires_at: new Date(now + UNPAIRED_REPLY_MS).toISOString(),
  });
  if (error && error.code !== '23505') console.error('unpaired throttle', error.code ?? 'error');
  return !error;
}

async function handleCallback(c: Ctx, cbq: Any) {
  // Callback harus dijawab lewat bot yang sama yang mengirim tombolnya.
  const data: string = cbq.data || '';
  if (data.startsWith('mk:')) {
    // A receipt is permanent. Start a separate panel for its navigation.
    return navigate(c,data === 'mk:again' ? 'add' : data.slice(3),data === 'mk:again' || data.startsWith('mk:edit:') ? undefined : cbq.message.message_id);
  }
  const quickCmds: Record<string, () => Promise<unknown>> = {
    cmd_saldo: () => handleSaldo(c),
    cmd_bulan: () => handleBulan(c),
    cmd_status: () => handleStatus(c),
    cmd_kategori: () => handleKategori(c, ''),
    cmd_tambah: () => send(c.chat, '📝 Ketik atau rekam transaksi:', tambahKb()),
  };
  if (quickCmds[data]) return quickCmds[data]();
  // Langkah 6: tombol "Matikan pengingat ini/semua" di pesan
  // pengingat — opt-out satu ketuk, berlaku seketika.
  if (await handleReminderCallback(c, data)) return;
  // Tombol pratinjau lama, ketukan kedua dan nonce asing tidak menyimpan apa pun.
  const expired = () => send(c.chat, '⌛ Pratinjau ini sudah kedaluwarsa. Tombol ini tidak menyimpan apa pun; periksa riwayat sebelum mengulang.\n' +
    'This preview has expired. This button saved nothing; check your history before retrying.');
  const match = /^(confirm_(?:save|cancel|back|wallet|edit_cat)|set_cat_\d{1,5}):([a-f0-9-]{36})$/.exec(data);
  if (!match) return expired();
  const [,action,nonce] = match;
  const consume = action === 'confirm_save' || action === 'confirm_cancel';
  // Hapus bersyarat dan ambil baris dalam satu pernyataan. Jangan hapus draf baru setelah saveTx.
  const pending = consume ? await claimPreview(c, nonce) : await getTemp(c.chat, 'pending');
  if (!pending || pending.uid !== c.uid || pending.nonce !== nonce) return expired();
  const refresh = async (draft: Any) => {
    const next = crypto.randomUUID();
    if (!await claimPreview(c,nonce,{...draft,nonce:next})) return expired();
    return confirmPreview(c.chat,draft as Tx,next);
  };
  if (action === 'confirm_cancel') {
    return send(c.chat, '❌ Dibatalkan. Tidak ada yang disimpan.', mainKb());
  }
  if (action === 'confirm_save') {
    const p: Tx = { tanggal: pending.tanggal, tipe: pending.tipe, kategori: pending.kategori, nominal: Number(pending.nominal), keterangan: pending.keterangan, wallet_id: pending.wallet_id ?? null, walletName: pending.walletName };
    try {
      const receiptId = await saveTx(c, p, 'preview:'+nonce);
      if (!await send(c.chat, savedMsg('✅ <b>Tersimpan!</b>', p), receiptKb(receiptId))) {
        console.warn('Bukti transaksi Telegram tidak terkirim');
      }
    } catch (_) {
      console.warn('Status simpan atau pengiriman bukti Telegram belum pasti');
      await send(c.chat, '⚠️ Periksa Riwayat sebelum mengulang. Transaksi mungkin sudah tersimpan.').catch(() => false);
      return;
    }
    if (p.tipe === 'Pengeluaran') {
      try { await checkBudgetAlert(c, p.kategori); }
      catch (_) { console.warn('Peringatan anggaran tidak terkirim'); }
    }
    return;
  }
  if (action === 'confirm_back') return refresh(pending);
  if (action === 'confirm_wallet') {
    const ws = idrWallets(await getWallets(c.uid)); // ganti dompet hanya sesama IDR
    if (ws.length >= 2) {
      const next = ws[(ws.findIndex((w) => w.id === pending.wallet_id) + 1) % ws.length];
      pending.wallet_id = next.id;
      pending.walletName = next.name;
      delete pending.ruleNote;
    }
    return refresh(pending);
  }
  if (action === 'confirm_edit_cat') {
    const cats = await getCategories(c.uid, pending.tipe === 'Pemasukan' ? 'pemasukan' : 'pengeluaran');
    const rows = cats.reduce<Any[]>((acc, cat, idx) => {
      if (idx % 2 === 0) acc.push([{ text: cat, callback_data: `set_cat_${idx}:${nonce}` }]);
      else acc[acc.length - 1].push({ text: cat, callback_data: `set_cat_${idx}:${nonce}` });
      return acc;
    }, []);
    rows.push([{ text: '⬅️ Kembali', callback_data: `confirm_back:${nonce}` }]);
    return send(c.chat, '🏷️ <b>Pilih kategori baru:</b>', { inline_keyboard: rows });
  }
  if (action.startsWith('set_cat_')) {
    const cats = await getCategories(c.uid, pending.tipe === 'Pemasukan' ? 'pemasukan' : 'pengeluaran');
    const chosen = cats[parseInt(action.slice(8), 10)];
    if (chosen) {
      pending.kategori = chosen;
      delete pending.ruleNote;
      return refresh(pending);
    }
  }
}

const GREETINGS = ['halo', 'hai', 'hi', 'hello', 'helo', 'hei', 'pagi', 'siang', 'malam', 'sore', 'assalamualaikum', 'salam'];

async function handleMessage(c: Ctx, msg: Any) {
  if (msg.document || msg.photo || msg.voice) return handleMediaMessage(c, msg);
  let text = String(msg.text || '').trim();
  if (!text) return;
  if (text.startsWith('/') && text.split(' ')[0].includes('@')) text = text.split(' ')[0].split('@')[0] + text.slice(text.split(' ')[0].length);
  const cmd = text.toLowerCase();

  if (['/menu','menu','🏠 menu','🔙 menu utama','/start','start'].includes(cmd)) return navigate(c,'home');
  if (['/help','help','bantuan','❓ bantuan'].includes(cmd)) return navigate(c,'help');
  if (cmd === '➕ catat') return navigate(c,'add');
  if (cmd === '📊 ringkasan') return navigate(c,'summary');
  if (cmd === '📜 riwayat') return navigate(c,'history');
  const menu: Record<string, () => Promise<unknown>> = {
    '📊 status keuangan': () => handleStatus(c),
    '💰 saldo bulan ini': () => handleSaldo(c),
    '📅 transaksi bulan ini': () => handleBulan(c),
    '🏷️ kelola kategori': () => handleKategori(c, ''),
    '📚 lihat kategori': () => handleKategori(c, ''),
    '📈 budget': () => handleBudget(c, ''),
    '🔄 recurring': () => handleRecurring(c, ''),
    '💡 insight ai': () => handleInsight(c),
    '💡 insight': () => handleInsight(c),
    '📝 tambah transaksi': () => send(c.chat, '📝 Ketik bebas (mis. <i>kopi 25rb</i>) atau rekam voice note.', tambahKb()),
    '🟢 pemasukan': () => send(c.chat, '🟢 Contoh: <code>/tambah Pemasukan Gaji 5000000</code>', tambahKb()),
    '🔴 pengeluaran': () => send(c.chat, '🔴 Contoh: <code>/tambah Pengeluaran Makanan 25000</code>', tambahKb()),
    '➕ tambah kategori': () => send(c.chat, '➕ Contoh: <code>/kategori tambah Pemasukan Crypto</code>', kategoriKb()),
  };
  if (menu[cmd]) return void (await menu[cmd]());
  if (GREETINGS.includes(cmd.split(/\s+/)[0])) return handleStatus(c);
  if (['/status', 'status', 'info', 'rekap'].includes(cmd)) return handleStatus(c);
  if (cmd === '/saldo' || cmd === 'saldo') return handleSaldo(c);
  if (cmd === '/bulan' || cmd === 'bulan') return handleBulan(c);
  if (cmd === '/hapus' || cmd === 'hapus') return handleHapus(c);
  if (cmd === '/insight' || cmd === 'insight' || cmd === '/analisis') return handleInsight(c);
  if (/^\/?(pengingat|reminders?)(\s|$)/i.test(text)) return handlePengingat(c, text.replace(/^\/?(pengingat|reminders?)\s*/i, ''));
  if (/^\/?(kategori)(\s|$)/i.test(text)) return handleKategori(c, text.replace(/^\/?kategori\s*/i, '').trim());
  if (/^\/?(cari|search)(\s|$)/i.test(text)) return handleCari(c, text.replace(/^\/?(cari|search)\s*/i, ''));
  if (/^\/?(tambah)\s/i.test(text)) return handleTambah(c, text.replace(/^\/?tambah\s*/i, ''));
  if (/^\/?budget(\s|$)/i.test(text)) return handleBudget(c, text.replace(/^\/?budget\s*/i, ''));
  if (/^\/?recurring(\s|$)/i.test(text)) return handleRecurring(c, text.replace(/^\/?recurring\s*/i, ''));
  if (/^\/?batch(\s|$)/i.test(text)) return handleBatch(c, text);
  if (/^\/?tarik(\s|$)/i.test(text)) return handleTarik(c, text.replace(/^\/?tarik\s*/i, ''));
  if (/^\/?transfer(\s|$)/i.test(text)) return handleTransfer(c, text.replace(/^\/?transfer\s*/i, ''));
  if (/^\/?utang(\s|$)/i.test(text)) return handleUtang(c, text.replace(/^\/?utang\s*/i, ''));
  if (/^\/?piutang(\s|$)/i.test(text)) return handlePiutang(c, text.replace(/^\/?piutang\s*/i, ''));
  if (!cmd.startsWith('/') && text.length >= 3) return handleFreeText(c, text);
  return send(c.chat, '🤖 Perintah tidak dikenal. Ketik transaksi mis. <i>makan siang 25rb</i>', mainKb());
}

/**
 * HMAC-SHA256 hex dari OTP dengan pepper server-side
 * (TELEGRAM_OTP_HMAC_SECRET). HARUS identik dengan
 * public.telegram_otp_hash() di SQL (pgcrypto hmac(p_otp, pepper,
 * 'sha256') — kunci dan pesan sama-sama UTF-8). SHA-256 polos tidak
 * lagi dipakai: OTP 8 digit hanya punya 10^8 kandidat dan bisa
 * di-brute-force offline bila database bocor.
 */
async function hmacOtpHex(otp: string): Promise<string> {
  const pepper = Deno.env.get('TELEGRAM_OTP_HMAC_SECRET') ?? '';
  if (!pepper) throw new Error('TELEGRAM_OTP_HMAC_SECRET belum dikonfigurasi.');
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pepper),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(otp));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Pairing chat ke akun. OTP TIDAK PERNAH disimpan plaintext: yang dicari
 * adalah HMAC-SHA256-nya (pepper dari TELEGRAM_OTP_HMAC_SECRET), dan bila
 * webhook ini milik bot personal (knownUid terisi dari link_secret),
 * lookup DIBATASI ke user_id pemilik bot itu — kode pairing milik
 * pengguna A tidak bisa menautkan chat lewat bot pengguna B (T7).
 * Balasan dikirim lewat token bot yang menerima pesan (chat belum
 * terhubung, jadi belum bisa di-resolve per chat).
 *
 * RISIKO RESIDUAL (S9): webhook bot BERSAMA (knownUid null — jalur
 * legacy tanpa ?bot=<link_secret>) tidak bisa tahu pemilik OTP,
 * sehingga lookup bersifat GLOBAL berdasarkan otp_hash saja. Mitigasi yang
 * sudah ada: OTP single-use (DELETE saat dipakai), kedaluwarsa
 * 10 menit, throttle percobaan per chat_id, dan kini HMAC dengan
 * pepper server-side. Risiko ini hilang sepenuhnya hanya bila
 * webhook bot bersama dimatikan dan semua pengguna memakai bot
 * personal (Gelombang 2.2).
 */
async function handlePairingCommand(chat: number, firstName: string, otp: string, token: string, knownUid: string | null) {
  const { data: allowed, error: attemptErr } = await sb.rpc('consume_telegram_pairing_attempt', { p_chat_id: chat });
  if (attemptErr) throw attemptErr;
  if (!allowed) return sendWithToken(token, chat, 'Terlalu banyak percobaan kode. Tunggu 10 menit sebelum mencoba lagi.');

  let otpHash: string;
  try {
    otpHash = await hmacOtpHex(otp);
  } catch {
    return sendWithToken(token, chat, 'Pairing Telegram belum dikonfigurasi di server. Coba lagi nanti.');
  }
  let q = sb.from('telegram_pairings')
    .delete().eq('otp_hash', otpHash).gt('expires_at', new Date().toISOString());
  if (knownUid) q = q.eq('user_id', knownUid);
  const { data: pair, error: pairErr } = await q.select('user_id, expires_at').maybeSingle();
  if (pairErr) throw pairErr;
  if (!pair) return sendWithToken(token, chat, 'Kode pairing salah atau sudah kedaluwarsa (10 menit).');
  if (knownUid && pair.user_id !== knownUid) return sendWithToken(token, chat, 'Kode pairing ini bukan untuk akun Anda.');
  if (!await isActiveUser(pair.user_id)) return sendWithToken(token, chat, 'Akun ini sedang dinonaktifkan.');

  const { error: upsertErr } = await sb.from('telegram_chats').upsert({ chat_id: chat, user_id: pair.user_id, name: firstName || 'User' }, { onConflict: 'chat_id' });
  if (upsertErr) throw upsertErr;
  return sendWithToken(token, chat, '🎉 <b>Selamat!</b> Akun Telegram Anda berhasil terhubung dengan MyKeuGuech Bot. Ketuk /menu atau ketik <i>kopi 25rb</i> untuk memulai.', mainKb());
}

const bodyError = (status: 400 | 413) =>
  new Response(status === 413 ? 'payload too large' : 'bad request', { status });

Deno.serve(monitorEdge('telegram-bot', () => sb, async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: buildCorsHeaders(req) });
  if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });

  // v3.28: autentikasi SEBELUM body dibaca, body dibatasi 64 KB.
  // Jalur ditentukan dari header/URL, bukan dari isi body:
  //   * ada ?bot= atau header x-telegram-bot-api-secret-token -> webhook
  //     Telegram (secret diverifikasi dulu, baru body di-parse);
  //   * selain itu -> job (cron x-cron-secret atau JWT pengguna untuk
  //     refresh_prices/reminder_test). Pemanggil tanpa keduanya ditolak
  //     403 tanpa body dibaca; verifikasi penuh tetap di handleJob.
  const url = new URL(req.url);
  const linkSecret = url.searchParams.get('bot') || '';
  const tgSecretHeader = req.headers.get('x-telegram-bot-api-secret-token');
  if (!linkSecret && tgSecretHeader === null) {
    const hasCron = (req.headers.get('x-cron-secret') ?? '') !== '';
    const hasBearer = /^Bearer\s+\S+/i.test(req.headers.get('authorization') ?? '');
    if (!hasCron && !hasBearer) return new Response('forbidden', { status: 403 });
    const body = await readJsonLimited(req);
    if (!body.ok) return bodyError(body.status);
    const jobBody = body.value as Any;
    if (typeof jobBody?.job !== 'string') return new Response('forbidden', { status: 403 });
    return handleJob(req, jobBody.job, jobBody);
  }

  // --- Resolusi bot (Gelombang 2.2) ---
  // Webhook bot personal membawa ?bot=<link_secret> dan header
  // x-telegram-bot-api-secret-token berisi webhook_secret milik bot itu.
  // Webhook lama (bot bersama, tanpa parameter) memakai secret env.
  // link_secret HANYA mengidentifikasi bot; otentikasi tetap di header —
  // bocornya link_secret saja tidak cukup untuk memalsukan update (T8).
  let requestToken = TOKEN;
  let requestBotId = 0;
  let knownUid: string | null = null;
  if (linkSecret) {
    const row = await getBotRowByLink(linkSecret).catch(() => null);
    if (!row) return new Response('unknown bot', { status: 404 });
    if (!await safeEqual(req.headers.get('x-telegram-bot-api-secret-token') ?? '', row.webhook_secret)) {
      return new Response('forbidden', { status: 403 });
    }
    requestToken = await decryptBotToken(row.token_iv, row.token_encrypted).catch(() => '');
    if (!requestToken) return new Response('misconfigured bot', { status: 500 });
    requestBotId = row.bot_user_id;
    knownUid = row.user_id;
  } else {
    if (!await safeEqual(req.headers.get('x-telegram-bot-api-secret-token') ?? '', SECRET)) return new Response('forbidden', { status: 403 });
  }

  const parsed = await readJsonLimited(req);
  if (!parsed.ok) return bodyError(parsed.status);
  const update = parsed.value as Any;
  // Kompatibilitas: body job yang datang lewat jalur webhook tetap
  // diserahkan ke handleJob (yang memverifikasi x-cron-secret/JWT sendiri).
  if (typeof update?.job === 'string') return handleJob(req, update.job, update);

  const started = Date.now();
  const route = String(update.callback_query?.data ?? '').split(':')[1];
  const family = ['balance','summary','today','tips','chart','day','home','wallet','month','budget','cal','add','more'].includes(route)
    ? route : update.callback_query ? 'callback' : /^\/(menu|start)(?:@\w+)?$/i.test(update.message?.text ?? '') ? 'menu' : 'message';
  let failed = false;
  try {
    if (update.update_id != null) {
      // Dedup PER BOT: update_id hanya unik di dalam satu bot.
      const { error } = await sb.from('telegram_updates').insert({ update_id: update.update_id, bot_user_id: requestBotId });
      if (error?.code === '23505') return new Response('dup');
      if (error) return new Response('retry', { status: 503 });
      if (Math.random() < 0.02) {
        await sb.from('telegram_updates').delete().lt('received_at', new Date(Date.now() - 86_400_000).toISOString());
        await sb.from('telegram_pending').delete().lt('expires_at', new Date().toISOString());
      }
    }
    const msg = update.message ?? update.callback_query?.message;
    const from = update.message?.from ?? update.callback_query?.from;
    if (!msg || !from) return new Response('ok');
    // Audit keamanan 7 Des 2026 (P1): identitas ditentukan dari
    // msg.chat.id — tanpa cek tipe chat, pairing di dalam GRUP akan
    // mendaftarkan chat_id grup atas nama pemilik akun dan SEMUA
    // anggota grup bisa menjalankan perintah sebagai pemilik
    // (saldo, tambah/hapus transaksi, transfer). Bot keuangan hanya
    // melayani chat pribadi; update grup/kanal ditolak diam-diam
    // (tanpa balasan, supaya bot tidak mengotori grup).
    if (msg.chat?.type !== 'private') return new Response('ok');
    const chat: number = msg.chat.id;
    const mPair = String(update.message?.text || '').trim().match(/^\/(?:start\s+PAIR_|link\s+)(\d{8})$/i);
    if (mPair) { await handlePairingCommand(chat, from.first_name || 'User', mPair[1], requestToken, knownUid); return new Response('ok'); }

    const { data: reg, error: regErr } = await sb.from('telegram_chats').select('user_id').eq('chat_id', chat).maybeSingle();
    if (regErr) throw regErr;
    if (!reg) {
      if (!await claimUnpairedReply(chat)) return new Response('ok');
      await sendWithToken(requestToken, chat, `🔒 Chat belum terhubung. Buka Pengaturan → Telegram di MyKeuGuech, lalu gunakan tautan pairing pribadi. Jangan bagikan kode.\n<code>chat_id: ${chat}</code>`);
      return new Response('ok');
    }
    if (knownUid && reg.user_id !== knownUid) { await sendWithToken(requestToken, chat, '🔒 Bot pribadi ini terhubung ke akun lain.'); return new Response('ok'); }
    if (!await isActiveUser(reg.user_id)) { await sendWithToken(requestToken, chat, 'Akun ini sedang dinonaktifkan.'); return new Response('ok'); }

    const c: Ctx = { chat, uid: reg.user_id, name: from.first_name || 'User', token: requestToken };
    const cb = update.callback_query;
    const ack = cb ? acknowledge(c, cb) : Promise.resolve();
    try {
      const action = String(cb?.data || '');
      const key = action.startsWith('mk:') ? action.slice(3) : '';
      // A private panel must not prevent the user from stopping reminders.
      const optOut = /^rem_off_(weekly|bill|nudge|haul|all)$/.test(action) || /^\/?pengingat\s+mati(?:\s|$)/i.test(String(update.message?.text || ''));
      if (!optOut && await privatePanel(c,key)) {
        await navigate(c,key === 'unlock' ? 'unlock':'locked',key === 'unlock' || key === 'privacy-on' ? cb?.message?.message_id : undefined);
      } else if (update.callback_query) await handleCallback(c, update.callback_query);
      else await handleMessage(c, update.message);
    } catch (e) {
      // C4/R2: detail error hanya di log server, bukan ke chat —
      // pesan DB/internal bisa membocorkan struktur server.
      failed = true;
      console.error('handler error', redactBotToken(e));
      await sendWithToken(requestToken, chat, '❌ Gagal memproses permintaan. Coba lagi sebentar lagi ya.');
    } finally {
      await ack;
    }
  } catch (e) {
    failed = true;
    console.error('webhook error', redactBotToken(e));
  } finally {
    if (failed) await reportEdgeFailure('telegram-bot', () => sb, 'webhook_failed');
    console.info('telegram.duration', {family, ms:Date.now()-started, failed});
  }
  return new Response('ok');
}));
