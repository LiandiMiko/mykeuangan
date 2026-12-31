// supabase/functions/_shared/receipt-storage.ts
//
// Berkas foto struk (bucket privat receipt-attachments) untuk Edge
// Function service_role (Gelombang 8). Path berkas selalu
// `<uid>/<transaction_id>/<attachment_id>.jpg` (dipaksa policy storage).
//
// Hapus akun dan hapus pengguna admin mendaftar berkas dari storage itu
// sendiri lewat list() per prefix `<uid>/`, bukan dari tabel
// transaction_attachments: berkas yatim (baris sudah terhapus, berkas
// tertinggal) tidak punya baris, jadi daftar dari tabel melewatkannya.
// Prefix tetap bisa didaftar sesudah auth user terhapus.
//
// Antrean receipt_purge_queue (trigger AFTER DELETE di
// transaction_attachments, migrasi g8_receipt_integrity) diproses
// purgeQueuedReceipts() dari account-cleanup.

export const RECEIPT_BUCKET = 'receipt-attachments';
const LIST_PAGE = 100;
// Kuota 1.000 berkas per pengguna: 100 halaman x 100 entri per tingkat
// jauh di atas batas, hanya pagar supaya loop tidak pernah tak berujung.
const MAX_LIST_PAGES = 100;
const REMOVE_BATCH = 100;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type StorageError = { message?: string } | null;
type StorageEntry = { name?: string; id?: string | null };
type BucketApi = {
  list(path: string, options: Record<string, unknown>): Promise<{ data: StorageEntry[] | null; error: StorageError }>;
  remove(paths: string[]): Promise<{ data: unknown; error: StorageError }>;
};
type ServiceClient = any;

function bucketOf(client: ServiceClient): BucketApi {
  return client.storage.from(RECEIPT_BUCKET) as BucketApi;
}

async function listLevel(bucket: BucketApi, prefix: string): Promise<StorageEntry[]> {
  const out: StorageEntry[] = [];
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const { data, error } = await bucket.list(prefix, {
      limit: LIST_PAGE,
      offset: page * LIST_PAGE,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error) throw new Error('receipt list failed: ' + (error.message ?? 'error'));
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < LIST_PAGE) return out;
  }
  throw new Error('receipt list failed: page cap reached');
}

// Semua path objek di bawah `<uid>/`. Folder (id null) ditelusuri satu
// tingkat; objek langsung di folder uid ikut terdaftar.
export async function listReceiptObjectPaths(client: ServiceClient, userId: string): Promise<string[]> {
  if (!UUID_RE.test(userId)) throw new Error('receipt list failed: invalid user id');
  const bucket = bucketOf(client);
  const paths: string[] = [];
  for (const entry of await listLevel(bucket, userId)) {
    const name = String(entry?.name ?? '');
    if (!name || name.includes('/')) continue;
    if (entry.id) {
      paths.push(`${userId}/${name}`);
      continue;
    }
    for (const file of await listLevel(bucket, `${userId}/${name}`)) {
      const fileName = String(file?.name ?? '');
      if (fileName && file.id && !fileName.includes('/')) paths.push(`${userId}/${name}/${fileName}`);
    }
  }
  return paths;
}

async function removePaths(client: ServiceClient, paths: string[]): Promise<{ removed: number; failed: number }> {
  let removed = 0;
  let failed = 0;
  for (let i = 0; i < paths.length; i += REMOVE_BATCH) {
    const batch = paths.slice(i, i + REMOVE_BATCH);
    const { error } = await bucketOf(client).remove(batch);
    if (error) {
      failed += batch.length;
      console.error('receipt cleanup failed', error.message ?? 'error');
    } else {
      removed += batch.length;
    }
  }
  return { removed, failed };
}

// Best-effort untuk hapus akun: kegagalan dicatat, tidak dilempar.
export async function removeReceiptFiles(client: ServiceClient, userId: string): Promise<{ removed: number; failed: number }> {
  try {
    return await removePaths(client, await listReceiptObjectPaths(client, userId));
  } catch (e) {
    console.error('receipt cleanup failed', (e as Error)?.message ?? 'Error');
    return { removed: 0, failed: -1 };
  }
}

// Proses antrean purge: path yang barisnya hidup lagi (retry klien dengan
// id sama) tidak dihapus dari storage, hanya dikeluarkan dari antrean.
// Sisanya dihapus dari storage lalu dikeluarkan dari antrean. Bila
// remove() gagal, path itu tetap di antrean dengan attempts bertambah
// dan dicoba lagi pada run berikutnya.
export async function purgeQueuedReceipts(
  client: ServiceClient,
  limit = 500,
): Promise<{ purged: number; kept: number; failed: number; queueMissing: boolean }> {
  const result = { purged: 0, kept: 0, failed: 0, queueMissing: false };
  const { data: queued, error } = await client.from('receipt_purge_queue')
    .select('storage_path,user_id,attempts').order('queued_at', { ascending: true }).limit(limit);
  // Fungsi bisa ter-deploy sebelum migrasi g8_receipt_integrity terpasang:
  // tabel belum ada bukan kegagalan run.
  if (error && (error.code === '42P01' || error.code === 'PGRST205')) {
    result.queueMissing = true;
    return result;
  }
  if (error) throw new Error('receipt purge queue read failed: ' + error.message);
  const entries = (queued ?? []) as { storage_path: string; user_id: string; attempts: number | null }[];
  // Pertahankan entri yang tidak sesuai pola transaction_attachments untuk ditinjau.
  const rows = entries.filter(({ user_id, storage_path }) => {
    const parts = storage_path.split('/');
    return storage_path === storage_path.toLowerCase() && parts.length === 3 && parts[0] === user_id && UUID_RE.test(user_id) &&
      UUID_RE.test(parts[1]) && parts[2].endsWith('.jpg') && UUID_RE.test(parts[2].slice(0, -4));
  });
  result.failed += entries.length - rows.length;
  for (let i = 0; i < rows.length; i += REMOVE_BATCH) {
    const chunk = rows.slice(i, i + REMOVE_BATCH);
    const batch = chunk.map((r) => r.storage_path);
    const { data: live, error: liveError } = await client.from('transaction_attachments')
      .select('storage_path').in('storage_path', batch);
    if (liveError) throw new Error('receipt purge live check failed: ' + liveError.message);
    if (!Array.isArray(live) || live.some((row) => !batch.includes(row?.storage_path))) {
      throw new Error('receipt purge live check failed: invalid response');
    }
    const liveSet = new Set(live.map((row) => row.storage_path));
    const dead = batch.filter((p) => !liveSet.has(p));
    let removeError: StorageError = null;
    if (dead.length) removeError = (await bucketOf(client).remove(dead)).error;
    const done = removeError ? batch.filter((p) => liveSet.has(p)) : batch;
    if (removeError) {
      result.failed += dead.length;
      const message = String(removeError.message ?? 'error').slice(0, 200);
      for (const row of chunk) {
        if (liveSet.has(row.storage_path)) continue;
        await client.from('receipt_purge_queue')
          .update({ attempts: (row.attempts ?? 0) + 1, last_error: message })
          .eq('storage_path', row.storage_path);
      }
    } else {
      result.purged += dead.length;
    }
    result.kept += liveSet.size;
    if (done.length) {
      const { error: delError } = await client.from('receipt_purge_queue').delete().in('storage_path', done);
      if (delError) throw new Error('receipt purge queue delete failed: ' + delError.message);
    }
  }
  return result;
}
