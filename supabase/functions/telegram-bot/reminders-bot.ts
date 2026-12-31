// Langkah 6 Catat Cepat (F2): I/O pengingat opt-in bot Telegram.
// Logika murni (jadwal, isi pesan, opt-out) di reminders.ts;
// file ini hanya membaca settings/chat/profil, mengklaim penanda
// anti-dobel (reminder_deliveries), dan mengirim lewat bot
// milik pengguna itu sendiri (send() me-resolve token per chat).
//
// Klaim SEBELUM kirim: insert penanda adalah gerbangnya. Run
// dobel/tumpang tindih kalah di primary key dan tidak mengirim.
// Bila tabel penanda belum terpasang (migrasi belum diterapkan),
// pengingat TIDAK dikirim (fail-closed) — lebih baik tidak
// mengirim daripada berisiko spam dobel.
import {
  Any, Ctx, sb, fetchAll, getSettings, setSetting, send, mainKb,
  cycleFor, periodRange,
} from './core.ts';
import { loadMoney } from './wallets.ts';
import {
  ReminderKind, ReminderSettings, BillDueItem,
  normalizeReminderSettings, anyReminderOn, withKindToggled,
  planReminders, wibNow, addDaysIso, daysBetweenIso, isValidIsoDay,
  computeWeeklySummary, weeklySummaryMessage, billReminderMessage,
  nudgeMessage, haulReminderMessage, testReminderMessage,
  parsePengingatCommand, pengingatStatusMessage, reminderOffKeyboard,
  reminderKindLabel, orderReminderCandidates,
} from './reminders.ts';

const MAX_REMINDER_SENDS_PER_RUN = 200;

function parseSettingsJson(raw: string | undefined): Any {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

export async function loadReminderSettings(uid: string): Promise<ReminderSettings> {
  const st = await getSettings(uid);
  return normalizeReminderSettings(parseSettingsJson(st.reminderSettings)).settings;
}

async function saveReminderSettings(uid: string, s: ReminderSettings) {
  await setSetting(uid, 'reminderSettings', JSON.stringify(s));
}

/** Klaim penanda terkirim. true = boleh kirim; false = sudah
 *  pernah terkirim periode ini ATAU penanda tidak bisa ditulis
 *  (fail-closed). */
async function claimDelivery(
  uid: string, kind: string, periodKey: string, chatId: number,
): Promise<boolean> {
  const { error } = await sb.from('reminder_deliveries').insert({
    user_id: uid, kind, period_key: periodKey, chat_id: chatId,
  });
  if (!error) return true;
  if (error.code !== '23505') {
    console.error('reminder_deliveries claim', error.code || error.message);
  }
  return false;
}

/** Lepas klaim bila kirim TERBUKTI gagal (HTTP error Telegram:
 *  bot diblokir/chat hilang) supaya periode ini masih bisa
 *  dicoba run berikutnya, bukan hangus diam-diam (S-1). Kegagalan
 *  tak pasti (timeout/jaringan melempar) TIDAK melepas klaim:
 *  pesan mungkin sudah sampai, anti-spam menang. */
async function releaseDelivery(
  uid: string, kind: string, periodKey: string,
): Promise<void> {
  const { error } = await sb.from('reminder_deliveries').delete()
    .eq('user_id', uid).eq('kind', kind).eq('period_key', periodKey);
  if (error) console.error('reminder_deliveries release', error.code || error.message);
}

async function chatsByUser(): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('telegram_chats')
      .select('chat_id,user_id').range(from, from + 999);
    if (error) throw error;
    for (const r of data ?? []) {
      out.set(r.user_id, [...(out.get(r.user_id) ?? []), r.chat_id]);
    }
    if (!data || data.length < 1000) break;
  }
  return out;
}

async function reminderOptInUsers(): Promise<Map<string, ReminderSettings>> {
  const out = new Map<string, ReminderSettings>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('settings')
      .select('user_id,value').eq('key', 'reminderSettings').range(from, from + 999);
    if (error) throw error;
    for (const r of data ?? []) {
      const s = normalizeReminderSettings(parseSettingsJson(r.value)).settings;
      if (anyReminderOn(s)) out.set(r.user_id, s);
    }
    if (!data || data.length < 1000) break;
  }
  return out;
}

