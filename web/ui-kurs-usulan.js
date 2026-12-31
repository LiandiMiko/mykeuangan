// @depends-on: ui-state.js, finance-analysis-core.js, supabase-portfolio.js
/* global DB, Swal, callServer, refreshFromServer, escapeHtmlJS, renderHtml, getSwalClass, showActionError, t, currentLang */
/* ============================================================
   USULAN KURS HARIAN (v3.40) — panel "Kurs Valas" di Pengaturan,
   dimuat malas (web/lazy-modules.js) hanya bila pengguna punya
   dompet mata uang asing.

   - Sumber: tabel global fx_rates_daily yang diisi job server
     'fx_rates' sekali sehari (migrasi 20261230130000). Dibaca lewat
     api_getFxRateSuggestions, satu query ringan, di-cache 30 menit
     di memori modul. Tidak ikut getInitialData.
   - USULAN saja. Konversi saldo tetap memakai kurs tersimpan
     pengguna (DB.currencyRates). Kurs tersimpan baru berubah saat
     pengguna menekan "Pakai" / "Pakai semua", lewat
     api_saveCurrencyRates yang sama dengan modal kurs manual.
   - Kurs manual tetap bisa diubah lewat tombol "Ubah kurs manual"
     (openCurrencyRatesModal, ui-wallets.js).
   ============================================================ */
