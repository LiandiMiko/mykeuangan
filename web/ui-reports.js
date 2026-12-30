// @depends-on: ui-state.js
/* global DB, laporanState, TransactionImport, Swal, callServer, refreshFromServer, formatRupiah, formatTxMoney, escapeHtmlJS, escapeAttrJS, renderHtml, renderSelectOptions, getSwalClass, showActionError, getPeriodRange, walletName, walletOptions, getAutoCategoryRules, updateReportBulkBar, t, mkActionAttrs */
/* ============================================================
   REPORTS, PAGINATION, FILTERS & CSV IMPORT
   ============================================================ */
(function (root) {
  'use strict';

  function renderReportWallets() {
    const select = document.getElementById('lapWallet');
    if (!select) return;
    const current = select.value;
    const wallets = DB.wallets || [];
    renderSelectOptions(
      select,
      wallets.map((w) => ({ value: w.id, label: w.name })),
      t('lap.all_wallets'),
      wallets.some((w) => w.id === current) ? current : ''
    );
  }

  function renderReportCategories() {
    const select = document.getElementById('lapCategory');
    if (!select) return;
    const current = select.value;
    const byKey = new Map();
    const register = (raw) => {
      const clean = String(raw || '').trim();
      if (!clean) return;
      const key = clean.toLocaleLowerCase();
      if (!byKey.has(key)) byKey.set(key, clean);
    };
    (DB.categories.pemasukan || []).forEach(register);
    (DB.categories.pengeluaran || []).forEach(register);
    (DB.transactions || []).forEach((transaction) => register(transaction && transaction.kategori));
    const categories = Array.from(byKey.values()).sort((left, right) => left.localeCompare(right));
    const curKey = String(current || '').trim().toLocaleLowerCase();
    const selected = categories.find((c) => c.toLocaleLowerCase() === curKey) || '';
    renderSelectOptions(select, categories, t('lap.all_categories'), selected);
  }

  function buildReportDesktopRow(r) {
    const isM = r.tipe === 'Pemasukan';
    const badgeColor = isM
      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400'
      : 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-400';
    const textColor = isM ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400';
    const idAttr = escapeAttrJS(r.id);
    const idHtml = escapeHtmlJS(r.id);

    return `
      <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
        <td class="px-4 py-4"><input type="checkbox" class="lap-row-check w-4 h-4 rounded accent-brand" value="${idHtml}" data-action="syncReportRowCheck" data-args='["$value","$checked"]' data-action-on="change" data-fallback-action="updateReportBulkBar" aria-label="Pilih transaksi"></td>
        <td class="px-6 py-4 whitespace-nowrap tabular-nums">${escapeHtmlJS(r.tanggal)}</td>
        <td class="px-6 py-4"><span class="px-2 py-1 rounded-md text-xs font-bold ${badgeColor}">${escapeHtmlJS(r.tipe)}</span></td>
        <td class="px-6 py-4 font-bold text-slate-800 dark:text-white">${escapeHtmlJS(r.kategori)}</td>
        <td class="px-6 py-4 text-xs font-semibold text-slate-600 dark:text-slate-400 whitespace-nowrap">${escapeHtmlJS(walletName(r.walletId))}</td>
        <td class="px-6 py-4">${escapeHtmlJS(r.keterangan || '-')}</td>
        <td class="px-6 py-4 text-right font-bold whitespace-nowrap tabular-nums ${textColor}">${isM ? '+' : '-'} ${(typeof formatTxMoney === 'function' ? formatTxMoney(r) : formatRupiah(r.nominal))}</td>
        <td class="px-6 py-4 text-center">
          <button type="button" ${mkActionAttrs('duplicateTransaction', [r.id])} aria-label="${escapeHtmlJS(t('tx.duplicate'))}" title="${escapeHtmlJS(t('tx.duplicate'))}" class="w-11 h-11 text-slate-600 dark:text-slate-300 hover:text-slate-800 dark:hover:text-white"><i class="ph ph-copy text-lg" aria-hidden="true"></i></button>
          <button type="button" ${mkActionAttrs('editTransaction', [r.id])} aria-label="${escapeHtmlJS(t('lap.edit'))}" class="w-11 h-11 text-blue-700 dark:text-blue-400 hover:text-blue-800"><i class="ph ph-pencil text-lg" aria-hidden="true"></i></button>
          <button type="button" ${mkActionAttrs('deleteTransaction', [r.id])} aria-label="${escapeHtmlJS(t('lap.delete'))}" class="w-11 h-11 text-rose-600 dark:text-rose-400 hover:text-rose-700"><i class="ph ph-trash text-lg" aria-hidden="true"></i></button>
        </td>
      </tr>`;
  }

  function buildReportMobileCard(r) {
    const isM = r.tipe === 'Pemasukan';
    const badgeColor = isM
      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
      : 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300';
    const textColor = isM ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400';
    const wLabel = walletName(r.walletId);
    const idAttr = escapeAttrJS(r.id);
    const idHtml = escapeHtmlJS(r.id);

    return `
      <div class="p-4 flex items-start gap-3">
        <input type="checkbox" class="lap-row-check-mobile mt-1 w-4 h-4 rounded accent-brand shrink-0" value="${idHtml}" data-action="syncReportRowCheck" data-args='["$value","$checked"]' data-action-on="change" aria-label="Pilih transaksi">
        <div class="min-w-0 flex-1">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <p class="font-bold text-sm text-slate-800 dark:text-white truncate" title="${escapeHtmlJS(r.kategori)}">${escapeHtmlJS(r.kategori)}</p>
              <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">${escapeHtmlJS(r.tanggal)}${wLabel ? ' · ' + escapeHtmlJS(wLabel) : ''}</p>
            </div>
            <div class="text-right shrink-0">
              <p class="text-sm font-black tabular-nums ${textColor}">${isM ? '+' : '-'}${(typeof formatTxMoney === 'function' ? formatTxMoney(r) : formatRupiah(r.nominal))}</p>
              <span class="inline-block mt-0.5 px-1.5 py-0.5 rounded text-xs font-bold ${badgeColor}">${escapeHtmlJS(r.tipe)}</span>
            </div>
          </div>
          <div class="flex items-center justify-between gap-2 mt-2">
            <p class="text-xs text-slate-500 dark:text-slate-400 truncate" title="${escapeHtmlJS(r.keterangan || '-')}">${escapeHtmlJS(r.keterangan || '-')}</p>
            <div class="flex items-center gap-2 shrink-0">
              <button type="button" ${mkActionAttrs('duplicateTransaction', [r.id])} aria-label="${escapeHtmlJS(t('tx.duplicate'))}" title="${escapeHtmlJS(t('tx.duplicate'))}" class="w-11 h-11 rounded-xl bg-slate-200/80 dark:bg-slate-700/60 text-slate-700 dark:text-slate-200 flex items-center justify-center"><i class="ph ph-copy text-base" aria-hidden="true"></i></button>
              <button type="button" ${mkActionAttrs('editTransaction', [r.id])} aria-label="${escapeHtmlJS(t('lap.edit'))}" class="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 text-blue-700 dark:text-blue-400 flex items-center justify-center"><i class="ph ph-pencil text-base" aria-hidden="true"></i></button>
              <button type="button" ${mkActionAttrs('deleteTransaction', [r.id])} aria-label="${escapeHtmlJS(t('lap.delete'))}" class="w-11 h-11 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center"><i class="ph ph-trash text-base" aria-hidden="true"></i></button>
            </div>
          </div>
        </div>
      </div>`;
  }

  function renderReportRows(txs) {
    const tbody = document.getElementById('table-laporan');
    const mobileList = document.getElementById('list-laporan-mobile');
    if (!tbody) return;
    const selectAllEl = document.getElementById('lapSelectAll');
    const selectAllMobEl = document.getElementById('lapSelectAllMobile');
    if (selectAllEl) selectAllEl.checked = false;
    if (selectAllMobEl) selectAllMobEl.checked = false;

    if (!txs.length) {
      renderHtml(tbody, `<tr><td colspan="8" class="px-8 py-16 text-center text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('lap.no_results'))}</td></tr>`);
      if (mobileList) renderHtml(mobileList, `<div class="p-8 text-center text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('lap.no_results'))}</div>`);
      if (typeof updateReportBulkBar === 'function') updateReportBulkBar();
      return;
    }

    renderHtml(tbody, txs.map(buildReportDesktopRow).join(''));
    if (mobileList) renderHtml(mobileList, txs.map(buildReportMobileCard).join(''));
    if (typeof updateReportBulkBar === 'function') updateReportBulkBar();
  }

  async function loadReportPage() {
    const tbody = document.getElementById('table-laporan');
    const mobileList = document.getElementById('list-laporan-mobile');
    if (!tbody) return;

    const readVal = (id) => (document.getElementById(id) || {}).value || '';
    const filters = {
      start: readVal('lapStart'),
      end: readVal('lapEnd'),
      search: readVal('lapSearch').trim(),
      type: readVal('lapType'),
      category: readVal('lapCategory'),
      walletId: readVal('lapWallet'),
      offset: laporanState.page * laporanState.pageSize,
      limit: laporanState.pageSize
    };
    const key = JSON.stringify(filters);
    updateReportFilterSummary(filters);
    const resetBtn = document.getElementById('lapResetFilterBtn');
    if (resetBtn) {
      const defRange = getPeriodRange(DB.currentPeriod, DB.payrollDay);
      const hasCustom = Boolean(filters.search || filters.type || filters.category || filters.walletId ||
        (filters.start && filters.start !== defRange.start) || (filters.end && filters.end !== defRange.end));
      resetBtn.classList.toggle('hide', !hasCustom);
    }
    if (!laporanState.dirty && laporanState.queryKey === key) return;
    const requestId = ++laporanState.requestId;
    laporanState.queryKey = key;
    laporanState.dirty = false;

    const status = document.getElementById('lapStatus');
    const pageStatus = document.getElementById('lapPageStatus');
    const previous = document.getElementById('lapPrev');
    const next = document.getElementById('lapNext');
    if (status) status.textContent = t('lap.loading');
    if (pageStatus) pageStatus.textContent = '';
    if (previous) previous.disabled = true;
    if (next) next.disabled = true;
    renderHtml(tbody, `<tr><td colspan="8" class="px-8 py-16 text-center text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('lap.loading'))}</td></tr>`);
    if (mobileList) renderHtml(mobileList, `<div class="p-8 text-center text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('lap.loading'))}</div>`);

    try {
      const result = await callServer('api_searchTransactions', filters);
      if (requestId !== laporanState.requestId) return;
      laporanState.rows = result.transactions || [];
      laporanState.total = Number(result.totalCount) || 0;
      if (status) status.textContent = '';
      renderReportRows(laporanState.rows);
      const first = laporanState.total ? filters.offset + 1 : 0;
      const last = Math.min(filters.offset + laporanState.rows.length, laporanState.total);
      if (pageStatus) pageStatus.textContent = `${t('lap.page_range')} ${first}–${last} ${t('lap.of')} ${laporanState.total}`;
      if (previous) previous.disabled = laporanState.page === 0;
      if (next) next.disabled = (laporanState.page + 1) * laporanState.pageSize >= laporanState.total;
    } catch (error) {
      if (requestId !== laporanState.requestId) return;
      laporanState.dirty = true;
      if (status) status.textContent = toUserErrorMessage(error);
      const errBtn = `<button type="button" data-action="retryReportLoad" class="min-h-[44px] px-4 rounded-xl bg-brand text-white font-semibold">${escapeHtmlJS(t('lap.retry'))}</button>`;
      renderHtml(tbody, `<tr><td colspan="8" class="px-8 py-12 text-center"><p class="text-rose-600 dark:text-rose-400 mb-3">${escapeHtmlJS(t('lap.load_error'))}</p>${errBtn}</td></tr>`);
      if (mobileList) renderHtml(mobileList, `<div class="p-8 text-center"><p class="text-xs text-rose-600 dark:text-rose-400 mb-3">${escapeHtmlJS(t('lap.load_error'))}</p>${errBtn}</div>`);
    }
  }

  // Audit tampilan 27 Des 2026: di HP panel filter (±560px) dimulai
  // terlipat; ringkasannya menyebut rentang tanggal + jumlah filter
  // lain yang aktif, jadi isinya tetap terbaca tanpa membuka panel.
  function updateReportFilterSummary(filters) {
    const el = document.getElementById('lapFilterSummary');
    if (!el) return;
    const fmt = (iso) => (iso && typeof formatTanggalLokal === 'function' ? formatTanggalLokal(iso) : (iso || '…'));
    const extra = ['search', 'type', 'category', 'walletId'].filter((k) => filters[k]).length;
    let text = `${fmt(filters.start)} – ${fmt(filters.end)}`;
    if (extra) text += ` · ${extra} ${t('lap.filter_active')}`;
    el.textContent = text;
  }

  function collapseReportFilterOnPhone() {
    const details = document.getElementById('lapFilterDetails');
    if (!details || details.dataset.mkInitCollapsed === 'true') return;
    details.dataset.mkInitCollapsed = 'true';
    if (typeof root.matchMedia === 'function' && root.matchMedia('(max-width: 639.98px)').matches) {
      details.open = false;
    }
  }

  function renderLaporan() {
    collapseReportFilterOnPhone();
    const start = document.getElementById('lapStart');
    const end = document.getElementById('lapEnd');
    if (laporanState.period !== DB.currentPeriod) {
      const range = getPeriodRange(DB.currentPeriod, DB.payrollDay);
      if (start) start.value = range.start;
      if (end) end.value = range.end;
      laporanState.period = DB.currentPeriod;
      laporanState.dirty = true;
      laporanState.page = 0;
    }
    renderReportCategories();
    renderReportWallets();
    loadReportPage();
  }

  function bindReportControls() {
    const search = document.getElementById('lapSearch');
    if (!search || search.dataset.bound === 'true') return;
    search.dataset.bound = 'true';
    const reload = () => {
      laporanState.page = 0;
      laporanState.dirty = true;
      loadReportPage();
    };
    search.addEventListener('input', () => {
      root.clearTimeout(laporanState.searchTimer);
      laporanState.searchTimer = root.setTimeout(reload, 250);
    });
    ['lapStart', 'lapEnd', 'lapType', 'lapCategory', 'lapWallet'].forEach((id) => {
      const control = document.getElementById(id);
      if (control) control.addEventListener('change', reload);
    });
    const previous = document.getElementById('lapPrev');
    const next = document.getElementById('lapNext');
    if (previous) previous.addEventListener('click', () => {
      if (laporanState.page > 0) { laporanState.page -= 1; laporanState.dirty = true; loadReportPage(); }
    });
    if (next) next.addEventListener('click', () => {
      if ((laporanState.page + 1) * laporanState.pageSize < laporanState.total) { laporanState.page += 1; laporanState.dirty = true; loadReportPage(); }
    });

    const importButton = document.getElementById('lapImportBtn');
    const input = document.getElementById('lapCsvInput');
    if (importButton && input) {
      // Tetap panggil input.click() sinkron dalam gesture klik pengguna agar
      // tidak diblokir iOS Safari / WebView, lalu pilih dompet sebelum parse.
      importButton.addEventListener('click', () => {
        if (!(DB.wallets || []).length) {
          showActionError(new Error(t('lap.import_no_wallet')));
          return;
        }
        input.click();
      });
      input.addEventListener('change', async () => {
        const file = input.files && input.files[0];
        input.value = '';
        if (!file) return;
        const importChoice = await promptImportWallet();
        if (!importChoice || !importChoice.walletId) return;
        pendingImportWalletId = importChoice.walletId;
        await importTransactionsCsv(file, importChoice.walletId, importChoice.decimalSeparator);
        pendingImportWalletId = '';
      });
    }
  }

  function retryReportLoad() {
    laporanState.dirty = true;
    loadReportPage();
  }

  function resetReportFilters() {
    const range = getPeriodRange(DB.currentPeriod, DB.payrollDay);
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    set('lapSearch', '');
    set('lapStart', range.start);
    set('lapEnd', range.end);
    set('lapType', '');
    set('lapCategory', '');
    set('lapWallet', '');
    laporanState.page = 0;
    laporanState.dirty = true;
    loadReportPage();
  }

  function downloadTransactionTemplate() {
    // U31: template berisi 2 baris contoh yang lolos validasi parser untuk
    // akun baru (kategori + dompet bawaan onboarding: Gaji, Makanan &
    // Minuman, BCA (m-banking), Cash). Tanggal YYYY-MM-DD, nominal angka
    // tanpa titik ribuan.
    const content = 'tanggal,tipe,kategori,nominal,keterangan,dompet\r\n'
      + '2026-11-28,Pemasukan,Gaji,5000000,Gaji November,BCA (m-banking)\r\n'
      + '2026-11-27,Pengeluaran,Makanan & Minuman,75000,Makan siang,Cash\r\n';
    const filename = 'template-transaksi-mykeuguech.csv';
    if (typeof root.saveOrShareFile === 'function') {
      root.saveOrShareFile(content, filename, 'text/csv;charset=utf-8');
      return;
    }
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  // Gelombang 7c Item 4 — pemilih dompet tujuan impor CSV.
  // Dompet tujuan yang dipilih di sini disimpan di
  // pendingImportWalletId sampai file dipilih, lalu diteruskan ke
  // importTransactionsCsv → parseTransactionCsv (options.targetWalletId).
  // Default terpilih = dompet utama bank bila valid, bila tidak
  // dompet pertama (perilaku lama). Opsi memakai format yang sudah
  // ada di tempat lain (walletOptions: nama + jenis + saldo berjalan).
  let pendingImportWalletId = '';

  function resolveImportWalletDefault() {
    if (typeof TransactionImport !== 'undefined' && TransactionImport
      && typeof TransactionImport.resolveDefaultImportWalletId === 'function') {
      return TransactionImport.resolveDefaultImportWalletId(DB.wallets, DB.primaryBankWalletId);
    }
    const idr = (DB.wallets || []).filter((w) => String(w.currency || 'IDR').toUpperCase() === 'IDR');
    const primary = String(DB.primaryBankWalletId || '');
    if (primary && idr.some((w) => w.id === primary && String(w.kind || '') === 'bank')) return primary;
    return (idr[0] && idr[0].id) || '';
  }

  async function promptImportWallet() {
    const idrWallets = (DB.wallets || []).filter((w) => String(w.currency || 'IDR').toUpperCase() === 'IDR');
    if (!idrWallets.length) {
      showActionError(new Error(t('lap.import_no_idr_wallet')));
      return null;
    }
    const defaultId = resolveImportWalletDefault();
    const optionsHtml = typeof walletOptions === 'function'
      ? walletOptions(defaultId, true, { idrOnly: true })
      : idrWallets.map((w) => `<option value="${escapeAttrJS(w.id)}" ${w.id === defaultId ? 'selected' : ''}>${escapeHtmlJS(w.name)}</option>`).join('');
    const confirmation = await Swal.fire({
      icon: 'question',
      title: t('lap.import_wallet_title'),
      html: `
        <div class="text-left text-sm space-y-2">
          <p class="text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('lap.import_wallet_hint'))}</p>
          <div>
            <label for="csvImportWalletSelect" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">${escapeHtmlJS(t('lap.import_wallet'))}</label>
            <select id="csvImportWalletSelect" class="swal2-input" style="margin:0;width:100%">${optionsHtml}</select>
          </div>
          <div>
            <label for="csvImportDecimalSelect" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">${escapeHtmlJS(t('lap.import_decimal'))}</label>
            <select id="csvImportDecimalSelect" class="swal2-input" style="margin:0;width:100%">
              <option value="auto">${escapeHtmlJS(t('lap.import_decimal_auto'))}</option>
              <option value="comma">${escapeHtmlJS(t('lap.import_decimal_comma'))}</option>
              <option value="dot">${escapeHtmlJS(t('lap.import_decimal_dot'))}</option>
            </select>
            <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">${escapeHtmlJS(t('lap.import_decimal_hint'))}</p>
          </div>
        </div>`,
      showCancelButton: true,
      confirmButtonText: t('lap.import'),
      cancelButtonText: t('btn.batal'),
      // Saldo dompet tampil di pilihan: ditutup saat app terkunci.
      customClass: { popup: (getSwalClass() + ' mk-sensitive-swal').trim() },
      preConfirm: () => {
        const el = document.getElementById('csvImportWalletSelect');
        const value = el ? String(el.value || '').trim() : '';
        if (!value) { Swal.showValidationMessage(t('lap.import_no_wallet')); return false; }
        const decEl = document.getElementById('csvImportDecimalSelect');
        const decimalSeparator = decEl && ['comma', 'dot'].includes(decEl.value) ? decEl.value : 'auto';
        return { walletId: value, decimalSeparator };
      }
    });
    return confirmation.isConfirmed && confirmation.value ? confirmation.value : null;
  }

  async function importTransactionsCsv(file, selectedWalletId, decimalSeparator) {
    // Gelombang 1: parser CSV (transaction-import.js) modul lazy.
    if (typeof TransactionImport === 'undefined' && typeof window !== 'undefined' && window.mkLazy) {
      await window.mkLazy.ensureModules(['transaction-import.js']);
    }
    if (file.size > 2 * 1024 * 1024) {
      showActionError(new Error(t('lap.import_limit')));
      return;
    }
    try {
      const text = await file.text();
      // Wave 3.5 / S34: batas 500 baris DATA ditegakkan di dalam parser
      // (parseTransactionCsv) — bukan di sini. Hitungan lama di sini memakai
      // semua baris termasuk preamble/header sehingga file yang sah
      // (15 preamble + 500 data) tertolak; error parser sudah menyebut
      // batasnya dan ditampilkan lewat catch di bawah.
      const importOptions = {
        autoCategoryRules: typeof getAutoCategoryRules === 'function' ? getAutoCategoryRules() : [],
        categories: DB.categories,
        // Gelombang 7c Item 4: dompet tujuan pilihan pengguna (dari
        // pemilih sebelum file dipilih) + dompet utama sebagai
        // rujukan default bila pilihan tidak ada/tidak valid.
        // Parser memvalidasi pilihan dan fallback dengan pesan.
        targetWalletId: selectedWalletId || '',
        primaryBankWalletId: DB.primaryBankWalletId || '',
        // C5: format angka pilihan pengguna (auto/koma/titik).
        decimalSeparator: ['comma', 'dot'].includes(decimalSeparator) ? decimalSeparator : 'auto'
      };
      const result = TransactionImport.parseTransactionCsv(text, DB.transactions, DB.wallets, importOptions);
      // Langkah 3 Catat Cepat: pratinjau impor menandai baris yang
      // kena aturan (pengguna / bawaan + kata kuncinya) dan kategori
      // tiap baris valid BISA diubah sebelum Simpan — tidak ada
      // baris yang tercatat diam-diam dengan kategori tebakan.
      const validRows = result.rows.filter((item) => !item.errors.length && !item.duplicate);
      const catOptionsFor = (item) => {
        const list = item.transaction.tipe === 'Pemasukan'
          ? (DB.categories?.pemasukan || []) : (DB.categories?.pengeluaran || []);
        const opts = list.includes(item.transaction.kategori)
          ? list : [item.transaction.kategori, ...list];
        return opts.map((c) => `<option value="${escapeHtmlJS(c)}" ${c === item.transaction.kategori ? 'selected' : ''}>${escapeHtmlJS(c)}</option>`).join('');
      };
      const preview = validRows.map((item, idx) => {
        // Nominal pecahan (mis. 2,50) ditampilkan dengan sennya —
        // formatRupiah membulatkan ke rupiah penuh (Rp 3) dan itu
        // mengaburkan justru hal yang pratinjau ini buktikan.
        const parsedText = !Number.isFinite(item.transaction.nominal) ? '-'
          : (Number.isInteger(item.transaction.nominal) || root.hideNominal)
            ? (typeof formatTxMoney === 'function' ? formatTxMoney(item.transaction) : formatRupiah(item.transaction.nominal))
            : 'Rp ' + Number(item.transaction.nominal).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        // C5: tampilkan nominal mentah dari file -> hasil baca,
        // supaya "1,500" yang dibaca Rp 1.500 (atau Rp 1,50)
        // terlihat sebelum simpan, bukan sesudahnya.
        // D1: nominal mentah ikut disamarkan saat mode sembunyikan nominal.
        const rawText = root.hideNominal ? '••••••' : item.amountRaw;
        const amountText = item.amountRaw
          ? `${rawText} ${t('lap.import_amount_read_as')} ${parsedText}${item.amountAmbiguous ? ' ⚠️' : ''}`
          : parsedText;
        const rowText = `${item.transaction.tanggal} · ${amountText} · ${item.transaction.keterangan || ''}`;
        const marker = item.ruleInfo && item.ruleInfo.source
          ? `<span class="block text-brand dark:text-brand-ink font-semibold">${escapeHtmlJS(
            typeof root.ruleMarkerText === 'function'
              ? root.ruleMarkerText(item.ruleInfo)
              : `${item.ruleInfo.matchedKeyword} → ${item.ruleInfo.kategori}`)}${item.ruleInfo.walletFromRule ? ` · ${escapeHtmlJS(walletName(item.transaction.walletId))}` : ''}</span>`
          : '';
        return `<li class="py-1.5 border-b border-slate-100 dark:border-slate-800">
          <span class="block"><strong>${t('lap.csv_line')} ${item.line}:</strong> ${escapeHtmlJS(rowText)}</span>
          ${marker}
          <label class="sr-only" for="importCat-${idx}">${escapeHtmlJS(t('lap.import_row_category'))} ${item.line}</label>
          <select id="importCat-${idx}" data-import-cat="${idx}" class="swal2-select min-h-11" style="margin:4px 0 0;width:100%">${catOptionsFor(item)}</select>
        </li>`;
      }).join('');
      const invalidRows = result.rows.filter((item) => item.errors.length)
        .map((item) => `<li class="py-1"><strong>${t('lap.csv_line')} ${item.line}:</strong> ${escapeHtmlJS(item.errors.join(' '))}</li>`).join('');
      const walletLine = result.targetWalletId
        ? `<p>${escapeHtmlJS(t('lap.import_wallet'))}: <strong>${escapeHtmlJS(walletName(result.targetWalletId))}</strong></p>`
        : '';
      const walletNote = result.walletFallback
        ? `<p class="text-xs text-amber-700 dark:text-amber-400">${escapeHtmlJS(t('lap.import_wallet_fallback') + ' ' + walletName(result.targetWalletId))}</p>`
        : (result.hasWalletColumn
          ? `<p class="text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('lap.import_wallet_per_row'))}</p>`
          : '');
      const totalIn = validRows.filter((i) => i.transaction.tipe === 'Pemasukan')
        .reduce((sum, i) => sum + (Number(i.transaction.nominal) || 0), 0);
      const totalOut = validRows.filter((i) => i.transaction.tipe === 'Pengeluaran')
        .reduce((sum, i) => sum + (Number(i.transaction.nominal) || 0), 0);
      const ambiguousNote = result.ambiguousCount
        ? `<p class="text-xs font-semibold text-amber-700 dark:text-amber-400">⚠️ ${result.ambiguousCount} ${escapeHtmlJS(t('lap.import_ambiguous'))}</p>`
        : '';
      const html = `
        <div class="text-left text-sm space-y-2">
          <p class="text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('lap.import_format'))}</p>
          ${walletLine}
          ${walletNote}
          ${ambiguousNote}
          <p>${escapeHtmlJS(t('lap.import_valid'))}: <strong>${result.valid.length}</strong></p>
          <p>${escapeHtmlJS(t('lap.import_total_in'))}: <strong>${escapeHtmlJS(root.hideNominal || Number.isInteger(totalIn) ? formatRupiah(totalIn) : 'Rp ' + totalIn.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))}</strong></p>
          <p>${escapeHtmlJS(t('lap.import_total_out'))}: <strong>${escapeHtmlJS(root.hideNominal || Number.isInteger(totalOut) ? formatRupiah(totalOut) : 'Rp ' + totalOut.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))}</strong></p>
          <p>${escapeHtmlJS(t('lap.import_duplicates'))}: <strong>${result.duplicateCount}</strong></p>
          <p>${escapeHtmlJS(t('lap.import_invalid'))}: <strong>${result.invalidCount}</strong></p>
          <p class="text-xs font-semibold text-slate-500 dark:text-slate-400">↕ ${escapeHtmlJS(t('lap.import_scroll_hint'))} (${validRows.length})</p><ul tabindex="0" aria-label="${escapeHtmlJS(t('lap.import_scroll_hint'))}" class="max-h-52 overflow-y-auto overscroll-contain text-xs text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-xl px-2">${preview}</ul>
          ${invalidRows ? `<div><h4 class="font-semibold">${escapeHtmlJS(t('lap.import_invalid'))}</h4><ul class="max-h-40 overflow-y-auto text-xs text-rose-600 dark:text-rose-400">${invalidRows}</ul></div>` : ''}
        </div>`;

      const confirmation = await Swal.fire({
        icon: result.valid.length ? 'info' : 'warning',
        title: t('lap.import_preview'),
        html,
        showCancelButton: true,
        showConfirmButton: result.valid.length > 0,
        confirmButtonText: `${t('lap.import_confirm')} (${result.valid.length})`,
        cancelButtonText: t('btn.batal'),
        customClass: { popup: getSwalClass() },
        preConfirm: () => validRows.map((item, idx) => {
          const sel = document.querySelector(`[data-import-cat="${idx}"]`);
          return Object.assign({}, item.transaction, {
            kategori: sel && sel.value ? sel.value : item.transaction.kategori
          });
        })
      });
      if (!confirmation.isConfirmed || !result.valid.length) return;
      const toImport = Array.isArray(confirmation.value) && confirmation.value.length
        ? confirmation.value : result.valid;
      const response = await callServer('api_importTransactions', toImport);
      await refreshFromServer(response);
      await Swal.fire({
        icon: 'success',
        title: t('lap.import_done'),
        text: `${response.addedCount} · ${t('lap.import_duplicates')}: ${response.skippedCount}`,
        customClass: { popup: getSwalClass() }
      });
    } catch (error) {
      showActionError(error);
    }
  }

  function getFilteredReportTransactions() {
    const start = (document.getElementById('lapStart') || {}).value || getPeriodRange(DB.currentPeriod, DB.payrollDay).start;
    const end = (document.getElementById('lapEnd') || {}).value || getPeriodRange(DB.currentPeriod, DB.payrollDay).end;
    const search = ((document.getElementById('lapSearch') || {}).value || '').trim().toLocaleLowerCase();
    const type = (document.getElementById('lapType') || {}).value || '';
    const category = (document.getElementById('lapCategory') || {}).value || '';
    const walletId = (document.getElementById('lapWallet') || {}).value || '';
    const normCat = (v) => String(v || '').trim().toLocaleLowerCase();
    const catKey = normCat(category);
    const defaultWalletId = (DB.wallets && DB.wallets[0] && DB.wallets[0].id) || '';
    const txs = DB.transactions.filter((transaction) =>
      transaction.tanggal >= start &&
      transaction.tanggal <= end &&
      (!type || transaction.tipe === type) &&
      (!catKey || normCat(transaction.kategori) === catKey) &&
      (!walletId || String(transaction.walletId || defaultWalletId) === String(walletId)) &&
      (!search || `${transaction.kategori} ${transaction.keterangan || ''}`.toLocaleLowerCase().includes(search))
    ).sort((a, b) => String(b.tanggal).localeCompare(String(a.tanggal)));
    return { txs, period: `${start}_${end}` };
  }

  Object.assign(root, {
    renderLaporan,
    renderReportWallets,
    renderReportCategories,
    bindReportControls,
    retryReportLoad,
    resetReportFilters,
    loadReportPage,
    renderReportRows,
    downloadTransactionTemplate,
    importTransactionsCsv,
    promptImportWallet,
    resolveImportWalletDefault,
    getFilteredReportTransactions
  });
})(typeof window !== 'undefined' ? window : globalThis);
