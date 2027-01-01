// @depends-on: error-messages.js
/* supabase-receipts.js — Gelombang 2 update besar: lampiran foto struk.
   Bucket privat `receipt-attachments`, path <uid>/<txId>/<attId>.jpg.
   Urutan unggah: baris metadata dulu (trigger DB menegakkan kepemilikan
   transaksi + batas 3/transaksi + kuota), baru berkas — policy storage
   menolak berkas tanpa baris, jadi kuota tidak bisa dilewati. Idempoten
   per attachmentId buatan klien: retry antrean offline aman. */
(function () {
  'use strict';
  const core = window.__mkSb;
  if (!core) return;
  const { sb, fail } = core;

  const BUCKET = 'receipt-attachments';
  const MAX_BYTES = 1572864; // 1,5 MiB, sama dengan batas bucket + CHECK tabel
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  const attFromRow = (row) => ({
    id: row.id,
    transactionId: row.transaction_id,
    storagePath: row.storage_path,
    mimeType: row.mime_type || 'image/jpeg',
    sizeBytes: Number(row.size_bytes) || 0,
    width: Number(row.width) || 0,
    height: Number(row.height) || 0,
    createdAt: row.created_at || ''
  });

  async function currentUid() {
    const { data, error } = await sb.auth.getSession();
    fail(error);
    const uid = data && data.session && data.session.user && data.session.user.id;
    if (!uid) throw new Error('Sesi tidak ditemukan. Masuk lagi dulu.');
    return uid;
  }

  function decodeJpegDataUrl(dataUrl) {
    const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
    if (!match) throw new Error('Foto struk harus berupa gambar JPG hasil kompres aplikasi.');
    const binary = atob(match[1]);
    if (binary.length < 4 || binary.length > MAX_BYTES) {
      throw new Error('Ukuran foto struk melebihi batas 1,5 MB setelah dikompres.');
    }
    // Magic bytes JPEG (FF D8 FF): jangan percaya label mime dari klien.
    if (binary.charCodeAt(0) !== 0xff || binary.charCodeAt(1) !== 0xd8 || binary.charCodeAt(2) !== 0xff) {
      throw new Error('Berkas foto struk tidak valid.');
    }
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: 'image/jpeg' });
  }

  function friendlyMissing(error) {
    const msg = String((error && error.message) || error || '');
    if (/transaction_attachments|receipt-attachments|bucket not found|does not exist|schema cache|PGRST/i.test(msg)) {
      return new Error('Fitur foto struk belum aktif di server. Transaksi tetap tersimpan; coba lampirkan lagi setelah pembaruan server selesai.');
    }
    return error;
  }

  Object.assign(core.handlers, {
    async api_uploadReceiptAttachment(d) {
      const input = d && typeof d === 'object' ? d : {};
      const attachmentId = String(input.attachmentId || '');
      const transactionId = String(input.transactionId || '');
      if (!UUID_RE.test(attachmentId) || !UUID_RE.test(transactionId)) {
        throw new Error('Data lampiran foto struk tidak valid.');
      }
      const blob = decodeJpegDataUrl(input.dataUrl);
      const width = Math.trunc(Number(input.width) || 0);
      const height = Math.trunc(Number(input.height) || 0);
      const uid = await currentUid();
      const storagePath = uid + '/' + transactionId + '/' + attachmentId + '.jpg';

      // Baris dulu: trigger DB menolak transaksi milik orang lain,
      // foto ke-4, dan kuota penuh — sebelum satu byte pun terunggah.
      const inserted = await sb.from('transaction_attachments').insert({
        id: attachmentId,
        user_id: uid,
        transaction_id: transactionId,
        storage_path: storagePath,
        mime_type: 'image/jpeg',
        size_bytes: blob.size,
        width: width > 0 && width <= 10000 ? width : null,
        height: height > 0 && height <= 10000 ? height : null
      }).select('id,transaction_id,storage_path,mime_type,size_bytes,width,height,created_at').maybeSingle();
      let row = inserted.data || null;
      if (inserted.error) {
        if (inserted.error.code !== '23505') throw friendlyMissing(Object.assign(
          new Error(inserted.error.message || 'Gagal menyimpan lampiran.'), { code: inserted.error.code }));
        // Retry idempoten: baris yang sama sudah ada. Pastikan memang
        // lampiran yang sama (bukan id tabrakan untuk transaksi lain).
        const existing = await sb.from('transaction_attachments')
          .select('id,transaction_id,storage_path,mime_type,size_bytes,width,height,created_at')
          .eq('id', attachmentId).maybeSingle();
        fail(existing.error);
        row = existing.data || null;
        if (!row || row.transaction_id !== transactionId || row.storage_path !== storagePath) {
          throw new Error('Lampiran foto struk bentrok dengan data lain. Coba lampirkan ulang.');
        }
      }
      if (!row) throw new Error('Gagal menyimpan lampiran foto struk.');

      const uploaded = await sb.storage.from(BUCKET).upload(storagePath, blob, {
        contentType: 'image/jpeg',
        upsert: false
      });
      if (uploaded.error) {
        const msg = String(uploaded.error.message || '');
        // Berkas sudah ada = unggahan sebelumnya berhasil tapi respons
        // hilang; itu sukses idempoten, bukan kegagalan.
        if (!/already exists|duplicate/i.test(msg)) {
          // Berkas gagal: bersihkan baris supaya tidak ada thumbnail
          // rusak permanen, lalu lempar error aslinya.
          try { await sb.from('transaction_attachments').delete().eq('id', attachmentId); } catch (_) { /* abaikan */ }
          throw friendlyMissing(uploaded.error);
        }
      }
      return { receiptAttachment: attFromRow(row) };
    },

    async api_deleteReceiptAttachment(id) {
      const attachmentId = String(id || '');
      if (!UUID_RE.test(attachmentId)) throw new Error('Lampiran foto struk tidak valid.');
      const { data: row, error } = await sb.from('transaction_attachments')
        .select('id,storage_path').eq('id', attachmentId).maybeSingle();
      if (error) throw friendlyMissing(error);
      if (!row) return { deletedReceiptAttachmentId: attachmentId, alreadyDeleted: true };
      // Baris dulu, berkas kemudian: kegagalan hapus berkas tidak
      // meninggalkan thumbnail rusak. Trigger server (Gelombang 8) juga
      // mengantrekan path baris yang terhapus; account-cleanup menghapus
      // berkas yang gagal dihapus di sini pada run hariannya.
      const deleted = await sb.from('transaction_attachments').delete().eq('id', attachmentId);
      fail(deleted.error);
      const removed = await sb.storage.from(BUCKET).remove([row.storage_path]);
      return {
        deletedReceiptAttachmentId: attachmentId,
        receiptFileCleanupFailed: Boolean(removed.error)
      };
    },

    async api_getReceiptSignedUrl(storagePath) {
      const path = String(storagePath || '');
      const uid = await currentUid();
      const parts = path.split('/');
      if (parts.length !== 3 || parts[0] !== uid || !UUID_RE.test(parts[1]) ||
          !new RegExp('^' + '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.jpg$', 'i').test(parts[2])) {
        throw new Error('Lampiran foto struk tidak valid.');
      }
      const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, 600);
      if (error) throw friendlyMissing(error);
      if (!data || !data.signedUrl) throw new Error('Foto struk tidak dapat dibuka. Coba lagi.');
      return { signedUrl: data.signedUrl, expiresInSeconds: 600 };
    }
  });

  // Dipakai handler hapus transaksi (supabase-records.js) untuk
  // membersihkan berkas setelah baris metadata ikut cascade.
  core.receiptBucket = BUCKET;
})();
