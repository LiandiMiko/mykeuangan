// supabase/functions/account-cleanup/logic.ts
// ============================================================
// Logika MURNI fitur admin: hapus otomatis akun dormant +
// peringatan H-1 ke PENGGUNA sendiri + salinan notifikasi admin
// (audit semua skill 10 Des 2026, Kritis 1).
//
// Peringatan semula hanya masuk admin_notifications (hanya
// terlihat admin) — pengguna yang akan dihapus tidak pernah
// diperingatkan. Sekarang peringatan utama ditulis ke
// user_notifications milik pengguna (dibaca di aplikasi) dan
// dikirim juga lewat bot Telegram bila terpasang; admin tetap
// menerima salinannya di admin_notifications. Penulisan ke
// tabel/pengiriman tinggal di index.ts; file ini membangun isi
// pesannya (Bahasa Indonesia ramah awam).
//
// File ini SENGAJA tanpa import dan tanpa Deno/global lain: hanya
// Date + Intl. Sintaks TypeScript-nya erasable saja (tanpa enum,
// namespace, atau parameter properties) supaya `node --test` bisa
// me-require() file ini langsung (Node >= 22.18 type stripping)
// dan logika bisa diuji tanpa men-deploy edge function.
// Semua I/O (Supabase, Deno env) tinggal di index.ts.
//
// Aturan (sesuai spesifikasi koordinator):
// - "Perubahan terakhir" = yang paling baru dari last_activity_at
//   (perubahan data), last_sign_in_at (login), created_at.
// - Kandidat HANYA status='active' dan role != 'admin'. Admin /
//   pemilik DIKECUALIKAN; suspended juga dikecualikan (admin
//   menghapus akun suspended secara manual).
// - Peringatan H-1: tidak aktif >= 6 hari DAN < 7 hari DAN belum
//   pernah diperingatkan (deletion_warning_sent_at IS NULL).
//   deletion_warning_sent_at kini berarti "peringatan (notifikasi
//   in-app) sudah dibuat", bukan lagi "email sudah terkirim".
// - Hapus: tidak aktif >= 7 hari DAN sudah pernah diperingatkan
//   (deletion_warning_sent_at terisi). Pengguna hari ke-7+ yang
//   BELUM sempat diperingatkan — mis. insert notifikasi gagal di
//   hari ke-6 — mendapat peringatan TERLAMBAT dulu dan baru
//   dihapus pada run berikutnya (paling cepat sehari sesudah
//   peringatan), supaya tidak ada akun yang dihapus tanpa pernah
//   diperingatkan. Konsekuensinya: bila insert notifikasi selalu
//   gagal, flag tidak pernah diset, dan tidak ada akun yang
//   dihapus — fail-closed, bukan hapus diam-diam.
// - Aktivitas yang terhitung: login/sinkronisasi aplikasi
//   (touch_own_activity) DAN setiap tulis transaksi/transfer —
//   termasuk lewat bot Telegram dan eksekusi recurring server —
//   lewat trigger database (migrasi 20261210010000). Keduanya
//   juga mereset deletion_warning_sent_at.
// - Flag peringatan BASI (deletion_warning_sent_at lebih tua dari
//   perubahan terakhir pengguna) TIDAK berlaku: pengguna yang
//   aktif lagi sesudah diperingatkan harus diperingatkan ulang
//   dari awal pada masa dorman berikutnya, bukan langsung dihapus
//   berdasarkan peringatan lama.
// - "Hari" dihitung sebagai hari KALENDER di WIB (Asia/Jakarta),
//   bukan 24 jam mentah: akun yang terakhir aktif kemarin pukul
//   23:30 WIB sudah dihitung 1 hari tidak aktif keesokan paginya.
//   Batas hari berganti tepat tengah malam WIB.
// ============================================================

export const APP_TIMEZONE = 'Asia/Jakarta';
// Ambang dorman (hari kalender WIB). Keputusan Liandi (10 Des 2026):
// ambang TETAP 7 hari, yang penting pengguna diperingatkan hari ke-6.
// Ubah HANYA di sini, dan sesuaikan pengungkapan di
// web/privacy.html + web/terms.html.
export const WARNING_DAY = 6;
export const DELETE_DAY = 7;

/** Satu baris gabungan profiles + auth.users untuk satu pengguna. */
export interface CleanupUser {
  id: string;
  email: string;
  role: string;
  status: string;
  created_at: string | null;
  last_activity_at: string | null;
  last_sign_in_at: string | null;
  deletion_warning_sent_at: string | null;
}

export type CleanupAction = 'warn' | 'delete' | 'skip';

