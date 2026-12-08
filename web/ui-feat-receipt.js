// @depends-on: error-messages.js, ui-state.js
/* global DB, Swal, callServer, refreshFromServer, escapeHtmlJS, escapeAttrJS, renderHtml, getSwalClass, showActionError, t, mkActionAttrs, toUserErrorMessage */
/* ============================================================
   GELOMBANG 2 — LAMPIRAN FOTO STRUK
   Foto dikompres + encode ulang JPEG di klien (EXIF/GPS terbuang),
   disimpan di bucket privat per pengguna, tampil via signed URL
   10 menit yang diambil sebagai blob (CSP img-src tetap ketat:
   tidak ada URL remote di DOM). Offline: unggah/hapus masuk
   antrean offline yang sama (payload terenkripsi PIN seperti
   mutasi lain) dan ditandai "menunggu sinkron".
   ============================================================ */
(function (root) {
  'use strict';

  const MAX_PER_TX = 3;
  const MAX_INPUT_BYTES = 15 * 1024 * 1024;
  const MAX_OUTPUT_BYTES = 1572864; // 1,5 MiB = batas bucket + DB
  const TARGET_BYTES = 900 * 1024;
  const PLACEHOLDER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

  let pending = []; // {attachmentId,dataUrl,width,height,sizeBytes,replacesId}
  let formTxId = '';
  let replaceTargetId = '';
  const objectUrlCache = new Map(); // storagePath -> {url, expiresAt}

  function tt(key, fallback) {
    const v = typeof t === 'function' ? t(key) : '';
    return v && v !== key ? v : fallback;
  }

  function attachmentsFor(txId) {
    return (DB.receiptAttachments || []).filter((a) => String(a.transactionId) === String(txId));
  }

  function newAttachmentId() {
    const c = root.crypto || (typeof crypto !== 'undefined' ? crypto : null);
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    throw new Error(tt('receipt.no_uuid', 'Perangkat ini belum mendukung lampiran foto yang aman.'));
  }

  // --- Validasi + kompres (murni, diuji di tests/receipt-attachments) ---
  function validateReceiptFileMeta(meta) {
    const type = String((meta && meta.type) || '').toLowerCase();
    const size = Number(meta && meta.size) || 0;
    if (type === 'image/svg+xml') {
      return tt('receipt.err_svg', 'Format SVG tidak bisa dilampirkan. Pakai foto JPG atau PNG.');
    }
    if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(type)) {
      return tt('receipt.err_type', 'Berkas ini bukan foto. Pilih gambar JPG, PNG, atau WebP.');
    }
    if (size > MAX_INPUT_BYTES) {
      return tt('receipt.err_big_input', 'Foto terlalu besar (maksimal 15 MB). Coba foto lain atau perkecil dulu.');
    }
    if (size <= 0) return tt('receipt.err_empty', 'Berkas foto kosong atau rusak.');
    return '';
  }

  function computeTargetSize(width, height, maxDim) {
    const w = Math.max(1, Math.trunc(Number(width) || 1));
    const h = Math.max(1, Math.trunc(Number(height) || 1));
    const cap = Math.max(1, Math.trunc(Number(maxDim) || 1600));
    if (w <= cap && h <= cap) return { width: w, height: h };
    const scale = Math.min(cap / w, cap / h);
    return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
  }

  function dataUrlBytes(dataUrl) {
    const comma = String(dataUrl || '').indexOf(',');
    if (comma < 0) return 0;
    const b64 = String(dataUrl).slice(comma + 1);
    return Math.floor((b64.length * 3) / 4);
  }

  async function loadBitmap(blob) {
    if (typeof root.createImageBitmap === 'function') {
      try {
        // imageOrientation: hormati rotasi EXIF sebelum EXIF dibuang.
        return await root.createImageBitmap(blob, { imageOrientation: 'from-image' });
      } catch (_) { /* lanjut jalur Image */ }
    }
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error(tt('receipt.err_decode',
          'Foto ini belum bisa dibuka di perangkat ini (mis. HEIC). Coba JPG atau PNG.')));
        img.src = url;
      });
      return img;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  // Kompres bertahap: 1600px q0.82 -> turun kualitas -> turun dimensi,
  // berhenti begitu <= TARGET_BYTES. Selalu JPEG baru dari canvas,
  // jadi metadata lokasi/kamera tidak ikut terunggah.
  async function compressReceiptBlob(blob) {
    const bitmap = await loadBitmap(blob);
    const srcW = bitmap.naturalWidth || bitmap.width;
    const srcH = bitmap.naturalHeight || bitmap.height;
    if (!srcW || !srcH) throw new Error(tt('receipt.err_decode', 'Foto ini belum bisa dibuka. Coba foto lain.'));
    const steps = [
      { maxDim: 1600, quality: 0.82 },
      { maxDim: 1600, quality: 0.72 },
      { maxDim: 1280, quality: 0.72 },
      { maxDim: 1024, quality: 0.62 },
      { maxDim: 800, quality: 0.55 }
    ];
    let best = null;
    for (const step of steps) {
      const size = computeTargetSize(srcW, srcH, step.maxDim);
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size.width, size.height);
      ctx.drawImage(bitmap, 0, 0, size.width, size.height);
      const dataUrl = canvas.toDataURL('image/jpeg', step.quality);
      const bytes = dataUrlBytes(dataUrl);
      best = { dataUrl, width: size.width, height: size.height, sizeBytes: bytes };
      if (bytes <= TARGET_BYTES) break;
    }
    if (bitmap.close) { try { bitmap.close(); } catch (_) { /* abaikan */ } }
    if (!best || best.sizeBytes > MAX_OUTPUT_BYTES) {
      throw new Error(tt('receipt.err_big_output',
        'Foto masih terlalu besar setelah dikompres (maksimal 1,5 MB). Coba foto yang lebih kecil.'));
    }
    return best;
  }

  // --- Render daftar di form ---
  function formCount() {
    const existing = formTxId ? attachmentsFor(formTxId).length : 0;
    const replaced = pending.filter((p) => p.replacesId).length;
    return existing - replaced + pending.length;
  }

  function renderFormReceipts() {
    const list = document.getElementById('tr_receipt_list');
    const addRow = document.getElementById('tr_receipt_add');
    const hint = document.getElementById('tr_receipt_hint');
    if (!list) return;
    const existing = formTxId ? attachmentsFor(formTxId) : [];
    const items = [];
    existing.forEach((att) => {
      const beingReplaced = pending.some((p) => p.replacesId === att.id);
      items.push(`
        <div class="relative shrink-0 ${beingReplaced ? 'opacity-40' : ''}">
          <button type="button" ${mkActionAttrs('viewReceiptAttachment', [att.id])}
            aria-label="${escapeAttrJS(tt('receipt.view', 'Lihat foto struk'))}"
            class="block w-20 h-20 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800">
            <img data-receipt-thumb="${escapeAttrJS(att.id)}" src="${PLACEHOLDER}" alt="" class="w-full h-full object-cover">
          </button>
          ${att.pending ? `<span class="absolute left-1 bottom-1 px-1.5 py-0.5 rounded-full bg-amber-800 text-white text-[10px] font-bold">${escapeHtmlJS(tt('receipt.pending', 'Menunggu sinkron'))}</span>` : ''}
          <div class="flex gap-1 mt-1">
            <button type="button" ${mkActionAttrs('replaceReceiptAttachment', [att.id])}
              aria-label="${escapeAttrJS(tt('receipt.replace', 'Ganti foto'))}" title="${escapeAttrJS(tt('receipt.replace', 'Ganti foto'))}"
              class="flex-1 min-h-11 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center hover:bg-brand/10 hover:text-brand dark:hover:text-brand-ink transition-colors">
              <i class="ph ph-arrows-clockwise text-sm" aria-hidden="true"></i>
            </button>
            <button type="button" ${mkActionAttrs('deleteReceiptAttachmentUI', [att.id])}
              aria-label="${escapeAttrJS(tt('receipt.delete', 'Hapus foto'))}" title="${escapeAttrJS(tt('receipt.delete', 'Hapus foto'))}"
              class="flex-1 min-h-11 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center hover:bg-rose-100 transition-colors">
              <i class="ph ph-trash text-sm" aria-hidden="true"></i>
            </button>
          </div>
        </div>`);
    });
    pending.forEach((p) => {
      items.push(`
        <div class="relative shrink-0">
          <button type="button" ${mkActionAttrs('viewPendingReceipt', [p.attachmentId])}
            aria-label="${escapeAttrJS(tt('receipt.view', 'Lihat foto struk'))}"
            class="block w-20 h-20 rounded-2xl overflow-hidden border-2 border-dashed border-brand/50 bg-slate-100 dark:bg-slate-800">
            <img src="${escapeAttrJS(p.dataUrl)}" alt="" class="w-full h-full object-cover">
          </button>
          <span class="absolute left-1 bottom-8 px-1.5 py-0.5 rounded-full bg-brand text-white text-[10px] font-bold">${escapeHtmlJS(p.replacesId ? tt('receipt.will_replace', 'Pengganti') : tt('receipt.new', 'Baru'))}</span>
          <div class="flex gap-1 mt-1">
            <button type="button" ${mkActionAttrs('removePendingReceipt', [p.attachmentId])}
              aria-label="${escapeAttrJS(tt('receipt.remove_pending', 'Batalkan foto ini'))}" title="${escapeAttrJS(tt('receipt.remove_pending', 'Batalkan foto ini'))}"
              class="flex-1 min-h-11 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center hover:bg-rose-100 transition-colors">
              <i class="ph ph-x text-sm" aria-hidden="true"></i>
            </button>
          </div>
        </div>`);
    });
    renderHtml(list, items.join(''));
    if (addRow) addRow.classList.toggle('hide', formCount() >= MAX_PER_TX);
    if (hint) {
      hint.textContent = formCount() >= MAX_PER_TX
        ? tt('receipt.max_reached', 'Sudah 3 foto (maksimal per transaksi). Hapus satu untuk mengganti.')
        : tt('receipt.hint', 'Maksimal 3 foto per transaksi. Foto dikompres otomatis dan hanya kamu yang bisa melihatnya.');
    }
    hydrateThumbs(list);
  }

  function resetFormReceipts(txId) {
    pending = [];
    replaceTargetId = '';
    formTxId = txId ? String(txId) : '';
    renderFormReceipts();
  }

  async function addPendingFromBlob(blob, meta) {
    const problem = validateReceiptFileMeta(meta || { type: blob && blob.type, size: blob && blob.size });
    if (problem) throw new Error(problem);
    if (formCount() >= MAX_PER_TX && !replaceTargetId) {
      throw new Error(tt('receipt.max_reached', 'Sudah 3 foto (maksimal per transaksi). Hapus satu untuk mengganti.'));
    }
    const compressed = await compressReceiptBlob(blob);
    const item = {
      attachmentId: newAttachmentId(),
      dataUrl: compressed.dataUrl,
      width: compressed.width,
      height: compressed.height,
      sizeBytes: compressed.sizeBytes,
      replacesId: replaceTargetId || ''
    };
    if (item.replacesId) pending = pending.filter((p) => p.replacesId !== item.replacesId);
    pending.push(item);
    replaceTargetId = '';
    renderFormReceipts();
    return item;
  }

  async function pickReceipt(source) {
    try {
      if (typeof root.isNativeApp === 'function' && root.isNativeApp() &&
          typeof root.captureReceiptNative === 'function') {
        const photo = await root.captureReceiptNative();
        if (photo && photo.cancelled) return;
        if (photo && photo.base64) {
          const binary = atob(photo.base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
          await addPendingFromBlob(new Blob([bytes], { type: photo.mimeType || 'image/jpeg' }),
            { type: photo.mimeType || 'image/jpeg', size: bytes.length });
          return;
        }
      }
      const input = document.getElementById(source === 'camera' ? 'tr_receipt_camera_input' : 'tr_receipt_gallery_input');
      if (input) { input.value = ''; input.click(); }
    } catch (err) {
      Swal.fire({ icon: 'error', title: tt('receipt.fail_title', 'Foto belum bisa dilampirkan'),
        text: toUserErrorMessage(err), customClass: { popup: getSwalClass() } });
    }
  }

  async function handleReceiptFile(event) {
    const file = event && event.target && event.target.files && event.target.files[0];
    if (event && event.target) event.target.value = '';
    if (!file) return;
    try {
      await addPendingFromBlob(file, { type: file.type, size: file.size });
    } catch (err) {
      replaceTargetId = '';
      Swal.fire({ icon: 'error', title: tt('receipt.fail_title', 'Foto belum bisa dilampirkan'),
        text: toUserErrorMessage(err), customClass: { popup: getSwalClass() } });
    }
  }

  // Jalur Scan Struk AI: foto yang sama ikut dilampirkan (terlihat di
  // form, bisa dibatalkan sebelum Simpan).
  async function addPendingFromBase64(mimeType, base64) {
    if (!base64 || formCount() >= MAX_PER_TX) return false;
    try {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      await addPendingFromBlob(new Blob([bytes], { type: mimeType || 'image/jpeg' }),
        { type: mimeType || 'image/jpeg', size: bytes.length });
      return true;
    } catch (_) { return false; }
  }

  function removePendingReceipt(attachmentId) {
    pending = pending.filter((p) => p.attachmentId !== attachmentId);
    renderFormReceipts();
  }

  function replaceReceiptAttachment(id) {
    replaceTargetId = String(id || '');
    pickReceipt('gallery');
  }

  async function deleteReceiptAttachmentUI(id) {
    const conf = await Swal.fire({
      icon: 'warning',
      title: tt('receipt.delete_title', 'Hapus foto struk ini?'),
      text: tt('receipt.delete_text', 'Foto akan dihapus permanen dari transaksi ini.'),
      showCancelButton: true,
      confirmButtonColor: '#dc2626',
      confirmButtonText: tt('receipt.delete', 'Hapus foto'),
      cancelButtonText: tt('btn.batal', 'Batal'),
      customClass: { popup: getSwalClass() }
    });
    if (!conf.isConfirmed) return;
    try {
      const res = await callServer('api_deleteReceiptAttachment', String(id));
      await refreshFromServer({ deletedReceiptAttachmentId: String(id) });
      renderFormReceipts();
      Swal.fire({ icon: 'success', timer: 1400, showConfirmButton: false,
        title: res && res._offlineQueued
          ? tt('receipt.delete_queued', 'Penghapusan foto masuk antrean sinkron')
          : tt('receipt.deleted', 'Foto struk terhapus'),
        customClass: { popup: getSwalClass() } });
    } catch (err) { showActionError(err); }
  }

  // --- Unggah setelah transaksi tersimpan ---
  async function uploadOne(txId, item) {
    const res = await callServer('api_uploadReceiptAttachment', {
      attachmentId: item.attachmentId,
      transactionId: String(txId),
      dataUrl: item.dataUrl,
      width: item.width,
      height: item.height
    });
    if (res && res._offlineQueued) {
      // Tampilkan sebagai "menunggu sinkron" (thumbnail dari data lokal
      // sesi ini; setelah reload dihydrate dari antrean offline).
      await refreshFromServer({
        receiptAttachment: {
          id: item.attachmentId, transactionId: String(txId), storagePath: '',
          mimeType: 'image/jpeg', sizeBytes: item.sizeBytes,
          width: item.width, height: item.height, pending: true, dataUrl: item.dataUrl
        }
      });
      return 'queued';
    }
    if (res && res.receiptAttachment) await refreshFromServer({ receiptAttachment: res.receiptAttachment });
    return 'saved';
  }

  async function attachPendingToTransaction(txId) {
    if (!pending.length || !txId) return { saved: 0, queued: 0, failed: 0 };
    const items = pending.slice();
    pending = [];
    let saved = 0; let queued = 0; const failures = [];
    for (const item of items) {
      try {
        const outcome = await uploadOne(txId, item);
        if (outcome === 'queued') queued += 1; else saved += 1;
        if (item.replacesId) {
          // Foto pengganti sudah aman (tersimpan/mengantre): hapus lama.
          try {
            await callServer('api_deleteReceiptAttachment', item.replacesId);
            await refreshFromServer({ deletedReceiptAttachmentId: item.replacesId });
          } catch (_) { /* foto lama masih ada; pengguna bisa hapus manual */ }
        }
      } catch (err) {
        failures.push({ item, err });
      }
    }
    renderFormReceipts();
    if (failures.length) {
      // Transaksi sudah tersimpan; foto gagal TIDAK hilang diam-diam —
      // tawarkan coba lagi sekarang atau buang dengan sadar.
      const first = failures[0];
      const choice = await Swal.fire({
        icon: 'warning',
        title: tt('receipt.upload_fail_title', 'Transaksi tersimpan, foto belum terunggah'),
        text: toUserErrorMessage(first.err),
        showCancelButton: true,
        confirmButtonText: tt('receipt.retry', 'Coba unggah lagi'),
        cancelButtonText: tt('receipt.discard', 'Buang foto'),
        customClass: { popup: getSwalClass() }
      });
      if (choice.isConfirmed) {
        pending = failures.map((f) => f.item);
        return attachPendingToTransaction(txId);
      }
    } else if (queued > 0) {
      Swal.fire({ icon: 'info', timer: 2200, showConfirmButton: false,
        title: tt('receipt.queued', 'Foto struk menunggu sinkron'),
        text: tt('receipt.queued_text', 'Foto tersimpan di perangkat dan akan terunggah saat koneksi kembali.'),
        customClass: { popup: getSwalClass() } });
    } else if (saved > 0) {
      Swal.fire({ icon: 'success', timer: 1600, showConfirmButton: false,
        title: tt('receipt.saved', 'Foto struk tersimpan'),
        customClass: { popup: getSwalClass() } });
    }
    return { saved, queued, failed: failures.length };
  }

  // --- Thumbnail + viewer ---
  async function resolveImageUrl(att) {
    if (!att) return '';
    if (att.dataUrl) return att.dataUrl;
    if (!att.storagePath) return '';
    const cached = objectUrlCache.get(att.storagePath);
    if (cached && cached.expiresAt > Date.now()) return cached.url;
    const res = await callServer('api_getReceiptSignedUrl', att.storagePath);
    const signedUrl = res && res.signedUrl;
    if (!signedUrl) return '';
    if (signedUrl.startsWith('data:')) return signedUrl; // mode demo
    const response = await fetch(signedUrl);
    if (!response.ok) throw new Error(tt('receipt.load_fail', 'Foto struk gagal dimuat. Coba lagi.'));
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    objectUrlCache.set(att.storagePath, { url, expiresAt: Date.now() + 8 * 60 * 1000 });
    return url;
  }

  function hydrateThumbs(scope) {
    const rootEl = scope && scope.querySelectorAll ? scope : document;
    rootEl.querySelectorAll('img[data-receipt-thumb]').forEach((img) => {
      if (img.dataset.receiptHydrated === '1') return;
      img.dataset.receiptHydrated = '1';
      const att = (DB.receiptAttachments || []).find((a) => String(a.id) === img.dataset.receiptThumb);
      if (!att) return;
      resolveImageUrl(att).then((url) => { if (url) img.src = url; }).catch(() => {
        img.dataset.receiptHydrated = '';
      });
    });
  }

  function thumbHtml(tx) {
    const list = attachmentsFor(tx && tx.id);
    if (!list.length) return '';
    const first = list[0];
    return `
      <button type="button" ${mkActionAttrs('viewReceiptAttachment', [first.id])}
        aria-label="${escapeAttrJS(tt('receipt.view', 'Lihat foto struk'))}" title="${escapeAttrJS(tt('receipt.view', 'Lihat foto struk'))}"
        class="relative w-11 h-11 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 shrink-0">
        <img data-receipt-thumb="${escapeAttrJS(first.id)}" src="${PLACEHOLDER}" alt="" loading="lazy" class="w-full h-full object-cover">
        ${list.length > 1 ? `<span class="absolute right-0.5 bottom-0.5 px-1 rounded-full bg-slate-900/80 text-white text-[10px] font-bold">${list.length}</span>` : ''}
        ${first.pending ? '<span class="absolute left-0.5 top-0.5 w-2.5 h-2.5 rounded-full bg-amber-500 border border-white" aria-hidden="true"></span>' : ''}
      </button>`;
  }

  async function showViewer(getUrl, caption) {
    await Swal.fire({
      title: tt('receipt.viewer_title', 'Foto Struk'),
      html: `<div class="flex flex-col items-center gap-2">
          <img id="mkReceiptViewerImg" src="${PLACEHOLDER}" alt="${escapeAttrJS(tt('receipt.viewer_title', 'Foto Struk'))}"
            class="max-w-full max-h-[70vh] w-auto h-auto rounded-2xl object-contain bg-slate-100 dark:bg-slate-800">
          <p id="mkReceiptViewerCaption" class="text-xs font-semibold text-slate-500 dark:text-slate-400">${escapeHtmlJS(caption || '')}</p>
        </div>`,
      confirmButtonText: tt('btn.tutup', 'Tutup'),
      customClass: { popup: getSwalClass() },
      didOpen: async () => {
        const img = document.getElementById('mkReceiptViewerImg');
        const cap = document.getElementById('mkReceiptViewerCaption');
        try {
          const url = await getUrl();
          if (img && url) img.src = url;
          else if (cap) cap.textContent = tt('receipt.load_fail', 'Foto struk gagal dimuat. Coba lagi.');
        } catch (err) {
          if (cap) cap.textContent = toUserErrorMessage(err);
        }
      }
    });
  }

  async function viewReceiptAttachment(id) {
    const att = (DB.receiptAttachments || []).find((a) => String(a.id) === String(id));
    if (!att) return;
    const siblings = attachmentsFor(att.transactionId);
    const idx = siblings.findIndex((a) => String(a.id) === String(id));
    const caption = att.pending
      ? tt('receipt.pending', 'Menunggu sinkron')
      : (siblings.length > 1 ? (idx + 1) + ' / ' + siblings.length : '');
    await showViewer(() => resolveImageUrl(att), caption);
  }

  async function viewPendingReceipt(attachmentId) {
    const item = pending.find((p) => p.attachmentId === attachmentId);
    if (!item) return;
    await showViewer(async () => item.dataUrl, tt('receipt.not_saved_yet', 'Belum tersimpan — foto ikut terunggah saat transaksi disimpan.'));
  }

  root.mkReceipt = {
    MAX_PER_TX, MAX_OUTPUT_BYTES,
    attachmentsFor, validateReceiptFileMeta, computeTargetSize, dataUrlBytes,
    compressReceiptBlob, resetFormReceipts, renderFormReceipts,
    addPendingFromBlob, addPendingFromBase64, attachPendingToTransaction,
    hydrateThumbs, thumbHtml,
    pendingCount: () => pending.length
  };

  Object.assign(root, {
    pickReceipt, handleReceiptFile, removePendingReceipt,
    replaceReceiptAttachment, deleteReceiptAttachmentUI,
    viewReceiptAttachment, viewPendingReceipt
  });
})(typeof window !== 'undefined' ? window : globalThis);
