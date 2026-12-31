// Calendar days in Jakarta. SQL repeats eligibility under the profile lock.
export const APP_TIMEZONE = 'Asia/Jakarta';
export const REMINDER_DAYS = [7,14,21,28];
export const SUSPEND_DAY = 20;
export const FINAL_WARNING_DAY = 29;
export const DELETE_DAY = 30;
export const HOLD_LIMIT = 37;

export interface CleanupUser {
  id: string;
  email: string;
  role: string;
  status: string;
  created_at: string | null;
  last_activity_at: string | null;
  last_sign_in_at: string | null;
  deletion_warning_sent_at: string | null;
  suspend_reason?: string | null;
  suspended_at?: string | null;
  dormant_since?: string | null;
  reminder_day?: number | null;
  reminder_at?: string | null;
  final_warning_at?: string | null;
  deletion_claimed_at?: string | null;
  pending?: boolean;
}

export interface AdminNotification {
  type: 'deletion_warning' | 'deletion_done';
  title: string;
  body: string;
}
export function wibDateString(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIMEZONE }).format(d);
}

/**
 * Perubahan terakhir pengguna: yang paling baru dari
 * last_activity_at, last_sign_in_at, created_at.
 * Mengembalikan null bila ketiganya kosong / tidak valid — pemanggil
 * harus memperlakukan pengguna itu sebagai 'skip' (tidak bisa
 * dihitung, jangan ditebak).
 */
export function lastChangeAt(user: CleanupUser): Date | null {
  if (user.status === 'suspended') {
    const frozen = Date.parse(user.dormant_since || '');
    return Number.isFinite(frozen) ? new Date(frozen) : null;
  }
  let best: Date | null = null;
  for (const raw of [user.last_activity_at, user.last_sign_in_at, user.created_at]) {
    if (!raw) continue;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) continue;
    if (!best || d.getTime() > best.getTime()) best = d;
  }
  return best;
}

/**
 * Selisih hari KALENDER di WIB antara lastChange dan now.
 * Kedua tanggal dipotong ke tengah malam WIB dulu, jadi 23:30 WIB
 * kemarin -> 00:30 WIB hari ini = 1 hari, bukan 0.
 */
export function daysInactive(lastChange: Date, now: Date): number {
  const a = Date.parse(wibDateString(lastChange) + 'T00:00:00Z');
  const b = Date.parse(wibDateString(now) + 'T00:00:00Z');
  return Math.floor((b - a) / 86_400_000);
}

/** '28 November 2026' — format tanggal Indonesia di WIB. */
export function formatTanggalId(d: Date): string {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: APP_TIMEZONE,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(d);
}

export function classifyUser(user: CleanupUser, now: Date) {
  const base = lastChangeAt(user);
  const days = base ? daysInactive(base, now) : -1;
  const skip = {action:'skip', days};
  if (!base || user.role !== 'user' || user.deletion_claimed_at || days < 7) return skip;
  const reminder = new Date(user.reminder_at || '');
  const prior = reminder >= base ? user.reminder_day || 0 : 0;
  // Q-26: pengingat 14/21/28 menyusul bila hari tepatnya terlewat (cron
  // mati sehari). Satu pengingat per run; reminder_day = hari kirim, jadi
  // pengingat yang menyusul menutup semua jadwal sebelum hari itu.
  if (user.status === 'active') {
    if (!prior || (days >= 14 && prior < 14)) return {action:'remind', days};
    return days >= SUSPEND_DAY && prior >= 14 && days - prior >= 6 && daysInactive(reminder, now) >= 6 ? {action:'suspend', days} : skip;
  }
  if (user.status !== 'suspended' || user.suspend_reason !== 'dormant_auto') return skip;
  // Saat suspend, advance_dormancy (20261230140000) memajukan dormant_since
  // ke hari ke-20 dan memotong reminder_day ke 20, jadi akun lama ikut
  // jadwal 21/28/29/30 di bawah tanpa cabang khusus.
  const suspended = new Date(user.suspended_at || '');
  if (!(suspended >= base) || daysInactive(suspended, now)<1) return skip;
  if (days < FINAL_WARNING_DAY) {
    const due = Math.max(0, ...REMINDER_DAYS.filter((n) => n >= 21 && n <= days));
    return due && prior < due ? {action:'remind', days} : skip;
  }
  if (!user.final_warning_at) return {action:'warn', days};
  const final = new Date(user.final_warning_at);
  if (!(final > suspended) || daysInactive(base, final)<FINAL_WARNING_DAY ||
      daysInactive(final, now)<1 || days<DELETE_DAY || (user.pending && (days < HOLD_LIMIT || daysInactive(suspended,now) < 9))) return skip;
  return {action:'delete', days};
}

export function deletionNotification(user: CleanupUser, lastChange: Date): AdminNotification {
  const lastActive = formatTanggalId(lastChange);
  return {
    type: 'deletion_done',
    title: `Akun ${user.email} sudah dihapus`,
    body: [
      `Akun ${user.email} sudah dihapus otomatis karena tidak ada perubahan selama ${DELETE_DAY} hari. Terakhir aktif pada ${lastActive}.`,
      '',
      'Seluruh data akun (transaksi, dompet, dan pengaturan) ikut terhapus secara permanen dan tidak bisa dikembalikan.',
      '',
      'Bila penghapusan ini keliru — misalnya pengguna sebenarnya masih memakai akun ini — akun tidak bisa dipulihkan; pengguna perlu mendaftar ulang.',
    ].join('\n'),
  };
}

export type NoticeLang = 'id' | 'en';

/**
 * Bahasa tersimpan pengguna dari settings key 'lang': 'id' atau 'en',
 * mentah atau string JSON. Nilai lain atau kosong = null.
 */
export function storedLang(raw: string | null | undefined): NoticeLang | null {
  let v = String(raw ?? '').trim();
  if (v.startsWith('"')) {
    try { v = String(JSON.parse(v)); } catch { return null; }
  }
  v = v.trim().toLowerCase();
  return v === 'id' || v === 'en' ? v : null;
}

/**
 * Teks advance_dormancy berbentuk 'Indonesia / English'. Bahasa
 * tersimpan memilih satu bagian. Tanpa bahasa tersimpan, atau bila
 * teks tidak terbelah tepat dua, teks dikirim utuh (bagian Indonesia
 * tetap di depan).
 */
export function localizeNotice(text: string, lang: NoticeLang | null): string {
  if (!lang) return text;
  const parts = text.split(' / ');
  if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) return text;
  return (lang === 'en' ? parts[1] : parts[0]).trim();
}