export interface Classification {
  action: CleanupAction;
  /** Hari kalender penuh tidak aktif di WIB (-1 bila tanggal tak diketahui). */
  daysInactive: number;
  /** Perubahan terakhir (login atau perubahan data), null bila tak ada. */
  lastChange: Date | null;
  reason: string;
}

export interface CleanupSelection {
  warn: CleanupUser[];
  delete: CleanupUser[];
  /** Pengguna yang diperiksa tetapi tidak masuk warn/delete. */
  skipped: number;
}

/** Isi satu baris admin_notifications (type + title + body). */
export interface AdminNotification {
  type: 'deletion_warning' | 'deletion_done';
  title: string;
  body: string;
}

/** Isi satu baris user_notifications milik pengguna. */
export interface UserNotification {
  type: 'deletion_warning';
  title: string;
  body: string;
}

/**
 * Peringatan dianggap SAH hanya bila dibuat sesudah perubahan
 * terakhir pengguna. Flag yang lebih tua dari lastChange adalah
 * sisa masa dorman sebelumnya (pengguna sempat aktif lagi) dan
 * tidak boleh dipakai untuk menghapus tanpa peringatan baru.
 */
export function hasValidWarning(user: CleanupUser, lastChange: Date): boolean {
  if (!user.deletion_warning_sent_at) return false;
  const warnedAt = new Date(user.deletion_warning_sent_at);
  if (Number.isNaN(warnedAt.getTime())) return false;
  return warnedAt.getTime() >= lastChange.getTime();
}

/** Tanggal kalender 'YYYY-MM-DD' dari sebuah Date, di zona WIB. */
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

/**
 * Tanggal run harian berikutnya (+24 jam) — dipakai sebagai tanggal
 * penghapusan pada peringatan TERLAMBAT (pengguna sudah >= 7 hari
 * tapi belum pernah diperingatkan): penghapusannya terjadi pada run
 * besok, jadi tanggal yang dijanjikan di notifikasi adalah besok.
 */