(function (root) {
  'use strict';

  const CACHE_TTL_MS = 30 * 60 * 1000;
  const ERROR_TTL_MS = 5 * 60 * 1000;
  const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

  // { at, ttl, available, rows, error }
  let cache = null;
  let inflight = null;
  let saving = false;

  function core() { return root.FinanceAnalysisCore || null; }

  function tr(key, vars) {
    let s = typeof t === 'function' ? t(key) : key;
    Object.keys(vars || {}).forEach((k) => { s = s.split('{' + k + '}').join(String(vars[k])); });
    return s;
  }

  function esc(v) { return escapeHtmlJS(v == null ? '' : String(v)); }

  function isEn() {
    try { return typeof currentLang !== 'undefined' && currentLang === 'en'; } catch (_) { return false; }
  }

  // Mata uang dompet selain IDR, unik, urut alfabet.
  function foreignWalletCurrencies(wallets) {
    const c = core();
    const set = new Set();
    (Array.isArray(wallets) ? wallets : []).forEach((w) => {
      if (!w) return;
      const code = c && typeof c.walletCurrency === 'function'
        ? c.walletCurrency(w)
        : String(w.currency || 'IDR').trim().toUpperCase();
      if (code && code !== 'IDR') set.add(code);
    });
    return [...set].sort();
  }

  // Baris terbaru per mata uang. Baris yang tidak masuk akal dibuang
  // (bukan ditebak), batasnya sama dengan CHECK tabel.
  // Riwayat per mata uang, satu baris per tanggal (terbaru dulu).
  function ratesHistoryByCurrency(rows) {
    const byCode = {};
    (Array.isArray(rows) ? rows : []).forEach((r) => {
      if (!r || typeof r !== 'object') return;
      const code = String(r.currency || '').trim().toUpperCase();
      const rate = Number(r.rate_idr);
      const rateDate = String(r.rate_date || '').slice(0, 10);
      if (!/^[A-Z]{3}$/.test(code) || code === 'IDR') return;
      if (!Number.isFinite(rate) || rate <= 0 || rate >= 1e6 || !ISO_DAY.test(rateDate)) return;
      const fetchedAt = String(r.fetched_at || '');
      const byDate = byCode[code] || (byCode[code] = {});
      const prev = byDate[rateDate];
      if (prev && prev.fetchedAt >= fetchedAt) return;
      byDate[rateDate] = { rate, rateDate, source: String(r.source || '').trim().slice(0, 40) || 'otomatis', fetchedAt };
    });
    const out = {};
    Object.keys(byCode).forEach((code) => {
      out[code] = Object.keys(byCode[code]).sort().reverse().map((d) => byCode[code][d]);
    });
    return out;
  }

  function latestRatesByCurrency(rows) {
    const history = ratesHistoryByCurrency(rows);
    const out = {};
    Object.keys(history).forEach((code) => { out[code] = history[code][0]; });
    return out;
  }

  function sameRate(a, b) {
    return Math.abs(Number(a) - Number(b)) < 1e-6;
  }

  // Review L1: lompatan > 10% dari kurs tersimpan (atau dari usulan
  // sebelumnya bila belum ada kurs tersimpan) diberi peringatan dan
  // butuh konfirmasi sebelum dipakai.
  const BIG_CHANGE_PCT = 10;

  // Satu baris per mata uang dompet: usulan terbaru (atau null) +
  // kurs tersimpan (atau null) + apakah usulan itu sudah dipakai +
  // perubahan % terhadap pembandingnya.
  function buildFxSuggestionRows(input) {
    const src = input || {};
    const c = core();
    const saved = c && typeof c.normalizeManualRates === 'function'
      ? c.normalizeManualRates(src.savedRates || {}) : {};
    const history = ratesHistoryByCurrency(src.rows);
    return foreignWalletCurrencies(src.wallets).map((code) => {
      const list = history[code] || [];
      const suggestion = list[0] || null;
      const previous = list[1] || null;
      const stored = saved[code] || null;
      const applied = Boolean(suggestion && stored && sameRate(stored.rate, suggestion.rate)
        && stored.updatedAt === suggestion.rateDate);
      let changeBasis = null;
      let changePct = null;
      if (suggestion && stored) { changeBasis = 'saved'; changePct = (suggestion.rate / stored.rate - 1) * 100; }
      else if (suggestion && previous) { changeBasis = 'previous'; changePct = (suggestion.rate / previous.rate - 1) * 100; }
      const bigChange = changePct !== null && Math.abs(changePct) > BIG_CHANGE_PCT;
      return { code, suggestion, previous, saved: stored, applied, changeBasis, changePct, bigChange };
    });
  }

  function formatPct(pct) {
    const n = Number(pct) || 0;
    const nf = new Intl.NumberFormat(isEn() ? 'en-US' : 'id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const rounded = Math.round(n * 10) / 10;
    return (rounded > 0 ? '+' : rounded < 0 ? '−' : '') + nf.format(Math.abs(rounded)) + '%';
  }

  // Butuh konfirmasi untuk "Pakai" satu mata uang: lompatan besar atau
  // belum ada kurs tersimpan sama sekali.
  function needsConfirm(row) {
    return Boolean(row && row.suggestion && (row.bigChange || !row.saved));
  }

  // Kurs baru untuk disimpan: hanya kode yang dipilih pengguna dan
  // punya usulan; kurs lain tetap persis seperti tersimpan.
  function applyFxSuggestions(savedRates, suggestionRows, codes) {
    const c = core();
    const out = Object.assign({}, c && typeof c.normalizeManualRates === 'function'
      ? c.normalizeManualRates(savedRates || {}) : {});
    const wanted = new Set((Array.isArray(codes) ? codes : []).map((x) => String(x || '').toUpperCase()));
    (Array.isArray(suggestionRows) ? suggestionRows : []).forEach((row) => {
      if (!row || !row.suggestion || !wanted.has(row.code)) return;
      out[row.code] = { rate: row.suggestion.rate, updatedAt: row.suggestion.rateDate, source: row.suggestion.source };
    });
    return out;
  }

  function formatRate(rate) {
    const n = Number(rate) || 0;
    const nf = new Intl.NumberFormat(isEn() ? 'en-US' : 'id-ID', {
      minimumFractionDigits: 0,
      maximumFractionDigits: n < 1000 ? 4 : 2
    });
    return 'Rp ' + nf.format(n);
  }

  function formatRateDate(iso) {
    const s = String(iso || '').slice(0, 10);
    if (!ISO_DAY.test(s)) return s;
    const [y, m, d] = s.split('-').map(Number);
    try {
      return new Intl.DateTimeFormat(isEn() ? 'en-GB' : 'id-ID', {
        day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'
      }).format(new Date(Date.UTC(y, m - 1, d)));
    } catch (_) {
      return s;
    }
  }

  function currentRows() {
    const db = typeof DB !== 'undefined' && DB ? DB : (root.DB || {});
    return buildFxSuggestionRows({
      wallets: db.wallets,
      savedRates: db.currencyRates,
      rows: cache && cache.available ? cache.rows : []
    });
  }

  function cacheFresh() {
    return Boolean(cache && Date.now() - cache.at < cache.ttl);
  }

  function loadSuggestions(force) {
    if (!force && cacheFresh()) return Promise.resolve(cache);
    if (inflight) return inflight;
    inflight = Promise.resolve()
      .then(() => callServer('api_getFxRateSuggestions'))
      .then((res) => {
        const available = Boolean(res && res.available);
        cache = { at: Date.now(), ttl: CACHE_TTL_MS, available, rows: available && Array.isArray(res.rows) ? res.rows : [], error: false };
        return cache;
      })
      .catch(() => {
        cache = { at: Date.now(), ttl: ERROR_TTL_MS, available: false, rows: [], error: true };
        return cache;
      })
      .finally(() => { inflight = null; });
    return inflight;
  }

  function panelEl() {
    return typeof document !== 'undefined' && document.getElementById ? document.getElementById('fxSuggestPanel') : null;
  }

  const BTN_SECONDARY = 'min-h-11 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors disabled:opacity-60';
  const BTN_PRIMARY = 'min-h-11 px-4 py-2 rounded-xl bg-brand text-white text-xs font-bold hover:bg-brand-hover transition-colors disabled:opacity-60';

  function savedLine(row) {
    if (!row.saved) return tr('fx.saved_none');
    return tr('fx.saved_line', {
      rate: formatRate(row.saved.rate),
      date: row.saved.updatedAt ? formatRateDate(row.saved.updatedAt) : '-'
    });
  }

  // "Berubah +2,4% dari kurs tersimpan" (+ peringatan bila > 10%).
  function changeText(row) {
    if (row.changePct === null || row.changePct === undefined) return '';
    const key = row.changeBasis === 'saved' ? 'fx.change_saved' : 'fx.change_previous';
    const base = tr(key, { pct: formatPct(row.changePct) });
    return row.bigChange && !row.applied ? base + ' ' + tr('fx.change_warn') : base;
  }

  function rowHtml(row) {
    const code = esc(row.code);
    if (!row.suggestion) {
      return '<li class="py-3">'
        + '<p class="text-sm font-bold text-slate-800 dark:text-white">' + code + '</p>'
        + '<p class="text-xs text-slate-500 dark:text-slate-400">' + esc(tr('fx.no_suggestion')) + '</p>'
        + '<p class="text-xs text-slate-500 dark:text-slate-400">' + esc(savedLine(row)) + '</p>'
        + '</li>';
    }
    const s = row.suggestion;
    const line = tr('fx.suggest_line', {
      cur: row.code, rate: formatRate(s.rate), source: s.source, date: formatRateDate(s.rateDate)
    });
    const button = row.applied
      ? '<span class="min-h-11 inline-flex items-center px-3 text-xs font-bold text-emerald-700 dark:text-emerald-400">' + esc(tr('fx.applied')) + '</span>'
      : '<button type="button" data-action="useFxSuggestion" data-arg="' + code + '" aria-label="' + esc(tr('fx.use_aria', { cur: row.code })) + '" class="' + BTN_SECONDARY + '"' + (saving ? ' disabled' : '') + '>' + esc(tr('fx.use')) + '</button>';
    const changeLine = changeText(row);
    return '<li class="py-3 flex items-center justify-between gap-3">'
      + '<div class="min-w-0">'
      + '<p class="text-sm font-bold text-slate-800 dark:text-white tabular-nums break-words">' + esc(line) + '</p>'
      + '<p class="text-xs text-slate-500 dark:text-slate-400 tabular-nums break-words">' + esc(savedLine(row)) + '</p>'
      + (changeLine
        ? '<p class="text-xs tabular-nums break-words ' + (row.bigChange && !row.applied
          ? 'font-bold text-amber-700 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400') + '">'
          + (row.bigChange && !row.applied ? '<i class="ph ph-warning" aria-hidden="true"></i> ' : '') + esc(changeLine) + '</p>'
        : '')
      + '</div>'
      + '<div class="shrink-0">' + button + '</div>'
      + '</li>';
  }

  function panelHtml(state) {
    const head = '<p class="px-4 sm:px-5 pt-4 pb-1 text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest">' + esc(tr('fx.section')) + '</p>'
      + '<div class="px-4 sm:px-5 pb-4">'
      + '<p class="text-sm font-bold text-slate-800 dark:text-white">' + esc(tr('fx.title')) + '</p>'
      + '<p class="text-xs leading-relaxed text-slate-500 dark:text-slate-400 mt-0.5">' + esc(tr('fx.hint')) + '</p>';
    const manualBtn = '<button type="button" data-action="openCurrencyRatesModal" class="' + BTN_SECONDARY + '">' + esc(tr('fx.edit_manual')) + '</button>';
    let body;
    if (state === 'loading') {
      body = '<p role="status" class="mt-3 text-xs text-slate-500 dark:text-slate-400">' + esc(tr('fx.loading')) + '</p>';
    } else if (state === 'error' || state === 'unavailable') {
      body = '<p role="status" class="mt-3 text-xs text-slate-600 dark:text-slate-300">' + esc(tr(state === 'error' ? 'fx.error' : 'fx.unavailable')) + '</p>'
        + '<div class="mt-3 flex flex-wrap gap-2">'
        + (state === 'error' ? '<button type="button" data-action="retryFxSuggestions" class="' + BTN_SECONDARY + '">' + esc(tr('fx.retry')) + '</button>' : '')
        + manualBtn + '</div>';
    } else {
      const rows = currentRows();
      const pending = rows.filter((r) => r.suggestion && !r.applied);
      body = '<ul class="mt-2 divide-y divide-slate-100 dark:divide-slate-800">' + rows.map(rowHtml).join('') + '</ul>'
        + '<div class="mt-2 flex flex-wrap gap-2">'
        + (pending.length > 1
          ? '<button type="button" data-action="useAllFxSuggestions" class="' + BTN_PRIMARY + '"' + (saving ? ' disabled' : '') + '>' + esc(tr('fx.use_all')) + '</button>'
          : '')
        + manualBtn + '</div>'
        + '<p class="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">' + esc(tr('fx.note')) + '</p>';
    }
    return head + body + '</div>';
  }

  function paint(state) {
    const el = panelEl();
    if (!el) return;
    renderHtml(el, panelHtml(state));
    if (el.classList) el.classList.remove('hide');
  }

  // Panel view Pengaturan (dipanggil mkLazyRender saat view dibuka /
  // data berubah). Tanpa dompet valas: panel disembunyikan, tanpa query.
  function renderFxSuggestPanel() {
    const el = panelEl();
    if (!el) return;
    const db = typeof DB !== 'undefined' && DB ? DB : (root.DB || {});
    if (!foreignWalletCurrencies(db.wallets).length) {
      if (el.classList) el.classList.add('hide');
      el.textContent = '';
      return;
    }
    if (cacheFresh()) {
      paint(cache.error ? 'error' : (cache.available ? 'ready' : 'unavailable'));
      return;
    }
    paint('loading');
    loadSuggestions(false).then((res) => {
      paint(res.error ? 'error' : (res.available ? 'ready' : 'unavailable'));
    });
  }

  function retryFxSuggestions() {
    paint('loading');
    return loadSuggestions(true).then((res) => {
      paint(res.error ? 'error' : (res.available ? 'ready' : 'unavailable'));
    });
  }

  async function saveCodes(codes) {
    if (saving) return false;
    const db = typeof DB !== 'undefined' && DB ? DB : (root.DB || {});
    const rows = currentRows().filter((r) => codes.indexOf(r.code) !== -1 && r.suggestion && !r.applied);
    if (!rows.length) return false;
    const next = applyFxSuggestions(db.currencyRates, rows, rows.map((r) => r.code));
    saving = true;
    paint('ready');
    paintStaleChip();
    try {
      await refreshFromServer(await callServer('api_saveCurrencyRates', next));
      Swal.fire({ icon: 'success', title: tr('fx.saved_toast'), timer: 1200, showConfirmButton: false, customClass: { popup: getSwalClass() } });
      return true;
    } catch (e) {
      showActionError(e);
      return false;
    } finally {
      saving = false;
      renderFxSuggestPanel();
      paintStaleChip();
    }
  }

  function confirmItemHtml(r) {
    const text = tr('fx.confirm_item', {
      cur: r.code,
      from: r.saved ? formatRate(r.saved.rate) : tr('fx.confirm_none'),
      to: formatRate(r.suggestion.rate)
    }) + (r.changePct !== null && r.changePct !== undefined ? ' (' + formatPct(r.changePct) + ')' : '');
    return '<li class="py-1 tabular-nums' + (r.bigChange ? ' font-bold text-amber-700 dark:text-amber-400' : '') + '">'
      + esc(text) + (r.bigChange ? ' ' + esc(tr('fx.change_warn')) : '') + '</li>';
  }

  // Satu mata uang: langsung simpan bila perubahan kecil dan sudah ada
  // kurs tersimpan; selain itu (lompatan > 10% atau belum ada kurs)
  // tampilkan lama -> baru + persen dan minta konfirmasi dulu.
  async function useFxSuggestion(code) {
    const want = String(code || '').toUpperCase();
    const row = currentRows().find((r) => r.code === want && r.suggestion && !r.applied);
    if (!row) return false;
    if (needsConfirm(row)) {
      const res = await Swal.fire({
        icon: row.bigChange ? 'warning' : 'question',
        title: tr('fx.confirm_one_title', { cur: row.code }),
        html: '<div class="text-left text-sm"><ul>' + confirmItemHtml(row) + '</ul>'
          + (row.bigChange ? '<p class="mt-2 text-xs">' + esc(tr('fx.confirm_big_text')) + '</p>' : '')
          + '</div>',
        showCancelButton: true,
        confirmButtonText: tr('fx.use'),
        cancelButtonText: tr('btn.batal'),
        customClass: { popup: getSwalClass() }
      });
      if (!res || !res.isConfirmed) return false;
    }
    return saveCodes([want]);
  }

  // Beberapa kurs sekaligus: tampilkan dulu daftar lama -> baru + persen.
  async function useAllFxSuggestions() {
    const rows = currentRows().filter((r) => r.suggestion && !r.applied);
    if (!rows.length) return false;
    const items = rows.map(confirmItemHtml).join('');
    const res = await Swal.fire({
      title: tr('fx.confirm_title'),
      html: '<div class="text-left text-sm"><p class="text-xs text-slate-500 dark:text-slate-400">' + esc(tr('fx.confirm_text')) + '</p><ul class="mt-2">' + items + '</ul></div>',
      showCancelButton: true,
      confirmButtonText: tr('fx.use_all'),
      cancelButtonText: tr('btn.batal'),
      customClass: { popup: getSwalClass() }
    });
    if (!res || !res.isConfirmed) return false;
    return saveCodes(rows.map((r) => r.code));
  }

  /* ------------------------------------------------------------
     G8: chip "kurs basi" di kartu Dompet (Ringkasan). Basi = ada
     kurs tersimpan, usulan server lebih baru dari tanggal kurs itu,
     dan angkanya berbeda. Chip hanya MENAWARKAN: tombol Pakai
     memanggil useFxSuggestion (konfirmasi untuk lompatan >10% tetap
     berlaku); tidak ada kurs yang ditimpa otomatis.
     ------------------------------------------------------------ */
  function staleFxRows(rows) {
    return (Array.isArray(rows) ? rows : []).filter((r) => r && r.suggestion && r.saved && !r.applied
      && !sameRate(r.saved.rate, r.suggestion.rate)
      && String(r.suggestion.rateDate || '') > String(r.saved.updatedAt || ''));
  }

  function staleChipEl() {
    return typeof document !== 'undefined' && document.getElementById ? document.getElementById('walletFxStaleChip') : null;
  }

  function staleChipHtml(rows) {
    const items = rows.map((row) => {
      const line = tr('fx.stale_line', {
        cur: row.code,
        date: row.saved.updatedAt ? formatRateDate(row.saved.updatedAt) : '-',
        pct: formatPct(row.changePct)
      });
      const warn = row.bigChange
        ? '<i class="ph ph-warning text-amber-600 dark:text-amber-400" aria-hidden="true"></i> ' : '';
      return '<li class="flex items-center justify-between gap-3 py-1.5">'
        + '<span class="min-w-0 text-xs font-semibold text-slate-700 dark:text-slate-200 tabular-nums break-words">' + warn + esc(line) + '</span>'
        + '<button type="button" data-action="useFxSuggestion" data-arg="' + esc(row.code) + '" aria-label="' + esc(tr('fx.use_aria', { cur: row.code }))
        + '" class="shrink-0 min-h-11 px-3.5 py-2 rounded-xl bg-brand text-white text-xs font-bold hover:bg-brand-hover transition-colors disabled:opacity-60"'
        + (saving ? ' disabled' : '') + '>' + esc(tr('fx.use')) + '</button>'
        + '</li>';
    }).join('');
    return '<div class="flex items-start gap-2.5">'
      + '<i class="ph ph-clock-counter-clockwise text-lg text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true"></i>'
      + '<div class="min-w-0 flex-1">'
      + '<p class="text-xs font-bold text-slate-800 dark:text-white">' + esc(tr('fx.stale_title')) + '</p>'
      + '<ul class="divide-y divide-amber-200/60 dark:divide-amber-500/20">' + items + '</ul>'
      + '</div></div>';
  }

  function paintStaleChip() {
    const el = staleChipEl();
    if (!el) return;
    const rows = cache && cache.available && !cache.error ? staleFxRows(currentRows()) : [];
    if (!rows.length) {
      if (el.classList) el.classList.add('hide');
      el.textContent = '';
      return;
    }
    renderHtml(el, staleChipHtml(rows));
    if (el.classList) el.classList.remove('hide');
  }

  function renderStaleChip() {
    const el = staleChipEl();
    if (!el) return Promise.resolve();
    const db = typeof DB !== 'undefined' && DB ? DB : (root.DB || {});
    if (!foreignWalletCurrencies(db.wallets).length) {
      if (el.classList) el.classList.add('hide');
      el.textContent = '';
      return Promise.resolve();
    }
    if (cacheFresh()) { paintStaleChip(); return Promise.resolve(); }
    return loadSuggestions(false).then(paintStaleChip);
  }

  root.mkKursUsulan = {
    staleFxRows,
    renderStaleChip,
    foreignWalletCurrencies,
    latestRatesByCurrency,
    ratesHistoryByCurrency,
    buildFxSuggestionRows,
    formatPct,
    needsConfirm,
    BIG_CHANGE_PCT,
    applyFxSuggestions,
    formatRate,
    formatRateDate,
    panelHtml,
    loadSuggestions,
    _resetCache: () => { cache = null; inflight = null; saving = false; }
  };
  Object.assign(root, { renderFxSuggestPanel, useFxSuggestion, useAllFxSuggestions, retryFxSuggestions });
})(typeof window !== 'undefined' ? window : globalThis);