interface ProfileRow {
  id: string;
  status: string;
  last_activity_at: string | null;
  deletion_warning_sent_at: string | null;
  created_at: string | null;
}

/** Hari tidak aktif (kalender WIB) + peringatan penghapusan
 *  aktif — cermin aturan account-cleanup/logic.ts supaya
 *  pengingat berhenti tepat saat peringatan hari ke-6 mulai. */
function inactivity(p: ProfileRow, todayWib: string): {
  daysInactive: number | null; deletionWarningActive: boolean;
} {
  let lastChange: Date | null = null;
  for (const raw of [p.last_activity_at, p.created_at]) {
    if (!raw) continue;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) continue;
    if (!lastChange || d.getTime() > lastChange.getTime()) lastChange = d;
  }
  if (!lastChange) return { daysInactive: null, deletionWarningActive: false };
  const lastDateWib = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' })
    .format(lastChange);
  const warnedAt = p.deletion_warning_sent_at
    ? new Date(p.deletion_warning_sent_at) : null;
  return {
    daysInactive: daysBetweenIso(lastDateWib, todayWib),
    deletionWarningActive: Boolean(
      warnedAt && !Number.isNaN(warnedAt.getTime())
      && warnedAt.getTime() >= lastChange.getTime(),
    ),
  };
}

// Utang terarsip punya riwayat berkategori arsip dan tidak lagi punya entitas
// aktif. Kunci jatuh temponya bisa tertinggal di settings; jangan diingatkan.
const ARCHIVE_PREFIX: Record<string, string> = { UtangApp: 'Utang#A: ', UtangPerson: 'Utang#U: ', Piutang: 'Piutang#P: ' };
async function archivedDebtKeys(uid: string, due: { key: string; grp: string; name: string }[]): Promise<Set<string>> {
  const known = due.filter((d) => Object.hasOwn(ARCHIVE_PREFIX, d.grp) && d.name);
  if (!known.length) return new Set();
  const [arch, ents] = await Promise.all([
    sb.from('transactions').select('kategori').eq('user_id', uid)
      .in('kategori', known.map((d) => ARCHIVE_PREFIX[d.grp] + d.name)).limit(1000),
    sb.from('entities').select('grp,name').eq('user_id', uid).in('name', known.map((d) => d.name)),
  ]);
  if (arch.error || ents.error) {
    // Gagal membaca status arsip: tetap ingatkan seperti sebelumnya.
    console.error('archivedDebtKeys', (arch.error || ents.error)?.code || 'error');
    return new Set();
  }
  const archivedCats = new Set((arch.data ?? []).map((r: Any) => String(r.kategori)));
  const active = new Set((ents.data ?? []).map((r: Any) => r.grp + '::' + r.name));
  return new Set(known.filter((d) => archivedCats.has(ARCHIVE_PREFIX[d.grp] + d.name) && !active.has(d.grp + '::' + d.name))
    .map((d) => d.key));
}

