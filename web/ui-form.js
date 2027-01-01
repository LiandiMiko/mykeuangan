// @depends-on: ui-state.js
/* global DB, Swal, callServer, refreshFromServer, formatRupiah, formatMoney, walletCurrencyOf, txCurrencyOf, escapeHtmlJS, escapeAttrJS, renderHtml, renderSelectOptions, formatNominalInputValue, formatMoneyInputValue, parseFormattedNominal, bindNominalInputs, getSwalClass, showActionError, switchView, fillWalletSelect, cycleOfDate, t, mkActionAttrs, toUserErrorMessage, localToday, setTwoToneHeading */
/* ============================================================
   TRANSACTION FORM & CATEGORY MANAGEMENT
   ============================================================ */
(function (root) {
  'use strict';

  function setFormFieldError(inputId, errId, msg) {
    const errEl = document.getElementById(errId);
    const inpEl = document.getElementById(inputId);
    if (errEl) {
      errEl.textContent = msg || '';
      errEl.classList.toggle('hide', !msg);
    }
    if (inpEl) {
      if (msg) {
        inpEl.setAttribute('aria-invalid', 'true');
        inpEl.classList.add('border-rose-600');
        if (errId) inpEl.setAttribute('aria-describedby', errId);
      } else {
        inpEl.removeAttribute('aria-invalid');
        inpEl.classList.remove('border-rose-600');
      }
    }
  }

  function clearFormErrors() {
    setFormFieldError('tr_tanggal', 'tr_tanggal_error', '');
    setFormFieldError('tr_nominal', 'tr_nominal_error', '');
    setFormFieldError('tr_kategori', 'tr_kategori_error', '');
    setFormFieldError('tr_wallet', 'tr_wallet_error', '');
    setFormFieldError('tr_split_person', 'tr_split_error', '');
    const splitAmt = document.getElementById('tr_split_amount');
    if (splitAmt) splitAmt.removeAttribute('aria-invalid');
    setFormFieldError('tr_reimburse_person', 'tr_reimburse_error', '');
    const reimburseAmt = document.getElementById('tr_reimburse_amount');
    if (reimburseAmt) reimburseAmt.removeAttribute('aria-invalid');
  }

  // ============================================================
  // SPRINT 1 UX (v3.20.34) FASE 4 — memori kategori terakhir +
  // chip kategori + segmented control tipe di dalam form.
  // ============================================================
  const LAST_CATEGORIES_KEY = (tipe) => 'mk_last_category_' + tipe;
  function readLastCategories(tipe) {
    try {
      const raw = JSON.parse(localStorage.getItem(LAST_CATEGORIES_KEY(tipe)) || 'null');
      return Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : [];
    } catch (_) { return []; }
  }
  function rememberCategory(tipe, name) {
    const clean = String(name || '').trim();
    if (!clean) return;
    try {
      const list = readLastCategories(tipe).filter((x) => x.toLocaleLowerCase() !== clean.toLocaleLowerCase());
      list.unshift(clean);
      localStorage.setItem(LAST_CATEGORIES_KEY(tipe), JSON.stringify(list.slice(0, 10)));
    } catch (_) { /* abaikan */ }
  }
  function renderCategoryChips() {
    const box = document.getElementById('tr_kategori_chips');
    const select = document.getElementById('tr_kategori');
    if (!box || !select) return;
    const tipe = (document.getElementById('tr_tipe') || {}).value || 'Pengeluaran';
    const options = Array.from(select.options || []).map((o) => o.value).filter(Boolean);
    const lastUsed = readLastCategories(tipe).filter((c) => options.includes(c));
    const chips = lastUsed.slice(0, 6);
    for (const opt of options) {
      if (chips.length >= 6) break;
      if (!chips.includes(opt)) chips.push(opt);
    }
    const current = select.value;
    renderHtml(box, chips.map((c) => {
      const active = c === current;
      return `<button type="button" ${mkActionAttrs('pickFormCategory', [c])} aria-pressed="${active}" class="min-h-11 px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors shrink-0 ${active ? 'bg-brand text-white' : 'bg-slate-100 dark:bg-slate-800 hover:bg-brand/10 hover:text-brand dark:hover:text-brand-ink text-slate-700 dark:text-slate-200'}">${escapeHtmlJS(c)}</button>`;
    }).join(''));
    syncFormBudgetChip();
  }

  // ============================================================
  // Gelombang 8 (UX cepat): sisa budget kategori pengeluaran.
  // Angkanya dari summarizePeriod (lewat mkAgg.summary), sumber yang
  // sama dengan halaman Budgeting: plan = jumlah budget, realisasi =
  // pengeluaran rupiah non-utang di siklus tanggal transaksi. Ambang
  // sama dengan bot Telegram (planning.ts checkBudgetAlert): <80%
  // diam, 80–100% peringatan, >100% lewat. Nominal ikut mode
  // sembunyikan nominal karena memakai formatRupiah.
  // ============================================================
  function budgetLevelOf(percent) {
    if (percent > 100) return 'over';
    if (percent >= 80) return 'warning';
    return 'ok';
  }

  function budgetRemainingInfo(kategori, tanggal, tipe, currency) {
    if (tipe !== 'Pengeluaran') return null;
    if (String(currency || 'IDR').toUpperCase() !== 'IDR') return null;
    const lib = typeof FinanceAnalysis !== 'undefined' ? FinanceAnalysis : root.FinanceAnalysis;
    if (!lib || typeof lib.summarizePeriod !== 'function') return null;
    const cat = String(kategori || '').trim();
    if (!cat) return null;
    const nonFlow = lib.isNonFlowCategory || lib.isDebtCategory;
    if (typeof nonFlow === 'function' && nonFlow(cat)) return null;
    const date = /^\d{4}-\d{2}-\d{2}/.test(String(tanggal || '')) ? String(tanggal).slice(0, 10)
      : (typeof localToday === 'function' ? localToday() : '');
    if (!date || typeof cycleOfDate !== 'function') return null;
    const period = cycleOfDate(date);
    const summary = root.mkAgg && typeof root.mkAgg.summary === 'function'
      ? root.mkAgg.summary(period)
      : lib.summarizePeriod(DB.budgets || [], DB.transactions || [], period, DB.payrollDay);
    const key = typeof lib.normalizeCategoryKey === 'function' ? lib.normalizeCategoryKey(cat) : cat.toLocaleLowerCase();
    const normalize = (v) => (typeof lib.normalizeCategoryKey === 'function' ? lib.normalizeCategoryKey(v) : String(v || '').trim().toLocaleLowerCase());
    const row = ((summary && summary.rows) || []).find((r) => normalize(r.category) === key);
    if (!row || !(Number(row.plan) > 0)) return null;
    // Halaman Budgeting memakai plan = budget + rollover (sinking fund).
    let rolloverAmount = 0;
    if (typeof lib.computeBudgetRollovers === 'function') {
      try {
        const rollovers = root.mkAgg && typeof root.mkAgg.rollovers === 'function'
          ? root.mkAgg.rollovers(period)
          : lib.computeBudgetRollovers(DB.budgets || [], DB.transactions || [], period, DB.payrollDay);
        const entry = rollovers && rollovers.byCategoryKey && rollovers.byCategoryKey.get(key);
        rolloverAmount = entry ? (Number(entry.rolloverAmount) || 0) : 0;
      } catch (_) { rolloverAmount = 0; }
    }
    const plan = row.plan + rolloverAmount;
    const percent = (row.actual / plan) * 100;
    return {
      category: row.category,
      period,
      plan,
      actual: row.actual,
      remaining: plan - row.actual,
      percent,
      level: budgetLevelOf(percent)
    };
  }

  const budgetMoney = (n) => formatRupiah(n).replace(',00', '');

  function budgetChipText(info) {
    if (!info) return '';
    if (info.remaining >= 0) {
      return t('form.budget_left').replace('{left}', () => budgetMoney(info.remaining)).replace('{plan}', () => budgetMoney(info.plan));
    }
    return t('form.budget_over').replace('{over}', () => budgetMoney(-info.remaining)).replace('{plan}', () => budgetMoney(info.plan));
  }

  function budgetAlertText(info) {
    if (!info || info.level === 'ok') return '';
    const hidden = Boolean(root.hideNominal);
    const over = info.level === 'over';
    const key = hidden
      ? (over ? 'form.budget_alert_hidden_over' : 'form.budget_alert_hidden_warn')
      : (over ? 'form.budget_alert_over' : 'form.budget_alert_warn');
    return t(key)
      .replace('{cat}', () => info.category)
      .replace('{pct}', () => String(Math.round(info.percent)))
      .replace('{left}', () => budgetMoney(Math.max(0, info.remaining)))
      .replace('{over}', () => budgetMoney(Math.max(0, -info.remaining)));
  }

  const BUDGET_CHIP_TONE = {
    ok: 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-500/25',
    warning: 'bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/25',
    over: 'bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-200/80 dark:border-rose-500/25'
  };
  const BUDGET_CHIP_ICON = {
    ok: '<i class="ph ph-piggy-bank text-sm shrink-0" aria-hidden="true"></i>',
    warning: '<i class="ph ph-warning-circle text-sm shrink-0" aria-hidden="true"></i>',
    over: '<i class="ph ph-warning text-sm shrink-0" aria-hidden="true"></i>'
  };

  function formBudgetChipEl() {
    let chip = document.getElementById('tr_budget_left');
    if (chip) return chip;
    const anchor = document.getElementById('tr_kategori_chips');
    if (!anchor || typeof document.createElement !== 'function' || typeof anchor.insertAdjacentElement !== 'function') return null;
    chip = document.createElement('p');
    chip.setAttribute('id', 'tr_budget_left');
    chip.id = 'tr_budget_left';
    chip.setAttribute('aria-live', 'polite');
    chip.className = 'hide';
    anchor.insertAdjacentElement('afterend', chip);
    return chip;
  }

  function syncFormBudgetChip() {
    const chip = formBudgetChipEl();
    if (!chip) return;
    const info = budgetRemainingInfo(
      (document.getElementById('tr_kategori') || {}).value,
      (document.getElementById('tr_tanggal') || {}).value,
      (document.getElementById('tr_tipe') || {}).value,
      formWalletCurrency()
    );
    if (!info) {
      chip.classList.add('hide');
      chip.textContent = '';
      return;
    }
    chip.className = 'mk-budget-chip mt-2 inline-flex max-w-full items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-bold tabular-nums ' + BUDGET_CHIP_TONE[info.level];
    chip.setAttribute('title', t('form.budget_chip_label'));
    renderHtml(chip, `${BUDGET_CHIP_ICON[info.level]}<span class="sr-only">${escapeHtmlJS(t('form.budget_chip_label'))}: </span><span class="truncate">${escapeHtmlJS(budgetChipText(info))}</span>`);
  }

  function showBudgetAlertToast(info) {
    const text = budgetAlertText(info);
    if (!text || typeof document === 'undefined' || !document.body) return false;
    const prev = document.getElementById('mkBudgetToast');
    if (prev && typeof prev.remove === 'function') prev.remove();
    const toast = document.createElement('div');
    toast.setAttribute('id', 'mkBudgetToast');
    toast.id = 'mkBudgetToast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    const tone = info.level === 'over'
      ? 'border-rose-300 dark:border-rose-500/40'
      : 'border-amber-300 dark:border-amber-500/40';
    toast.className = 'mk-toast mk-toast-budget fixed left-4 right-4 sm:left-auto sm:right-4 z-50 sm:max-w-sm bg-slate-900 dark:bg-white text-white dark:text-slate-900 rounded-2xl shadow-2xl border ' + tone;
    const icon = info.level === 'over'
      ? '<i class="ph ph-warning text-lg shrink-0 text-rose-400 dark:text-rose-600" aria-hidden="true"></i>'
      : '<i class="ph ph-warning-circle text-lg shrink-0 text-amber-400 dark:text-amber-600" aria-hidden="true"></i>';
    renderHtml(toast, `<div class="p-3.5 flex items-center gap-2.5">
        ${icon}
        <span class="text-xs font-semibold leading-snug tabular-nums min-w-0">${escapeHtmlJS(text)}</span>
      </div>`);
    document.body.appendChild(toast);
    const open = () => { toast.dataset.open = 'true'; };
    if (typeof root.requestAnimationFrame === 'function') root.requestAnimationFrame(open); else open();
    const close = () => {
      delete toast.dataset.open;
      root.setTimeout(() => { if (typeof toast.remove === 'function') toast.remove(); }, 220);
    };
    root.setTimeout(close, 6000);
    return true;
  }

  function notifyBudgetAfterSave(kategori, tanggal, tipe, currency) {
    try {
      return showBudgetAlertToast(budgetRemainingInfo(kategori, tanggal, tipe, currency));
    } catch (e) {
      console.error('[budget toast] err:', e);
      return false;
    }
  }
  function pickFormCategory(name) {
    const select = document.getElementById('tr_kategori');
    if (!select) return;
    selectCategorySafely(select, name);
    renderCategoryChips();
  }

  function updateTypeSegmented(tipe) {
    const inBtn = document.getElementById('tr_type_in');
    const outBtn = document.getElementById('tr_type_out');
    const active = 'min-h-11 rounded-xl text-sm font-bold transition-colors bg-white dark:bg-slate-900 text-slate-800 dark:text-white shadow-sm';
    const idle = 'min-h-11 rounded-xl text-sm font-bold transition-colors text-slate-500 dark:text-slate-400';
    if (inBtn) { inBtn.className = tipe === 'Pemasukan' ? active : idle; inBtn.setAttribute('aria-pressed', String(tipe === 'Pemasukan')); }
    if (outBtn) { outBtn.className = tipe === 'Pengeluaran' ? active : idle; outBtn.setAttribute('aria-pressed', String(tipe === 'Pengeluaran')); }
  }

  // Segmented control di dalam form: ganti tipe tanpa keluar form
  // dan tanpa mereset isi (nominal/tanggal/catatan dipertahankan).
  // Kategori dipertahankan bila ada di tipe baru, kalau tidak pakai
  // kategori terakhir tipe baru, kalau tidak ada pakai opsi pertama.
  function setFormType(tipe) {
    const next = tipe === 'Pemasukan' ? 'Pemasukan' : 'Pengeluaran';
    const prevCat = (document.getElementById('tr_kategori') || {}).value || '';
    document.getElementById('tr_tipe').value = next;
    const tipeKey = next === 'Pemasukan' ? 'form.pemasukan' : 'form.pengeluaran';
    setTwoToneHeading(document.getElementById('formTitle'), t('form.title_add'), t(tipeKey));
    const btnClass = 'w-full min-h-[52px] text-white font-bold py-3.5 rounded-2xl shadow-xl transition-[background-color,opacity,transform] flex items-center justify-center gap-2 ' +
      (next === 'Pemasukan' ? 'bg-emerald-700 hover:bg-emerald-800' : 'bg-rose-600 hover:bg-rose-700');
    document.getElementById('btnSubmitTrans').className = btnClass;
    const opts = next === 'Pemasukan' ? (DB.categories.pemasukan || []) : (DB.categories.pengeluaran || []);
    const lastUsed = readLastCategories(next).find((c) => opts.includes(c));
    const keep = opts.includes(prevCat) ? prevCat : (lastUsed || opts[0] || '');
    renderSelectOptions(document.getElementById('tr_kategori'), opts, null, keep || undefined);
    const wl = document.getElementById('tr_wallet_label');
    if (wl) wl.innerText = next === 'Pemasukan' ? t('form.wallet_in') : t('form.wallet_out');
    updateTypeSegmented(next);
    refreshSplitCategorySelectOptions();
    renderCategoryChips();
    syncWalletCreditHint();
  }

  // G5: nominal form mengikuti mata uang dompet terpilih.
  function formWalletCurrency() {
    const id = (document.getElementById('tr_wallet') || {}).value || '';
    const w = (DB.wallets || []).find((x) => String(x.id) === String(id));
    return typeof walletCurrencyOf === 'function' ? walletCurrencyOf(w) : 'IDR';
  }
  function parseFormNominal(raw) {
    const core = root.FinanceAnalysisCore;
    return core && typeof core.parseMoneyInput === 'function'
      ? core.parseMoneyInput(raw, formWalletCurrency())
      : parseFormattedNominal(raw);
  }
  function nominalInputText(amount, currency) {
    if (typeof formatMoneyInputValue === 'function') return formatMoneyInputValue(amount, currency || 'IDR');
    return formatNominalInputValue(Number(amount) || 0);
  }
  function updateNominalCurrencyLabel() {
    const cur = formWalletCurrency();
    const core = root.FinanceAnalysisCore;
    const decimals = core && typeof core.currencyDecimals === 'function' ? core.currencyDecimals(cur) : (cur === 'IDR' ? 0 : 2);
    const label = document.querySelector('label[for="tr_nominal"]');
    if (label) label.textContent = t('form.nominal_cur').replace('{cur}', cur);
    const prefix = document.getElementById('tr_nominal_prefix');
    if (prefix) prefix.textContent = core && typeof core.currencySymbol === 'function' ? core.currencySymbol(cur) : cur;
    // Chip +25rb..+500rb hanya masuk akal untuk Rupiah.
    document.querySelectorAll('[data-action="addQuickNominalAmount"]').forEach((btn) => {
      btn.classList.toggle('hide', cur !== 'IDR');
    });
    ['tr_nominal', 'tr_split_amount', 'tr_reimburse_amount'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.dataset.currencyDecimal = decimals > 0 ? '1' : '';
        el.setAttribute('inputmode', decimals > 0 ? 'decimal' : 'numeric');
      }
    });
    const splitLabel = document.getElementById('tr_split_amount_label');
    if (splitLabel) splitLabel.textContent = t('form.split_share_cur').replace('{cur}', cur);
    const reimburseLabel = document.getElementById('tr_reimburse_amount_label');
    if (reimburseLabel) reimburseLabel.textContent = t('form.reimburse_amount_cur').replace('{cur}', cur);
    const walletSel = document.getElementById('tr_wallet');
    if (walletSel) walletSel.dataset.currency = cur;
    syncWalletCreditHint();
  }

  // v3.40: dompet kartu kredit/PayLater terpilih -> keterangan bahwa
  // kas tidak berubah dan tagihan dompet itu yang bergerak.
  function syncWalletCreditHint() {
    const box = document.getElementById('tr_wallet_credit_hint');
    const text = document.getElementById('tr_wallet_credit_hint_text');
    if (!box || !text) return;
    const id = (document.getElementById('tr_wallet') || {}).value || '';
    const w = (DB.wallets || []).find((x) => String(x.id) === String(id));
    const kind = String((w && w.kind) || '').toLowerCase();
    if (!w || (kind !== 'credit_card' && kind !== 'paylater')) {
      box.classList.add('hide');
      text.textContent = '';
      return;
    }
    const tipe = (document.getElementById('tr_tipe') || {}).value || 'Pengeluaran';
    text.textContent = t(tipe === 'Pemasukan' ? 'form.credit_hint_in' : 'form.credit_hint_out')
      .replace('{name}', () => String(w.name || ''));
    box.classList.remove('hide');
  }
  // Ganti dompet oleh pengguna saat angka terisi dan mata uang beda:
  // kosongkan nominal/porsi agar angka lama tidak diam-diam berubah
  // arti (Rp50.000 menjadi $50.000). Pemanggilan programatik
  // (openForm/edit/duplikat) hanya memperbarui label lewat
  // updateNominalCurrencyLabel, tidak lewat handler ini.
  function handleFormWalletChange() {
    const walletSel = document.getElementById('tr_wallet');
    const prevCur = walletSel ? String(walletSel.dataset.currency || '') : '';
    const nextCur = formWalletCurrency();
    if (prevCur && prevCur !== nextCur) {
      const filled = ['tr_nominal', 'tr_split_amount', 'tr_reimburse_amount']
        .map((id) => document.getElementById(id))
        .filter((el) => el && String(el.value || '').trim() !== '');
      if (filled.length) {
        filled.forEach((el) => { el.value = ''; delete el.dataset.manual; });
        setFormFieldError('tr_nominal', 'tr_nominal_error',
          t('form.currency_changed_cleared').replace('{from}', prevCur).replace('{to}', nextCur));
      }
    }
    updateNominalCurrencyLabel();
    syncFormBudgetChip();
  }

  function bindNominalFormatters() {
    const walletSel = document.getElementById('tr_wallet');
    if (walletSel && walletSel.dataset.currencyBound !== '1') {
      walletSel.dataset.currencyBound = '1';
      walletSel.addEventListener('change', handleFormWalletChange);
      // Jalur yang mengisi dompet tanpa event change (aturan kategori
      // OCR/suara) tetap dapat keterangan yang benar begitu form disentuh.
      if (walletSel.form && typeof walletSel.form.addEventListener === 'function') {
        walletSel.form.addEventListener('focusin', syncWalletCreditHint);
      }
    }
    updateNominalCurrencyLabel();
    // G8: chip sisa budget ikut kategori dan tanggal (siklus) terpilih.
    ['tr_kategori', 'tr_tanggal'].forEach((id) => {
      const el = document.getElementById(id);
      if (el && el.dataset.budgetBound !== '1') {
        el.dataset.budgetBound = '1';
        el.addEventListener('change', syncFormBudgetChip);
      }
    });
    bindNominalInputs(['tr_nominal', 'tr_split_amount', 'tr_reimburse_amount', 'budgetJumlah']);
    const noteEl = document.getElementById('tr_keterangan');
    if (noteEl && noteEl.dataset.growBound !== '1') {
      noteEl.dataset.growBound = '1';
      noteEl.addEventListener('input', () => {
        noteEl.style.height = 'auto';
        noteEl.style.height = Math.min(256, noteEl.scrollHeight) + 'px';
      });
    }
    [['tr_tanggal', 'tr_tanggal_error'], ['tr_nominal', 'tr_nominal_error'], ['tr_split_person', 'tr_split_error'], ['tr_split_amount', 'tr_split_error'], ['tr_reimburse_person', 'tr_reimburse_error'], ['tr_reimburse_amount', 'tr_reimburse_error']].forEach(([inpId, errId]) => {
      const el = document.getElementById(inpId);
      if (el && el.dataset.errBound !== '1') {
        el.dataset.errBound = '1';
        el.addEventListener('input', () => setFormFieldError(inpId, errId, ''));
      }
    });
    const splitNomTrigger = document.getElementById('tr_nominal');
    if (splitNomTrigger && splitNomTrigger.dataset.splitBound !== '1') {
      splitNomTrigger.dataset.splitBound = '1';
      splitNomTrigger.addEventListener('input', updateSplitCategoryRemaining);
    }
    // Sprint 1 UX (v3.20.34) Fase 4 — validasi nominal saat blur:
    // angka 0 / tidak valid langsung diberi pesan, bukan baru saat
    // tombol Simpan ditekan.
    const nominalEl = document.getElementById('tr_nominal');
    if (nominalEl && nominalEl.dataset.blurBound !== '1') {
      nominalEl.dataset.blurBound = '1';
      nominalEl.addEventListener('blur', () => {
        const v = parseFormattedNominal(nominalEl.value);
        if (String(nominalEl.value || '').trim() && (!Number.isFinite(v) || v <= 0)) {
          setFormFieldError('tr_nominal', 'tr_nominal_error', t('form.nominal_invalid'));
        }
      });
    }
  }

  function addQuickNominalAmount(delta) {
    const input = document.getElementById('tr_nominal');
    if (!input || formWalletCurrency() !== 'IDR') return;
    const current = parseFormattedNominal(input.value);
    const next = (Number.isFinite(current) && current > 0 ? current : 0) + (Number(delta) || 0);
    input.value = next > 0 ? formatNominalInputValue(next) : '';
    setFormFieldError('tr_nominal', 'tr_nominal_error', '');
  }

  function resetQuickNominalAmount() {
    const input = document.getElementById('tr_nominal');
    if (input) {
      input.value = '';
      setFormFieldError('tr_nominal', 'tr_nominal_error', '');
      input.focus();
    }
  }

  // Gelombang 3: banner penjelasan duplikat (disembunyikan lagi
  // setiap form dibuka biasa/edit — lihat openForm/editTransaction).
  function setDuplicateNotice(lines) {
    const box = document.getElementById('tr_duplicate_notice');
    if (!box) return;
    const clean = (lines || []).filter(Boolean);
    if (!clean.length) { box.classList.add('hide'); box.textContent = ''; return; }
    renderHtml(box, clean.map((line) =>
      `<p class="flex items-start gap-2"><i class="ph ph-copy text-base shrink-0 mt-px" aria-hidden="true"></i><span>${escapeHtmlJS(line)}</span></p>`).join(''));
    box.classList.remove('hide');
  }

  function openForm(action) {
    root.__mkUndoAfterSave = false;
    switchView('form-transaction');
    bindNominalFormatters();
    clearFormErrors();
    setDuplicateNotice([]);
    if (typeof root.showCategoryRuleMarker === 'function') root.showCategoryRuleMarker('');
    document.getElementById('formTransaction').reset();
    const noteEl = document.getElementById('tr_keterangan');
    if (noteEl) noteEl.style.height = '';
    document.getElementById('tr_row').value = '';
    if (root.mkReceipt) root.mkReceipt.resetFormReceipts('');
    const tipeKey = action === 'Pemasukan' ? 'form.pemasukan' : 'form.pengeluaran';
    setTwoToneHeading(document.getElementById('formTitle'), t('form.title_add'), t(tipeKey));
    document.getElementById('tr_action').value = 'Tambah';

    const tipe = (action === 'Pemasukan' || action === 'Pinjaman') ? 'Pemasukan' : 'Pengeluaran';
    document.getElementById('tr_tipe').value = tipe;

    const btnClass = 'w-full min-h-[52px] text-white font-bold py-3.5 rounded-2xl shadow-xl transition-[background-color,opacity,transform] flex items-center justify-center gap-2 ' +
      (tipe === 'Pemasukan' ? 'bg-emerald-700 hover:bg-emerald-800' : 'bg-rose-600 hover:bg-rose-700');
    document.getElementById('btnSubmitTrans').className = btnClass;

    let opts = tipe === 'Pemasukan' ? (DB.categories.pemasukan || []) : (DB.categories.pengeluaran || []);
    if (action === 'Tabungan') opts = ['Tabungan Baru', 'Investasi'];
    // Fase 4: kategori default = terakhir dipakai untuk tipe ini
    // (bila masih ada di daftar), bukan selalu opsi pertama.
    const lastCat = readLastCategories(tipe).find((c) => opts.includes(c));
    renderSelectOptions(document.getElementById('tr_kategori'), opts, null, lastCat || undefined);

    // Fase 4: dompet default = Dompet Utama (primaryBankWalletId),
    // fallback dompet pertama (di dalam fillWalletSelect).
    fillWalletSelect('tr_wallet', (DB.primaryBankWalletId || '') || undefined);
    updateNominalCurrencyLabel();
    const wl = document.getElementById('tr_wallet_label');
    if (wl) wl.innerText = tipe === 'Pemasukan' ? t('form.wallet_in') : t('form.wallet_out');

    // Defect QA-7 (v3.20.34): sejak Wave 7d flatpickr dimuat malas —
    // root.fpTanggal baru ada SETELAH pengguna pertama kali menyentuh
    // kolom tanggal. `if (root.fpTanggal) setDate('today')` di bawah
    // menjadi no-op saat form dibuka pertama kali dari FAB, sehingga
    // kolom tanggal kosong dan pengguna harus mengetuk kalender (+2
    // ketukan: FAB → kartu → tanggal → hari ini → Simpan = 5 ketukan).
    // Isi juga nilai inputnya langsung dengan hari ini (lokal) supaya
    // tanggal terisi walau flatpickr belum diinisialisasi; saat flatpickr
    // akhirnya init, ia membaca nilai input ini (format Y-m-d) sebagai
    // tanggal terpilih. editTransaction di bawah tetap menimpa nilai
    // ini dengan tanggal transaksi yang diedit.
    const todayStr = typeof localToday === 'function' ? localToday() : '';
    const inputTgl = document.getElementById('tr_tanggal');
    if (inputTgl && todayStr && !inputTgl.value) inputTgl.value = todayStr;
    if (root.fpTanggal) root.fpTanggal.setDate('today');
    updateTypeSegmented(tipe);
    renderCategoryChips();
    const splitCatChk = document.getElementById('tr_split_cat_enable');
    const splitCatFields = document.getElementById('tr_split_cat_fields');
    const splitCatRows = document.getElementById('tr_split_cat_rows');
    const splitCatBox = document.getElementById('splitCategoryBox');
    if (splitCatChk) splitCatChk.checked = false;
    if (splitCatFields) splitCatFields.classList.add('hide');
    if (splitCatRows) splitCatRows.textContent = '';
    if (splitCatBox) splitCatBox.classList.remove('hide');
    updateSplitCategoryRemaining();
    // Fase 4: autofocus nominal — pengguna langsung mengetik angka
    // (target 5 → 3 ketukan + mengetik).
    setTimeout(() => {
      const n = document.getElementById('tr_nominal');
      const view = document.getElementById('view-form-transaction');
      if (n && view && !view.classList.contains('hide')) n.focus({ preventScroll: true });
    }, 60);
  }

  async function promptAddCategory() {
    const act = document.getElementById('tr_tipe').value;
    const { value: name } = await Swal.fire({
      title: 'Kategori Baru',
      input: 'text',
      inputPlaceholder: 'Contoh: Kopi, Parkir, Bonus',
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      showCancelButton: true,
      customClass: { popup: getSwalClass() }
    });
    const cleanName = String(name || '').trim();
    if (!cleanName) return;
    const tipeKey = act === 'Pemasukan' ? 'pemasukan' : 'pengeluaran';
    try {
      const data = await callServer('api_addCategory', tipeKey, cleanName);
      DB.categories = data.categories;
      syncFormCategorySelect(cleanName);
    } catch (e) {
      showActionError(e);
    }
  }

  function syncFormCategorySelect(selectedName) {
    const tipeEl = document.getElementById('tr_tipe');
    const select = document.getElementById('tr_kategori');
    if (!tipeEl || !select) return;
    const tipe = tipeEl.value === 'Pemasukan' ? 'pemasukan' : 'pengeluaran';
    const opts = DB.categories[tipe] || [];
    const prev = String(selectedName || select.value || '').trim();
    const prevKey = prev.toLocaleLowerCase();
    const match = opts.find((c) => String(c || '').trim().toLocaleLowerCase() === prevKey);
    renderSelectOptions(select, opts, null, match || undefined);
  }

  async function openManageCategoriesModal(defaultTipe) {
    const formTipeEl = document.getElementById('tr_tipe');
    const tipe = defaultTipe || (formTipeEl && formTipeEl.value === 'Pemasukan' ? 'pemasukan' : 'pengeluaran');
    const list = (DB.categories && DB.categories[tipe]) || [];
    const txTipe = tipe === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran';
    const rowsHtml = list.length
      ? list.map((name) => {
        const safe = escapeHtmlJS(name);
        // Gelombang 2 v3.28: ikon/emoji kategori — ketuk untuk memilih
        // (pemilih di modul malas ui-category-icons.js).
        const visual = typeof root.txCategoryVisual === 'function' ? root.txCategoryVisual(name, txTipe) : { icon: 'tag', tint: '' };
        const glyph = visual.emoji
          ? `<span class="mk-tx-emoji text-base leading-none" aria-hidden="true">${escapeHtmlJS(visual.emoji)}</span>`
          : `<i class="ph ph-${visual.icon} text-base" aria-hidden="true"></i>`;
        return `
          <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700 text-xs">
            <span class="flex items-center gap-2 min-w-0">
              <button type="button" ${mkActionAttrs('pickCategoryIconUI', [tipe, name])} aria-label="${escapeHtmlJS(t('caticon.change_for'))} ${safe}" title="${escapeHtmlJS(t('caticon.title'))}" class="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${visual.tint}">${glyph}</button>
              <span class="font-bold text-slate-800 dark:text-white truncate" title="${safe}">${safe}</span>
            </span>
            <div class="flex items-center gap-1 shrink-0">
              <button type="button" ${mkActionAttrs('renameCategoryUI', [tipe, name])} aria-label="Ubah nama ${safe}" class="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center"><i class="ph ph-pencil" aria-hidden="true"></i></button>
              <button type="button" ${mkActionAttrs('deleteCategoryUI', [tipe, name])} aria-label="Hapus kategori ${safe}" class="w-9 h-9 rounded-lg bg-rose-50 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center"><i class="ph ph-trash" aria-hidden="true"></i></button>
            </div>
          </div>`;
      }).join('')
      : '<p class="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">Belum ada kategori.</p>';

    await Swal.fire({
      title: 'Kelola Kategori (' + (tipe === 'pemasukan' ? 'Pemasukan' : 'Pengeluaran') + ')',
      html: `
        <div class="flex gap-2 mb-3">
          <button type="button" data-action="openManageCategoriesModal" data-args='["pengeluaran"]' class="flex-1 py-2 rounded-xl text-xs font-bold ${tipe === 'pengeluaran' ? 'bg-brand text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}">Pengeluaran</button>
          <button type="button" data-action="openManageCategoriesModal" data-args='["pemasukan"]' class="flex-1 py-2 rounded-xl text-xs font-bold ${tipe === 'pemasukan' ? 'bg-brand text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}">Pemasukan</button>
        </div>
        <div class="space-y-2 max-h-64 overflow-y-auto text-left">${rowsHtml}</div>`,
      showConfirmButton: true,
      confirmButtonText: t('btn.tutup'),
      customClass: { popup: getSwalClass() }
    });
  }

  async function renameCategoryUI(tipe, oldName) {
    const { value: newName } = await Swal.fire({
      title: 'Ubah Nama Kategori',
      input: 'text',
      inputValue: oldName,
      showCancelButton: true,
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      inputValidator: (v) => (!v || !v.trim()) ? 'Nama kategori wajib diisi.' : undefined
    });
    if (!newName || newName.trim() === oldName) { await openManageCategoriesModal(tipe); return; }
    try {
      const data = await callServer('api_renameCategory', tipe, oldName, newName.trim());
      await refreshFromServer(data);
      // Gelombang 2 v3.28: ikon/emoji pilihan ikut nama baru.
      const icons = DB.categoryIcons && DB.categoryIcons[tipe];
      if (icons && icons[oldName]) {
        try {
          if (root.mkLazy) await root.mkLazy.ensureAction('pickCategoryIconUI');
          if (typeof root.moveCategoryIcon === 'function') await root.moveCategoryIcon(tipe, oldName, newName.trim());
        } catch (_) { /* ganti nama tetap sukses; ikon bisa dipilih ulang */ }
      }
      syncFormCategorySelect(newName.trim());
      await openManageCategoriesModal(tipe);
    } catch (e) { showActionError(e); }
  }

  async function deleteCategoryUI(tipe, name) {
    const conf = await Swal.fire({
      icon: 'warning',
      title: 'Hapus kategori "' + escapeHtmlJS(name) + '"?',
      text: 'Transaksi lama tetap tersimpan, kategori hanya dihapus dari daftar pilihan.',
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      confirmButtonText: t('btn.ya_hapus'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    });
    if (!conf.isConfirmed) { await openManageCategoriesModal(tipe); return; }
    try {
      const data = await callServer('api_deleteCategory', tipe, name);
      await refreshFromServer(data);
      syncFormCategorySelect();
      await openManageCategoriesModal(tipe);
    } catch (e) { showActionError(e); }
  }

  function readTransactionFormData() {
    let tanggal = document.getElementById('tr_tanggal').value;
    if (!tanggal && root.fpTanggal && root.fpTanggal.selectedDates && root.fpTanggal.selectedDates.length > 0) {
      const d = root.fpTanggal.selectedDates[0];
      tanggal = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    return {
      tanggal,
      tipe: document.getElementById('tr_tipe').value,
      kategori: document.getElementById('tr_kategori').value,
      nominal: parseFormNominal(document.getElementById('tr_nominal').value),
      currency: formWalletCurrency(),
      keterangan: document.getElementById('tr_keterangan').value,
      walletId: (document.getElementById('tr_wallet') || {}).value || ''
    };
  }

  // Optimistic locking (Gelombang 7c): simpan edit transaksi dengan
  // dialog konflik. Mengembalikan data seperti callServer biasa, atau
  // null bila pengguna memilih versi terbaru / membatalkan (state
  // sudah di-refresh ke server; form dibiarkan terbuka). Error lain
  // dilempar lagi ke pemanggil (error Swal biasa).
  async function saveTransactionWithConflict(id, payload, expectedVersion) {
    try {
      return await callServer('api_updateTransaction', id, payload, expectedVersion);
    } catch (err) {
      const sc = (typeof window !== 'undefined' && window.__mkFeat && window.__mkFeat.syncConflict) || null;
      if (!sc) throw err;
      const r = await sc.handleOnlineConflict(err, callServer, refreshFromServer);
      if (!r.handled) throw err;
      return r.result;
    }
  }

  async function submitTransaction(e) {
    e.preventDefault();
    const submitBtn = document.getElementById('btnSubmitTrans');
    if (submitBtn && submitBtn.disabled) return;
    clearFormErrors();
    const rowId = document.getElementById('tr_row').value;
    const p = readTransactionFormData();

    let firstInvalid = null;
    if (!p.tanggal || !/^\d{4}-\d{2}-\d{2}/.test(p.tanggal)) {
      setFormFieldError('tr_tanggal', 'tr_tanggal_error', 'Pilih tanggal dari kalender atau ketik tanggal yang benar, mis. 28 November 2026.');
      firstInvalid = document.getElementById('tr_tanggal');
    }
    if (!p.nominal || p.nominal <= 0) {
      setFormFieldError('tr_nominal', 'tr_nominal_error', 'Masukkan nominal lebih dari 0.');
      if (!firstInvalid) firstInvalid = document.getElementById('tr_nominal');
    }
    if (!p.kategori) {
      setFormFieldError('tr_kategori', 'tr_kategori_error', 'Pilih kategori dulu.');
      if (!firstInvalid) firstInvalid = document.getElementById('tr_kategori');
    }
    if (!p.walletId) {
      setFormFieldError('tr_wallet', 'tr_wallet_error', 'Pilih dompet dulu.');
      if (!firstInvalid) firstInvalid = document.getElementById('tr_wallet');
    }
    if (firstInvalid) {
      // Gelombang 8: bunyi gagal validasi (hanya tema Pixel);
      // fokus ke kolom salah tetap umpan balik utamanya.
      if (typeof root.mkPixelFeedback === 'function') { try { root.mkPixelFeedback('error'); } catch (_) { /* abaikan */ } }
      firstInvalid.scrollIntoView({ block: 'center', behavior: 'smooth' });
      firstInvalid.focus({ preventScroll: true });
      return;
    }

    // Sprint 1 UX (v3.20.34) Fase 4 — peringatan duplikat SEBELUM
    // simpan: kategori + nominal + tipe sama di tanggal yang sama
    // (transaksi hanya membawa tanggal, tanpa jam). "Tetap Simpan"
    // melanjutkan; batal kembali ke form tanpa menyimpan apa pun.
    const dup = (DB.transactions || []).find((x) => String(x.id) !== String(rowId || '') &&
      x.tipe === p.tipe && String(x.kategori) === String(p.kategori) &&
      Number(x.nominal) === p.nominal && String(x.tanggal).slice(0, 10) === String(p.tanggal).slice(0, 10));
    if (dup) {
      const conf = await Swal.fire({
        icon: 'question',
        title: t('form.duplicate_title'),
        text: t('form.duplicate_text').replace('{cat}', p.kategori).replace('{amt}', typeof formatMoney === 'function' ? formatMoney(p.nominal, p.currency) : formatRupiah(p.nominal).replace(',00', '')),
        showCancelButton: true,
        confirmButtonText: t('form.duplicate_save'),
        cancelButtonText: t('btn.batal'),
        customClass: { popup: getSwalClass() }
      });
      if (!conf.isConfirmed) return;
    }

    const savedBtnNodes = submitBtn ? Array.from(submitBtn.childNodes) : [];
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.setAttribute('aria-busy', 'true');
      submitBtn.classList.add('opacity-60', 'cursor-not-allowed');
      renderHtml(submitBtn, '<i class="ph ph-spinner animate-spin" aria-hidden="true"></i><span>Menyimpan...</span>');
    }

    const txMonth = cycleOfDate(p.tanggal);
    const needPeriodSwitch = txMonth !== DB.currentPeriod;

    try {
      let data = null;
      if (rowId) {
        // Versi + snapshot saat form dibuka (dari DB): inilah yang
        // dicek server — bila perangkat lain sudah mengubahnya,
        // dialog konflik yang memutuskan (bukan timpa diam-diam).
        const orig = (DB.transactions || []).find((x) => String(x.id) === String(rowId));
        const base = orig ? Object.assign({}, orig) : null;
        data = await saveTransactionWithConflict(
          rowId,
          base ? Object.assign({}, p, { __base: base }) : p,
          base ? base.version : undefined
        );
      } else {
        data = await callServer('api_addTransaction', p);
      }
      // Konflik diputuskan pakai versi terbaru / dibatalkan: tidak ada
      // yang disimpan — jangan tampilkan sukses / pindah halaman.
      if (!data) return;

      if (needPeriodSwitch) {
        await callServer('api_savePeriod', txMonth);
        data.currentPeriod = txMonth;
        if (root.fpMonth) {
          try { root.fpMonth.setDate(txMonth, false); } catch (_) { /* ignore */ }
        }
      }
      await refreshFromServer(data);
      // Gelombang 2: foto struk pending ikut terunggah/mengantre
      // setelah transaksi benar-benar tersimpan.
      if (root.mkReceipt && root.mkReceipt.pendingCount() > 0) {
        const targetId = (data.transaction && data.transaction.id) || rowId;
        await root.mkReceipt.attachPendingToTransaction(targetId);
      }
      // Fase 4: ingat kategori terakhir per tipe (untuk default +
      // chip di form berikutnya).
      rememberCategory(p.tipe, p.kategori);
      // G8: peringatan budget >=80% / >100% dari data yang baru segar.
      notifyBudgetAfterSave(p.kategori, p.tanggal, p.tipe, p.currency);
      // Gelombang 8: bunyi koin + getar halus (hanya tema Pixel),
      // tepat saat transaksi benar-benar tersimpan.
      if (typeof root.mkPixelFeedback === 'function') { try { root.mkPixelFeedback('coin'); } catch (_) { /* abaikan */ } }
      const undoTxId = !rowId && root.__mkUndoAfterSave && data.transaction && data.transaction.id;
      root.__mkUndoAfterSave = false;
      // Momen "tersimpan": baris baru tersorot + nominal hero berdenyut,
      // dijalankan sesudah dialog sukses tertutup (audit tampilan 27 Des
      // 2026 — dulu sorotan 1,4 dtk habis di bawah dialog 1,5 dtk).
      const playSavedMoment = () => {
        const first = document.querySelector('#dashRecentList > *');
        const hero = document.getElementById('dash-total-aset');
        if (root.mkMotion && typeof root.mkMotion.savedMoment === 'function') root.mkMotion.savedMoment(first, hero);
        else if (first && root.mkMotion) root.mkMotion.highlight(first);
      };
      let momentAfterDialog = false;
      if (undoTxId && typeof root.showQuickUndoToast === 'function') {
        root.showQuickUndoToast(undoTxId, p.keterangan || p.kategori, p.nominal);
      } else {
        momentAfterDialog = true;
        Swal.fire({
          icon: 'success',
          title: 'Tersimpan!',
          html: `Transaksi <b>${escapeHtmlJS(p.tipe)}</b> sebesar <b>${escapeHtmlJS(typeof formatMoney === 'function' ? formatMoney(p.nominal, p.currency) : formatRupiah(p.nominal))}</b> berhasil dicatat.`,
          timer: 1500,
          showConfirmButton: false,
          timerProgressBar: true,
          customClass: { popup: getSwalClass() + ' mk-swal-success' },
          didClose: () => setTimeout(playSavedMoment, 60)
        });
      }
      switchView('dashboard');
      if (!momentAfterDialog) setTimeout(playSavedMoment, 350);
    } catch (err) {
      console.error('[submitTransaction] error:', err);
      if (typeof root.mkPixelFeedback === 'function') { try { root.mkPixelFeedback('error'); } catch (_) { /* abaikan */ } }
      Swal.fire({ icon: 'error', title: 'Gagal menyimpan', text: toUserErrorMessage(err), customClass: { popup: getSwalClass() } });
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.removeAttribute('aria-busy');
        submitBtn.classList.remove('opacity-60', 'cursor-not-allowed');
        submitBtn.replaceChildren(...savedBtnNodes);
      }
    }
  }

  function selectCategorySafely(selectEl, rawCategory) {
    if (!selectEl) return;
    const raw = String(rawCategory || '').trim();
    const targetKey = raw.toLocaleLowerCase();
    const options = Array.from(selectEl.options || []);
    const matched = options.find((opt) => opt.value === rawCategory) ||
      options.find((opt) => String(opt.value || '').trim().toLocaleLowerCase() === targetKey);
    if (matched) { selectEl.value = matched.value; return; }
    if (!raw) return;
    const extraOpt = document.createElement('option');
    extraOpt.value = raw;
    extraOpt.textContent = raw;
    selectEl.appendChild(extraOpt);
    selectEl.value = raw;
  }

  function getSplitCategoryOptions() {
    const tipe = (document.getElementById('tr_tipe') || {}).value || 'Pengeluaran';
    const raw = tipe === 'Pemasukan'
      ? (DB && DB.categories && DB.categories.pemasukan)
      : (DB && DB.categories && DB.categories.pengeluaran);
    return Array.isArray(raw) && raw.length ? raw : ['Lainnya'];
  }

  function updateSplitCategoryRemaining() {
    const remEl = document.getElementById('tr_split_cat_remaining');
    const errEl = document.getElementById('tr_split_cat_error');
    if (errEl) { errEl.textContent = ''; errEl.classList.add('hide'); }
    if (!remEl) return;
    const total = parseFormattedNominal((document.getElementById('tr_nominal') || {}).value) || 0;
    const rowsEl = document.getElementById('tr_split_cat_rows');
    let allocated = 0;
    if (rowsEl) {
      rowsEl.querySelectorAll('.mk-split-cat-nominal').forEach((inp) => {
        const v = parseFormattedNominal(inp.value);
        if (Number.isFinite(v) && v > 0) allocated += v;
      });
    }
    const diff = (Math.round(total * 100) - Math.round(allocated * 100)) / 100;
    if (total <= 0) {
      remEl.textContent = `Total teralokasi: ${formatRupiah(allocated).replace(',00', '')}`;
      remEl.className = 'text-xs font-bold text-slate-600 dark:text-slate-300 tabular-nums';
    } else if (diff === 0) {
      remEl.textContent = 'Teralokasi lengkap 100%';
      remEl.className = 'text-xs font-bold text-emerald-700 dark:text-emerald-400 tabular-nums';
    } else if (diff > 0) {
      remEl.textContent = `Sisa belum teralokasi: ${formatRupiah(diff).replace(',00', '')}`;
      remEl.className = 'text-xs font-bold text-amber-700 dark:text-amber-300 tabular-nums';
    } else {
      remEl.textContent = `Melebihi total: ${formatRupiah(Math.abs(diff)).replace(',00', '')}`;
      remEl.className = 'text-xs font-bold text-rose-600 dark:text-rose-400 tabular-nums';
    }
  }

  function refreshSplitCategorySelectOptions() {
    const rowsEl = document.getElementById('tr_split_cat_rows');
    if (!rowsEl) return;
    const opts = getSplitCategoryOptions();
    rowsEl.querySelectorAll('.mk-split-cat-select').forEach((sel) => {
      const prev = sel.value;
      renderSelectOptions(sel, opts, null, opts.includes(prev) ? prev : opts[0]);
    });
  }

  function addSplitCategoryRow(preset) {
    const rowsEl = document.getElementById('tr_split_cat_rows');
    if (!rowsEl) return null;
    const opts = getSplitCategoryOptions();
    const row = document.createElement('div');
    row.className = 'mk-split-cat-row grid grid-cols-1 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto] gap-2 items-center';

    const sel = document.createElement('select');
    sel.className = 'mk-split-cat-select w-full min-h-10 px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-800 dark:text-white outline-none focus:ring-2 focus:ring-brand';
    sel.setAttribute('aria-label', 'Kategori baris split');
    renderSelectOptions(sel, opts, null, opts[0]);
    if (preset && preset.kategori) selectCategorySafely(sel, preset.kategori);

    const nomInp = document.createElement('input');
    nomInp.type = 'text';
    nomInp.inputMode = 'decimal';
    nomInp.dataset.splitDecimal = '1';
    nomInp.autocomplete = 'off';
    nomInp.placeholder = 'Nominal (' + formWalletCurrency() + ')';
    nomInp.setAttribute('aria-label', 'Nominal baris split');
    nomInp.className = 'mk-split-cat-nominal w-full min-h-10 px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-800 dark:text-white outline-none focus:ring-2 focus:ring-brand tabular-nums';
    if (preset && Number(preset.nominal) > 0) nomInp.value = String(Number(preset.nominal)).replace('.', ',');
    if (!nomInp.id) nomInp.id = 'mk_sc_nom_' + Math.random().toString(36).slice(2, 8);

    const noteInp = document.createElement('input');
    noteInp.type = 'text';
    noteInp.placeholder = 'Catatan item (opsional)';
    noteInp.setAttribute('aria-label', 'Catatan item split');
    noteInp.className = 'mk-split-cat-note w-full min-h-10 px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-white outline-none focus:ring-2 focus:ring-brand';
    if (preset && (preset.keterangan || preset.note)) noteInp.value = String(preset.keterangan || preset.note);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.setAttribute('aria-label', 'Hapus baris kategori');
    delBtn.className = 'w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center hover:bg-rose-100 transition-colors shrink-0';
    renderHtml(delBtn, '<i class="ph ph-trash text-sm" aria-hidden="true"></i>');
    delBtn.addEventListener('click', () => {
      row.remove();
      updateSplitCategoryRemaining();
    });

    row.appendChild(sel);
    row.appendChild(nomInp);
    row.appendChild(noteInp);
    row.appendChild(delBtn);
    rowsEl.appendChild(row);
    nomInp.addEventListener('input', updateSplitCategoryRemaining);
    if (typeof bindNominalInputs === 'function') bindNominalInputs([nomInp.id]);
    updateSplitCategoryRemaining();
    return row;
  }

  function toggleSplitCategoryFields() {
    const chk = document.getElementById('tr_split_cat_enable');
    const fields = document.getElementById('tr_split_cat_fields');
    const rowsEl = document.getElementById('tr_split_cat_rows');
    const enabled = Boolean(chk && chk.checked);
    if (fields) fields.classList.toggle('hide', !enabled);
    if (enabled) {
      const sbChk = document.getElementById('tr_split_enable');
      if (sbChk && sbChk.checked) {
        sbChk.checked = false;
        document.getElementById('tr_split_fields')?.classList.add('hide');
      }
      if (rowsEl && rowsEl.querySelectorAll('.mk-split-cat-row').length < 2) {
        while (rowsEl.querySelectorAll('.mk-split-cat-row').length < 2) addSplitCategoryRow();
      }
      updateSplitCategoryRemaining();
    }
  }

  function applySplitCategoryItems(items) {
    const chk = document.getElementById('tr_split_cat_enable');
    const fields = document.getElementById('tr_split_cat_fields');
    const rowsEl = document.getElementById('tr_split_cat_rows');
    if (!chk || !rowsEl || !Array.isArray(items) || items.length < 2) return false;
    rowsEl.textContent = '';
    chk.checked = true;
    if (fields) fields.classList.remove('hide');
    const sbChk = document.getElementById('tr_split_enable');
    if (sbChk) sbChk.checked = false;
    document.getElementById('tr_split_fields')?.classList.add('hide');
    items.forEach((it) => addSplitCategoryRow(it));
    updateSplitCategoryRemaining();
    return true;
  }

  function readSplitCategoryRows() {
    const rowsEl = document.getElementById('tr_split_cat_rows');
    const totalNominal = parseFormNominal((document.getElementById('tr_nominal') || {}).value) || 0;
    const rows = rowsEl
      ? Array.from(rowsEl.querySelectorAll('.mk-split-cat-row')).map((r) => ({
        kategori: String((r.querySelector('.mk-split-cat-select') || {}).value || '').trim(),
        nominal: parseFormNominal((r.querySelector('.mk-split-cat-nominal') || {}).value) || 0,
        note: String((r.querySelector('.mk-split-cat-note') || {}).value || '').trim()
      }))
      : [];
    const allocatedTotal = rows.reduce((sum, r) => sum + (Number.isFinite(r.nominal) && r.nominal > 0 ? r.nominal : 0), 0);
    return { totalNominal, allocatedTotal, rows };
  }

  function editTransaction(id) {
    const tx = DB.transactions.find((x) => String(x.id) === String(id));
    if (!tx) return;
    openForm(tx.tipe);
    const splitCatBox = document.getElementById('splitCategoryBox');
    if (splitCatBox) splitCatBox.classList.add('hide');
    setTwoToneHeading(document.getElementById('formTitle'), t('form.title_edit_lead'), t('form.title_edit_rest'));
    document.getElementById('tr_action').value = 'Edit';
    document.getElementById('tr_row').value = tx.id;
    selectCategorySafely(document.getElementById('tr_kategori'), tx.kategori);
    document.getElementById('tr_nominal').value = nominalInputText(tx.nominal, typeof txCurrencyOf === 'function' ? txCurrencyOf(tx) : tx.currency);
    const noteEl = document.getElementById('tr_keterangan');
    if (noteEl) {
      noteEl.value = tx.keterangan || '';
      noteEl.style.height = 'auto';
      noteEl.style.height = Math.min(256, noteEl.scrollHeight) + 'px';
    }
    // Fase 4: bila transaksi yang diedit punya catatan, buka
    // disclosure "Lanjutan" supaya catatan langsung terlihat.
    const det = document.getElementById('tr_advanced_details');
    if (det && String(tx.keterangan || '').trim()) det.open = true;
    renderCategoryChips();
    fillWalletSelect('tr_wallet', tx.walletId);
    updateNominalCurrencyLabel();
    if (root.fpTanggal) {
      try { root.fpTanggal.setDate(tx.tanggal, true); } catch (_) { /* ignore */ }
    }
    const inputTgl = document.getElementById('tr_tanggal');
    if (inputTgl) inputTgl.value = tx.tanggal;
    if (root.mkReceipt) root.mkReceipt.resetFormReceipts(tx.id);
  }

  // ============================================================
  // GELOMBANG 3 — DUPLIKAT TRANSAKSI SATU KETUK.
  // Satu ketuk membuka form catat BARU (tr_row kosong, jadi simpan
  // selalu membuat transaksi baru — angka tidak bergerak sebelum
  // pengguna menekan Simpan) yang terisi salinan transaksi asal
  // dengan tanggal HARI INI. planDuplicateTransaction murni (tanpa
  // DOM) supaya kasus tepi bisa dites langsung:
  // - Pecah Kategori: semua baris se-grup splitGroupId disalin utuh
  //   (total = jumlah baris), bukan hanya baris yang diketuk.
  // - Split Bill / Reimburse tersimpan sebagai DUA baris tak
  //   terhubung (porsi pribadi berpenanda "[Split Bill dengan X]" /
  //   "[Reimburse ke X]" + baris "Piutang - X"). Pasangan hanya
  //   direkonstruksi bila TEPAT SATU kandidat cocok (orang, tanggal,
  //   dompet sama); nol/lebih dari satu → salinan transaksi biasa
  //   TANPA Piutang + peringatan, tidak menebak pasangan.
  // - Reimburse penuh hanya satu baris Piutang "Reimburse <kategori>"
  //   → form Reimburse terisi penuh.
  // - Piutang/Utang biasa, hasil recurring, dan hasil AI/OCR tidak
  //   membawa penanda khusus: disalin sebagai transaksi biasa
  //   (duplikat BUKAN jadwal rutin baru).
  // - Foto struk TIDAK pernah ikut: openForm mereset lampiran form
  //   ke kosong dan duplicateTransaction memberi tahu pengguna.
  // ============================================================
  function planDuplicateTransaction(tx, allTxs, expenseCategories) {
    const all = Array.isArray(allTxs) ? allTxs : [];
    const note = String(tx.keterangan || '');
    const plain = (keterangan, notices) => ({
      kind: 'plain', tipe: tx.tipe, kategori: tx.kategori,
      nominal: Number(tx.nominal) || 0, keterangan: keterangan ?? note,
      walletId: tx.walletId || '', currency: tx.currency || 'IDR', notices: notices || []
    });
    const sameDayWallet = (x) => String(x.id) !== String(tx.id) &&
      String(x.tanggal).slice(0, 10) === String(tx.tanggal).slice(0, 10) &&
      String(x.walletId || '') === String(tx.walletId || '');

    if (tx.splitGroupId) {
      const siblings = all.filter((x) => String(x.splitGroupId || '') === String(tx.splitGroupId));
      if (siblings.length >= 2) {
        const notes = siblings.map((x) => String(x.keterangan || ''));
        // Saat disimpan, keterangan tiap baris = "<catatan utama> · <catatan baris>".
        const prefixes = notes.map((n) => (n.includes(' · ') ? n.slice(0, n.indexOf(' · ')) : null));
        const shared = prefixes[0] && prefixes.every((p) => p === prefixes[0]) ? prefixes[0] : '';
        return {
          kind: 'split_category', tipe: tx.tipe, kategori: siblings[0].kategori,
          nominal: siblings.reduce((sum, x) => sum + (Number(x.nominal) || 0), 0),
          keterangan: shared, walletId: tx.walletId || '', currency: tx.currency || 'IDR', notices: ['split'],
          splitRows: siblings.map((x, i) => ({
            kategori: x.kategori, nominal: Number(x.nominal) || 0,
            keterangan: shared ? notes[i].slice(shared.length + 3)
              : (notes[i] === 'Split Kategori' ? '' : notes[i])
          }))
        };
      }
      return plain(note, ['pair_missing']);
    }

    const isPiutang = /^Piutang - (.+)$/.exec(String(tx.kategori || ''));
    const splitPersonal = /^(.*?)\s*\[Split Bill dengan (.+)\]$/.exec(note);
    const reimbursePersonal = /^(.*?)\s*\[Reimburse ke (.+)\]$/.exec(note);

    if (tx.tipe === 'Pengeluaran' && !isPiutang && (splitPersonal || reimbursePersonal)) {
      const isSplit = Boolean(splitPersonal);
      const person = (isSplit ? splitPersonal[2] : reimbursePersonal[2]).trim();
      const cleanNote = (isSplit ? splitPersonal[1] : reimbursePersonal[1]).trim();
      const candidates = all.filter((x) => sameDayWallet(x) && x.tipe === 'Pengeluaran' &&
        String(x.kategori) === 'Piutang - ' + person &&
        (isSplit ? String(x.keterangan || '').startsWith('Patungan:')
          : String(x.keterangan || '').startsWith('Reimburse ' + tx.kategori)));
      if (candidates.length !== 1) {
        return plain(cleanNote, [candidates.length ? 'pair_ambiguous' : 'pair_missing']);
      }
      const share = Number(candidates[0].nominal) || 0;
      return {
        kind: isSplit ? 'split_bill' : 'reimburse', tipe: 'Pengeluaran',
        kategori: tx.kategori, nominal: (Number(tx.nominal) || 0) + share,
        keterangan: cleanNote, walletId: tx.walletId || '', currency: tx.currency || 'IDR', notices: ['split'],
        person, share
      };
    }

    if (tx.tipe === 'Pengeluaran' && isPiutang) {
      const person = isPiutang[1].trim();
      const patungan = /^Patungan:\s*([\s\S]*)$/.exec(note);
      if (patungan) {
        const candidates = all.filter((x) => sameDayWallet(x) && x.tipe === 'Pengeluaran' &&
          !/^Piutang - /.test(String(x.kategori || '')) &&
          new RegExp('\\[Split Bill dengan ' + person.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\]$').test(String(x.keterangan || '')));
        if (candidates.length !== 1) return plain(note, [candidates.length ? 'pair_ambiguous' : 'pair_missing']);
        const personal = candidates[0];
        const personalNote = String(personal.keterangan || '').replace(/\s*\[Split Bill dengan .+\]$/, '').trim();
        return {
          kind: 'split_bill', tipe: 'Pengeluaran', kategori: personal.kategori,
          nominal: (Number(personal.nominal) || 0) + (Number(tx.nominal) || 0),
          keterangan: personalNote || (patungan[1].trim() === String(personal.kategori) ? '' : patungan[1].trim()),
          walletId: tx.walletId || '', currency: tx.currency || 'IDR', notices: ['split'], person,
          share: Number(tx.nominal) || 0
        };
      }
      if (note.startsWith('Reimburse ')) {
        const rest = note.slice('Reimburse '.length);
        // Kategori boleh mengandung ": " — pilih kategori dikenal terpanjang
        // yang menjadi awalan; tanpa itu, pisah di ": " pertama.
        const known = (expenseCategories || [])
          .filter((c) => rest === c || rest.startsWith(c + ': '))
          .sort((a, b) => b.length - a.length)[0];
        const kategori = known || rest.split(': ')[0];
        const reimburseNote = known
          ? (rest === known ? '' : rest.slice(known.length + 2))
          : (rest.includes(': ') ? rest.slice(rest.indexOf(': ') + 2) : '');
        const candidates = all.filter((x) => sameDayWallet(x) && x.tipe === 'Pengeluaran' &&
          String(x.kategori) === kategori &&
          new RegExp('\\[Reimburse ke ' + person.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\]$').test(String(x.keterangan || '')));
        if (candidates.length > 1) return plain(note, ['pair_ambiguous']);
        if (candidates.length === 1) {
          const personal = candidates[0];
          return {
            kind: 'reimburse', tipe: 'Pengeluaran', kategori,
            nominal: (Number(personal.nominal) || 0) + (Number(tx.nominal) || 0),
            keterangan: String(personal.keterangan || '').replace(/\s*\[Reimburse ke .+\]$/, '').trim() || reimburseNote,
            walletId: tx.walletId || '', currency: tx.currency || 'IDR', notices: ['split'], person,
            share: Number(tx.nominal) || 0
          };
        }
        // Tanpa porsi pribadi = reimburse penuh satu baris.
        return {
          kind: 'reimburse', tipe: 'Pengeluaran', kategori,
          nominal: Number(tx.nominal) || 0, keterangan: reimburseNote,
          walletId: tx.walletId || '', currency: tx.currency || 'IDR', notices: ['split'], person,
          share: Number(tx.nominal) || 0
        };
      }
    }

    return plain();
  }

  function duplicateTransaction(id) {
    const tx = (DB.transactions || []).find((x) => String(x.id) === String(id));
    if (!tx) return;
    const plan = planDuplicateTransaction(tx, DB.transactions || [],
      (DB.categories && DB.categories.pengeluaran) || []);
    // openForm = form BARU: tr_row kosong, tanggal hari ini, lampiran
    // foto kosong. Isi salinan ditimpa di atasnya; belum ada yang
    // tersimpan sampai pengguna menekan Simpan.
    openForm(plan.tipe);
    // Langkah 2 Catat Cepat: salinan yang disimpan bisa diurungkan
    // lewat toast (menghapus transaksi salinan yang baru dibuat).
    root.__mkUndoAfterSave = true;
    setTwoToneHeading(document.getElementById('formTitle'),
      t('form.title_duplicate_lead'), t('form.title_duplicate_rest'));
    selectCategorySafely(document.getElementById('tr_kategori'), plan.kategori);
    document.getElementById('tr_nominal').value = nominalInputText(plan.nominal, plan.currency);
    const noteEl = document.getElementById('tr_keterangan');
    if (noteEl) {
      noteEl.value = plan.keterangan || '';
      noteEl.style.height = 'auto';
      noteEl.style.height = Math.min(256, noteEl.scrollHeight) + 'px';
    }
    renderCategoryChips();
    const walletExists = (DB.wallets || []).some((w) => String(w.id) === String(plan.walletId));
    if (walletExists) fillWalletSelect('tr_wallet', plan.walletId);
    updateNominalCurrencyLabel();
    const todayStr = typeof localToday === 'function' ? localToday() : '';
    const inputTgl = document.getElementById('tr_tanggal');
    if (inputTgl && todayStr) inputTgl.value = todayStr;
    if (root.fpTanggal) { try { root.fpTanggal.setDate('today', true); } catch (_) { /* ignore */ } }

    const det = document.getElementById('tr_advanced_details');
    if (plan.kind === 'split_category') {
      applySplitCategoryItems(plan.splitRows);
    } else if (plan.kind === 'split_bill' || plan.kind === 'reimburse') {
      if (det) det.open = true;
      if (plan.kind === 'split_bill') {
        const chk = document.getElementById('tr_split_enable');
        if (chk) chk.checked = true;
        if (typeof root.toggleSplitBillFields === 'function') root.toggleSplitBillFields();
        else document.getElementById('tr_split_fields')?.classList.remove('hide');
        const personEl = document.getElementById('tr_split_person');
        if (personEl) personEl.value = plan.person || '';
        const amountEl = document.getElementById('tr_split_amount');
        if (amountEl) amountEl.value = nominalInputText(plan.share, plan.currency);
      } else {
        const chk = document.getElementById('tr_reimburse_enable');
        if (chk) chk.checked = true;
        if (typeof root.toggleReimburseFields === 'function') root.toggleReimburseFields();
        else document.getElementById('tr_reimburse_fields')?.classList.remove('hide');
        const personEl = document.getElementById('tr_reimburse_person');
        if (personEl) personEl.value = plan.person || '';
        const amountEl = document.getElementById('tr_reimburse_amount');
        if (amountEl) {
          amountEl.value = nominalInputText(plan.share, plan.currency);
          // Jumlah asal dipertahankan walau nominal total diubah —
          // sama seperti pengguna mengeditnya manual.
          amountEl.dataset.manual = '1';
        }
      }
    } else if (det && String(plan.keterangan || '').trim()) {
      det.open = true;
    }

    const receiptCount = root.mkReceipt ? root.mkReceipt.attachmentsFor(tx.id).length : 0;
    const lines = [t('form.duplicate_notice').replace('{date}', String(tx.tanggal).slice(0, 10))];
    if (plan.notices.includes('split')) lines.push(t('form.duplicate_split_notice'));
    if (plan.notices.includes('pair_missing')) lines.push(t('form.duplicate_pair_missing'));
    if (plan.notices.includes('pair_ambiguous')) lines.push(t('form.duplicate_pair_ambiguous'));
    if (!walletExists && plan.walletId) lines.push(t('form.duplicate_wallet_missing'));
    if (receiptCount) lines.push(t('form.duplicate_receipt_notice').replace('{count}', String(receiptCount)));
    setDuplicateNotice(lines);

    // Fokus nominal + teks terpilih: pengguna langsung bisa menimpa
    // angka (kasus tersering) atau langsung Simpan.
    setTimeout(() => {
      const n = document.getElementById('tr_nominal');
      const view = document.getElementById('view-form-transaction');
      if (n && view && !view.classList.contains('hide')) { n.focus({ preventScroll: true }); n.select(); }
    }, 80);
  }

  function showUndoDeleteToast(txSnapshot, owner) {
    if (!txSnapshot || owner !== root.__mkAuthUserId) return;
    const prev = document.getElementById('mkUndoToast');
    if (prev) { if (typeof prev._mkCleanup === 'function') prev._mkCleanup(); prev.remove(); }
    const toast = document.createElement('div');
    toast.id = 'mkUndoToast';
    toast.setAttribute('role', 'status');
    toast.className = 'mk-toast fixed left-4 right-4 sm:left-auto sm:right-4 z-50 sm:max-w-sm bg-slate-900 dark:bg-white text-white dark:text-slate-900 rounded-2xl shadow-2xl overflow-hidden border border-slate-700 dark:border-slate-200';
    renderHtml(toast, `
      <div class="p-3.5 flex items-center justify-between gap-3">
        <span class="text-xs font-semibold truncate tabular-nums">${escapeHtmlJS(t('utang.deleted'))}</span>
        <div class="flex items-center gap-1.5 shrink-0">
          <button type="button" id="btnUndoDeleteTx" class="px-3 min-h-9 rounded-xl bg-brand hover:bg-brand-hover text-white text-xs font-bold transition-colors">${escapeHtmlJS(t('utang.undo'))}</button>
          <button type="button" id="btnDismissUndoTx" aria-label="Tutup" class="w-8 h-8 rounded-lg flex items-center justify-center opacity-80 hover:opacity-100"><i class="ph ph-x" aria-hidden="true"></i></button>
        </div>
      </div>
      <div class="h-1 bg-slate-800 dark:bg-slate-200"><div class="mk-toast-progress h-full bg-brand"></div></div>
    `);
    document.body.appendChild(toast);
    requestAnimationFrame(() => { toast.dataset.open = 'true'; });

    let remaining = 6000;
    let startedAt = Date.now();
    let timer = null;
    const undo = document.getElementById('btnUndoDeleteTx');
    const closeToast = () => {
      undo.disabled = true;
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
      if (timer || document.hidden || undo.disabled) return;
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

    document.getElementById('btnDismissUndoTx').onclick = closeToast;
    undo.onclick = async () => {
      if (undo.disabled || owner !== root.__mkAuthUserId) return;
      closeToast();
      try {
        const restored = await callServer('api_addTransaction', {
          tanggal: txSnapshot.tanggal,
          tipe: txSnapshot.tipe,
          kategori: txSnapshot.kategori,
          nominal: Number(txSnapshot.nominal) || 0,
          keterangan: txSnapshot.keterangan || '',
          walletId: txSnapshot.walletId || ''
        });
        if (owner === root.__mkAuthUserId) await refreshFromServer(restored);
      } catch (err) {
        if (owner === root.__mkAuthUserId) showActionError(err);
      }
    };
  }

  function deleteTransaction(id, impact = '') {
    const ownerAtPrompt = root.__mkAuthUserId;
    const targetTx = (DB.transactions || []).find((x) => String(x.id) === String(id));
    const txLabel = targetTx
      ? `${targetTx.kategori || 'Transaksi'} (${formatRupiah(targetTx.nominal).replace(',00', '')})`
      : 'transaksi ini';
    const receiptCount = root.mkReceipt ? root.mkReceipt.attachmentsFor(id).length : 0;
    Swal.fire({
      title: impact ? t('utang.delete_tx') : 'Hapus Transaksi?',
      text: impact ? txLabel + '. ' + impact + '. ' + t('utang.delete_note') : `Hapus ${txLabel}? Kamu masih bisa membatalkannya lewat Undo selama 6 detik setelah dihapus.` +
        (receiptCount ? ` ${receiptCount} foto struknya ikut terhapus permanen dan tidak kembali lewat Undo.` : ''),
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#dc2626',
      confirmButtonText: impact ? t('btn.hapus') : 'Hapus Transaksi',
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    }).then(async (r) => {
      if (!r.isConfirmed || ownerAtPrompt !== root.__mkAuthUserId || (impact && root.hideNominal)) return;
      // Animasi keluar baris yang dihapus (visual saja; data tetap
      // ditentukan server + refreshFromServer di bawah).
      try {
        // Baris transaksi utuh (.mk-tx-row) yang sedang terlihat. Gelombang
        // 2 v3.28: tombol aksi Dashboard/Histori ada di laci bersama
        // (#mkTxActions), bukan di dalam baris — baris dicari lewat
        // data-tx-id. Baris lain (tabel Laporan) tetap lewat tombolnya.
        const txRow = Array.prototype.find.call(
          document.querySelectorAll('.mk-tx-row[data-tx-id]'),
          (r) => r.getAttribute('data-tx-id') === String(id) && r.offsetParent !== null);
        const btn = txRow ? null : Array.prototype.find.call(
          document.querySelectorAll('button[data-args]'),
          (b) => !b.closest('#mkTxActions') && (b.getAttribute('data-args') || '').includes(String(id)));
        const row = txRow || (btn && btn.closest('article, li, .mk-tx-item, div'));
        if (row && root.mkMotion) root.mkMotion.exitItem(row);
      } catch (_) { /* abaikan */ }
      try {
        const res = await callServer('api_deleteTransaction', id, targetTx ? targetTx.version : undefined);
        if (ownerAtPrompt !== root.__mkAuthUserId) return;
        await refreshFromServer(res);
        // Gelombang 8: bunyi hapus + getar halus (hanya tema Pixel).
        if (typeof root.mkPixelFeedback === 'function') { try { root.mkPixelFeedback('delete'); } catch (_) { /* abaikan */ } }
        // Sudah dihapus perangkat lain sebelum hapusan ini sampai:
        // sukses idempotent — tanpa toast Undo (undo atas hapusan
        // perangkat lain tidak masuk akal).
        if (targetTx && !res.alreadyDeleted) showUndoDeleteToast(targetTx, ownerAtPrompt);
      } catch (e) {
        if (ownerAtPrompt !== root.__mkAuthUserId) return;
        if (impact) return showActionError(e);
        // Hapus-vs-edit (Gelombang 7c): record sudah diubah perangkat
        // lain — tanyakan apakah tetap dihapus atau dibatalkan.
        const sc = (typeof window !== 'undefined' && window.__mkFeat && window.__mkFeat.syncConflict) || null;
        if (sc) {
          const r = await sc.handleOnlineConflict(e, callServer, refreshFromServer);
          if (r.handled) {
            if (ownerAtPrompt === root.__mkAuthUserId && r.result) await refreshFromServer(r.result);
            return;
          }
        }
        showActionError(e);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', bindNominalFormatters);

  root.mkBudgetLeft = {
    info: budgetRemainingInfo,
    chipText: budgetChipText,
    alertText: budgetAlertText,
    syncChip: syncFormBudgetChip,
    notifyAfterSave: notifyBudgetAfterSave
  };

  Object.assign(root, {
    openForm, setFormType, pickFormCategory, renderCategoryChips, setFormFieldError, clearFormErrors, addQuickNominalAmount, resetQuickNominalAmount,
    promptAddCategory, syncFormCategorySelect, openManageCategoriesModal, renameCategoryUI,
    deleteCategoryUI, toggleSplitCategoryFields, addSplitCategoryRow, updateSplitCategoryRemaining, readSplitCategoryRows, applySplitCategoryItems, submitTransaction, editTransaction, deleteTransaction,
    planDuplicateTransaction, duplicateTransaction, syncWalletCreditHint
  });
})(typeof window !== 'undefined' ? window : globalThis);
