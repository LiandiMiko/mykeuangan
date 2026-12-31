// Kurs valas harian (v3.40, migrasi 20261230130000_fx_rates_daily).
//
// Fungsi murni untuk job 'fx_rates' di jobs.ts: daftar URL sumber dan
// validasi payload currency-api. Tidak ada akses jaringan/DB di sini,
// supaya aturan tolak-nilai-aneh bisa dites tanpa Deno
// (tests/v340-kurs-otomatis.test.js).
//
// Hasil job hanya USULAN di layar Pengaturan. Kurs yang dipakai
// konversi tetap kurs tersimpan pengguna (settings currencyRatesManual)
// dan baru berubah saat pengguna menekan "Pakai".

// Mata uang fiat ISO 4217 yang diambil tiap hari. USDT/USDC (dompet
// kripto) sengaja tidak ikut: kolom currency di tabel dibatasi kode
// tiga huruf.
export const FX_CURRENCIES = ['USD', 'SGD', 'MYR', 'EUR', 'JPY', 'SAR', 'AUD', 'CNY', 'GBP'] as const;

// Rentang wajar Rupiah per 1 unit (kira-kira setengah s.d. dua kali
// kurs akhir 2026). Nilai di luar rentang dianggap data penyedia rusak
// dan menggagalkan seluruh run: lebih baik tidak ada usulan baru
// daripada usulan yang salah.
export const FX_RATE_BOUNDS: Record<string, readonly [number, number]> = {
  USD: [8000, 40000],
  SGD: [5000, 30000],
  MYR: [1500, 9000],
  EUR: [8000, 45000],
  JPY: [40, 300],
  SAR: [2000, 11000],
  AUD: [4000, 25000],
  CNY: [1000, 5500],
  GBP: [10000, 50000],
};

export const FX_SOURCE = 'currency-api';
// Payload lebih tua dari ini (relatif tanggal WIB hari ini) ditolak.
export const FX_MAX_AGE_DAYS = 3;
export const FX_KEEP_DAYS = 90;
// Review L1 (v3.40): rentang FX_RATE_BOUNDS longgar (sekitar 0,5–2x),
// jadi sumber yang dibajak masih bisa lolos. Kurs baru juga dibanding
// kurs tersimpan terakhir per mata uang (paling lama 30 hari ke
// belakang): selisih lebih dari 10% menggagalkan run tanpa menulis.
export const FX_MAX_DAILY_CHANGE = 0.10;
export const FX_PREVIOUS_LOOKBACK_DAYS = 30;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function isoDayToUtcMs(iso: string): number | null {
  if (!ISO_DAY.test(iso)) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d);
  const back = new Date(ms).toISOString().slice(0, 10);
  return back === iso ? ms : null;
}

function shiftIsoDay(iso: string, deltaDays: number): string | null {
  const ms = isoDayToUtcMs(iso);
  if (ms === null) return null;
  return new Date(ms + deltaDays * 86400000).toISOString().slice(0, 10);
}

// Tanggal yang dicoba berurutan: hari ini lalu kemarin (WIB). Data
// currency-api untuk hari ini bisa belum terbit saat job jalan pagi.
export function fxCandidateDates(todayIso: string): string[] {
  const yesterday = shiftIsoDay(todayIso, -1);
  if (!yesterday) return [];
  return [todayIso, yesterday];
}

// URL bertanggal (snapshot tidak berubah untuk tanggal itu), bukan
// @latest: dua mirror resmi currency-api. Versi terpin
// CURRENCY_API_VERSION di jobs.ts tidak dipakai di sini karena isinya
// beku di tanggal 2026-11-27.
export function fxSourceUrls(dateIso: string): string[] {
  if (isoDayToUtcMs(dateIso) === null) return [];
  return [
    `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${dateIso}/v1/currencies/idr.min.json`,
    `https://${dateIso}.currency-api.pages.dev/v1/currencies/idr.min.json`,
  ];
}

export type FxRow = {
  currency: string;
  rate_date: string;
  rate_idr: number;
  source: string;
  fetched_at: string;
};

export type FxParseResult = { ok: true; rows: FxRow[] } | { ok: false; error: string };

