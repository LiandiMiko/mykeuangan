// supabase/functions/telegram-bot/reminders.ts
// ============================================================
// Langkah 6 gelombang "Catat Cepat + Dipercaya" (F2): logika
// MURNI pengingat cerdas opt-in lewat bot Telegram sendiri.
//
// PAGAR (keputusan produk, jangan dilonggarkan diam-diam):
// - Opt-in EKSPLISIT per jenis; bawaan MATI semua. Pengguna
//   tanpa bot/chat terhubung tidak pernah dikirimi apa-apa.
// - Frekuensi konservatif: ringkasan 1x/minggu (Senin), tagihan
//   H-3 + H-1 saja, nudge "belum catat" maks 1x/minggu, haul
//   zakat H-7 + hari-H saja. Anti-dobel per jenis+periode lewat
//   periodKey (penanda terkirim di tabel reminder_deliveries).
// - Nada lembut, tanpa hukuman/dark pattern; setiap pesan
//   membawa cara mematikan jenis itu (tombol inline + /pengingat).
// - Pengguna yang mendekati auto-delete (tidak aktif >= 6 hari
//   kalender WIB / peringatan hari ke-6 sudah dibuat) TIDAK
//   dikirimi pengingat apa pun: satu-satunya pesan untuk mereka
//   adalah peringatan penghapusan dari account-cleanup, supaya
//   tidak dobel/membingungkan.
// - Jam kirim pilihan pengguna dari daftar jam wajar WIB saja.
//
// File ini SENGAJA tanpa import dan tanpa Deno/global lain
// (pola account-cleanup/logic.ts): hanya Date + Intl, sintaks
// TypeScript erasable, supaya `node --test` bisa me-require()
// langsung dan logika teruji tanpa men-deploy edge function.
// Semua I/O (Supabase, Telegram) tinggal di reminders-bot.ts.
// ============================================================

export type ReminderKind = 'weekly' | 'bill' | 'nudge' | 'haul';
export type ReminderLang = 'id' | 'en';

export interface ReminderSettings {
  weeklySummary: boolean;
  billReminder: boolean;
  gentleNudge: boolean;
  /** Kirim pengingat haul lewat Telegram. Hanya berlaku bila
   *  opt-in haul zakat (zakatSettings.haulReminder) juga menyala —
   *  satu tanggal haul, satu opt-in zakat; flag ini hanya memilih
   *  kanal Telegram-nya, bawaan mati. */
  haulTelegram: boolean;
  /** Jam kirim WIB (0-23) dari REMINDER_HOURS_WIB. */
  hourWib: number;
  lang: ReminderLang;
}

export const REMINDER_KINDS: ReminderKind[] = ['weekly', 'bill', 'nudge', 'haul'];
/** Jam wajar yang boleh dipilih (WIB): pagi, siang, sore, malam. */
export const REMINDER_HOURS_WIB: number[] = [7, 12, 17, 19, 21];
export const REMINDER_DEFAULT_HOUR_WIB = 19;
/** Nudge hanya bila belum ada catatan selama ini (hari kalender). */
export const NUDGE_AFTER_DAYS = 3;
/** Pengingat berhenti total mulai hari tidak aktif ini
 *  (keputusan pemilik, terpisah dari jadwal siklus akun). */
export const REMINDER_STOP_INACTIVE_DAYS = 6;

export function reminderDefaultSettings(): ReminderSettings {
  return {
    weeklySummary: false,
    billReminder: false,
    gentleNudge: false,
    haulTelegram: false,
    hourWib: REMINDER_DEFAULT_HOUR_WIB,
    lang: 'id',
  };
}

export interface NormalizeReminderResult {
  settings: ReminderSettings;
  errors: string[];
}

/** Normalisasi pengaturan pengingat (satu bentuk untuk aplikasi,
 *  bot, dan job). Ketat: nilai rusak DITOLAK dengan alasan;
 *  longgar: dibersihkan ke bawaan aman (semua mati). */
