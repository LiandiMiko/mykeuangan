// @depends-on: error-messages.js, ui-state.js
/* global DB, FinanceAnalysis, Swal, callServer, refreshFromServer, formatRupiah, escapeHtmlJS, renderHtml, getSwalClass, showActionError, localToday, walletOptions, t, toUserErrorMessage */
/* ============================================================
   FEATURES — DUE RECURRING BILLS BANNER & BATCH RECORD
   ============================================================ */
(function (root) {
  'use strict';

  const AUTO_POST_KEY = 'mk_auto_post_recurring';
  let lastAutoBatch = '';
  let autoPostInFlight = false;

  function renderCashflowRunwayStrip() {
    const strip = document.getElementById('cashflowRunwayStrip');
    if (!strip || !root.isDataReady || typeof FinanceAnalysis === 'undefined' || typeof FinanceAnalysis.computeCashflowRunway !== 'function') {
      if (strip) { strip.classList.add('hide'); strip.textContent = ''; }
      return;
    }
    const todayStr = localToday();
    // Tambal lag 2: runway ter-cache, flows dibagi dashboard.
    const rw = root.mkAgg ? root.mkAgg.runway(todayStr)
      : FinanceAnalysis.computeCashflowRunway(DB, DB.currentPeriod, DB.payrollDay, todayStr);
    const toneCls = rw.status === 'deficit'
      ? 'border-rose-200 dark:border-rose-800/70 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
      : (rw.status === 'caution'
        ? 'border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
        : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 mk-card-surface');
    const fmt = (n) => formatRupiah(n).replace(',00', '');
    // Tema Mission Control (DESIGN-SPEC §3.3): fuel gauge 12 segmen
    // memakai --mc-fuel (0–12) + [data-mc-runway] untuk warna isi.
    // Nilai bulan + status diambil dari computeFinancialHealthRatios
    // yang SUDAH ADA (dipakai halaman AI; ambang 3/6 bln sama dengan
    // spec) — tanpa logika/ambang baru. Bila rasio tidak tersedia
    // (atau gagal hitung), gauge kosong (fuel 0, status info) dan
    // strip tetap tampil seperti biasa.
    let mcFuel = 0;
    let mcRunway = 'info';
    try {
      if (typeof FinanceAnalysis !== 'undefined' && typeof FinanceAnalysis.computeFinancialHealthRatios === 'function') {
        const ratios = FinanceAnalysis.computeFinancialHealthRatios(DB, DB.currentPeriod, DB.payrollDay);
        if (ratios && typeof ratios.emergencyRunwayMonths === 'number' && Number.isFinite(ratios.emergencyRunwayMonths)) {
          mcFuel = Math.max(0, Math.min(12, Math.round(ratios.emergencyRunwayMonths)));
        }
        if (ratios && typeof ratios.runwayStatus === 'string' && ['info', 'excellent', 'good', 'warning'].includes(ratios.runwayStatus)) {
          mcRunway = ratios.runwayStatus;
        }
      }
    } catch (_) { /* gauge tetap kosong — strip tidak gagal */ }
    strip.classList.remove('hide');
    renderHtml(strip, `
      <div class="rounded-2xl sm:rounded-3xl border ${toneCls} px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5" style="--mc-fuel: ${mcFuel}" data-mc-runway="${mcRunway}">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="w-9 h-9 rounded-xl bg-brand/10 text-brand dark:text-brand-ink flex items-center justify-center shrink-0">
            <i class="ph ph-gauge text-lg" aria-hidden="true"></i>
          </span>
          <div class="min-w-0">
            <p class="text-xs font-extrabold truncate">Cashflow Runway · Sisa ${rw.daysLeftInCycle} hari siklus ini</p>
            <p class="text-xs opacity-85 truncate tabular-nums">Proyeksi akhir siklus ${fmt(rw.projectedEndCash)}${rw.upcomingCount ? ` (termasuk ${rw.upcomingCount} jadwal rutin mendatang)` : ''}${rw.referenceWalletName ? ` · Acuan: ${escapeHtmlJS(rw.referenceWalletName)}` : ''}</p>
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0 self-end sm:self-center">
          <span class="px-3 py-1 rounded-full bg-brand/10 text-brand dark:text-brand-ink text-xs font-black tabular-nums">Runway aman: ${fmt(rw.safeDailyBudget)}/hari (termasuk hari ini)</span>
        </div>
      </div>`);
  }

  function checkAndRenderDueRecurringBanner() {
    renderCashflowRunwayStrip();
    const banner = document.getElementById('recurringDueBanner');
    if (!banner) return;
    if (!root.isDataReady || typeof FinanceAnalysis === 'undefined' || typeof FinanceAnalysis.getDueRecurringBills !== 'function') {
      banner.classList.add('hide');
      banner.textContent = '';
      return;
    }

    const todayStr = recurringToday();
    const due = FinanceAnalysis.getDueRecurringBills(DB.recurring || [], DB.transactions || [], todayStr, DB.currentPeriod, DB.payrollDay);
    if (!due || due.count === 0) {
      banner.classList.add('hide');
      banner.textContent = '';
      return;
    }
    if (typeof root.syncNativeBillReminders === 'function') root.syncNativeBillReminders(due.dueBills);
    const autoOn = localStorage.getItem(AUTO_POST_KEY) === '1';

    banner.classList.remove('hide');
    const previewChips = due.dueBills.slice(0, 3).map((b) => {
      const isInc = b.tipe === 'Pemasukan';
      const color = isInc ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/20' : 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/20';
      return `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-bold tabular-nums ${color}">${escapeHtmlJS(b.kategori)}: ${isInc ? '+' : '-'}${formatRupiah(b.nominal).replace(',00', '')}</span>`;
    }).join('');
    const moreText = due.dueBills.length > 3 ? `<span class="text-xs text-amber-800 dark:text-amber-300 font-semibold">+${due.dueBills.length - 3} lainnya</span>` : '';

    renderHtml(banner, `
      <div class="rounded-3xl border border-amber-200 dark:border-amber-500/30 bg-gradient-to-r from-amber-50 to-orange-50 dark:from-amber-950/40 dark:to-orange-950/30 p-4 sm:p-5 shadow-sm">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div class="flex items-start gap-3">
            <div class="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
              <i class="ph-bold ph-calendar-check text-xl" aria-hidden="true"></i>
            </div>
            <div>
              <div class="flex items-center gap-2">
                <h3 class="text-sm font-extrabold text-slate-800 dark:text-white">${due.count} <span data-i18n="dash.recurring_due">${escapeHtmlJS(t('dash.recurring_due'))}</span></h3>
                <span class="px-2 py-0.5 rounded-full text-xs font-black uppercase tracking-wider bg-amber-200 dark:bg-amber-500/30 text-amber-900 dark:text-amber-300">Siap Catat</span>
              </div>
              <p class="text-xs text-slate-700 dark:text-slate-300 mt-1 tabular-nums">${dueTotalsText(due)} pada siklus ini dan belum tercatat.</p>
              <div class="flex flex-wrap items-center gap-1.5 mt-2.5">${previewChips}${moreText}</div>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2 shrink-0 self-end sm:self-center">
            <button type="button" data-action="toggleAutoPostRecurring" class="min-h-11 px-3 py-2 rounded-2xl border ${autoOn ? 'bg-amber-100 dark:bg-amber-900/40 border-amber-400 text-amber-900 dark:text-amber-200' : 'bg-white/80 dark:bg-slate-800 border-amber-200 dark:border-amber-700 text-slate-600 dark:text-slate-300'} text-xs font-bold transition-colors">
              Auto-Catat: ${autoOn ? 'ON' : 'OFF'}
            </button>
            <button type="button" data-action="batchRecordRecurring" class="min-h-11 px-4 py-2.5 rounded-2xl bg-amber-700 hover:bg-amber-800 text-white font-extrabold text-xs flex items-center gap-2 shadow-md shadow-amber-600/20 transition-colors">
              <i class="ph-bold ph-lightning" aria-hidden="true"></i>
              <span data-i18n="dash.batch_record">Catat Semua Sekaligus</span>
            </button>
          </div>
        </div>
      </div>`);
    maybeAutoPostDueRecurring();
  }

  // Total masuk dan keluar dipisah: menjumlahkan gaji + tagihan jadi
  // satu "total tagihan" menyesatkan.
  function dueTotals(due) {
    let totalIn = 0; let totalOut = 0;
    (due.dueBills || []).forEach((b) => {
      if (b.tipe === 'Pemasukan') totalIn += Number(b.nominal) || 0;
      else totalOut += Number(b.nominal) || 0;
    });
    return { totalIn, totalOut };
  }
  function dueTotalsText(due) {
    const { totalIn, totalOut } = dueTotals(due);
    const fmt = (n) => formatRupiah(n).replace(',00', '');
    const parts = [];
    if (totalOut > 0) parts.push(`Keluar: <strong>${fmt(totalOut)}</strong>`);
    if (totalIn > 0) parts.push(`Masuk: <strong>${fmt(totalIn)}</strong>`);
    return parts.join(' · ') || `Total: <strong>${fmt(0)}</strong>`;
  }

  function resolveDefaultRecurringWalletId() {
    const ws = DB.wallets || [];
    const primary = String(DB.primaryBankWalletId || '').trim();
    const idr = ws.filter((w) => String(w.currency || 'IDR').toUpperCase() === 'IDR');
    if (primary && idr.some((w) => String(w.id) === primary)) return primary;
    return (idr[0] && idr[0].id) || '';
  }

  function recurringToday() {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  }

  async function postRecurringBillsBatch(bills, targetWalletId, todayStr) {
    const result = { created: 0, skipped: 0, failed: 0, refreshPending: false, walletBlocked: 0 };
    const transactions = new Map();
    const blockedRules = new Set();
    let lastPayload = {};
    for (const bill of bills) {
      if (blockedRules.has(bill.id)) { result.skipped++; continue; }
      try {
        const outcome = await callServer('api_postRecurringOccurrence', bill.id, bill.dueDate, todayStr, targetWalletId);
        if (outcome.transaction?.id) transactions.set(outcome.transaction.id, outcome.transaction);
        if (outcome.recurringRefreshPending) result.refreshPending = true;
        if (outcome.created) result.created++;
        else {
          result.skipped++;
          if (outcome.recurringPostStatus === 'no_idr_wallet' || outcome.recurringPostStatus === 'foreign_wallet_rejected') result.walletBlocked++;
        }
        Object.assign(lastPayload, outcome);
      } catch (error) {
        blockedRules.add(bill.id);
        result.failed++;
        result.firstError ||= error;
      }
    }
    delete lastPayload.transaction;
    if (transactions.size) lastPayload.addedTransactions = Array.from(transactions.values());
    if (Object.keys(lastPayload).length) {
      try { await refreshFromServer(lastPayload); }
      catch (_) { result.refreshPending = true; }
    }
    return result;
  }

  function toggleAutoPostRecurring() {
    const next = localStorage.getItem(AUTO_POST_KEY) !== '1';
    localStorage.setItem(AUTO_POST_KEY, next ? '1' : '0');
    checkAndRenderDueRecurringBanner();
    Swal.fire({
      icon: next ? 'success' : 'info',
      title: next ? 'Auto-Catat Tagihan Rutin Aktif' : 'Auto-Catat Tagihan Rutin Dimatikan',
      text: next ? 'Tagihan rutin jatuh tempo akan otomatis dicatat saat online.' : 'Tagihan rutin menunggu konfirmasi manual.',
      timer: 1600,
      showConfirmButton: false,
      customClass: { popup: getSwalClass() }
    });
  }

  async function maybeAutoPostDueRecurring() {
    if (autoPostInFlight || !root.isDataReady || !navigator.onLine || localStorage.getItem(AUTO_POST_KEY) !== '1') return;
    if (typeof FinanceAnalysis === 'undefined' || typeof FinanceAnalysis.getDueRecurringBills !== 'function') return;
    const todayStr = recurringToday();
    // Automatic follow-up must not post a historical UI cycle just
    // because the user has navigated to it.
    const currentCycle = typeof root.cycleOfDate === 'function' ? root.cycleOfDate(todayStr) : todayStr.slice(0, 7);
    const due = FinanceAnalysis.getDueRecurringBills(DB.recurring || [], DB.transactions || [], todayStr, currentCycle, DB.payrollDay);
    const bills = (due?.dueBills || []).filter(bill =>
      bill.frequency !== 'monthly' || bill.dueDate.slice(0, 7) === todayStr.slice(0, 7));
    if (!bills.length) return;
    const key = JSON.stringify([todayStr, bills.map(b => [b.id, b.dueDate])]);
    if (key === lastAutoBatch) return;
    autoPostInFlight = true;
    const walletId = resolveDefaultRecurringWalletId();
    try {
      const result = await postRecurringBillsBatch(bills, walletId, todayStr);
      if (result.failed === 0 && !result.refreshPending) lastAutoBatch = key;
    } catch (_) { /* retry on later render; manual fallback remains */ }
    finally { autoPostInFlight = false; }
  }

  async function batchRecordRecurring() {
    if (!root.isDataReady || typeof FinanceAnalysis === 'undefined') return;
    const todayStr = recurringToday();
    const due = FinanceAnalysis.getDueRecurringBills(DB.recurring || [], DB.transactions || [], todayStr, DB.currentPeriod, DB.payrollDay);
    if (!due || due.count === 0) {
      Swal.fire({ icon: 'info', title: 'Semua Sudah Dicatat', text: 'Tidak ada tagihan rutin yang jatuh tempo untuk dicatat.', customClass: { popup: getSwalClass() } });
      return;
    }

    const itemsHtml = due.dueBills.map((b) => {
      const isInc = b.tipe === 'Pemasukan';
      return `<div class="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700 text-xs">
        <span class="font-bold text-slate-800 dark:text-white truncate" title="${escapeHtmlJS(b.kategori)}${b.keterangan ? ' · ' + escapeHtmlJS(b.keterangan) : ''}">${escapeHtmlJS(b.kategori)}${b.keterangan ? ' · ' + escapeHtmlJS(b.keterangan) : ''}</span>
        <span class="font-black tabular-nums ${isInc ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'} shrink-0">${isInc ? '+' : '-'}${formatRupiah(b.nominal).replace(',00', '')}</span>
      </div>`;
    }).join('');
    const defaultWalletId = resolveDefaultRecurringWalletId();
    const hasIdrWallet = (DB.wallets || []).some((w) => String(w.currency || 'IDR').toUpperCase() === 'IDR');
    if (!hasIdrWallet) {
      Swal.fire({ icon: 'warning', title: 'Belum Ada Dompet Rupiah', text: 'Jadwal rutin dicatat dalam Rupiah. Buat dompet IDR dulu; dompet valas tidak bisa menjadi tujuan pencatatan rutin.', customClass: { popup: getSwalClass() } });
      return;
    }
    const walletSelectHtml = (typeof walletOptions === 'function')
      ? `<div class="mt-3 text-left"><label for="batch-rec-wallet" class="block text-xs font-bold text-slate-500 dark:text-slate-400 mb-1">Dompet pencatatan (Rupiah)</label><select id="batch-rec-wallet" class="swal2-input" style="margin:0;width:100%">${walletOptions(defaultWalletId, false, { idrOnly: true })}</select></div>`
      : '';

    const res = await Swal.fire({
      title: 'Catat Semua Tagihan Jatuh Tempo?',
      html: `<p class="text-xs text-slate-600 dark:text-slate-300 mb-3 text-left tabular-nums">Terdapat <strong>${due.count} jadwal</strong> (${dueTotalsText(due)}) yang akan langsung dicatat sebagai transaksi hari ini (${todayStr}).</p><div class="space-y-1.5 max-h-52 overflow-y-auto text-left mb-2">${itemsHtml}</div>${walletSelectHtml}`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Ya, Catat Semua',
      cancelButtonText: t('btn.batal'),
      confirmButtonColor: '#d97706',
      customClass: { popup: getSwalClass() },
      preConfirm: () => ({ walletId: (document.getElementById('batch-rec-wallet') || {}).value || resolveDefaultRecurringWalletId() })
    });
    if (!res.isConfirmed) return;

    Swal.fire({ title: 'Mencatat Jadwal Rutin...', text: 'Menyimpan transaksi ke database', allowOutsideClick: false, didOpen: () => Swal.showLoading(), customClass: { popup: getSwalClass() } });
    try {
      const targetWalletId = (res.value && res.value.walletId) || resolveDefaultRecurringWalletId();
      const result = await postRecurringBillsBatch(due.dueBills, targetWalletId, todayStr);
      if (result.failed && !result.created && !result.skipped && result.firstError) throw result.firstError;
      const detail = `${result.created} dicatat, ${result.skipped} dilewati, ${result.failed} belum dapat dikonfirmasi.`
        + (result.walletBlocked ? ' Sebagian dilewati karena dompet tujuan bukan Rupiah/tidak ada dompet IDR.' : '')
        + (result.refreshPending ? ' Muat ulang untuk memperbarui tampilan.' : '');
      Swal.fire({ icon: result.failed ? 'warning' : 'success', title: 'Hasil Pencatatan Rutin', text: detail, customClass: { popup: getSwalClass() } });
    } catch (err) {
      if (typeof showActionError === 'function') showActionError(err);
      else Swal.fire({ icon: 'error', title: 'Gagal', text: (typeof toUserErrorMessage === 'function' ? toUserErrorMessage(err) : 'Terjadi kesalahan. Coba lagi.'), customClass: { popup: getSwalClass() } });
    }
  }

  Object.assign(root, { checkAndRenderDueRecurringBanner, batchRecordRecurring, toggleAutoPostRecurring, renderCashflowRunwayStrip, recurringToday });
})(typeof window !== 'undefined' ? window : globalThis);