async function billDueItems(uid: string, today: string, settings: Record<string, string>): Promise<BillDueItem[]> {
  const items: BillDueItem[] = [];
  // Recurring pengeluaran aktif: tanggal kemunculan berikutnya
  // dari kalender server yang sama dengan posting recurring
  // (next_recurring_occurrence_date), bukan hitungan ulang di sini.
  const rows = await fetchAll(
    'recurring',
    'id,tipe,kategori,nominal,keterangan,day_of_month,active,frequency,anchor_date,interval_count,ends_on,skipped_dates',
    uid, ['id'],
  ).catch(async () => fetchAll(
    'recurring', 'id,tipe,kategori,nominal,keterangan,day_of_month,active', uid, ['id'],
  ));
  for (const r of rows) {
    if (!r.active || r.tipe !== 'Pengeluaran') continue;
    const { data, error } = await sb.rpc('next_recurring_occurrence_date', {
      p_frequency: r.frequency || 'monthly',
      p_anchor: r.anchor_date || null,
      p_day: Number(r.day_of_month) || 1,
      p_not_before: addDaysIso(today, 1),
      p_interval_count: Number(r.interval_count) || 1,
      p_ends_on: r.ends_on || null,
      p_skipped_dates: Array.isArray(r.skipped_dates) ? r.skipped_dates : [],
      p_ignore_skip: false,
    });
    if (error) {
      console.error('next_recurring_occurrence_date', error.code || error.message);
      continue;
    }
    const dueDate = typeof data === 'string' ? data.slice(0, 10) : '';
    if (!isValidIsoDay(dueDate)) continue;
    const left = daysBetweenIso(today, dueDate);
    if (left !== 1 && left !== 3) continue;
    items.push({
      label: String(r.keterangan || '').trim() || String(r.kategori || 'Tagihan'),
      nominal: Number(r.nominal) || null,
      dueDate,
      sourceKey: 'rec:' + r.id,
    });
  }
  // Jatuh tempo utang yang diisi pengguna (settings debtDueDates,
  // kunci "Grup::Nama"). Nominal sisa tidak dihitung ulang di
  // sini — pesan hanya menyebut nama + tanggal, tanpa angka karangan.
  const dueMap = parseSettingsJson(settings.debtDueDates);
  const due: { key: string; grp: string; name: string; dueDate: string }[] = [];
  for (const [key, rawDate] of Object.entries(dueMap)) {
    const dueDate = String(rawDate || '').slice(0, 10);
    if (!isValidIsoDay(dueDate)) continue;
    const left = daysBetweenIso(today, dueDate);
    if (left !== 1 && left !== 3) continue;
    const grp = key.includes('::') ? key.split('::')[0] : '';
    const name = key.includes('::') ? key.split('::').slice(1).join('::') : key;
    due.push({ key, grp, name, dueDate });
  }
  const archived = await archivedDebtKeys(uid, due);
  for (const { key, name, dueDate } of due) {
    if (archived.has(key)) continue;
    items.push({
      label: name || 'Utang',
      nominal: null,
      dueDate,
      sourceKey: 'debt:' + key,
    });
  }
  return items;
}

async function lastTxDate(uid: string): Promise<string | null> {
  const { data, error } = await sb.from('transactions')
    .select('tanggal').eq('user_id', uid)
    .order('tanggal', { ascending: false }).limit(1);
  if (error) throw error;
  const t = data?.[0]?.tanggal;
  return t ? String(t).slice(0, 10) : null;
}

export interface ReminderRunResult {
  sent: number;
  skipped: number;
  candidates: number;
  /** Pengguna yang gagal diproses run ini (S-1): run tetap
   *  lanjut ke pengguna berikutnya, kegagalan terlihat di hasil
   *  job, bukan membatalkan sisa run diam-diam. */
  errors: number;
}

/**
 * Satu run pengingat (dipanggil job 'reminders' tiap jam; job
 * lama 'daily'/'weekly' memanggilnya dengan onlyKinds supaya
 * jadwal lama yang belum diganti tetap menghormati opt-in +
 * anti-dobel yang sama, bukan mengirim ke semua chat).
 */
