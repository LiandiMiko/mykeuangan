// supabase/functions/_shared/telegram-fetch.ts
//
// Satu-satunya pintu fetch ke api.telegram.org untuk semua Edge Function
// (Gelombang 8). Sebelumnya helper ini disalin di lima fungsi dan dua
// jalur account-cleanup masih memakai fetch mentah.
//
// Error jaringan Deno memuat URL lengkap, termasuk token bot di path
// (/bot<token>/...). Error dilempar ulang tanpa URL dan tanpa cause
// supaya token tidak pernah sampai ke log Edge. Respons HTTP (sukses
// maupun gagal) diteruskan apa adanya; pemanggil yang memutuskan.
//
// Deploy: ikut ter-bundle seperti supabase-key-from-env.ts (CLI
// menyertakan _shared otomatis; Management API wajib menyebut path ini).
export async function telegramFetch(url: string, init: RequestInit, label: string): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e) {
    throw new Error('telegram ' + label + ' network: ' + ((e as Error)?.name || 'Error'));
  }
}
