// @depends-on: error-messages.js, ui-state.js
/* global DB, Swal, callServer, refreshFromServer, formatRupiah, formatMoney, walletCurrencyOf, escapeHtmlJS, escapeAttrJS, renderHtml, renderSelectOptions, formatNominalInputValue, formatMoneyInputValue, parseFormattedNominal, bindNominalInputs, getSwalClass, showActionError, t, mkActionAttrs */
/* ============================================================
   WALLETS, TRANSFERS & DATE HELPERS
   ============================================================ */
(function (root) {
  'use strict';

  const isPiutangK = (k) => /^piutang/i.test(String(k));
  const isUtangK = (k) => !isPiutangK(k) && /^utang/i.test(String(k));

  // Gelombang 5.3 (Q10): localToday() dulu didefinisikan di sini;
  // kini definisi kanonisnya tinggal di web/error-messages.js
  // (dimuat pertama) dan diekspor ulang di bawah sebagai
  // root.localToday agar semua pemakai lama tetap jalan.
  const localToday = root.localToday;

  function cycleOfDate(tanggal) {
    const pd = Number(DB.payrollDay) || 1;
    const parts = String(tanggal).slice(0, 10).split('-').map(Number);
    let y = parts[0];
    let m = parts[1];
    const d = parts[2];
    if (pd > 1 && d >= pd) {
      m += 1;
      if (m > 12) { m = 1; y += 1; }
    }
    return y + '-' + String(m).padStart(2, '0');
  }

  function txCashEffect(tx) {
    if (root.FinanceAnalysisCore?.walletCashDelta) return root.FinanceAnalysisCore.walletCashDelta(tx);
    const n = Number(tx.nominal) || 0;
    if (isPiutangK(tx.kategori)) return tx.tipe === 'Pengeluaran' ? -n : n;
    if (isUtangK(tx.kategori)) return tx.tipe === 'Pemasukan' ? 0 : -n;
    return tx.tipe === 'Pemasukan' ? n : -n;
  }

  function walletBalances() {
    // Tambal lag 2: dipanggil belasan panel/modal per render —
    // satu pindai per versi data (mkAgg, bump di renderAll).
    if (root.mkAgg) return root.mkAgg.get('walletBalances', computeWalletBalancesNow);
    return computeWalletBalancesNow();
  }

  function computeWalletBalancesNow() {
    if (root.FinanceAnalysisCore?.computeWalletBalances) return root.FinanceAnalysisCore.computeWalletBalances(DB.wallets || [], DB.transactions || [], DB.transfers || []);
    const bal = {};
    (DB.wallets || []).forEach((w) => { bal[w.id] = Number(w.openingBalance) || 0; });
    const def = DB.wallets && DB.wallets[0] ? DB.wallets[0].id : null;
    DB.transactions.forEach((tx) => {
      const id = (tx.walletId && bal[tx.walletId] !== undefined) ? tx.walletId : def;
      if (id) bal[id] += txCashEffect(tx);
    });
    (DB.transfers || []).forEach((x) => {
      const n = Number(x.nominal) || 0;
      const f = Number(x.fee) || 0;
      const toN = (x.toNominal !== null && x.toNominal !== undefined && x.toNominal !== '') ? Number(x.toNominal) || 0 : n;
      if (x.fromWallet && bal[x.fromWallet] !== undefined) bal[x.fromWallet] -= (n + f);
      if (x.toWallet && bal[x.toWallet] !== undefined) bal[x.toWallet] += toN;
    });
    return bal;
  }

  const walletName = (id) => {
    const w = (DB.wallets || []).find((x) => x.id === id);
    return w ? w.name : '-';
  };
  // Sprint 1 UX (v3.20.34) Fase 5: label jenis dompet lewat kamus
  // (dulu hardcode ID) — t() sudah tersedia di modul ini.
  const isCreditWalletKind = (kind) => kind === 'credit_card' || kind === 'paylater';

  const walletKindLabel = (kind) => {
    if (kind === 'cash') return t('wallet.kind_cash');
    if (kind === 'ewallet') return t('wallet.kind_ewallet');
    if (kind === 'credit_card') return 'Kartu Kredit';
    if (kind === 'paylater') return 'PayLater';
    return t('wallet.kind_bank');
  };

  const currencyOf = (w) => (typeof walletCurrencyOf === 'function'
    ? walletCurrencyOf(w) : String((w && w.currency) || 'IDR').toUpperCase());
  const moneyOf = (amount, code) => (typeof formatMoney === 'function'
    ? formatMoney(amount, code) : formatRupiah(amount));
  function currencyOptionsHtml(selected) {
    const list = (root.FinanceAnalysisCore && root.FinanceAnalysisCore.SUPPORTED_CURRENCIES) || [{ code: 'IDR', nameId: 'Rupiah' }];
    const en = typeof localStorage !== 'undefined' && localStorage.getItem('lang') === 'en';
    return list.map((c) => `<option value="${c.code}" ${c.code === selected ? 'selected' : ''}>${c.code} — ${escapeHtmlJS(en ? (c.nameEn || c.nameId) : c.nameId)}</option>`).join('');
  }
  function parseMoneyField(raw, code) {
    if (root.FinanceAnalysisCore && typeof root.FinanceAnalysisCore.parseMoneyInput === 'function') {
      return root.FinanceAnalysisCore.parseMoneyInput(raw, code);
    }
    return parseFormattedNominal(raw);
  }

  function buildCreditFieldsHtml(w) {
    const curKind = (w && w.kind) || 'bank';
    const show = isCreditWalletKind(curKind);
    const limitVal = (w && w.creditLimit !== null && w.creditLimit !== undefined) ? formatNominalInputValue(w.creditLimit) : '';
    const billDay = (w && w.billingDay) ? String(w.billingDay) : '';
    const dueDay = (w && w.dueDay) ? String(w.dueDay) : '';
    return `
      <div id="wl-credit-fields" class="${show ? '' : 'hide'} pt-2 border-t border-slate-200/80 dark:border-slate-700/80 space-y-2.5">
        <div>
          <label for="wl-credit-limit" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">Limit Kredit / Plafon</label>
          <input id="wl-credit-limit" type="text" inputmode="numeric" value="${escapeHtmlJS(limitVal)}" placeholder="Contoh: 10.000.000" class="swal2-input tabular-nums" style="margin-top:0.35rem">
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label for="wl-billing-day" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">Tgl Cetak (1-31)</label>
            <input id="wl-billing-day" type="number" min="1" max="31" value="${escapeHtmlJS(billDay)}" placeholder="Mis: 20" class="swal2-input tabular-nums" style="margin-top:0.35rem">
          </div>
          <div>
            <label for="wl-due-day" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">Jatuh Tempo (1-31)</label>
            <input id="wl-due-day" type="number" min="1" max="31" value="${escapeHtmlJS(dueDay)}" placeholder="Mis: 5" class="swal2-input tabular-nums" style="margin-top:0.35rem">
          </div>
        </div>
      </div>`;
  }

  function wireCreditFields(kindSelectId) {
    bindNominalInputs(['wl-credit-limit']);
    const sel = document.getElementById(kindSelectId);
    const wrap = document.getElementById('wl-credit-fields');
    if (sel && wrap) {
      sel.addEventListener('change', () => wrap.classList.toggle('hide', !isCreditWalletKind(sel.value)));
    }
  }

  function readCreditFields(kind) {
    if (!isCreditWalletKind(kind)) return { creditLimit: null, billingDay: null, dueDay: null };
    const rawLimit = String((document.getElementById('wl-credit-limit') || {}).value || '').trim();
    const creditLimit = rawLimit ? Math.round(parseFormattedNominal(rawLimit)) : null;
    if (rawLimit && (!Number.isFinite(creditLimit) || creditLimit < 0)) {
      return { error: 'Limit kredit tidak valid.' };
    }
    const rawBill = String((document.getElementById('wl-billing-day') || {}).value || '').trim();
    const billingDay = rawBill ? parseInt(rawBill, 10) : null;
    if (rawBill && (!Number.isFinite(billingDay) || billingDay < 1 || billingDay > 31)) {
      return { error: 'Tanggal cetak harus antara 1 dan 31.' };
    }
    const rawDue = String((document.getElementById('wl-due-day') || {}).value || '').trim();
    const dueDay = rawDue ? parseInt(rawDue, 10) : null;
    if (rawDue && (!Number.isFinite(dueDay) || dueDay < 1 || dueDay > 31)) {
      return { error: 'Tanggal jatuh tempo harus antara 1 dan 31.' };
    }
    return { creditLimit, billingDay, dueDay };
  }
  // Gelombang 6 (U11): opsi transfer boleh menampilkan saldo berjalan
  // (dari walletBalances() — data yang sudah dimuat, tanpa fetch baru).
  // Default mati: pemakaian lain (bayar utang, top-up aset, dsb.) tetap
  // memakai label nama + jenis seperti sebelumnya.
  // options.idrOnly: jalur pencatatan Rupiah (utang/piutang, batch
  // recurring, impor CSV) hanya menawarkan dompet IDR. Transfer
  // antar dompet tetap semua mata uang (tanpa opsi ini).
  const walletOptions = (selectedId, showBalance, options) => {
    const balances = showBalance ? walletBalances() : null;
    const list = (DB.wallets || []).filter((w) => !(options && options.idrOnly) || currencyOf(w) === 'IDR');
    return list
      .map((w) => {
        const balText = balances ? ` — ${moneyOf(balances[w.id] || 0, currencyOf(w))}` : ` · ${currencyOf(w)}`;
        return `<option value="${escapeHtmlJS(w.id)}" ${w.id === selectedId ? 'selected' : ''}>${escapeHtmlJS(w.name)} (${walletKindLabel(w.kind)})${balText}</option>`;
      })
      .join('');
  };

  // v3.40: bila ada dompet kartu kredit/PayLater, pilihan dikelompokkan
  // (<optgroup>) supaya jelas mana uang sendiri dan mana yang menambah
  // tagihan. Tanpa dompet kredit, bentuk daftar sama seperti dulu.
  function fillWalletSelect(id, selectedId) {
    const el = document.getElementById(id);
    if (!el) return;
    const ws = DB.wallets || [];
    const targetId = selectedId || (ws[0] ? ws[0].id : '');
    const label = (w) => `${w.name} (${walletKindLabel(w.kind)} · ${currencyOf(w)})`;
    const credit = ws.filter((w) => isCreditWalletKind(w.kind));
    if (!credit.length || typeof document.createElement !== 'function') {
      renderSelectOptions(el, ws.map((w) => ({ value: w.id, label: label(w) })), null, targetId);
      return;
    }
    const group = (text, list) => {
      const og = document.createElement('optgroup');
      og.label = text;
      list.forEach((w) => {
        const opt = document.createElement('option');
        opt.value = String(w.id);
        opt.textContent = label(w);
        if (String(w.id) === String(targetId)) opt.selected = true;
        og.appendChild(opt);
      });
      return og;
    };
    const cash = ws.filter((w) => !isCreditWalletKind(w.kind));
    const nodes = [];
    if (cash.length) nodes.push(group(t('form.wallet_group_cash'), cash));
    nodes.push(group(t('form.wallet_group_credit'), credit));
    el.replaceChildren(...nodes);
  }

  function buildWalletRowHtml(w, bal) {
    const isBank = w.kind === 'bank';
    const isCash = w.kind === 'cash';
    const isPaylater = w.kind === 'paylater';
    const isCredit = isCreditWalletKind(w.kind);
    const isPrimary = isBank && currencyOf(w) === 'IDR' && (DB.primaryBankWalletId || '') === w.id;
    const safeName = escapeAttrJS(w.name);
    const starLabel = escapeAttrJS(t(isPrimary ? 'wallet.primary_badge' : 'wallet.set_primary'));
    const icon = isBank ? 'bank' : isCash ? 'money' : isPaylater ? 'hand-coins' : isCredit ? 'wallet' : 'device-mobile';
    let subLabel = walletKindLabel(w.kind) + ' · ' + currencyOf(w);
    if (isCredit && root.FinanceAnalysisCore?.computeCreditWalletSummary) {
      const cs = root.FinanceAnalysisCore.computeCreditWalletSummary(w, bal, localToday());
      if (cs.creditLimit > 0) subLabel += ' · Sisa ' + moneyOf(cs.availableLimit, currencyOf(w));
      if (cs.dueDay) subLabel += ' · JT Tgl ' + cs.dueDay;
    }
    return `
      <div class="px-3.5 py-2.5 sm:px-4 flex items-center justify-between gap-2 hover:bg-slate-50/80 dark:hover:bg-slate-800/40${isBank && currencyOf(w) === 'IDR' && !isPrimary ? ' mk-wallet-row-nonprimary' : ''}">
        <span class="w-10 h-10 rounded-2xl bg-brand/10 text-brand dark:text-brand-ink flex items-center justify-center shrink-0">
          <i class="ph ph-${icon} text-xl" aria-hidden="true"></i>
        </span>
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-1">
            <button type="button" data-wallet-detail="${escapeAttrJS(w.id)}" ${mkActionAttrs('openWalletDetailModal', [w.id])}
                    class="min-w-0 min-h-11 inline-flex items-center text-left text-sm font-bold" title="${safeName}"><span class="truncate">${escapeHtmlJS(w.name)}</span></button>
            ${isBank && currencyOf(w) === 'IDR' ? `<button type="button" ${mkActionAttrs('setPrimaryBankWallet', [w.id])}
                    aria-pressed="${isPrimary}" aria-label="${starLabel}: ${safeName}" title="${starLabel}"
                    class="mk-wallet-primary">
              <i class="ph ph-star" aria-hidden="true"></i>
            </button>` : ''}
          </div>
          <span class="block text-xs text-slate-500 dark:text-slate-400 truncate" title="${escapeAttrJS(subLabel)}">${escapeHtmlJS(subLabel)}</span>
        </div>
        <span class="text-sm sm:text-base font-extrabold tabular-nums shrink-0 ${bal < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-white'}">${moneyOf(bal, currencyOf(w))}</span>
        <button type="button" ${mkActionAttrs('editWallet', [w.id])} aria-label="Edit dompet ${safeName}" title="Edit saldo"
          class="w-11 h-11 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-brand dark:hover:text-brand-ink flex items-center justify-center shrink-0 transition-colors">
          <i class="ph ph-pencil-simple text-base" aria-hidden="true"></i>
        </button>
      </div>`;
  }

  async function setPrimaryBankWallet(id) {
    const w = (DB.wallets || []).find((x) => x.id === id);
    if (!w || String(w.kind || '') !== 'bank' || currencyOf(w) !== 'IDR') return;
    if ((DB.primaryBankWalletId || '') === id) return;
    try {
      await callServer('api_savePrimaryBankWallet', id);
      DB.primaryBankWalletId = id;
      if (root.mkLazyRender) root.mkLazyRender.markDirty('settings', 'dashboard');
      renderWallets();
      if (typeof root.renderCashflowRunwayStrip === 'function') root.renderCashflowRunwayStrip();
      Swal.fire({
        icon: 'success', title: t('wallet.primary_set'),
        text: w.name + ' ' + t('wallet.primary_set_text'),
        timer: 1800, showConfirmButton: false, customClass: { popup: getSwalClass() }
      });
    } catch (e) {
      showActionError(e);
    }
  }

  // Menghapus pengaturan dompet utama bila dompet yang dihapus adalah dompet
  // utama, sehingga runway kembali memakai total semua dompet.
  async function clearPrimaryBankWalletSetting() {
    await callServer('api_savePrimaryBankWallet', '');
    DB.primaryBankWalletId = '';
    if (root.mkLazyRender) root.mkLazyRender.markDirty('settings', 'dashboard');
    renderWallets();
    if (typeof root.renderCashflowRunwayStrip === 'function') root.renderCashflowRunwayStrip();
  }

  async function clearPrimaryBankWalletSafely() {
    try {
      await clearPrimaryBankWalletSetting();
      return null;
    } catch (e) {
      console.error('clearPrimaryBankWalletSetting', e);
      DB.primaryBankWalletId = '';
      if (root.mkLazyRender) root.mkLazyRender.markDirty('settings', 'dashboard');
      renderWallets();
      if (typeof root.renderCashflowRunwayStrip === 'function') root.renderCashflowRunwayStrip();
      return e;
    }
  }

  function buildTransferRowHtml(x) {
    const label = { tarik_tunai: 'Tarik Tunai', transfer: 'Transfer', investasi: 'Top-up Aset' };
    const fromW = (DB.wallets || []).find((w) => String(w.id) === String(x.fromWallet));
    const toW = (DB.wallets || []).find((w) => String(w.id) === String(x.toWallet));
    const fromCur = String(x.fromCurrency || currencyOf(fromW)).toUpperCase();
    const toCur = String(x.toCurrency || currencyOf(toW)).toUpperCase();
    const cross = Boolean(x.toWallet) && fromCur !== toCur;
    const toNominal = (x.toNominal !== null && x.toNominal !== undefined) ? Number(x.toNominal) : Number(x.nominal);
    const rate = x.exchangeRate || (cross && Number(x.nominal) > 0 ? toNominal / Number(x.nominal) : null);
    const amountText = cross
      ? moneyOf(x.nominal, fromCur) + ' → ' + moneyOf(toNominal, toCur)
      : moneyOf(x.nominal, fromCur);
    const rateText = cross && rate ? ' · ' + t('wallet.implied_rate').replace('{from}', fromCur).replace('{to}', toCur).replace('{rate}', Number(rate).toLocaleString('id-ID', { maximumFractionDigits: 6 })) : '';
    return `
      <div class="px-5 py-3.5 flex items-center justify-between gap-3 text-xs hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors">
        <div class="min-w-0">
          <p class="font-bold text-slate-700 dark:text-slate-200 truncate" title="${escapeHtmlJS(label[x.kind] || 'Transfer')} · ${escapeHtmlJS(walletName(x.fromWallet))}${x.toWallet ? ' → ' + escapeHtmlJS(walletName(x.toWallet)) : ' → Aset'}">${label[x.kind] || 'Transfer'} · ${escapeHtmlJS(walletName(x.fromWallet))}${x.toWallet ? ' → ' + escapeHtmlJS(walletName(x.toWallet)) : ' → Aset'}</p>
          <p class="text-slate-500 dark:text-slate-400 mt-0.5">${escapeHtmlJS(String(x.tanggal).slice(0, 10))}${x.fee ? ' · biaya ' + moneyOf(x.fee, fromCur) : ''}${rateText}${x.keterangan ? ' · ' + escapeHtmlJS(x.keterangan) : ''}</p>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <span class="font-black text-slate-800 dark:text-slate-200 tabular-nums text-right">${amountText}</span>
          <button type="button" ${mkActionAttrs('duplicateTransfer', [x.id])} aria-label="${escapeHtmlJS(t('tx.duplicate'))}" title="${escapeHtmlJS(t('tx.duplicate'))}" class="min-w-11 min-h-11 rounded-xl bg-slate-200/80 dark:bg-slate-700/60 text-slate-700 dark:text-slate-200 flex items-center justify-center hover:bg-slate-300/80 dark:hover:bg-slate-600/60 transition-colors">
            <i class="ph ph-copy text-sm" aria-hidden="true"></i>
          </button>
          <button type="button" ${mkActionAttrs('deleteTransfer', [x.id])} aria-label="Hapus transfer" title="Hapus transfer" class="min-w-11 min-h-11 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center hover:bg-rose-100 transition-colors">
            <i class="ph ph-trash text-sm" aria-hidden="true"></i>
          </button>
        </div>
      </div>`;
  }

  function renderWallets() {
    const panel = document.getElementById('wallet-panel');
    if (!panel) return;
    const wb = walletBalances();
    const wallets = DB.wallets || [];
    if (wallets.length === 0) {
      // U40: cabang kosong — kartu Dompet tidak boleh tampil dengan area
      // kosong tanpa penjelasan bila suatu saat nol dompet.
      renderHtml(panel, `<div class="p-8 text-center">
        <i class="ph ph-wallet text-3xl text-slate-300 dark:text-slate-600 mb-2 block" aria-hidden="true"></i>
        <p class="text-xs font-semibold text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('wallet.empty'))}</p>
        <button type="button" data-action="addWallet" class="mt-3 min-h-10 px-3.5 py-2 rounded-xl bg-brand/10 text-brand dark:text-brand-ink text-xs font-bold hover:bg-brand/20 transition-colors">
          + ${escapeHtmlJS(t('dash.add_wallet'))}
        </button>
      </div>`);
    } else {
      renderHtml(panel, wallets.map((w) => buildWalletRowHtml(w, wb[w.id] || 0)).join(''));
    }

    const box = document.getElementById('wallet-transfers');
    if (!box) return;
    const list = [...(DB.transfers || [])]
      .sort((a, b) => String(b.tanggal).localeCompare(String(a.tanggal)) || String(b.id).localeCompare(String(a.id)))
      .slice(0, 10);
    if (list.length === 0) {
      renderHtml(box, `<div class="p-8 text-center text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('wallet.empty_transfers'))}</div>`);
      return;
    }
    // Audit tampilan 27 Des 2026: 5 transfer terbaru dulu; sisanya
    // (maks 10) lewat tombol, supaya panel Aset tidak 10 baris penuh.
    const preview = showAllTransfers ? list : list.slice(0, TRANSFER_PREVIEW_LIMIT);
    let html = preview.map(buildTransferRowHtml).join('');
    if (preview.length < list.length) {
      const label = String(t('wallet.show_more_transfers')).replace('{n}', String(list.length - preview.length));
      html += `<div class="p-2"><button type="button" data-action="showAllWalletTransfers" class="w-full min-h-11 rounded-xl text-xs font-bold text-brand dark:text-brand-ink hover:bg-brand/10 transition-colors">${escapeHtmlJS(label)}</button></div>`;
    }
    renderHtml(box, html);
  }

  const TRANSFER_PREVIEW_LIMIT = 5;
  let showAllTransfers = false;
  function showAllWalletTransfers() {
    showAllTransfers = true;
    renderWallets();
  }

  // presetKind (v3.40): tombol tambah di bagian PayLater halaman Utang
  // membuka form dengan jenis kredit sudah terpilih.
  async function addWallet(presetKind) {
    const preset = isCreditWalletKind(presetKind) ? presetKind : '';
    const kindOpt = (value, label) => `<option value="${value}" ${preset === value ? 'selected' : ''}>${label}</option>`;
    const res = await Swal.fire({
      title: t('dash.add_wallet'),
      html: `
        <div class="text-left space-y-3">
          <div>
            <label for="wl-new-name" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('wallet.name'))}</label>
            <input id="wl-new-name" class="swal2-input" style="margin-top:0.35rem" maxlength="80" placeholder="Contoh: SeaBank">
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label for="wl-new-kind" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('wallet.kind_label'))}</label>
              <select id="wl-new-kind" class="swal2-input" style="margin-top:0.35rem">
                <option value="bank">${escapeHtmlJS(t('wallet.kind_bank'))}</option>
                <option value="ewallet">${escapeHtmlJS(t('wallet.kind_ewallet'))}</option>
                <option value="cash">${escapeHtmlJS(t('wallet.kind_cash'))}</option>
                ${kindOpt('credit_card', 'Kartu Kredit')}
                ${kindOpt('paylater', 'PayLater')}
              </select>
            </div>
            <div>
              <label for="wl-new-balance" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('wallet.opening'))}</label>
              <input id="wl-new-balance" type="text" inputmode="numeric" class="swal2-input tabular-nums" style="margin-top:0.35rem" value="0">
            </div>
          </div>
          <div>
            <label for="wl-new-currency" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('wallet.currency'))}</label>
            <select id="wl-new-currency" class="swal2-input" style="margin-top:0.35rem">${currencyOptionsHtml('IDR')}</select>
            <p class="text-xs leading-relaxed text-slate-500 dark:text-slate-400 mt-1">${escapeHtmlJS(t('wallet.currency_hint'))}</p>
          </div>
          ${buildCreditFieldsHtml(preset ? { kind: preset } : null)}
        </div>`,
      showCancelButton: true,
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      didOpen: () => {
        bindNominalInputs(['wl-new-balance']);
        wireCreditFields('wl-new-kind');
        const curEl = document.getElementById('wl-new-currency');
        const balEl = document.getElementById('wl-new-balance');
        const syncDecimal = () => { if (balEl) balEl.dataset.currencyDecimal = curEl && curEl.value !== 'IDR' ? '1' : ''; };
        if (curEl) curEl.addEventListener('change', syncDecimal);
        syncDecimal();
      },
      preConfirm: () => {
        const name = document.getElementById('wl-new-name').value.trim();
        const kind = document.getElementById('wl-new-kind').value;
        const currency = document.getElementById('wl-new-currency').value;
        const rawBal = document.getElementById('wl-new-balance').value;
        const openingBalance = String(rawBal || '').trim() === '' ? 0 : parseMoneyField(rawBal, currency);
        if (!name) { Swal.showValidationMessage(t('wallet.name_required')); return false; }
        if (!Number.isFinite(openingBalance) || openingBalance < 0) {
          Swal.showValidationMessage(t('wallet.balance_invalid'));
          return false;
        }
        const cf = readCreditFields(kind);
        if (cf.error) { Swal.showValidationMessage(cf.error); return false; }
        return { name, kind, currency, openingBalance, ...(isCreditWalletKind(kind) ? cf : {}) };
      }
    });
    if (!res.isConfirmed || !res.value) return;
    try {
      await refreshFromServer(await callServer('api_addWallet', res.value));
      Swal.fire({ icon: 'success', title: t('wallet.added'), timer: 1200, showConfirmButton: false, customClass: { popup: getSwalClass() } });
    } catch (e) {
      showActionError(e);
    }
  }

  async function deleteWalletUI(id, name) {
    if ((DB.wallets || []).length < 2) {
      await Swal.fire({ icon: 'info', title: t('wallet.last_wallet'), customClass: { popup: getSwalClass() } });
      return;
    }
    const conf = await Swal.fire({
      icon: 'warning',
      title: t('wallet.delete_title').replace('{name}', () => escapeHtmlJS(name)),
      text: t('wallet.delete_confirm_text'),
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      confirmButtonText: t('btn.ya_hapus'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    });
    if (!conf.isConfirmed) return;
    try {
      const wBase = (DB.wallets || []).find((x) => String(x.id) === String(id));
      const base = wBase ? Object.assign({}, wBase) : null;
      const sc = (typeof window !== 'undefined' && window.__mkFeat && window.__mkFeat.syncConflict) || null;
      let data;
      try {
        data = await callServer('api_deleteWallet', id, base ? base.version : undefined);
      } catch (e) {
        if (!sc) throw e;
        const r = await sc.handleOnlineConflict(e, callServer, refreshFromServer);
        if (!r.handled) throw e;
        if (!r.result) return;
        data = r.result;
      }
      await refreshFromServer(data);
      const primarySettingError = String(DB.primaryBankWalletId || '') === String(id)
        ? await clearPrimaryBankWalletSafely()
        : null;
      Swal.fire({
        icon: primarySettingError ? 'warning' : 'success',
        title: t('wallet.deleted'),
        text: primarySettingError ? t('wallet.primary_clear_failed') : '',
        timer: primarySettingError ? undefined : 1200,
        showConfirmButton: Boolean(primarySettingError),
        customClass: { popup: getSwalClass() }
      });
    } catch (e) {
      showActionError(e);
    }
  }

  function bindSignedNominalField(el, onUpdate) {
    if (!el) return;
    if (el.dataset && el.dataset.fmtBound !== '1') {
      el.dataset.fmtBound = '1';
      el.addEventListener('input', () => {
        const raw = String(el.value || '');
        const neg = raw.trimStart().startsWith('-');
        const absFormatted = formatNominalInputValue(neg ? raw.slice(raw.indexOf('-') + 1) : raw);
        el.value = neg ? ('-' + absFormatted) : absFormatted;
        if (typeof onUpdate === 'function') onUpdate();
      });
    }
    bindNominalInputs([el.id]);
  }

  function parseSignedNominalField(rawStr) {
    const raw = String(rawStr || '').trim();
    const isNeg = raw.startsWith('-');
    const absVal = parseFormattedNominal(isNeg ? raw.slice(1) : raw);
    if (!Number.isFinite(absVal)) return NaN;
    return isNeg ? -absVal : absVal;
  }

  function countPendingOfflineForWallet(walletId) {
    try {
      const raw = localStorage.getItem('mk_offline_tx_queue_v1');
      if (!raw) return 0;
      const list = JSON.parse(raw);
      if (!Array.isArray(list)) return 0;
      const wid = String(walletId || '');
      return list.filter((it) => {
        const p = (it && it.payload) || {};
        return String(p.walletId || '') === wid || String(p.fromWallet || '') === wid || String(p.toWallet || '') === wid;
      }).length;
    } catch (_) { return 0; }
  }

  async function reconcileWalletBalance(id) {
    const w = (DB.wallets || []).find((x) => String(x.id) === String(id));
    if (!w) return;
    const recorded = walletBalances()[w.id] || 0;
    const roundedRec = Math.round(recorded);
    const balDisplay = (roundedRec < 0 ? '-' : '') + (formatNominalInputValue(Math.abs(roundedRec)) || '0');
    const pendingCount = countPendingOfflineForWallet(w.id);
    const offlineBanner = (pendingCount > 0 || (typeof navigator !== 'undefined' && navigator.onLine === false))
      ? `<p class="text-xs leading-relaxed text-amber-700 dark:text-amber-300 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-700/60">${escapeHtmlJS(t('wallet.reconcile_offline_warn'))}</p>`
      : '';

    const updateDiffPreview = () => {
      const el = document.getElementById('rw-actual');
      const prev = document.getElementById('rw-diff-preview');
      if (!el || !prev) return;
      const actual = parseSignedNominalField(el.value);
      if (!Number.isFinite(actual)) {
        prev.textContent = t('wallet.balance_number');
        prev.className = 'text-xs font-semibold text-rose-600 dark:text-rose-400';
        return;
      }
      const delta = Math.round((actual - recorded) * 100) / 100;
      if (delta === 0) {
        prev.textContent = t('wallet.reconcile_match');
        prev.className = 'text-xs font-semibold text-slate-500 dark:text-slate-400';
      } else if (delta > 0) {
        prev.textContent = `+${moneyOf(delta, currencyOf(w))} · ${t('wallet.reconcile_in_preview')}`;
        prev.className = 'text-xs font-bold text-emerald-700 dark:text-emerald-400 tabular-nums';
      } else {
        prev.textContent = `-${moneyOf(Math.abs(delta), currencyOf(w))} · ${t('wallet.reconcile_out_preview')}`;
        prev.className = 'text-xs font-bold text-rose-600 dark:text-rose-400 tabular-nums';
      }
    };

    const res = await Swal.fire({
      title: t('wallet.reconcile_title').replace('{name}', () => escapeHtmlJS(w.name)),
      html: `
        <div class="text-left space-y-3">
          <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 flex items-center justify-between text-xs">
            <span class="font-semibold text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('wallet.reconcile_recorded'))}</span>
            <strong class="tabular-nums text-sm text-slate-800 dark:text-white">${escapeHtmlJS(moneyOf(recorded, currencyOf(w)))}</strong>
          </div>
          <div>
            <label for="rw-actual" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('wallet.reconcile_actual'))}</label>
            <input id="rw-actual" type="text" inputmode="text" class="swal2-input tabular-nums" style="margin-top:0.35rem" value="${escapeHtmlJS(balDisplay)}">
          </div>
          <p id="rw-diff-preview" aria-live="polite" class="text-xs font-semibold text-slate-500 dark:text-slate-400"></p>
          ${offlineBanner}
          <p class="text-xs leading-relaxed text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('wallet.reconcile_hint'))}</p>
        </div>`,
      showCancelButton: true,
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      didOpen: () => {
        bindSignedNominalField(document.getElementById('rw-actual'), updateDiffPreview);
        updateDiffPreview();
      },
      preConfirm: () => {
        const el = document.getElementById('rw-actual');
        const actual = parseSignedNominalField(el ? el.value : '');
        if (!Number.isFinite(actual)) { Swal.showValidationMessage(t('wallet.balance_number')); return false; }
        const delta = Math.round((actual - recorded) * 100) / 100;
        if (delta === 0) { Swal.showValidationMessage(t('wallet.reconcile_no_diff')); return false; }
        return { actual, delta };
      }
    });
    if (!res.isConfirmed || !res.value) return;
    const { actual, delta } = res.value;
    const tipe = delta > 0 ? 'Pemasukan' : 'Pengeluaran';
    const note = `Rekonsiliasi saldo ${w.name}: ${moneyOf(recorded, currencyOf(w))} -> ${moneyOf(actual, currencyOf(w))}`;
    try {
      const data = await callServer('api_addTransaction', {
        tanggal: localToday(),
        tipe,
        kategori: 'Penyesuaian Saldo',
        nominal: Math.abs(delta),
        keterangan: note,
        walletId: w.id
      });
      await refreshFromServer(data);
      Swal.fire({ icon: 'success', title: t('wallet.recorded'), text: note, timer: 1800, showConfirmButton: false, customClass: { popup: getSwalClass() } });
    } catch (e) {
      showActionError(e);
    }
  }

  async function editWallet(id) {
    const w = (DB.wallets || []).find((x) => x.id === id);
    if (!w) return;
    const bal = walletBalances()[id] || 0;
    const roundedBal = Math.round(bal);
    const balDisplay = (roundedBal < 0 ? '-' : '') + (formatNominalInputValue(Math.abs(roundedBal)) || '0');
    const res = await Swal.fire({
      title: t('wallet.edit_title').replace('{name}', () => escapeHtmlJS(w.name)),
      html: `
        <div class="text-left space-y-3">
          <div>
            <label for="wl-name" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('wallet.name'))}</label>
            <input id="wl-name" class="swal2-input" style="margin-top:0.35rem" value="${escapeHtmlJS(w.name)}" placeholder="Nama dompet">
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label for="wl-kind" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('wallet.kind_label'))}</label>
              <select id="wl-kind" class="swal2-input" style="margin-top:0.35rem">
                <option value="bank" ${w.kind === 'bank' ? 'selected' : ''}>${escapeHtmlJS(t('wallet.kind_bank'))}</option>
                <option value="ewallet" ${w.kind === 'ewallet' ? 'selected' : ''}>${escapeHtmlJS(t('wallet.kind_ewallet'))}</option>
                <option value="cash" ${w.kind === 'cash' ? 'selected' : ''}>${escapeHtmlJS(t('wallet.kind_cash'))}</option>
                <option value="credit_card" ${w.kind === 'credit_card' ? 'selected' : ''}>Kartu Kredit</option>
                <option value="paylater" ${w.kind === 'paylater' ? 'selected' : ''}>PayLater</option>
              </select>
            </div>
            <div>
              <label for="wl-bal" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('wallet.balance_now'))}</label>
              <input id="wl-bal" type="text" inputmode="text" class="swal2-input tabular-nums" style="margin-top:0.35rem" value="${escapeHtmlJS(balDisplay)}" placeholder="Saldo sekarang (Rp)">
            </div>
          </div>
          <div>
            <label for="wl-currency" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('wallet.currency'))}</label>
            <select id="wl-currency" class="swal2-input" style="margin-top:0.35rem" disabled aria-describedby="wl-currency-hint">${currencyOptionsHtml(currencyOf(w))}</select>
            <p id="wl-currency-hint" class="text-xs leading-relaxed text-slate-500 dark:text-slate-400 mt-1">${escapeHtmlJS(t('wallet.currency_locked'))}</p>
          </div>
          ${buildCreditFieldsHtml(w)}
          <p class="text-xs leading-relaxed text-slate-600 dark:text-slate-300 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80">${escapeHtmlJS(t('wallet.balance_hint'))}</p>
        </div>`,
      showCancelButton: true,
      showDenyButton: (DB.wallets || []).length > 1,
      denyButtonText: t('wallet.delete_btn'),
      denyButtonColor: '#e11d48',
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      didOpen: () => { bindSignedNominalField(document.getElementById('wl-bal')); wireCreditFields('wl-kind'); },
      preConfirm: () => {
        const name = document.getElementById('wl-name').value.trim();
        const kind = document.getElementById('wl-kind').value;
        const b = parseSignedNominalField(document.getElementById('wl-bal').value);
        if (!name) { Swal.showValidationMessage(t('wallet.name_required')); return false; }
        if (!isFinite(b)) { Swal.showValidationMessage(t('wallet.balance_number')); return false; }
        const cf = readCreditFields(kind);
        if (cf.error) { Swal.showValidationMessage(cf.error); return false; }
        // Saldo awal hanya disentuh bila user benar-benar mengubah
        // field saldo dari nilai tampil awal (roundedBal). Edit nama/
        // jenis/kredit saja tidak boleh mengirim openingBalance:
        // dompet legacy bersaldo awal negatif (keadaan nyata yang
        // diakui sistem) akan selalu ditolak API ("Saldo awal dompet
        // tidak valid") sehingga tidak bisa di-rename sama sekali,
        // dan pembulatan tampilan bisa membuat saldo awal baru
        // sedikit negatif pada dompet bersaldo awal kecil.
        const balanceChanged = b !== roundedBal;
        let openingBalance;
        if (balanceChanged) {
          openingBalance = (Number(w.openingBalance) || 0) + (b - bal);
          if (openingBalance < 0) {
            Swal.showValidationMessage(t('wallet.balance_opening_negative'));
            return false;
          }
        }
        return { name, kind, balance: b, ...(balanceChanged ? { openingBalance } : {}), ...(isCreditWalletKind(kind) || isCreditWalletKind(w.kind) ? cf : {}) };
      }
    });
    if (res.isDenied) { await deleteWalletUI(id, w.name); return; }
    if (!res.isConfirmed || !res.value) return;
    try {
      // Optimistic locking (Gelombang 7c): kirim versi + snapshot
      // dompet yang sedang diedit; konflik ditangani lewat dialog.
      const wBase = Object.assign({}, w);
      const sc = (typeof window !== 'undefined' && window.__mkFeat && window.__mkFeat.syncConflict) || null;
      let data;
      try {
        data = await callServer('api_updateWallet', id,
          {
            name: res.value.name,
            kind: res.value.kind,
            ...('openingBalance' in res.value ? { openingBalance: res.value.openingBalance } : {}),
            ...('creditLimit' in res.value ? {
              creditLimit: res.value.creditLimit,
              billingDay: res.value.billingDay,
              dueDay: res.value.dueDay
            } : {}),
            __base: wBase
          },
          w.version);
      } catch (e) {
        if (!sc) throw e;
        const r = await sc.handleOnlineConflict(e, callServer, refreshFromServer);
        if (!r.handled) throw e;
        data = r.result;
      }
      if (!data) return;
      await refreshFromServer(data);
      if (String(DB.primaryBankWalletId || '') === String(id) && res.value.kind !== 'bank') {
        const primarySettingError = await clearPrimaryBankWalletSafely();
        Swal.fire({
          icon: primarySettingError ? 'warning' : 'info',
          title: 'Dompet utama dihapus',
          text: primarySettingError
            ? t('wallet.primary_clear_failed')
            : 'Jenis dompet diubah dari bank, jadi Cashflow Runway kembali memakai total semua dompet.',
          timer: primarySettingError ? undefined : 2400,
          showConfirmButton: Boolean(primarySettingError),
          customClass: { popup: getSwalClass() }
        });
      }
    } catch (e) {
      showActionError(e);
    }
  }

  // preset (Gelombang 3, duplikat transfer): {fromWallet, toWallet,
  // nominal, fee, keterangan, duplicateFromDate} — modal terisi salinan
  // KEDUA sisi dengan tanggal hari ini; belum tersimpan sampai Simpan.
  async function openTransferModal(kind, presetToId, presetAmount, preset) {
    const ws = DB.wallets || [];
    if (ws.length < 2) {
      Swal.fire({ icon: 'info', title: t('wallet.need_two'), text: t('wallet.need_two_text'), customClass: { popup: getSwalClass() } });
      return;
    }
    const isPayCredit = kind === 'pay_credit' && presetToId && ws.some((w) => w.id === presetToId);
    const primaryBank = (DB.primaryBankWalletId && ws.find((w) => w.id === DB.primaryBankWalletId && w.id !== presetToId)) || null;
    const presetFrom = preset && ws.find((w) => String(w.id) === String(preset.fromWallet));
    const presetTo = preset && ws.find((w) => String(w.id) === String(preset.toWallet));
    const fromWallet = presetFrom || (isPayCredit
      ? (primaryBank || ws.find((w) => !isCreditWalletKind(w.kind) && w.id !== presetToId) || ws.find((w) => w.id !== presetToId) || ws[0])
      : (kind === 'tarik_tunai' ? (ws.find((w) => w.kind === 'bank') || ws[0]) : ws[0]));
    const toWallet = (presetTo && presetTo.id !== fromWallet.id) ? presetTo : (isPayCredit
      ? ws.find((w) => w.id === presetToId)
      : (kind === 'tarik_tunai'
        ? (ws.find((w) => w.kind === 'cash' && w.id !== fromWallet.id) || ws.find((w) => w.id !== fromWallet.id))
        : ws.find((w) => w.id !== fromWallet.id)));
    const moneyInput = (amount, wallet) => (typeof formatMoneyInputValue === 'function'
      ? formatMoneyInputValue(amount, currencyOf(wallet))
      : formatNominalInputValue(Number(amount) || 0));
    const crossBill = isPayCredit && toWallet && currencyOf(fromWallet) !== currencyOf(toWallet);
    const initNom = preset && Number(preset.nominal) > 0
      ? moneyInput(Number(preset.nominal), fromWallet)
      : ((isPayCredit && !crossBill && Number(presetAmount) > 0) ? moneyInput(Number(presetAmount), fromWallet) : '');
    const initFee = preset && Number(preset.fee) > 0 ? moneyInput(Number(preset.fee), fromWallet) : '';
    const initToNom = preset && Number(preset.toNominal) > 0
      ? moneyInput(Number(preset.toNominal), toWallet)
      : (crossBill && Number(presetAmount) > 0 ? moneyInput(Number(presetAmount), toWallet) : '');
    const initKet = preset ? String(preset.keterangan || '') : (isPayCredit ? ('Bayar tagihan ' + walletName(presetToId)) : '');

    const res = await Swal.fire({
      title: preset ? t('wallet.duplicate_transfer') : (isPayCredit ? 'Bayar Tagihan Kartu / PayLater' : (kind === 'tarik_tunai' ? 'Tarik Tunai' : 'Transfer Antar Dompet')),
      html: `
        <div class="text-left space-y-3">
          ${preset ? `<p role="status" class="p-3 rounded-xl bg-brand/10 border border-brand/30 text-xs font-semibold text-slate-700 dark:text-slate-200">${escapeHtmlJS(t('wallet.duplicate_transfer_notice').replace('{date}', String(preset.duplicateFromDate || '').slice(0, 10)))}</p>` : ''}
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label for="tf-from" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('wallet.transfer_from'))}</label>
              <select id="tf-from" class="swal2-input" style="margin-top:0.35rem">${walletOptions(fromWallet.id, true)}</select>
            </div>
            <div>
              <label for="tf-to" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('wallet.transfer_to'))}</label>
              <select id="tf-to" class="swal2-input" style="margin-top:0.35rem">${walletOptions(toWallet.id, true)}</select>
            </div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label for="tf-nom" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('wallet.amount'))}</label>
              <input id="tf-nom" type="text" inputmode="numeric" value="${escapeHtmlJS(initNom)}" class="swal2-input tabular-nums" style="margin-top:0.35rem" placeholder="Contoh: 500.000">
            </div>
            <div>
              <label for="tf-fee" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('wallet.fee'))}</label>
              <input id="tf-fee" type="text" inputmode="numeric" value="${escapeHtmlJS(initFee)}" class="swal2-input tabular-nums" style="margin-top:0.35rem" placeholder="0">
            </div>
          </div>
          <div id="tf-to-nom-wrap" class="hide">
            <label for="tf-to-nom" id="tf-to-nom-label" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('wallet.amount_received'))}</label>
            <input id="tf-to-nom" type="text" inputmode="decimal" value="${escapeHtmlJS(initToNom)}" class="swal2-input tabular-nums" style="margin-top:0.35rem" placeholder="Contoh: 31,50">
            <p id="tf-rate-preview" aria-live="polite" class="text-xs font-semibold text-slate-500 dark:text-slate-400 mt-1"></p>
          </div>
          <p id="tf-bal-warn" role="alert" class="hide text-xs font-semibold text-rose-600 dark:text-rose-400"></p>
          <div>
            <label for="tf-date" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('wallet.transfer_date'))}</label>
            <input id="tf-date" type="date" class="swal2-input" style="margin-top:0.35rem" value="${localToday()}">
          </div>
          <div>
            <label for="tf-ket" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('wallet.note_optional'))}</label>
            <input id="tf-ket" type="text" value="${escapeHtmlJS(initKet)}" class="swal2-input" style="margin-top:0.35rem" placeholder="Mis. Tarik tunai ATM">
          </div>
        </div>`,
      showCancelButton: true,
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      // Saldo semua dompet tampil di pilihan: ditutup saat app terkunci.
      customClass: { popup: (getSwalClass() + ' mk-sensitive-swal').trim() },
      didOpen: () => {
        bindNominalInputs(['tf-nom', 'tf-fee', 'tf-to-nom']);
        const syncTfDecimal = () => {
          const fromW = ws.find((w) => String(w.id) === String((document.getElementById('tf-from') || {}).value));
          const toW = ws.find((w) => String(w.id) === String((document.getElementById('tf-to') || {}).value));
          const dec = (id, w) => { const el = document.getElementById(id); if (el) el.dataset.currencyDecimal = w && currencyOf(w) !== 'IDR' ? '1' : ''; };
          dec('tf-nom', fromW); dec('tf-fee', fromW); dec('tf-to-nom', toW);
        };
        ['tf-from', 'tf-to'].forEach((id) => { const el = document.getElementById(id); if (el) el.addEventListener('change', syncTfDecimal); });
        syncTfDecimal();
        // Gelombang 6 (U11): peringatan inline bila nominal + biaya
        // melebihi saldo dompet asal — diperbarui tiap ketikan/perubahan
        // dompet, sebelum tombol Simpan ditekan.
        const updateBalWarn = () => {
          const warnEl = document.getElementById('tf-bal-warn');
          const fromEl = document.getElementById('tf-from');
          const nomEl = document.getElementById('tf-nom');
          const feeEl = document.getElementById('tf-fee');
          if (!warnEl || !fromEl || !nomEl || !feeEl) return;
          const nominal = parseFormattedNominal(nomEl.value);
          const fee = parseFormattedNominal(feeEl.value);
          const bal = (walletBalances()[fromEl.value] || 0);
          const total = (Number.isFinite(nominal) ? nominal : 0) + (Number.isFinite(fee) && fee > 0 ? fee : 0);
          if (total > 0 && total > bal) {
            warnEl.textContent = `Melebihi saldo ${walletName(fromEl.value)} (${moneyOf(bal, currencyOf(ws.find((w) => String(w.id) === String(fromEl.value))))})`;
            warnEl.classList.remove('hide');
          } else {
            warnEl.textContent = '';
            warnEl.classList.add('hide');
          }
        };
        ['tf-nom', 'tf-fee'].forEach((id) => document.getElementById(id)?.addEventListener('input', updateBalWarn));
        document.getElementById('tf-from')?.addEventListener('change', updateBalWarn);
        updateBalWarn();
        // G5: field nominal masuk hanya muncul bila mata uang kedua
        // dompet berbeda; kurs tersirat ditampilkan dari dua nominal
        // yang diisi pengguna (tidak pernah ditebak aplikasi).
        const updateCross = () => {
          const fromEl = document.getElementById('tf-from');
          const toEl = document.getElementById('tf-to');
          const wrap = document.getElementById('tf-to-nom-wrap');
          const label = document.getElementById('tf-to-nom-label');
          const preview = document.getElementById('tf-rate-preview');
          if (!fromEl || !toEl || !wrap) return;
          const fromW = ws.find((w) => String(w.id) === String(fromEl.value));
          const toW = ws.find((w) => String(w.id) === String(toEl.value));
          const fromCur = currencyOf(fromW); const toCur = currencyOf(toW);
          const cross = fromCur !== toCur;
          wrap.classList.toggle('hide', !cross);
          if (label) label.textContent = t('wallet.amount_received_cur').replace('{cur}', toCur);
          const nom = parseMoneyField((document.getElementById('tf-nom') || {}).value, fromCur);
          const toNom = parseMoneyField((document.getElementById('tf-to-nom') || {}).value, toCur);
          if (preview) {
            preview.textContent = cross && nom > 0 && toNom > 0
              ? t('wallet.implied_rate').replace('{from}', fromCur).replace('{to}', toCur)
                .replace('{rate}', (toNom / nom).toLocaleString('id-ID', { maximumFractionDigits: 6 }))
              : (cross ? t('wallet.cross_hint') : '');
          }
        };
        ['tf-from', 'tf-to'].forEach((id) => document.getElementById(id)?.addEventListener('change', updateCross));
        ['tf-nom', 'tf-to-nom'].forEach((id) => document.getElementById(id)?.addEventListener('input', updateCross));
        updateCross();
      },
      preConfirm: () => {
        const from = document.getElementById('tf-from').value;
        const to = document.getElementById('tf-to').value;
        const fromW = ws.find((w) => String(w.id) === String(from));
        const toW = ws.find((w) => String(w.id) === String(to));
        const fromCur = currencyOf(fromW); const toCur = currencyOf(toW);
        const nominal = parseMoneyField(document.getElementById('tf-nom').value, fromCur);
        const tanggal = (document.getElementById('tf-date').value || '').slice(0, 10) || localToday();
        const rawFee = parseMoneyField(document.getElementById('tf-fee').value, fromCur);
        if (from === to) { Swal.showValidationMessage(t('wallet.same_wallet')); return false; }
        if (!Number.isFinite(nominal) || nominal <= 0) { Swal.showValidationMessage(t('wallet.nominal_above_zero')); return false; }
        let toNominal = null;
        if (fromCur !== toCur) {
          toNominal = parseMoneyField((document.getElementById('tf-to-nom') || {}).value, toCur);
          if (!Number.isFinite(toNominal) || toNominal <= 0) {
            Swal.showValidationMessage(t('wallet.amount_received_required').replace('{cur}', toCur));
            return false;
          }
        }
        // Gelombang 6 (U11): tolak sebelum submit bila nominal + biaya
        // melebihi saldo dompet asal (server tetap memeriksa ulang).
        const feeAmt = Number.isFinite(rawFee) && rawFee > 0 ? rawFee : 0;
        const fromBal = (walletBalances()[from] || 0);
        if (nominal + feeAmt > fromBal) { Swal.showValidationMessage(`Nominal melebihi saldo ${walletName(from)} (${moneyOf(fromBal, fromCur)})`); return false; }
        return {
          fromWallet: from, toWallet: to, nominal, toNominal, tanggal,
          fee: Number.isFinite(rawFee) && rawFee > 0 ? rawFee : 0,
          keterangan: document.getElementById('tf-ket').value.trim()
        };
      }
    });
    if (!res.isConfirmed || !res.value) return;
    const f = ws.find((w) => w.id === res.value.fromWallet);
    const t2 = ws.find((w) => w.id === res.value.toWallet);
    const k = (f && t2 && f.kind === 'bank' && t2.kind === 'cash') ? 'tarik_tunai' : 'transfer';
    try {
      await refreshFromServer(await callServer('api_addTransfer', { ...res.value, kind: k, tanggal: res.value.tanggal || localToday() }));
      Swal.fire({ icon: 'success', title: t('wallet.recorded'), timer: 1000, showConfirmButton: false, customClass: { popup: getSwalClass() } });
    } catch (e) {
      showActionError(e);
    }
  }

  // Sprint 1 UX (v3.20.34) Fase 2 — pemilih Dompet Utama untuk view
  // Pengaturan: daftar dompet bank (hanya bank yang bisa jadi acuan
  // Cashflow Runway); pilih lalu setPrimaryBankWallet yang sudah ada.
  async function openPrimaryWalletPicker() {
    const banks = (DB.wallets || []).filter((w) => String(w.kind || '') === 'bank' && currencyOf(w) === 'IDR');
    if (!banks.length) {
      const res = await Swal.fire({
        icon: 'info', title: t('wallet.no_bank'), text: t('wallet.pick_primary_text'),
        showCancelButton: true, confirmButtonText: t('wallet.add_title'), cancelButtonText: t('btn.tutup'),
        customClass: { popup: getSwalClass() }
      });
      if (res.isConfirmed) addWallet();
      return;
    }
    const current = DB.primaryBankWalletId || '';
    const res = await Swal.fire({
      title: t('wallet.pick_primary'),
      html: `<div class="text-left space-y-2">` + banks.map((w) => `
        <label class="flex items-center gap-3 p-3 rounded-2xl border ${w.id === current ? 'border-brand bg-brand/5' : 'border-slate-200 dark:border-slate-700'} cursor-pointer">
          <input type="radio" name="mk-primary-wallet" value="${escapeHtmlJS(w.id)}" ${w.id === current ? 'checked' : ''} class="w-4 h-4 accent-brand shrink-0">
          <span class="min-w-0"><span class="block text-sm font-bold text-slate-800 dark:text-white truncate">${escapeHtmlJS(w.name)}</span>
          <span class="block text-xs text-slate-500 dark:text-slate-400 tabular-nums">${moneyOf(walletBalances()[w.id] || 0, currencyOf(w))}</span></span>
        </label>`).join('') + `<p class="text-xs text-slate-500 dark:text-slate-400 px-1">${escapeHtmlJS(t('wallet.pick_primary_text'))}</p></div>`,
      showCancelButton: true,
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      preConfirm: () => (document.querySelector('input[name="mk-primary-wallet"]:checked') || {}).value || ''
    });
    if (!res.isConfirmed || !res.value) return;
    await setPrimaryBankWallet(res.value);
    if (typeof root.renderSettingsPrimaryWallet === 'function') root.renderSettingsPrimaryWallet();
  }

  // Gelombang 3: duplikat transfer membuka modal transfer terisi
  // kedua sisi (asal, tujuan, nominal, biaya, catatan) tanggal hari
  // ini. Top-up aset tidak punya dompet tujuan — tidak ditebak,
  // pengguna diarahkan ke alur top-up aset yang sudah ada.
  function duplicateTransfer(id) {
    const x = (DB.transfers || []).find((tr) => String(tr.id) === String(id));
    if (!x) return;
    if (!x.toWallet) {
      Swal.fire({
        icon: 'info', title: t('wallet.duplicate_transfer'),
        text: t('wallet.duplicate_transfer_asset'),
        confirmButtonText: t('btn.tutup'), customClass: { popup: getSwalClass() }
      });
      return;
    }
    openTransferModal(x.kind === 'tarik_tunai' ? 'tarik_tunai' : 'transfer', null, null, {
      fromWallet: x.fromWallet, toWallet: x.toWallet, nominal: x.nominal,
      toNominal: x.toNominal || null,
      fee: x.fee || 0, keterangan: x.keterangan || '', duplicateFromDate: x.tanggal
    });
  }

  function deleteTransfer(id) {
    Swal.fire({
      title: t('wallet.delete_transfer_title'), text: t('wallet.delete_transfer_text'), icon: 'warning',
      showCancelButton: true, confirmButtonColor: '#ef4444', confirmButtonText: t('btn.ya_hapus'), cancelButtonText: t('btn.batal'), customClass: { popup: getSwalClass() }
    }).then(async (r) => {
      if (!r.isConfirmed) return;
      try {
        await refreshFromServer(await callServer('api_deleteTransfer', id));
      } catch (e) {
        showActionError(e);
      }
    });
  }

  // G8: chip "kurs basi" di kartu Dompet (#walletFxStaleChip).
  // Gerbang murah di modul eager ini: tanpa dompet valas tidak ada
  // modul ui-kurs-usulan.js yang diunduh dan tidak ada query kurs.
  function renderWalletFxStaleChip() {
    const el = document.getElementById('walletFxStaleChip');
    if (!el) return undefined;
    const core = root.FinanceAnalysisCore;
    const hasForeign = Boolean(root.isDataReady) && ((root.DB && root.DB.wallets) || []).some((w) => {
      if (!w) return false;
      const code = core && typeof core.walletCurrency === 'function'
        ? core.walletCurrency(w) : String(w.currency || 'IDR').trim().toUpperCase();
      return code !== 'IDR';
    });
    if (!hasForeign) {
      el.classList.add('hide');
      el.textContent = '';
      return undefined;
    }
    if (root.mkKursUsulan && typeof root.mkKursUsulan.renderStaleChip === 'function') return root.mkKursUsulan.renderStaleChip();
    if (!root.mkLazy || typeof root.mkLazy.ensureModules !== 'function') return undefined;
    return root.mkLazy.ensureModules(['ui-kurs-usulan.js']).then(() => {
      if (root.mkKursUsulan && typeof root.mkKursUsulan.renderStaleChip === 'function') return root.mkKursUsulan.renderStaleChip();
      return undefined;
    }).catch((e) => { console.error('fx stale chip (lazy) err:', e); });
  }
  if (root.mkLazyRender && typeof root.mkLazyRender.register === 'function') {
    root.mkLazyRender.register('dashboard', 'renderWalletFxStaleChip', renderWalletFxStaleChip);
  }

  // G5: kurs manual per pengguna. Hanya mata uang yang benar-benar
  // dipakai dompet pengguna yang ditampilkan; kosong = tidak ada
  // konversi (saldo tetap tampil terpisah). Tanggal kurs dicatat
  // hari ini setiap kali diubah supaya labelnya jujur.
  async function openCurrencyRatesModal() {
    const foreign = [...new Set((DB.wallets || []).map(currencyOf).filter((c) => c !== 'IDR'))].sort();
    if (!foreign.length) {
      Swal.fire({ icon: 'info', title: t('currency.edit_rates'), text: t('currency.no_foreign'), confirmButtonText: t('btn.tutup'), customClass: { popup: getSwalClass() } });
      return;
    }
    const rates = DB.currencyRates || {};
    const fields = foreign.map((code) => {
      const entry = rates[code] || {};
      const val = entry.rate ? String(entry.rate).replace('.', ',') : '';
      const dateText = entry.updatedAt ? t('currency.rate_date').replace('{date}', entry.updatedAt) : '';
      return `<div>
        <label for="rate-${code}" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">1 ${code} = Rp</label>
        <input id="rate-${code}" type="text" inputmode="decimal" value="${escapeHtmlJS(val)}" placeholder="${escapeHtmlJS(t('currency.rate_placeholder'))}" class="swal2-input tabular-nums" style="margin-top:0.35rem">
        ${dateText ? `<p class="text-xs text-slate-500 dark:text-slate-400 mt-1">${escapeHtmlJS(dateText)}</p>` : ''}
      </div>`;
    }).join('');
    const res = await Swal.fire({
      title: t('currency.edit_rates'),
      html: `<div class="text-left space-y-3">
        <p class="text-xs leading-relaxed text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('currency.rates_hint'))}</p>
        ${fields}
      </div>`,
      showCancelButton: true,
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      preConfirm: () => {
        const out = Object.assign({}, rates);
        for (const code of foreign) {
          const raw = String((document.getElementById('rate-' + code) || {}).value || '').trim();
          if (!raw) { delete out[code]; continue; }
          const rate = parseMoneyField(raw, 'IDR');
          if (!Number.isFinite(rate) || rate <= 0) {
            Swal.showValidationMessage(t('currency.rate_invalid').replace('{cur}', code));
            return false;
          }
          const prev = rates[code] || {};
          out[code] = {
            rate,
            updatedAt: prev.rate === rate && prev.updatedAt ? prev.updatedAt : localToday(),
            source: 'manual'
          };
        }
        return out;
      }
    });
    if (!res.isConfirmed || !res.value) return;
    try {
      await refreshFromServer(await callServer('api_saveCurrencyRates', res.value));
      Swal.fire({ icon: 'success', title: t('wallet.recorded'), timer: 1200, showConfirmButton: false, customClass: { popup: getSwalClass() } });
    } catch (e) {
      showActionError(e);
    }
  }

  Object.assign(root, {
    showAllWalletTransfers,
    localToday,
    openCurrencyRatesModal,
    cycleOfDate,
    txCashEffect,
    walletBalances,
    walletName,
    walletKindLabel,
    currencyOf,
    moneyOf,
    currencyOptionsHtml,
    walletOptions,
    fillWalletSelect,
    renderWallets,
    addWallet,
    editWallet,
    reconcileWalletBalance,
    setPrimaryBankWallet,
    openPrimaryWalletPicker,
    deleteWalletUI,
    openTransferModal,
    duplicateTransfer,
    deleteTransfer
  });
})(typeof window !== 'undefined' ? window : globalThis);
