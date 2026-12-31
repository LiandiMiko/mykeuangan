// @depends-on: error-messages.js, finance-analysis-core.js, finance-pro.js, ui-state.js, ui-wallets.js, ui-form.js
/* global DB, Swal, callServer, refreshFromServer, formatRupiah, formatMoney, escapeHtmlJS, renderHtml, getSwalClass, showActionError, walletBalances, walletKindLabel, openTransferModal, localToday, parseFormattedNominal, bindNominalInputs, formatNominalInputValue, formatMoneyInputValue, t, mkActionAttrs */
/* ============================================================
   PAYLATER & KARTU KREDIT — v3.40, modul lazy halaman Utang

   Model satu-satunya: dompet ber-kind credit_card/paylater.
   - Belanja dicatat sebagai Pengeluaran biasa dengan walletId dompet
     kredit: masuk total belanja + budget, saldo dompet kredit turun
     (= tagihan naik), dompet kas tidak tersentuh.
   - Bayar tagihan = transfer kas -> dompet kredit (pay_credit yang
     sudah ada): kas turun, tagihan turun, kekayaan bersih tetap.
   - Total kas/utang memakai FinanceAnalysisCore.headlineTotals:
     tagihan dipindah dari kas ke utang, tidak dihitung dua kali.
   - Entitas lama "UtangApp - Nama" bisa dipindah ke dompet PayLater
     bernama sama lewat SATU transaksi Pengeluaran kategori entitas
     itu di dompet baru (non-arus: bukan belanja, kas tetap).
   Semua penulisan hanya sesudah konfirmasi eksplisit pengguna.
   ============================================================ */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports && typeof require === 'function';
  const core = isNode ? require('./finance-analysis-core.js') : root.FinanceAnalysisCore;

  const MIGRATION_NOTE = 'Dipindah ke dompet PayLater';
  const SIM_TENORS = [3, 6, 12];
  const MAX_PRINCIPAL = 999999999999;
  const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

  const tr = (key) => (typeof t === 'function' ? t(key) : key);
  const esc = (s) => (typeof escapeHtmlJS === 'function' ? escapeHtmlJS(s) : String(s == null ? '' : s));
  const rp = (n) => (typeof formatRupiah === 'function'
    ? formatRupiah(Math.round(Number(n) || 0)).replace(',00', '')
    : 'Rp ' + Math.round(Number(n) || 0));
  // Isi {kunci} di SEMUA kemunculan; split/join supaya nama pengguna
  // berisi "$&" tidak ditafsir sebagai pola String.replace.
  const fill = (key, vars) => Object.keys(vars || {}).reduce(
    (s, k) => s.split('{' + k + '}').join(String(vars[k])), tr(key));

  function isCreditKind(kind) {
    const k = String(kind || '').trim().toLowerCase();
    return k === 'credit_card' || k === 'paylater';
  }

  function pad2(n) { return String(n).padStart(2, '0'); }
  function daysIn(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function isoOf(y, m, d) { return y + '-' + pad2(m) + '-' + pad2(Math.min(d, daysIn(y, m))); }
  function shiftMonth(y, m, delta) {
    const idx = y * 12 + (m - 1) + delta;
    return [Math.floor(idx / 12), (idx % 12) + 1];
  }
  function addDays(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d) + n * 86400000).toISOString().slice(0, 10);
  }
  function validDay(v) {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= 31 ? n : null;
  }

  // Jatuh tempo untuk tagihan yang dicetak di statementDate: tanggal
  // dueDay pertama SESUDAH tanggal cetak (cetak 20 -> tempo 5 bulan
  // depan; cetak 5 -> tempo 25 bulan yang sama).
  function dueAfterStatement(statementDate, dueDay) {
    const due = validDay(dueDay);
    if (!due || !ISO_DAY.test(statementDate)) return '';
    const [y, m] = statementDate.split('-').map(Number);
    const same = isoOf(y, m, due);
    if (same > statementDate) return same;
    const [ny, nm] = shiftMonth(y, m, 1);
    return isoOf(ny, nm, due);
  }

  // Periode tagihan berjalan dari tanggal cetak (billing_day): sehari
  // sesudah cetak terakhir s.d. cetak berikutnya. Hari di-clamp ke
  // akhir bulan (cetak 31 di Februari = 28/29). Murni komponen ISO,
  // jadi hasilnya sama di zona waktu mana pun.
  function creditCycle(billingDay, dueDay, today) {
    const bill = validDay(billingDay);
    const todayIso = ISO_DAY.test(String(today || '')) ? String(today).slice(0, 10) : '';
    if (!bill || !todayIso) return null;
    const [y, m] = todayIso.split('-').map(Number);
    const thisStatement = isoOf(y, m, bill);
    let nextStatement;
    let lastStatement;
    if (todayIso <= thisStatement) {
      nextStatement = thisStatement;
      const [py, pm] = shiftMonth(y, m, -1);
      lastStatement = isoOf(py, pm, bill);
    } else {
      lastStatement = thisStatement;
      const [ny, nm] = shiftMonth(y, m, 1);
      nextStatement = isoOf(ny, nm, bill);
    }
    return {
      periodStart: addDays(lastStatement, 1),
      periodEnd: nextStatement,
      statementDate: nextStatement,
      dueDate: dueAfterStatement(nextStatement, dueDay),
      lastStatementDate: lastStatement,
      lastDueDate: dueAfterStatement(lastStatement, dueDay)
    };
  }

  // Belanja (Pengeluaran non-utang) di dompet ini dalam rentang tanggal.
  function spendInRange(transactions, walletId, start, end) {
    let total = 0;
    (Array.isArray(transactions) ? transactions : []).forEach((tx) => {
      if (!tx || String(tx.walletId || '') !== String(walletId) || tx.tipe !== 'Pengeluaran') return;
      if (core && core.isNonFlowCategory(tx.kategori)) return;
      const d = String(tx.tanggal || '').slice(0, 10);
      if (d >= start && d <= end) total += Number(tx.nominal) || 0;
    });
    return Math.round(total);
  }

  // Minimal bayar ala kartu kredit: nilai terbesar antara persen tagihan
  // dan nominal minimum, tidak melebihi tagihan. Tanpa pengaturan =
  // tidak dikarang (amount null). C2: hitung dalam unit minor mata uang
  // dompet (sen untuk USD/SGD, rupiah penuh untuk IDR), jadi tagihan
  // $12.40 tidak tampil $12.00. Bagian persen dibulatkan ke atas.
  function currencyUnit(currency) {
    const decimals = core && typeof core.currencyDecimals === 'function' ? core.currencyDecimals(currency || 'IDR') : 0;
    return Math.pow(10, decimals);
  }
  // Nominal ke presisi mata uang dompet: sen untuk USD/SGD, bulat untuk
  // IDR/JPY. NaN tetap NaN supaya validasi strict menolaknya.
  function roundToCurrency(amount, currency) {
    const n = Number(amount);
    if (!Number.isFinite(n)) return NaN;
    const unit = currencyUnit(currency);
    return Math.round(n * unit) / unit;
  }

  function minimumPayment(bill, meta, currency) {
    const unit = currencyUnit(currency);
    const minor = (n) => Math.round((Number(n) || 0) * unit);
    const b = Math.max(0, minor(bill));
    const pct = meta && Number(meta.minPayPct) > 0 ? Number(meta.minPayPct) : null;
    const fixed = meta && Number(meta.minPayAmount) > 0 ? minor(meta.minPayAmount) : null;
    if (pct === null && fixed === null) return { amount: null, pctPart: null, fixedPart: null, configured: false };
    if (!b) return { amount: 0, pctPart: 0, fixedPart: fixed === null ? null : fixed / unit, configured: true };
    const pctPart = pct !== null ? Math.ceil(b * pct / 100 - 1e-9) : 0;
    return {
      amount: Math.min(b, Math.max(pctPart, fixed || 0)) / unit,
      pctPart: pct !== null ? pctPart / unit : null,
      fixedPart: fixed === null ? null : fixed / unit,
      configured: true
    };
  }

  // Simulasi cicilan bunga/biaya FLAT per bulan dari pokok awal (pola
  // umum cicilan PayLater/kartu kredit). Perkiraan: penyedia bisa memakai
  // metode lain, biaya admin, atau pembulatan berbeda.
  function simulateInstallment(principal, tenor, ratePctMonthly) {
    const p = Math.round(Number(principal));
    const n = Math.trunc(Number(tenor));
    const r = Number(ratePctMonthly);
    if (!Number.isFinite(p) || p <= 0 || p > MAX_PRINCIPAL) return { ok: false, reason: 'principal' };
    if (SIM_TENORS.indexOf(n) === -1) return { ok: false, reason: 'tenor' };
    if (!Number.isFinite(r) || r < 0 || r > 20) return { ok: false, reason: 'rate' };
    const totalInterest = Math.round(p * (r / 100) * n);
    const totalPay = p + totalInterest;
    return { ok: true, principal: p, tenor: n, ratePctMonthly: r, monthly: Math.ceil(totalPay / n), totalInterest, totalPay };
  }

  // Saldo entitas utang "<group> - <nama>" — rumus sama dengan
  // web/ui-debts.js computeDebtBalances (IDR saja).
  function entityTransactions(transactions, wallets, group, name) {
    const g = String(group || '').toLowerCase();
    return (Array.isArray(transactions) ? transactions : []).filter((tx) => {
      if (!tx || (core && !core.isIdrTx(tx, wallets || []))) return false;
      const mm = /^(UtangApp|UtangPerson|Piutang) - (.+)$/i.exec(String(tx.kategori || ''));
      return Boolean(mm) && mm[1].toLowerCase() === g && mm[2] === name;
    });
  }
  function entityDebtBalance(transactions, wallets, group, name) {
    const g = String(group || '').toLowerCase();
    let bal = 0;
    entityTransactions(transactions, wallets, group, name).forEach((tx) => {
      const n = Number(tx.nominal) || 0;
      bal += g === 'piutang' ? (tx.tipe === 'Pengeluaran' ? n : -n) : (tx.tipe === 'Pemasukan' ? n : -n);
    });
    return Math.round(bal);
  }

  // Review keamanan (F1): kunci idempoten DETERMINISTIK dari keadaan
  // entitas di server. Dua perangkat yang membaca keadaan yang sama lalu
  // sama-sama menekan "Pindahkan" mengirim kunci yang sama, dan indeks
  // unik (user_id, idempotency_key) hanya menyimpan satu baris.
  function migrationIdempotencyKey(name, transactions, wallets, remaining) {
    const fp = isNode ? require('./finance-pro.js') : root.FinancePro;
    const rows = entityTransactions(transactions, wallets, 'UtangApp', name)
      .map((tx) => [String(tx.id || ''), tx.tipe, Number(tx.nominal) || 0, String(tx.tanggal || '').slice(0, 10)].join(':'))
      .sort();
    return 'mk-utangapp-paylater-' + fp.stableHash(String(name)) + '-' + fp.stableHash(rows.join('|') + '#' + Math.round(Number(remaining) || 0));
  }

  // Bandingkan rencana di dialog dengan rencana dari data server segar.
  // Beda sedikit pun (sisa, buat/pakai dompet) = batal, minta konfirmasi
  // ulang: pengguna tidak boleh memindah angka yang tidak ia lihat.
  function compareFreshMigration(draft, fresh) {
    if (!fresh || !fresh.ok) return { ok: false, reason: 'changed', remaining: fresh && fresh.remaining };
    if (draft.remaining > 0 && fresh.remaining <= 0) return { ok: false, reason: 'settled', remaining: 0 };
    if (fresh.remaining !== draft.remaining
      || Boolean(fresh.createWallet) !== Boolean(draft.createWallet)
      || (fresh.reuseWalletId || null) !== (draft.reuseWalletId || null)) {
      return { ok: false, reason: 'changed', remaining: fresh.remaining };
    }
    return { ok: true };
  }

  function findCreditWalletByName(wallets, name) {
    const key = String(name || '').trim().toLocaleLowerCase();
    return (Array.isArray(wallets) ? wallets : []).find((w) => w && isCreditKind(w.kind)
      && (!core || core.walletCurrency(w) === 'IDR')
      && String(w.name || '').trim().toLocaleLowerCase() === key) || null;
  }

  // Rencana pindah entitas UtangApp -> dompet PayLater. Tidak menulis
  // apa pun; UI menjalankannya sesudah konfirmasi. Dompet baru tidak
  // boleh menjadi dompet PERTAMA (penampung transaksi tanpa dompet di
  // computeWalletBalances), jadi wajib sudah ada dompet lain.
  function planEntityToPaylater(opts) {
    const o = opts || {};
    const name = String(o.name || '').trim();
    const wallets = Array.isArray(o.wallets) ? o.wallets : [];
    if (!name || name.length > 80) return { ok: false, reason: 'name' };
    const existing = findCreditWalletByName(wallets, name);
    if (!existing && !wallets.length) return { ok: false, reason: 'no_wallet' };
    const remaining = Math.max(0, Math.round(Number(o.balance) || 0));
    const today = ISO_DAY.test(String(o.today || '')) ? String(o.today).slice(0, 10) : '';
    const limits = o.limits || {};
    const createWallet = existing ? null : {
      name, kind: 'paylater', currency: 'IDR', openingBalance: 0,
      creditLimit: Number(limits.creditLimit) > 0 ? Math.round(Number(limits.creditLimit)) : null,
      billingDay: validDay(limits.billingDay),
      dueDay: validDay(limits.dueDay)
    };
    const transaction = remaining > 0 ? {
      tanggal: today, tipe: 'Pengeluaran', kategori: 'UtangApp - ' + name,
      nominal: remaining, keterangan: MIGRATION_NOTE, walletId: existing ? existing.id : ''
    } : null;
    return { ok: true, name, remaining, reuseWalletId: existing ? existing.id : null, createWallet, transaction };
  }

  // Ringkasan kartu per dompet kredit (urutan = urutan dompet).
  function creditWalletRows(wallets, balances, metaMap, today) {
    return (Array.isArray(wallets) ? wallets : []).filter((w) => w && isCreditKind(w.kind)).map((w) => {
      const bal = Number(balances && balances[w.id]) || 0;
      const summary = core.computeCreditWalletSummary(w, bal, today);
      const meta = metaMap && typeof metaMap === 'object' ? metaMap[w.id] : null;
      return {
        wallet: w,
        currency: core.walletCurrency(w),
        balance: bal,
        bill: summary.usedAmount,
        overpaid: bal > 0 ? bal : 0,
        summary,
        minPay: minimumPayment(summary.usedAmount, meta, core.walletCurrency(w)),
        cycle: creditCycle(summary.billingDay, summary.dueDay, today)
      };
    });
  }

  /* ---------------------------- UI ---------------------------- */

  function sensitiveSwalClass() {
    const base = typeof getSwalClass === 'function' ? getSwalClass() : '';
    return (base + ' mk-sensitive-swal').trim();
  }
  function walletsNow() { return (typeof DB !== 'undefined' && Array.isArray(DB.wallets)) ? DB.wallets : []; }
  function balancesNow() { return typeof walletBalances === 'function' ? walletBalances() : {}; }
  function todayNow() {
    if (typeof localToday === 'function') return localToday();
    const d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function metaNow() { return (typeof DB !== 'undefined' && DB.creditWalletMeta && typeof DB.creditWalletMeta === 'object') ? DB.creditWalletMeta : {}; }
  function moneyIn(amount, currency) {
    if (currency === 'IDR' || typeof formatMoney !== 'function') return rp(amount);
    return formatMoney(amount, currency);
  }
  function fmtDate(iso) {
    if (!ISO_DAY.test(String(iso || ''))) return '';
    const [y, m, d] = iso.split('-').map(Number);
    const loc = typeof localStorage !== 'undefined' && localStorage.getItem('lang') === 'en' ? 'en-GB' : 'id-ID';
    return new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
  }

  function dueText(summary) {
    if (!summary.nextDueDate) return tr('kredit.due_unset');
    const when = summary.daysUntilDue === 0 ? tr('kredit.due_today')
      : fill('kredit.due_in', { n: summary.daysUntilDue });
    return fill('kredit.due_next', { date: fmtDate(summary.nextDueDate) }) + ' · ' + when;
  }

  function buildCreditCard(row) {
    const w = row.wallet;
    const s = row.summary;
    const pct = Math.min(100, Math.max(0, s.utilizationPct));
    const barCls = s.status === 'over' ? 'bg-rose-600' : s.status === 'warning' ? 'bg-amber-500' : 'bg-indigo-600 dark:bg-indigo-400';
    const kind = typeof walletKindLabel === 'function' ? walletKindLabel(w.kind) : w.kind;
    // Ikon sama dengan daftar dompet (ui-wallets.js): PayLater
    // hand-coins, kartu kredit ph-wallet (U22: satu ikon dompet).
    const iconCls = String(w.kind) === 'paylater' ? 'ph ph-hand-coins' : 'ph ph-wallet';
    const limitLine = s.creditLimit > 0
      ? `<div class="mt-3">
          <div class="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300">
            <span>${esc(tr('kredit.available'))}</span>
            <span class="tabular-nums font-bold text-slate-800 dark:text-slate-100 mk-privacy-target">${esc(moneyIn(s.availableLimit, row.currency))}</span>
          </div>
          <div class="mt-1.5 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}" aria-label="${esc(tr('kredit.utilization'))}">
            <div class="${barCls} h-full rounded-full" style="width:${pct.toFixed(1)}%"></div>
          </div>
        </div>`
      : `<p class="mt-3 text-xs font-semibold text-slate-500 dark:text-slate-400">${esc(tr('kredit.limit_unset'))}</p>`;
    const minLine = row.minPay.configured && row.bill > 0
      ? `<p class="mt-2 text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(fill('kredit.min_pay_result', { amount: moneyIn(row.minPay.amount, row.currency) }))}</p>`
      : '';
    const overdue = s.daysUntilDue !== null && s.daysUntilDue <= 3 && row.bill > 0;
    const billLabel = row.bill > 0 ? moneyIn(row.bill, row.currency)
      : (row.overpaid > 0 ? fill('kredit.overpaid', { amount: moneyIn(row.overpaid, row.currency) }) : tr('kredit.no_bill'));
    const foreignNote = row.currency !== 'IDR'
      ? `<p class="mt-2 text-xs font-semibold text-amber-800 dark:text-amber-200">${esc(fill('kredit.foreign_note', { cur: row.currency }))}</p>` : '';
    const payBtn = row.bill > 0
      ? `<button type="button" ${mkActionAttrs('payCreditWalletBill', [w.id])} class="flex-1 min-h-11 px-3 py-2 rounded-xl bg-brand text-white text-xs font-bold hover:bg-brand-hover transition-colors">${esc(tr('kredit.pay'))}</button>`
      : '';
    return `
      <article class="p-4 sm:p-5 rounded-2xl border border-indigo-100 dark:border-indigo-500/20 bg-gradient-to-br from-indigo-50/80 via-white to-white dark:from-indigo-500/10 dark:via-slate-900 dark:to-slate-900">
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-sm"><i class="${iconCls} text-xl" aria-hidden="true"></i></span>
            <div class="min-w-0">
              <p class="font-bold text-slate-800 dark:text-white truncate" title="${esc(w.name)}">${esc(w.name)}</p>
              <p class="text-xs font-semibold text-slate-500 dark:text-slate-400">${esc(kind)} · ${esc(row.currency)}</p>
            </div>
          </div>
          <button type="button" ${mkActionAttrs('openCreditWalletSheet', [w.id])} aria-label="${esc(tr('kredit.detail') + ': ' + w.name)}" title="${esc(tr('kredit.detail'))}" class="w-11 h-11 rounded-xl bg-white/80 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-indigo-700 dark:text-indigo-300 flex items-center justify-center shrink-0 hover:bg-indigo-50 dark:hover:bg-slate-700 transition-colors"><i class="ph ph-calculator text-lg" aria-hidden="true"></i></button>
        </div>
        <p class="mt-4 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">${esc(tr('kredit.bill'))}</p>
        <p class="text-2xl font-black tabular-nums ${row.bill > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-300'} mk-privacy-target">${esc(billLabel)}</p>
        <p class="mt-1 text-xs font-semibold ${overdue ? 'text-rose-700 dark:text-rose-300' : 'text-slate-600 dark:text-slate-300'} flex items-center gap-1.5"><i class="ph ph-calendar-blank text-sm" aria-hidden="true"></i><span>${esc(dueText(s))}</span></p>
        ${minLine}
        ${limitLine}
        ${foreignNote}
        <div class="mt-4 flex gap-2">
          ${payBtn}
          <button type="button" ${mkActionAttrs('openFormPayWith', [w.id])} class="flex-1 min-h-11 px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors inline-flex items-center justify-center gap-1.5"><i class="ph ph-shopping-bag text-sm" aria-hidden="true"></i>${esc(tr('kredit.shop'))}</button>
        </div>
      </article>`;
  }

  function renderCreditDebtSection() {
    if (typeof document === 'undefined') return;
    const list = document.getElementById('list-kredit');
    const empty = document.getElementById('creditDebtEmpty');
    if (!list) return;
    const rows = creditWalletRows(walletsNow(), balancesNow(), metaNow(), todayNow());
    if (!rows.length) {
      if (empty) empty.classList.remove('hide');
      list.textContent = '';
      return;
    }
    if (empty) empty.classList.add('hide');
    renderHtml(list, rows.map(buildCreditCard).join(''));
  }

  function payCreditWalletBill(walletId) {
    const w = walletsNow().find((x) => String(x.id) === String(walletId));
    if (!w || typeof openTransferModal !== 'function') return;
    const bill = Math.max(0, -(Number(balancesNow()[w.id]) || 0));
    openTransferModal('pay_credit', w.id, bill);
  }

  function openFormPayWith(walletId) {
    if (typeof root.openForm !== 'function') return;
    const exists = walletsNow().some((x) => String(x.id) === String(walletId));
    root.openForm('Pengeluaran');
    const sel = typeof document !== 'undefined' ? document.getElementById('tr_wallet') : null;
    if (!sel || !exists) return;
    sel.value = String(walletId);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    if (typeof root.syncWalletCreditHint === 'function') root.syncWalletCreditHint();
  }

  // Detail dompet kredit: siklus, minimal bayar (disimpan di setting
  // creditWalletMeta), simulasi cicilan (murni klien, tidak disimpan).
  async function openCreditWalletSheet(walletId) {
    const w = walletsNow().find((x) => String(x.id) === String(walletId));
    if (!w || !isCreditKind(w.kind)) return;
    const today = todayNow();
    const row = creditWalletRows([w], balancesNow(), metaNow(), today)[0];
    const meta = metaNow()[w.id] || {};
    const cur = row.currency;
    const cycle = row.cycle;
    const cycleSpend = cycle ? spendInRange(DB.transactions || [], w.id, cycle.periodStart, cycle.periodEnd) : 0;
    const cycleHtml = cycle
      ? `<dl class="grid grid-cols-2 gap-2 text-xs">
          <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 col-span-2"><dt class="font-semibold text-slate-600 dark:text-slate-300">${esc(tr('kredit.cycle_range'))}</dt><dd class="font-bold text-slate-800 dark:text-white tabular-nums">${esc(fmtDate(cycle.periodStart))} – ${esc(fmtDate(cycle.periodEnd))}</dd></div>
          <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70"><dt class="font-semibold text-slate-600 dark:text-slate-300">${esc(tr('kredit.cycle_spend'))}</dt><dd class="font-bold text-slate-800 dark:text-white tabular-nums mk-privacy-target">${esc(moneyIn(cycleSpend, cur))}</dd></div>
          <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70"><dt class="font-semibold text-slate-600 dark:text-slate-300">${esc(tr('kredit.cycle_due'))}</dt><dd class="font-bold text-slate-800 dark:text-white tabular-nums">${esc(cycle.dueDate ? fmtDate(cycle.dueDate) : tr('kredit.due_unset'))}</dd></div>
        </dl>`
      : `<p class="text-xs font-semibold text-slate-600 dark:text-slate-300 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70">${esc(tr('kredit.cycle_unset'))}</p>`;
    const numVal = (v) => (v === undefined || v === null ? '' : String(v).replace('.', ','));
    // C2: dompet valas menerima sen (koma desimal), IDR tetap bulat.
    const amtDecimal = currencyUnit(cur) > 1;
    const minAmtText = !meta.minPayAmount ? ''
      : (typeof formatMoneyInputValue === 'function' ? formatMoneyInputValue(meta.minPayAmount, cur)
        : (typeof formatNominalInputValue === 'function' && !amtDecimal ? formatNominalInputValue(meta.minPayAmount) : String(meta.minPayAmount)));
    const tenorBtns = SIM_TENORS.map((n) => `<label class="flex-1 cursor-pointer"><input type="radio" name="kr-sim-tenor" value="${n}" class="sr-only peer" ${n === 6 ? 'checked' : ''}><span class="min-h-11 flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-700 dark:text-slate-200 transition-colors peer-checked:bg-indigo-600 peer-checked:text-white peer-checked:border-indigo-600 peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-500 peer-focus-visible:ring-offset-1">${esc(fill('kredit.sim_months', { n }))}</span></label>`).join('');
    const res = await Swal.fire({
      title: esc(w.name),
      html: `<div class="text-left space-y-4">
        <div class="grid grid-cols-2 gap-2 text-xs">
          <div class="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10"><p class="font-semibold text-rose-700 dark:text-rose-300">${esc(tr('kredit.bill'))}</p><p class="text-base font-black tabular-nums text-rose-700 dark:text-rose-300 mk-privacy-target">${esc(moneyIn(row.bill, cur))}</p></div>
          <div class="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10"><p class="font-semibold text-emerald-800 dark:text-emerald-300">${esc(tr('kredit.available'))}</p><p class="text-base font-black tabular-nums text-emerald-800 dark:text-emerald-300 mk-privacy-target">${esc(row.summary.creditLimit > 0 ? moneyIn(row.summary.availableLimit, cur) : tr('kredit.limit_unset'))}</p></div>
        </div>
        <section class="space-y-2">
          <h3 class="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">${esc(tr('kredit.cycle'))}</h3>
          ${cycleHtml}
        </section>
        <section class="space-y-2">
          <h3 class="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">${esc(tr('kredit.min_pay'))}</h3>
          <div class="grid grid-cols-2 gap-2">
            <div><label for="kr-min-pct" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('kredit.min_pay_pct'))}</label><input id="kr-min-pct" type="text" inputmode="decimal" class="swal2-input tabular-nums" style="margin:0.35rem 0 0;width:100%" placeholder="10" value="${esc(numVal(meta.minPayPct))}"></div>
            <div><label for="kr-min-amt" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('kredit.min_pay_amount'))}</label><input id="kr-min-amt" type="text" inputmode="${amtDecimal ? 'decimal' : 'numeric'}" data-currency-decimal="${amtDecimal ? '1' : ''}" class="swal2-input tabular-nums" style="margin:0.35rem 0 0;width:100%" placeholder="${amtDecimal ? '25' : '50.000'}" value="${esc(minAmtText)}"></div>
          </div>
          <div><label for="kr-interest" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('kredit.interest'))}</label><input id="kr-interest" type="text" inputmode="decimal" class="swal2-input tabular-nums" style="margin:0.35rem 0 0;width:100%" placeholder="2,5" value="${esc(numVal(meta.interestPctMonthly))}"></div>
          <p id="kr-min-result" aria-live="polite" class="text-xs font-bold text-slate-800 dark:text-slate-100 mk-privacy-target"></p>
        </section>
        <section class="space-y-2 p-3 rounded-2xl border border-indigo-200/80 dark:border-indigo-500/25 bg-indigo-50/60 dark:bg-indigo-500/10">
          <h3 class="text-xs font-bold uppercase tracking-wider text-indigo-800 dark:text-indigo-200">${esc(tr('kredit.sim_title'))}</h3>
          <div><label for="kr-sim-principal" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('kredit.sim_principal'))}</label><input id="kr-sim-principal" type="text" inputmode="numeric" class="swal2-input tabular-nums" style="margin:0.35rem 0 0;width:100%" value="${esc(row.bill > 0 && typeof formatNominalInputValue === 'function' ? formatNominalInputValue(row.bill) : '')}" placeholder="1.000.000"></div>
          <fieldset><legend class="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">${esc(tr('kredit.sim_tenor'))}</legend><div class="flex gap-2">${tenorBtns}</div></fieldset>
          <div><label for="kr-sim-rate" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('kredit.sim_rate'))}</label><input id="kr-sim-rate" type="text" inputmode="decimal" class="swal2-input tabular-nums" style="margin:0.35rem 0 0;width:100%" value="${esc(numVal(meta.interestPctMonthly !== undefined ? meta.interestPctMonthly : ''))}" placeholder="0"></div>
          <dl id="kr-sim-out" aria-live="polite" class="grid grid-cols-2 gap-2 text-xs"></dl>
          <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">${esc(tr('kredit.sim_note'))}</p>
        </section>
      </div>`,
      showCancelButton: true,
      confirmButtonText: esc(tr('kredit.save_meta')),
      cancelButtonText: esc(tr('btn.tutup')),
      customClass: { popup: sensitiveSwalClass() },
      didOpen: () => {
        if (typeof bindNominalInputs === 'function') bindNominalInputs(['kr-min-amt', 'kr-sim-principal']);
        const val = (id) => String((document.getElementById(id) || {}).value || '').trim();
        const dec = (raw) => {
          if (!raw) return null;
          const n = Number(String(raw).replace(/\./g, '').replace(',', '.'));
          return Number.isFinite(n) ? n : NaN;
        };
        const num = (raw) => (raw ? (typeof parseFormattedNominal === 'function' ? parseFormattedNominal(raw) : Number(raw)) : null);
        const syncMin = () => {
          const out = document.getElementById('kr-min-result');
          if (!out) return;
          const mp = minimumPayment(row.bill, { minPayPct: dec(val('kr-min-pct')), minPayAmount: num(val('kr-min-amt')) }, cur);
          out.textContent = mp.configured && Number.isFinite(mp.amount)
            ? fill('kredit.min_pay_result', { amount: moneyIn(mp.amount, cur) })
            : tr('kredit.min_pay_unset');
        };
        const syncSim = () => {
          const out = document.getElementById('kr-sim-out');
          if (!out) return;
          const tenorEl = document.querySelector('input[name="kr-sim-tenor"]:checked');
          const sim = simulateInstallment(num(val('kr-sim-principal')), tenorEl ? Number(tenorEl.value) : 6, dec(val('kr-sim-rate')) || 0);
          if (!sim.ok) {
            renderHtml(out, `<div class="col-span-2 text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr(sim.reason === 'rate' ? 'kredit.sim_rate_invalid' : 'kredit.sim_fill'))}</div>`);
            return;
          }
          // Cicilan/bulan selebar penuh (angka utama), dua total di bawahnya;
          // nominal tidak dipatah di tengah angka pada layar 390 px.
          const cell = (label, value, strong) => `<div class="${strong ? 'col-span-2 p-3' : 'p-2.5'} rounded-xl bg-white dark:bg-slate-900 min-w-0"><dt class="font-semibold text-slate-600 dark:text-slate-300">${esc(label)}</dt><dd class="${strong ? 'text-lg font-black text-indigo-800 dark:text-indigo-200' : 'text-sm font-bold text-slate-800 dark:text-white'} tabular-nums whitespace-nowrap mk-privacy-target">${esc(rp(value))}</dd></div>`;
          renderHtml(out, cell(tr('kredit.sim_monthly'), sim.monthly, true) + cell(tr('kredit.sim_interest'), sim.totalInterest) + cell(tr('kredit.sim_total'), sim.totalPay));
        };
        ['kr-min-pct', 'kr-min-amt'].forEach((id) => { const el = document.getElementById(id); if (el) el.addEventListener('input', syncMin); });
        ['kr-sim-principal', 'kr-sim-rate'].forEach((id) => { const el = document.getElementById(id); if (el) el.addEventListener('input', syncSim); });
        document.querySelectorAll('input[name="kr-sim-tenor"]').forEach((el) => el.addEventListener('change', syncSim));
        syncMin();
        syncSim();
      },
      preConfirm: () => {
        const val = (id) => String((document.getElementById(id) || {}).value || '').trim();
        const dec = (raw) => Number(String(raw).replace(/\./g, '').replace(',', '.'));
        const entry = {};
        if (val('kr-min-pct')) entry.minPayPct = dec(val('kr-min-pct'));
        if (val('kr-min-amt')) entry.minPayAmount = roundToCurrency(typeof parseFormattedNominal === 'function' ? parseFormattedNominal(val('kr-min-amt')) : Number(val('kr-min-amt')), cur);
        if (val('kr-interest')) entry.interestPctMonthly = dec(val('kr-interest'));
        const patch = { walletId: String(w.id), entry: Object.keys(entry).length ? entry : null };
        const fp = root.FinancePro;
        if (fp && typeof fp.normalizeCreditMetaPatch === 'function') {
          const check = fp.normalizeCreditMetaPatch(patch);
          if (check.errors.length) { Swal.showValidationMessage(check.errors.slice(0, 2).join(' ')); return false; }
        }
        return patch;
      }
    });
    if (!res.isConfirmed || !res.value) return;
    const prev = metaNow()[w.id];
    if (!res.value.entry && !prev) return;
    if (res.value.entry && prev && JSON.stringify(res.value.entry) === JSON.stringify(prev)) return;
    try {
      const saved = await callServer('api_saveCreditWalletMeta', res.value);
      if (saved && saved.creditWalletMeta && typeof saved.creditWalletMeta === 'object') DB.creditWalletMeta = saved.creditWalletMeta;
      renderCreditDebtSection();
      Swal.fire({ icon: 'success', title: esc(tr('kredit.meta_saved')), timer: 1200, showConfirmButton: false, customClass: { popup: typeof getSwalClass === 'function' ? getSwalClass() : '' } });
    } catch (e) {
      if (typeof showActionError === 'function') showActionError(e);
    }
  }

  let migrating = false;
  // Tombol "Pakai untuk belanja" di kartu entitas UtangApp.
  async function useDebtEntityForShopping(name) {
    if (migrating) return;
    const entityName = String(name || '');
    const wallets = walletsNow();
    const balance = entityDebtBalance(DB.transactions || [], wallets, 'UtangApp', entityName);
    const draft = planEntityToPaylater({ name: entityName, balance, wallets, today: todayNow() });
    const swalClass = typeof getSwalClass === 'function' ? getSwalClass() : '';
    if (!draft.ok) {
      await Swal.fire({ icon: 'info', title: esc(tr('kredit.use_for_shop')), text: tr(draft.reason === 'no_wallet' ? 'kredit.migrate_need_wallet' : 'kredit.migrate_bad_name'), confirmButtonText: esc(tr('btn.tutup')), customClass: { popup: swalClass } });
      return;
    }
    const effects = [];
    effects.push(draft.createWallet
      ? fill('kredit.migrate_effect_create', { name: draft.name })
      : fill('kredit.migrate_effect_reuse', { name: draft.name }));
    if (draft.remaining > 0) {
      effects.push(fill('kredit.migrate_effect_move', { amount: rp(draft.remaining), name: draft.name }));
      effects.push(tr('kredit.migrate_effect_cash'));
    } else {
      effects.push(tr('kredit.migrate_effect_zero'));
    }
    effects.push(fill('kredit.migrate_effect_after', { name: draft.name }));
    if (balance < 0) effects.push(tr('kredit.migrate_effect_overpaid'));
    const limitFields = draft.createWallet ? `
      <details class="rounded-xl border border-slate-200 dark:border-slate-700 p-3">
        <summary class="text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer min-h-11 flex items-center">${esc(tr('kredit.migrate_optional'))}</summary>
        <div class="mt-2 space-y-2">
          <div><label for="kr-mg-limit" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('kredit.limit'))}</label><input id="kr-mg-limit" type="text" inputmode="numeric" class="swal2-input tabular-nums" style="margin:0.35rem 0 0;width:100%" placeholder="5.000.000"></div>
          <div class="grid grid-cols-2 gap-2">
            <div><label for="kr-mg-bill" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('kredit.billing_day'))}</label><input id="kr-mg-bill" type="number" min="1" max="31" class="swal2-input tabular-nums" style="margin:0.35rem 0 0;width:100%" placeholder="25"></div>
            <div><label for="kr-mg-due" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${esc(tr('kredit.due_day'))}</label><input id="kr-mg-due" type="number" min="1" max="31" class="swal2-input tabular-nums" style="margin:0.35rem 0 0;width:100%" placeholder="5"></div>
          </div>
        </div>
      </details>` : '';
    const conf = await Swal.fire({
      title: esc(fill('kredit.migrate_title', { name: draft.name })),
      html: `<div class="text-left space-y-3">
        <ul class="space-y-2 text-sm text-slate-700 dark:text-slate-200">${effects.map((e) => `<li class="flex items-start gap-2"><i class="ph ph-check-circle text-base text-indigo-600 dark:text-indigo-300 shrink-0 mt-0.5" aria-hidden="true"></i><span>${esc(e)}</span></li>`).join('')}</ul>
        ${limitFields}
      </div>`,
      showCancelButton: true,
      confirmButtonText: esc(tr(draft.remaining > 0 ? 'kredit.migrate_confirm' : 'kredit.migrate_confirm_wallet')),
      cancelButtonText: esc(tr('btn.batal')),
      customClass: { popup: (swalClass + ' mk-sensitive-swal').trim() },
      didOpen: () => { if (typeof bindNominalInputs === 'function') bindNominalInputs(['kr-mg-limit']); },
      preConfirm: () => {
        if (!draft.createWallet) return {};
        const raw = (id) => String((document.getElementById(id) || {}).value || '').trim();
        const limit = raw('kr-mg-limit') ? Math.round(typeof parseFormattedNominal === 'function' ? parseFormattedNominal(raw('kr-mg-limit')) : Number(raw('kr-mg-limit'))) : null;
        if (raw('kr-mg-limit') && (!Number.isFinite(limit) || limit < 0)) { Swal.showValidationMessage(tr('kredit.limit_invalid')); return false; }
        const days = ['kr-mg-bill', 'kr-mg-due'].map((id) => (raw(id) ? Number(raw(id)) : null));
        if (days.some((d) => d !== null && !validDay(d))) { Swal.showValidationMessage(tr('kredit.day_invalid')); return false; }
        return { creditLimit: limit, billingDay: days[0], dueDay: days[1] };
      }
    });
    if (!conf.isConfirmed || !conf.value) return;
    migrating = true;
    try {
      // F1: angka di dialog bisa basi (perangkat lain sudah memindah atau
      // mencatat bayar). Muat ulang data server, hitung ulang sisa utang
      // dan rencana, lalu batal bila ada yang berbeda dari yang dilihat.
      await refreshFromServer(await callServer('getInitialData'));
      const freshTxs = (typeof DB !== 'undefined' && Array.isArray(DB.transactions)) ? DB.transactions : [];
      const freshBalance = entityDebtBalance(freshTxs, walletsNow(), 'UtangApp', entityName);
      const plan = planEntityToPaylater({ name: entityName, balance: freshBalance, wallets: walletsNow(), today: todayNow(), limits: conf.value });
      const check = compareFreshMigration(draft, plan);
      if (!check.ok) {
        await Swal.fire({
          icon: 'warning',
          title: esc(tr(check.reason === 'settled' ? 'kredit.migrate_settled_title' : 'kredit.migrate_changed_title')),
          text: check.reason === 'settled'
            ? fill('kredit.migrate_settled_text', { name: draft.name })
            : fill('kredit.migrate_changed_text', { name: draft.name, amount: rp(check.remaining || 0) }),
          confirmButtonText: esc(tr('btn.tutup')),
          // G4-L1: memuat sisa utang, ikut ditutup closeSensitiveSheets() saat terkunci.
          customClass: { popup: (swalClass + ' mk-sensitive-swal').trim() }
        });
        return;
      }
      const idempotencyKey = plan.transaction ? migrationIdempotencyKey(entityName, freshTxs, walletsNow(), plan.remaining) : '';
      let walletId = plan.reuseWalletId;
      if (plan.createWallet) {
        const beforeIds = new Set(walletsNow().map((x) => String(x.id)));
        const created = await callServer('api_addWallet', plan.createWallet);
        const list = (created && Array.isArray(created.wallets)) ? created.wallets : [];
        const fresh = list.find((x) => !beforeIds.has(String(x.id)) && isCreditKind(x.kind)
          && String(x.name || '').trim().toLocaleLowerCase() === plan.name.toLocaleLowerCase());
        await refreshFromServer(created);
        if (!fresh) throw new Error(tr('kredit.migrate_wallet_missing'));
        walletId = fresh.id;
      }
      if (plan.transaction) {
        const payload = Object.assign({}, plan.transaction, { walletId: String(walletId), tanggal: todayNow(), idempotencyKey });
        await refreshFromServer(await callServer('api_addTransaction', payload));
      }
      Swal.fire({ icon: 'success', title: esc(tr('kredit.migrate_done')), text: fill('kredit.migrate_done_text', { name: draft.name }), confirmButtonText: esc(tr('btn.tutup')), customClass: { popup: swalClass } });
    } catch (e) {
      if (typeof showActionError === 'function') showActionError(e);
    } finally {
      migrating = false;
    }
  }

  const api = {
    MIGRATION_NOTE,
    SIM_TENORS,
    isCreditKind,
    creditCycle,
    dueAfterStatement,
    spendInRange,
    minimumPayment,
    roundToCurrency,
    simulateInstallment,
    entityTransactions,
    entityDebtBalance,
    migrationIdempotencyKey,
    compareFreshMigration,
    findCreditWalletByName,
    planEntityToPaylater,
    creditWalletRows
  };
  root.MkKredit = api;
  Object.assign(root, {
    renderCreditDebtSection,
    openCreditWalletSheet,
    payCreditWalletBill,
    openFormPayWith,
    useDebtEntityForShopping
  });
  if (isNode) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
