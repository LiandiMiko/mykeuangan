// @depends-on: error-messages.js, ui-state.js
/* global DB, FinancePro, FinanceAnalysis, Swal, formatRupiah, formatShortIDR, escapeHtmlJS, renderHtml, getGeminiApiKeyAsync, getGeminiModel, getGeminiThinkingLevel, configureGeminiApiKey, callGeminiApi, extractGeminiText, formatAiMarkdownSafe, renderAiCashflowResult, updateAiKeyStatusUI, localToday, walletBalances, currentLang, t, toUserErrorMessage */
/* ============================================================
   PRO FEATURES — CALCULATORS, MULTI-TURN AI CHAT & REBALANCING
   ============================================================ */
(function (root) {
  'use strict';

  /* ============================================================
     G8: KALKULATOR LUNAS UTANG
     - Utang aktif dari transaksi UtangApp/UtangPerson (rupiah saja);
       kategori arsip (isArchivedDebtCategory, "Utang#A: Nama") disaring.
     - Tagihan kartu kredit/PayLater (dompet kredit rupiah) ikut; bunga
       dan minimal bayar awal dari creditWalletMeta (interestPctMonthly,
       minPayPct/minPayAmount), aturan minimal bayar sama dengan ui-kredit.
     - Bunga/tahun + cicilan minimal per utang + ekstra bayar bisa diubah
       dan disimpan per akun di perangkat ini (pola safeReadJson/
       safeWriteJson yang sama dengan target rebalance), kunci memuat
       id akun supaya akun lain di perangkat yang sama tidak mewarisi.
     - Hasil "Lunas <bulan>" berlabel estimasi.
     ============================================================ */
  const DEBT_PARAMS_PREFIX = 'mk_debt_calc_params_v1:';
  const DEFAULT_DEBT_RATE = 12;
  const MAX_DEBT_AMOUNT = 999999999999;
  let memoryDebtParams = { debts: {} };

  function debtCore() { return root.FinanceAnalysisCore || (typeof FinanceAnalysis !== 'undefined' ? FinanceAnalysis : null); }

  function debtParamsKey() {
    const uid = root.__mkAuthUserId ? String(root.__mkAuthUserId) : '';
    return uid && !root.__mkDemoMode ? DEBT_PARAMS_PREFIX + uid : '';
  }

  function finiteOrNull(v) {
    if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function sanitizeDebtParams(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const out = { debts: {} };
    const extra = finiteOrNull(src.extra);
    if (extra !== null) out.extra = Math.min(MAX_DEBT_AMOUNT, Math.max(0, Math.round(extra)));
    const debts = src.debts && typeof src.debts === 'object' ? src.debts : {};
    Object.keys(debts).slice(0, 100).forEach((key) => {
      if (typeof key !== 'string' || !key || key.length > 160 || key === '__proto__' || key === 'constructor' || key === 'prototype') return;
      const d = debts[key] && typeof debts[key] === 'object' ? debts[key] : {};
      const entry = {};
      const rate = finiteOrNull(d.annualRatePct);
      if (rate !== null) entry.annualRatePct = Math.round(Math.min(100, Math.max(0, rate)) * 100) / 100;
      const min = finiteOrNull(d.minPayment);
      if (min !== null) entry.minPayment = Math.min(MAX_DEBT_AMOUNT, Math.max(0, Math.round(min)));
      if (Object.keys(entry).length) out.debts[key] = entry;
    });
    return out;
  }

  function readDebtParams() {
    const key = debtParamsKey();
    if (!key) return sanitizeDebtParams(memoryDebtParams);
    const pro = root.__mkPro || {};
    let raw = null;
    if (typeof pro.safeReadJson === 'function') raw = pro.safeReadJson(key, null);
    else { try { raw = JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) { raw = null; } }
    return sanitizeDebtParams(raw);
  }

  function saveDebtParams(params) {
    const clean = sanitizeDebtParams(params);
    const key = debtParamsKey();
    if (!key) { memoryDebtParams = clean; return clean; }
    const pro = root.__mkPro || {};
    if (typeof pro.safeWriteJson === 'function') pro.safeWriteJson(key, clean);
    else { try { localStorage.setItem(key, JSON.stringify(clean)); } catch (_) { /* abaikan */ } }
    return clean;
  }

  function creditMinPayment(bill, meta) {
    const b = Math.max(0, Math.round(Number(bill) || 0));
    const pct = meta && Number(meta.minPayPct) > 0 ? Number(meta.minPayPct) : null;
    const fixed = meta && Number(meta.minPayAmount) > 0 ? Math.round(Number(meta.minPayAmount)) : null;
    if (!b || (pct === null && fixed === null)) return 0;
    const pctPart = pct !== null ? Math.ceil(b * pct / 100 - 1e-9) : 0;
    return Math.min(b, Math.max(pctPart, fixed || 0));
  }

  function buildDebtCalcItems() {
    const core = debtCore();
    const wallets = DB.wallets || [];
    const isIdr = (tx) => (core && typeof core.isIdrTx === 'function' ? core.isIdrTx(tx, wallets) : true);
    const isArchived = (cat) => (core && typeof core.isArchivedDebtCategory === 'function' ? core.isArchivedDebtCategory(cat) : false);
    const params = readDebtParams();
    const balMap = new Map();
    (DB.transactions || []).forEach((tr) => {
      const cat = String(tr.kategori || '').trim();
      if (!(cat.startsWith('UtangApp - ') || cat.startsWith('UtangPerson - '))) return;
      if (isArchived(cat) || !isIdr(tr)) return;
      const amount = Number(tr.nominal) || 0;
      balMap.set(cat, (balMap.get(cat) || 0) + (tr.tipe === 'Pemasukan' ? amount : -amount));
    });
    const items = [];
    balMap.forEach((balance, cat) => {
      if (!(balance > 0)) return;
      items.push({ key: 'cat:' + cat, name: cat.replace(/^Utang(App|Person) - /, ''), kind: 'debt', balance, annualRatePct: DEFAULT_DEBT_RATE, minPayment: 0 });
    });
    const balances = typeof walletBalances === 'function' ? (walletBalances() || {}) : {};
    const metaMap = DB.creditWalletMeta && typeof DB.creditWalletMeta === 'object' ? DB.creditWalletMeta : {};
    wallets.forEach((w) => {
      const kind = String((w && w.kind) || '').toLowerCase();
      if (kind !== 'credit_card' && kind !== 'paylater') return;
      const cur = core && typeof core.walletCurrency === 'function' ? core.walletCurrency(w) : String(w.currency || 'IDR').toUpperCase();
      if (cur !== 'IDR') return;
      const bill = Math.max(0, -(Number(balances[w.id]) || 0));
      if (!(bill > 0)) return;
      const meta = metaMap[w.id] || null;
      const monthly = meta && finiteOrNull(meta.interestPctMonthly);
      items.push({
        key: 'wallet:' + w.id,
        name: String(w.name || ''),
        kind: 'credit',
        balance: bill,
        annualRatePct: monthly !== null && monthly !== undefined ? Math.round(monthly * 12 * 100) / 100 : DEFAULT_DEBT_RATE,
        minPayment: creditMinPayment(bill, meta)
      });
    });
    return items.map((item) => {
      const o = params.debts[item.key];
      if (!o) return item;
      return Object.assign({}, item,
        o.annualRatePct !== undefined ? { annualRatePct: o.annualRatePct } : {},
        o.minPayment !== undefined ? { minPayment: o.minPayment } : {});
    });
  }

  function simulateBothStrategies(items, extra) {
    return {
      snowball: FinancePro.simulateDebtPayoff(items, extra, 'snowball'),
      avalanche: FinancePro.simulateDebtPayoff(items, extra, 'avalanche')
    };
  }

  function payoffMonthLabel(todayStr, months) {
    const m = /^(\d{4})-(\d{2})/.exec(String(todayStr || ''));
    const now = new Date();
    const y = m ? Number(m[1]) : now.getFullYear();
    const mo = m ? Number(m[2]) - 1 : now.getMonth();
    const d = new Date(Date.UTC(y, mo + Math.max(0, Math.trunc(Number(months) || 0)), 1));
    const loc = (typeof currentLang !== 'undefined' && currentLang === 'en') ? 'en-GB' : 'id-ID';
    try {
      return new Intl.DateTimeFormat(loc, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d).replace('.', '');
    } catch (_) {
      return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
    }
  }

  function parseCalcNumber(raw) {
    const txt = String(raw == null ? '' : raw).trim();
    if (!txt) return null;
    if (/^\d+([.,]\d+)?$/.test(txt)) return Number(txt.replace(',', '.'));
    const digits = txt.replace(/[^\d]/g, '');
    return digits ? Number(digits) : null;
  }

  const CALC_INPUT = 'w-full min-h-11 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-brand';

  function debtRowHtml(d, fmt) {
    const key = escapeHtmlJS(d.key);
    const name = d.kind === 'credit' ? d.name + ' · ' + t('calc.credit_suffix') : d.name;
    return `<li class="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80">
        <div class="flex items-center justify-between gap-2">
          <p class="min-w-0 truncate text-xs font-bold text-slate-800 dark:text-white">${d.kind === 'credit' ? '<i class="ph ph-wallet text-brand dark:text-brand-ink" aria-hidden="true"></i> ' : ''}${escapeHtmlJS(name)}</p>
          <p class="shrink-0 text-xs font-extrabold text-slate-900 dark:text-white tabular-nums">${escapeHtmlJS(fmt(d.balance))}</p>
        </div>
        <div class="mt-2 grid grid-cols-2 gap-2">
          <label class="block">
            <span class="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">${escapeHtmlJS(t('calc.rate_label'))}</span>
            <input type="text" inputmode="decimal" data-debt-key="${key}" data-debt-field="annualRatePct" value="${escapeHtmlJS(String(d.annualRatePct).replace('.', ','))}" class="${CALC_INPUT}">
          </label>
          <label class="block">
            <span class="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">${escapeHtmlJS(t('calc.min_label'))}</span>
            <input type="text" inputmode="numeric" data-debt-key="${key}" data-debt-field="minPayment" value="${d.minPayment > 0 ? escapeHtmlJS(String(d.minPayment)) : ''}" placeholder="${escapeHtmlJS(t('calc.min_auto'))}" class="${CALC_INPUT}">
          </label>
        </div>
      </li>`;
  }

  function strategyCardHtml(title, res, accent, fmt) {
    const today = typeof localToday === 'function' ? localToday() : '';
    const month = res.months > 0 ? payoffMonthLabel(today, res.months) : '-';
    return `<div class="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70">
        <p class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wide">${escapeHtmlJS(title)}</p>
        <p class="text-base font-extrabold ${accent} mt-0.5">${escapeHtmlJS(t('calc.paid_off').replace('{month}', month))}${res.capped ? '+' : ''}</p>
        <p class="text-xs text-slate-600 dark:text-slate-300 mt-0.5">${escapeHtmlJS(t('calc.months').replace('{months}', String(res.months) + (res.capped ? '+' : '')))} · ${escapeHtmlJS(t('calc.total_paid').replace('{amount}', fmt(res.totalPaid)))}</p>
      </div>`;
  }

  function renderDebtCalcTab(pane, fmt) {
    const detected = buildDebtCalcItems();
    const example = !detected.length;
    let items = example
      ? [{ key: 'example', name: t('calc.example_name'), kind: 'debt', balance: 5000000, annualRatePct: 15, minPayment: 300000 }]
      : detected;
    const params = readDebtParams();
    const total = detected.reduce((sum, d) => sum + d.balance, 0);
    const summary = example
      ? escapeHtmlJS(t('calc.debt_example'))
      : escapeHtmlJS(t('calc.debt_detected').replace('{count}', String(detected.length)).replace('{total}', fmt(total)));
    const extraVal = params.extra !== undefined ? params.extra : 500000;
    renderHtml(pane, `
      <div class="space-y-3">
        <div class="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 text-slate-600 dark:text-slate-300 tabular-nums">${summary}</div>
        <ul class="space-y-2 max-h-[38dvh] overflow-y-auto overscroll-contain" id="debtCalcList">${items.map((d) => debtRowHtml(d, fmt)).join('')}</ul>
        <div class="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2.5 items-end">
          <label class="block">
            <span class="block font-bold text-slate-600 dark:text-slate-300 mb-1">${escapeHtmlJS(t('calc.extra_label'))}</span>
            <input id="calc-extra" type="text" inputmode="numeric" value="${escapeHtmlJS(String(extraVal))}" class="${CALC_INPUT}">
          </label>
          ${example ? '' : `<button type="button" data-calc-save class="min-h-11 px-4 py-2 rounded-xl bg-brand text-white text-xs font-bold hover:bg-brand-hover transition-colors">${escapeHtmlJS(t('calc.save_params'))}</button>`}
        </div>
        <p id="debtCalcSaved" class="hide text-xs font-semibold text-emerald-700 dark:text-emerald-400" role="status"></p>
        <div id="debtCalcOut" class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 tabular-nums" aria-live="polite"></div>
        <p class="text-xs text-slate-500 dark:text-slate-400 leading-relaxed"><i class="ph ph-info" aria-hidden="true"></i> ${escapeHtmlJS(t('calc.estimate_note'))}</p>
      </div>
    `);
    const readInputs = () => {
      const next = { extra: parseCalcNumber((document.getElementById('calc-extra') || {}).value) || 0, debts: {} };
      pane.querySelectorAll('[data-debt-key]').forEach((input) => {
        const key = input.getAttribute('data-debt-key');
        const field = input.getAttribute('data-debt-field');
        const val = parseCalcNumber(input.value);
        if (!next.debts[key]) next.debts[key] = {};
        if (val !== null) next.debts[key][field] = val;
        else if (field === 'minPayment') next.debts[key][field] = 0;
      });
      return next;
    };
    const run = () => {
      const state = readInputs();
      items = items.map((d) => {
        const o = state.debts[d.key] || {};
        return Object.assign({}, d, o.annualRatePct !== undefined ? { annualRatePct: Math.min(100, Math.max(0, o.annualRatePct)) } : {},
          o.minPayment !== undefined ? { minPayment: Math.max(0, o.minPayment) } : {});
      });
      const res = simulateBothStrategies(items, state.extra);
      const capWarn = (res.snowball.capped || res.avalanche.capped)
        ? `<p class="sm:col-span-2 text-xs font-semibold text-amber-700 dark:text-amber-400">${escapeHtmlJS(t('calc.cap_warn'))}</p>`
        : '';
      renderHtml(document.getElementById('debtCalcOut'),
        strategyCardHtml(t('calc.snowball'), res.snowball, 'text-slate-900 dark:text-white', fmt)
        + strategyCardHtml(t('calc.avalanche'), res.avalanche, 'text-brand dark:text-brand-ink', fmt)
        + capWarn);
    };
    pane.addEventListener('input', (e) => {
      const target = e.target || {};
      if (target.id === 'calc-extra' || (typeof target.hasAttribute === 'function' && target.hasAttribute('data-debt-key'))) run();
    });
    pane.addEventListener('click', (e) => {
      const btn = e.target && typeof e.target.closest === 'function' ? e.target.closest('[data-calc-save]') : null;
      if (!btn) return;
      saveDebtParams(readInputs());
      const note = document.getElementById('debtCalcSaved');
      if (note) { note.textContent = t('calc.saved'); note.classList.remove('hide'); }
    });
    run();
  }

  function renderCompoundCalcTab(pane, fmt) {
    renderHtml(pane, `
      <div class="space-y-3">
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div>
            <label for="cmp-init" class="block font-bold text-slate-600 dark:text-slate-300 mb-1">Modal Awal (Rp)</label>
            <input id="cmp-init" type="number" min="0" value="5000000" class="w-full min-h-11 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-brand">
          </div>
          <div>
            <label for="cmp-mon" class="block font-bold text-slate-600 dark:text-slate-300 mb-1">Setor / Bulan</label>
            <input id="cmp-mon" type="number" min="0" value="1000000" class="w-full min-h-11 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-brand">
          </div>
          <div>
            <label for="cmp-rate" class="block font-bold text-slate-600 dark:text-slate-300 mb-1">Return (% / th)</label>
            <input id="cmp-rate" type="number" step="0.5" value="8" class="w-full min-h-11 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-brand">
          </div>
          <div>
            <label for="cmp-yrs" class="block font-bold text-slate-600 dark:text-slate-300 mb-1">Durasi (Thn)</label>
            <input id="cmp-yrs" type="number" min="1" max="40" value="5" class="w-full min-h-11 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-brand">
          </div>
        </div>
        <div id="compCalcOut" class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 tabular-nums"></div>
      </div>
    `);
    const run = () => {
      const res = FinancePro.simulateCompoundGrowth(
        document.getElementById('cmp-init').value, document.getElementById('cmp-mon').value,
        document.getElementById('cmp-rate').value, document.getElementById('cmp-yrs').value
      );
      renderHtml(document.getElementById('compCalcOut'), `
        <div class="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70">
          <p class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wide">Estimasi Nilai Akhir</p>
          <p class="text-base font-extrabold text-brand dark:text-brand-ink mt-0.5">${escapeHtmlJS(fmt(res.finalValue))}</p>
        </div>
        <div class="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70">
          <p class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wide">Total Setoran &amp; Imbal Hasil</p>
          <p class="text-xs font-semibold text-slate-700 dark:text-slate-200 mt-1">${escapeHtmlJS(fmt(res.totalContributed))}</p>
          <p class="text-xs font-extrabold text-emerald-700 dark:text-emerald-400 mt-0.5">+${escapeHtmlJS(fmt(res.totalGain))} gain</p>
        </div>
      `);
    };
    ['cmp-init', 'cmp-mon', 'cmp-rate', 'cmp-yrs'].forEach((id) => { document.getElementById(id).oninput = run; });
    run();
  }

  function renderInstallmentCalcTab(pane, fmt) {
    renderHtml(pane, `
      <div class="space-y-3">
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div>
            <label for="ins-cash" class="block font-bold text-slate-600 dark:text-slate-300 mb-1">Harga Tunai (Rp)</label>
            <input id="ins-cash" type="number" min="0" value="10000000" class="w-full min-h-11 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-brand">
          </div>
          <div>
            <label for="ins-dp" class="block font-bold text-slate-600 dark:text-slate-300 mb-1">Uang Muka / DP</label>
            <input id="ins-dp" type="number" min="0" value="2000000" class="w-full min-h-11 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-brand">
          </div>
          <div>
            <label for="ins-mon" class="block font-bold text-slate-600 dark:text-slate-300 mb-1">Cicilan / Bulan</label>
            <input id="ins-mon" type="number" min="0" value="850000" class="w-full min-h-11 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-brand">
          </div>
          <div>
            <label for="ins-cnt" class="block font-bold text-slate-600 dark:text-slate-300 mb-1">Tenor (Bln)</label>
            <input id="ins-cnt" type="number" min="1" value="12" class="w-full min-h-11 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-brand">
          </div>
        </div>
        <div id="instCalcOut" class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 tabular-nums"></div>
      </div>
    `);
    const run = () => {
      const res = FinancePro.simulateInstallmentVsCash(
        document.getElementById('ins-cash').value, document.getElementById('ins-dp').value,
        document.getElementById('ins-mon').value, document.getElementById('ins-cnt').value
      );
      renderHtml(document.getElementById('instCalcOut'), `
        <div class="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70">
          <p class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wide">Total Skema Cicilan</p>
          <p class="text-base font-extrabold text-slate-900 dark:text-white mt-0.5">${escapeHtmlJS(fmt(res.totalInstallment))}</p>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Harga tunai: ${escapeHtmlJS(fmt(res.cashPrice))}</p>
        </div>
        <div class="p-3 rounded-2xl bg-rose-50/70 dark:bg-rose-500/10 border border-rose-200/70 dark:border-rose-500/30">
          <p class="text-xs font-bold text-rose-600 dark:text-rose-400 uppercase tracking-wide">Selisih Biaya Bunga/Admin</p>
          <p class="text-base font-extrabold text-rose-600 dark:text-rose-400 mt-0.5">+${escapeHtmlJS(fmt(res.extraCost))}</p>
          <p class="text-xs text-rose-700/80 dark:text-rose-300 mt-0.5">Efektif +${res.effectiveMarkupPct}% lebih mahal</p>
        </div>
      `);
    };
    ['ins-cash', 'ins-dp', 'ins-mon', 'ins-cnt'].forEach((id) => { document.getElementById(id).oninput = run; });
    run();
  }

  async function openFinancialCalculatorsModal() {
    const pro = root.__mkPro || {};

    await Swal.fire(pro.swalOpt({
      title: t('calc.title'),
      width: 640,
      html: `
        <div class="text-left space-y-3 text-xs">
          <div class="p-1 rounded-2xl bg-slate-100 dark:bg-slate-800/80 grid grid-cols-3 gap-1" id="calcTabs">
            <button type="button" data-calc-tab="debt" class="min-h-10 px-2.5 py-2 rounded-xl bg-brand text-white font-bold shadow-xs transition-colors">${escapeHtmlJS(t('calc.tab_debt'))}</button>
            <button type="button" data-calc-tab="compound" class="min-h-10 px-2.5 py-2 rounded-xl text-slate-600 dark:text-slate-300 font-bold transition-colors">${escapeHtmlJS(t('calc.tab_compound'))}</button>
            <button type="button" data-calc-tab="installment" class="min-h-10 px-2.5 py-2 rounded-xl text-slate-600 dark:text-slate-300 font-bold transition-colors">${escapeHtmlJS(t('calc.tab_installment'))}</button>
          </div>
          <div id="calcPane"></div>
        </div>
      `,
      confirmButtonText: t('btn.tutup'),
      didOpen: () => {
        const pane = document.getElementById('calcPane');
        const fmt = (n) => formatRupiah(n).replace(',00', '');
        document.querySelectorAll('[data-calc-tab]').forEach((btn) => {
          btn.onclick = () => {
            document.querySelectorAll('[data-calc-tab]').forEach((b) => {
              const on = b === btn;
              b.className = `min-h-10 px-2.5 py-2 rounded-xl font-bold transition-colors ${on ? 'bg-brand text-white shadow-xs' : 'text-slate-600 dark:text-slate-300'}`;
            });
            const tab = btn.getAttribute('data-calc-tab');
            if (tab === 'compound') renderCompoundCalcTab(pane, fmt);
            else if (tab === 'installment') renderInstallmentCalcTab(pane, fmt);
            else renderDebtCalcTab(pane, fmt);
          };
        });
        renderDebtCalcTab(pane, fmt);
      }
    }));
  }

  function renderAiChatThread(history) {
    const out = document.getElementById('aiChatResult');
    if (!out) return;
    if (!history.length) {
      out.classList.add('hide');
      out.textContent = '';
      return;
    }
    out.classList.remove('hide');
    renderHtml(out, `<div id="aiChatScroll" class="space-y-3 max-h-[28rem] overflow-y-auto pr-1">${history.map((msg) => {
      const isUser = msg.role === 'user';
      const formatted = !isUser && typeof formatAiMarkdownSafe === 'function'
        ? formatAiMarkdownSafe(msg.text)
        : escapeHtmlJS(msg.text).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>');
      const modelPill = !isUser && msg.model
        ? `<span class="ml-1.5 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-xs font-semibold normal-case text-slate-500 dark:text-slate-400">${escapeHtmlJS(msg.model)}</span>`
        : '';
      return `
        <div class="${isUser ? 'bg-brand/10 border-brand/20 ml-3 sm:ml-8' : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 mr-1 sm:mr-4'} p-3.5 rounded-2xl border text-xs sm:text-sm">
          <p class="text-xs font-bold uppercase tracking-wider mb-1 ${isUser ? 'text-brand dark:text-brand-ink' : 'text-slate-500 dark:text-slate-400'}">${isUser ? 'Anda' : 'Gemini AI'}${modelPill}</p>
          <div class="leading-relaxed">${formatted}</div>
        </div>
      `;
    }).join('')}</div>`);
    const scroller = document.getElementById('aiChatScroll');
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }

  function clearAiChatHistory() {
    const pro = root.__mkPro || {};
    try { localStorage.removeItem(pro.KEYS.AI_CHAT_HISTORY); } catch (_) { /* ignore */ }
    try { sessionStorage.removeItem(pro.KEYS.AI_CHAT_HISTORY); } catch (_) { /* ignore */ }
    renderAiChatThread([]);
  }

  // Cache analisis mengikuti pola chat: kunci aktif = sessionStorage
  // saja + hapus salinan localStorage lama.
  function writeAiAnalysisCache(value) {
    const pro = root.__mkPro || {};
    try {
      aiChatStorage().setItem(pro.KEYS.AI_ANALYSIS_CACHE, JSON.stringify(value));
      if (aiChatStorage() !== localStorage) localStorage.removeItem(pro.KEYS.AI_ANALYSIS_CACHE);
    } catch (_) { /* abaikan */ }
  }
  function readAiAnalysisCache() {
    const pro = root.__mkPro || {};
    try {
      const raw = aiChatStorage().getItem(pro.KEYS.AI_ANALYSIS_CACHE);
      if (raw) return JSON.parse(raw);
      if (aiChatStorage() !== localStorage) localStorage.removeItem(pro.KEYS.AI_ANALYSIS_CACHE);
    } catch (_) { /* abaikan */ }
    return null;
  }

  function saveAiAnalysisCache(parsed, payload, meta) {
    const pro = root.__mkPro || {};
    if (!parsed || !payload || !payload.period) return;
    const savedAt = (meta && meta.savedAt) || new Date().toISOString();
    // Audit keamanan 7 Des 2026 (P2): JANGAN simpan payload (snapshot
    // keuangan lengkap yang dikirim ke Gemini) sebagai plaintext di
    // localStorage — itu melewati enkripsi PIN yang melindungi
    // snapshot offline/antrean/kunci Gemini. Cukup hasil analisis
    // (parsed); payload dibangun ulang dari DB saat restore.
    writeAiAnalysisCache({ period: payload.period, savedAt, meta: meta || null, parsed });
    const box = document.getElementById('aiAnalysisResult');
    if (box) box.dataset.cachedPeriod = payload.period;
  }

  // Riwayat chat AI bisa memuat angka keuangan. Bila PIN aktif,
  // riwayat hanya hidup di sessionStorage (hilang saat tab/aplikasi
  // ditutup) — bukan plaintext persisten di localStorage.
  function aiChatStorage() {
    try {
      if (localStorage.getItem('mk_app_pin_hash')) return sessionStorage;
    } catch (_) { /* abaikan */ }
    return localStorage;
  }
  function readAiChatHistory() {
    const pro = root.__mkPro || {};
    try {
      const raw = aiChatStorage().getItem(pro.KEYS.AI_CHAT_HISTORY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) { return []; }
  }
  function writeAiChatHistory(history) {
    const pro = root.__mkPro || {};
    try {
      aiChatStorage().setItem(pro.KEYS.AI_CHAT_HISTORY, JSON.stringify(history));
      // Bersihkan salinan persisten lama bila PIN kini aktif.
      if (aiChatStorage() !== localStorage) localStorage.removeItem(pro.KEYS.AI_CHAT_HISTORY);
    } catch (_) { /* abaikan */ }
  }

  function restoreAiAnalysisCache() {
    const pro = root.__mkPro || {};
    const box = document.getElementById('aiAnalysisResult');
    if (!box || !root.isDataReady) return;
    const cached = readAiAnalysisCache();
    if (cached && cached.period === DB.currentPeriod && typeof renderAiCashflowResult === 'function') {
      if (box.dataset.cachedPeriod !== DB.currentPeriod || !box.hasChildNodes()) {
        box.classList.remove('hide');
        // Payload tidak lagi disimpan (audit 7 Des 2026) — bangun
        // ulang dari DB yang sudah termuat. Cache lama yang masih
        // membawa payload tetap terbaca sekali, lalu ditimpa format
        // baru pada analisis berikutnya.
        let payload = cached.payload || null;
        if (!payload && typeof FinanceAnalysis !== 'undefined') {
          try {
            payload = typeof FinanceAnalysis.buildEnrichedAiSnapshot === 'function'
              ? FinanceAnalysis.buildEnrichedAiSnapshot(DB, DB.currentPeriod, DB.payrollDay, localToday())
              : FinanceAnalysis.buildAiCashflowPayload(DB, DB.currentPeriod, DB.payrollDay);
          } catch (_) { payload = null; }
        }
        if (payload) {
          renderAiCashflowResult(cached.parsed, payload, cached.meta);
          box.dataset.cachedPeriod = cached.period;
        }
      }
    } else if (box.dataset.cachedPeriod && box.dataset.cachedPeriod !== DB.currentPeriod) {
      box.textContent = '';
      box.classList.add('hide');
      delete box.dataset.cachedPeriod;
    }
    const hist = readAiChatHistory();
    if (Array.isArray(hist) && hist.length) {
      const out = document.getElementById('aiChatResult');
      if (out && !out.hasChildNodes()) renderAiChatThread(hist);
    }
  }

  async function runAiFinancialChat() {
    const pro = root.__mkPro || {};
    const input = document.getElementById('aiChatInput');
    const out = document.getElementById('aiChatResult');
    const btn = document.getElementById('btnAskAiChat');
    const question = ((input && input.value) || '').trim();
    if (!question) { if (input) input.focus(); return; }

    let apiKey = typeof getGeminiApiKeyAsync === 'function' ? await getGeminiApiKeyAsync() : '';
    if (!apiKey && typeof configureGeminiApiKey === 'function') {
      apiKey = await configureGeminiApiKey();
      if (!apiKey) return;
    }

    const history = readAiChatHistory();
    const priorHistory = history.slice();
    const activeModel = typeof getGeminiModel === 'function' ? getGeminiModel() : 'gemini-4-hydrogen';

    if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
    history.push({ role: 'user', text: question });
    renderAiChatThread(history);
    if (input) input.value = '';
    if (out) {
      const loader = document.createElement('p');
      loader.className = 'text-xs text-slate-500 dark:text-slate-400 mt-2 animate-pulse';
      loader.textContent = `Gemini (${activeModel}) sedang menyusun jawaban...`;
      out.appendChild(loader);
    }

    try {
      const todayStr = localToday();
      const payload = typeof FinanceAnalysis.buildEnrichedAiSnapshot === 'function'
        ? FinanceAnalysis.buildEnrichedAiSnapshot(DB, DB.currentPeriod, DB.payrollDay, todayStr)
        : FinanceAnalysis.buildAiCashflowPayload(DB, DB.currentPeriod, DB.payrollDay);
      const steps = typeof FinanceAnalysis.buildAiChatSteps === 'function'
        ? FinanceAnalysis.buildAiChatSteps(payload, priorHistory, question, currentLang)
        : FinanceAnalysis.buildAiFinancialChatPrompt(payload, question, currentLang);
      const systemInstruction = typeof FinanceAnalysis.buildGeminiSystemInstruction === 'function'
        ? FinanceAnalysis.buildGeminiSystemInstruction('chat', currentLang) : '';
      const res = await callGeminiApi(apiKey, {
        input: steps,
        systemInstruction,
        thinkingLevel: typeof getGeminiThinkingLevel === 'function' ? getGeminiThinkingLevel() : 'medium'
      });
      const answer = (res && res.text) || (typeof extractGeminiText === 'function' ? extractGeminiText(res && res.json) : '');
      if (!answer) throw new Error('Gemini tidak mengembalikan jawaban.');
      history.push({ role: 'assistant', text: answer, model: (res && res.model) || activeModel });
      const trimmed = history.slice(-12);
      writeAiChatHistory(trimmed);
      renderAiChatThread(trimmed);
      if (typeof updateAiKeyStatusUI === 'function') updateAiKeyStatusUI();
    } catch (err) {
      history.pop();
      writeAiChatHistory(history);
      renderAiChatThread(history);
      Swal.fire(pro.swalOpt({ icon: 'error', title: 'Gagal meminta jawaban AI', text: toUserErrorMessage(err) }));
    } finally {
      if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); }
    }
  }

  async function openRebalanceTargetsModal() {
    const pro = root.__mkPro || {};
    const defaults = { 'Kas & Likuid': 25, Emas: 25, 'Valas USD': 15, 'Saham & Lainnya': 20, Crypto: 15 };
    const saved = pro.safeReadJson(pro.KEYS.REBALANCE_TARGETS, defaults) || defaults;
    const keys = Object.keys(defaults);

    const res = await Swal.fire(pro.swalOpt({
      title: 'Target Alokasi & Rebalance',
      width: 480,
      html: `
        <div class="text-left space-y-2.5 text-xs">
          <div class="flex items-center justify-between gap-2">
            <p class="text-slate-600 dark:text-slate-300">Atur target porsi portofolio (wajib total 100%).</p>
            <span id="rebTotalBadge" class="px-2.5 py-1 rounded-full text-xs font-extrabold tabular-nums">Total: 100%</span>
          </div>
          ${keys.map((k, idx) => `
            <div class="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70">
              <label for="reb-${idx}" class="font-bold text-slate-700 dark:text-slate-200">${escapeHtmlJS(k)}</label>
              <div class="flex items-center gap-1.5 shrink-0">
                <input id="reb-${idx}" data-reb-key="${escapeHtmlJS(k)}" type="number" min="0" max="100" value="${Number(saved[k]) || 0}"
                       class="w-20 min-h-10 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-brand">
                <span class="font-bold text-slate-500 dark:text-slate-400">%</span>
              </div>
            </div>`).join('')}
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      didOpen: () => {
        const badge = document.getElementById('rebTotalBadge');
        const syncTotal = () => {
          let sum = 0;
          document.querySelectorAll('[data-reb-key]').forEach((inp) => { sum += Math.max(0, Number(inp.value) || 0); });
          if (!badge) return;
          badge.textContent = `Total: ${sum}%`;
          const ok = Math.round(sum) === 100;
          badge.className = `px-2.5 py-1 rounded-full text-xs font-extrabold tabular-nums ${ok ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400' : 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400'}`;
        };
        document.querySelectorAll('[data-reb-key]').forEach((inp) => { inp.oninput = syncTotal; });
        syncTotal();
      },
      preConfirm: () => {
        const next = {};
        let sum = 0;
        document.querySelectorAll('[data-reb-key]').forEach((inp) => {
          const val = Math.max(0, Number(inp.value) || 0);
          next[inp.getAttribute('data-reb-key')] = val;
          sum += val;
        });
        if (Math.round(sum) !== 100) {
          Swal.showValidationMessage(`Total harus 100% (saat ini ${sum}%).`);
          return false;
        }
        return next;
      }
    }));

    if (res.isConfirmed && res.value && typeof root.renderAssetAllocation === 'function') {
      pro.safeWriteJson(pro.KEYS.REBALANCE_TARGETS, res.value);
      root.renderAssetAllocation();
    }
  }

  function decorateAssetRebalanceStrip() {
    const pro = root.__mkPro || {};
    const panel = document.getElementById('assetAllocationPanel');
    if (!panel || typeof FinancePro === 'undefined' || !root.isDataReady) return;
    const card = panel.firstElementChild;
    if (!card) return;
    card.querySelectorAll('.mk-rebalance-strip').forEach((oldStrip) => oldStrip.remove());

    const saved = pro.safeReadJson(pro.KEYS.REBALANCE_TARGETS, null);
    const wb = typeof walletBalances === 'function' ? walletBalances() : null;
    const alloc = FinanceAnalysis.computeAssetAllocation({
      wallets: DB.wallets || [],
      assets: DB.assets || [],
      transactions: DB.transactions || [],
      transfers: DB.transfers || [],
      walletBalances: wb
    });
    const rebalance = saved && alloc.total > 0 ? FinancePro.computePortfolioRebalance(alloc.segments, saved) : null;

    const strip = document.createElement('div');
    strip.className = 'mk-rebalance-strip mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs';
    renderHtml(strip, `
      <div class="flex flex-wrap items-center gap-1.5">
        ${rebalance ? rebalance.rows.map((r) => `
          <span class="px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700 tabular-nums">
            <strong>${escapeHtmlJS(r.label)}</strong>: ${r.currentPct}% → ${r.targetPct}%
            (<span class="${r.action === 'Tambah' ? 'text-emerald-700 dark:text-emerald-400' : r.action === 'Kurangi' ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'} font-bold">${escapeHtmlJS(r.action)}${r.action !== 'Seimbang' ? ' ' + escapeHtmlJS(formatShortIDR(Math.abs(r.deltaAmount))) : ''}</span>)
          </span>`).join('') : '<span class="text-slate-500 dark:text-slate-400">Belum ada target alokasi rebalancing.</span>'}
      </div>
      <button type="button" data-action="openRebalanceTargetsModal" class="min-h-9 px-3 py-1.5 rounded-xl bg-brand/10 text-brand dark:text-brand-ink font-bold hover:bg-brand/20">Atur Target</button>
    `);
    card.appendChild(strip);
  }

  root.__mkPro = Object.assign(root.__mkPro || {}, { decorateAssetRebalanceStrip });
  root.mkDebtCalc = {
    buildItems: buildDebtCalcItems,
    readParams: readDebtParams,
    saveParams: saveDebtParams,
    sanitizeParams: sanitizeDebtParams,
    simulate: simulateBothStrategies,
    payoffMonthLabel
  };
  Object.assign(root, {
    openFinancialCalculatorsModal,
    clearAiChatHistory,
    saveAiAnalysisCache,
    restoreAiAnalysisCache,
    runAiFinancialChat,
    openRebalanceTargetsModal
  });
})(typeof window !== 'undefined' ? window : globalThis);