export async function runReminders(
  now: Date = new Date(),
  onlyKinds?: ReminderKind[],
): Promise<ReminderRunResult> {
  const { date: today, hour } = wibNow(now);
  const [optIns, chats] = await Promise.all([reminderOptInUsers(), chatsByUser()]);
  let sent = 0;
  let skipped = 0;
  let errors = 0;

  // Bersihkan penanda lama (>180 hari) best-effort.
  try {
    await sb.from('reminder_deliveries').delete()
      .lt('sent_at', new Date(now.getTime() - 180 * 86_400_000).toISOString());
  } catch { /* housekeeping tidak boleh menggagalkan run */ }

  const allCandidateIds = [...optIns.keys()].filter((uid) => chats.has(uid));
  if (!allCandidateIds.length) return { sent, skipped, candidates: 0, errors };
  const { data: profiles, error: profErr } = await sb.from('profiles')
    .select('id,status,last_activity_at,deletion_warning_sent_at,created_at')
    .in('id', allCandidateIds);
  if (profErr) throw profErr;
  const profileById = new Map((profiles ?? []).map((p: ProfileRow) => [p.id, p]));

  // S-2: hanya kandidat jam ini yang berebut plafon, dan
  // urutannya berputar deterministik per tanggal+jam run —
  // pengguna di belakang plafon periode ini tidak permanen di
  // belakang periode berikutnya.
  const candidateIds = orderReminderCandidates(
    allCandidateIds.filter((uid) => optIns.get(uid)!.hourWib === hour),
    today + ':' + hour,
  );

  for (const uid of candidateIds) {
    // S-1: satu pengguna gagal (query timeout, Telegram lempar)
    // tidak boleh membatalkan sisa run.
    try {
      const profile = profileById.get(uid);
      if (!profile || profile.status !== 'active') { skipped++; continue; }
      const { daysInactive, deletionWarningActive } = inactivity(profile, today);

      const allSettings = await getSettings(uid);
      // Opt-out seketika: baca ulang pengaturan terbaru, jangan
      // percaya salinan awal run bila pengguna baru saja mematikan.
      const fresh = normalizeReminderSettings(
        parseSettingsJson(allSettings.reminderSettings),
      ).settings;
      if (!anyReminderOn(fresh) || fresh.hourWib !== hour) { skipped++; continue; }

      const zakat = parseSettingsJson(allSettings.zakatSettings);
      const decisions = planReminders({
        settings: fresh,
        today,
        hourWib: hour,
        hasChat: true,
        daysInactive,
        deletionWarningActive,
        lastTxDate: fresh.gentleNudge ? await lastTxDate(uid) : null,
        bills: fresh.billReminder ? await billDueItems(uid, today, allSettings) : [],
        haulOptIn: Boolean(zakat.haulReminder),
        haulDate: String(zakat.haulDate || ''),
      }).filter((d) => !onlyKinds || onlyKinds.includes(d.kind));

      for (const d of decisions) {
        if (sent >= MAX_REMINDER_SENDS_PER_RUN) { skipped++; continue; }
        const chatIds = chats.get(uid) ?? [];
        if (!chatIds.length) { skipped++; continue; }
        // Susun isi SEBELUM klaim: gagal membaca data (mis.
        // loadMoney) tidak menghanguskan klaim anti-dobel.
        let text: string;
        if (d.kind === 'weekly') {
          const { trx, st, b } = await loadMoney(uid);
          const pd = Number(st.payrollDay) || 1;
          const period = st.currentPeriod || cycleFor(today, pd);
          text = weeklySummaryMessage(computeWeeklySummary({
            today,
            transactions: trx,
            cashBalance: b.kas,
            cycleEnd: periodRange(period, pd).end,
          }), fresh.lang);
        } else if (d.kind === 'bill') {
          text = billReminderMessage(d.bills ?? [], today, fresh.lang);
        } else if (d.kind === 'nudge') {
          text = nudgeMessage(d.daysSinceTx ?? 0, fresh.lang);
        } else {
          text = haulReminderMessage(
            String(zakat.haulDate || ''), d.haulDaysLeft ?? 0, fresh.lang,
          );
        }
        // Klaim dulu, kirim sesudahnya: kalah klaim = tidak kirim.
        if (!await claimDelivery(uid, d.kind, d.periodKey, chatIds[0])) {
          skipped++;
          continue;
        }
        let delivered = 0;
        let definiteFailures = 0;
        for (const chatId of chatIds) {
          // send() false = HTTP error Telegram, pesan pasti
          // tidak sampai. Melempar (timeout/jaringan) ditangkap
          // try per pengguna di luar: klaim dipertahankan
          // (anti-spam, nasib pesan tidak diketahui).
          if (await send(chatId, text, reminderOffKeyboard(d.kind, fresh.lang))) {
            delivered++;
          } else {
            definiteFailures++;
          }
        }
        if (delivered > 0) {
          sent++;
          if (definiteFailures > 0) errors++;
        } else {
          // Semua chat gagal pasti: lepas klaim supaya run
          // berikutnya periode ini masih bisa mencoba, dan
          // catat sebagai error — bukan sent palsu.
          await releaseDelivery(uid, d.kind, d.periodKey);
          errors++;
        }
      }
    } catch (e) {
      errors++;
      console.error('runReminders user', e instanceof Error ? e.message : e);
    }
  }
  return { sent, skipped, candidates: candidateIds.length, errors };
}

/** Uji kirim ke bot sendiri (tombol di Pengaturan). Maks 1x per
 *  6 jam per pengguna lewat penanda yang sama. */