export function nextDayDate(d: Date): Date {
  return new Date(d.getTime() + 86_400_000);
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

/**
 * Klasifikasi satu pengguna pada saat `now`.
 * Urutan pengecekan penting: status/role dulu (pengecualian mutlak),
 * lalu hitung hari. Ambang hapus (>= 7) mensyaratkan peringatan
 * sudah dibuat (deletion_warning_sent_at terisi) — pengguna hari
 * ke-7+ yang belum sempat diperingatkan masuk 'warn' (peringatan
 * terlambat), bukan 'delete', supaya tidak ada yang dihapus tanpa
 * pernah diperingatkan.
 */
export function classifyUser(user: CleanupUser, now: Date): Classification {
  if (user.status !== 'active') {
    return { action: 'skip', daysInactive: -1, lastChange: null, reason: 'status-bukan-active' };
  }
  if (user.role === 'admin') {
    return { action: 'skip', daysInactive: -1, lastChange: null, reason: 'admin-dikecualikan' };
  }
  const lastChange = lastChangeAt(user);
  if (!lastChange) {
    return { action: 'skip', daysInactive: -1, lastChange: null, reason: 'tanggal-perubahan-tidak-diketahui' };
  }
  const days = daysInactive(lastChange, now);
  const warned = hasValidWarning(user, lastChange);
  if (days >= DELETE_DAY) {
    if (!warned) {
      return { action: 'warn', daysInactive: days, lastChange, reason: 'tidak-aktif-7-hari-belum-diperingatkan' };
    }
    return { action: 'delete', daysInactive: days, lastChange, reason: 'tidak-aktif-7-hari' };
  }
  if (days >= WARNING_DAY) {
    if (warned) {
      return { action: 'skip', daysInactive: days, lastChange, reason: 'sudah-diperingatkan' };
    }
    return { action: 'warn', daysInactive: days, lastChange, reason: 'tidak-aktif-6-hari' };
  }
  return { action: 'skip', daysInactive: days, lastChange, reason: 'masih-aktif' };
}

/** Hasil revalidasi sesaat sebelum deleteUser (lihat revalidateDeletion). */
export interface RevalidationResult {
  /** true HANYA bila penghapusan boleh dilanjutkan. */
  ok: boolean;
  /** Alasan mesin: 'revalidasi-lolos' atau sebab pembatalan. */
  reason: string;
  /** Klasifikasi data segar (null bila data segar tidak ada). */
  classification: Classification | null;
}

/** Samakan dua cap waktu walau format stringnya beda (+07:00 vs Z). */
function sameTimestamp(a: string | null, b: string | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const ta = new Date(a).getTime();
  const tb = new Date(b).getTime();
  if (Number.isNaN(ta) || Number.isNaN(tb)) return false;
  return ta === tb;
}

/** true bila cap waktu `fresh` lebih baru dari `snapshot`. */
function isNewer(fresh: string | null, snapshot: string | null): boolean {
  if (!fresh) return false;
  if (!snapshot) return true;
  const tf = new Date(fresh).getTime();
  const ts = new Date(snapshot).getTime();
  if (Number.isNaN(tf)) return false;
  if (Number.isNaN(ts)) return true;
  return tf > ts;
}

/**
 * Revalidasi sesaat sebelum deleteUser (temuan S2 auditor penantang
 * 10 Des 2026): kandidat dipilih dari snapshot awal run, tetapi run
 * bisa berjalan lama (peringatan Telegram timeout 10 dtk per akun),
 * dan pengguna yang masuk / mencatat lewat bot / transaksi rutin
 * berjalan DI TENGAH run tidak boleh ikut terhapus.
 *
 * Pemanggil (index.ts) membaca ulang profil + last_sign_in_at tepat
 * sebelum menghapus dan menyerahkan hasilnya ke sini. FAIL-CLOSED:
 * data segar tidak ada, id beda, peringatan hilang/basi, aktivitas
 * atau login baru, data berubah sejak snapshot, atau klasifikasi
 * segar bukan lagi 'delete' — semuanya membatalkan penghapusan
 * pengguna itu (run berikutnya menilai ulang dari awal). Kegagalan
 * MEMBACA data segar ditangani pemanggil dengan cara yang sama:
 * tidak menghapus.
 *
 * Perbandingan snapshot ketat disengaja: perubahan apa pun pada
 * field penentu (role/status/email/cap waktu) membatalkan, walau
 * pengguna tampak masih dorman — menghapus akun adalah tindakan
 * tak-terbalikkan, menunda sehari tidak merugikan siapa pun.
 */
export function revalidateDeletion(
  candidate: CleanupUser,
  fresh: CleanupUser | null | undefined,
  now: Date,
): RevalidationResult {
  if (!fresh) {
    return { ok: false, reason: 'revalidasi-profil-tidak-ditemukan', classification: null };
  }
  if (fresh.id !== candidate.id) {
    return { ok: false, reason: 'revalidasi-id-berbeda', classification: null };
  }
  // Aktivitas baru di tengah run: tulis transaksi/transfer (termasuk
  // bot Telegram + recurring server) menyentuh last_activity_at dan
  // mereset flag peringatan lewat trigger — keduanya tertangkap di
  // sini walau klasifikasi segar kebetulan masih 'delete'.
  if (isNewer(fresh.last_activity_at, candidate.last_activity_at)) {
    return { ok: false, reason: 'revalidasi-aktivitas-baru', classification: classifyUser(fresh, now) };
  }
  if (isNewer(fresh.last_sign_in_at, candidate.last_sign_in_at)) {
    return { ok: false, reason: 'revalidasi-login-baru', classification: classifyUser(fresh, now) };
  }
  const classification = classifyUser(fresh, now);
  const lastChange = classification.lastChange;
  if (!fresh.deletion_warning_sent_at) {
    return { ok: false, reason: 'revalidasi-peringatan-hilang', classification };
  }
  if (lastChange && !hasValidWarning(fresh, lastChange)) {
    return { ok: false, reason: 'revalidasi-peringatan-basi', classification };
  }
  if (classification.action !== 'delete') {
    return { ok: false, reason: 'revalidasi-tidak-lagi-kandidat-hapus:' + classification.reason, classification };
  }
  // Masih kandidat hapus, tetapi data penentu berubah sejak daftar
  // kandidat dibuat (mis. role/status/email/flag diganti admin di
  // tengah run): batalkan, nilai ulang run berikutnya.
  const changed =
    fresh.role !== candidate.role ? 'role'
    : fresh.status !== candidate.status ? 'status'
    : fresh.email !== candidate.email ? 'email'
    : !sameTimestamp(fresh.created_at, candidate.created_at) ? 'created_at'
    : !sameTimestamp(fresh.last_activity_at, candidate.last_activity_at) ? 'last_activity_at'
    : !sameTimestamp(fresh.last_sign_in_at, candidate.last_sign_in_at) ? 'last_sign_in_at'
    : !sameTimestamp(fresh.deletion_warning_sent_at, candidate.deletion_warning_sent_at) ? 'deletion_warning_sent_at'
    : null;
  if (changed) {
    return { ok: false, reason: 'revalidasi-data-berubah:' + changed, classification };
  }
  return { ok: true, reason: 'revalidasi-lolos', classification };
}

/** Pisahkan daftar pengguna menjadi yang diperingatkan / dihapus / dilewati. */
export function selectCandidates(users: CleanupUser[], now: Date): CleanupSelection {
  const warn: CleanupUser[] = [];
  const toDelete: CleanupUser[] = [];
  let skipped = 0;
  for (const user of users) {
    const c = classifyUser(user, now);
    if (c.action === 'warn') warn.push(user);
    else if (c.action === 'delete') toDelete.push(user);
    else skipped++;
  }
  return { warn, delete: toDelete, skipped };
}

/**
 * Notifikasi peringatan H-1 untuk admin (dibuat saat pengguna
 * tidak aktif 6 hari, atau terlambat bila pengguna sudah >= 7
 * hari tapi belum pernah diperingatkan). `daysInactive` dan
 * `delDate` diparameterisasi supaya isi notifikasi jujur pada
 * kasus terlambat: jumlah hari yang disebut adalah hari
 * sebenarnya, dan tanggal penghapusan adalah tanggal run
 * berikutnya (besok), bukan tanggal yang sudah lewat.
 * Notifikasi ini ditujukan ke ADMIN (bukan ke pengguna yang
 * bersangkutan) — karena itu menyebut email target dan cara
 * pengguna mempertahankan akunnya.
 */
export function warningNotification(
  user: CleanupUser,
  lastChange: Date,
  daysInactive: number,
  delDate: Date,
): AdminNotification {
  const lastActive = formatTanggalId(lastChange);
  const delDateStr = formatTanggalId(delDate);
  return {
    type: 'deletion_warning',
    title: `Akun ${user.email} akan dihapus besok`,
    body: [
      `Akun ${user.email} sudah ${daysInactive} hari tidak ada perubahan. Terakhir aktif pada ${lastActive}.`,
      '',
      `Bila tidak ada aktivitas, akun ini akan dihapus otomatis pada ${delDateStr}, dan seluruh datanya (transaksi, dompet, dan pengaturan) akan ikut terhapus secara permanen dan tidak bisa dikembalikan.`,
      '',
      `Pengguna masih bisa mempertahankan akunnya dengan membuka aplikasi MyKeuGuech dan melakukan perubahan apa pun sebelum ${delDateStr} — misalnya mencatat transaksi atau mengubah pengaturan. Login saja sudah cukup untuk membatalkan penghapusan ini.`,
    ].join('\n'),
  };
}

/**
 * Peringatan H-1 untuk PENGGUNA sendiri (baris user_notifications,
 * ditampilkan di aplikasi saat pengguna masuk). Nada ramah awam:
 * sebut apa yang terjadi, kapan, dan cara mempertahankan akun —
 * termasuk bahwa mencatat lewat bot Telegram dan transaksi rutin
 * otomatis juga terhitung aktivitas.
 */
export function userWarningNotification(
  user: CleanupUser,
  lastChange: Date,
  daysInactive: number,
  delDate: Date,
): UserNotification {
  const lastActive = formatTanggalId(lastChange);
  const delDateStr = formatTanggalId(delDate);
  return {
    type: 'deletion_warning',
    title: 'Akunmu akan dihapus besok bila tidak ada aktivitas',
    body: [
      `Halo, akun MyKeuGuech kamu (${user.email}) sudah ${daysInactive} hari tidak ada aktivitas. Terakhir aktif pada ${lastActive}.`,
      '',
      `Supaya akun yang benar-benar ditinggalkan tidak menumpuk, akun yang tidak aktif selama ${DELETE_DAY} hari akan dihapus otomatis pada ${delDateStr}, beserta seluruh datanya (transaksi, dompet, dan pengaturan) secara permanen dan tidak bisa dikembalikan.`,
      '',
      'Mempertahankan akun ini gampang: cukup buka aplikasi MyKeuGuech dan masuk sebelum tanggal itu. Mencatat transaksi — termasuk lewat bot Telegram — atau transaksi rutin otomatis yang berjalan juga terhitung aktivitas dan membatalkan penghapusan ini.',
      '',
      'Kalau kamu memang sudah tidak memakai akun ini, abaikan saja pesan ini. Kamu juga bisa mengekspor datamu dulu lewat menu Laporan & Ekspor di aplikasi.',
    ].join('\n'),
  };
}

/** Teks peringatan yang sama untuk bot Telegram (teks polos). */
export function telegramWarningText(
  user: CleanupUser,
  lastChange: Date,
  daysInactive: number,
  delDate: Date,
): string {
  const notif = userWarningNotification(user, lastChange, daysInactive, delDate);
  return `⚠️ ${notif.title}\n\n${notif.body}`;
}

/**
 * Notifikasi konfirmasi sesudah akun dihapus (dibuat SETELAH
 * admin.deleteUser sukses; target_email dicatat SEBELUM
 * penghapusan karena setelah itu alamat sudah tidak ada di
 * database). Baris ini sengaja bertahan di admin_notifications
 * sebagai bukti penghapusan.
 */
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
