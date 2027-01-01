/* global DB, Swal, callServer, refreshFromServer, renderHtml, getSwalClass, formatNominalInputValue, parseFormattedNominal, bindNominalInputs, openAccountSettingsModal, openTelegramPairingModal, openForm, openGoalForm, addWallet, switchView, settingPayrollDay, t */
/* ============================================================
   FEATURES — 3-STEP NEW USER ONBOARDING WIZARD
   ============================================================ */
(function (root) {
  'use strict';

  const ONBOARDING_DONE_KEY = 'mk_onboarding_done_v1';
  let wizardScheduled = false;

  // Sprint 1 UX (v3.20.34) Fase 5 — msg()/isEn() dihapus: semua teks
  // wizard memakai t() + kamus I18N (ob.*), paritas id/en diuji
  // tests/i18n-build.test.js.
  const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const renderStepIndicator = (step) => `<div class="flex items-center gap-1.5 mb-2" aria-hidden="true">${[1, 2, 3].map((n) => `<span class="h-1.5 flex-1 rounded-full ${n <= step ? 'bg-brand' : 'bg-slate-200 dark:bg-slate-700'}"></span>`).join('')}</div>`;

  async function runStepOneWallet(wallet) {
    const startBal = wallet ? Number(wallet.openingBalance) || 0 : 0;
    const res = await Swal.fire({
      title: t('ob.step1_title'),
      html: `<div class="text-left space-y-3 text-xs">
        ${renderStepIndicator(1)}
        <p class="text-slate-600 dark:text-slate-300">${escHtml(t('ob.step1_text'))}</p>
        <div>
          <label for="ob-wallet-bal" class="block font-bold text-slate-700 dark:text-slate-200 mb-1">${wallet ? escHtml(wallet.name) : escHtml(t('ob.primary_wallet'))}</label>
          <input id="ob-wallet-bal" type="text" inputmode="numeric" class="swal2-input tabular-nums" style="margin:0;width:100%" value="${formatNominalInputValue(startBal)}" placeholder="0">
        </div>
      </div>`,
      showCancelButton: true,
      confirmButtonText: t('ob.next'),
      cancelButtonText: t('ob.skip'),
      customClass: { popup: getSwalClass() + ' mk-onboarding' },
      didOpen: () => bindNominalInputs(['ob-wallet-bal']),
      preConfirm: () => {
        const raw = (document.getElementById('ob-wallet-bal') || {}).value || '0';
        const val = parseFormattedNominal(raw);
        return Number.isFinite(val) && val >= 0 ? val : 0;
      }
    });
    if (!res.isConfirmed || !wallet) return Boolean(res.isConfirmed || res.dismiss === Swal.DismissReason.cancel);
    if (res.value !== startBal) {
      const data = await callServer('api_updateWallet', wallet.id, { name: wallet.name, kind: wallet.kind, openingBalance: res.value });
      await refreshFromServer(data);
    }
    return true;
  }

  // Sprint 1 UX (v3.20.34) Fase 3 — langkah 1 tanpa dompet: dulu
  // runStepOneWallet dipanggil dengan wallet=null dan gagal diam-diam
  // (input saldo tanpa dompet). Sekarang tampilkan info + pilihan:
  // "Buat Dompet" (buka form dompet, wizard TIDAK ditandai selesai —
  // jalan lagi saat login berikut) atau "Lewati" ke langkah 2.
  async function runStepOneNoWallet() {
    const res = await Swal.fire({
      title: t('ob.no_wallet_title'),
      html: `<div class="text-left space-y-3 text-xs">
        ${renderStepIndicator(1)}
        <p class="text-slate-600 dark:text-slate-300">${escHtml(t('ob.no_wallet_text'))}</p>
      </div>`,
      showCancelButton: true,
      confirmButtonText: t('ob.create_wallet'),
      cancelButtonText: t('ob.skip'),
      customClass: { popup: getSwalClass() + ' mk-onboarding' }
    });
    if (res.isConfirmed) return 'create';
    if (res.dismiss === Swal.DismissReason.cancel) return 'skip';
    return 'close';
  }

  async function runStepTwoPayrollDay() {
    const curDay = Math.max(1, Math.min(28, Number(DB.payrollDay) || 28));
    const res = await Swal.fire({
      title: t('ob.step2_title'),
      html: `<div class="text-left space-y-3 text-xs">
        ${renderStepIndicator(2)}
        <p class="text-slate-600 dark:text-slate-300">${escHtml(t('ob.step2_text'))}</p>
        <div>
          <label for="ob-payroll-day" class="block font-bold text-slate-700 dark:text-slate-200 mb-1">${escHtml(t('ob.step2_label'))}</label>
          <input id="ob-payroll-day" type="number" min="1" max="28" inputmode="numeric" class="swal2-input tabular-nums" style="margin:0;width:100%" value="${curDay}">
        </div>
      </div>`,
      showCancelButton: true,
      confirmButtonText: t('ob.step2_save_next'),
      cancelButtonText: t('ob.skip'),
      customClass: { popup: getSwalClass() + ' mk-onboarding' },
      preConfirm: () => {
        const d = Math.trunc(Number((document.getElementById('ob-payroll-day') || {}).value));
        if (!Number.isFinite(d) || d < 1 || d > 28) {
          Swal.showValidationMessage(escHtml(t('ob.step2_invalid')));
          return false;
        }
        return d;
      }
    });
    if (res.isConfirmed && Number.isFinite(res.value) && res.value !== curDay) {
      await callServer('api_savePayrollDay', res.value);
      DB.payrollDay = res.value;
      await refreshFromServer();
    }
    // G8: konfirmasi = pengguna sudah memilih tanggal gajian (28 pun
    // pilihan sah), jadi langkah gajian kartu Mulai ikut selesai.
    if (res.isConfirmed && Number.isFinite(res.value)) markStartStepDone('payroll');
    return Boolean(res.isConfirmed || res.dismiss === Swal.DismissReason.cancel);
  }

  async function runStepThreeQuickActions() {
    const res = await Swal.fire({
      icon: 'success',
      title: t('ob.step3_title'),
      html: `<div class="text-left space-y-3 text-xs">
        ${renderStepIndicator(3)}
        <p class="text-slate-600 dark:text-slate-300">${escHtml(t('ob.step3_text'))}</p>
        <div class="grid grid-cols-1 gap-2 pt-0.5">
          <button type="button" id="ob-btn-pin" class="w-full min-h-11 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-2"><i class="ph ph-lock-key text-base" aria-hidden="true"></i><span>${escHtml(t('ob.step3_pin'))}</span></button>
          <button type="button" id="ob-btn-tg" class="w-full min-h-11 px-3 py-2 rounded-xl bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-800/50 font-bold text-blue-700 dark:text-blue-300 flex items-center justify-center gap-2"><i class="ph ph-telegram-logo text-base" aria-hidden="true"></i><span>${escHtml(t('ob.step3_tg'))}</span></button>
          <button type="button" id="ob-btn-goal" class="w-full min-h-11 px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-800/50 font-bold text-emerald-700 dark:text-emerald-300 flex items-center justify-center gap-2"><i class="ph ph-target text-base" aria-hidden="true"></i><span>${escHtml(t('ob.step3_goal'))}</span></button>
        </div>
      </div>`,
      showCancelButton: true,
      confirmButtonText: t('ob.step3_first_tx'),
      cancelButtonText: t('ob.step3_dashboard'),
      customClass: { popup: getSwalClass() + ' mk-onboarding' },
      didOpen: () => {
        document.getElementById('ob-btn-pin')?.addEventListener('click', () => {
          Swal.close();
          if (typeof openAccountSettingsModal === 'function') openAccountSettingsModal();
        });
        document.getElementById('ob-btn-tg')?.addEventListener('click', () => {
          Swal.close();
          if (typeof openTelegramPairingModal === 'function') openTelegramPairingModal();
          else if (root.mkLazy) root.mkLazy.ensureAction('openTelegramPairingModal').then(() => {
            if (typeof openTelegramPairingModal === 'function') openTelegramPairingModal();
          }).catch(() => {});
        });
        document.getElementById('ob-btn-goal')?.addEventListener('click', () => {
          Swal.close();
          if (typeof openGoalForm === 'function') openGoalForm();
        });
      }
    });
    if (res.isConfirmed && typeof openForm === 'function') openForm('Pengeluaran');
  }

  async function openOnboardingWizard(force) {
    if (!root.isDataReady || typeof Swal === 'undefined') return;
    if (!force && localStorage.getItem(ONBOARDING_DONE_KEY) === '1') return;
    try {
      // B3 (diperbaiki v3.20.34): flag mk_onboarding_done_v1 HANYA
      // ditulis SETELAH wizard selesai penuh (langkah 3). Sebelumnya
      // flag ditulis di baris pertama — wizard yang ditutup paksa
      // (X / Escape / backdrop) hilang selamanya.
      const primaryWallet = (DB.wallets && DB.wallets[0]) || null;
      if (!primaryWallet) {
        const choice = await runStepOneNoWallet();
        if (choice === 'create') {
          if (typeof addWallet === 'function') addWallet();
          return;
        }
        if (choice === 'close') return;
        // 'skip' → lanjut ke langkah 2.
      } else {
        const go2 = await runStepOneWallet(primaryWallet);
        if (!go2) return;
      }
      const go3 = await runStepTwoPayrollDay();
      if (!go3) return;
      await runStepThreeQuickActions();
      localStorage.setItem(ONBOARDING_DONE_KEY, '1');
    } catch (_) { /* silent fallback */ }
  }

  function maybeRunNewUserOnboarding() {
    if (wizardScheduled || !root.isDataReady || typeof localStorage === 'undefined') return;
    if (localStorage.getItem(ONBOARDING_DONE_KEY) === '1') return;
    const isFresh = !(DB.transactions && DB.transactions.length) && !(DB.budgets && DB.budgets.length) && !(DB.goals && DB.goals.length);
    if (!isFresh) {
      try { localStorage.setItem(ONBOARDING_DONE_KEY, '1'); } catch (_) { /* ignore */ }
      return;
    }
    const mainEl = document.getElementById('mainContent');
    const busy = (typeof Swal !== 'undefined' && Swal.isVisible()) || (mainEl && mainEl.classList.contains('blur-md'));
    if (busy) return;
    wizardScheduled = true;
    setTimeout(() => openOnboardingWizard(false), 900);
  }

  // ============================================================
  // FASE A2 (saran 11): KARTU "MULAI DI SINI" di dashboard.
  // Checklist 3 langkah untuk akun baru; masing-masing mengetuk
  // membuka layar yang dimaksud. Kartu hilang sendiri setelah 2
  // langkah selesai, atau lewat tombol "Tutup".
  //
  // Kriteria akun baru (dari data yang sudah ada, tanpa sinyal baru):
  // belum ada transaksi + belum ada budget + belum ada goal + belum
  // ada dompet tambahan (maks. 1 dompet awal). Kriteria ini sengaja
  // KETAT supaya pengguna lama tidak pernah melihat kartu ini.
  // Status disimpan per pengguna dengan pola yang sudah ada:
  // satu kunci localStorage mk_start_card_v1 (JSON {dismissed, done}),
  // dihapus saat logout seperti mk_onboarding_done_v1
  // (web/supabase-auth.js) supaya akun berikutnya di perangkat yang
  // sama tidak mewarisi status akun sebelumnya.
  //
  // Pengecualian yang disengaja: bila kartu PERNAH tampil saat akun
  // masih baru (flag `seen`, ditulis saat kartu pertama kali tampil),
  // kartu tetap tampil sampai 2 langkah selesai, walau langkah 1
  // (transaksi pertama) membuat akun tidak lagi "baru" menurut
  // kriteria di atas — kalau tidak, kartu hilang tepat saat langkah
  // pertama selesai dan langkah 2–3 tak pernah terlihat. Pengguna
  // lama tidak pernah punya flag `seen` (kartu tak pernah tampil
  // untuk mereka), jadi mereka tetap tidak pernah melihatnya.
  // ============================================================
  const START_CARD_KEY = 'mk_start_card_v1';

  function readStartCardState() {
    try {
      const raw = localStorage.getItem(START_CARD_KEY);
      if (!raw) return { dismissed: false, done: {} };
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return { dismissed: false, done: {} };
      return {
        dismissed: parsed.dismissed === true,
        seen: parsed.seen === true,
        done: (parsed.done && typeof parsed.done === 'object') ? parsed.done : {}
      };
    } catch (_) {
      return { dismissed: false, done: {} };
    }
  }

  function writeStartCardState(state) {
    try { localStorage.setItem(START_CARD_KEY, JSON.stringify(state)); } catch (_) { /* abaikan */ }
  }

  function isFreshAccountForStartCard() {
    const noTx = !(DB.transactions && DB.transactions.length);
    const noBudgets = !(DB.budgets && DB.budgets.length);
    const noGoals = !(DB.goals && DB.goals.length);
    const walletCount = (DB.wallets || []).length;
    return noTx && noBudgets && noGoals && walletCount <= 1;
  }

  function computeStartCardSteps() {
    const state = readStartCardState();
    const done = Object.assign({}, state.done);
    // Sprint 1 UX (v3.20.34) Fase 3 (A5): status langkah DITURUNKAN
    // DARI DATA, bukan dari ketukan tombol — mengetuk langkah tidak
    // lagi menandainya selesai (dulu markStartStepDone di handler
    // klik). Langkah 1 selesai bila ada transaksi; langkah 2 bila
    // ada >1 dompet ATAU Dompet Utama sudah dipilih; langkah 3 bila
    // tanggal gajian sudah diubah dari default 28 (nilai hilang /
    // bukan angka TIDAK dihitung selesai).
    if (DB.transactions && DB.transactions.length) done.tx = true;
    if ((DB.wallets || []).length > 1 || (DB.primaryBankWalletId || '')) done.wallets = true;
    const pd = Number(DB.payrollDay);
    if (Number.isFinite(pd) && pd !== 28) done.payroll = true;
    const steps = [
      { id: 'tx', done: done.tx === true },
      { id: 'wallets', done: done.wallets === true },
      { id: 'payroll', done: done.payroll === true }
    ];
    return { state, steps, doneCount: steps.filter((s) => s.done).length };
  }

  function shouldShowStartCard() {
    if (typeof localStorage === 'undefined') return false;
    const { state, doneCount } = computeStartCardSteps();
    if (state.dismissed || doneCount >= 2) return false;
    return isFreshAccountForStartCard() || state.seen === true;
  }

  function markStartStepDone(stepId) {
    const state = readStartCardState();
    state.done = Object.assign({}, state.done, { [stepId]: true });
    writeStartCardState(state);
    return state;
  }

  function dismissStartCard() {
    const state = readStartCardState();
    state.dismissed = true;
    writeStartCardState(state);
    return state;
  }

  // G8: langkah gajian dulu hanya dianggap selesai bila tanggalnya
  // bukan 28 (bawaan) — pengguna yang memang gajian tanggal 28 tidak
  // pernah bisa menyelesaikannya. Sekarang langkah ini juga selesai
  // begitu dialog gajian DISIMPAN (flag done.payroll di
  // mk_start_card_v1, sudah dihormati gerbang lazy startCardMayShow).
  // settingPayrollDay (ui-recurring.js) tidak mengembalikan hasil,
  // jadi "disimpan" dibaca dari perubahan DB.payrollDay atau dialog
  // sukses payroll.saved yang terbuka sesudahnya; batal = keduanya tidak.
  function payrollDialogSaved(before, after, visibleTitle, savedTitle) {
    if (Number(after) !== Number(before)) return true;
    return Boolean(visibleTitle) && String(visibleTitle) === String(savedTitle);
  }

  async function openPayrollAndMark() {
    if (typeof settingPayrollDay !== 'function') return false;
    const before = DB.payrollDay;
    try { await settingPayrollDay(); } catch (_) { return false; }
    let visibleTitle = '';
    try {
      if (typeof Swal !== 'undefined' && Swal && typeof Swal.isVisible === 'function' && Swal.isVisible()) {
        const el = typeof Swal.getTitle === 'function' ? Swal.getTitle() : null;
        visibleTitle = el ? String(el.textContent || '') : '';
      }
    } catch (_) { visibleTitle = ''; }
    const saved = payrollDialogSaved(before, DB.payrollDay, visibleTitle, t('payroll.saved'));
    if (saved) markStartStepDone('payroll');
    return saved;
  }

  function renderStartHereCard() {
    const card = document.getElementById('startHereCard');
    if (!card) return;
    if (!shouldShowStartCard()) {
      card.classList.add('hide');
      return;
    }
    // Kartu tampil saat akun masih baru: tandai `seen` supaya kartu
    // tetap memandu sampai 2 langkah selesai (lihat shouldShowStartCard).
    const seenState = readStartCardState();
    if (!seenState.seen) {
      seenState.seen = true;
      writeStartCardState(seenState);
    }
    const { steps, doneCount } = computeStartCardSteps();
    card.classList.remove('hide');
    const progress = document.getElementById('startHereProgress');
    if (progress) progress.textContent = doneCount + ' ' + t('start.of') + ' 3';
    const badgeIds = { tx: 'startBadgeTx', wallets: 'startBadgeWallets', payroll: 'startBadgePayroll' };
    const badgeNums = { tx: '1', wallets: '2', payroll: '3' };
    steps.forEach((step) => {
      const badge = document.getElementById(badgeIds[step.id]);
      if (!badge) return;
      if (step.done) {
        badge.innerHTML = '<i class="ph-bold ph-check text-xs" aria-hidden="true"></i>';
        badge.classList.add('bg-emerald-500', 'text-white');
        badge.classList.remove('bg-brand/10', 'text-brand', 'dark:text-brand-ink');
      } else {
        badge.textContent = badgeNums[step.id];
        badge.classList.remove('bg-emerald-500', 'text-white');
        badge.classList.add('bg-brand/10', 'text-brand', 'dark:text-brand-ink');
      }
    });
    if (card.dataset.bound !== 'true') {
      card.dataset.bound = 'true';
      card.addEventListener('click', (event) => {
        const target = event.target || {};
        const closest = typeof target.closest === 'function' ? target.closest.bind(target) : () => null;
        if (closest('[data-start-dismiss]')) {
          dismissStartCard();
          card.classList.add('hide');
          return;
        }
        const stepBtn = closest('[data-start-step]');
        if (!stepBtn || !stepBtn.dataset) return;
        const step = stepBtn.dataset.startStep;
        if (step !== 'tx' && step !== 'wallets' && step !== 'payroll') return;
        // A5: ketukan TIDAK menandai selesai — status diturunkan dari
        // data di computeStartCardSteps (renderStartHereCard di bawah
        // me-render ulang setelah data berubah).
        if (step === 'tx') {
          if (typeof openForm === 'function') openForm('Pengeluaran');
        } else if (step === 'wallets') {
          if (typeof switchView === 'function') switchView('dashboard');
          const panel = document.getElementById('wallet-panel');
          if (panel && typeof panel.scrollIntoView === 'function') {
            panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        } else if (step === 'payroll') {
          openPayrollAndMark().then(() => {
            renderStartHereCard();
            if (typeof root.renderNextStepsCardEntry === 'function') root.renderNextStepsCardEntry();
          });
        }
        renderStartHereCard();
      });
    }
  }

  // ============================================================
  // G8: KARTU "LANGKAH BERIKUTNYA" — lanjutan kartu Mulai untuk
  // pengguna yang pernah melihatnya (flag seen). Kartu Mulai sengaja
  // tetap hilang di 2 dari 3 langkah (paritas gerbang lazy
  // startCardMayShow di web/lazy-modules.js); langkah gajian yang
  // tersisa pindah ke kartu ini. Status setiap langkah dibaca dari
  // data, bukan dari ketukan:
  //   budget   = ada baris budget
  //   security = PIN aplikasi (mk_app_pin_hash) atau biometrik
  //   telegram = api_getTelegramBotStatus().connected (sekali per sesi)
  //   backup   = ada salinan cadangan lokal untuk akun ini (IndexedDB)
  // Tutup -> nextDismissed; semua selesai -> nextComplete (gerbang
  // eager di ui-feat-analytics.js berhenti memuat modul ini).
  // ============================================================
  const nextStepsStatus = { telegram: null, telegramLoading: null, backupCopies: null, backupLoading: null };

  function hasDeviceLock() {
    try {
      return Boolean(localStorage.getItem('mk_app_pin_hash') || localStorage.getItem('mk_biolock_v1')
        || localStorage.getItem('mk_biometric_pin_enabled') === '1');
    } catch (_) { return false; }
  }

  function computeNextSteps(ext) {
    const e = ext || {};
    const start = computeStartCardSteps();
    const payroll = start.steps.find((x) => x.id === 'payroll');
    const steps = [];
    if (payroll && !payroll.done) steps.push({ id: 'payroll', done: false });
    steps.push({ id: 'budget', done: Boolean(DB.budgets && DB.budgets.length) });
    steps.push({ id: 'security', done: hasDeviceLock() });
    steps.push({ id: 'telegram', done: e.telegramConnected === true });
    steps.push({ id: 'backup', done: Number(e.backupCopies) > 0 });
    return steps;
  }

  function loadTelegramStatus() {
    if (nextStepsStatus.telegram !== null) return Promise.resolve(nextStepsStatus.telegram);
    if (nextStepsStatus.telegramLoading) return nextStepsStatus.telegramLoading;
    if (typeof callServer !== 'function') return Promise.resolve(false);
    nextStepsStatus.telegramLoading = Promise.resolve()
      .then(() => callServer('api_getTelegramBotStatus'))
      .then((res) => Boolean(res && res.connected))
      .catch(() => false)
      .then((connected) => { nextStepsStatus.telegram = connected; nextStepsStatus.telegramLoading = null; return connected; });
    return nextStepsStatus.telegramLoading;
  }

  // Hanya membaca: bila basis data cadangan belum pernah dibuat,
  // pembuatannya dibatalkan (tidak meninggalkan basis data kosong).
  function countBackupCopies() {
    if (nextStepsStatus.backupCopies !== null) return Promise.resolve(nextStepsStatus.backupCopies);
    if (nextStepsStatus.backupLoading) return nextStepsStatus.backupLoading;
    const uid = root.__mkAuthUserId || '';
    const idb = root.indexedDB;
    if (!uid || !idb || typeof idb.open !== 'function') return Promise.resolve(0);
    nextStepsStatus.backupLoading = new Promise((resolve) => {
      let req;
      try { req = idb.open('mk-personal-revisions', 1); } catch (_) { resolve(0); return; }
      req.onupgradeneeded = () => { try { req.transaction.abort(); } catch (_) { /* abaikan */ } };
      req.onerror = () => resolve(0);
      req.onblocked = () => resolve(0);
      req.onsuccess = () => {
        const db = req.result;
        try {
          const read = db.transaction('copies', 'readonly').objectStore('copies').get(uid);
          read.onsuccess = () => { db.close(); resolve(Array.isArray(read.result) ? read.result.length : 0); };
          read.onerror = () => { db.close(); resolve(0); };
        } catch (_) { db.close(); resolve(0); }
      };
    }).then((n) => { nextStepsStatus.backupCopies = n; nextStepsStatus.backupLoading = null; return n; });
    return nextStepsStatus.backupLoading;
  }

  const NEXT_STEP_ACTION = {
    payroll: ['nextStepPayroll', '<i class="ph ph-calendar-check text-sm" aria-hidden="true"></i>'],
    budget: ['nextStepBudget', '<i class="ph ph-chart-pie-slice text-sm" aria-hidden="true"></i>'],
    security: ['openAccountSettingsModal', '<i class="ph ph-lock-key text-sm" aria-hidden="true"></i>'],
    telegram: ['openTelegramPairingModal', '<i class="ph ph-telegram-logo text-sm" aria-hidden="true"></i>'],
    backup: ['manageLocalRevisions', '<i class="ph ph-vault text-sm" aria-hidden="true"></i>']
  };

  function nextStepsCardHtml(steps) {
    const doneCount = steps.filter((x) => x.done).length;
    const rows = steps.map((step) => {
      const [action, icon] = NEXT_STEP_ACTION[step.id];
      const label = t('next.step_' + step.id);
      if (step.done) {
        return `<li class="flex items-center gap-2.5 min-h-11 px-3 py-2 rounded-2xl bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-100 dark:border-emerald-500/20">
          <span class="w-6 h-6 rounded-full bg-emerald-500 text-white flex items-center justify-center shrink-0"><i class="ph-bold ph-check text-xs" aria-hidden="true"></i></span>
          <span class="flex-1 min-w-0 text-sm font-semibold text-slate-500 dark:text-slate-400 line-through decoration-slate-300 dark:decoration-slate-600 truncate">${escHtml(label)}</span>
          <span class="sr-only">${escHtml(t('next.done'))}</span>
        </li>`;
      }
      return `<li>
        <button type="button" data-action="${action}" class="w-full min-h-11 flex items-center gap-2.5 px-3 py-2 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 hover:border-brand/40 text-left transition-colors">
          <span class="w-6 h-6 rounded-full bg-brand/10 text-brand dark:text-brand-ink flex items-center justify-center shrink-0">${icon}</span>
          <span class="flex-1 min-w-0 text-sm font-semibold text-slate-700 dark:text-slate-200 truncate">${escHtml(label)}</span>
          <i class="ph ph-arrow-right text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true"></i>
        </button>
      </li>`;
    }).join('');
    const pct = steps.length ? Math.round((doneCount / steps.length) * 100) : 0;
    return `<div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <h3 id="nextStepsTitle" class="text-sm sm:text-base font-bold text-slate-800 dark:text-white leading-tight"><span class="mk-tt-lead">${escHtml(t('next.title_lead'))}</span> <span class="mk-tt-rest">${escHtml(t('next.title_rest'))}</span></h3>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">${escHtml(t('next.sub'))}</p>
          <p class="text-xs font-semibold text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">${escHtml(t('next.progress').replace('{done}', String(doneCount)).replace('{total}', String(steps.length)))}</p>
        </div>
        <button type="button" data-action="dismissNextStepsCard" aria-label="${escHtml(t('btn.tutup'))}" title="${escHtml(t('btn.tutup'))}" class="w-11 h-11 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors shrink-0">
          <i class="ph ph-x text-base" aria-hidden="true"></i>
        </button>
      </div>
      <div class="mt-3 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-labelledby="nextStepsTitle">
        <div class="mk-next-steps-fill h-full rounded-full bg-brand" style="width:${pct}%"></div>
      </div>
      <ul class="mt-3 space-y-2">${rows}</ul>`;
  }

  function nextStepsCardVisible(state) {
    const st = state || readStartCardState();
    if (st.seen !== true || st.dismissed === true || st.nextDismissed === true || st.nextComplete === true) return false;
    return !shouldShowStartCard();
  }

  function readNextFlags() {
    try {
      const raw = JSON.parse(localStorage.getItem(START_CARD_KEY) || '{}') || {};
      return { seen: raw.seen === true, dismissed: raw.dismissed === true, nextDismissed: raw.nextDismissed === true, nextComplete: raw.nextComplete === true };
    } catch (_) { return {}; }
  }

  function writeNextFlag(flag) {
    let raw = {};
    try { raw = JSON.parse(localStorage.getItem(START_CARD_KEY) || '{}') || {}; } catch (_) { raw = {}; }
    raw[flag] = true;
    try { localStorage.setItem(START_CARD_KEY, JSON.stringify(raw)); } catch (_) { /* abaikan */ }
  }

  async function renderNextStepsCard() {
    const card = document.getElementById('nextStepsCard');
    if (!card) return;
    if (!nextStepsCardVisible(readNextFlags())) {
      card.classList.add('hide');
      return;
    }
    const [telegramConnected, backupCopies] = await Promise.all([loadTelegramStatus(), countBackupCopies()]);
    if (!nextStepsCardVisible(readNextFlags())) { card.classList.add('hide'); return; }
    const steps = computeNextSteps({ telegramConnected, backupCopies });
    if (steps.every((x) => x.done)) {
      writeNextFlag('nextComplete');
      card.classList.add('hide');
      return;
    }
    renderHtml(card, nextStepsCardHtml(steps));
    card.classList.remove('hide');
  }

  function dismissNextStepsCard() {
    writeNextFlag('nextDismissed');
    const card = document.getElementById('nextStepsCard');
    if (card) card.classList.add('hide');
  }

  function nextStepPayroll() {
    return openPayrollAndMark().then(() => renderNextStepsCard());
  }

  function nextStepBudget() {
    if (typeof switchView === 'function') switchView('budgeting');
  }

  Object.assign(root, {
    openOnboardingWizard, maybeRunNewUserOnboarding, renderStartHereCard, shouldShowStartCard, computeStartCardSteps, markStartStepDone, dismissStartCard,
    payrollDialogSaved, computeNextSteps, renderNextStepsCard, dismissNextStepsCard, nextStepPayroll, nextStepBudget,
    __mkNextStepsSetBackupCopies: (n) => { nextStepsStatus.backupCopies = Number(n) || 0; }
  });
})(typeof window !== 'undefined' ? window : globalThis);
