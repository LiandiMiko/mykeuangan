// @depends-on: error-messages.js, ui-state.js
/* global DB, FinanceAnalysis, Swal, callServer, refreshFromServer, formatRupiah, escapeHtmlJS, renderHtml, renderSelectOptions, formatNominalInputValue, parseFormattedNominal, bindNominalInputs, localToday, getSwalClass, showActionError, isInPeriod, getPeriodLabel, editTransaction, t */
/* ============================================================
   BUDGETING & ANALYSIS
   ============================================================ */
(function (root) {
  'use strict';

  const expandedBudgets = new Set();

  function normalizeBudgetCatKey(value) {
    if (typeof FinanceAnalysis !== 'undefined' && typeof FinanceAnalysis.normalizeCategoryKey === 'function') {
      return FinanceAnalysis.normalizeCategoryKey(value);
    }
    return String(value || '').trim().toLocaleLowerCase();
  }

  function isIdrBudgetTx(tx) {
    if (typeof FinanceAnalysis !== 'undefined' && typeof FinanceAnalysis.isIdrTx === 'function') {
      return FinanceAnalysis.isIdrTx(tx, DB.wallets || []);
    }
    return String((tx && tx.currency) || 'IDR').toUpperCase() === 'IDR';
  }

  function isDebtBudgetTx(tx) {
    if (typeof FinanceAnalysis !== 'undefined' && typeof (FinanceAnalysis.isNonFlowCategory||FinanceAnalysis.isDebtCategory) === 'function') {
      return (FinanceAnalysis.isNonFlowCategory||FinanceAnalysis.isDebtCategory)(tx && tx.kategori);
    }
    const val = String((tx && tx.kategori) || '').trim();
    return val.startsWith('Utang') || val.startsWith('Piutang');
  }

  // Optimistic locking (Gelombang 7c) — accessor dialog konflik +
  // pembungkus callServer: konflik ditangani lewat dialog, kembalikan
  // data hasil atau null bila pengguna memilih versi terbaru / batal.
  function syncConflictApi() {
    return (typeof window !== 'undefined' && window.__mkFeat && window.__mkFeat.syncConflict) || null;
  }

  async function callWithConflict(op, ...args) {
    try {
      return await callServer(op, ...args);
    } catch (e) {
      const sc = syncConflictApi();
      if (!sc) throw e;
      const r = await sc.handleOnlineConflict(e, callServer, refreshFromServer);
      if (!r.handled) throw e;
      return r.result;
    }
  }

  function findBudgetBase(kategori, bulan) {
    const row = (DB.budgets || []).find((b) => String(b.kategori) === String(kategori) && String(b.bulan) === String(bulan));
    return row ? Object.assign({}, row) : null;
  }

  // QA defect 5 (v3.20.34): form budget tidak pernah menampilkan nilai
  // tersimpan — pilih kategori yang sudah ada budget tetap menunjukkan
  // placeholder "0", dan setelah simpan kolom dikosongkan ("reset ke
  // 0"). Form ini adalah editor upsert per kategori+periode: kolom
  // jumlah HARUS mencerminkan kategori terpilih — isi dari budget
  // tersimpan bila ada, kosong bila belum ada budget untuk kategori
  // itu. Dipanggil saat kategori berubah (eksplisit, lewat listener
  // di renderBudgeting) dan saat render bila kolom masih kosong.
  function fillBudgetAmountForCategory() {
    const formKategori = document.getElementById('budgetKategori');
    const formJumlah = document.getElementById('budgetJumlah');
    if (!formKategori || !formJumlah) return;
    const base = findBudgetBase(formKategori.value, DB.currentPeriod);
    formJumlah.value = base ? formatNominalInputValue(base.jumlah) : '';
  }

  async function saveBudget() {
    const kategori = document.getElementById('budgetKategori').value;
    const jumlah = Math.round(parseFormattedNominal(document.getElementById('budgetJumlah').value));
    if (!kategori || !jumlah || jumlah <= 0) {
      Swal.fire({
        icon: 'warning',
        title: t('alert.invalid_data'),
        text: 'Isi kategori dan jumlah dengan benar.',
        customClass: { popup: getSwalClass() }
      });
      return;
    }
    try {
      const base = findBudgetBase(kategori, DB.currentPeriod);
      const data = await callWithConflict('api_saveBudget', kategori, DB.currentPeriod, jumlah, base ? base.version : undefined, base);
      if (!data) return;
      await refreshFromServer(data);
      // QA defect 5: JANGAN kosongkan kolom setelah simpan — form
      // adalah editor budget kategori terpilih, jadi nilai yang baru
      // disimpan tetap tampil (dulu: value = '' sehingga form
      // "reset ke 0" tepat setelah pengguna menyimpan).
      document.getElementById('budgetJumlah').value = formatNominalInputValue(jumlah);
      Swal.fire({ icon: 'success', title: t('alert.saved'), timer: 1000, showConfirmButton: false, customClass: { popup: getSwalClass() } });
    } catch (e) {
      showActionError(e);
    }
  }

  function deleteBudget(id, kategori) {
    Swal.fire({
      title: t('alert.confirm_delete'),
      text: 'Budget "' + kategori + '" akan dihapus.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      confirmButtonText: t('btn.ya_hapus'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    }).then(async (r) => {
      if (!r.isConfirmed) return;
      try {
        const base = (DB.budgets || []).find((b) => String(b.id) === String(id));
        await refreshFromServer(await callWithConflict('api_deleteBudget', id, base ? base.version : undefined));
      } catch (e) {
        showActionError(e);
      }
    });
  }

  async function copyBudgetFromLastMonth() {
    const parts = DB.currentPeriod.split('-');
    const prevDate = new Date(Number(parts[0]), Number(parts[1]) - 2, 1);
    const prevBulan = prevDate.getFullYear() + '-' + String(prevDate.getMonth() + 1).padStart(2, '0');

    const { isConfirmed } = await Swal.fire({
      title: t('budget.btn_copy'),
      html: '<p class="text-sm text-slate-600 dark:text-slate-300">Copy budget dari <b>' + escapeHtmlJS(getPeriodLabel(prevBulan, DB.payrollDay)) + '</b> ke bulan ini?</p>',
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    });
    if (!isConfirmed) return;
    try {
      await refreshFromServer(await callServer('api_copyBudget', prevBulan, DB.currentPeriod));
      Swal.fire({ icon: 'success', title: t('alert.success'), timer: 1200, showConfirmButton: false, customClass: { popup: getSwalClass() } });
    } catch (e) {
      showActionError(e);
    }
  }

  async function editBudgetInline(id, kategori, currentJumlah) {
    const base = findBudgetBase(kategori, DB.currentPeriod);
    const curRollover = Boolean(base && base.rolloverEnabled);
    const curCap = (base && base.rolloverCap !== null && base.rolloverCap !== undefined) ? formatNominalInputValue(base.rolloverCap) : '';
    const { value: formVal } = await Swal.fire({
      title: escapeHtmlJS(kategori),
      html: `
        <div class="text-left space-y-3">
          <div>
            <label for="swal-budget-nom" class="block text-xs font-semibold mb-1.5">Jumlah Budget (Rp)</label>
            <input id="swal-budget-nom" type="text" inputmode="numeric" value="${escapeHtmlJS(formatNominalInputValue(currentJumlah))}" class="swal2-input tabular-nums" style="margin:0;width:100%">
          </div>
          <label class="flex items-center gap-2 pt-1 cursor-pointer text-xs font-semibold text-slate-700 dark:text-slate-200">
            <input id="swal-budget-rollover" type="checkbox" ${curRollover ? 'checked' : ''} class="w-4 h-4 rounded accent-brand">
            <span>Aktifkan Rollover / Sinking Fund (bawa sisa bulan lalu)</span>
          </label>
          <div id="swal-budget-cap-wrap" class="${curRollover ? '' : 'hide'}">
            <label for="swal-budget-cap" class="block text-xs font-semibold mb-1">Batas Maksimal Rollover (Rp, opsional)</label>
            <input id="swal-budget-cap" type="text" inputmode="numeric" value="${escapeHtmlJS(curCap)}" placeholder="Tanpa batas" class="swal2-input tabular-nums" style="margin:0;width:100%">
          </div>
        </div>`,
      showCancelButton: true,
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      didOpen: () => {
        bindNominalInputs(['swal-budget-nom', 'swal-budget-cap']);
        const cb = document.getElementById('swal-budget-rollover');
        const wrap = document.getElementById('swal-budget-cap-wrap');
        if (cb && wrap) {
          cb.addEventListener('change', () => wrap.classList.toggle('hide', !cb.checked));
        }
      },
      preConfirm: () => {
        const parsed = Math.round(parseFormattedNominal(document.getElementById('swal-budget-nom').value));
        if (isNaN(parsed) || parsed <= 0) { Swal.showValidationMessage('Masukkan jumlah budget lebih dari Rp 0.'); return false; }
        const rolloverEnabled = Boolean(document.getElementById('swal-budget-rollover').checked);
        const capRaw = String(document.getElementById('swal-budget-cap').value || '').trim();
        const capParsed = capRaw ? Math.round(parseFormattedNominal(capRaw)) : null;
        if (capRaw && (isNaN(capParsed) || capParsed < 0)) {
          Swal.showValidationMessage('Batas rollover tidak valid.');
          return false;
        }
        return {
          jumlah: parsed,
          rolloverEnabled,
          rolloverCap: rolloverEnabled ? capParsed : null
        };
      }
    });
    if (!formVal) return;
    try {
      const data = await callWithConflict(
        'api_saveBudget',
        kategori,
        DB.currentPeriod,
        formVal.jumlah,
        base ? base.version : undefined,
        base,
        { rolloverEnabled: formVal.rolloverEnabled, rolloverCap: formVal.rolloverCap }
      );
      if (!data) return;
      await refreshFromServer(data);
    }
    catch (e) { showActionError(e); }
  }

  function toggleBudgetExpand(id) {
    if (expandedBudgets.has(id)) expandedBudgets.delete(id);
    else expandedBudgets.add(id);
    if (typeof root !== 'undefined' && root.mkMotion) root.mkMotion.armUserMotion();
    renderBudgeting();
  }

  function renderBudgetForecastCard(period) {
    const el = document.getElementById('budgetForecastCard');
    if (!el || typeof FinanceAnalysis.computeCycleForecast !== 'function') return;
    const todayStr = localToday();
    const fc = root.mkAgg ? root.mkAgg.forecast(period, todayStr)
      : FinanceAnalysis.computeCycleForecast(DB.transactions, DB.budgets, period, DB.payrollDay, todayStr);
    const BADGES = {
      over: { label: 'Proyeksi: berisiko overbudget', cls: 'bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300' },
      warning: { label: 'Mendekati Batas', cls: 'bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300' },
      safe: { label: 'Jalur Aman', cls: 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300' },
      completed: { label: 'Siklus Selesai', cls: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300' },
      upcoming: { label: 'Belum Dimulai', cls: 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300' },
      active: { label: 'Siklus Aktif', cls: 'bg-brand/10 text-brand dark:text-brand-ink' }
    };
    const badge = BADGES[fc.status] || BADGES.active;
    const fmt = (v) => formatRupiah(v).replace(',00', '');
    renderHtml(el, `
      <div class="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h4 class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Burn Rate &amp; Proyeksi Akhir Siklus</h4>
            <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Hari ke-${fc.elapsedDays} dari ${fc.totalDays} · ${fc.remainingDays} hari tersisa</p>
          </div>
          <span class="px-2.5 py-1 rounded-full text-xs font-bold ${badge.cls}">${badge.label}</span>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div class="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60">
            <p class="text-xs font-bold uppercase text-slate-500 dark:text-slate-400">Burn Rate Harian</p>
            <p class="text-sm sm:text-base font-black text-slate-800 dark:text-white mt-0.5 tabular-nums">${fmt(fc.dailyBurnRate)}/hr</p>
          </div>
          <div class="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60">
            <p class="text-xs font-bold uppercase text-slate-500 dark:text-slate-400">Proyeksi Keluar</p>
            <p class="text-sm sm:text-base font-black ${fc.status === 'over' ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-white'} mt-0.5 tabular-nums">${fmt(fc.projectedExpense)}</p>
          </div>
          <div class="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60">
            <p class="text-xs font-bold uppercase text-slate-500 dark:text-slate-400">Batas belanja harian (sesudah hari ini)</p>
            <p class="text-sm sm:text-base font-black text-emerald-700 dark:text-emerald-400 mt-0.5 tabular-nums">${fc.dailySafeAllowance !== null ? fmt(fc.dailySafeAllowance) + '/hr' : '—'}</p>
          </div>
          <div class="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60">
            <p class="text-xs font-bold uppercase text-slate-500 dark:text-slate-400">Estimasi Sisa Budget</p>
            <p class="text-sm sm:text-base font-black ${fc.projectedVariance !== null && fc.projectedVariance < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-white'} mt-0.5 tabular-nums">${fc.projectedVariance !== null ? (fc.projectedVariance >= 0 ? '+' : '-') + fmt(Math.abs(fc.projectedVariance)) : '—'}</p>
          </div>
        </div>
      </div>`);
  }

  function renderBudgetAnalysis(period) {
    renderBudgetForecastCard(period);
    const insights = root.mkAgg ? root.mkAgg.insights(period)
      : FinanceAnalysis.periodInsights(DB.budgets, DB.transactions, period, DB.payrollDay);
    const analysis = insights.period;
    const summary = document.getElementById('budgetSummary');
    const insightContainer = document.getElementById('budgetInsights');
    const differenceClass = (amount) => amount >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400';

    if (insightContainer) {
      let comparisonText = t('budget.previous_no_data');
      let comparisonTone = 'text-slate-600 dark:text-slate-300';
      if (insights.spendingChangePercent !== null) {
        const direction = insights.spendingChange > 0 ? 'up' : (insights.spendingChange < 0 ? 'down' : 'same');
        comparisonText = `${t('budget.spending_' + direction)} · ${Math.abs(insights.spendingChangePercent).toFixed(0)}%`;
        comparisonTone = insights.spendingChange > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400';
      }
      const overBudgetRows = insights.overBudget.slice(0, 3);
      renderHtml(insightContainer, `
        <article class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <h4 class="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('budget.insight_title'))}</h4>
          <p class="mt-2 text-sm font-semibold ${comparisonTone}">${escapeHtmlJS(comparisonText)}</p>
          ${insights.spendingChangePercent !== null
            ? `<p class="mt-1 text-xs text-slate-500 dark:text-slate-400">${formatRupiah(Math.abs(insights.spendingChange)).replace(',00', '')} · ${escapeHtmlJS(t('budget.previous_period'))} ${escapeHtmlJS(getPeriodLabel(insights.previousPeriod.period, DB.payrollDay))}</p>`
            : ''}
        </article>
        <article class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <h4 class="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('budget.highest_category'))}</h4>
          ${insights.highestSpending
            ? `<p class="mt-2 text-sm font-semibold text-slate-800 dark:text-white">${escapeHtmlJS(insights.highestSpending.category)}</p><p class="mt-1 text-xs text-slate-500 dark:text-slate-400">${formatRupiah(insights.highestSpending.actual).replace(',00', '')}</p>`
            : `<p class="mt-2 text-sm text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('budget.no_activity_category'))}</p>`}
        </article>
        <article class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <h4 class="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('budget.over_budget'))}</h4>
          ${overBudgetRows.length
            ? `<ul class="mt-2 space-y-1">${overBudgetRows.map((row) => `<li class="flex justify-between gap-2 text-xs"><span class="truncate text-slate-700 dark:text-slate-200" title="${escapeHtmlJS(row.category)}">${escapeHtmlJS(row.category)}</span><strong class="shrink-0 tabular-nums text-rose-600 dark:text-rose-400">+${formatRupiah(row.actual - row.plan).replace(',00', '')}</strong></li>`).join('')}</ul>`
            : `<p class="mt-2 text-sm text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('budget.no_over_budget'))}</p>`}
        </article>`);
    }

    if (summary) {
      renderHtml(summary, `
        <div class="mk-budget-amounts grid grid-cols-3 gap-3 p-4 bg-slate-50 dark:bg-slate-800/50">
          <div class="min-w-0">
            <p class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">${escapeHtmlJS(t('budget.plan'))}</p>
            <p class="text-sm sm:text-lg font-black tabular-nums text-slate-800 dark:text-white truncate" title="${formatRupiah(analysis.budgetTotal).replace(',00', '')}">${formatRupiah(analysis.budgetTotal).replace(',00', '')}</p>
          </div>
          <div class="min-w-0">
            <p class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">${escapeHtmlJS(t('budget.actual'))}</p>
            <p class="text-sm sm:text-lg font-black tabular-nums text-slate-800 dark:text-white truncate" title="${formatRupiah(analysis.actualTotal).replace(',00', '')}">${formatRupiah(analysis.actualTotal).replace(',00', '')}</p>
          </div>
          <div class="min-w-0">
            <p class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">${escapeHtmlJS(t('budget.selisih'))}</p>
            <p class="text-sm sm:text-lg font-black tabular-nums ${differenceClass(analysis.remaining)} truncate" title="${analysis.remaining >= 0 ? '+' : ''}${formatRupiah(analysis.remaining).replace(',00', '')}">${analysis.remaining >= 0 ? '+' : ''}${formatRupiah(analysis.remaining).replace(',00', '')}</p>
          </div>
        </div>`);
    }
  }

  function getBudgetStatusInfo(pct) {
    if (pct > 100) {
      return { text: t('budget.over'), icon: 'warning-circle', iconWrapClass: 'bg-rose-50 dark:bg-rose-500/10 text-rose-500', textClass: 'text-rose-600 dark:text-rose-400', progressClass: 'bg-rose-500' };
    }
    if (pct >= 80) {
      return { text: t('budget.warning'), icon: 'warning', iconWrapClass: 'bg-amber-50 dark:bg-amber-500/10 text-amber-500', textClass: 'text-amber-700 dark:text-amber-400', progressClass: 'bg-amber-500' };
    }
    return { text: t('budget.aman'), icon: 'check-circle', iconWrapClass: 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-500', textClass: 'text-emerald-700 dark:text-emerald-400', progressClass: 'bg-emerald-500' };
  }

  function buildBudgetTxListHtml(catTxns, showCategoryBadge) {
    if (catTxns.length === 0) {
      return `
        <div class="mt-3 pt-3 border-t border-slate-200 dark:border-slate-700 text-center">
          <p class="text-xs text-slate-500 dark:text-slate-400 italic">Belum ada transaksi kategori ini di siklus ini</p>
        </div>`;
    }
    return `
      <div class="mt-3 pt-3 border-t border-slate-200 dark:border-slate-700 space-y-1.5">
        <p class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2">${catTxns.length} Transaksi</p>
        ${catTxns.map((tx) => `
          <div class="flex items-center justify-between gap-2 py-1.5 px-2 rounded-lg bg-white dark:bg-slate-900/50 border border-slate-100 dark:border-slate-800">
            <div class="flex items-center gap-2 min-w-0 flex-1">
              <div class="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0"></div>
              <div class="min-w-0 flex-1">
                <p class="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate" title="${escapeHtmlJS(tx.keterangan || '(tanpa catatan)')}">${showCategoryBadge ? `<span class="inline-block mr-1.5 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 font-bold text-xs">${escapeHtmlJS(tx.kategori || 'Lainnya')}</span>` : ''}${escapeHtmlJS(tx.keterangan || '(tanpa catatan)')}</p>
                <p class="text-xs text-slate-500 dark:text-slate-400 tabular-nums">${escapeHtmlJS((typeof formatTanggalLokal==='function'?formatTanggalLokal(tx.tanggal):String(tx.tanggal).substring(5)))}</p>
              </div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <p class="text-xs font-black tabular-nums text-rose-600 dark:text-rose-400">−${formatRupiah(tx.nominal).replace(',00', '')}</p>
              <button type="button" data-budget-transaction="${escapeHtmlJS(tx.id)}" class="w-11 h-11 rounded-lg bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 flex items-center justify-center hover:bg-blue-100" aria-label="Edit transaksi" title="Edit">
                <i class="ph ph-pencil text-xs" aria-hidden="true"></i>
              </button>
            </div>
          </div>`).join('')}
      </div>`;
  }

  function budgetPreviewText(result) {
    if (!result) return t('budget.sim_invalid');
    const money = n => formatRupiah(n).replace(',00', '');
    const label = t(result.after < 0 ? 'budget.sim_over' : 'budget.sim_left');
    return label + ' ' + money(Math.abs(result.after)) + ' · ' +
      t('budget.sim_daily') + ' ' + money(result.daily) + ' (' + result.days + ' ' + t(result.days === 1 ? 'budget.sim_day' : 'budget.sim_days') + ')';
  }

  function previewBudgetSpend(input) {
    const box = input.closest('[data-budget-preview]');
    if (!box || root.hideNominal) return;
    const range = FinanceAnalysis.getPeriodRange(DB.currentPeriod, DB.payrollDay);
    const result = FinanceAnalysis.simulateBudgetSpend(Number(box.dataset.budgetPreview), input.value, range, localToday());
    input.setAttribute('aria-invalid', String(!result));
    box.querySelector('[data-preview-result]').textContent = budgetPreviewText(result);
  }

  function budgetPreviewHtml(remaining, category) {
    if (root.hideNominal || typeof FinanceAnalysis === 'undefined' ||
        typeof FinanceAnalysis.simulateBudgetSpend !== 'function') return '';
    const range = FinanceAnalysis.getPeriodRange(DB.currentPeriod, DB.payrollDay);
    const result = FinanceAnalysis.simulateBudgetSpend(remaining, '', range, localToday());
    if (!result) return '';
    return `<div data-budget-preview="${remaining}" class="mb-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-2">
      <h4 class="text-sm font-extrabold text-slate-900 dark:text-white">${escapeHtmlJS(t('budget.sim_title'))}</h4>
      <label class="block text-xs font-semibold text-slate-700 dark:text-slate-200">${escapeHtmlJS(t('budget.sim_amount'))}
        <input type="text" inputmode="numeric" autocomplete="off" placeholder="0" data-action="previewBudgetSpend" data-action-on="input" data-args='["$this"]'
          class="mt-1 w-full min-h-11 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 px-3 text-base tabular-nums">
      </label>
      <p data-preview-result aria-live="polite" class="text-sm font-bold break-words tabular-nums text-slate-900 dark:text-white">${escapeHtmlJS(budgetPreviewText(result))}</p>
      <p class="text-xs text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('budget.sim_hint'))}</p>
      <button type="button" data-action="openShoppingPlan" data-args='["$this"]' data-shop-category="${escapeHtmlJS(category)}" aria-expanded="false"
        class="w-full min-h-11 rounded-xl bg-brand/10 text-brand dark:text-brand-ink font-bold text-sm"><i class="ph ph-basket" aria-hidden="true"></i> ${escapeHtmlJS(t('shop.title'))}</button>
    </div>`;
  }

  function buildBudgetItemHtml(b, actualByCat, txs, rolloverInfo, groupedCatTxs) {
    const basePlan = Number(b.jumlah) || 0;
    const rolloverAmount = rolloverInfo ? (Number(rolloverInfo.rolloverAmount) || 0) : 0;
    const isRolloverOn = Boolean(b.rolloverEnabled || (rolloverInfo && rolloverInfo.rolloverEnabled));
    const plan = basePlan + rolloverAmount;
    const catKey = normalizeBudgetCatKey(b.kategori);
    const actual = actualByCat[catKey] || 0;
    const selisih = plan - actual;
    const pct = plan > 0 ? (actual / plan * 100) : 0;
    const status = getBudgetStatusInfo(pct);
    const selisihColor = selisih >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400';
    const isExpanded = expandedBudgets.has(b.id);
    // Tambal lag 2: daftar per kategori sudah tergrup sekali di
    // agregat periode — dulu filter+sort seluruh tx periode untuk
    // SETIAP baris budget (ratusan budget x ribuan tx), bahkan
    // saat barisnya tertutup dan hanya jumlahnya yang tampil.
    const catTxns = groupedCatTxs || txs
      .filter((tx) => tx.tipe === 'Pengeluaran' && !isDebtBudgetTx(tx) && isIdrBudgetTx(tx) && normalizeBudgetCatKey(tx.kategori) === catKey)
      .sort((a, bTx) => String(bTx.tanggal).localeCompare(String(a.tanggal)));
    const txnListHtml = isExpanded ? buildBudgetTxListHtml(catTxns, false) : '';
    const rolloverBadge = rolloverAmount > 0
      ? `<span class="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 tabular-nums">+Rollover ${formatRupiah(rolloverAmount).replace(',00', '')}</span>`
      : (isRolloverOn ? '<span class="px-2 py-0.5 rounded-full text-xs font-bold bg-brand/10 text-brand dark:text-brand-ink">Sinking Fund</span>' : '');

    return `
      <div class="transition-colors ${isExpanded ? 'bg-slate-50 dark:bg-slate-800/20' : ''}">
        <div class="p-4 sm:p-5 transition-colors group">
          <div class="flex items-start justify-between gap-3 mb-3">
            <button type="button" data-budget-expand="${escapeHtmlJS(b.id)}" aria-expanded="${isExpanded}" class="flex items-center gap-3 min-w-0 flex-1 text-left hover:bg-slate-50 dark:hover:bg-slate-800/30">
              <span class="w-10 h-10 rounded-xl ${status.iconWrapClass} flex items-center justify-center shrink-0 relative">
                <i class="ph ph-${status.icon} text-lg" aria-hidden="true"></i>
              </span>
              <span class="min-w-0 flex-1">
                <span class="flex flex-wrap items-center gap-1.5">
                  <span class="font-bold text-slate-800 dark:text-white text-sm truncate" title="${escapeHtmlJS(b.kategori)}">${escapeHtmlJS(b.kategori)}</span>
                  ${rolloverBadge}
                  <i class="ph ph-caret-${isExpanded ? 'up' : 'down'} text-xs text-slate-500 dark:text-slate-400" aria-hidden="true"></i>
                </span>
                <span class="block text-xs ${status.textClass} font-bold uppercase tracking-wider tabular-nums">
                  ${escapeHtmlJS(status.text)} · ${pct.toFixed(0)}% · ${catTxns.length} transaksi
                </span>
              </span>
            </button>
            <div class="flex gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity">
              <button type="button" data-budget-action="edit" data-budget-id="${escapeHtmlJS(b.id)}" class="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 flex items-center justify-center hover:bg-blue-100" aria-label="Edit budget ${escapeHtmlJS(b.kategori)}" title="Edit">
                <i class="ph ph-pencil text-sm" aria-hidden="true"></i>
              </button>
              <button type="button" data-budget-action="delete" data-budget-id="${escapeHtmlJS(b.id)}" class="w-10 h-10 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center hover:bg-rose-100" aria-label="Hapus budget ${escapeHtmlJS(b.kategori)}" title="Hapus">
                <i class="ph ph-trash text-sm" aria-hidden="true"></i>
              </button>
            </div>
          </div>
          <div class="mk-budget-amounts grid grid-cols-3 gap-2 mb-3 text-xs">
            <div class="min-w-0"><p class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate">${escapeHtmlJS(t('budget.plan'))}</p><p class="font-black tabular-nums text-slate-800 dark:text-white truncate" title="${formatRupiah(plan).replace(',00', '')}">${formatRupiah(plan).replace(',00', '')}</p></div>
            <div class="min-w-0"><p class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate">${escapeHtmlJS(t('budget.actual'))}</p><p class="font-black tabular-nums text-slate-800 dark:text-white truncate" title="${formatRupiah(actual).replace(',00', '')}">${formatRupiah(actual).replace(',00', '')}</p></div>
            <div class="min-w-0"><p class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate">${escapeHtmlJS(t('budget.selisih'))}</p><p class="font-black tabular-nums ${selisihColor} truncate" title="${selisih >= 0 ? '+' : ''}${formatRupiah(selisih).replace(',00', '')}">${selisih >= 0 ? '+' : ''}${formatRupiah(selisih).replace(',00', '')}</p></div>
          </div>
          <div class="h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden" role="progressbar" aria-label="Progres budget ${escapeHtmlJS(b.kategori)}" aria-valuenow="${Math.min(pct, 100).toFixed(0)}" aria-valuemin="0" aria-valuemax="100">
            <div class="mk-fill-bar ${status.progressClass} h-full w-full rounded-full" data-fraction="${(Math.min(pct, 100) / 100).toFixed(3)}" style="--mk-fill: ${(Math.min(pct, 100) / 100).toFixed(3)}"></div>
          </div>
        </div>
        ${isExpanded ? `<div class="px-4 sm:px-5 pb-4 sm:pb-5">${budgetPreviewHtml(selisih, b.kategori)}${txnListHtml}</div>` : ''}
      </div>`;
  }

  function buildUnbudgetedCategoryChips(unbudgetedTxs) {
    const byCat = new Map();
    unbudgetedTxs.forEach((tx) => {
      const label = String((tx && tx.kategori) || '').trim() || 'Lainnya';
      const key = normalizeBudgetCatKey(label) || 'lainnya';
      const entry = byCat.get(key) || { label, total: 0 };
      entry.total += Number(tx.nominal) || 0;
      byCat.set(key, entry);
    });
    return Array.from(byCat.values())
      .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label))
      .map((item) => {
        const suggested = Math.max(10000, Math.ceil(item.total / 10000) * 10000);
        return `<button type="button" data-unbudgeted-create-cat="${escapeHtmlJS(item.label)}" data-unbudgeted-suggested="${suggested}" class="min-h-8 px-2.5 py-1 rounded-xl bg-brand/10 text-brand dark:text-brand-ink hover:bg-brand hover:text-white text-xs font-bold transition-colors">+ Budget ${escapeHtmlJS(item.label)}</button>`;
      }).join('');
  }

  function buildUnbudgetedSectionHtml(unbudgetedTxs) {
    if (!unbudgetedTxs.length) return '';
    const total = unbudgetedTxs.reduce((sum, tx) => sum + (Number(tx.nominal) || 0), 0);
    const isExpanded = expandedBudgets.has('__unbudgeted__');
    const catsCount = new Set(unbudgetedTxs.map((tx) => normalizeBudgetCatKey(tx.kategori))).size;
    const chipHtml = isExpanded
      ? `<div class="mt-3 pt-3 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center gap-1.5">${buildUnbudgetedCategoryChips(unbudgetedTxs)}</div>`
      : '';
    return `
      <div class="transition-colors ${isExpanded ? 'bg-amber-50/40 dark:bg-amber-950/10' : ''}">
        <div class="p-4 sm:p-5">
          <button type="button" data-budget-expand="__unbudgeted__" aria-expanded="${isExpanded}" class="w-full flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/30 rounded-xl p-1 -m-1 transition-colors">
            <span class="flex items-center gap-3 min-w-0 flex-1">
              <span class="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
                <i class="ph ph-tray text-lg" aria-hidden="true"></i>
              </span>
              <span class="min-w-0 flex-1">
                <span class="flex items-center gap-1.5">
                  <span class="font-bold text-slate-800 dark:text-white text-sm truncate">Pengeluaran di Luar Budget</span>
                  <i class="ph ph-caret-${isExpanded ? 'up' : 'down'} text-xs text-slate-500 dark:text-slate-400" aria-hidden="true"></i>
                </span>
                <span class="block text-xs font-bold text-amber-700 dark:text-amber-400 uppercase tracking-wider tabular-nums">
                  ${unbudgetedTxs.length} transaksi · ${catsCount} kategori · Klik untuk periksa
                </span>
              </span>
            </span>
            <span class="text-sm font-black tabular-nums text-slate-800 dark:text-white shrink-0">${formatRupiah(total).replace(',00', '')}</span>
          </button>
        </div>
        ${isExpanded ? `<div class="px-4 sm:px-5 pb-4 sm:pb-5">${chipHtml}${buildBudgetTxListHtml(unbudgetedTxs, true)}</div>` : ''}
      </div>`;
  }

  function bindBudgetListEvents(container, budgets) {
    const budgetsById = new Map((budgets || []).map((budget) => [budget.id, budget]));
    container.querySelectorAll('[data-budget-expand]').forEach((button) => {
      button.addEventListener('click', () => toggleBudgetExpand(button.dataset.budgetExpand));
    });
    container.querySelectorAll('[data-budget-transaction]').forEach((button) => {
      button.addEventListener('click', () => editTransaction(button.dataset.budgetTransaction));
    });
    container.querySelectorAll('[data-unbudgeted-create-cat]').forEach((button) => {
      button.addEventListener('click', () => editBudgetInline('', button.dataset.unbudgetedCreateCat, Number(button.dataset.unbudgetedSuggested) || 0));
    });
    container.querySelectorAll('[data-budget-action]').forEach((button) => {
      button.addEventListener('click', () => {
        const budget = budgetsById.get(button.dataset.budgetId);
        if (!budget) return;
        if (button.dataset.budgetAction === 'edit') editBudgetInline(budget.id, budget.kategori, Number(budget.jumlah) || 0);
        else if (button.dataset.budgetAction === 'delete') deleteBudget(budget.id, budget.kategori);
      });
    });
  }

  async function reviewReminderAction(schedule = false) {
    const card = document.getElementById('cashReview');
    if (!card) return;
    const button = card.querySelector('#reviewReminder');
    const status = card.querySelector('#reviewReminderStatus');
    const native = root.Capacitor;
    if (!button || native?.getPlatform?.() !== 'android' || !native.isPluginAvailable?.('LocalNotifications') ||
        !native.Plugins?.LocalNotifications) return;
    const notifications = native.Plugins.LocalNotifications;
    const showStatus = key => {
      status.dataset.i18n = key;
      status.textContent = t(key);
    };
    if (status.dataset.i18n) showStatus(status.dataset.i18n);
    button.hidden = false;
    button.textContent = t('review.device_reminder_tomorrow_7_pm');
    const id = root.MK_LOCAL_NOTIFICATIONS && root.MK_LOCAL_NOTIFICATIONS.reviewReminderId;
    if (schedule && id && !button.disabled) {
      button.disabled = true;
      try {
        const pending = await notifications.getPending();
        const exists = pending.notifications.some(n => n.id === id);
        if (exists) {
          await notifications.cancel({ notifications: [{ id }] });
          showStatus('review.reminder_cancelled');
        } else {
          const permission = await notifications.requestPermissions();
          if (permission.display !== 'granted') {
            showStatus('review.notifications_are_disabled');
            return;
          }
          const at = new Date();
          at.setDate(at.getDate() + 1);
          at.setHours(19, 0, 0, 0);
          await notifications.schedule({ notifications: [{ id, title:'MyKeuGuech',
            body:t('review.time_to_review_your_records'), schedule:{ at } }] });
          showStatus('review.scheduled_tap_again_to_cancel');
        }
      } catch (_) {
        showStatus('review.check_notification_settings');
      } finally {
        button.disabled = false;
      }
    }
  }

  function renderCashReview() {
    const card = document.getElementById('cashReview');
    if (!card || !card.querySelector) return;
    const title = card.querySelector('[data-i18n="review.monthly_review"]');
    const result = card.querySelector('[role="status"]');
    const select = card.querySelector('select');
    const controls = card.querySelector('label');
    title.textContent = t('review.monthly_review');
    controls.querySelector('span').textContent = t('review.cut_the_largest_category_by');
    const draw = () => {
      controls.hidden = true;
      result.replaceChildren();
      if (!card.open) return;
      const line = (text, bold) => {
        const p = document.createElement('p');
        if (bold) p.className = 'text-base font-bold text-brand dark:text-brand-ink';
        p.textContent = text;
        result.appendChild(p);
      };
      if (root.hideNominal) return line(t('review.amounts_hidden'));
      if (!root.isDataReady) return line(t('review.loading'));
      try {
        const core = root.FinanceAnalysisCore;
        const key = ['review', root.__mkAuthUserId, DB.currentPeriod, DB.payrollDay].join('|');
        const totals = root.mkAgg?.get(key, () => core.reviewTotals(DB));
        const r = core.reviewCashFlow(DB, select.value, totals);
        if (!r.count) return line(t('review.no_idr_cash_flow_this_period'));
        const money = n => formatRupiah(n).replace(',00', '');
        const metrics = document.createElement('div');
        metrics.className = 'grid grid-cols-2 gap-3 tabular-nums';
        const metric = (label, value) => {
          const cell = document.createElement('div');
          cell.className = 'min-w-0 rounded-xl p-3 bg-slate-50 dark:bg-slate-800 text-xs';
          cell.textContent = label;
          const amount = document.createElement('strong');
          amount.className = 'block mt-1 text-base';
          amount.textContent = value;
          cell.appendChild(amount);
          metrics.appendChild(cell);
        };
        metric(t('review.net_cash_flow'), money(r.surplus));
        metric(t('review.savings_score'), r.score === null ? '—' : r.score + '/100');
        result.appendChild(metrics);
        line(t(r.score === null ? 'review.score_needs_income' : 'review.score_threshold'));
        // Q-28 (G7): satu kunci berplaceholder per kalimat; nama dari
        // pengguna disisipkan lewat fungsi (tanpa pola $ di replace).
        const fill = (key, vars) => t(key).replace(/\{(\w+)\}/g,
          (whole, name) => (Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole));
        if (r.rise) line(fill('review.largest_increase', { name: r.rise.name, amount: money(r.rise.delta) }));
        if (r.largest) {
          controls.hidden = false;
          line(fill('review.save', { name: r.largest.name, amount: money(r.largest.value), saving: money(r.saving) }), true);
        }
        if (r.months) line(fill(r.months === 1 ? 'review.goal_month_one' : 'review.goal_months', { goal: r.goal, months: r.months }));
        else if (r.goal) line(t('review.goal_needs_surplus'));
      } catch (err) {
        result.textContent = t('review.retry_hint');
        try {
          const reporter = root.__mkClientErrorReporter;
          if (reporter && typeof reporter.capture === 'function') {
            reporter.capture('error', (err && err.message) || 'renderCashReview failed', err && err.stack, 'ui-budget.js#renderCashReview', null, null);
          }
        } catch (_) { /* pelapor tidak boleh memecah panel */ }
      }
    };
    reviewReminderAction();
    // toggle tidak merambat. Fungsi bernama yang sama terdaftar satu kali.
    card.addEventListener('toggle', renderCashReview);
    draw();
  }

  function renderBudgeting() {
    const container = document.getElementById('budgetList');
    const formKategori = document.getElementById('budgetKategori');
    const monthLabel = document.getElementById('budgetMonthLabel');
    if (!container) return;

    const period = DB.currentPeriod;
    if (monthLabel) monthLabel.innerText = '(' + getPeriodLabel(period, DB.payrollDay) + ')';
    renderBudgetAnalysis(period);
    renderCashReview();
    // v3.29: ringkasan Amplop Ramadan (modul malas; proxy di
    // lazy-modules.js hanya memuatnya bila ada budget amplop).
    if (typeof root.renderAmplopRamadanSummary === 'function') {
      try { root.renderAmplopRamadanSummary(); } catch (e) { console.error('renderAmplopRamadanSummary err:', e); }
    }

    if (formKategori) {
      const currentKey = normalizeBudgetCatKey(formKategori.value);
      const pengeluaran = DB.categories.pengeluaran || [];
      const matchedVal = pengeluaran.find((c) => normalizeBudgetCatKey(c) === currentKey) || '';
      renderSelectOptions(formKategori, pengeluaran, '— ' + t('budget.kategori') + ' —', matchedVal);
      // QA defect 5: isi kolom jumlah dari budget tersimpan saat
      // kategori BERUBAH (aksi eksplisit pengguna). Elemen select
      // tidak dibuat ulang — hanya opsinya — jadi listener + flag
      // ini bertahan di semua render ulang.
      if (!formKategori.dataset.mkBudgetPrefillBound) {
        formKategori.dataset.mkBudgetPrefillBound = '1';
        formKategori.addEventListener('change', fillBudgetAmountForCategory);
      }
      // Saat render, isi hanya bila kolom masih kosong — JANGAN
      // menimpa angka yang sedang diketik pengguna (render ulang
      // bisa terjadi kapan saja, mis. setelah sinkronisasi).
      const formJumlah = document.getElementById('budgetJumlah');
      if (formJumlah && !String(formJumlah.value || '').trim()) fillBudgetAmountForCategory();
    }

    // Tambal lag 2: agregat periode ter-cache per versi data —
    // budget periode, tx periode, realisasi per kategori, tx
    // tergrup per kategori, dan tx di luar budget dihitung
    // sekali; render ulang (expand/collapse, buka tab kotor
    // sesudah prewarm idle) tinggal menggambar.
    const computeBudgetPeriod = () => {
      const budgets = (DB.budgets || []).filter((b) => String(b.bulan).slice(0, 7) === period);
      const txs = (DB.transactions || []).filter((tx) => isInPeriod(tx.tanggal, period));
      const actualByCat = {};
      const txsByCat = new Map();
      txs.forEach((tx) => {
        if (tx.tipe !== 'Pengeluaran' || isDebtBudgetTx(tx) || !isIdrBudgetTx(tx)) return;
        const key = normalizeBudgetCatKey(tx.kategori);
        actualByCat[key] = (actualByCat[key] || 0) + (Number(tx.nominal) || 0);
        if (!txsByCat.has(key)) txsByCat.set(key, []);
        txsByCat.get(key).push(tx);
      });
      txsByCat.forEach((list) => list.sort((a, b) => String(b.tanggal).localeCompare(String(a.tanggal))));
      const budgetedKeys = new Set(budgets.map((b) => normalizeBudgetCatKey(b.kategori)).filter(Boolean));
      const unbudgetedTxs = txs
        .filter((tx) => tx.tipe === 'Pengeluaran' && !isDebtBudgetTx(tx) && isIdrBudgetTx(tx) && !budgetedKeys.has(normalizeBudgetCatKey(tx.kategori)))
        .sort((a, b) => String(b.tanggal).localeCompare(String(a.tanggal)));
      return { budgets, txs, actualByCat, txsByCat, unbudgetedTxs };
    };
    const budgetAgg = root.mkAgg
      ? root.mkAgg.get('budgetPeriod|' + period + '|' + (Number(DB.payrollDay) || 1), computeBudgetPeriod)
      : computeBudgetPeriod();
    // Salinan dangkal: sort di bawah tidak boleh mengubah urutan
    // array ter-cache untuk render berikutnya.
    const budgets = budgetAgg.budgets.slice();
    const { txs, actualByCat, txsByCat, unbudgetedTxs } = budgetAgg;
    const unbudgetedHtml = buildUnbudgetedSectionHtml(unbudgetedTxs);

    if (budgets.length === 0) {
      const emptyHtml = `
        <div class="p-8 text-center">
          <i class="ph ph-piggy-bank text-5xl text-slate-300 dark:text-slate-600 mb-3"></i>
          <p class="text-sm text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('budget.empty'))}</p>
        </div>`;
      renderHtml(container, unbudgetedHtml ? `<div class="divide-y divide-slate-100 dark:divide-slate-800">${emptyHtml}${unbudgetedHtml}</div>` : emptyHtml);
      bindBudgetListEvents(container, budgets);
      return;
    }

    const rollovers = (root.mkAgg && typeof FinanceAnalysis !== 'undefined' && typeof FinanceAnalysis.computeBudgetRollovers === 'function') ? root.mkAgg.rollovers(period)
      : ((typeof FinanceAnalysis !== 'undefined' && typeof FinanceAnalysis.computeBudgetRollovers === 'function')
        ? FinanceAnalysis.computeBudgetRollovers(DB.budgets, DB.transactions, period, DB.payrollDay)
        : { byCategoryKey: new Map() });
    budgets.sort((a, b) => String(a.kategori).localeCompare(String(b.kategori)));
    renderHtml(container, '<div class="divide-y divide-slate-100 dark:divide-slate-800">' +
      budgets.map((b) => buildBudgetItemHtml(b, actualByCat, txs, rollovers.byCategoryKey.get(normalizeBudgetCatKey(b.kategori)), txsByCat.get(normalizeBudgetCatKey(b.kategori)) || [])).join('') +
      unbudgetedHtml + '</div>');
    bindBudgetListEvents(container, budgets);
    if (typeof root !== 'undefined' && root.mkMotion) {
      root.mkMotion.fillBars(container);
      root.mkMotion.staggerIn(container, ':scope > div > *');
    }
  }

  // FASE A2 (saran 8): ringkasan budget bulan ini untuk strip dashboard.
  // TIDAK ada hitungan baru — memakai ulang summarizePeriod yang sama
  // dengan layar Budgeting + getBudgetStatusInfo yang sama (ambang
  // aman <80%, mendekati 80–100%, over >100%). Bila tidak ada budget
  // bulan ini, hasBudget false dan strip tidak ditampilkan sama sekali
  // (jangan tampilkan "0%").
  // P4/U15 (16 Des 2026): persen strip adalah TERPAKAI S.D. SEKARANG
  // (actualTotal/budgetTotal), bukan proyeksi — dulu label EN-nya
  // "Budget is safe" dan statusnya hanya dari persen terpakai,
  // sehingga strip bisa bilang aman padahal kartu proyeksi
  // Budgeting (burn rate -> akhir siklus) sudah berisiko over.
  // Sekarang strip memakai definisi proyeksi yang SAMA dengan kartu
  // Budgeting (computeCycleForecast via mkAgg.forecast): persen
  // utama tetap terpakai s.d. sekarang (berlabel begitu ID+EN),
  // status/warna mengikuti yang terburuk antara terpakai dan
  // proyeksi, dan persen proyeksi ditampilkan berlabel
  // "proyeksi akhir siklus" / "projected by cycle end".
  function computeBudgetStripInfo(period) {
    if (typeof FinanceAnalysis === 'undefined' || typeof FinanceAnalysis.summarizePeriod !== 'function') {
      return { hasBudget: false };
    }
    const summary = root.mkAgg ? root.mkAgg.summary(period)
      : FinanceAnalysis.summarizePeriod(DB.budgets, DB.transactions, period, DB.payrollDay);
    const budgetedRows = summary.rows.filter((r) => Number(r.plan) > 0);
    if (!budgetedRows.length || !(summary.budgetTotal > 0)) return { hasBudget: false };
    const pct = (summary.actualTotal / summary.budgetTotal) * 100;
    const nearCount = budgetedRows.filter((r) => r.percent !== null && r.percent >= 80 && r.percent <= 100).length;
    const overCount = budgetedRows.filter((r) => r.percent !== null && r.percent > 100).length;
    const usedStatus = pct > 100 ? 'over' : (pct >= 80 ? 'warning' : 'safe');
    let projectedPct = null;
    let projectedStatus = null;
    try {
      const todayStr = (typeof localToday === 'function') ? localToday() : '';
      const fc = todayStr
        ? (root.mkAgg ? root.mkAgg.forecast(period, todayStr)
          : (typeof FinanceAnalysis.computeCycleForecast === 'function'
            ? FinanceAnalysis.computeCycleForecast(DB.transactions, DB.budgets, period, DB.payrollDay, todayStr)
            : null))
        : null;
      if (fc && fc.isCurrentCycle && summary.budgetTotal > 0
        && ['safe', 'warning', 'over'].includes(fc.status)) {
        projectedPct = (fc.projectedExpense / summary.budgetTotal) * 100;
        projectedStatus = fc.status;
      }
    } catch (_) { projectedPct = null; projectedStatus = null; }
    const rank = { safe: 0, warning: 1, over: 2 };
    const overall = (projectedStatus && rank[projectedStatus] > rank[usedStatus])
      ? projectedStatus : usedStatus;
    // Warna/teks status mengikuti status keseluruhan; ambang
    // getBudgetStatusInfo dipetakan dari status, bukan persen
    // terpakai saja (proyeksi warning memakai ambang 85% forecast).
    const status = getBudgetStatusInfo(overall === 'over' ? 101 : overall === 'warning' ? 85 : pct);
    return {
      hasBudget: true,
      pct,
      projectedPct,
      projectedStatus,
      usedStatus,
      nearCount,
      overCount,
      status: overall,
      statusText: status.text,
      statusTextClass: status.textClass,
      progressClass: status.progressClass
    };
  }

  Object.assign(root, { previewBudgetSpend, renderCashReview, reviewReminderAction, saveBudget, deleteBudget, copyBudgetFromLastMonth, editBudgetInline, toggleBudgetExpand, renderBudgetAnalysis, renderBudgeting, getBudgetStatusInfo, computeBudgetStripInfo, fillBudgetAmountForCategory });
})(typeof window !== 'undefined' ? window : globalThis);
