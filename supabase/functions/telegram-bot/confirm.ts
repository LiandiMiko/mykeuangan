// Pratinjau konfirmasi alur lama: teks bebas, foto struk, dan voice note.
//
// T1 (audit ulang 29 Des 2026): setiap pratinjau punya nonce acak sendiri
// dan semua tombolnya membawa nonce itu. Simpan mengonsumsi baris pending
// secara atomik (pola take() di wizard.ts), jadi ketuk ganda tidak mencatat
// dua kali dan Simpan di pratinjau lama tidak menyimpan draf yang lebih
// baru. Indeks unik (user_id, idempotency_key) menjadi pagar kedua. Tidak
// ada yang tersimpan tanpa ketukan Simpan dari pengguna.
import { Any, Ctx, Tx, sb, setTemp, getTemp, getCategories, saveTx, savedMsg, receiptKb, send, mainKb, esc, rp } from './core.ts';
import { getWallets, idrWallets } from './wallets.ts';
import { checkBudgetAlert } from './planning.ts';

const PENDING_SECONDS = 300;
const EXPIRED = '⌛ Sesi kadaluarsa. Silakan input ulang.';
const CONSUMED = '⌛ Sudah disimpan atau pratinjau kedaluwarsa.';
const REPLACED = '⚠️ Pratinjau ini sudah diganti, pakai pesan terbaru.';
const LEGACY = '⌛ Tombol ini dari pratinjau versi lama. Kirim ulang transaksinya, ya.';

// confirm_<aksi>:<nonce> dan set_cat_<idx>:<nonce>. Tanpa nonce = tombol
// dari pesan yang terkirim sebelum perbaikan ini; ditolak dengan ramah.
const CALLBACK = /^(?:confirm_(save|cancel|back|wallet|edit_cat)|set_cat_(\d{1,4}))(?::([0-9a-f]{12}))?$/;

