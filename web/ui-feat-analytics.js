// @depends-on: riwayat-log.js, ui-state.js, ui-dashboard.js
/* global DB, FinanceAnalysis, localToday, switchView, formatRupiah, formatTxMoney, escapeHtmlJS, renderHtml, renderSelectOptions, buildEmptyTxPlaceholder, isInPeriod, walletBalances, t, mkActionAttrs */
/* ============================================================
   FEATURES — HISTORI FILTER, FINANCIAL RATIOS, ALLOCATION & ANOMALIES
   ============================================================ */
(function (root) {
  'use strict';

  function isDebtRow(tx) {
    const core = root.FinanceAnalysisCore;
    if (core && typeof core.isDebtCategory === 'function') return core.isDebtCategory(tx && tx.kategori);
    return /^(utang|piutang)/i.test(String((tx && tx.kategori) || '').trim());
  }

  // Audit lag 23 Des 2026: pencarian histori tanpa debounce =
  // scan+render 100 baris per ketikan. Jalur input ditunda 180 ms;
  // pemanggil programatik tetap langsung filterHistoriView().
  let _historiSearchTimer = 0;
  function filterHistoriViewDebounced() {
    if (_historiSearchTimer) clearTimeout(_historiSearchTimer);
    _historiSearchTimer = setTimeout(() => { _historiSearchTimer = 0; filterHistoriView(); }, 180);
  }
  root.filterHistoriViewDebounced = filterHistoriViewDebounced;

  // v3.40 (Gelombang 4): filter tipe Histori. 'mutasi' = transfer
  // (mutasi antardompet, tarik tunai, bayar kartu, top-up investasi)
  // dari DB.transfers — tampil di kartu #historiTfCard sendiri, tidak
  // dicampur ke kolom Pemasukan/Pengeluaran.
  const HISTORI_TYPES = ['all', 'in', 'out', 'mutasi'];
  let historiType = 'all';
  function setHistoriTypeFilter(type) {
    historiType = HISTORI_TYPES.includes(type) ? type : 'all';
    if (root.mkMotion && typeof root.mkMotion.armUserMotion === 'function') root.mkMotion.armUserMotion();
    filterHistoriView();
  }

  function syncHistoriTypeUi(type, tfCount) {
    const chips = typeof document.querySelectorAll === 'function' ? document.querySelectorAll('[data-histori-type]') : [];
    Array.prototype.forEach.call(chips, (chip) => {
      if (chip && typeof chip.setAttribute === 'function') {
        chip.setAttribute('aria-pressed', chip.getAttribute('data-histori-type') === type ? 'true' : 'false');
      }
    });
    const badge = document.getElementById('historiTfCount');
    if (badge) {
      badge.textContent = tfCount > 0 ? String(tfCount) : '';
      if (badge.classList) badge.classList.toggle('hide', !(tfCount > 0));
    }
  }

  function filterHistoriView() {
    const listIn = document.getElementById('listViewIn');
    const listOut = document.getElementById('listViewOut');
    const listTf = document.getElementById('listViewTf');
    if (!listIn && !listOut && !listTf) return;

    const wSelect = document.getElementById('historiWalletFilter');
    if (wSelect) {
      const prev = wSelect.value;
      const ws = DB.wallets || [];
      renderSelectOptions(
        wSelect,
        ws.map((w) => ({ value: w.id, label: w.name })),
        t('lap.all_wallets'),
        prev && ws.some((w) => String(w.id) === String(prev)) ? prev : ''
      );
    }

    const q = ((document.getElementById('historiSearch') || {}).value || '').trim().toLowerCase();
    const wFilter = (wSelect && wSelect.value) || '';
    const type = historiType;
    const resetBtn = document.getElementById('historiResetFilterBtn');
    if (resetBtn) resetBtn.classList.toggle('hide', !(q || wFilter || type !== 'all'));
    const defaultWid = (DB.wallets && DB.wallets[0] && DB.wallets[0].id) || '';

    // Mode mutasi tidak menggambar kolom transaksi: lewati pindai+sort.
    const cycleTxs = type === 'mutasi' ? [] : (DB.transactions || [])
      .map((item, i) => Object.assign({}, item, { _idx: i }))
      .filter((tx) => isInPeriod(tx.tanggal, DB.currentPeriod))
      .filter((tx) => {
        if (isDebtRow(tx)) return false;
        if (wFilter && String(tx.walletId || defaultWid) !== String(wFilter)) return false;
        if (!q) return true;
        return String(tx.kategori || '').toLowerCase().includes(q) ||
          String(tx.keterangan || '').toLowerCase().includes(q) ||
          String(tx.tanggal || '').toLowerCase().includes(q);
      })
      .sort((a, b) => String(b.tanggal).localeCompare(String(a.tanggal)) || (b._idx - a._idx));

    // U25: filter aktif tapi tak ada hasil → jelaskan + tawarkan reset
    // (pola yang sama dengan laporan di ui-reports.js).
    const emptyFor = (tipe) => {
      if (typeof buildEmptyTxPlaceholder === 'function' && !q && !wFilter) return buildEmptyTxPlaceholder(tipe);
      if (q || wFilter) {
        // G8: hasil kosong di siklus ini -> lanjutkan pencarian yang
        // sama lintas tanggal di Laporan (RPC search_user_transactions).
        return `<div class="py-6 px-4 text-center">
          <p class="text-xs font-semibold text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('lap.no_results'))}</p>
          <div class="mt-3 flex flex-wrap items-center justify-center gap-2">
            <button type="button" data-action="openHistoriQueryInLaporan" class="min-h-11 px-3.5 py-2 rounded-xl bg-brand text-white text-xs font-bold hover:bg-brand-hover transition-colors inline-flex items-center gap-1.5">
              <i class="ph ph-magnifying-glass" aria-hidden="true"></i> ${escapeHtmlJS(t('histori.search_all_periods'))}
            </button>
            <button type="button" data-action="resetHistoriFilters" class="min-h-11 px-3.5 py-2 rounded-xl bg-brand/10 text-brand dark:text-brand-ink text-xs font-bold hover:bg-brand/20 transition-colors">
              ${escapeHtmlJS(t('filter.reset'))}
            </button>
          </div>
        </div>`;
      }
      return `<p class="text-center text-xs text-slate-500 dark:text-slate-400 p-4">${escapeHtmlJS(t('dash.kosong'))}</p>`;
    };

    // Sprint 1 UX (v3.20.34) Fase 1 — batas render awal 50 baris per
    // kolom + tombol "Tampilkan semua". Gelombang 2 v3.28: grup tanggal,
    // batas (flag __mkHistoriShowAll, direset tiap ganti periode), dan
    // tombolnya memakai helper ui-dashboard.js — dulu salinan kedua di
    // sini sementara renderDashboard ikut menggambar daftar yang sama.
    const grouped = (rows, colClass, allRows) => root.historiGroupedHtml(rows, colClass, allRows);
    const hLimit = root.historiLimitFor(DB.currentPeriod);
    const showAllBtn = (total) => root.historiShowAllButtonHtml(total);

    // Transfer siklus ini dengan filter dompet + cari yang sama.
    // Dihitung di semua mode supaya lencana jumlah di chip "Mutasi &
    // investasi" jujur walau kartunya sedang tersembunyi.
    const lib = root.mkRiwayatLog;
    const tfRows = lib ? lib.filterHistoriTransfers(DB.transfers || [], {
      inPeriod: (tanggal) => isInPeriod(tanggal, DB.currentPeriod),
      walletId: wFilter,
      query: q,
      wallets: DB.wallets || [],
      labelOf: (sub) => (typeof root.transferLabel === 'function' ? root.transferLabel(sub) : sub),
      investLabel: t('tf.to_investasi')
    }) : [];
    syncHistoriTypeUi(type, tfRows.length);

    // Kartu yang tampil per tipe. Satu kolom saja = kartu itu melebar
    // penuh di desktop (lg:col-span-2) supaya tidak setengah kosong.
    const showIn = type === 'all' || type === 'in';
    const showOut = type === 'all' || type === 'out';
    const showTf = type === 'mutasi' || (type === 'all' && tfRows.length > 0);
    const toggleCard = (id, show, wide) => {
      const card = document.getElementById(id);
      if (!card || !card.classList) return;
      card.classList.toggle('hide', !show);
      if (wide !== undefined) card.classList.toggle('lg:col-span-2', wide);
    };
    toggleCard('historiInCard', showIn, type === 'in');
    toggleCard('historiOutCard', showOut, type === 'out');
    toggleCard('historiTfCard', showTf);

    if (listIn && showIn) {
      const inRows = cycleTxs.filter((tx) => tx.tipe === 'Pemasukan');
      const shown = inRows.slice(0, hLimit);
      renderHtml(listIn, grouped(shown, 'text-emerald-700 dark:text-emerald-400', inRows) || emptyFor('Pemasukan'));
      if (inRows.length > shown.length) listIn.insertAdjacentHTML('beforeend', showAllBtn(inRows.length));
    }
    if (listOut && showOut) {
      const outRows = cycleTxs.filter((tx) => tx.tipe === 'Pengeluaran');
      const shown = outRows.slice(0, hLimit);
      renderHtml(listOut, grouped(shown, 'text-rose-600 dark:text-rose-400', outRows) || emptyFor('Pengeluaran'));
      if (outRows.length > shown.length) listOut.insertAdjacentHTML('beforeend', showAllBtn(outRows.length));
    }
    if (listTf && showTf) {
      const shown = tfRows.slice(0, hLimit);
      const html = typeof root.historiTransferGroupedHtml === 'function' ? root.historiTransferGroupedHtml(shown) : '';
      renderHtml(listTf, html || emptyTransferHtml(q || wFilter));
      if (tfRows.length > shown.length) listTf.insertAdjacentHTML('beforeend', showAllBtn(tfRows.length));
    }
    // Stagger baris (digerbangi arm aksi pengguna di ui-motion, jadi
    // gambar idle/tersembunyi tidak beranimasi).
    if (root.mkMotion) {
      if (showIn) root.mkMotion.staggerIn(listIn);
      if (showOut) root.mkMotion.staggerIn(listOut);
      if (showTf && listTf) root.mkMotion.staggerIn(listTf);
    }
    if (root.mkReceipt) { root.mkReceipt.hydrateThumbs(listIn); root.mkReceipt.hydrateThumbs(listOut); }
  }

  // Kosong di kartu Mutasi & Investasi: dengan filter aktif = tawarkan
  // reset (pola U25); tanpa filter = jelaskan + pintasan Transfer.
  function emptyTransferHtml(filtered) {
    if (filtered) {
      return `<div class="py-6 px-4 text-center">
        <p class="text-xs font-semibold text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('lap.no_results'))}</p>
        <button type="button" data-action="resetHistoriFilters" class="mt-3 min-h-11 px-3.5 py-2 rounded-xl bg-brand/10 text-brand dark:text-brand-ink text-xs font-bold hover:bg-brand/20 transition-colors">
          ${escapeHtmlJS(t('filter.reset'))}
        </button>
      </div>`;
    }
    return `<div class="mk-empty-state">
      <i class="ph ph-arrows-left-right text-3xl text-slate-300 dark:text-slate-600 mb-2 block" aria-hidden="true"></i>
      <p class="text-xs font-semibold text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('histori.tf_empty'))}</p>
      <button type="button" ${mkActionAttrs('openTransferModal', ['transfer'])} class="mt-1 min-h-11 px-4 py-2 rounded-xl bg-brand/10 text-brand dark:text-brand-ink text-xs font-bold hover:bg-brand/20 transition-colors">
        ${escapeHtmlJS(t('histori.tf_empty_cta'))}
      </button>
    </div>`;
  }

  function renderFinancialRatios() {
    const panel = document.getElementById('financialRatiosPanel');
    if (!panel || !root.isDataReady) return;
    const r = FinanceAnalysis.computeFinancialHealthRatios(DB, DB.currentPeriod, DB.payrollDay);
    const badgeColor = (s) => s === 'excellent'
      ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
      : s === 'good' ? 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300'
        : s === 'danger' ? 'bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300'
          : 'bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300';

    renderHtml(panel, `
      <div class="bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm">
        <div class="flex items-center justify-between gap-2 mb-2">
          <span class="text-xs font-bold text-slate-500 dark:text-slate-400">Dana Darurat (Runway)</span>
          <span class="px-2 py-0.5 rounded-full text-xs font-bold ${badgeColor(r.runwayStatus)}">${r.emergencyRunwayMonths !== null ? (r.emergencyRunwayMonths >= 6 ? 'Aman 6+ bln' : r.emergencyRunwayMonths >= 3 ? 'Cukup' : 'Perlu ditambah') : 'Info'}</span>
        </div>
        <p class="text-2xl font-black text-slate-900 dark:text-white">${r.emergencyRunwayMonths !== null ? (r.emergencyRunwayMonths + ' bln') : '—'}</p>
        <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">Kas likuid ${formatRupiah(r.liquidCash).replace(',00', '')} / rata-rata keluar ${formatRupiah(r.avgMonthlyExpense).replace(',00', '')}</p>
      </div>
      <div class="bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm">
        <div class="flex items-center justify-between gap-2 mb-2">
          <span class="text-xs font-bold text-slate-500 dark:text-slate-400">Savings Rate Siklus Ini</span>
          <span class="px-2 py-0.5 rounded-full text-xs font-bold ${badgeColor(r.savingsStatus)}">${r.savingsRatePct >= 20 ? 'Ideal ≥20%' : r.savingsRatePct >= 10 ? 'Baik' : 'Rendah'}</span>
        </div>
        <p class="text-2xl font-black ${r.savingsRatePct >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">${r.savingsRatePct}%</p>
        <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">Porsi pemasukan yang tersisa setelah pengeluaran</p>
      </div>
      <div class="bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm">
        <div class="flex items-center justify-between gap-2 mb-2">
          <span class="text-xs font-bold text-slate-500 dark:text-slate-400">Rasio Utang vs Aset</span>
          <span class="px-2 py-0.5 rounded-full text-xs font-bold ${badgeColor(r.debtStatus)}">${r.debtToAssetPct === 0 ? 'Bebas Utang' : r.debtToAssetPct <= 30 ? 'Sehat ≤30%' : 'Tinggi >30%'}</span>
        </div>
        <p class="text-2xl font-black text-slate-900 dark:text-white">${r.debtToAssetPct}%</p>
        <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">Utang ${formatRupiah(r.utangTotal).replace(',00', '')} dari aset kotor ${formatRupiah(r.grossAssets).replace(',00', '')}</p>
      </div>`);
  }

  function renderAssetAllocation() {
    const panel = document.getElementById('assetAllocationPanel');
    if (!panel || !root.isDataReady) return;
    if (typeof FinanceAnalysis === 'undefined' || typeof FinanceAnalysis.computeAssetAllocation !== 'function') return;

    const wb = typeof walletBalances === 'function' ? walletBalances() : null;
    const alloc = FinanceAnalysis.computeAssetAllocation({
      wallets: DB.wallets || [],
      assets: DB.assets || [],
      transactions: DB.transactions || [],
      transfers: DB.transfers || [],
      walletBalances: wb
    });

    if (!alloc.total || alloc.total <= 0) {
      renderHtml(panel, `<div class="bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm text-center"><p class="text-xs font-semibold text-slate-500 dark:text-slate-400">Belum ada saldo dompet atau nilai aset untuk menghitung alokasi portofolio.</p></div>`);
      return;
    }

    const score = alloc.diversificationScore;
    const divLabel = score >= 3 ? 'Terdiversifikasi Baik' : score === 2 ? 'Cukup Terdiversifikasi' : 'Terkonsentrasi';
    const divBadgeClass = score >= 3
      ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
      : score === 2 ? 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300'
        : 'bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300';

    /* Tema Pixel 8-bit (v3.20.32): segmen alokasi memakai palet Game Boy
      (helper terpusat di ui-feat-charts.js) — hanya presentasi, data,
      urutan, dan persentase tidak berubah. Pemetaan per kunci (bukan
      per indeks hasil filter) supaya warna segmen di bar dan di legenda
      selalu sama walau segmen bernilai 0 disaring dari bar. Dijaga
      typeof karena render ini bisa jalan sebelum modul grafik termuat. */
    const pxAllocIdx = { cash: 0, emas: 1, crypto: 2, usd: 3, other: 0 };
    let pxAllocPalette = null;
    if (typeof root.pixelChartColors === 'function' &&
        typeof document !== 'undefined' && document.documentElement &&
        document.documentElement.classList.contains('theme-pixel')) {
      pxAllocPalette = root.pixelChartColors().palette;
    }
    /* Tema grafik per tema (v3.20.54, revisi PR #66): segmen alokasi
      memakai palet tema aktif lewat chartThemePalette() — Ramp
      monokrom+lime; generik tetap s.color
      bawaan, Pixel tetap Game Boy di atas. Dijaga typeof karena
      render ini bisa jalan sebelum modul grafik termuat. */
    let themeAllocPalette = null;
    if (typeof root.chartThemePalette === 'function') {
      const pal = root.chartThemePalette();
      if (pal && pal.allocation) themeAllocPalette = pal.allocation;
    }
    const allocColor = (s) => themeAllocPalette ? (themeAllocPalette[s.key] || s.color)
      : pxAllocPalette
      ? pxAllocPalette[(pxAllocIdx[s.key] || 0) % pxAllocPalette.length]
      : s.color;

    const barsHtml = alloc.segments.filter((s) => s.amount > 0)
      .map((s) => `<div style="width:${Math.max(2, s.sharePct)}%;background-color:${allocColor(s)};" title="${escapeHtmlJS(s.label)}: ${s.sharePct}%" class="h-full"></div>`)
      .join('');
    const legendHtml = alloc.segments.map((s) => `
      <div class="rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800 p-3 min-w-0">
        <div class="flex items-center justify-between gap-1.5 mb-1">
          <span class="flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300 truncate" title="${escapeHtmlJS(s.label)}">
            <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color:${allocColor(s)};"></span>
            <span class="truncate" title="${escapeHtmlJS(s.label)}">${escapeHtmlJS(s.label)}</span>
          </span>
          <span class="text-xs font-black tabular-nums text-slate-800 dark:text-white shrink-0">${s.sharePct}%</span>
        </div>
        <p class="text-xs font-extrabold tabular-nums text-slate-900 dark:text-white truncate" title="${formatRupiah(s.amount).replace(',00', '')}">${formatRupiah(s.amount).replace(',00', '')}</p>
      </div>`).join('');

    const titleText = typeof t === 'function' ? t('aset.allocation_title') : 'Alokasi & Diversifikasi Portofolio';
    const titleLead = typeof t === 'function' ? t('aset.allocation_title_lead') : 'Alokasi';
    const titleRest = typeof t === 'function' ? t('aset.allocation_title_rest') : '& Diversifikasi Portofolio';
    renderHtml(panel, `
      <div class="bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 class="font-bold text-sm text-slate-800 dark:text-white flex items-center gap-2">
              <i class="ph ph-chart-pie-slice text-brand dark:text-brand-ink" aria-hidden="true"></i>
              <span class="mk-tt-lead">${escapeHtmlJS(titleLead)}</span> <span class="mk-tt-rest">${escapeHtmlJS(titleRest)}</span>
            </h3>
            <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Total portofolio bruto: <strong class="tabular-nums text-slate-700 dark:text-slate-200">${formatRupiah(alloc.total).replace(',00', '')}</strong></p>
          </div>
          <span class="px-2.5 py-1 rounded-full text-xs font-bold tabular-nums ${divBadgeClass}">${divLabel} (${score}/5 kelas)</span>
        </div>
        <div class="h-3.5 w-full rounded-full overflow-hidden bg-slate-100 dark:bg-slate-800 flex gap-0.5 mb-4" role="img" aria-label="Diagram alokasi portofolio">${barsHtml}</div>
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">${legendHtml}</div>
      </div>`);
  }

  function renderBudgetAnomalyBanner() {
    if (!root.isDataReady || typeof FinanceAnalysis === 'undefined' || typeof FinanceAnalysis.detectSpendingAnomalies !== 'function') return;
    let banner = document.getElementById('budgetAnomalyBanner');
    if (!banner) {
      const insightsEl = document.getElementById('budgetInsights');
      if (!insightsEl || !insightsEl.parentNode) return;
      banner = document.createElement('div');
      banner.id = 'budgetAnomalyBanner';
      banner.className = 'mb-4';
      insightsEl.insertAdjacentElement('afterend', banner);
    }

    const info = FinanceAnalysis.detectSpendingAnomalies(DB.transactions || [], DB.recurring || [], DB.currentPeriod, DB.payrollDay);
    const isFixedHigh = info.fixedCostRatioPct > 50;
    const fixedBadgeClass = info.fixedExpenseTotal === 0
      ? 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-300'
      : isFixedHigh ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300' : 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300';
    const fixedStatusText = info.fixedExpenseTotal === 0 ? 'Belum ada tagihan rutin' : (isFixedHigh ? 'Perlu perhatian (>50%)' : 'Sehat (≤50%)');
    const fixedBasisLabel = info.fixedCostBasis === 'income' ? 'dari pemasukan siklus' : (info.fixedCostBasis === 'expense' ? 'dari pengeluaran siklus' : 'belum ada arus kas');
    const anomalyBadge = info.anomalies.length
      ? `<span class="px-2 py-0.5 rounded-full text-xs font-bold bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300">${info.anomalies.length} Lonjakan Terdeteksi</span>`
      : `<span class="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300">Pengeluaran Stabil</span>`;
    const anomalyBody = info.anomalies.length
      ? `<ul class="mt-2 space-y-1.5">${info.anomalies.map((tx) => `
          <li class="flex items-center justify-between gap-2 text-xs">
            <span class="truncate text-slate-700 dark:text-slate-200" title="${escapeHtmlJS(tx.kategori)}${tx.keterangan ? ' · ' + escapeHtmlJS(tx.keterangan) : ''} (${escapeHtmlJS(tx.tanggal)})"><strong>${escapeHtmlJS(tx.kategori)}</strong>${tx.keterangan ? ' · ' + escapeHtmlJS(tx.keterangan) : ''} <span class="text-xs text-slate-500 dark:text-slate-400">(${escapeHtmlJS(tx.tanggal)})</span></span>
            <span class="shrink-0 font-bold text-rose-600 dark:text-rose-400">${(typeof formatTxMoney === 'function' ? formatTxMoney(tx) : formatRupiah(tx.nominal))} · ${tx.multipleOfAvg}x rata2</span>
          </li>`).join('')}</ul>`
      : `<p class="mt-2 text-xs text-slate-500 dark:text-slate-400">${info.expenseCount > 0 ? `Rata-rata transaksi keluar ${formatRupiah(info.avgExpenseTx).replace(',00', '')}. Tidak ada lonjakan ekstrem siklus ini.` : 'Belum ada transaksi pengeluaran untuk dianalisis pada siklus ini.'}</p>`;

    renderHtml(banner, `
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        <article class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div class="flex items-center justify-between gap-2"><h4 class="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Beban Biaya Rutin (Fixed Cost)</h4><span class="px-2 py-0.5 rounded-full text-xs font-bold ${fixedBadgeClass}">${fixedStatusText}</span></div>
          <div class="mt-2 flex items-baseline gap-2"><span class="text-xl font-black text-slate-900 dark:text-white">${info.fixedCostRatioPct}%</span><span class="text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(fixedBasisLabel)}</span></div>
          <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">Total jadwal rutin keluar aktif: <strong>${formatRupiah(info.fixedExpenseTotal).replace(',00', '')}</strong> / siklus</p>
        </article>
        <article class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div class="flex items-center justify-between gap-2"><h4 class="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Deteksi Lonjakan Pengeluaran</h4>${anomalyBadge}</div>
          ${anomalyBody}
        </article>
      </div>`);
  }

  function toggleSplitBillFields() {
    const chk = document.getElementById('tr_split_enable');
    const fields = document.getElementById('tr_split_fields');
    if (fields) fields.classList.toggle('hide', !(chk && chk.checked));
    // Split Bill dan Reimburse tidak boleh aktif bersamaan.
    if (chk && chk.checked) {
      const reimburseChk = document.getElementById('tr_reimburse_enable');
      if (reimburseChk) reimburseChk.checked = false;
      document.getElementById('tr_reimburse_fields')?.classList.add('hide');
    }
  }

  function resetHistoriFilters() {
    const s = document.getElementById('historiSearch');
    const w = document.getElementById('historiWalletFilter');
    if (s) s.value = '';
    if (w) w.value = '';
    historiType = 'all';
    filterHistoriView();
  }

  // G8: rentang "semua periode" untuk Laporan — transaksi tertua
  // s.d. yang terbaru (atau hari ini bila lebih akhir). Laporan
  // mewajibkan tanggal awal/akhir valid, jadi tidak dikosongkan.
  function historiAllPeriodsRange(transactions, todayStr) {
    const today = /^\d{4}-\d{2}-\d{2}$/.test(String(todayStr || '')) ? String(todayStr) : '';
    let start = '';
    let end = today;
    (transactions || []).forEach((tx) => {
      const d = String((tx && tx.tanggal) || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      if (!start || d < start) start = d;
      if (!end || d > end) end = d;
    });
    if (!start) start = end ? end.slice(0, 4) + '-01-01' : '2000-01-01';
    return { start, end: end || start };
  }

  async function openHistoriQueryInLaporan() {
    const q = ((document.getElementById('historiSearch') || {}).value || '').trim();
    const walletId = (document.getElementById('historiWalletFilter') || {}).value || '';
    const today = typeof localToday === 'function' ? localToday() : '';
    const range = historiAllPeriodsRange(DB.transactions || [], today);
    if (typeof switchView === 'function') switchView('laporan');
    // Laporan menggambar rentang siklus saat pertama dibuka; isi
    // filter SESUDAH modul + render pertamanya selesai.
    const ready = root.mkLazy && typeof root.mkLazy.ensureView === 'function'
      ? root.mkLazy.ensureView('laporan') : Promise.resolve();
    try { await ready; } catch (_) { return; }
    await new Promise((resolve) => setTimeout(resolve, 0));
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    set('lapSearch', q);
    set('lapStart', range.start);
    set('lapEnd', range.end);
    const walletSel = document.getElementById('lapWallet');
    if (walletSel) walletSel.value = walletId;
    const details = document.getElementById('lapFilterDetails');
    if (details) details.open = true;
    if (typeof root.bindReportControls === 'function') root.bindReportControls();
    if (typeof root.loadReportPage === 'function') root.loadReportPage();
  }

  // G8: kartu "Langkah berikutnya" (ui-feat-onboarding.js, lazy).
  // Gerbang murah di sini (modul eager) supaya modulnya hanya dimuat
  // untuk pengguna yang pernah melihat kartu "Mulai di sini", sesudah
  // kartu itu selesai/hilang, dan selama belum ditutup/selesai semua.
  function readStartCardStateLite() {
    try {
      const raw = root.localStorage ? root.localStorage.getItem('mk_start_card_v1') : null;
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) { return {}; }
  }
  function nextStepsCardMayShow() {
    if (!root.isDataReady || root.__mkDemoMode) return false;
    const st = readStartCardStateLite();
    if (st.seen !== true || st.dismissed === true || st.nextDismissed === true || st.nextComplete === true) return false;
    const gates = root.mkLazy && root.mkLazy.__gates;
    if (gates && typeof gates.startCardMayShow === 'function' && gates.startCardMayShow()) return false;
    return true;
  }
  function renderNextStepsCardEntry() {
    const card = document.getElementById('nextStepsCard');
    if (!card) return undefined;
    if (!nextStepsCardMayShow()) {
      card.classList.add('hide');
      return undefined;
    }
    const real = root.renderNextStepsCard;
    if (typeof real === 'function') return real();
    if (!root.mkLazy || typeof root.mkLazy.ensureModules !== 'function') return undefined;
    return root.mkLazy.ensureModules(['ui-feat-onboarding.js']).then(() => {
      if (typeof root.renderNextStepsCard === 'function') return root.renderNextStepsCard();
      return undefined;
    }).catch((e) => { console.error('nextSteps (lazy) err:', e); });
  }
  if (root.mkLazyRender && typeof root.mkLazyRender.register === 'function') {
    root.mkLazyRender.register('dashboard', 'renderNextStepsCard', renderNextStepsCardEntry);
  }

  Object.assign(root, { historiAllPeriodsRange, openHistoriQueryInLaporan, renderNextStepsCardEntry, filterHistoriView, resetHistoriFilters, setHistoriTypeFilter, renderFinancialRatios, renderAssetAllocation, renderBudgetAnomalyBanner, toggleSplitBillFields });
})(typeof window !== 'undefined' ? window : globalThis);