export function normalizeReminderSettings(
  raw: unknown,
  options?: { strict?: boolean },
): NormalizeReminderResult {
  const strict = Boolean(options && options.strict);
  const errors: string[] = [];
  const out = reminderDefaultSettings();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      settings: out,
      errors: strict && raw !== undefined && raw !== null
        ? ['Pengaturan pengingat tidak valid.']
        : [],
    };
  }
  const r = raw as Record<string, unknown>;
  const boolField = (key: 'weeklySummary' | 'billReminder' | 'gentleNudge' | 'haulTelegram') => {
    if (r[key] === undefined) return;
    if (typeof r[key] === 'boolean') out[key] = r[key] as boolean;
    else if (strict) errors.push('Pilihan pengingat tidak valid.');
    else out[key] = Boolean(r[key]);
  };
  boolField('weeklySummary');
  boolField('billReminder');
  boolField('gentleNudge');
  boolField('haulTelegram');
  if (r.hourWib !== undefined) {
    const h = Number(r.hourWib);
    if (REMINDER_HOURS_WIB.includes(h)) out.hourWib = h;
    else if (strict) errors.push('Jam kirim pengingat tidak valid.');
  }
  if (r.lang !== undefined) {
    if (r.lang === 'id' || r.lang === 'en') out.lang = r.lang;
    else if (strict) errors.push('Bahasa pengingat tidak valid.');
  }
  return { settings: out, errors };
}

export function anyReminderOn(s: ReminderSettings): boolean {
  return s.weeklySummary || s.billReminder || s.gentleNudge || s.haulTelegram;
}

export function kindEnabled(s: ReminderSettings, kind: ReminderKind): boolean {
  if (kind === 'weekly') return s.weeklySummary;
  if (kind === 'bill') return s.billReminder;
  if (kind === 'nudge') return s.gentleNudge;
  return s.haulTelegram;
}

/** Matikan/nyalakan satu jenis (atau semua) — dipakai perintah
 *  /pengingat dan tombol inline. Mengembalikan salinan baru. */
export function withKindToggled(
  s: ReminderSettings,
  kind: ReminderKind | 'all',
  on: boolean,
  haulOptIn?: boolean,
): ReminderSettings {
  const out = { ...s };
  if (kind === 'all') {
    out.weeklySummary = on;
    out.billReminder = on;
    out.gentleNudge = on;
    // R-7 audit penantang: "nyala semua" tidak boleh menyalakan
    // kanal Telegram haul bila opt-in haul zakat di aplikasi
    // mati — kalau tidak, menyalakan haul di panel Zakat kelak
    // diam-diam ikut menyalakan Telegram tanpa pilihan kanal.
    out.haulTelegram = on && haulOptIn !== false;
    return out;
  }
  if (kind === 'weekly') out.weeklySummary = on;
  else if (kind === 'bill') out.billReminder = on;
  else if (kind === 'nudge') out.gentleNudge = on;
  else out.haulTelegram = on;
  return out;
}

/** S-2 audit penantang: urutan kandidat run yang ADIL terhadap
 *  plafon kiriman per run. Urutan query settings tidak menentu
 *  dan bisa selalu menaruh pengguna yang sama di belakang
 *  plafon — mereka kelaparan permanen tiap periode. Di sini
 *  urutan diacak deterministik dari seed (tanggal+jam WIB run):
 *  run yang sama selalu urutan sama (run dobel tidak mengacak
 *  ulang), periode berikutnya urutan berputar sehingga tidak
 *  ada pengguna yang permanen di belakang plafon. */
export function orderReminderCandidates(
  ids: string[],
  seedKey: string,
): string[] {
  const hash = (text: string): number => {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  };
  return [...ids].sort((a, b) => {
    const d = hash(seedKey + ':' + a) - hash(seedKey + ':' + b);
    return d !== 0 ? d : (a < b ? -1 : a > b ? 1 : 0);
  });
}

// --- Tanggal kalender (semua 'YYYY-MM-DD', dihitung UTC murni
// supaya tidak tergantung zona proses; pemanggil memberi tanggal
// WIB hari ini + jam WIB sekarang). ----------------------------

