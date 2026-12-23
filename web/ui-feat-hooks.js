// @depends-on: error-messages.js, ui-state.js
/* global DB, FinanceAnalysis, Swal, callServer, refreshFromServer, formatRupiah, formatMoney, formatMoneyInputValue, walletCurrencyOf, formatNominalInputValue, escapeHtmlJS, renderHtml, renderSelectOptions, parseFormattedNominal, getSwalClass, showActionError, cycleOfDate, switchView, openForm, toggleHideNominal, openWalletDetailModal, openDebtDetailModal, renderBudgetCharts, renderBudgetAnomalyBanner, renderFinancialRatios, renderAssetAllocation, renderNetWorthChart, checkAndRenderDueRecurringBanner, filterHistoriView, refreshNotificationBell */
/* ============================================================
   FEATURES — HOOK ORCHESTRATION, SPLIT BILL & GLOBAL SHORTCUTS
   ============================================================ */
(function (root) {
  'use strict';

  let splitCategoryDraft = null;
  let splitCategorySubmitting = false;

  function splitCents(value) {
    const match = /^([0-9]{1,12})(?:[.]([0-9]{1,2}))?$/.exec(String(value));
    if (!match) return null;
    return Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
  }

  function splitMoney(cents) {
    return String(Math.floor(cents / 100)) + '.' + String(cents % 100).padStart(2, '0');
  }

  function formCurrency() {
    const id = (document.getElementById('tr_wallet') || {}).value || '';
    const w = (DB.wallets || []).find((x) => String(x.id) === String(id));
    return typeof walletCurrencyOf === 'function' ? walletCurrencyOf(w) : 'IDR';
  }
  function parseFormMoney(raw) {
    const core = root.FinanceAnalysisCore;
    return core && typeof core.parseMoneyInput === 'function'
      ? core.parseMoneyInput(raw, formCurrency())
      : parseFormattedNominal(raw);
  }
  function moneyText(amount) {
    return typeof formatMoney === 'function' ? formatMoney(amount, formCurrency()) : formatRupiah(amount);
  }

  function readSplitBillForm() {
    let tanggal = (document.getElementById('tr_tanggal') || {}).value;
    if (!tanggal && root.fpTanggal && root.fpTanggal.selectedDates && root.fpTanggal.selectedDates.length) {
      // Gelombang 5.3 (Q10): pakai localDateKey() bersama.
      tanggal = localDateKey(root.fpTanggal.selectedDates[0]);
    }
    return {
      tanggal,
      totalNominal: parseFormMoney((document.getElementById('tr_nominal') || {}).value),
      friendShare: parseFormMoney((document.getElementById('tr_split_amount') || {}).value),
      person: ((document.getElementById('tr_split_person') || {}).value || '').trim(),
      kategori: (document.getElementById('tr_kategori') || {}).value,
      note: ((document.getElementById('tr_keterangan') || {}).value || '').trim(),
      walletId: (document.getElementById('tr_wallet') || {}).value || ''
    };
  }

  async function executeSplitBillSubmit(f) {
    const myPortion = f.totalNominal - f.friendShare;
    const submitBtn = document.getElementById('btnSubmitTrans');
    if (submitBtn && submitBtn.disabled) return;
    const savedBtnNodes = submitBtn ? Array.from(submitBtn.childNodes) : [];
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.setAttribute('aria-busy', 'true');
      submitBtn.classList.add('opacity-60', 'cursor-not-allowed');
      renderHtml(submitBtn, '<span class="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" aria-hidden="true"></span><span>Menyimpan...</span>');
    }
    try {
      if (!((DB.entities && DB.entities.Piutang) || []).includes(f.person)) {
        const entData = await callServer('api_addEntity', 'Piutang', f.person);
        if (entData && entData.entities) DB.entities = entData.entities;
      }
      const expensePayload = await callServer('api_addTransaction', {
        tanggal: f.tanggal, tipe: 'Pengeluaran', kategori: f.kategori, nominal: myPortion,
        keterangan: (f.note ? f.note + ' ' : '') + '[Split Bill dengan ' + f.person + ']', walletId: f.walletId
      });
      const receivablePayload = await callServer('api_addTransaction', {
        tanggal: f.tanggal, tipe: 'Pengeluaran', kategori: 'Piutang - ' + f.person, nominal: f.friendShare,
        keterangan: 'Patungan: ' + (f.note || f.kategori), walletId: f.walletId
      });
      const mergedPayload = { addedTransactions: [expensePayload && expensePayload.transaction, receivablePayload && receivablePayload.transaction].filter(Boolean) };
      const txMonth = cycleOfDate(f.tanggal);
      if (txMonth !== DB.currentPeriod) {
        await callServer('api_savePeriod', txMonth);
        mergedPayload.currentPeriod = txMonth;
        if (root.fpMonth) {
          try { root.fpMonth.setDate(txMonth, false); } catch (_) { /* ignore */ }
        }
      }
      await refreshFromServer(mergedPayload);
      if (root.mkReceipt && root.mkReceipt.pendingCount() > 0 && expensePayload && expensePayload.transaction) {
        await root.mkReceipt.attachPendingToTransaction(expensePayload.transaction.id);
      }
      Swal.fire({
        icon: 'success',
        title: 'Split Bill Tercatat!',
        html: `Porsi Anda <b>${moneyText(myPortion)}</b> + Piutang <b>${escapeHtmlJS(f.person)}</b> sebesar <b>${moneyText(f.friendShare)}</b> tersimpan.`,
        timer: 1800,
        showConfirmButton: false,
        customClass: { popup: getSwalClass() }
      });
      switchView('dashboard');
    } catch (err) {
      if (typeof showActionError === 'function') showActionError(err);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.removeAttribute('aria-busy');
        submitBtn.classList.remove('opacity-60', 'cursor-not-allowed');
        submitBtn.replaceChildren(...savedBtnNodes);
      }
    }
  }

  // ============================================================
  // REIMBURSE — pengeluaran yang ditagihkan ke orang/kantor.
  // Mencerminkan Split Bill: porsi reimburse dicatat sebagai
  // Pengeluaran kategori "Piutang - <nama>" sehingga langsung
  // masuk saldo Piutang orang tersebut; pelunasan memakai alur
  // bayar Piutang yang sudah ada. Beda dengan Split Bill, jumlah
  // reimburse boleh sama dengan nominal total (reimburse penuh,
  // mis. kopi Rp97.300 ke Mas Hezron / GoCar Rp17.000 ke kantor)
  // sehingga hanya SATU transaksi Piutang yang dibuat dan dompet
  // berkurang sekali. Bila sebagian, sisa pribadi tetap dicatat
  // di kategori pilihan seperti porsi sendiri Split Bill.
  // ============================================================
  function resolveReimbursePayerName(person, entities) {
    const clean = String(person || '').trim();
    if (!clean) return '';
    const existing = (entities || []).find(
      (e) => String(e).trim().toLocaleLowerCase() === clean.toLocaleLowerCase()
    );
    return existing ? String(existing).trim() : clean;
  }

  function effectiveReimburseAmount(f) {
    // Selama jumlah belum diedit manual, default-nya nominal penuh.
    return f.amountManual ? f.amount : f.totalNominal;
  }

  function validateReimburseForm(f) {
    if (!f.tanggal || !/^\d{4}-\d{2}-\d{2}/.test(f.tanggal)) {
      return { inputId: 'tr_tanggal', errorId: 'tr_tanggal_error', message: 'Isi tanggal dengan format YYYY-MM-DD.' };
    }
    if (!f.totalNominal || f.totalNominal <= 0) {
      return { inputId: 'tr_nominal', errorId: 'tr_nominal_error', message: 'Masukkan nominal total lebih dari 0.' };
    }
    if (!String(f.person || '').trim()) {
      return { inputId: 'tr_reimburse_person', errorId: 'tr_reimburse_error', message: 'Isi nama orang/kantor yang ditagih reimburse.' };
    }
    const amount = effectiveReimburseAmount(f);
    if (!amount || amount <= 0 || amount > f.totalNominal) {
      return { inputId: 'tr_reimburse_amount', errorId: 'tr_reimburse_error', message: 'Jumlah reimburse harus > 0 dan tidak melebihi nominal total.' };
    }
    return null;
  }

  function buildReimburseTransactions(f) {
    const amount = effectiveReimburseAmount(f);
    const personalPortion = f.totalNominal - amount;
    const receivableTx = {
      tanggal: f.tanggal, tipe: 'Pengeluaran', kategori: 'Piutang - ' + f.person, nominal: amount,
      keterangan: 'Reimburse ' + f.kategori + (f.note ? ': ' + f.note : ''), walletId: f.walletId
    };
    if (personalPortion <= 0) return [receivableTx];
    return [
      {
        tanggal: f.tanggal, tipe: 'Pengeluaran', kategori: f.kategori, nominal: personalPortion,
        keterangan: (f.note ? f.note + ' ' : '') + '[Reimburse ke ' + f.person + ']', walletId: f.walletId
      },
      receivableTx
    ];
  }

  function readReimburseForm() {
    const base = readSplitBillForm();
    const amountEl = document.getElementById('tr_reimburse_amount');
    return {
      tanggal: base.tanggal,
      totalNominal: base.totalNominal,
      person: resolveReimbursePayerName(
        ((document.getElementById('tr_reimburse_person') || {}).value || '').trim(),
        (DB.entities && DB.entities.Piutang) || []
      ),
      amount: parseFormMoney(amountEl ? amountEl.value : ''),
      amountManual: !!(amountEl && amountEl.dataset.manual === '1'),
      kategori: base.kategori,
      note: base.note,
      walletId: base.walletId
    };
  }

  async function executeReimburseSubmit(f) {
    const amount = effectiveReimburseAmount(f);
    const personalPortion = f.totalNominal - amount;
    const submitBtn = document.getElementById('btnSubmitTrans');
    if (submitBtn && submitBtn.disabled) return;
    const savedBtnNodes = submitBtn ? Array.from(submitBtn.childNodes) : [];
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.setAttribute('aria-busy', 'true');
      submitBtn.classList.add('opacity-60', 'cursor-not-allowed');
      renderHtml(submitBtn, '<span class="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" aria-hidden="true"></span><span>Menyimpan...</span>');
    }
    try {
      if (!((DB.entities && DB.entities.Piutang) || []).includes(f.person)) {
        const entData = await callServer('api_addEntity', 'Piutang', f.person);
        if (entData && entData.entities) DB.entities = entData.entities;
      }
      const addedTransactions = [];
      for (const payload of buildReimburseTransactions(f)) {
        const result = await callServer('api_addTransaction', payload);
        if (result && result.transaction) addedTransactions.push(result.transaction);
      }
      const mergedPayload = { addedTransactions };
      const txMonth = cycleOfDate(f.tanggal);
      if (txMonth !== DB.currentPeriod) {
        await callServer('api_savePeriod', txMonth);
        mergedPayload.currentPeriod = txMonth;
        if (root.fpMonth) {
          try { root.fpMonth.setDate(txMonth, false); } catch (_) { /* ignore */ }
        }
      }
      await refreshFromServer(mergedPayload);
      if (root.mkReceipt && root.mkReceipt.pendingCount() > 0 && addedTransactions.length) {
        await root.mkReceipt.attachPendingToTransaction(addedTransactions[0].id);
      }
      Swal.fire({
        icon: 'success',
        title: 'Reimburse Tercatat!',
        html: personalPortion > 0
          ? `Piutang <b>${escapeHtmlJS(f.person)}</b> sebesar <b>${moneyText(amount)}</b> + porsi pribadi <b>${moneyText(personalPortion)}</b> tersimpan.`
          : `Piutang <b>${escapeHtmlJS(f.person)}</b> sebesar <b>${moneyText(amount)}</b> tersimpan.`,
        timer: 1800,
        showConfirmButton: false,
        customClass: { popup: getSwalClass() }
      });
      switchView('dashboard');
    } catch (err) {
      if (typeof showActionError === 'function') showActionError(err);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.removeAttribute('aria-busy');
        submitBtn.classList.remove('opacity-60', 'cursor-not-allowed');
        submitBtn.replaceChildren(...savedBtnNodes);
      }
    }
  }

  function syncReimburseAmountDefault() {
    const chk = document.getElementById('tr_reimburse_enable');
    const amountEl = document.getElementById('tr_reimburse_amount');
    if (!chk || !chk.checked || !amountEl || amountEl.dataset.manual === '1') return;
    const total = parseFormMoney((document.getElementById('tr_nominal') || {}).value);
    amountEl.value = total > 0 && typeof formatMoneyInputValue === 'function'
      ? formatMoneyInputValue(total, formCurrency()) : '';
  }

  function toggleReimburseFields() {
    const chk = document.getElementById('tr_reimburse_enable');
    const fields = document.getElementById('tr_reimburse_fields');
    const enabled = !!(chk && chk.checked);
    if (fields) fields.classList.toggle('hide', !enabled);
    if (!enabled) return;
    // Reimburse, Split Bill, dan Split Category tidak boleh aktif
    // bersamaan — mencentang Reimburse mematikan dua lainnya.
    const splitChk = document.getElementById('tr_split_enable');
    if (splitChk) splitChk.checked = false;
    document.getElementById('tr_split_fields')?.classList.add('hide');
    const splitCatChk = document.getElementById('tr_split_cat_enable');
    if (splitCatChk) splitCatChk.checked = false;
    document.getElementById('tr_split_cat_fields')?.classList.add('hide');
    const amountEl = document.getElementById('tr_reimburse_amount');
    if (amountEl) delete amountEl.dataset.manual;
    const dl = document.getElementById('tr_reimburse_person_list');
    renderSelectOptions(dl, ((DB.entities && DB.entities.Piutang) || []).map((p) => ({ value: p, label: '' })), null);
    syncReimburseAmountDefault();
  }

  function pickReimbursePayer(name) {
    const input = document.getElementById('tr_reimburse_person');
    if (!input) return;
    input.value = String(name || '');
    if (typeof root.setFormFieldError === 'function') {
      root.setFormFieldError('tr_reimburse_person', 'tr_reimburse_error', '');
    }
    input.focus();
  }

  function bindReimburseFormSync() {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    const nominalEl = document.getElementById('tr_nominal');
    if (nominalEl && nominalEl.dataset.reimburseBound !== '1') {
      nominalEl.dataset.reimburseBound = '1';
      nominalEl.addEventListener('input', syncReimburseAmountDefault);
    }
    const amountEl = document.getElementById('tr_reimburse_amount');
    if (amountEl && amountEl.dataset.manualBound !== '1') {
      amountEl.dataset.manualBound = '1';
      amountEl.addEventListener('input', () => { amountEl.dataset.manual = '1'; });
    }
  }

  function resetReimburseBox(tipe) {
    const box = document.getElementById('reimburseBox');
    const chk = document.getElementById('tr_reimburse_enable');
    const fields = document.getElementById('tr_reimburse_fields');
    const amountEl = document.getElementById('tr_reimburse_amount');
    if (chk) chk.checked = false;
    if (fields) fields.classList.add('hide');
    if (amountEl) delete amountEl.dataset.manual;
    if (box) box.classList.toggle('hide', tipe !== 'Pengeluaran');
    const dl = document.getElementById('tr_reimburse_person_list');
    renderSelectOptions(dl, ((DB.entities && DB.entities.Piutang) || []).map((p) => ({ value: p, label: '' })), null);
  }

  function wrapFormAndTransactionHooks() {
    if (typeof root.openForm === 'function' && !root._origOpenForm) {
      root._origOpenForm = root.openForm;
      root.openForm = function (action) {
        root._origOpenForm(action);
        splitCategoryDraft = null;
        const box = document.getElementById('splitBillBox');
        const chk = document.getElementById('tr_split_enable');
        const fields = document.getElementById('tr_split_fields');
        const dl = document.getElementById('tr_split_person_list');
        const tipe = (document.getElementById('tr_tipe') || {}).value;
        if (chk) chk.checked = false;
        if (fields) fields.classList.add('hide');
        if (box) box.classList.toggle('hide', tipe !== 'Pengeluaran');
        renderSelectOptions(dl, ((DB.entities && DB.entities.Piutang) || []).map((p) => ({ value: p, label: '' })), null);
        resetReimburseBox(tipe);
        bindReimburseFormSync();
      };
    }

    if (typeof root.setFormType === 'function' && !root._origSetFormType) {
      root._origSetFormType = root.setFormType;
      root.setFormType = function (tipe) {
        root._origSetFormType(tipe);
        const next = (document.getElementById('tr_tipe') || {}).value;
        const splitBox = document.getElementById('splitBillBox');
        if (splitBox) splitBox.classList.toggle('hide', next !== 'Pengeluaran');
        if (next !== 'Pengeluaran') {
          const splitChk = document.getElementById('tr_split_enable');
          if (splitChk) splitChk.checked = false;
          document.getElementById('tr_split_fields')?.classList.add('hide');
        }
        resetReimburseBox(next);
      };
    }

    if (typeof root.editTransaction === 'function' && !root._origEditTransaction) {
      root._origEditTransaction = root.editTransaction;
      root.editTransaction = function (id) {
        root._origEditTransaction(id);
        const chk = document.getElementById('tr_split_enable');
        if (chk) chk.checked = false;
        document.getElementById('splitBillBox')?.classList.add('hide');
        const reimburseChk = document.getElementById('tr_reimburse_enable');
        if (reimburseChk) reimburseChk.checked = false;
        document.getElementById('tr_reimburse_fields')?.classList.add('hide');
        document.getElementById('reimburseBox')?.classList.add('hide');
      };
    }

    if (typeof root.submitTransaction === 'function' && !root._origSubmitTransaction) {
      root._origSubmitTransaction = root.submitTransaction;
      root.submitTransaction = async function (e) {
        if (splitCategorySubmitting) { e.preventDefault(); return; }
        const rowId = (document.getElementById('tr_row') || {}).value;
        const tipe = (document.getElementById('tr_tipe') || {}).value;
        const splitChk = document.getElementById('tr_split_enable');
        if (!rowId && tipe === 'Pengeluaran' && splitChk && splitChk.checked) {
          e.preventDefault();
          if (typeof root.clearFormErrors === 'function') root.clearFormErrors();
          const setErr = typeof root.setFormFieldError === 'function' ? root.setFormFieldError : null;
          const f = readSplitBillForm();
          let firstBad = null;
          if (!f.tanggal || !/^\d{4}-\d{2}-\d{2}/.test(f.tanggal)) {
            if (setErr) setErr('tr_tanggal', 'tr_tanggal_error', 'Isi tanggal dengan format YYYY-MM-DD.');
            firstBad = document.getElementById('tr_tanggal');
          }
          if (!f.totalNominal || f.totalNominal <= 0) {
            if (setErr) setErr('tr_nominal', 'tr_nominal_error', 'Masukkan nominal total lebih dari 0.');
            if (!firstBad) firstBad = document.getElementById('tr_nominal');
          }
          if (firstBad) { firstBad.focus(); return; }
          if (!f.person) {
            if (setErr) setErr('tr_split_person', 'tr_split_error', 'Isi nama teman untuk porsi Split Bill.');
            document.getElementById('tr_split_person')?.focus();
            return;
          }
          if (!f.friendShare || f.friendShare <= 0 || f.friendShare >= f.totalNominal) {
            if (setErr) setErr('tr_split_amount', 'tr_split_error', 'Porsi teman harus > 0 dan lebih kecil dari total.');
            document.getElementById('tr_split_amount')?.focus();
            return;
          }
          await executeSplitBillSubmit(f);
          return;
        }
        const reimburseChk = document.getElementById('tr_reimburse_enable');
        if (!rowId && tipe === 'Pengeluaran' && reimburseChk && reimburseChk.checked) {
          e.preventDefault();
          if (typeof root.clearFormErrors === 'function') root.clearFormErrors();
          const setErr = typeof root.setFormFieldError === 'function' ? root.setFormFieldError : null;
          const splitCatAlsoOn = document.getElementById('tr_split_cat_enable');
          if (splitCatAlsoOn && splitCatAlsoOn.checked) {
            if (setErr) setErr('tr_reimburse_person', 'tr_reimburse_error', 'Reimburse tidak bisa digabung dengan Pecah Kategori. Matikan salah satu.');
            document.getElementById('tr_reimburse_person')?.focus();
            return;
          }
          const f = readReimburseForm();
          const problem = validateReimburseForm(f);
          if (problem) {
            if (setErr) setErr(problem.inputId, problem.errorId, problem.message);
            document.getElementById(problem.inputId)?.focus();
            return;
          }
          await executeReimburseSubmit(f);
          return;
        }
        const splitCatChk = document.getElementById('tr_split_cat_enable');
        if (!rowId && splitCatChk && splitCatChk.checked && typeof root.readSplitCategoryRows === 'function') {
          e.preventDefault();
          if (typeof root.clearFormErrors === 'function') root.clearFormErrors();
          const setErr = typeof root.setFormFieldError === 'function' ? root.setFormFieldError : null;
          const errBox = document.getElementById('tr_split_cat_error');
          const setCatErr = (msg) => {
            if (errBox) { errBox.textContent = msg || ''; errBox.classList.toggle('hide', !msg); }
          };
          setCatErr('');
          const f = readSplitBillForm();
          const splitData = root.readSplitCategoryRows();
          if (!f.tanggal || !/^\d{4}-\d{2}-\d{2}$/.test(f.tanggal)) {
            if (setErr) setErr('tr_tanggal', 'tr_tanggal_error', 'Isi tanggal dengan format YYYY-MM-DD.');
            document.getElementById('tr_tanggal')?.focus();
            return;
          }
          const totalCents = splitCents(splitData.totalNominal);
          if (!totalCents) {
            if (setErr) setErr('tr_nominal', 'tr_nominal_error', 'Masukkan nominal valid dengan maksimal dua angka desimal.');
            return;
          }
          const rows = splitData.rows.map((row) => ({
            kategori: String(row.kategori || '').trim(),
            cents: splitCents(row.nominal),
            keterangan: [f.note, row.note].filter(Boolean).join(' · ') || 'Split Kategori'
          }));
          if (rows.length < 2 || rows.length > 50 || rows.some((r) => !r.kategori || r.kategori.length > 80 || !r.cents || r.keterangan.length > 1000)) {
            setCatErr('Isi 2–50 baris kategori dan nominal lebih dari Rp 0 (maksimal dua desimal).');
            return;
          }
          if (rows.reduce((sum, row) => sum + row.cents, 0) !== totalCents) {
            setCatErr('Total pembagian kategori harus sama persis dengan nominal transaksi.');
            return;
          }
          const payload = {
            tanggal: f.tanggal,
            tipe,
            walletId: f.walletId,
            totalNominal: splitMoney(totalCents),
            rows: rows.map(({ kategori, cents, keterangan }) => ({ kategori, nominal: splitMoney(cents), keterangan }))
          };
          const fingerprint = JSON.stringify(payload);
          if (!splitCategoryDraft || splitCategoryDraft.fingerprint !== fingerprint) {
            if (!root.crypto || typeof root.crypto.randomUUID !== 'function') {
              setCatErr('Perangkat ini belum mendukung penyimpanan split yang aman.');
              return;
            }
            splitCategoryDraft = { fingerprint, splitGroupId: root.crypto.randomUUID() };
          }
          payload.splitGroupId = splitCategoryDraft.splitGroupId;
          const submitBtn = document.getElementById('btnSubmitTrans');
          const savedNodes = submitBtn ? Array.from(submitBtn.childNodes) : [];
          splitCategorySubmitting = true;
          if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.setAttribute('aria-busy', 'true');
            submitBtn.classList.add('opacity-60', 'cursor-not-allowed');
            renderHtml(submitBtn, '<span class="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" aria-hidden="true"></span><span>Menyimpan...</span>');
          }
          try {
            let outcome;
            try {
              outcome = await callServer('api_addSplitTransaction', payload);
            } catch (err) {
              if (typeof showActionError === 'function') showActionError(err);
              return;
            }
            // After the commit/queue receipt, display failures cannot undo it.
            let refreshFailed = false;
            if (!outcome._offlineQueued) {
              try {
                await refreshFromServer({ addedTransactions: outcome.addedTransactions });
                const txMonth = cycleOfDate(f.tanggal);
                if (txMonth !== DB.currentPeriod) {
                  const periodResult = await callServer('api_savePeriod', txMonth);
                  if (!periodResult || !periodResult._offlineQueued) {
                    await refreshFromServer({ currentPeriod: txMonth });
                    if (root.fpMonth) { try { root.fpMonth.setDate(txMonth, false); } catch (_) { /* ignore */ } }
                  }
                }
                switchView('dashboard');
              } catch (_) { refreshFailed = true; }
            }
            if (outcome._offlineQueued) {
              try { switchView('dashboard'); } catch (_) { /* the queue receipt is still durable */ }
            }
            // Gelombang 2: foto menempel ke baris split pertama; saat
            // offline targetnya localId antrean split (di-rewrite ke id
            // asli saat flush, lihat ui-feat-offline.js).
            if (root.mkReceipt && root.mkReceipt.pendingCount() > 0) {
              const targetId = outcome._offlineQueued
                ? outcome.localId
                : (outcome.addedTransactions && outcome.addedTransactions[0] && outcome.addedTransactions[0].id);
              if (targetId) await root.mkReceipt.attachPendingToTransaction(targetId);
            }
            Swal.fire({
              icon: outcome._offlineQueued ? 'info' : refreshFailed ? 'warning' : 'success',
              title: outcome._offlineQueued ? 'Split Kategori Masuk Antrean' : 'Split Kategori Tersimpan!',
              text: outcome._offlineQueued
                ? (outcome.failed || outcome.retainedAfterRejection
                  ? 'Split masih di antrean karena belum dapat disimpan. Periksa antrean; jangan kirim ulang.'
                  : 'Semua baris akan disimpan bersama setelah sinkronisasi. Jangan kirim ulang.')
                : refreshFailed ? 'Transaksi tersimpan, tetapi tampilan gagal diperbarui. Muat ulang halaman, jangan kirim ulang.'
                  : `${rows.length} kategori (${formatRupiah(splitData.totalNominal).replace(',00', '')}) dicatat.`,
              timer: refreshFailed ? undefined : 2100,
              showConfirmButton: refreshFailed,
              customClass: { popup: getSwalClass() }
            });
          } finally {
            splitCategorySubmitting = false;
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.removeAttribute('aria-busy');
              submitBtn.classList.remove('opacity-60', 'cursor-not-allowed');
              submitBtn.replaceChildren(...savedNodes);
            }
          }
          return;
        }
        return root._origSubmitTransaction(e);
      };
    }
  }

  function decorateGoalBadges() {
    const container = document.getElementById('financialGoals');
    if (!container || !DB.goals || !DB.goals.length) return;
    const articles = container.querySelectorAll('article');
    const todayStr = localToday();
    const ratios = typeof FinanceAnalysis !== 'undefined' && typeof FinanceAnalysis.computeFinancialHealthRatios === 'function'
      ? FinanceAnalysis.computeFinancialHealthRatios(DB, DB.currentPeriod, DB.payrollDay) : null;
    const avgSavingRate = ratios ? Math.max(0, ratios.avgMonthlyExpense ? Math.round(ratios.avgMonthlyExpense * 0.2) : 500000) : 500000;

    DB.goals.forEach((goal, idx) => {
      const card = articles[idx];
      if (!card || card.querySelector('.mk-goal-calc')) return;
      const calc = FinanceAnalysis.calculateGoalMonthlySaving(goal.currentAmount, goal.targetAmount, goal.targetDate, todayStr);
      const proj = FinanceAnalysis.projectGoalMilestone(goal.currentAmount, goal.targetAmount, goal.targetDate, calc.monthlySaving, avgSavingRate, todayStr);
      let label = 'Kurang ' + formatRupiah(calc.remaining).replace(',00', '');
      let iconClass = 'ph ph-wallet';
      let tone = 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300';
      if (calc.status === 'completed' || proj.status === 'completed') {
        label = 'Target tercapai!';
        iconClass = 'ph-bold ph-check-circle';
        tone = 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300';
      } else if (calc.status === 'overdue' || proj.status === 'overdue') {
        label = 'Lewat tenggat · Sisa ' + formatRupiah(calc.remaining).replace(',00', '');
        iconClass = 'ph-bold ph-warning-circle';
        tone = 'bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300';
      } else if (calc.monthlySaving !== null) {
        label = 'Saran: ' + formatRupiah(calc.monthlySaving).replace(',00', '') + '/bln (' + calc.daysLeft + ' hari)';
        iconClass = 'ph-bold ph-lightbulb';
        tone = calc.status === 'urgent' ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300' : 'bg-brand/10 text-brand dark:text-brand-ink';
      } else if (proj.projectedDate) {
        label = 'Proyeksi tercapai: ' + proj.projectedDate + ' (~' + proj.projectedMonths + ' bln dg ' + formatRupiah(proj.savingRate).replace(',00', '') + '/bln)';
        iconClass = 'ph-bold ph-target';
        tone = 'bg-brand/10 text-brand dark:text-brand-ink';
      }
      const badge = document.createElement('p');
      badge.className = 'mk-goal-calc mt-2.5 px-2.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 tabular-nums ' + tone;
      renderHtml(badge, `<i class="${iconClass} shrink-0" aria-hidden="true"></i><span>${escapeHtmlJS(label)}</span>`);
      card.appendChild(badge);
    });
  }

  function wrapViewRenderHooks() {
    // Tambal lemot langkah 3: renderWallets tidak lagi ikut
    // menggambar alokasi aset (panel view Aset, terdaftar malas di
    // wrapNavigationHooks) — dompet di dashboard tidak boleh
    // memindai transaksi untuk panel tak terlihat.
    if (typeof root.renderFinancialGoals === 'function' && !root._origRenderFinancialGoals) {
      root._origRenderFinancialGoals = root.renderFinancialGoals;
      root.renderFinancialGoals = function () { root._origRenderFinancialGoals(); decorateGoalBadges(); };
    }
    if (typeof root.renderDebtLists === 'function' && !root._origRenderDebtLists) {
      root._origRenderDebtLists = root.renderDebtLists;
      root.renderDebtLists = function () {
        root._origRenderDebtLists();
        const feat = root.__mkFeat || {};
        const debtKey = feat.debtKey || ((g, n) => g + '::' + n);
        const dueMap = (DB && DB.debtDueDates) || {};
        const todayStr = localToday();
        document.querySelectorAll('#view-utang [data-debt-action="edit"]').forEach((editBtn) => {
          const { debtGroup: group, debtName: name } = editBtn.dataset;
          const card = editBtn.closest('div.rounded-2xl');
          if (!card || !group || !name || card.querySelector('.mk-debt-due-row')) return;
          const due = dueMap[debtKey(group, name)] || '';
          const overdue = due && due < todayStr;
          const bar = document.createElement('div');
          bar.className = 'mk-debt-due-row mt-3 pt-2.5 border-t border-slate-200/70 dark:border-slate-700/70 flex items-center justify-between gap-2 text-xs';
          const dueIcon = overdue ? 'ph-bold ph-warning-circle' : 'ph ph-calendar-blank';
          const dueHtml = due
            ? `<i class="${dueIcon} shrink-0" aria-hidden="true"></i><span class="truncate tabular-nums">${overdue ? 'Lewat tempo: ' : 'Tempo: '}${escapeHtmlJS(due)}</span>`
            : '<span class="truncate">Belum ada jatuh tempo</span>';
          renderHtml(bar, `<span class="flex items-center gap-1 min-w-0 ${due ? (overdue ? 'text-rose-600 dark:text-rose-400 font-bold' : 'text-amber-700 dark:text-amber-400 font-semibold') : 'text-slate-500 dark:text-slate-400'}">${dueHtml}</span><button type="button" class="min-h-8 px-1.5 text-brand dark:text-brand-ink font-bold hover:underline shrink-0">Riwayat &amp; Tempo</button>`);
          bar.querySelector('button').addEventListener('click', () => openDebtDetailModal(group, name));
          card.appendChild(bar);
        });
      };
    }
    if (typeof root.renderAssets === 'function' && !root._origRenderAssets) {
      root._origRenderAssets = root.renderAssets;
      root.renderAssets = function () { root._origRenderAssets(); renderAssetAllocation(); };
    }
    if (typeof root.renderBudgeting === 'function' && !root._origRenderBudgeting) {
      root._origRenderBudgeting = root.renderBudgeting;
      root.renderBudgeting = function () { root._origRenderBudgeting(); renderBudgetCharts(); renderBudgetAnomalyBanner(); };
    }
  }

  function wrapNavigationHooks() {
    // Tambal lemot langkah 3: panel extras didaftarkan ke view
    // pemilik DOM-nya; renderAll hanya menggambar view aktif,
    // sisanya saat view dibuka (mkLazyRender di ui-shell.js).
    if (root.mkLazyRender && typeof root.mkLazyRender.register === 'function') {
      root.mkLazyRender.register('histori', 'filterHistoriView', () => filterHistoriView());
      root.mkLazyRender.register('aset', 'renderFinancialRatios', () => renderFinancialRatios());
      root.mkLazyRender.register('aset', 'renderAssetAllocation', () => renderAssetAllocation());
      root.mkLazyRender.register('aset', 'renderNetWorthChart', () => renderNetWorthChart());
      root.mkLazyRender.register('dashboard', 'checkAndRenderDueRecurringBanner', () => checkAndRenderDueRecurringBanner());
      root.mkLazyRender.register('updates', 'filterUpdatesList', () => {
        if (typeof root.filterUpdatesList === 'function') root.filterUpdatesList();
      });
    }
    if (typeof root.switchView === 'function' && !root._origSwitchView) {
      root._origSwitchView = root.switchView;
      root.switchView = function (id) {
        root._origSwitchView(id);
        // Tambal lemot langkah 5 (ukur ulang): extras ini warisan
        // sebelum render malas — dulu chart/panel digambar saat view
        // tersembunyi sehingga wajib digambar ulang tiap switch.
        // Sekarang panel kotor digambar switchView sesudah unhide
        // (chart terukur benar) dan panel bersih sudah mutakhir,
        // jadi menggambar ulang di sini murni duplikat: terukur
        // renderBudgetCharts ±320 ms + rasio/alokasi aset tiap
        // pindah tab @5.000 tx throttle 4x. Jalur legacy hanya
        // bila registry malas absen (muat parsial).
        if (!root.mkLazyRender) {
          if (id === 'budgeting') setTimeout(() => { renderBudgetCharts(); renderBudgetAnomalyBanner(); }, 60);
          else if (id === 'aset') { renderFinancialRatios(); renderAssetAllocation(); setTimeout(() => { renderNetWorthChart(); }, 60); }
          else if (id === 'dashboard') checkAndRenderDueRecurringBanner();
          else if (id === 'histori') filterHistoriView();
        }
        document.getElementById('mobileFabBtn')?.classList.toggle('hide', id === 'form-transaction');
      };
    }
    if (typeof root.renderAll === 'function' && !root._origRenderAll) {
      root._origRenderAll = root.renderAll;
      root.renderAll = function () {
        const feat = root.__mkFeat || {};
        // T1: verifikasi PIN terjadi SEBELUM render pertama, bukan sesudahnya
        // (sebelumnya verifyAppPinIfEnabled dipanggil setelah _origRenderAll).
        // Bila PIN diset dan sesi belum unlocked, jangan render sama sekali;
        // setelah unlock berhasil, render dijalankan dari .then().
        // Batasan: untuk render ulang setelah re-lock di tengah sesi
        // (mis. via visibilitychange), data memang sudah pernah tampil di
        // sesi itu — mitigasinya hanya blur di verifyAppPinIfEnabled.
        if (typeof localStorage !== 'undefined' && localStorage.getItem('mk_app_pin_hash') && sessionStorage.getItem('mk_pin_unlocked') !== '1') {
          if (typeof feat.verifyAppPinIfEnabled === 'function') {
            feat.verifyAppPinIfEnabled().then((ok) => {
              if (ok) runRenderAllWithExtras();
            }).catch(() => { /* tetap terkunci: jangan render */ });
          }
          return;
        }
        runRenderAllWithExtras();
      };
      var runRenderAllWithExtras = function () {
        const feat = root.__mkFeat || {};
        root._origRenderAll();
        if (!root.mkLazyRender) {
          // Tanpa registry malas (muat parsial/tes): perilaku lama.
          filterHistoriView();
          renderFinancialRatios();
          renderAssetAllocation();
          renderNetWorthChart();
          checkAndRenderDueRecurringBanner();
          if (typeof root.filterUpdatesList === 'function') root.filterUpdatesList();
        }
        // Global selalu terlihat: badge notifikasi di header.
        refreshNotificationBell();
        if (typeof feat.handlePwaShortcutAction === 'function') feat.handlePwaShortcutAction();
        if (root.__mkWidgetSnapshot && typeof root.__mkWidgetSnapshot.consumeWidgetLaunchAction === 'function') {
          root.__mkWidgetSnapshot.consumeWidgetLaunchAction();
        }
        // Audit lag 23 Des 2026: timer cek-update + onboarding
        // dulu dipasang di SETIAP renderAll (catat, sync, ganti
        // periode) — cukup sekali per sesi, bukan tiap data berubah.
        if (root.isDataReady && !root.__mkUpdateCheckScheduled && typeof root.checkRemoteAppUpdate === 'function') {
          root.__mkUpdateCheckScheduled = true;
          setTimeout(() => { root.checkRemoteAppUpdate({ manual: false }); }, 2200);
        }
        if (root.isDataReady && !root.__mkOnboardingCheckScheduled && typeof root.maybeRunNewUserOnboarding === 'function') {
          root.__mkOnboardingCheckScheduled = true;
          setTimeout(() => { root.maybeRunNewUserOnboarding(); }, 1200);
        }
      };
    }
    // PERF (16 Des 2026): wrapper setTheme lama di sini me-render
    // renderBudgetCharts + renderNetWorthChart SEKALI LAGI sesudah
    // setTheme ui-shell (yang sudah menggambar grafik view aktif +
    // menandai view lain kotor) — render dobel ±228 ms/ganti tema
    // @5.000 tx throttle 4x. Dihapus; ui-shell satu-satunya pemilik
    // gambar-ulang grafik saat ganti tema.
  }

  // S2 penantang PR #90: renderDebtLists/renderAssets berasal dari
  // modul lazy (ui-debts/ui-assets) yang belum ada saat boot, jadi
  // wrapViewRenderHooks() di installHooks melewatkannya selamanya.
  // Pemasang ini idempoten (penjaga _orig*) dan dipanggil ulang tiap
  // modul lazy tiba (lazy-modules onload + ui-shell lazyReady).
  root.__mkWrapViewRenderHooks = wrapViewRenderHooks;

  function installHooks() {
    const feat = root.__mkFeat || {};
    if (typeof feat.waitAndWrapCallServer === 'function') feat.waitAndWrapCallServer();
    wrapFormAndTransactionHooks();
    wrapViewRenderHooks();
    wrapNavigationHooks();
    bindReimburseFormSync();
  }

  Object.assign(root, {
    toggleReimburseFields,
    pickReimbursePayer,
    buildReimburseTransactions,
    validateReimburseForm,
    resolveReimbursePayerName,
    effectiveReimburseAmount,
    executeReimburseSubmit
  });

  const isCapNative = () => typeof root.isNativeApp === 'function' && root.isNativeApp();

  // Gelombang 6 (U30): Firefox Android tidak pernah memicu
  // beforeinstallprompt, jadi tanpa ini tidak ada jalan install sama
  // sekali di browser itu. Deteksi UA-nya untuk menampilkan tombol
  // install dengan petunjuk manual (seperti pola iOS) — bukan untuk
  // browser yang sudah mendukung beforeinstallprompt.
  const isFirefoxAndroid = () => /android/i.test(navigator.userAgent || '') && /firefox/i.test(navigator.userAgent || '');

  root.addEventListener('beforeinstallprompt', (e) => {
    if (isCapNative()) return;
    e.preventDefault();
    root._deferredPwaPrompt = e;
    document.getElementById('pwaInstallWrap')?.classList.remove('hidden');
  });
  root.addEventListener('appinstalled', () => {
    root._deferredPwaPrompt = null;
    document.getElementById('pwaInstallWrap')?.classList.add('hidden');
  });

  installHooks();
  document.addEventListener('DOMContentLoaded', () => {
    installHooks();
    if (typeof root.refreshUpdatesBadge === 'function') root.refreshUpdatesBadge();
    setTimeout(() => { if (typeof root.filterUpdatesList === 'function') root.filterUpdatesList(); }, 120);
    const isStandalone = (root.matchMedia && root.matchMedia('(display-mode: standalone)').matches) || root.navigator.standalone === true;
    if (!isStandalone && !isCapNative() && (root._deferredPwaPrompt || /iphone|ipad|ipod/i.test(navigator.userAgent || '') || isFirefoxAndroid())) {
      document.getElementById('pwaInstallWrap')?.classList.remove('hidden');
    }
    if (navigator.onLine && typeof root.flushOfflineQueue === 'function') {
      setTimeout(() => { root.flushOfflineQueue(true); }, 1500);
    }
  });
  root.addEventListener('online', () => {
    if (typeof root.flushOfflineQueue === 'function') root.flushOfflineQueue(false);
    if (root.isDataReady && typeof root.checkRemoteAppUpdate === 'function') root.checkRemoteAppUpdate({ manual: false });
  });
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || (typeof Swal !== 'undefined' && Swal.isVisible()) || document.getElementById('mkCommandPalette')) return;
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable) || !root.isDataReady) return;
    const k = String(e.key || '').toLowerCase();
    if (k === 'n') { e.preventDefault(); openForm('Pengeluaran'); }
    else if (k === 'h') { e.preventDefault(); if (typeof toggleHideNominal === 'function') toggleHideNominal(); }
    else if (e.key === '/') {
      e.preventDefault();
      switchView('laporan');
      setTimeout(() => { document.getElementById('lapSearch')?.focus(); }, 80);
    }
  });
})(typeof window !== 'undefined' ? window : globalThis);