// Payload currency-api: { date: 'YYYY-MM-DD', idr: { usd: 0.0000542, ... } }
// dengan nilai = unit valas per 1 Rupiah. Kurs Rupiah per 1 unit =
// 1 / nilai, dibulatkan 4 desimal. Semua mata uang wajib ada dan
// wajar; satu saja hilang/aneh = seluruh payload ditolak (tidak ada
// penulisan sebagian).
export function parseFxPayload(
  json: unknown,
  opts: { todayIso: string; fetchedAt: string; expectedDate?: string; currencies?: readonly string[] },
): FxParseResult {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return { ok: false, error: 'payload bukan objek' };
  const body = json as { date?: unknown; idr?: unknown };
  const date = typeof body.date === 'string' ? body.date : '';
  const dateMs = isoDayToUtcMs(date);
  if (dateMs === null) return { ok: false, error: 'tanggal payload tidak valid' };
  if (opts.expectedDate && date !== opts.expectedDate) {
    return { ok: false, error: `tanggal payload ${date} tidak sama dengan ${opts.expectedDate}` };
  }
  const todayMs = isoDayToUtcMs(opts.todayIso);
  if (todayMs === null) return { ok: false, error: 'tanggal hari ini tidak valid' };
  if (dateMs > todayMs) return { ok: false, error: `tanggal payload ${date} di masa depan` };
  if (todayMs - dateMs > FX_MAX_AGE_DAYS * 86400000) return { ok: false, error: `payload ${date} terlalu lama` };
  const fetchedMs = Date.parse(opts.fetchedAt);
  if (!Number.isFinite(fetchedMs)) return { ok: false, error: 'fetched_at tidak valid' };
  const fetchedAt = new Date(fetchedMs).toISOString();
  if (!body.idr || typeof body.idr !== 'object' || Array.isArray(body.idr)) {
    return { ok: false, error: 'payload tanpa tabel idr' };
  }
  const table = body.idr as Record<string, unknown>;
  const rows: FxRow[] = [];
  const bad: string[] = [];
  for (const code of opts.currencies ?? FX_CURRENCIES) {
    const bounds = FX_RATE_BOUNDS[code];
    const raw = table[code.toLowerCase()];
    const perIdr = typeof raw === 'number' ? raw : NaN;
    if (!bounds || !Number.isFinite(perIdr) || perIdr <= 0) { bad.push(code); continue; }
    const rate = Math.round((1 / perIdr) * 10000) / 10000;
    if (!Number.isFinite(rate) || rate < bounds[0] || rate > bounds[1]) { bad.push(code); continue; }
    rows.push({ currency: code, rate_date: date, rate_idr: rate, source: FX_SOURCE, fetched_at: fetchedAt });
  }
  if (bad.length) return { ok: false, error: `kurs hilang/di luar rentang: ${bad.join(',')}` };
  return { ok: true, rows };
}

// Batas bawah tanggal baris pembanding (rate_date >= nilai ini).
export function fxPreviousSince(rateDate: string): string | null {
  return shiftIsoDay(rateDate, -FX_PREVIOUS_LOOKBACK_DAYS);
}

export type FxPreviousRow = { currency: string; rate_idr: number | string; rate_date: string };

// Bandingkan kurs baru dengan baris tersimpan terakhir per mata uang
// yang tanggalnya SEBELUM rate_date baru (jalan ulang di hari yang
// sama tidak membandingkan diri sendiri). Mata uang tanpa baris lama
// lolos. Satu saja berubah > maxChange = seluruh run ditolak; pesan
// error (masuk cron_job_runs) menyebut mata uang, persen, dan tanggal
// pembandingnya.
export function compareFxWithPrevious(
  rows: FxRow[],
  previous: FxPreviousRow[],
  maxChange: number = FX_MAX_DAILY_CHANGE,
): { ok: true } | { ok: false; error: string } {
  const latest = new Map<string, { rate: number; date: string }>();
  for (const p of Array.isArray(previous) ? previous : []) {
    const rate = Number(p && p.rate_idr);
    const date = String((p && p.rate_date) || '').slice(0, 10);
    if (!p || !Number.isFinite(rate) || rate <= 0 || isoDayToUtcMs(date) === null) continue;
    const cur = latest.get(p.currency);
    if (!cur || date > cur.date) latest.set(p.currency, { rate, date });
  }
  const jumps: string[] = [];
  for (const r of rows) {
    const prev = latest.get(r.currency);
    if (!prev || prev.date >= r.rate_date) continue;
    const change = r.rate_idr / prev.rate - 1;
    if (Math.abs(change) > maxChange + 1e-9) {
      jumps.push(`${r.currency} ${change > 0 ? '+' : ''}${(change * 100).toFixed(1)}% dari ${prev.date}`);
    }
  }
  if (jumps.length) {
    return { ok: false, error: `perubahan kurs > ${Math.round(maxChange * 100)}% dibanding kurs tersimpan: ${jumps.join(', ')}` };
  }
  return { ok: true };
}