export function newNonce(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function confirmPreview(chat: number, p: Any) {
  const n = String(p.nonce);
  const text = `📝 <b>Saya pahami:</b>\n\n${p.tipe === 'Pemasukan' ? '🟢' : '🔴'} <b>${p.tipe}</b>\n` +
    `🏷️ Kategori: <b>${esc(p.kategori)}</b>\n💵 Nominal: <b>${rp(p.nominal)}</b>\n📅 Tanggal: <b>${p.tanggal}</b>` +
    (p.walletName ? `\n💳 Dompet: <b>${esc(p.walletName)}</b>` : '') +
    (p.keterangan ? `\n📝 <i>${esc(p.keterangan)}</i>` : '') +
    (p.ruleNote ? `\n🧩 <i>${esc(p.ruleNote)}</i>` : '') + '\n\n<b>Simpan transaksi ini?</b>';
  return send(chat, text, {
    inline_keyboard: [
      [{ text: '✅ Simpan', callback_data: 'confirm_save:' + n }, { text: '❌ Batal', callback_data: 'confirm_cancel:' + n }],
      [{ text: '✏️ Ubah Kategori', callback_data: 'confirm_edit_cat:' + n }, ...(p.walletName ? [{ text: '🔁 Ganti Dompet', callback_data: 'confirm_wallet:' + n }] : [])],
    ],
  });
}

// Satu-satunya pintu pembuatan pending: nonce baru, terikat ke pemilik
// chat. Pratinjau sebelumnya di chat ini otomatis basi.
export async function startPreview(c: Ctx, pend: Any) {
  const draft = { ...pend, uid: c.uid, nonce: newNonce() };
  await setTemp(c.chat, 'pending', draft, PENDING_SECONDS);
  return confirmPreview(c.chat, draft);
}

// Simpan dan Batal: hapus baris pending hanya bila nonce, pemilik, dan
// masa berlakunya cocok. Hanya satu callback yang mendapat payload.
async function take(c: Ctx, nonce: string): Promise<Any | null> {
  const { data, error } = await sb.from('telegram_pending').delete()
    .eq('chat_id', c.chat).eq('kind', 'pending').eq('payload->>uid', c.uid)
    .eq('payload->>nonce', nonce).gt('expires_at', new Date().toISOString())
    .select('payload').maybeSingle();
  if (error) throw error;
  return data?.payload ?? null;
}

// Ubah kategori dan ganti dompet: tulis draf baru (nonce baru) hanya bila
// baris pending masih membawa nonce lama. Tombol pratinjau sebelumnya basi.
async function swap(c: Ctx, nonce: string, next: Any): Promise<boolean> {
  const { data, error } = await sb.from('telegram_pending')
    .update({ payload: next, expires_at: new Date(Date.now() + PENDING_SECONDS * 1000).toISOString() })
    .eq('chat_id', c.chat).eq('kind', 'pending').eq('payload->>uid', c.uid)
    .eq('payload->>nonce', nonce).gt('expires_at', new Date().toISOString())
    .select('chat_id').maybeSingle();
  if (error) throw error;
  return !!data;
}

async function stale(c: Ctx) {
  const current = await getTemp(c.chat, 'pending');
  await send(c.chat, current ? REPLACED : EXPIRED);
}

// true bila data callback milik alur pratinjau ini (sudah ditangani).
export async function handleConfirmCallback(c: Ctx, data: string): Promise<boolean> {
  const m = CALLBACK.exec(data);
  if (!m) return false;
  const action = m[1] ?? 'set_cat';
  const nonce = m[3];
  if (!nonce) {
    await send(c.chat, LEGACY, mainKb());
    return true;
  }
  if (action === 'save') {
    const pending = await take(c, nonce);
    if (!pending) {
      await send(c.chat, CONSUMED);
      return true;
    }
    const p: Tx = { tanggal: pending.tanggal, tipe: pending.tipe, kategori: pending.kategori, nominal: Number(pending.nominal), keterangan: pending.keterangan, wallet_id: pending.wallet_id ?? null, walletName: pending.walletName };
    const receiptId = await saveTx(c, p, 'tgconfirm:' + nonce);
    await send(c.chat, savedMsg('✅ <b>Tersimpan!</b>', p), receiptKb(receiptId));
    if (p.tipe === 'Pengeluaran') await checkBudgetAlert(c, p.kategori);
    return true;
  }
  if (action === 'cancel') {
    if (await take(c, nonce)) await send(c.chat, '❌ Dibatalkan. Tidak ada yang disimpan.', mainKb());
    else await stale(c);
    return true;
  }
  const pending = await getTemp(c.chat, 'pending');
  if (!pending) {
    await send(c.chat, EXPIRED);
    return true;
  }
  if (pending.nonce !== nonce || pending.uid !== c.uid) {
    await send(c.chat, REPLACED);
    return true;
  }
  if (action === 'back') {
    await confirmPreview(c.chat, pending);
    return true;
  }
  if (action === 'edit_cat') {
    const cats = await getCategories(c.uid, pending.tipe === 'Pemasukan' ? 'pemasukan' : 'pengeluaran');
    const rows = cats.reduce<Any[]>((acc, cat, idx) => {
      const btn = { text: cat, callback_data: `set_cat_${idx}:${nonce}` };
      if (idx % 2 === 0) acc.push([btn]);
      else acc[acc.length - 1].push(btn);
      return acc;
    }, []);
    rows.push([{ text: '⬅️ Kembali', callback_data: 'confirm_back:' + nonce }]);
    await send(c.chat, '🏷️ <b>Pilih kategori baru:</b>', { inline_keyboard: rows });
    return true;
  }
  const next = { ...pending, nonce: newNonce() };
  delete next.ruleNote;
  if (action === 'wallet') {
    const ws = idrWallets(await getWallets(c.uid)); // ganti dompet hanya sesama IDR
    if (ws.length < 2) {
      await confirmPreview(c.chat, pending);
      return true;
    }
    const w = ws[(ws.findIndex((x) => x.id === pending.wallet_id) + 1) % ws.length];
    next.wallet_id = w.id;
    next.walletName = w.name;
  } else {
    const cats = await getCategories(c.uid, pending.tipe === 'Pemasukan' ? 'pemasukan' : 'pengeluaran');
    const chosen = cats[Number(m[2])];
    if (!chosen) return true;
    next.kategori = chosen;
  }
  if (!await swap(c, nonce, next)) await stale(c);
  else await confirmPreview(c.chat, next);
  return true;
}
