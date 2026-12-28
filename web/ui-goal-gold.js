// @depends-on: ui-state.js, finance-pro.js, ui-dashboard.js
/* global DB, Swal, callServer, refreshFromServer, formatRupiah, escapeHtmlJS, formatNominalInputValue, parseFormattedNominal, bindNominalInputs, getSwalClass, showActionError, localToday, toUserErrorMessage, t, mkActionAttrs */
/* ============================================================
   TARGET EMAS DALAM GRAM (v3.29) — form + aksi, dimuat malas
   saat form target dibuka atau tombol "Perbarui target rupiah"
   ditekan. Kartu target (gram terkumpul, estimasi harga kini)
   digambar ui-dashboard.js dari helper murni FinancePro.

   - target_amount goal tetap rupiah = gram × harga per gram saat
     simpan, lewat api_saveGoal yang sudah ada (tanpa kolom baru).
   - Gram per goal disimpan di settings 'goalGoldGrams' lewat
     api_saveGoalGoldGrams (validasi ketat di supabase-admin.js).
   - Harga per gram: aset emas pengguna (value ÷ gram) bila ada;
     selain itu harga manual yang ikut tersimpan di entri goal.
   - Tidak ada penulisan saat render: semua simpan berasal dari
     tombol Simpan form / konfirmasi "Perbarui target rupiah".
   ============================================================ */