// Sumber kedua independen (G8): kurs referensi ECB lewat Frankfurter.
// currency-api dan ECB tidak berbagi jalur distribusi, jadi sumber
// pertama yang dibajak tidak lolos hanya karena masih di dalam
// FX_RATE_BOUNDS dan di bawah 10% dari kemarin. ECB tidak menerbitkan
// SAR dan tidak terbit di akhir pekan/libur; mata uang yang absen
// dilewati dan tanggal ECB boleh tertinggal FX_SECOND_MAX_LAG_DAYS.
export const FX_SECOND_SOURCE = 'frankfurter-ecb';
export const FX_CROSS_TOLERANCE = 0.02;
export const FX_SECOND_MAX_LAG_DAYS = 5;

export function fxSecondSourceUrl(dateIso: string): string | null {
  if (isoDayToUtcMs(dateIso) === null) return null;
  const symbols = ['IDR', ...FX_CURRENCIES.filter((c) => c !== 'EUR')].join(',');
  return `https://api.frankfurter.dev/v1/${dateIso}?base=EUR&symbols=${symbols}`;
}

export type FxSecondOpinion = { ok: true; date: string; rates: Record<string, number> } | { ok: false; error: string };

// Payload Frankfurter: { base: 'EUR', date: 'YYYY-MM-DD', rates: { IDR: 19604.82, USD: 1.0597, ... } }
// dengan nilai = unit mata uang per 1 EUR. Rupiah per 1 unit X =
// IDR / X; untuk EUR langsung nilai IDR.
export function parseSecondSourcePayload(json: unknown, opts: { expectedDate: string }): FxSecondOpinion {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return { ok: false, error: 'payload bukan objek' };
  const body = json as { base?: unknown; date?: unknown; rates?: unknown };
  if (body.base !== 'EUR') return { ok: false, error: 'base bukan EUR' };
  const date = typeof body.date === 'string' ? body.date : '';
  const dateMs = isoDayToUtcMs(date);
  const expectedMs = isoDayToUtcMs(opts.expectedDate);
  if (dateMs === null || expectedMs === null) return { ok: false, error: 'tanggal tidak valid' };
  if (dateMs > expectedMs) return { ok: false, error: `tanggal ${date} sesudah ${opts.expectedDate}` };
  if (expectedMs - dateMs > FX_SECOND_MAX_LAG_DAYS * 86400000) return { ok: false, error: `data ${date} terlalu lama` };
  if (!body.rates || typeof body.rates !== 'object' || Array.isArray(body.rates)) return { ok: false, error: 'payload tanpa rates' };
  const table = body.rates as Record<string, unknown>;
  const idrPerEur = typeof table.IDR === 'number' ? table.IDR : NaN;
  if (!Number.isFinite(idrPerEur) || idrPerEur <= 0) return { ok: false, error: 'IDR tidak ada' };
  const rates: Record<string, number> = {};
  for (const code of FX_CURRENCIES) {
    if (code === 'EUR') { rates.EUR = idrPerEur; continue; }
    const perEur = typeof table[code] === 'number' ? table[code] as number : NaN;
    if (Number.isFinite(perEur) && perEur > 0) rates[code] = idrPerEur / perEur;
  }
  return { ok: true, date, rates };
}

// Bandingkan baris sumber pertama dengan pendapat kedua. Mata uang yang
// tidak ada di sumber kedua dilewati (mis. SAR); satu saja berbeda lebih
// dari tolerance = run ditolak tanpa menulis.
export function crossCheckFx(
  rows: FxRow[],
  second: { date: string; rates: Record<string, number> },
  tolerance: number = FX_CROSS_TOLERANCE,
): { ok: true; compared: string[]; skipped: string[] } | { ok: false; error: string } {
  const compared: string[] = [];
  const skipped: string[] = [];
  const off: string[] = [];
  for (const r of rows) {
    const ref = second.rates[r.currency];
    if (!Number.isFinite(ref) || ref <= 0) { skipped.push(r.currency); continue; }
    compared.push(r.currency);
    const diff = r.rate_idr / ref - 1;
    if (Math.abs(diff) > tolerance + 1e-9) {
      off.push(`${r.currency} ${diff > 0 ? '+' : ''}${(diff * 100).toFixed(1)}%`);
    }
  }
  if (off.length) {
    return {
      ok: false,
      error: `beda > ${Math.round(tolerance * 100)}% dari ${FX_SECOND_SOURCE} ${second.date}: ${off.join(', ')}`,
    };
  }
  return { ok: true, compared, skipped };
}
