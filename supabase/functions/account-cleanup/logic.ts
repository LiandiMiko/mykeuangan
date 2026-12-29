// Calendar days in Jakarta. SQL repeats eligibility under the profile lock.
export const APP_TIMEZONE = 'Asia/Jakarta';
export const REMINDER_DAYS = [7,14,21,28];
export const SUSPEND_DAY = 20;
export const FINAL_WARNING_DAY = 29;
export const DELETE_DAY = 30;
export const HOLD_LIMIT = 37;
// D1: suspend minimal 6 hari sesudah pengingat terakhir (jarak 14 -> 20).
export const SUSPEND_GAP = 6;
// Permintaan buka akun menahan hapus sampai hari ke-37 dan paling
// sedikit 9 hari sesudah suspend (sama dengan advance_dormancy).
export const HOLD_AFTER_SUSPEND = 9;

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

/** Tanggal penghapusan = perubahan terakhir + DELETE_DAY hari kalender. */
export function deletionDate(lastChange: Date): Date {
  return new Date(lastChange.getTime() + DELETE_DAY * 86_400_000);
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

// Penyaring awal yang meniru advance_dormancy. Keputusan final tetap di
// SQL (di bawah kunci profil); fungsi ini hanya mengurangi panggilan RPC
// dan pekerjaan yang pasti ditolak.
export function classifyUser(user: CleanupUser, now: Date) {
  const base = lastChangeAt(user);
  const days = base ? daysInactive(base, now) : -1;
  const skip = {action:'skip', days};
  if (!base || user.role !== 'user' || user.deletion_claimed_at || days < 7) return skip;
  const reminder = new Date(user.reminder_at || '');
  const prior = reminder >= base ? user.reminder_day || 0 : 0;
  if (user.status === 'active') {
    if (!prior || (days === 14 && prior < 14)) return {action:'remind', days};
    // D1: akun lama yang baru diingatkan (mis. hari ke-100) menunggu
    // SUSPEND_GAP hari, sama seperti akun normal dari hari 14 ke 20.
    return days >= SUSPEND_DAY && days - prior >= SUSPEND_GAP && daysInactive(reminder, now)>0
      ? {action:'suspend', days} : skip;
  }
  if (user.status !== 'suspended' || user.suspend_reason !== 'dormant_auto') return skip;
  const suspended = new Date(user.suspended_at || '');
  if (!(suspended >= base) || daysInactive(suspended, now)<1) return skip;
  if (days < FINAL_WARNING_DAY) {
    return REMINDER_DAYS.includes(days) && days >= 21 && prior < days ? {action:'remind', days} : skip;
  }
  if (!user.final_warning_at) return {action:'warn', days};
  const final = new Date(user.final_warning_at);
  const held = user.pending && (days < HOLD_LIMIT || daysInactive(suspended, now) < HOLD_AFTER_SUSPEND);
  if (!(final > suspended) || daysInactive(base, final)<FINAL_WARNING_DAY ||
      daysInactive(final, now)<1 || days<DELETE_DAY || held) return skip;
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
