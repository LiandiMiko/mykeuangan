// @depends-on: error-messages.js, ui-state.js
/* global DB, FinancePro, Swal, callServer, refreshFromServer, formatRupiah, formatShortIDR, escapeHtmlJS, renderHtml, renderSelectOptions, walletOptions, formatNominalInputValue, parseFormattedNominal, bindNominalInputs, getSwalClass, showActionError, cycleOfDate, localToday, t, mkActionAttrs */
/* ============================================================
   PRO FEATURES — QUICK-ADD, TEMPLATES & PWA UPDATE TOAST
   ============================================================ */
(function (root) {
  'use strict';

  const KEYS = {
    QUICK_TEMPLATES: 'mk_quick_templates_v1',
    AUTOCAT_RULES: 'mk_autocat_rules_v1',
    REBALANCE_TARGETS: 'mk_rebalance_targets_v1',
    AI_CHAT_HISTORY: 'mk_ai_chat_history_v1',
    AI_ANALYSIS_CACHE: 'mk_ai_analysis_cache_v1',
    BROWSER_NOTIF: 'mk_browser_notif_enabled',
    BROWSER_NOTIF_DATE: 'mk_browser_notif_last_date'
  };

  let cachedQuickTemplates = [];
  let activeVoiceRecognition = null;

  function applyVoiceTranscriptToForm(transcript) {
    const clean = String(transcript || '').trim();
    if (!clean) return;
    const ketEl = document.getElementById('tr_keterangan');
    if (typeof FinancePro === 'undefined' || typeof DB === 'undefined') {
      if (ketEl) ketEl.value = clean;
      return;
    }
    const parsed = FinancePro.parseQuickTxInput(clean, DB.categories, DB.wallets, getAutoCategoryRules(), localToday());
    if (parsed && parsed.valid) {
      if (typeof root.setFormType === 'function') root.setFormType(parsed.tipe);
      const nomEl = document.getElementById('tr_nominal');
      if (nomEl) nomEl.value = formatNominalInputValue(parsed.nominal);
      const catEl = document.getElementById('tr_kategori');
      if (catEl && parsed.kategori) {
        const hasOpt = Array.from(catEl.options || []).some((o) => o.value === parsed.kategori);
        if (hasOpt) catEl.value = parsed.kategori;
      }
      const walEl = document.getElementById('tr_wallet');
      if (walEl && parsed.walletId) walEl.value = parsed.walletId;
      if (ketEl) ketEl.value = parsed.keterangan || clean;
    } else if (ketEl) {
      ketEl.value = clean;
    }
  }

  function setVoiceBtnListening(listening) {
    if (typeof document === 'undefined') return;
    ['btnVoiceQuickAdd', 'btnVoiceForm'].forEach((id) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.setAttribute('aria-pressed', listening ? 'true' : 'false');
      btn.classList.toggle('animate-pulse', listening);
      btn.classList.toggle('text-rose-600', listening);
    });
  }

  function startVoiceQuickAdd(targetId) {
    if (activeVoiceRecognition) {
      try { activeVoiceRecognition.abort(); } catch (_) { /* ignore */ }
      activeVoiceRecognition = null;
      setVoiceBtnListening(false);
      return Promise.resolve(null);
    }
    const SpeechRec = root.SpeechRecognition || root.webkitSpeechRecognition;
    if (typeof SpeechRec !== 'function') {
      Swal.fire(swalOpt({
        icon: 'info',
        title: typeof t === 'function' ? t('voice.unsupported_title') : 'Input suara belum didukung',
        text: typeof t === 'function' ? t('voice.unsupported_text') : 'Gunakan browser berbasis Chrome/Edge atau ketik langsung di Catat Kilat.'
      }));
      return Promise.resolve(null);
    }
    if (root.navigator && root.navigator.onLine === false) {
      Swal.fire(swalOpt({
        icon: 'warning',
        title: typeof t === 'function' ? t('voice.offline_title') : 'Perlu koneksi internet',
        text: typeof t === 'function' ? t('voice.offline_text') : 'Pengenalan suara memerlukan koneksi internet.'
      }));
      return Promise.resolve(null);
    }
    const rec = new SpeechRec();
    activeVoiceRecognition = rec;
    const langPref = (() => { try { return localStorage.getItem('lang'); } catch (_) { return 'id'; } })();
    rec.lang = langPref === 'en' ? 'en-US' : 'id-ID';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    setVoiceBtnListening(true);
    if (typeof root.triggerHaptic === 'function') {
      try { root.triggerHaptic('light'); } catch (_) { /* ignore */ }
    }
    return new Promise((resolve) => {
      let settled = false;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        if (activeVoiceRecognition === rec) activeVoiceRecognition = null;
        setVoiceBtnListening(false);
        resolve(val);
      };
      rec.onresult = (ev) => {
        const transcript = (ev && ev.results && ev.results[0] && ev.results[0][0] && ev.results[0][0].transcript) || '';
        const clean = String(transcript).trim();
        if (clean) {
          if (typeof root.triggerHaptic === 'function') {
            try { root.triggerHaptic('success'); } catch (_) { /* ignore */ }
          }
          if (targetId === 'form') {
            applyVoiceTranscriptToForm(clean);
          } else {
            const inp = document.getElementById(targetId || 'quickAddInput');
            if (inp) {
              inp.value = clean;
              if (inp.id === 'quickAddInput') previewQuickAdd();
              if (typeof inp.focus === 'function') inp.focus();
            }
          }
        }
        finish(clean || null);
      };
      rec.onerror = (ev) => {
        const err = ev && ev.error ? String(ev.error) : '';
        if (err === 'not-allowed' || err === 'service-not-allowed') {
          Swal.fire(swalOpt({
            icon: 'warning',
            title: typeof t === 'function' ? t('voice.denied_title') : 'Izin mikrofon ditolak',
            text: typeof t === 'function' ? t('voice.denied_text') : 'Izinkan akses mikrofon di pengaturan browser/aplikasi untuk memakai input suara.'
          }));
        }
        finish(null);
      };
      rec.onend = () => finish(null);
      try {
        rec.start();
      } catch (_) {
        finish(null);
      }
    });
  }

  function safeReadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (err) {
      console.warn('[Pro] Gagal membaca cache lokal:', key, err);
      return fallback;
    }
  }

  function safeWriteJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {
      /* ignore */
    }
  }

  function swalOpt(extra) {
    return Object.assign({ customClass: { popup: typeof getSwalClass === 'function' ? getSwalClass() : '' } }, extra || {});
  }

  function getAutoCategoryRules() {
    const saved = safeReadJson(KEYS.AUTOCAT_RULES, []);
    return Array.isArray(saved) ? saved : [];
  }

  function previewQuickAdd() {
    const input = document.getElementById('quickAddInput');
    const preview = document.getElementById('quickAddPreview');
    if (!input || !preview || typeof FinancePro === 'undefined' || typeof DB === 'undefined') return;
    const text = String(input.value || '').trim();
    if (!text) {
      preview.classList.add('hide');
      preview.textContent = '';
      return;
    }
    const todayStr = localToday();
    const parsed = FinancePro.parseQuickTxInput(text, DB.categories, DB.wallets, getAutoCategoryRules(), todayStr);
    preview.classList.remove('hide');
    if (!parsed.valid) {
      renderHtml(preview, '<span class="text-amber-700 dark:text-amber-400">Ketik nominal agar siap dicatat (contoh: kopi 25rb bca)</span>');
      return;
    }
    const badgeCls = parsed.tipe === 'Pemasukan'
      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
      : 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300';
    const tagsHtml = parsed.tags.map((tg) => `<span class="px-1.5 py-0.5 rounded bg-brand/10 text-brand dark:text-brand-ink">${escapeHtmlJS(tg)}</span>`).join(' ');
    renderHtml(preview, `
      <span class="px-2 py-0.5 rounded-full ${badgeCls} font-bold mr-1">${escapeHtmlJS(parsed.tipe)}</span>
      <strong class="text-slate-800 dark:text-white mr-1">${escapeHtmlJS(formatRupiah(parsed.nominal).replace(',00', ''))}</strong>
      · <span>${escapeHtmlJS(parsed.kategori)}</span>
      ${parsed.walletName ? ` · <span>${escapeHtmlJS(parsed.walletName)}</span>` : ''}
      · <span class="italic">${escapeHtmlJS(parsed.keterangan)}</span> ${tagsHtml}
    `);
  }

  async function saveQuickTransactionObject(txPayload) {
    const txMonth = typeof cycleOfDate === 'function' ? cycleOfDate(txPayload.tanggal) : DB.currentPeriod;
    const needSwitch = txMonth && txMonth !== DB.currentPeriod;
    const data = await callServer('api_addTransaction', txPayload);
    if (needSwitch) {
      await callServer('api_savePeriod', txMonth);
      if (data) data.currentPeriod = txMonth;
      if (root.fpMonth) {
        try { root.fpMonth.setDate(txMonth, false); } catch (_) { /* ignore */ }
      }
    }
    await refreshFromServer(data);
    return data;
  }

  async function submitQuickAdd(e) {
    if (e) e.preventDefault();
    const input = document.getElementById('quickAddInput');
    const btn = document.getElementById('btnQuickAddSubmit');
    if (!input || typeof FinancePro === 'undefined' || (btn && btn.disabled)) return;
    const todayStr = localToday();
    const parsed = FinancePro.parseQuickTxInput(input.value, DB.categories, DB.wallets, getAutoCategoryRules(), todayStr);
    if (!parsed.valid) {
      Swal.fire(swalOpt({ icon: 'warning', title: 'Format belum lengkap', text: 'Sertakan nominal dan keterangan singkat, contoh: kopi 25rb bca' }));
      return;
    }
    const savedNodes = btn ? Array.from(btn.childNodes) : [];
    if (btn) {
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      btn.classList.add('opacity-75');
      renderHtml(btn, '<span class="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" aria-hidden="true"></span><span class="hidden sm:inline">Menyimpan...</span>');
    }
    try {
      const savedData = await saveQuickTransactionObject({
        tanggal: parsed.tanggal,
        tipe: parsed.tipe,
        kategori: parsed.kategori,
        nominal: parsed.nominal,
        keterangan: parsed.keterangan,
        walletId: parsed.walletId
      });
      input.value = '';
      previewQuickAdd();
      const quickTxId = savedData && savedData.transaction && savedData.transaction.id;
      if (quickTxId) {
        showQuickUndoToast(quickTxId, parsed.keterangan || parsed.kategori, parsed.nominal);
      } else {
        Swal.fire(swalOpt({
          icon: 'success',
          title: tplT('tpl.recorded', 'Tercatat'),
          text: `${parsed.kategori} · ${formatRupiah(parsed.nominal).replace(',00', '')}`,
          timer: 1300,
          showConfirmButton: false
        }));
      }
    } catch (err) {
      if (typeof showActionError === 'function') showActionError(err);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.removeAttribute('aria-busy');
        btn.classList.remove('opacity-75');
        btn.replaceChildren(...savedNodes);
      }
    }
  }

  /* ============================================================
     TEMPLATE TRANSAKSI + CATAT 1-KETUK (langkah 2 Catat Cepat)
     Template tersimpan per pengguna di settings server
     (DB.quickTemplates; demo = state sesi) — bukan localStorage
     global lama yang bocor antar akun di perangkat sama.
     Pagar: tidak ada pencatatan tanpa ketuk pengguna; setiap
     catat 1-ketuk menampilkan toast Urungkan; saran hanya dari
     pola transaksi pengguna sendiri dan tidak pernah mencatat
     sendiri (menyimpan saran pun atas klik pengguna).
     ============================================================ */
  const tplT = (key, fallback) => (typeof t === 'function' && t(key) !== key ? t(key) : fallback);
  let quickRecordBusy = false;
  let legacyTplMigrationTried = false;

  function getSavedQuickTemplates() {
    const raw = (typeof DB !== 'undefined' && Array.isArray(DB.quickTemplates)) ? DB.quickTemplates : [];
    const clean = typeof FinancePro !== 'undefined'
      ? FinancePro.normalizeQuickTemplates(raw).templates : raw;
    return typeof FinancePro !== 'undefined' ? FinancePro.sortQuickTemplates(clean) : clean;
  }

  function templateSig(tpl) {
    return [tpl.tipe, String(tpl.kategori || '').toLowerCase(),
      String(tpl.keterangan || '').trim().toLowerCase(), String(tpl.walletId || '')].join('|');
  }

  function getTemplateSuggestions(saved) {
    if (typeof FinancePro === 'undefined' || typeof DB === 'undefined') return [];
    const savedSigs = new Set(saved.map(templateSig));
    return FinancePro.buildFrequentTemplates(DB.transactions || [], 12)
      .filter((m) => m.count >= 2 && !savedSigs.has(templateSig(m)))
      .slice(0, 4)
      .map((m) => Object.assign({}, m, { kind: 'suggestion' }));
  }

  // Migrasi sekali template localStorage lama (kunci global) ke
  // settings akun — HANYA bila pengguna terakhir di perangkat ini
  // adalah pengguna yang sedang masuk; bila beda akun, kunci lama
  // dihapus tanpa dimigrasi supaya tidak bocor ke akun lain.
  async function maybeMigrateLegacyQuickTemplates() {
    if (legacyTplMigrationTried || root.__mkDemoMode) return;
    legacyTplMigrationTried = true;
    let legacy = null;
    try { legacy = safeReadJson(KEYS.QUICK_TEMPLATES, null); } catch (_) { legacy = null; }
    if (!Array.isArray(legacy) || !legacy.length) return;
    const uid = String(root.__mkAuthUserId || '');
    let lastUid = '';
    try { lastUid = String(localStorage.getItem('mk_last_user_id') || ''); } catch (_) { lastUid = ''; }
    const clearLegacy = () => { try { localStorage.removeItem(KEYS.QUICK_TEMPLATES); } catch (_) { /* abaikan */ } };
    if (!uid) { legacyTplMigrationTried = false; return; }
    if (lastUid && lastUid !== uid) { clearLegacy(); return; }
    if (getSavedQuickTemplates().length) { clearLegacy(); return; }
    const migrated = FinancePro.normalizeQuickTemplates(legacy.map((x) => Object.assign({}, x, {
      pinned: true,
      keterangan: x.keterangan || x.label || ''
    }))).templates;
    if (!migrated.length) { clearLegacy(); return; }
    try {
      await persistQuickTemplates(migrated);
      clearLegacy();
      renderQuickTemplates();
    } catch (_) { /* gagal migrasi: kunci lama dipertahankan, coba lagi sesi berikut */ legacyTplMigrationTried = false; }
  }

  async function persistQuickTemplates(list) {
    const clean = FinancePro.normalizeQuickTemplates(list, { strict: true });
    if (clean.errors.length) throw new Error(clean.errors[0]);
    const res = await callServer('api_saveQuickTemplates', clean.templates);
    if (res && Array.isArray(res.quickTemplates)) DB.quickTemplates = res.quickTemplates;
    else if (res && res._offlineQueued) DB.quickTemplates = clean.templates;
    else DB.quickTemplates = clean.templates;
    return DB.quickTemplates;
  }

  function renderQuickTemplates() {
    const container = document.getElementById('quickTemplateChips');
    if (!container || !root.isDataReady) return;
    maybeMigrateLegacyQuickTemplates();
    const saved = getSavedQuickTemplates().map((tpl) => Object.assign({}, tpl, { kind: 'saved' }));
    const suggestions = getTemplateSuggestions(saved);
    cachedQuickTemplates = saved.concat(suggestions);
    if (!cachedQuickTemplates.length) {
      renderHtml(container, `<span class="text-xs text-slate-500 dark:text-slate-400 shrink-0 whitespace-nowrap">${escapeHtmlJS(tplT('tpl.empty_chips', 'Belum ada template. Buat lewat Kelola Template, atau simpan saran dari kebiasaanmu.'))}</span>`);
      return;
    }
    renderHtml(container, cachedQuickTemplates.map((tpl, idx) => {
      const isSuggestion = tpl.kind === 'suggestion';
      const iconHtml = isSuggestion
        ? '<i class="ph-bold ph-lightning text-xs shrink-0" aria-hidden="true"></i>'
        : (tpl.pinned
          ? '<i class="ph-fill ph-push-pin text-xs shrink-0" aria-hidden="true"></i>'
          : '<i class="ph ph-star text-xs shrink-0" aria-hidden="true"></i>');
      const tone = tpl.tipe === 'Pemasukan'
        ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200/70 dark:border-emerald-900/40'
        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700';
      const amountText = Number(tpl.nominal) > 0
        ? formatShortIDR(tpl.nominal)
        : tplT('tpl.fill_amount', 'isi nominal');
      const mainBtn = `<button type="button" ${mkActionAttrs('applyQuickTemplate', [idx])} title="${escapeHtmlJS(isSuggestion ? tplT('tpl.suggestion', 'Saran dari kebiasaanmu') : tpl.label)}" class="min-h-11 px-3 py-1 rounded-full border text-xs font-bold inline-flex items-center gap-1 hover:border-brand transition-colors shrink-0 whitespace-nowrap tabular-nums ${tone}">${iconHtml}<span>${escapeHtmlJS(tpl.label)} · ${escapeHtmlJS(amountText)}</span></button>`;
      if (!isSuggestion) return mainBtn;
      const saveLabel = tplT('tpl.save_suggestion', 'Simpan jadi template');
      return `<span class="inline-flex items-center gap-1 shrink-0">${mainBtn}<button type="button" ${mkActionAttrs('saveSuggestionAsTemplate', [idx])} title="${escapeHtmlJS(saveLabel)}" aria-label="${escapeHtmlJS(saveLabel)}: ${escapeHtmlJS(tpl.label)}" class="min-w-11 min-h-11 rounded-full border border-dashed border-slate-300 dark:border-slate-600 text-slate-500 dark:text-slate-400 inline-flex items-center justify-center hover:border-brand hover:text-brand dark:hover:text-brand-ink transition-colors"><i class="ph ph-star text-sm" aria-hidden="true"></i></button></span>`;
    }).join(''));
  }

  function resolveTemplateWalletId(tpl) {
    const wallets = (typeof DB !== 'undefined' && Array.isArray(DB.wallets)) ? DB.wallets : [];
    if (tpl.walletId && wallets.some((w) => String(w.id) === String(tpl.walletId))) {
      return { walletId: tpl.walletId, walletGone: false };
    }
    const primary = wallets.find((w) => String(w.id) === String(DB.primaryBankWalletId || ''));
    const fallback = primary || wallets[0];
    return { walletId: fallback ? fallback.id : '', walletGone: Boolean(tpl.walletId) };
  }

  // Toast sukses + Urungkan (menghapus transaksi yang baru dibuat).
  // Dipakai catat 1-ketuk, Catat Kilat, dan simpan form duplikat/
  // template nominal kosong (lewat root.showQuickUndoToast).
  function showQuickUndoToast(txId, label, nominal) {
    if (!txId || typeof document === 'undefined') return;
    const prev = document.getElementById('mkQuickUndoToast');
    if (prev) { if (typeof prev._mkCleanup === 'function') prev._mkCleanup(); prev.remove(); }
    const toast = document.createElement('div');
    toast.id = 'mkQuickUndoToast';
    toast.setAttribute('role', 'status');
    toast.className = 'mk-toast fixed left-4 right-4 sm:left-auto sm:right-4 z-50 sm:max-w-sm bg-slate-900 dark:bg-white text-white dark:text-slate-900 rounded-2xl shadow-2xl overflow-hidden border border-slate-700 dark:border-slate-200';
    const amount = Number(nominal) > 0 ? ` (${formatRupiah(nominal).replace(',00', '')})` : '';
    renderHtml(toast, `
      <div class="p-3.5 flex items-center justify-between gap-3">
        <span class="text-xs font-semibold truncate tabular-nums" title="${escapeHtmlJS(tplT('tpl.recorded', 'Tercatat'))}: ${escapeHtmlJS(label)}${escapeHtmlJS(amount)}">${escapeHtmlJS(tplT('tpl.recorded', 'Tercatat'))}: ${escapeHtmlJS(label)}${escapeHtmlJS(amount)}</span>
        <div class="flex items-center gap-1.5 shrink-0">
          <button type="button" id="btnUndoQuickTx" class="px-3 min-h-11 rounded-xl bg-brand hover:bg-brand-hover text-white text-xs font-bold transition-colors">${escapeHtmlJS(tplT('tpl.undo', 'Urungkan'))}</button>
          <button type="button" id="btnDismissQuickTx" aria-label="${escapeHtmlJS(tplT('btn.tutup', 'Tutup'))}" class="w-11 h-11 rounded-lg flex items-center justify-center opacity-80 hover:opacity-100"><i class="ph ph-x" aria-hidden="true"></i></button>
        </div>
      </div>
      <div class="h-1 bg-slate-800 dark:bg-slate-200"><div class="mk-toast-progress h-full bg-brand"></div></div>
    `);
    document.body.appendChild(toast);
    if (typeof root.requestAnimationFrame === 'function') {
      root.requestAnimationFrame(() => { toast.dataset.open = 'true'; });
    } else {
      toast.dataset.open = 'true';
    }
    let remaining = 8000;
    let startedAt = Date.now();
    let timer = null;
    const closeToast = () => {
      root.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisChange);
      delete toast.dataset.open;
      root.setTimeout(() => toast.remove(), 200);
    };
    const pause = () => {
      if (!timer) return;
      root.clearTimeout(timer);
      timer = null;
      remaining = Math.max(0, remaining - (Date.now() - startedAt));
      toast.dataset.paused = 'true';
    };
    const resume = () => {
      if (timer || document.hidden) return;
      delete toast.dataset.paused;
      startedAt = Date.now();
      timer = root.setTimeout(closeToast, Math.max(250, remaining));
    };
    const onVisChange = () => (document.hidden ? pause() : resume());
    toast._mkCleanup = () => { root.clearTimeout(timer); document.removeEventListener('visibilitychange', onVisChange); };
    toast.addEventListener('mouseenter', pause);
    toast.addEventListener('mouseleave', resume);
    toast.addEventListener('focusin', pause);
    toast.addEventListener('focusout', resume);
    document.addEventListener('visibilitychange', onVisChange);
    resume();

    document.getElementById('btnDismissQuickTx').onclick = closeToast;
    document.getElementById('btnUndoQuickTx').onclick = async () => {
      closeToast();
      try {
        const existing = (DB.transactions || []).find((x) => String(x.id) === String(txId));
        const res = await callServer('api_deleteTransaction', txId, existing ? existing.version : undefined);
        await refreshFromServer(res);
        Swal.fire(swalOpt({
          icon: 'success', title: tplT('tpl.undone', 'Pencatatan dibatalkan.'),
          timer: 1200, showConfirmButton: false
        }));
      } catch (err) {
        Swal.fire(swalOpt({
          icon: 'error', title: tplT('tpl.undo_failed', 'Gagal mengurungkan. Hapus transaksinya dari histori.'),
          text: typeof root.toUserErrorMessage === 'function' ? root.toUserErrorMessage(err) : undefined
        }));
      }
    };
  }

  // Nominal kosong: buka form terisi — pengguna isi nominal + Simpan.
  function openTemplateForm(tpl) {
    if (typeof root.openForm !== 'function') return;
    root.openForm(tpl.tipe === 'Pemasukan' ? 'Pemasukan' : 'Pengeluaran');
    root.__mkUndoAfterSave = true;
    const catEl = document.getElementById('tr_kategori');
    if (catEl && tpl.kategori) {
      const hasOpt = Array.from(catEl.options || []).some((o) => o.value === tpl.kategori);
      if (!hasOpt) {
        const opt = document.createElement('option');
        opt.value = tpl.kategori;
        opt.textContent = tpl.kategori;
        catEl.appendChild(opt);
      }
      catEl.value = tpl.kategori;
      if (typeof root.renderCategoryChips === 'function') root.renderCategoryChips();
    }
    const { walletId } = resolveTemplateWalletId(tpl);
    const walEl = document.getElementById('tr_wallet');
    if (walEl && walletId) {
      walEl.value = walletId;
      walEl.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const noteEl = document.getElementById('tr_keterangan');
    if (noteEl) {
      noteEl.value = tpl.keterangan || tpl.label || '';
      const det = document.getElementById('tr_advanced_details');
      if (det && noteEl.value) det.open = true;
    }
    const nomEl = document.getElementById('tr_nominal');
    if (nomEl) {
      nomEl.value = '';
      root.setTimeout(() => nomEl.focus({ preventScroll: true }), 90);
    }
  }

  async function applyQuickTemplate(idx) {
    const tpl = cachedQuickTemplates[idx];
    if (!tpl || quickRecordBusy) return;
    if (!(Number(tpl.nominal) > 0)) { openTemplateForm(tpl); return; }
    const { walletId, walletGone } = resolveTemplateWalletId(tpl);
    if (!walletId) {
      Swal.fire(swalOpt({ icon: 'warning', title: tplT('tpl.no_wallet', 'Belum ada dompet. Buat dompet dulu, lalu catat lagi.') }));
      return;
    }
    quickRecordBusy = true;
    try {
      const data = await saveQuickTransactionObject({
        tanggal: localToday(),
        tipe: tpl.tipe || 'Pengeluaran',
        kategori: tpl.kategori || 'Lainnya',
        nominal: Number(tpl.nominal),
        keterangan: tpl.keterangan || tpl.label,
        walletId
      });
      const txId = data && data.transaction && data.transaction.id;
      if (typeof root.mkPixelFeedback === 'function') { try { root.mkPixelFeedback('coin'); } catch (_) { /* abaikan */ } }
      if (txId) {
        showQuickUndoToast(txId, tpl.label, tpl.nominal);
        if (walletGone) {
          root.setTimeout(() => Swal.fire(swalOpt({
            icon: 'info', title: tplT('tpl.wallet_gone', 'Dompet template sudah tidak ada, dipakai dompet utama.'),
            timer: 2200, showConfirmButton: false
          })), 300);
        }
      } else {
        Swal.fire(swalOpt({
          icon: 'success', title: tplT('tpl.recorded', 'Tercatat'),
          text: `${tpl.kategori} · ${formatRupiah(tpl.nominal).replace(',00', '')}`,
          timer: 1500, showConfirmButton: false
        }));
      }
    } catch (err) {
      // Gagal catat = pesan jelas, tidak ada transaksi setengah
      // (satu insert atomik di server/demo/antrean offline).
      if (typeof showActionError === 'function') showActionError(err);
    } finally {
      quickRecordBusy = false;
    }
  }

  async function saveSuggestionAsTemplate(idx) {
    const tpl = cachedQuickTemplates[idx];
    if (!tpl || tpl.kind !== 'suggestion') return;
    try {
      const saved = getSavedQuickTemplates();
      await persistQuickTemplates(saved.concat([{
        id: 'tpl-' + Date.now().toString(36),
        label: tpl.label, tipe: tpl.tipe, kategori: tpl.kategori,
        nominal: tpl.nominal, keterangan: tpl.keterangan || '',
        walletId: tpl.walletId || '', pinned: false
      }]));
      renderQuickTemplates();
      Swal.fire(swalOpt({
        icon: 'success', title: tplT('tpl.saved', 'Template tersimpan.'),
        timer: 1200, showConfirmButton: false
      }));
    } catch (err) {
      if (typeof showActionError === 'function') showActionError(err);
    }
  }

  function syncTemplateCategorySelect() {
    const tipeEl = document.getElementById('tpl-tipe');
    const catEl = document.getElementById('tpl-cat');
    if (!tipeEl || !catEl) return;
    const rawList = tipeEl.value === 'Pemasukan'
      ? (DB.categories?.pemasukan || [])
      : (DB.categories?.pengeluaran || []);
    const list = rawList.length ? rawList : ['Lainnya'];
    const prev = catEl.value;
    renderSelectOptions(catEl, list, null, list.includes(prev) ? prev : list[0]);
  }

  // Mutasi daftar dari modal: pin/urut/hapus/ubah — semua lewat
  // persistQuickTemplates (server/demo), gagal = pesan + daftar
  // lama tetap tampil.
  async function mutateQuickTemplates(mutator, reopen) {
    try {
      const next = mutator(getSavedQuickTemplates().slice());
      if (!next) return false;
      await persistQuickTemplates(next);
      renderQuickTemplates();
      if (reopen !== false) { Swal.close(); openQuickTemplatesModal(); }
      return true;
    } catch (err) {
      if (typeof showActionError === 'function') showActionError(err);
      return false;
    }
  }

  function tplTogglePin(id) {
    return mutateQuickTemplates((list) => list.map((x) =>
      String(x.id) === String(id) ? Object.assign({}, x, { pinned: !x.pinned }) : x));
  }

  function tplMove(id, dir) {
    return mutateQuickTemplates((list) => {
      const i = list.findIndex((x) => String(x.id) === String(id));
      const j = i + (Number(dir) < 0 ? -1 : 1);
      if (i < 0 || j < 0 || j >= list.length) return null;
      const tmp = list[i]; list[i] = list[j]; list[j] = tmp;
      return list;
    });
  }

  function tplDelete(id) {
    return mutateQuickTemplates((list) => list.filter((x) => String(x.id) !== String(id)));
  }

  function tplEdit(id) {
    const tpl = getSavedQuickTemplates().find((x) => String(x.id) === String(id));
    if (!tpl) return;
    const setVal = (elId, v) => { const el = document.getElementById(elId); if (el) el.value = v; };
    setVal('tpl-edit-id', tpl.id);
    setVal('tpl-label', tpl.label);
    setVal('tpl-tipe', tpl.tipe);
    syncTemplateCategorySelect();
    const catEl = document.getElementById('tpl-cat');
    if (catEl) {
      if (!Array.from(catEl.options || []).some((o) => o.value === tpl.kategori)) {
        const opt = document.createElement('option');
        opt.value = tpl.kategori; opt.textContent = tpl.kategori;
        catEl.appendChild(opt);
      }
      catEl.value = tpl.kategori;
    }
    setVal('tpl-amt', Number(tpl.nominal) > 0 ? formatNominalInputValue(tpl.nominal) : '');
    setVal('tpl-wallet', tpl.walletId || '');
    setVal('tpl-note', tpl.keterangan || '');
    const pinEl = document.getElementById('tpl-pin');
    if (pinEl) pinEl.checked = Boolean(tpl.pinned);
    const confirmBtn = document.querySelector('.swal2-confirm');
    if (confirmBtn) confirmBtn.textContent = tplT('tpl.save_changes', 'Simpan Perubahan');
    const labelEl = document.getElementById('tpl-label');
    if (labelEl) labelEl.focus();
  }

  async function openQuickTemplatesModal() {
    const saved = getSavedQuickTemplates();
    const iconBtn = (action, args, icon, label, cls) =>
      `<button type="button" ${mkActionAttrs(action, args)} title="${escapeHtmlJS(label)}" aria-label="${escapeHtmlJS(label)}" class="min-w-11 min-h-11 rounded-xl ${cls} inline-flex items-center justify-center shrink-0"><i class="ph ${icon} text-sm" aria-hidden="true"></i></button>`;
    const listHtml = saved.length
      ? saved.map((tpl) => `
          <div class="p-2 rounded-xl bg-slate-50 dark:bg-slate-800 text-xs">
            <span class="block min-w-0 truncate font-semibold tabular-nums" title="${escapeHtmlJS(tpl.label)}">${tpl.pinned ? '<i class="ph-fill ph-push-pin text-brand dark:text-brand-ink" aria-hidden="true"></i> ' : ''}${escapeHtmlJS(tpl.label)} · ${escapeHtmlJS(Number(tpl.nominal) > 0 ? formatRupiah(tpl.nominal).replace(',00', '') : tplT('tpl.fill_amount', 'isi nominal'))}<span class="block text-slate-500 dark:text-slate-400 truncate">${escapeHtmlJS(tpl.tipe)} · ${escapeHtmlJS(tpl.kategori)}</span></span>
            <span class="flex items-center justify-end gap-1 mt-1">
            ${iconBtn('tplTogglePin', [tpl.id], 'ph-star', tplT('tpl.pin_toggle', 'Pin / lepas pin'), 'bg-brand/10 text-brand dark:text-brand-ink')}
            ${iconBtn('tplMove', [tpl.id, -1], 'ph-caret-down rotate-180 inline-block', tplT('tpl.move_up', 'Naikkan'), 'bg-slate-200/70 dark:bg-slate-700 text-slate-600 dark:text-slate-300')}
            ${iconBtn('tplMove', [tpl.id, 1], 'ph-caret-down', tplT('tpl.move_down', 'Turunkan'), 'bg-slate-200/70 dark:bg-slate-700 text-slate-600 dark:text-slate-300')}
            ${iconBtn('tplEdit', [tpl.id], 'ph-pencil', tplT('tpl.edit', 'Ubah'), 'bg-blue-50 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400')}
            ${iconBtn('tplDelete', [tpl.id], 'ph-trash', tplT('tpl.delete', 'Hapus'), 'bg-rose-500/10 text-rose-600 dark:text-rose-400')}
            </span>
          </div>`).join('')
      : `<p class="text-xs text-slate-500">${escapeHtmlJS(tplT('tpl.none_saved', 'Belum ada template tersimpan.'))}</p>`;

    const res = await Swal.fire(swalOpt({
      title: tplT('tpl.title', 'Template Transaksi'),
      width: 560,
      html: `
        <div class="text-left space-y-3">
          <p class="text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(tplT('tpl.hint', 'Ketuk chip template untuk mencatat hari ini. Nominal kosong berarti form dibuka terisi dan kamu mengisi nominalnya. Template tersimpan di akunmu.'))}</p>
          <div id="tplSavedList" class="space-y-1.5 max-h-52 overflow-y-auto">${listHtml}</div>
          <div class="border-t border-slate-200 dark:border-slate-700 pt-3 grid grid-cols-2 gap-2 text-xs">
            <input type="hidden" id="tpl-edit-id" value="">
            <label class="col-span-2 font-bold text-slate-600 dark:text-slate-300" for="tpl-label">${escapeHtmlJS(tplT('tpl.name', 'Nama template'))}</label>
            <input id="tpl-label" maxlength="60" class="swal2-input col-span-2" style="margin:0;width:100%" placeholder="${escapeHtmlJS(tplT('tpl.name_ph', 'Nama singkat (mis. Kopi Pagi)'))}">
            <label class="font-bold text-slate-600 dark:text-slate-300" for="tpl-tipe">${escapeHtmlJS(tplT('tpl.type', 'Jenis'))}</label>
            <label class="font-bold text-slate-600 dark:text-slate-300" for="tpl-cat">${escapeHtmlJS(tplT('tpl.category', 'Kategori'))}</label>
            <select id="tpl-tipe" class="swal2-select" style="margin:0;width:100%">
              <option value="Pengeluaran">Pengeluaran</option>
              <option value="Pemasukan">Pemasukan</option>
            </select>
            <select id="tpl-cat" class="swal2-select" style="margin:0;width:100%"></select>
            <label class="col-span-2 font-bold text-slate-600 dark:text-slate-300" for="tpl-amt">${escapeHtmlJS(tplT('tpl.amount', 'Nominal (opsional)'))}</label>
            <input id="tpl-amt" type="text" inputmode="numeric" class="swal2-input col-span-2 tabular-nums" style="margin:0;width:100%" placeholder="${escapeHtmlJS(tplT('tpl.amount_ph', 'Kosongkan bila nominal berubah-ubah'))}">
            <label class="col-span-2 font-bold text-slate-600 dark:text-slate-300" for="tpl-wallet">${escapeHtmlJS(tplT('tpl.wallet', 'Dompet'))}</label>
            <select id="tpl-wallet" class="swal2-select col-span-2" style="margin:0;width:100%">
              <option value="">${escapeHtmlJS(tplT('tpl.wallet_auto', 'Otomatis (dompet utama)'))}</option>
              ${walletOptions('')}
            </select>
            <label class="col-span-2 font-bold text-slate-600 dark:text-slate-300" for="tpl-note">${escapeHtmlJS(tplT('tpl.note', 'Keterangan'))}</label>
            <input id="tpl-note" maxlength="200" class="swal2-input col-span-2" style="margin:0;width:100%" placeholder="${escapeHtmlJS(tplT('tpl.note_ph', 'Keterangan transaksi (opsional)'))}">
            <label class="col-span-2 flex items-center gap-2 font-bold text-slate-600 dark:text-slate-300 cursor-pointer min-h-11">
              <input type="checkbox" id="tpl-pin" class="w-4 h-4 accent-brand">
              <span>${escapeHtmlJS(tplT('tpl.pin', 'Pin di depan'))}</span>
            </label>
          </div>
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: tplT('tpl.add', 'Tambah Template'),
      cancelButtonText: t('btn.tutup'),
      didOpen: () => {
        bindNominalInputs(['tpl-amt']);
        syncTemplateCategorySelect();
        document.getElementById('tpl-tipe')?.addEventListener('change', syncTemplateCategorySelect);
      },
      preConfirm: () => {
        const label = String(document.getElementById('tpl-label').value || '').trim();
        if (!label) {
          Swal.showValidationMessage(tplT('tpl.need_name', 'Isi nama template dulu.'));
          return false;
        }
        const amtRaw = String(document.getElementById('tpl-amt').value || '').trim();
        const nominal = amtRaw ? parseFormattedNominal(amtRaw) : null;
        if (amtRaw && (!Number.isFinite(nominal) || nominal <= 0)) {
          Swal.showValidationMessage(tplT('tpl.amount_invalid', 'Nominal harus di atas 0, atau kosongkan bila berubah-ubah.'));
          return false;
        }
        return {
          editId: String(document.getElementById('tpl-edit-id').value || ''),
          label,
          tipe: document.getElementById('tpl-tipe').value,
          kategori: document.getElementById('tpl-cat').value || 'Lainnya',
          nominal,
          walletId: document.getElementById('tpl-wallet')?.value || '',
          keterangan: String(document.getElementById('tpl-note').value || '').trim(),
          pinned: Boolean(document.getElementById('tpl-pin')?.checked)
        };
      }
    }));

    if (res.isConfirmed && res.value) {
      const v = res.value;
      const ok = await mutateQuickTemplates((list) => {
        if (v.editId) {
          const { editId, ...fields } = v;
          return list.map((x) => String(x.id) === editId
            ? Object.assign({}, x, fields, { id: x.id }) : x);
        }
        const { editId, ...fields } = v;
        return list.concat([Object.assign({}, fields, { id: 'tpl-' + Date.now().toString(36) })]);
      }, false);
      if (ok) openQuickTemplatesModal();
    }
  }

  function showPwaUpdateToast(reg) {
    if (document.getElementById('pwaUpdateToast')) return;
    const toast = document.createElement('div');
    toast.id = 'pwaUpdateToast';
    toast.setAttribute('data-open', 'false');
    toast.className = 'mk-toast fixed left-4 right-4 sm:left-auto sm:right-4 z-50 sm:max-w-sm bg-slate-900 dark:bg-white text-white dark:text-slate-900 rounded-2xl shadow-2xl p-3.5 flex items-center gap-3 border border-slate-700 dark:border-slate-200';
    renderHtml(toast, `
      <i class="ph ph-sparkle text-xl text-brand-ink dark:text-brand shrink-0" aria-hidden="true"></i>
      <div class="min-w-0 flex-1 text-xs">
        <p class="font-bold">Pembaruan tersedia</p>
        <p class="opacity-80 text-xs">Muat ulang untuk memakai versi terbaru.</p>
      </div>
      <button type="button" id="pwaReloadBtn" class="min-h-9 px-3 py-1.5 rounded-xl bg-brand text-white text-xs font-bold shrink-0">Muat Ulang</button>
      <button type="button" id="pwaDismissBtn" aria-label="Tutup" class="w-8 h-8 rounded-lg opacity-75 hover:opacity-100 flex items-center justify-center"><i class="ph ph-x" aria-hidden="true"></i></button>
    `);
    document.body.appendChild(toast);
    if (typeof root.requestAnimationFrame === 'function') {
      root.requestAnimationFrame(() => toast.setAttribute('data-open', 'true'));
    } else {
      toast.setAttribute('data-open', 'true');
    }
    const dismiss = () => {
      toast.setAttribute('data-open', 'false');
      root.setTimeout(() => toast.remove(), 190);
    };
    document.getElementById('pwaReloadBtn').onclick = () => {
      if (reg && reg.waiting) {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        root.setTimeout(() => window.location.reload(), 1500);
        return;
      }
      window.location.reload();
    };
    document.getElementById('pwaDismissBtn').onclick = dismiss;
  }

  root.__mkPro = Object.assign(root.__mkPro || {}, { KEYS, safeReadJson, safeWriteJson, swalOpt });
  Object.assign(root, {
    getAutoCategoryRules,
    previewQuickAdd,
    submitQuickAdd,
    startVoiceQuickAdd,
    renderQuickTemplates,
    applyQuickTemplate,
    saveSuggestionAsTemplate,
    openQuickTemplatesModal,
    tplTogglePin, tplMove, tplDelete, tplEdit,
    showQuickUndoToast,
    showPwaUpdateToast
  });
})(typeof window !== 'undefined' ? window : globalThis);
