// @depends-on: ui-state.js
/* global DB, Swal, callServer, refreshFromServer, formatRupiah, FinancePro, escapeHtmlJS, escapeAttrJS, renderHtml, formatNominalInputValue, parseFormattedNominal, bindNominalInputs, getSwalClass, showActionError, getPeriodRange, getPeriodLabel, walletBalances, renderCategoryChips, switchView, t, mkActionAttrs, localToday, currentLang */
/* ============================================================
   ZAKAT PENGHASILAN + MAAL (langkah 5 Catat Cepat, F4)
   Panel di halaman Budgeting sesudah Target Keuangan (tanpa
   tab/sidebar baru). Rumus terbuka langkah demi langkah;
   harga emas diambil OTOMATIS dari CoinGecko (PAX Gold, jalur
   existing supabase-portfolio) sekali saat panel dibuka —
   cache harian di localStorage, bukan tiap render — berlabel
   sumber + waktu ambil. Input manual (DB.zakatSettings; demo
   = state sesi) hanya override opsional yang menang bila
   diisi pengguna; harga perak tetap manual. Fetch gagal =
   harga cache terakhir / manual berlabel jujur, tidak
   dikarang. Tidak ada
   pencatatan otomatis: "Catat zakat ini" hanya membuka form
   existing terisi kategori zakat + nominal hasil; transaksi
   lahir setelah pengguna menekan Simpan, lalu toast
   Urungkan pola langkah 2 (__mkUndoAfterSave).
   Pengingat haul hanya tampil di aplikasi bila opt-in.
   ============================================================ */