export async function sendReminderTest(uid: string): Promise<{
  ok: boolean; error?: string;
}> {
  const chats = await chatsByUser();
  const chatIds = chats.get(uid) ?? [];
  if (!chatIds.length) return { ok: false, error: 'no_chat' };
  const { date, hour } = wibNow(new Date());
  const bucket = Math.floor(hour / 6);
  if (!await claimDelivery(uid, 'test', `test:${date}:${bucket}`, chatIds[0])) {
    return { ok: false, error: 'rate_limited' };
  }
  const settings = await loadReminderSettings(uid);
  let delivered = 0;
  for (const chatId of chatIds) {
    if (await send(chatId, testReminderMessage(settings.lang), mainKb())) delivered++;
  }
  if (!delivered) {
    // Gagal pasti (bot diblokir): lepas klaim rate-limit supaya
    // pengguna bisa mencoba lagi sesudah memperbaiki botnya.
    await releaseDelivery(uid, 'test', `test:${date}:${bucket}`);
    return { ok: false, error: 'send_failed' };
  }
  return { ok: true };
}

// --- Perintah /pengingat + tombol inline matikan ---------------

export async function handlePengingat(c: Ctx, arg: string) {
  const cmd = parsePengingatCommand(arg);
  const settings = await loadReminderSettings(c.uid);
  const allSettings = await getSettings(c.uid);
  const haulOptIn = Boolean(parseSettingsJson(allSettings.zakatSettings).haulReminder);
  if (cmd.action === 'status') {
    return send(c.chat, pengingatStatusMessage(settings, haulOptIn), mainKb());
  }
  if (cmd.action === 'unknown') {
    return send(c.chat, settings.lang === 'en'
      ? '🔔 Try <code>/pengingat</code>, <code>/pengingat mati</code>, or <code>/pengingat mati tagihan</code>.'
      : '🔔 Coba <code>/pengingat</code>, <code>/pengingat mati</code>, atau <code>/pengingat mati tagihan</code>.', mainKb());
  }
  const on = cmd.action === 'on';
  // Haul lewat bot tidak bisa dinyalakan bila opt-in zakat di
  // aplikasi mati — jelaskan, jangan diam-diam menyalakan zakat.
  if (on && cmd.kind === 'haul' && !haulOptIn) {
    return send(c.chat, settings.lang === 'en'
      ? '🌙 Turn on the zakat haul reminder in the Zakat panel in MyKeuGuech first, then enable the Telegram channel here or in Settings.'
      : '🌙 Nyalakan dulu pengingat haul di panel Zakat MyKeuGuech, lalu nyalakan kanal Telegram-nya di sini atau di Pengaturan.', mainKb());
  }
  const next = withKindToggled(settings, cmd.kind, on, haulOptIn);
  await saveReminderSettings(c.uid, next);
  const label = cmd.kind === 'all'
    ? (settings.lang === 'en' ? 'All reminders' : 'Semua pengingat')
    : reminderKindLabel(cmd.kind, settings.lang);
  const msg = settings.lang === 'en'
    ? `${on ? '🟢' : '⚪'} <b>${label}</b> ${on ? 'turned on' : 'turned off'}.` +
      (on ? '' : ' You will not receive it again unless you turn it back on.')
    : `${on ? '🟢' : '⚪'} <b>${label}</b> ${on ? 'dinyalakan' : 'dimatikan'}.` +
      (on ? '' : ' Kamu tidak akan menerimanya lagi kecuali menyalakannya kembali.');
  return send(c.chat, msg, mainKb());
}

/** Callback tombol "Matikan ... ini" di pesan pengingat.
 *  Mengembalikan true bila callback ini milik pengingat. */
export async function handleReminderCallback(c: Ctx, data: string): Promise<boolean> {
  const m = data.match(/^rem_off_(weekly|bill|nudge|haul|all)$/);
  if (!m) return false;
  const kind = m[1] as ReminderKind | 'all';
  const settings = await loadReminderSettings(c.uid);
  await saveReminderSettings(c.uid, withKindToggled(settings, kind, false));
  const label = kind === 'all'
    ? (settings.lang === 'en' ? 'All reminders' : 'Semua pengingat')
    : reminderKindLabel(kind, settings.lang);
  await send(c.chat, settings.lang === 'en'
    ? `⚪ <b>${label}</b> turned off. Turn it back on anytime in Settings or with /pengingat.`
    : `⚪ <b>${label}</b> dimatikan. Nyalakan lagi kapan saja di Pengaturan atau lewat /pengingat.`, mainKb());
  return true;
}
