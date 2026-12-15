// supabase/functions/_shared/supabase-key-from-env.ts
//
// Helper kunci Supabase bersama untuk SEMUA Edge Function
// (B3 pasca-rotasi, 15 Des 2026). Sebelumnya blok ini disalin
// identik 52 baris di 8 file fungsi; sekarang satu sumber di sini
// supaya pagar fail-closed tidak bisa berubah di satu fungsi saja.
// Perilaku persis sama dengan salinan lama — jangan longgarkan
// tanpa tes di tests/shared-supabase-key.test.js.
//
// Kunci kanonis bernama "default" (lihat docs/ROTASI-KUNCI.md
// bagian B2): helper hanya membaca nama "default" dari JSON env
// SUPABASE_PUBLISHABLE_KEYS / SUPABASE_SECRET_KEYS, tidak pernah
// memilih kunci bernama lain secara sembarang.
//
// Deploy: file ini wajib ikut ter-bundle ke tiap fungsi.
// `supabase functions deploy <slug>` (CLI) menyertakan _shared
// otomatis; deploy lewat Management API harus menyebut file ini
// dengan path relatifnya, bukan nama file saja.

// Kesiapan kunci format baru (rotasi K1, 15 Des 2026): runtime Edge
// menyuntikkan SUPABASE_PUBLISHABLE_KEYS / SUPABASE_SECRET_KEYS
// sebagai JSON per nama kunci ({"default": "sb_..."}) sesudah kunci
// baru dibuat di dashboard. Utamakan kunci baru itu; selama belum
// ada, jatuh ke env legacy SUPABASE_ANON_KEY /
// SUPABASE_SERVICE_ROLE_KEY supaya deploy kode ini tidak mengubah
// kunci aktif sebelum Liandi membuat kunci baru. Nilai kunci tidak
// pernah di-log. Lihat docs/ROTASI-KUNCI.md.
export function supabaseKeyFromEnv(jsonName: string, legacyName: string, expectedPrefix: string): string | undefined {
  const raw = Deno.env.get(jsonName);
  if (raw) {
    let candidate: string | undefined;
    try {
      const parsed = JSON.parse(raw);
      // Hanya nama terdaftar "default"; jangan pernah memilih
      // kunci sembarang (Object.values) bila default tidak ada.
      if (parsed && typeof parsed === 'object' && typeof parsed.default === 'string') {
        candidate = parsed.default;
      }
    } catch (_) {
      if (/^sb_(publishable|secret)_/.test(raw)) candidate = raw;
    }
    if (candidate) {
      // Prefix tertukar = salah pasang: gagal tertutup, JANGAN
      // jatuh ke kunci legacy (bisa menghidupkan kunci bocor).
      return candidate.startsWith(expectedPrefix) ? candidate : undefined;
    }
    // Env kunci baru ADA tapi isinya tidak valid/tanpa
    // "default": gagal tertutup, jangan menebak dan jangan
    // jatuh ke legacy.
    return undefined;
  }
  const legacy = Deno.env.get(legacyName) || undefined;
  if (!legacy) return undefined;
  if (legacy.startsWith('sb_')) {
    return legacy.startsWith(expectedPrefix) ? legacy : undefined;
  }
  // JWT legacy: periksa klaim role bila terbaca; anon di
  // tempat secret (atau sebaliknya) ditolak.
  const parts = legacy.split('.');
  if (parts.length === 3 && parts[0].startsWith('eyJ')) {
    try {
      const payload = JSON.parse(
        atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
      const expectedRole = expectedPrefix === 'sb_secret_' ? 'service_role' : 'anon';
      if (payload && typeof payload.role === 'string' && payload.role !== expectedRole) {
        return undefined;
      }
    } catch (_) { /* bukan JWT terbaca: platform yang menolak */ }
  }
  return legacy;
}
export const supabasePublishableKey = () =>
  supabaseKeyFromEnv('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY', 'sb_publishable_');
export const supabaseSecretKey = () =>
  supabaseKeyFromEnv('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY', 'sb_secret_');
