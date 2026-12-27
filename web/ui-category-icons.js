// @depends-on: ui-state.js
/* global DB, Swal, callServer, getSwalClass, showActionError, escapeHtmlJS, escapeAttrJS, t */
/* ============================================================
   IKON / EMOJI KATEGORI (Gelombang 2 v3.28) — modul MALAS.
   Pemilih dibuka dari Kelola Kategori (tombol ikon tiap baris,
   aksi pickCategoryIconUI). Pengguna memilih satu ikon dari
   daftar FinancePro.CATEGORY_ICON_CHOICES (semuanya ada di subset
   Phosphor; DYNAMIC_ICONS scripts/subset-phosphor.mjs) atau
   mengetik satu emoji. Tersimpan di settings per pengguna
   (api_saveCategoryIcons, key 'categoryIcons', tanpa migrasi DB);
   baris transaksi Dashboard/Histori memakainya lewat
   txCategoryVisual. "Pakai otomatis" menghapus pilihan (kembali ke
   ikon tebakan dari nama kategori).
   ============================================================ */
(function (root) {
  'use strict';

  function cloneIcons() {
    const src = (DB && DB.categoryIcons) || {};
    return {
      pengeluaran: Object.assign({}, src.pengeluaran || {}),
      pemasukan: Object.assign({}, src.pemasukan || {})
    };
  }

  async function saveCategoryIconMap(next) {
    const fp = root.FinancePro;
    const clean = fp.normalizeCategoryIcons(next, { strict: true });
    if (clean.errors.length) throw new Error(clean.errors[0]);
    const res = await callServer('api_saveCategoryIcons', clean.icons);
    DB.categoryIcons = (res && res.categoryIcons && typeof res.categoryIcons === 'object') ? res.categoryIcons : clean.icons;
    if (typeof root.renderAll === 'function') root.renderAll();
    return DB.categoryIcons;
  }

  // Pindahkan pilihan ikon saat kategori diganti nama (dipanggil
  // renameCategoryUI). Gagal tidak membatalkan ganti nama.
  async function moveCategoryIcon(tipe, oldName, newName) {
    const type = tipe === 'pemasukan' ? 'pemasukan' : 'pengeluaran';
    const next = cloneIcons();
    if (!next[type][oldName] || oldName === newName) return false;
    next[type][newName] = next[type][oldName];
    delete next[type][oldName];
    await saveCategoryIconMap(next);
    return true;
  }

  function previewHtml(choice, visual) {
    const tint = (visual && visual.tint) || 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200';
    const glyph = choice && choice.emoji
      ? `<span class="mk-tx-emoji text-2xl leading-none" aria-hidden="true">${escapeHtmlJS(choice.emoji)}</span>`
      : `<i class="ph ph-${escapeAttrJS((choice && choice.icon) || (visual && visual.icon) || 'tag')} text-2xl" aria-hidden="true"></i>`;
    return `<div class="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${tint}">${glyph}</div>`;
  }

  async function pickCategoryIconUI(tipe, name) {
    const fp = root.FinancePro;
    if (!fp || !Array.isArray(fp.CATEGORY_ICON_CHOICES)) return;
    const type = tipe === 'pemasukan' ? 'pemasukan' : 'pengeluaran';
    const txTipe = type === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran';
    const current = cloneIcons()[type][name] || null;
    let choice = current ? Object.assign({}, current) : null;
    const baseVisual = typeof root.txCategoryVisual === 'function' ? root.txCategoryVisual(name, txTipe) : null;
    const grid = fp.CATEGORY_ICON_CHOICES.map((ic) => `<button type="button" class="mk-caticon-opt w-11 h-11 rounded-xl flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200" data-icon="${escapeAttrJS(ic)}" aria-pressed="${Boolean(choice && choice.icon === ic)}" aria-label="${escapeAttrJS(t('caticon.icon_label') + ' ' + ic.replace(/-/g, ' '))}"><i class="ph ph-${escapeAttrJS(ic)} text-xl" aria-hidden="true"></i></button>`).join('');
    const res = await Swal.fire({
      title: t('caticon.title'),
      html: `<div class="text-left space-y-3">
        <div class="flex items-center gap-3">
          <div id="catIconPreview">${previewHtml(choice, baseVisual)}</div>
          <p class="min-w-0 text-sm font-bold text-slate-800 dark:text-white truncate">${escapeHtmlJS(name)}</p>
        </div>
        <div class="grid grid-cols-6 sm:grid-cols-8 gap-1.5" role="group" aria-label="${escapeAttrJS(t('caticon.pick_icon'))}">${grid}</div>
        <div>
          <label for="catIconEmoji" class="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">${escapeHtmlJS(t('caticon.emoji_label'))}</label>
          <input id="catIconEmoji" type="text" maxlength="16" autocomplete="off" class="swal2-input" style="margin:0;width:100%" value="${escapeAttrJS((choice && choice.emoji) || '')}" placeholder="${escapeAttrJS(t('caticon.emoji_placeholder'))}" aria-describedby="catIconEmojiHint">
          <p id="catIconEmojiHint" class="mt-1 text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('caticon.emoji_hint'))}</p>
        </div>
      </div>`,
      showCancelButton: true,
      showDenyButton: Boolean(current),
      confirmButtonText: t('btn.simpan'),
      denyButtonText: t('caticon.use_auto'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      didOpen: (popup) => {
        const preview = popup.querySelector('#catIconPreview');
        const input = popup.querySelector('#catIconEmoji');
        const opts = Array.prototype.slice.call(popup.querySelectorAll('.mk-caticon-opt'));
        const paint = () => {
          opts.forEach((b) => b.setAttribute('aria-pressed', String(Boolean(choice && choice.icon === b.getAttribute('data-icon')))));
          if (preview) preview.innerHTML = previewHtml(choice, baseVisual);
        };
        opts.forEach((b) => b.addEventListener('click', () => {
          choice = { icon: b.getAttribute('data-icon') };
          if (input) input.value = '';
          paint();
        }));
        if (input) input.addEventListener('input', () => {
          const emoji = fp.cleanCategoryEmoji(input.value);
          if (emoji) choice = { emoji };
          else if (choice && choice.emoji) choice = current && current.icon ? { icon: current.icon } : null;
          input.setAttribute('aria-invalid', String(Boolean(input.value.trim()) && !emoji));
          paint();
        });
      },
      preConfirm: () => {
        if (!choice) {
          Swal.showValidationMessage(escapeHtmlJS(t('caticon.need_choice')));
          return false;
        }
        return choice;
      }
    });
    if (!res.isConfirmed && !res.isDenied) {
      if (typeof root.openManageCategoriesModal === 'function') root.openManageCategoriesModal(type);
      return;
    }
    const next = cloneIcons();
    if (res.isDenied) delete next[type][name];
    else next[type][name] = res.value.emoji ? { emoji: res.value.emoji } : { icon: res.value.icon };
    try {
      await saveCategoryIconMap(next);
    } catch (e) {
      if (typeof showActionError === 'function') showActionError(e);
      return;
    }
    if (typeof root.openManageCategoriesModal === 'function') root.openManageCategoriesModal(type);
  }

  Object.assign(root, { pickCategoryIconUI, moveCategoryIcon });
})(typeof window !== 'undefined' ? window : globalThis);