(function (root) {
  'use strict';

  // Goal yang sedang diedit di form (kosong = goal baru).
  let formGoalId = '';

  function fp() { return root.FinancePro; }
  function goldView() { return root.__mkGoalGoldView || null; }
  function byId(id) { return document.getElementById(id); }
  function goldMap() {
    const m = DB.goalGoldGrams;
    return m && typeof m === 'object' ? m : {};
  }
  function entryFor(goalId) {
    const map = goldMap();
    return goalId && Object.prototype.hasOwnProperty.call(map, String(goalId)) ? map[String(goalId)] : null;
  }

  // Gram boleh ditulis "2,5" (koma desimal), "2.5", atau "1.000,25".
  // Satu titik tanpa koma dibaca desimal (2.5 g), bukan ribuan.
  function parseGramInput(raw) {
    let s = String(raw == null ? '' : raw).trim().replace(/\s+/g, '').replace(/g(ram)?$/i, '');
    if (!s) return NaN;
    if (s.indexOf(',') !== -1) s = s.replace(/\./g, '').replace(',', '.');
    else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
    if (!/^\d+(\.\d+)?$/.test(s)) return NaN;
    return Number(s);
  }
  function formatGramInput(grams) {
    const n = Number(grams);
    if (!Number.isFinite(n) || n <= 0) return '';
    return String(Math.round(n * 1000) / 1000).replace('.', ',');
  }

  // Harga yang berlaku di form: aset emas menang; tanpa aset, harga
  // manual isian (tanggalnya dipertahankan bila angkanya tidak
  // berubah dari yang tersimpan, selain itu tanggal hari ini).
  function formPriceInfo(entry) {
    const asset = fp().goalGoldAssetPrice(DB.assets, DB.assetHistory);
    if (asset) return asset;
    const el = byId('goalGoldManualPrice');
    const price = el ? fp().cleanGoalGoldPrice(parseFormattedNominal(el.value)) : null;
    if (price === null) return { price: null, source: 'none', assetCount: 0, assetName: '', updatedAt: '' };
    const sameAsSaved = entry && entry.manualPricePerGram === price && entry.priceUpdatedAt;
    return { price, source: 'manual', assetCount: 0, assetName: '', updatedAt: sameAsSaved ? entry.priceUpdatedAt : localToday() };
  }

  function formSectionHtml(current) {
    const entry = current && current.id ? entryFor(current.id) : null;
    const asset = fp().goalGoldAssetPrice(DB.assets, DB.assetHistory);
    const view = goldView();
    let priceBlock;
    if (asset) {
      const text = view ? view.goalGoldSourceText(asset) : '';
      priceBlock = `<p class="text-xs text-slate-600 dark:text-slate-300"><span class="font-bold tabular-nums text-slate-800 dark:text-white">${escapeHtmlJS(formatRupiah(asset.price).replace(',00', ''))}/g</span> · ${escapeHtmlJS(text)}</p>`;
    } else {
      // Tanpa aset emas: harga manual. Isian awal = harga manual
      // tersimpan goal ini, atau harga emas manual pengaturan Zakat.
      const zakatPrice = DB.zakatSettings && fp().cleanGoalGoldPrice(DB.zakatSettings.goldPricePerGram);
      const savedPrice = entry && entry.manualPricePerGram ? entry.manualPricePerGram : null;
      const initial = savedPrice || zakatPrice || '';
      const hint = savedPrice
        ? t('goal.gold_manual_saved').replace('{date}', view ? view.formatGoalGoldDate(entry.priceUpdatedAt) || '—' : '—')
        : (zakatPrice ? t('goal.gold_manual_from_zakat') : t('goal.gold_manual_hint'));
      priceBlock = `
        <div>
          <label for="goalGoldManualPrice" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('goal.gold_manual_price'))}</label>
          <input id="goalGoldManualPrice" type="text" inputmode="numeric" value="${escapeHtmlJS(initial ? formatNominalInputValue(initial) : '')}" placeholder="2.500.000" class="swal2-input tabular-nums" style="margin-top:0.35rem" ${mkActionAttrs('goalGoldFormSync', undefined, 'input')}>
          <p class="mt-1 text-xs text-slate-600 dark:text-slate-300">${escapeHtmlJS(hint)}</p>
        </div>`;
    }
    return `
      <div class="rounded-2xl border border-amber-200/80 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/10 p-3 space-y-2">
        <label class="flex items-center gap-2.5 min-h-11 cursor-pointer">
          <input type="checkbox" id="goalGoldEnabled" class="w-5 h-5 rounded accent-brand shrink-0"${entry ? ' checked' : ''} ${mkActionAttrs('goalGoldFormSync', undefined, 'change')}>
          <span class="text-sm font-bold text-slate-800 dark:text-white">${escapeHtmlJS(t('goal.gold_toggle'))}</span>
        </label>
        <div id="goalGoldFields" class="space-y-2${entry ? '' : ' hide'}">
          <div>
            <label for="goalGoldGrams" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('goal.gold_grams'))}</label>
            <input id="goalGoldGrams" type="text" inputmode="decimal" autocomplete="off" value="${escapeHtmlJS(entry ? formatGramInput(entry.grams) : '')}" placeholder="10" class="swal2-input tabular-nums" style="margin-top:0.35rem" ${mkActionAttrs('goalGoldFormSync', undefined, 'input')}>
          </div>
          ${priceBlock}
          <p id="goalGoldPreview" class="text-xs font-semibold text-amber-900 dark:text-amber-200 tabular-nums" aria-live="polite"></p>
        </div>
      </div>`;
  }

  // Sinkron tampilan form: target rupiah dikunci (readonly) dan
  // diisi gram × harga selama mode gram aktif — angka yang terlihat
  // = angka yang disimpan.
  function goalGoldFormSync() {
    const enabledEl = byId('goalGoldEnabled');
    const fields = byId('goalGoldFields');
    const targetEl = byId('goalTarget');
    const preview = byId('goalGoldPreview');
    if (!enabledEl) return;
    const on = Boolean(enabledEl.checked);
    if (fields) fields.classList.toggle('hide', !on);
    if (targetEl) {
      targetEl.readOnly = on;
      if (on) targetEl.setAttribute('aria-readonly', 'true');
      else targetEl.removeAttribute('aria-readonly');
      targetEl.classList.toggle('opacity-70', on);
    }
    if (!on) { if (preview) preview.textContent = ''; return; }
    const gramsEl = byId('goalGoldGrams');
    const grams = fp().cleanGoalGoldGrams(parseGramInput(gramsEl ? gramsEl.value : ''));
    const info = formPriceInfo(entryFor(formGoalId));
    const amount = grams !== null && info.price ? fp().goalGoldTargetAmount(grams, info.price) : null;
    if (targetEl && amount !== null) targetEl.value = formatNominalInputValue(amount);
    if (preview) {
      const view = goldView();
      preview.textContent = amount !== null
        ? t('goal.gold_preview')
          .replace('{grams}', view ? view.formatGoalGrams(grams) : String(grams))
          .replace('{price}', formatRupiah(info.price).replace(',00', ''))
          .replace('{amount}', formatRupiah(amount).replace(',00', ''))
        : (info.price ? t('goal.gold_invalid_grams') : t('goal.gold_invalid_price'));
    }
  }

  function bindForm(goalId) {
    formGoalId = goalId ? String(goalId) : '';
    bindNominalInputs(['goalGoldManualPrice']);
    goalGoldFormSync();
  }

  function readForm() {
    const enabledEl = byId('goalGoldEnabled');
    if (!enabledEl || !enabledEl.checked) return { enabled: false };
    const grams = fp().cleanGoalGoldGrams(parseGramInput((byId('goalGoldGrams') || {}).value));
    if (grams === null) return { error: t('goal.gold_invalid_grams') };
    const info = formPriceInfo(entryFor(formGoalId));
    if (!info.price) return { error: t('goal.gold_invalid_price') };
    const targetAmount = fp().goalGoldTargetAmount(grams, info.price);
    const entry = { grams };
    if (info.source === 'manual') {
      entry.manualPricePerGram = info.price;
      entry.priceUpdatedAt = info.updatedAt || localToday();
    }
    return { enabled: true, grams, targetAmount, entry };
  }

  // Entri goal yang sudah tidak ada dipangkas setiap kali peta
  // disimpan (sisa hapus dari perangkat lain / bersih yang gagal).
  function pruneToGoals(map, keepId) {
    const ids = new Set((DB.goals || []).map((g) => String(g.id)));
    if (keepId) ids.add(String(keepId));
    Object.keys(map).forEach((k) => { if (!ids.has(k)) delete map[k]; });
    return map;
  }
  async function saveMap(next) {
    try {
      const saved = await callServer('api_saveGoalGoldGrams', next);
      DB.goalGoldGrams = (saved && saved.goalGoldGrams && typeof saved.goalGoldGrams === 'object') ? saved.goalGoldGrams : next;
    } catch (e) {
      const err = new Error(t('goal.gold_save_failed'));
      err.userMessage = t('goal.gold_save_failed') + ' ' + (typeof toUserErrorMessage === 'function' ? toUserErrorMessage(e) : '');
      throw err;
    }
    if (typeof root.renderFinancialGoals === 'function') root.renderFinancialGoals();
  }

  // Dipanggil openGoalForm SESUDAH api_saveGoal sukses. Mengembalikan
  // catatan untuk dialog sukses (mis. goal baru masih di antrean
  // offline sehingga id-nya belum ada untuk dipetakan).
  async function persistAfterSave(goalId, gold) {
    const id = goalId ? String(goalId) : '';
    const map = goldMap();
    const had = Boolean(id) && Object.prototype.hasOwnProperty.call(map, id);
    if (!gold || !gold.enabled) {
      if (!had) return '';
      const next = pruneToGoals(Object.assign({}, map));
      delete next[id];
      await saveMap(next);
      return '';
    }
    if (!id) return t('goal.gold_offline_pending');
    const next = pruneToGoals(Object.assign({}, map), id);
    next[id] = gold.entry;
    await saveMap(next);
    return '';
  }

  // Tombol "Perbarui target rupiah": target_amount = gram × harga
  // kini, lewat api_saveGoal + konfirmasi eksplisit pengguna.
  async function refreshGoalGoldTarget(goalId) {
    const goal = (DB.goals || []).find((g) => String(g.id) === String(goalId));
    const entry = goal ? entryFor(goal.id) : null;
    if (!goal || !entry) return;
    const priceInfo = fp().resolveGoalGoldPrice(entry, DB.assets, DB.assetHistory);
    const prog = fp().goalGoldProgress(goal, entry, priceInfo);
    if (!prog || prog.estimate === null) return;
    const view = goldView();
    const fmt = (v) => formatRupiah(v).replace(',00', '');
    const body = t('goal.gold_refresh_body')
      .replace('{old}', fmt(goal.targetAmount))
      .replace('{new}', fmt(prog.estimate))
      .replace('{grams}', view ? view.formatGoalGrams(prog.grams) : String(prog.grams))
      .replace('{price}', fmt(prog.price));
    const res = await Swal.fire({
      icon: 'question',
      title: t('goal.gold_refresh'),
      html: `<p class="text-sm text-slate-600 dark:text-slate-300 tabular-nums">${escapeHtmlJS(body)}</p>`
        + `<p class="mt-2 text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(view ? view.goalGoldSourceText(priceInfo) : '')}</p>`,
      showCancelButton: true,
      confirmButtonText: t('goal.gold_refresh_confirm'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    });
    if (!res.isConfirmed) return;
    try {
      const base = Object.assign({}, goal);
      const payload = {
        id: goal.id, name: goal.name, targetAmount: prog.estimate,
        currentAmount: Number(goal.currentAmount) || 0, targetDate: goal.targetDate || '', __base: base
      };
      const sc = (root.__mkFeat && root.__mkFeat.syncConflict) || null;
      let response;
      try {
        response = await callServer('api_saveGoal', payload, base.version);
      } catch (e) {
        if (!sc) throw e;
        const r = await sc.handleOnlineConflict(e, callServer, refreshFromServer);
        if (!r.handled) throw e;
        response = r.result;
      }
      if (!response) return;
      await refreshFromServer(response);
      Swal.fire({ icon: 'success', title: t('goal.saved'), timer: 1200, showConfirmButton: false, customClass: { popup: getSwalClass() } });
    } catch (e) {
      showActionError(e);
    }
  }

  root.mkGoalGold = { formSectionHtml, bindForm, readForm, persistAfterSave, parseGramInput, formatGramInput, pruneToGoals };
  Object.assign(root, { goalGoldFormSync, refreshGoalGoldTarget });
})(typeof window !== 'undefined' ? window : globalThis);