export function isValidIsoDay(v: unknown): boolean {
  const s = String(v ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Selisih hari kalender b - a (positif bila b sesudah a). */
export function daysBetweenIso(a: string, b: string): number {
  return Math.round(
    (Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000,
  );
}

/** 1 = Senin ... 7 = Minggu. */
export function isoWeekday(iso: string): number {
  const dow = new Date(iso + 'T00:00:00Z').getUTCDay(); // 0=Minggu
  return dow === 0 ? 7 : dow;
}

/** Kunci minggu ISO 'YYYY-Www' (minggu mulai Senin) — penanda
 *  anti-dobel ringkasan mingguan + nudge maks 1x/minggu. */
export function isoWeekKey(iso: string): string {
  const monday = addDaysIso(iso, -(isoWeekday(iso) - 1));
  const thursday = addDaysIso(monday, 3);
  const year = thursday.slice(0, 4);
  const jan1 = year + '-01-01';
  const firstThursday = addDaysIso(jan1, (4 - isoWeekday(jan1) + 7) % 7);
  const week = 1 + Math.round(daysBetweenIso(firstThursday, thursday) / 7);
  return year + '-W' + String(week).padStart(2, '0');
}

/** Jam + tanggal WIB dari sebuah Date (job berjalan tiap jam). */
export function wibNow(now: Date): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    hour: Number(get('hour')) % 24,
  };
}

// --- Perencanaan: siapa menerima apa, kapan -------------------

export interface BillDueItem {
  /** Label aman ditampilkan (kategori/keterangan/utang). */
  label: string;
  /** null bila nominal tidak diketahui (jatuh tempo utang) —
   *  pesan tidak mengarang angka. */
  nominal: number | null;
  dueDate: string;
  /** Pembeda stabil untuk periodKey (id recurring / kunci utang). */
  sourceKey: string;
}

export interface ReminderPlanInput {
  settings: ReminderSettings;
  /** Tanggal WIB hari ini 'YYYY-MM-DD'. */
  today: string;
  /** Jam WIB sekarang 0-23. */
  hourWib: number;
  /** Punya chat Telegram terhubung? Tanpa chat = tidak kirim. */
  hasChat: boolean;
  /** Hari kalender tidak aktif (WIB); null = tidak diketahui. */
  daysInactive: number | null;
  /** Peringatan penghapusan hari ke-6 sudah dibuat & masih sah. */
  deletionWarningActive: boolean;
  /** Tanggal transaksi terakhir pengguna (semua sumber). */
  lastTxDate: string | null;
  /** Tagihan/recurring/utang yang jatuh tempo H-3/H-1 hari ini. */
  bills: BillDueItem[];
  /** Opt-in haul zakat (langkah 5) + tanggal haul pengguna. */
  haulOptIn: boolean;
  haulDate: string;
}

export interface ReminderDecision {
  kind: ReminderKind;
  /** Penanda anti-dobel: satu kiriman per pengguna+jenis+periode. */
  periodKey: string;
  /** Untuk bill: item yang masuk pesan ini. */
  bills?: BillDueItem[];
  /** Untuk haul: sisa hari ke haul (7 atau 0). */
  haulDaysLeft?: number;
  /** Untuk nudge: hari sejak catatan terakhir. */
  daysSinceTx?: number;
}

/**
 * Tentukan pengingat yang jatuh tempo SEKARANG untuk satu
 * pengguna. Fungsi murni: pemanggil yang mengklaim periodKey
 * (insert reminder_deliveries) sebelum mengirim, jadi job yang
 * jalan dobel/tumpang tindih tidak mengirim dua kali.
 */
export function planReminders(input: ReminderPlanInput): ReminderDecision[] {
  const s = input.settings;
  if (!input.hasChat) return [];
  if (!anyReminderOn(s)) return [];
  if (input.hourWib !== s.hourWib) return [];
  if (!isValidIsoDay(input.today)) return [];
  // Selaras auto-delete: mulai hari ke-6 tidak aktif (atau
  // peringatan penghapusan sudah aktif) pengingat berhenti —
  // pengguna hanya menerima peringatan penghapusan itu sendiri.
  if (input.deletionWarningActive) return [];
  if (input.daysInactive !== null && input.daysInactive >= REMINDER_STOP_INACTIVE_DAYS) {
    return [];
  }

  const out: ReminderDecision[] = [];
  const weekKey = isoWeekKey(input.today);

  // (a) Ringkasan mingguan: Senin saja, 1x/minggu.
  if (s.weeklySummary && isoWeekday(input.today) === 1) {
    out.push({ kind: 'weekly', periodKey: 'weekly:' + weekKey });
  }

  // (b) Tagihan H-3 dan H-1: satu pesan gabungan per hari,
  // penanda per tanggal+isi supaya H-3 dan H-1 tetap dua pesan
  // berbeda tetapi run dobel di hari yang sama tidak dobel.
  if (s.billReminder) {
    const due = (input.bills || []).filter((b) => {
      if (!b || !isValidIsoDay(b.dueDate)) return false;
      const left = daysBetweenIso(input.today, b.dueDate);
      return left === 3 || left === 1;
    });
    if (due.length) {
      const sig = due
        .map((b) => b.sourceKey + '@' + b.dueDate)
        .sort()
        .join(',');
      out.push({ kind: 'bill', periodKey: 'bill:' + input.today + ':' + sig, bills: due });
    }
  }

  // (c) Nudge lembut: belum catat >= 3 hari, maks 1x/minggu
  // (periodKey mingguan yang sama mengunci frekuensinya).
  if (s.gentleNudge && input.lastTxDate && isValidIsoDay(input.lastTxDate)) {
    const since = daysBetweenIso(input.lastTxDate, input.today);
    if (since >= NUDGE_AFTER_DAYS) {
      out.push({ kind: 'nudge', periodKey: 'nudge:' + weekKey, daysSinceTx: since });
    }
  }

  // (d) Haul zakat: kanal Telegram menyala DAN opt-in zakat
  // langkah 5 menyala. H-7 dan hari-H saja, penanda per tanggal
  // haul supaya haul tahun berikutnya tetap terkirim.
  if (s.haulTelegram && input.haulOptIn && isValidIsoDay(input.haulDate)) {
    const left = daysBetweenIso(input.today, input.haulDate);
    if (left === 7 || left === 0) {
      out.push({ kind: 'haul', periodKey: 'haul:' + input.haulDate + ':h' + left, haulDaysLeft: left });
    }
  }

  return out;
}

// --- Isi pesan -------------------------------------------------

const esc = (v: unknown) =>
  String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const rpReminder = (n: number) =>
  (n < 0 ? '-' : '') + 'Rp ' + Math.abs(Math.round(n)).toLocaleString('id-ID');

const KIND_LABEL: Record<ReminderLang, Record<ReminderKind, string>> = {
  id: {
    weekly: 'Ringkasan mingguan',
    bill: 'Pengingat tagihan',
    nudge: 'Pengingat catat',
    haul: 'Pengingat haul zakat',
  },
  en: {
    weekly: 'Weekly summary',
    bill: 'Bill reminder',
    nudge: 'Recording nudge',
    haul: 'Zakat haul reminder',
  },
};

export function reminderKindLabel(kind: ReminderKind, lang: ReminderLang): string {
  return KIND_LABEL[lang][kind];
}

/** Baris kaki setiap pesan: cara mematikan, tanpa nada menghukum. */
export function reminderFooter(_kind: ReminderKind, lang: ReminderLang): string {
  return lang === 'en'
    ? `\n\n<i>You asked for this reminder. Turn it off anytime with the button below or /pengingat.</i>`
    : `\n\n<i>Pengingat ini kamu nyalakan sendiri. Matikan kapan saja lewat tombol di bawah atau /pengingat.</i>`;
}

export interface WeeklySummaryData {
  /** Rentang 7 hari yang diringkas (Senin-Minggu lalu). */
  start: string;
  end: string;
  income: number;
  expense: number;
  txCount: number;
  /** Sisa aman per hari sampai akhir siklus gajian; null bila
   *  saldo kas tidak positif (ditampilkan jujur, bukan dikarang). */
  safePerDay: number | null;
  cycleDaysLeft: number;
}

/** Hitung ringkasan 7 hari terakhir (sebelum `today`) dari
 *  transaksi Rupiah arus kas (bukan utang/piutang/penyesuaian). */
export function computeWeeklySummary(input: {
  today: string;
  transactions: { tanggal: string; tipe: string; kategori: string; nominal: number; currency?: string }[];
  cashBalance: number;
  cycleEnd: string;
}): WeeklySummaryData {
  const end = addDaysIso(input.today, -1);
  const start = addDaysIso(input.today, -7);
  let income = 0;
  let expense = 0;
  let txCount = 0;
  for (const tx of input.transactions || []) {
    const date = String(tx.tanggal || '').slice(0, 10);
    if (date < start || date > end) continue;
    if (String(tx.currency || 'IDR').toUpperCase() !== 'IDR') continue;
    if (/^(utang|piutang|transfer|reimburse)/i.test(String(tx.kategori || ''))) continue;
    if (/penyesuaian saldo/i.test(String(tx.kategori || ''))) continue;
    const nominal = Number(tx.nominal) || 0;
    if (nominal <= 0) continue;
    txCount++;
    if (tx.tipe === 'Pemasukan') income += nominal;
    else if (tx.tipe === 'Pengeluaran') expense += nominal;
  }
  const cycleDaysLeft = isValidIsoDay(input.cycleEnd)
    ? Math.max(1, daysBetweenIso(input.today, input.cycleEnd) + 1)
    : 1;
  const safePerDay = input.cashBalance > 0
    ? Math.floor(input.cashBalance / cycleDaysLeft)
    : null;
  return { start, end, income, expense, txCount, safePerDay, cycleDaysLeft };
}

export function weeklySummaryMessage(d: WeeklySummaryData, lang: ReminderLang): string {
  const selisih = d.income - d.expense;
  if (lang === 'en') {
    const safe = d.safePerDay !== null
      ? `🛟 Safe to spend: about <b>${rpReminder(d.safePerDay)}/day</b> for the ${d.cycleDaysLeft} day(s) left in this cycle.`
      : `🛟 Your cash balance is not positive right now, so there is no safe daily amount to show.`;
    return `📊 <b>Your week in short</b> (${d.start} – ${d.end})\n\n` +
      `📥 In: <b>${rpReminder(d.income)}</b>\n📤 Out: <b>${rpReminder(d.expense)}</b>\n` +
      `💵 Difference: <b>${selisih >= 0 ? '+' : ''}${rpReminder(selisih)}</b> · ${d.txCount} record(s)\n${safe}` +
      reminderFooter('weekly', lang);
  }
  const safe = d.safePerDay !== null
    ? `🛟 Sisa aman: sekitar <b>${rpReminder(d.safePerDay)}/hari</b> untuk ${d.cycleDaysLeft} hari tersisa di siklus ini.`
    : `🛟 Saldo kasmu sedang tidak positif, jadi belum ada sisa aman per hari yang bisa ditampilkan.`;
  return `📊 <b>Ringkasan mingguanmu</b> (${d.start} – ${d.end})\n\n` +
    `📥 Masuk: <b>${rpReminder(d.income)}</b>\n📤 Keluar: <b>${rpReminder(d.expense)}</b>\n` +
    `💵 Selisih: <b>${selisih >= 0 ? '+' : ''}${rpReminder(selisih)}</b> · ${d.txCount} catatan\n${safe}` +
    reminderFooter('weekly', lang);
}

export function billReminderMessage(
  bills: BillDueItem[],
  today: string,
  lang: ReminderLang,
): string {
  const lines = bills.map((b) => {
    const left = daysBetweenIso(today, b.dueDate);
    const when = lang === 'en'
      ? (left === 1 ? 'tomorrow' : `in ${left} days`)
      : (left === 1 ? 'besok' : `${left} hari lagi`);
    const amount = b.nominal !== null && b.nominal > 0 ? ` — ${rpReminder(b.nominal)}` : '';
    return `• <b>${esc(b.label)}</b>${amount} (${when}, ${b.dueDate})`;
  });
  const head = lang === 'en'
    ? `🧾 <b>Coming up soon</b>\n\n${lines.join('\n')}\n\nJust a heads-up so nothing surprises you.`
    : `🧾 <b>Ada yang akan jatuh tempo</b>\n\n${lines.join('\n')}\n\nSekadar pengingat supaya tidak kaget.`;
  return head + reminderFooter('bill', lang);
}

export function nudgeMessage(daysSinceTx: number, lang: ReminderLang): string {
  const head = lang === 'en'
    ? `👋 <b>Hi, it's been ${daysSinceTx} days since your last record.</b>\n\n` +
      `No pressure at all — if there is anything to note, just type it here, e.g. <i>coffee 25rb</i>. ` +
      `This reminder comes at most once a week.`
    : `👋 <b>Halo, sudah ${daysSinceTx} hari sejak catatan terakhirmu.</b>\n\n` +
      `Tidak apa-apa sama sekali — kalau ada yang mau dicatat, ketik saja di sini, mis. <i>kopi 25rb</i>. ` +
      `Pengingat ini datang paling banyak sekali seminggu.`;
  return head + reminderFooter('nudge', lang);
}

export function haulReminderMessage(
  haulDate: string,
  daysLeft: number,
  lang: ReminderLang,
): string {
  const head = lang === 'en'
    ? (daysLeft === 0
      ? `🌙 <b>Your zakat haul date is today (${haulDate}).</b>\n\n` +
        `When you are ready, open the Zakat panel in MyKeuGuech to review your calculation. ` +
        `This is a reminder only, not a ruling — follow your own conviction or zakat institution.`
      : `🌙 <b>Your zakat haul date is in 7 days (${haulDate}).</b>\n\n` +
        `You may want to review your assets in the Zakat panel in MyKeuGuech. ` +
        `This is a reminder only, not a ruling — follow your own conviction or zakat institution.`)
    : (daysLeft === 0
      ? `🌙 <b>Tanggal haul zakatmu hari ini (${haulDate}).</b>\n\n` +
        `Bila sudah siap, buka panel Zakat di MyKeuGuech untuk memeriksa hitunganmu. ` +
        `Ini hanya pengingat, bukan fatwa — sesuaikan dengan keyakinan/lembaga zakatmu.`
      : `🌙 <b>Tanggal haul zakatmu 7 hari lagi (${haulDate}).</b>\n\n` +
        `Mungkin kamu mau memeriksa hartamu di panel Zakat MyKeuGuech. ` +
        `Ini hanya pengingat, bukan fatwa — sesuaikan dengan keyakinan/lembaga zakatmu.`);
  return head + reminderFooter('haul', lang);
}

export function testReminderMessage(lang: ReminderLang): string {
  return lang === 'en'
    ? `✅ <b>Test reminder</b>\n\nThis is how reminders from MyKeuGuech will look in your own bot. ` +
      `Nothing is sent unless you turn a reminder on in Settings. Manage them anytime with /pengingat.`
    : `✅ <b>Uji pengingat</b>\n\nBeginilah pengingat MyKeuGuech akan tampil di bot milikmu sendiri. ` +
      `Tidak ada yang dikirim kecuali kamu menyalakan pengingat di Pengaturan. Atur kapan saja lewat /pengingat.`;
}

// --- Perintah /pengingat ---------------------------------------

export type PengingatCommand =
  | { action: 'status' }
  | { action: 'off'; kind: ReminderKind | 'all' }
  | { action: 'on'; kind: ReminderKind | 'all' }
  | { action: 'unknown' };

const KIND_ALIASES: Record<string, ReminderKind> = {
  mingguan: 'weekly', weekly: 'weekly', ringkasan: 'weekly', summary: 'weekly',
  tagihan: 'bill', bill: 'bill', bills: 'bill',
  catat: 'nudge', nudge: 'nudge',
  haul: 'haul', zakat: 'haul',
};

/** Parse argumen sesudah /pengingat: kosong/status, "mati
 *  [jenis|semua]", "nyala [jenis|semua]" (ID+EN). */
export function parsePengingatCommand(arg: string): PengingatCommand {
  const parts = String(arg || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!parts.length || parts[0] === 'status') return { action: 'status' };
  const verb = parts[0];
  const isOff = ['mati', 'matikan', 'off', 'stop', 'berhenti'].includes(verb);
  const isOn = ['nyala', 'nyalakan', 'on', 'hidupkan'].includes(verb);
  if (!isOff && !isOn) return { action: 'unknown' };
  const target = parts[1] || 'semua';
  if (['semua', 'all'].includes(target)) {
    return { action: isOff ? 'off' : 'on', kind: 'all' };
  }
  const kind = KIND_ALIASES[target];
  if (!kind) return { action: 'unknown' };
  return { action: isOff ? 'off' : 'on', kind };
}

export function pengingatStatusMessage(
  s: ReminderSettings,
  haulOptIn: boolean,
): string {
  const lang = s.lang;
  const onOff = (on: boolean) => (on ? '🟢' : '⚪');
  const hour = String(s.hourWib).padStart(2, '0') + ':00 WIB';
  if (lang === 'en') {
    return `🔔 <b>Your reminders</b> (sent around ${hour})\n\n` +
      `${onOff(s.weeklySummary)} Weekly summary — Mondays\n` +
      `${onOff(s.billReminder)} Bill reminder — 3 and 1 day before due\n` +
      `${onOff(s.gentleNudge)} Recording nudge — at most once a week\n` +
      `${onOff(s.haulTelegram && haulOptIn)} Zakat haul reminder${haulOptIn ? '' : ' (zakat haul opt-in is off in the app)'}\n\n` +
      `Turn off: <code>/pengingat mati</code> or <code>/pengingat mati tagihan</code>\n` +
      `Turn on: <code>/pengingat nyala mingguan</code>\n` +
      `You can also manage these in MyKeuGuech Settings.`;
  }
  return `🔔 <b>Pengingatmu</b> (dikirim sekitar ${hour})\n\n` +
    `${onOff(s.weeklySummary)} Ringkasan mingguan — tiap Senin\n` +
    `${onOff(s.billReminder)} Pengingat tagihan — H-3 dan H-1\n` +
    `${onOff(s.gentleNudge)} Pengingat catat — maks sekali seminggu\n` +
    `${onOff(s.haulTelegram && haulOptIn)} Pengingat haul zakat${haulOptIn ? '' : ' (opt-in haul zakat di aplikasi mati)'}\n\n` +
    `Matikan: <code>/pengingat mati</code> atau <code>/pengingat mati tagihan</code>\n` +
    `Nyalakan: <code>/pengingat nyala mingguan</code>\n` +
    `Bisa juga diatur dari Pengaturan MyKeuGuech.`;
}

/** Tombol inline di bawah pesan pengingat: matikan jenis itu
 *  atau semua, satu ketuk. */
export function reminderOffKeyboard(kind: ReminderKind, lang: ReminderLang) {
  return {
    inline_keyboard: [[
      {
        text: lang === 'en'
          ? `Turn off ${reminderKindLabel(kind, lang).toLowerCase()}`
          : `Matikan ${reminderKindLabel(kind, lang).toLowerCase()} ini`,
        callback_data: 'rem_off_' + kind,
      },
      {
        text: lang === 'en' ? 'Turn off all reminders' : 'Matikan semua pengingat',
        callback_data: 'rem_off_all',
      },
    ]],
  };
}