(function (root) {
  'use strict';

  let draft = null;          // pengaturan yang sedang diedit di panel
  let draftDirty = false;    // draft berbeda dari tersimpan
  let lastDbJson = '';
  let incomeOverride = null; // null = ikut data siklus berjalan
  let incomeOverridePeriod = '';
  let lastResults = { income: null, maal: null };
  // Harga emas otomatis: status idle|loading|ok|stale|failed.
  // attempted = sudah dicoba sesi ini (sukses/gagal/cache segar)
  // supaya render berulang TIDAK fetch berulang.
  const GOLD_CACHE_KEY = 'mk_zakat_gold_price_v1';
  let autoGold = { price: null, fetchedAt: 0, status: 'idle' };
  let autoGoldAttempted = false;

  function readGoldCache() {
    try {
      const raw = root.localStorage && root.localStorage.getItem(GOLD_CACHE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      const fp = root.FinancePro;
      const price = fp && fp.resolveZakatGoldPrice
        ? fp.resolveZakatGoldPrice({ autoPrice: parsed && parsed.price }).price : null;
      const fetchedAt = Number(parsed && parsed.fetchedAt) || 0;
      if (price && fetchedAt > 0) return { price, fetchedAt };
    } catch (_) { /* cache rusak = anggap tidak ada */ }
    return null;
  }
  function ensureAutoGoldPrice() {
    if (autoGoldAttempted) return;
    autoGoldAttempted = true;
    const fp = root.FinancePro;
    const cache = readGoldCache();
    if (cache && fp && fp.zakatGoldCacheFresh(cache.fetchedAt, Date.now())) {
      autoGold = { price: cache.price, fetchedAt: cache.fetchedAt, status: 'ok' };
      return;
    }
    const fetcher = root.__mkSb && root.__mkSb.fetchCoinGeckoIdrPrices;
    if (typeof fetcher !== 'function' || !fp || !fp.zakatGoldPricePerGramFromPaxg) {
      autoGold = cache
        ? { price: cache.price, fetchedAt: cache.fetchedAt, status: 'stale' }
        : { price: null, fetchedAt: 0, status: 'failed' };
      return;
    }
    autoGold = { price: cache ? cache.price : null, fetchedAt: cache ? cache.fetchedAt : 0, status: 'loading' };
    fetcher([], true).then((prices) => {
      const price = fp.zakatGoldPricePerGramFromPaxg(prices && prices.PAXG);
      if (!price) throw new Error('PAXG kosong');
      autoGold = { price, fetchedAt: Date.now(), status: 'ok' };
      try {
        if (root.localStorage) {
          root.localStorage.setItem(GOLD_CACHE_KEY,
            JSON.stringify({ price, fetchedAt: autoGold.fetchedAt }));
        }
      } catch (_) { /* cache gagal simpan: harga sesi ini tetap dipakai */ }
    }).catch(() => {
      // Gagal ambil (offline/demo tanpa jaringan/rate-limit):
      // pakai cache terakhir berlabel basi, atau tidak ada harga
      // sama sekali — jangan karang angka.
      autoGold = cache
        ? { price: cache.price, fetchedAt: cache.fetchedAt, status: 'stale' }
        : { price: null, fetchedAt: 0, status: 'failed' };
    }).then(() => {
      // Gambar ulang hanya bila panelnya memang sedang tampil.
      const el = document.getElementById('zakatPanel');
      if (el && !el.classList.contains('hide')) renderZakatPanel();
    });
  }
  function retryZakatGoldPrice() {
    autoGoldAttempted = false;
    ensureAutoGoldPrice();
    renderZakatPanel();
  }
  function useAutoZakatGoldPrice() {
    const settings = syncDraftFromDb();
    settings.goldPricePerGram = null;
    draftDirty = true;
    renderZakatPanel();
  }
  function goldFetchedLabel() {
    if (!autoGold.fetchedAt) return '';
    try {
      const locale = (typeof currentLang !== 'undefined' && currentLang === 'en') ? 'en-US' : 'id-ID';
      return new Date(autoGold.fetchedAt).toLocaleString(locale, {
        day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
      });
    } catch (_) { return ''; }
  }

  function fillTpl(str, vars) {
    return String(str || '').replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] !== undefined ? String(vars[k]) : m));
  }
  const fmt = (n) => formatRupiah(Math.round(Number(n) || 0)).replace(',00', '');
  const fmtGrams = (g) => {
    const n = Number(g) || 0;
    return (Math.round(n * 1000) / 1000).toLocaleString('id-ID', { maximumFractionDigits: 3 });
  };
  function zakatToday() {
    if (typeof localToday === 'function') return localToday();
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function savedSettings() {
    const fp = root.FinancePro;
    if (fp && typeof fp.normalizeZakatSettings === 'function') {
      return fp.normalizeZakatSettings(DB.zakatSettings).settings;
    }
    return DB.zakatSettings || {};
  }
  function syncDraftFromDb() {
    const saved = savedSettings();
    const json = JSON.stringify(saved);
    if (!draft || (!draftDirty && json !== lastDbJson)) {
      draft = JSON.parse(json);
      draftDirty = false;
    }
    lastDbJson = json;
    return draft;
  }
  function cycleIncome() {
    const fp = root.FinancePro;
    const range = (typeof getPeriodRange === 'function')
      ? getPeriodRange(DB.currentPeriod, DB.payrollDay) : { start: '', end: '' };
    const fromData = fp.zakatIncomeFromTransactions(DB.transactions || [], DB.wallets || [], range);
    if (incomeOverridePeriod !== DB.currentPeriod) {
      incomeOverride = null;
      incomeOverridePeriod = DB.currentPeriod;
    }
    return {
      range,
      fromData,
      income: incomeOverride !== null ? incomeOverride : fromData.total,
      overridden: incomeOverride !== null
    };
  }
  function computeAll() {
    const fp = root.FinancePro;
    const settings = syncDraftFromDb();
    const cyc = cycleIncome();
    const gold = fp.resolveZakatGoldPrice({
      manualPrice: settings.goldPricePerGram,
      autoPrice: autoGold.price
    });
    const income = fp.computeZakatIncome({
      income: cyc.income,
      mode: settings.incomeMode,
      basicNeeds: settings.basicNeeds,
      goldPricePerGram: gold.price
    });
    const maal = fp.zakatMaalFromData({
      wallets: DB.wallets || [],
      walletBalances: (typeof walletBalances === 'function') ? walletBalances() : {},
      assets: DB.assets || [],
      settings: Object.assign({}, settings, { goldPricePerGram: gold.price })
    });
    lastResults = { income, maal };
    return { settings, cyc, income, maal, gold };
  }

  function stepRow(text, strong) {
    return `<li class="flex items-start gap-2 ${strong ? 'font-extrabold text-slate-800 dark:text-white' : 'text-slate-600 dark:text-slate-300'}">
      <i class="ph ${strong ? 'ph-check-circle text-brand dark:text-brand-ink' : 'ph-caret-right text-slate-500 dark:text-slate-400'} shrink-0 mt-0.5" aria-hidden="true"></i>
      <span class="tabular-nums break-words min-w-0">${escapeHtmlJS(text)}</span>
    </li>`;
  }
  function resultBlock(kind, res, stepsHtml) {
    if (!res.ok) {
      const msg = res.reason === 'silver_price_missing' ? t('zakat.need_silver_price') : t('zakat.need_gold_price');
      return `<div class="mt-4 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-4">
        <p class="text-sm font-bold text-slate-700 dark:text-slate-200">${escapeHtmlJS(msg)}</p>
        ${stepsHtml ? `<ol class="mt-3 space-y-1.5 text-xs sm:text-sm">${stepsHtml}</ol>` : ''}
      </div>`;
    }
    const category = root.FinancePro.resolveZakatCategory((DB.categories && DB.categories.pengeluaran) || []);
    const recordHtml = res.zakat > 0 ? `
      <button type="button" ${mkActionAttrs('recordZakat', [kind])} class="min-h-11 px-4 py-2.5 rounded-2xl bg-brand text-white text-sm font-bold hover:bg-brand-hover inline-flex items-center gap-2">
        <i class="ph ph-hand-coins" aria-hidden="true"></i> ${escapeHtmlJS(t('zakat.record'))}
      </button>
      <p class="text-xs text-slate-500 dark:text-slate-400 mt-2">${escapeHtmlJS(fillTpl(t('zakat.record_hint'), { category }))}</p>` : '';
    const verdict = res.reachesNisab
      ? `<p class="text-xs font-bold text-emerald-700 dark:text-emerald-300 mt-1">${escapeHtmlJS(t('zakat.reaches_nisab'))}</p>`
      : `<p class="text-sm font-extrabold text-slate-700 dark:text-slate-200 mt-1">${escapeHtmlJS(t('zakat.below_nisab'))}</p>
         <p class="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">${escapeHtmlJS(fillTpl(t('zakat.below_nisab_body'), { amount: fmt(res.shortfall) }))}</p>`;
    return `<div class="mt-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 p-4">
      <ol class="space-y-1.5 text-xs sm:text-sm">${stepsHtml}</ol>
      <div class="border-t border-slate-200 dark:border-slate-800 mt-3 pt-3">
        <p class="text-xs font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('zakat.result_label'))}</p>
        <p class="text-2xl sm:text-3xl font-black tabular-nums text-brand dark:text-brand-ink break-words">${escapeHtmlJS(fmt(res.zakat))}</p>
        ${verdict}
        <div class="mt-3">${recordHtml}</div>
      </div>
    </div>`;
  }
  function incomeResultHtml(income) {
    const steps = [];
    if (income.goldPricePerGram) {
      steps.push(stepRow(fillTpl(t('zakat.step_nisab_annual'), { price: fmt(income.goldPricePerGram), amount: fmt(income.nisabAnnual) })));
      steps.push(stepRow(fillTpl(t('zakat.step_nisab_monthly'), { annual: fmt(income.nisabAnnual), amount: fmt(income.nisabMonthly) })));
    }
    steps.push(stepRow(fillTpl(t('zakat.step_income'), { amount: fmt(income.income) })));
    if (income.mode === 'net') {
      steps.push(stepRow(fillTpl(t('zakat.step_basic_needs'), { amount: fmt(income.basicNeeds) })));
    }
    steps.push(stepRow(fillTpl(t('zakat.step_base'), { amount: fmt(income.base) }), true));
    if (income.ok && income.reachesNisab) {
      steps.push(stepRow(fillTpl(t('zakat.step_zakat'), { base: fmt(income.base), amount: fmt(income.zakat) }), true));
    }
    return resultBlock('income', income, steps.join(''));
  }
  function maalResultHtml(maal) {
    const steps = [];
    if (maal.goldPricePerGram) {
      steps.push(stepRow(fillTpl(t('zakat.step_nisab_maal'), { price: fmt(maal.goldPricePerGram), amount: fmt(maal.nisab) })));
    }
    if (maal.settings.maal.includeWallets) {
      steps.push(stepRow(fillTpl(t('zakat.step_wallet'), { amount: fmt(maal.walletBalance) })));
    }
    if (maal.settings.maal.includeAssets) {
      steps.push(stepRow(fillTpl(t('zakat.step_assets'), { amount: fmt(maal.assetsValue) })));
    }
    if (maal.goldGrams > 0 && maal.goldValue !== null) {
      steps.push(stepRow(fillTpl(t('zakat.step_gold'), {
        grams: fmtGrams(maal.goldGrams), price: fmt(maal.goldPricePerGram), amount: fmt(maal.goldValue)
      })));
    }
    if (maal.silverGrams > 0 && maal.silverValue !== null) {
      steps.push(stepRow(fillTpl(t('zakat.step_silver'), {
        grams: fmtGrams(maal.silverGrams), price: fmt(maal.silverPricePerGram), amount: fmt(maal.silverValue)
      })));
    }
    if (maal.receivables > 0) {
      steps.push(stepRow(fillTpl(t('zakat.step_receivables'), { amount: fmt(maal.receivables) })));
    }
    if (maal.ok) {
      steps.push(stepRow(fillTpl(t('zakat.step_gross_wealth'), { amount: fmt(maal.grossWealth) })));
      if (maal.dueDebts > 0) {
        steps.push(stepRow(fillTpl(t('zakat.step_due_debts'), { amount: fmt(maal.dueDebts) })));
      }
      steps.push(stepRow(fillTpl(t('zakat.step_net_wealth'), { amount: fmt(maal.netWealth) }), true));
      if (maal.reachesNisab) {
        steps.push(stepRow(fillTpl(t('zakat.step_zakat'), { base: fmt(maal.netWealth), amount: fmt(maal.zakat) }), true));
      }
    }
    return resultBlock('maal', maal, steps.join(''));
  }

  const inputCls = 'w-full min-h-11 px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl outline-none focus:ring-2 focus:ring-brand font-bold text-slate-800 dark:text-white text-sm tabular-nums';
  const labelCls = 'block text-xs font-bold mb-1.5 uppercase tracking-widest text-slate-500 dark:text-slate-400';
  const hintCls = 'text-xs text-slate-500 dark:text-slate-400 mt-1.5';
  function nominalField(id, field, labelKey, value, hintHtml, placeholder) {
    return `<div class="min-w-0">
      <label for="${id}" class="${labelCls}">${escapeHtmlJS(t(labelKey))}</label>
      <input type="text" id="${id}" inputmode="numeric" autocomplete="off" placeholder="${escapeAttrJS(placeholder || '0')}"
        value="${escapeAttrJS(value ? formatNominalInputValue(value) : '')}"
        data-action="zakatDraftInput" data-args='["${field}","$value"]' data-action-on="input" class="${inputCls}">
      ${hintHtml || ''}
    </div>`;
  }
  function gramsField(id, field, labelKey, value) {
    return `<div class="min-w-0">
      <label for="${id}" class="${labelCls}">${escapeHtmlJS(t(labelKey))}</label>
      <input type="text" id="${id}" inputmode="decimal" autocomplete="off" placeholder="0"
        value="${escapeAttrJS(value ? String(value).replace('.', ',') : '')}"
        data-action="zakatDraftInput" data-args='["${field}","$value"]' data-action-on="input" class="${inputCls}">
    </div>`;
  }
  function checkField(id, field, labelKey, checked, hintKey) {
    return `<label for="${id}" class="flex items-start gap-2.5 min-h-11 py-1 cursor-pointer">
      <input type="checkbox" id="${id}" ${checked ? 'checked' : ''}
        data-action="zakatDraftInput" data-args='["${field}","$checked"]' data-action-on="change"
        class="w-5 h-5 mt-0.5 rounded accent-brand shrink-0">
      <span class="min-w-0">
        <span class="block text-sm font-bold text-slate-700 dark:text-slate-200">${escapeHtmlJS(t(labelKey))}</span>
        ${hintKey ? `<span class="block text-xs text-slate-500 dark:text-slate-400 mt-0.5">${escapeHtmlJS(t(hintKey))}</span>` : ''}
      </span>
    </label>`;
  }

  function goldHintHtml(gold) {
    const time = goldFetchedLabel();
    const retryBtn = `<button type="button" ${mkActionAttrs('retryZakatGoldPrice')}
      class="min-h-11 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200">${escapeHtmlJS(t('zakat.gold_retry'))}</button>`;
    let text;
    let action = '';
    if (autoGold.status === 'loading') {
      text = t('zakat.gold_auto_loading');
    } else if (gold.source === 'manual' && autoGold.price) {
      text = fillTpl(t('zakat.gold_manual_wins'), { amount: fmt(autoGold.price), time });
      action = `<button type="button" ${mkActionAttrs('useAutoZakatGoldPrice')}
        class="min-h-11 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200">${escapeHtmlJS(t('zakat.gold_use_auto'))}</button>`;
    } else if (autoGold.status === 'stale' && autoGold.price) {
      text = fillTpl(t('zakat.gold_auto_stale'), { amount: fmt(autoGold.price), time });
      action = retryBtn;
    } else if (autoGold.status === 'failed' || (autoGold.status !== 'ok' && !autoGold.price)) {
      text = gold.source === 'manual' ? t('zakat.gold_auto_failed_manual') : t('zakat.gold_auto_failed');
      action = retryBtn;
    } else {
      text = fillTpl(t('zakat.gold_auto_source'), { amount: fmt(autoGold.price), time });
    }
    return `<p class="${hintCls} tabular-nums">${escapeHtmlJS(text)}</p>
      ${action ? `<div class="mt-1.5">${action}</div>` : ''}`;
  }

  function renderZakatPanel() {
    renderZakatHaulBanner();
    const el = document.getElementById('zakatPanel');
    if (!el) return;
    const fp = root.FinancePro;
    if (!root.isDataReady || !fp || typeof fp.computeZakatIncome !== 'function') {
      el.classList.add('hide'); renderHtml(el, ''); return;
    }
    ensureAutoGoldPrice();
    const { settings, cyc, income, maal, gold } = computeAll();
    el.classList.remove('hide');
    const rangeLabel = (typeof getPeriodLabel === 'function')
      ? getPeriodLabel(DB.currentPeriod, DB.payrollDay) : DB.currentPeriod;
    const incomeHint = cyc.fromData.count > 0
      ? fillTpl(t('zakat.income_from_data'), { count: cyc.fromData.count, range: rangeLabel })
      : fillTpl(t('zakat.income_none'), { range: rangeLabel });
    const haul = fp.zakatHaulStatus(settings.haulDate, zakatToday(), settings.haulReminder);
    const haulStatusHtml = settings.haulDate
      ? `<p class="text-xs font-bold ${haul.due ? 'text-amber-700 dark:text-amber-300' : 'text-slate-500 dark:text-slate-400'} mt-1.5 tabular-nums">${escapeHtmlJS(haul.due
        ? fillTpl(t('zakat.haul_due'), { date: settings.haulDate })
        : fillTpl(t('zakat.haul_in'), { date: settings.haulDate, days: haul.daysLeft }))}</p>`
      : '';
    const history = fp.zakatHistorySummary(DB.transactions || [], DB.wallets || [],
      Number(zakatToday().slice(0, 4)));
    const historyHtml = history.count
      ? `<p class="text-sm text-slate-600 dark:text-slate-300 tabular-nums">${escapeHtmlJS(fillTpl(t('zakat.history_total'), { amount: fmt(history.total), count: history.count }))}</p>
         <ul class="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
           ${history.items.slice(0, 8).map((it) => `<li class="flex flex-wrap items-center justify-between gap-2 py-2">
             <span class="text-sm text-slate-700 dark:text-slate-200 min-w-0 break-words"><b>${escapeHtmlJS(it.keterangan || it.kategori)}</b>
               <span class="text-xs text-slate-500 dark:text-slate-400 tabular-nums">· ${escapeHtmlJS(it.tanggal)} · ${escapeHtmlJS(it.kategori)}</span></span>
             <span class="text-sm font-bold tabular-nums text-slate-800 dark:text-white">${escapeHtmlJS(fmt(it.nominal))}</span>
           </li>`).join('')}
         </ul>`
      : `<p class="text-sm text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('zakat.history_empty'))}</p>`;
    const modeBtn = (mode, labelKey, hintKey) => `
      <button type="button" ${mkActionAttrs('setZakatIncomeMode', [mode])} aria-pressed="${settings.incomeMode === mode}"
        class="flex-1 min-h-11 px-3 py-2 rounded-2xl border text-left transition-colors ${settings.incomeMode === mode
          ? 'bg-brand text-white border-brand'
          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}">
        <span class="block text-sm font-extrabold">${escapeHtmlJS(t(labelKey))}</span>
        <span class="block text-xs ${settings.incomeMode === mode ? '' : 'text-slate-500 dark:text-slate-400'}">${escapeHtmlJS(t(hintKey))}</span>
      </button>`;

    renderHtml(el, `
      <div class="rounded-3xl border border-brand/25 bg-brand/5 dark:bg-brand/10 p-4 sm:p-5">
        <p class="text-xs text-slate-500 dark:text-slate-400 sm:hidden">${escapeHtmlJS(t('zakat.subtitle'))}</p>
        <div class="mt-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4">
          <h4 class="text-sm font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
            <i class="ph ph-info text-brand dark:text-brand-ink" aria-hidden="true"></i>${escapeHtmlJS(t('zakat.how_title'))}
          </h4>
          <p class="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1.5">${escapeHtmlJS(t('zakat.how_body'))}</p>
          <p class="text-xs sm:text-sm font-semibold text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-xl px-3 py-2.5 mt-3">${escapeHtmlJS(t('zakat.disclaimer'))}</p>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4">
            ${nominalField('zakatGoldPrice', 'goldPricePerGram', 'zakat.gold_price', settings.goldPricePerGram,
              goldHintHtml(gold),
              autoGold.price ? formatNominalInputValue(autoGold.price) : '0')}
            ${nominalField('zakatSilverPrice', 'silverPricePerGram', 'zakat.silver_price', settings.silverPricePerGram,
              `<p class="${hintCls}">${escapeHtmlJS(t('zakat.silver_price_hint'))}</p>`)}
          </div>
          <button type="button" ${mkActionAttrs('saveZakatSettings')} class="min-h-11 px-4 py-2.5 rounded-2xl bg-brand text-white text-sm font-bold hover:bg-brand-hover inline-flex items-center gap-2 mt-4">
            <i class="ph-bold ph-check" aria-hidden="true"></i> ${escapeHtmlJS(t('zakat.save_settings'))}
          </button>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4 items-start">
          <article class="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 min-w-0">
            <h4 class="text-base font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
              <i class="ph ph-money text-brand dark:text-brand-ink" aria-hidden="true"></i>${escapeHtmlJS(t('zakat.income_title'))}
            </h4>
            <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">${escapeHtmlJS(t('zakat.income_subtitle'))}</p>
            <div class="mt-4">
              ${nominalField('zakatIncome', 'income', 'zakat.income_label', cyc.income,
                `<p class="${hintCls} tabular-nums">${escapeHtmlJS(incomeHint)}</p>`)}
            </div>
            <div class="flex gap-2 mt-4" role="group" aria-label="${escapeAttrJS(t('zakat.income_title'))}">
              ${modeBtn('gross', 'zakat.mode_gross', 'zakat.mode_gross_hint')}
              ${modeBtn('net', 'zakat.mode_net', 'zakat.mode_net_hint')}
            </div>
            ${settings.incomeMode === 'net' ? `<div class="mt-4">
              ${nominalField('zakatBasicNeeds', 'basicNeeds', 'zakat.basic_needs', settings.basicNeeds,
                `<p class="${hintCls}">${escapeHtmlJS(t('zakat.basic_needs_hint'))}</p>`)}
            </div>` : ''}
            <div id="zakatIncomeResult">${incomeResultHtml(income)}</div>
          </article>

          <article class="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 min-w-0">
            <h4 class="text-base font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
              <i class="ph ph-scales text-brand dark:text-brand-ink" aria-hidden="true"></i>${escapeHtmlJS(t('zakat.maal_title'))}
            </h4>
            <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">${escapeHtmlJS(t('zakat.maal_subtitle'))}</p>
            <div class="mt-3 space-y-1">
              ${checkField('zakatIncludeWallets', 'maal.includeWallets', 'zakat.include_wallets', settings.maal.includeWallets)}
              <p class="text-xs text-slate-500 dark:text-slate-400 tabular-nums pl-8">${escapeHtmlJS(fillTpl(t('zakat.wallet_balance'), { amount: fmt(maal.walletBalanceAll) }))}</p>
              <p class="text-xs text-slate-500 dark:text-slate-400 pl-8">${escapeHtmlJS(t('zakat.wallet_note'))}</p>
              ${maal.foreignWalletCount ? `<p class="text-xs text-slate-500 dark:text-slate-400 pl-8">${escapeHtmlJS(fillTpl(t('zakat.wallet_foreign_note'), { n: maal.foreignWalletCount }))}</p>` : ''}
              ${checkField('zakatIncludeAssets', 'maal.includeAssets', 'zakat.include_assets', settings.maal.includeAssets)}
              <p class="text-xs text-slate-500 dark:text-slate-400 tabular-nums pl-8">${escapeHtmlJS(fillTpl(t('zakat.assets_value'), { amount: fmt(maal.assetsValueAll) }))}</p>
              <p class="text-xs text-slate-500 dark:text-slate-400 tabular-nums pl-8">${escapeHtmlJS(fillTpl(t('zakat.gold_from_assets'), { grams: fmtGrams(maal.assetGoldGrams) }))}</p>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4">
              ${gramsField('zakatExtraGold', 'maal.extraGoldGrams', 'zakat.extra_gold', settings.maal.extraGoldGrams)}
              ${gramsField('zakatSilverGrams', 'maal.silverGrams', 'zakat.silver_grams', settings.maal.silverGrams)}
              ${nominalField('zakatReceivables', 'maal.receivables', 'zakat.receivables', settings.maal.receivables)}
              ${nominalField('zakatDueDebts', 'maal.dueDebts', 'zakat.due_debts', settings.maal.dueDebts)}
            </div>
            <p class="${hintCls}">${escapeHtmlJS(t('zakat.receivables_hint'))}</p>
            <p class="${hintCls}">${escapeHtmlJS(t('zakat.due_debts_hint'))}</p>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4 items-start">
              <div class="min-w-0">
                <label for="zakatHaulDate" class="${labelCls}">${escapeHtmlJS(t('zakat.haul_date'))}</label>
                <input type="date" id="zakatHaulDate" value="${escapeAttrJS(settings.haulDate || '')}"
                  data-action="zakatDraftInput" data-args='["haulDate","$value"]' data-action-on="change" class="${inputCls}">
                <p class="${hintCls}">${escapeHtmlJS(t('zakat.haul_hint'))}</p>
                ${haulStatusHtml}
              </div>
              <div class="min-w-0">
                ${checkField('zakatHaulReminder', 'haulReminder', 'zakat.haul_reminder', settings.haulReminder, 'zakat.haul_reminder_hint')}
              </div>
            </div>
            <div id="zakatMaalResult">${maalResultHtml(maal)}</div>
          </article>
        </div>

        <div class="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 mt-4">
          <h4 class="text-base font-extrabold text-slate-800 dark:text-white">${escapeHtmlJS(fillTpl(t('zakat.history_title'), { year: history.year }))}</h4>
          <div class="mt-2">${historyHtml}</div>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-3">${escapeHtmlJS(t('zakat.rounding_note'))}</p>
        </div>
      </div>`);
    if (typeof bindNominalInputs === 'function') {
      bindNominalInputs(['zakatGoldPrice', 'zakatSilverPrice', 'zakatIncome',
        'zakatBasicNeeds', 'zakatReceivables', 'zakatDueDebts']);
    }
  }

  function refreshResults() {
    const { income, maal } = computeAll();
    const incomeEl = document.getElementById('zakatIncomeResult');
    if (incomeEl) renderHtml(incomeEl, incomeResultHtml(income));
    const maalEl = document.getElementById('zakatMaalResult');
    if (maalEl) renderHtml(maalEl, maalResultHtml(maal));
  }
  function parseGramsInput(value) {
    const n = Number(String(value || '').trim().replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }
  function zakatDraftInput(field, value) {
    const settings = syncDraftFromDb();
    draftDirty = true;
    if (field === 'income') {
      const n = parseFormattedNominal(value);
      incomeOverride = Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
      incomeOverridePeriod = DB.currentPeriod;
      draftDirty = JSON.stringify(settings) !== lastDbJson;
    } else if (field === 'goldPricePerGram' || field === 'silverPricePerGram') {
      const n = parseFormattedNominal(value);
      settings[field] = Number.isFinite(n) && n > 0 ? Math.round(n) : null;
    } else if (field === 'basicNeeds') {
      const n = parseFormattedNominal(value);
      settings.basicNeeds = Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
    } else if (field === 'haulDate') {
      settings.haulDate = String(value || '').slice(0, 10);
      renderZakatPanel();
      return;
    } else if (field === 'haulReminder') {
      settings.haulReminder = Boolean(value);
    } else if (field === 'maal.includeWallets' || field === 'maal.includeAssets') {
      settings.maal[field.split('.')[1]] = Boolean(value);
    } else if (field === 'maal.extraGoldGrams' || field === 'maal.silverGrams') {
      settings.maal[field.split('.')[1]] = parseGramsInput(value);
    } else if (field === 'maal.receivables' || field === 'maal.dueDebts') {
      const n = parseFormattedNominal(value);
      settings.maal[field.split('.')[1]] = Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
    } else {
      return;
    }
    refreshResults();
  }
  function setZakatIncomeMode(mode) {
    const settings = syncDraftFromDb();
    settings.incomeMode = mode === 'net' ? 'net' : 'gross';
    draftDirty = true;
    renderZakatPanel();
  }
  async function persistZakatSettings() {
    const fp = root.FinancePro;
    const clean = fp.normalizeZakatSettings(syncDraftFromDb(), { strict: true });
    if (clean.errors.length) throw new Error(clean.errors.slice(0, 3).join(' '));
    const data = await callServer('api_saveZakatSettings', clean.settings);
    if (data && data.zakatSettings) DB.zakatSettings = data.zakatSettings;
    else if (data && data._offlineQueued) DB.zakatSettings = clean.settings;
    else DB.zakatSettings = clean.settings;
    draft = JSON.parse(JSON.stringify(DB.zakatSettings));
    lastDbJson = JSON.stringify(savedSettings());
    draftDirty = false;
    return DB.zakatSettings;
  }
  async function saveZakatSettings() {
    try {
      await persistZakatSettings();
      renderZakatPanel();
      Swal.fire({
        icon: 'success', title: t('zakat.settings_saved'),
        timer: 1400, showConfirmButton: false, customClass: { popup: getSwalClass() }
      });
    } catch (e) { showActionError(e); }
  }
  // Catat zakat: simpan pengaturan yang sedang dipakai hitungan
  // (harga emas dll) lalu buka form existing terisi. Transaksi
  // hanya lahir setelah pengguna menekan Simpan di form; sesudah
  // simpan toast Urungkan tampil (pola langkah 2).
  async function recordZakat(kind) {
    const { income, maal } = computeAll();
    const res = kind === 'maal' ? maal : income;
    if (!res || !res.ok || !(res.zakat > 0)) return;
    const fp = root.FinancePro;
    const category = fp.resolveZakatCategory((DB.categories && DB.categories.pengeluaran) || []);
    try {
      await persistZakatSettings();
      const known = ((DB.categories && DB.categories.pengeluaran) || [])
        .some((c) => String(c).trim().toLocaleLowerCase() === category.toLocaleLowerCase());
      if (!known) {
        const data = await callServer('api_addCategory', 'pengeluaran', category);
        if (data && data.categories) DB.categories = data.categories;
        else if (DB.categories && Array.isArray(DB.categories.pengeluaran)) {
          DB.categories.pengeluaran.push(category);
        }
      }
    } catch (e) { showActionError(e); return; }
    if (typeof root.openForm !== 'function') return;
    root.openForm('Pengeluaran');
    root.__mkUndoAfterSave = true;
    const catEl = document.getElementById('tr_kategori');
    if (catEl) {
      const hasOpt = Array.from(catEl.options || []).some((o) => o.value === category);
      if (!hasOpt) {
        const opt = document.createElement('option');
        opt.value = category;
        opt.textContent = category;
        catEl.appendChild(opt);
      }
      catEl.value = category;
      if (typeof renderCategoryChips === 'function') renderCategoryChips();
    }
    // Nominal hasil zakat adalah Rupiah: pastikan dompet tujuan
    // dompet Rupiah (dompet utama bisa saja valas).
    const walEl = document.getElementById('tr_wallet');
    if (walEl) {
      const wallets = DB.wallets || [];
      const current = wallets.find((w) => String(w.id) === String(walEl.value));
      const currentIsIdr = current && String(current.currency || 'IDR').toUpperCase() === 'IDR';
      if (!currentIsIdr) {
        const idrWallet = wallets.find((w) => String(w.currency || 'IDR').toUpperCase() === 'IDR'
          && String(w.kind || '').toLowerCase() !== 'credit_card'
          && String(w.kind || '').toLowerCase() !== 'paylater')
          || wallets.find((w) => String(w.currency || 'IDR').toUpperCase() === 'IDR');
        if (idrWallet) {
          walEl.value = idrWallet.id;
          walEl.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
    }
    const nomEl = document.getElementById('tr_nominal');
    if (nomEl) nomEl.value = formatNominalInputValue(res.zakat);
    const noteEl = document.getElementById('tr_keterangan');
    if (noteEl) {
      noteEl.value = t(kind === 'maal' ? 'zakat.record_note_maal' : 'zakat.record_note_income');
      const det = document.getElementById('tr_advanced_details');
      if (det) det.open = true;
    }
  }
  function openZakatPanel() {
    if (typeof switchView === 'function') switchView('budgeting');
    if (typeof root.revealBudgetPanelFor === 'function') root.revealBudgetPanelFor(document.getElementById('zakatSection'));
    root.setTimeout(() => {
      const section = document.getElementById('zakatSection');
      if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  }
  // Pengingat haul opt-in di dashboard: hanya bila pengguna
  // mencentang pengingat DAN haul dalam 30 hari / sudah lewat.
  function renderZakatHaulBanner() {
    const banner = document.getElementById('zakatHaulBanner');
    if (!banner) return;
    const fp = root.FinancePro;
    if (!root.isDataReady || !fp || typeof fp.zakatHaulStatus !== 'function') {
      banner.classList.add('hide'); banner.textContent = ''; return;
    }
    const settings = savedSettings();
    const haul = fp.zakatHaulStatus(settings.haulDate, zakatToday(), settings.haulReminder);
    if (!haul.showReminder) {
      banner.classList.add('hide'); banner.textContent = ''; return;
    }
    banner.classList.remove('hide');
    renderHtml(banner, `
      <div class="rounded-3xl border border-brand/30 bg-brand/5 dark:bg-brand/10 p-4 sm:p-5">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="flex items-start gap-3 min-w-0">
            <div class="w-10 h-10 rounded-2xl bg-brand/10 text-brand dark:text-brand-ink flex items-center justify-center shrink-0">
              <i class="ph ph-hand-coins text-xl" aria-hidden="true"></i>
            </div>
            <div class="min-w-0">
              <h3 class="text-sm font-extrabold text-slate-800 dark:text-white">${escapeHtmlJS(t('zakat.haul_banner_title'))}</h3>
              <p class="text-xs text-slate-600 dark:text-slate-300 mt-1 tabular-nums">${escapeHtmlJS(fillTpl(t('zakat.haul_banner_body'), { date: settings.haulDate }))}</p>
            </div>
          </div>
          <button type="button" ${mkActionAttrs('openZakatPanel')} class="min-h-11 px-4 py-2.5 rounded-2xl bg-brand text-white text-xs font-bold hover:bg-brand-hover shrink-0">
            ${escapeHtmlJS(t('zakat.haul_banner_open'))}
          </button>
        </div>
      </div>`);
  }

  Object.assign(root, {
    renderZakatPanel, renderZakatHaulBanner, zakatDraftInput,
    setZakatIncomeMode, saveZakatSettings, recordZakat, openZakatPanel,
    retryZakatGoldPrice, useAutoZakatGoldPrice
  });
})(typeof window !== 'undefined' ? window : globalThis);
