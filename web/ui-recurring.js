// @depends-on: ui-state.js
/* global DB, Swal, callServer, refreshFromServer, renderAll, formatRupiah, escapeHtmlJS, escapeAttrJS, renderHtml, renderSelectOptions, formatNominalInputValue, parseFormattedNominal, bindNominalInputs, getSwalClass, showActionError, getPeriodLabel, t, mkActionAttrs, FinanceAnalysis, localToday */
/* ============================================================
   PAYROLL CYCLE & RECURRING TRANSACTIONS
   ============================================================ */
(function (root) {
  'use strict';

  async function settingPayrollDay() {
    const current = DB.payrollDay || 1;
    const { value: day } = await Swal.fire({
      title: t('payroll.title'),
      html: `
        <div class="text-left space-y-3">
          <p class="text-xs leading-relaxed text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('payroll.desc'))}</p>
          <div>
            <label for="swal-payroll" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">Tanggal gajian (1 - 28)</label>
            <input id="swal-payroll" type="number" min="1" max="28" value="${current}"
                   class="swal2-input tabular-nums text-center font-bold text-xl" style="margin-top:0.35rem" placeholder="1-28">
          </div>
          <div class="px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 space-y-1">
            <p class="text-xs font-medium text-slate-700 dark:text-slate-200">${escapeHtmlJS(t('payroll.example'))}: <b class="tabular-nums">28</b> &rarr; ${escapeHtmlJS(getPeriodLabel(DB.currentPeriod, 28))}</p>
            <p class="text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('payroll.range_hint'))}</p>
          </div>
        </div>`,
      focusConfirm: false,
      showCancelButton: true,
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      preConfirm: () => {
        const v = parseInt(document.getElementById('swal-payroll').value, 10);
        if (!v || v < 1 || v > 28) { Swal.showValidationMessage('1-28'); return false; }
        return v;
      }
    });
    if (!day) return;
    try {
      await callServer('api_savePayrollDay', day);
      DB.payrollDay = Number(day);
      renderAll();
      const cycleLabel = getPeriodLabel(DB.currentPeriod, day);
      Swal.fire({
        icon: 'success',
        title: t('payroll.saved'),
        html: `<div class="space-y-1.5 text-center">
                 <p class="text-sm text-slate-700 dark:text-slate-200">${escapeHtmlJS(t('payroll.tanggal'))}: <b>${day}</b></p>
                 <p class="text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(t('payroll.active_cycle'))}: <b>${escapeHtmlJS(cycleLabel)}</b></p>
               </div>`,
        timer: 2500,
        showConfirmButton: false,
        customClass: { popup: getSwalClass() }
      });
    } catch (e) {
      showActionError(e);
    }
  }

  const FREQ_KEYS = {
    weekly: 'rec.freq_weekly',
    biweekly: 'rec.freq_biweekly',
    monthly: 'rec.freq_monthly',
    yearly: 'rec.freq_yearly'
  };
  const freqLabel = (freq) => t(FREQ_KEYS[freq] || FREQ_KEYS.monthly);


  // Gelombang 4: interval fleksibel, tanggal berakhir, skip, dan
  // rekomendasi pola. Hitungan tanggal dari FinanceAnalysis (murni,
  // identik WIB/UTC); UI hanya menampilkan.
  function recToday() {
    if (typeof root.recurringToday === 'function') return root.recurringToday();
    if (typeof localToday === 'function') return localToday();
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function fillTpl(str, vars) {
    return String(str || '').replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] !== undefined ? String(vars[k]) : m));
  }
  function intervalLabel(r) {
    const freq = FREQ_KEYS[r.frequency] ? r.frequency : 'monthly';
    const n = Math.max(1, Math.min(12, Math.trunc(Number(r.intervalCount) || 1)));
    if (freq === 'biweekly') return freqLabel('biweekly');
    if (n === 1) return freqLabel(freq);
    if (freq === 'weekly') return fillTpl(t('rec.every_n_weeks'), { n });
    if (freq === 'monthly') return fillTpl(t('rec.every_n_months'), { n });
    return freqLabel(freq);
  }
  function nextOccurrenceOf(r, fromDate, ignoreSkip) {
    if (typeof FinanceAnalysis === 'undefined' || typeof FinanceAnalysis.nextRecurringOccurrence !== 'function') return null;
    return FinanceAnalysis.nextRecurringOccurrence(r, fromDate || recToday(), { ignoreSkip: Boolean(ignoreSkip) });
  }
  function lastOccurrenceOf(r) {
    if (typeof FinanceAnalysis === 'undefined' || typeof FinanceAnalysis.lastRecurringOccurrence !== 'function') return null;
    return FinanceAnalysis.lastRecurringOccurrence(r);
  }
  // Penolakan rekomendasi disimpan lokal per pengguna di perangkat
  // ini — tidak dikirim ke server, tidak mengganggu lagi.
  function recoDismissedKey() {
    const uid = (typeof root !== 'undefined' && root.__mkAuthUserId) || 'demo';
    return 'mk_rec_reco_dismissed:' + encodeURIComponent(String(uid));
  }
  function readDismissedReco() {
    try {
      const raw = localStorage.getItem(recoDismissedKey());
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.map(String) : [];
    } catch (_) { return []; }
  }
  function dismissRecurringRecommendation(key) {
    try {
      const next = Array.from(new Set(readDismissedReco().concat(String(key)))).slice(-200);
      localStorage.setItem(recoDismissedKey(), JSON.stringify(next));
    } catch (_) { /* penyimpanan lokal tidak tersedia: abaikan */ }
    renderRecurringRecommendations();
  }
  let recoCandidates = [];
  function renderRecurringRecommendations() {
    const el = document.getElementById('recurringRecommendations');
    if (!el) return;
    if (!root.isDataReady || typeof FinanceAnalysis === 'undefined' ||
        typeof FinanceAnalysis.detectRecurringCandidates !== 'function') {
      el.classList.add('hide'); renderHtml(el, ''); recoCandidates = []; return;
    }
    recoCandidates = FinanceAnalysis.detectRecurringCandidates(
      DB.transactions || [], DB.recurring || [],
      { today: recToday(), dismissedKeys: readDismissedReco(), limit: 3, wallets: DB.wallets || [] });
    if (!recoCandidates.length) {
      el.classList.add('hide'); renderHtml(el, ''); return;
    }
    el.classList.remove('hide');
    const cards = recoCandidates.map((c, idx) => {
      const freqLabel = intervalLabel(c).toLocaleLowerCase();
      const body = fillTpl(t('rec.reco_body'), {
        name: c.name, count: c.occurrences, freq: freqLabel,
        amount: formatRupiah(c.nominal).replace(',00', ''), last: c.lastDate
      });
      return `
        <article class="rounded-2xl border border-brand/30 bg-brand/5 dark:bg-brand/10 p-4">
          <p class="text-sm text-slate-700 dark:text-slate-200">${escapeHtmlJS(body)}</p>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">${escapeHtmlJS(fillTpl(t('rec.reco_next'), { date: c.nextDate }))}</p>
          <div class="flex flex-wrap gap-2 mt-3">
            <button type="button" ${mkActionAttrs('acceptRecurringRecommendation', [idx])} class="min-h-11 px-4 py-2 rounded-xl bg-brand text-white text-xs font-bold hover:bg-brand-hover">${escapeHtmlJS(t('rec.reco_accept'))}</button>
            <button type="button" ${mkActionAttrs('dismissRecurringRecommendation', [c.key])} class="min-h-11 px-4 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold">${escapeHtmlJS(t('rec.reco_dismiss'))}</button>
          </div>
        </article>`;
    }).join('');
    renderHtml(el, `
      <div class="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
        <h4 class="text-sm font-extrabold text-slate-800 dark:text-white">${escapeHtmlJS(t('rec.reco_title'))}</h4>
        <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-3">${escapeHtmlJS(t('rec.reco_subtitle'))}</p>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">${cards}</div>
      </div>`);
  }
  function acceptRecurringRecommendation(idx) {
    const c = recoCandidates[Number(idx)];
    if (!c) return;
    // Satu klik membuka form yang sudah terisi pola terdeteksi;
    // pengguna bisa mengubah apa pun sebelum menekan Simpan.
    openRecurringForm(null, {
      tipe: c.tipe, kategori: c.kategori, nominal: c.nominal,
      dayOfMonth: c.dayOfMonth, frequency: c.frequency,
      intervalCount: c.intervalCount, anchorDate: c.anchorDate,
      keterangan: c.keterangan || '', endsOn: '', skippedDates: [],
      isSubscription: false, active: true
    });
  }
  async function skipNextRecurringOccurrence(id) {
    const item = (DB.recurring || []).find((x) => String(x.id) === String(id));
    if (!item) return;
    const target = nextOccurrenceOf(item, recToday(), false);
    if (!target) return;
    const after = nextOccurrenceOf(
      Object.assign({}, item, { skippedDates: (item.skippedDates || []).concat(target) }),
      recToday(), false);
    const conf = await Swal.fire({
      icon: 'question',
      title: fillTpl(t('rec.skip_title'), { date: target }),
      text: fillTpl(t('rec.skip_text'), { next: after || '—' }),
      showCancelButton: true,
      confirmButtonText: t('rec.skip'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    });
    if (!conf.isConfirmed) return;
    try {
      await refreshFromServer(await callServer('api_skipRecurringOccurrence', id, target, true));
    } catch (e) { showActionError(e); }
  }
  async function unskipRecurringOccurrence(id, date) {
    try {
      await refreshFromServer(await callServer('api_skipRecurringOccurrence', id, date, false));
    } catch (e) { showActionError(e); }
  }

  function buildRecurringCardHtml(r) {
    const isActive = String(r.active) !== 'false' && r.active !== false;
    const isIncome = r.tipe === 'Pemasukan';
    const freq = FREQ_KEYS[r.frequency] ? r.frequency : 'monthly';
    const isSub = Boolean(r.isSubscription);
    const badgeClass = isActive
      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400'
      : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400';
    const amountClass = isIncome ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400';
    const catHtml = escapeHtmlJS(r.kategori);
    const scheduleLabel = (freq !== 'monthly' && r.anchorDate)
      ? ('Acuan ' + escapeHtmlJS(r.anchorDate))
      : (escapeHtmlJS(t('rec.day_prefix')) + ' ' + escapeHtmlJS(r.dayOfMonth));
    const subBadge = isSub
      ? '<span class="px-2 py-0.5 rounded-full text-xs font-bold bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">Langganan</span>'
      : '';

    const todayStr = recToday();
    const nextDate = isActive ? nextOccurrenceOf(r, todayStr, false) : null;
    const lastDate = r.endsOn ? lastOccurrenceOf(r) : null;
    const upcomingSkipped = (Array.isArray(r.skippedDates) ? r.skippedDates : [])
      .filter((d) => d >= todayStr).sort()[0] || '';
    const metaParts = [];
    if (isActive && nextDate) metaParts.push(fillTpl(t('rec.next_on'), { date: nextDate }));
    if (isActive && r.endsOn && !nextDate) metaParts.push(t('rec.ended'));
    if (lastDate) metaParts.push(fillTpl(t('rec.last_on'), { date: lastDate }));
    const metaHtml = (metaParts.length || upcomingSkipped)
      ? '<p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">' +
        escapeHtmlJS(metaParts.join(' · ')) +
        (upcomingSkipped
          ? (metaParts.length ? ' · ' : '') + escapeHtmlJS(fillTpl(t('rec.skipped_on'), { date: upcomingSkipped })) +
            ' <button type="button" ' + mkActionAttrs('unskipRecurringOccurrence', [r.id, upcomingSkipped]) +
            ' class="min-h-11 px-2 font-bold text-brand dark:text-brand-ink underline">' +
            escapeHtmlJS(t('rec.skip_undo')) + '</button>'
          : '') +
        '</p>'
      : '';
    const skipBtn = (isActive && nextDate)
      ? '<button type="button" ' + mkActionAttrs('skipNextRecurringOccurrence', [r.id]) +
        ' aria-label="' + escapeHtmlJS(t('rec.skip')) + ' ' + catHtml + '" title="' + escapeHtmlJS(t('rec.skip')) +
        '" class="min-h-11 px-2.5 rounded-xl bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs font-bold flex items-center justify-center gap-1 hover:bg-amber-100"><i class="ph ph-calendar-blank" aria-hidden="true"></i><span>' +
        escapeHtmlJS(t('rec.skip')) + '</span></button>'
      : '';

    return `
      <article class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between gap-3">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-1.5">
            <h4 class="font-bold text-slate-800 dark:text-white text-sm truncate" title="${catHtml}">${catHtml}</h4>
            <span class="px-2 py-0.5 rounded-full text-xs font-bold ${badgeClass}">${escapeHtmlJS(isActive ? t('rec.active') : t('rec.paused'))}</span>
            <span class="px-2 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">${escapeHtmlJS(intervalLabel(r))}</span>
            ${subBadge}
          </div>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">${scheduleLabel}${r.keterangan ? ' · ' + escapeHtmlJS(r.keterangan) : ''}</p>
          ${metaHtml}
          <p class="font-black text-sm mt-1 tabular-nums ${amountClass}">${isIncome ? '+' : '-'}${formatRupiah(r.nominal)}</p>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <button type="button" ${mkActionAttrs('recordRecurringFromNotif', [r.id])} aria-label="Catat sekarang ${catHtml}" title="Catat transaksi ini sekarang" class="min-h-11 px-2.5 rounded-xl bg-brand/10 dark:bg-brand/20 text-brand dark:text-brand-ink text-xs font-bold flex items-center justify-center gap-1 hover:bg-brand hover:text-white transition-colors">
            <i class="ph-bold ph-lightning" aria-hidden="true"></i> <span>Catat</span>
          </button>
          ${skipBtn}
          <button type="button" ${mkActionAttrs('toggleRecurringItem', [r.id, !isActive])} aria-label="${isActive ? 'Jeda' : 'Aktifkan'} jadwal ${catHtml}" title="${isActive ? 'Jeda' : 'Aktifkan'}" class="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-700">
            <i class="ph ph-${isActive ? 'pause' : 'play'}" aria-hidden="true"></i>
          </button>
          <button type="button" ${mkActionAttrs('openRecurringForm', [r.id])} aria-label="Edit jadwal ${catHtml}" title="Edit" class="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center hover:bg-blue-100">
            <i class="ph ph-pencil" aria-hidden="true"></i>
          </button>
          <button type="button" ${mkActionAttrs('deleteRecurringItem', [r.id])} aria-label="Hapus jadwal ${catHtml}" title="Hapus" class="w-11 h-11 rounded-xl bg-rose-50 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center hover:bg-rose-100">
            <i class="ph ph-trash" aria-hidden="true"></i>
          </button>
        </div>
      </article>`;
  }

  function renderSubscriptionRadar() {
    const radarEl = document.getElementById('subscriptionRadarCard');
    if (!radarEl) return;
    if (typeof FinanceAnalysis === 'undefined' || typeof FinanceAnalysis.computeSubscriptionRadar !== 'function') {
      radarEl.classList.add('hide');
      return;
    }
    const radar = FinanceAnalysis.computeSubscriptionRadar(DB.recurring || []);
    if (!radar.totalCount) {
      radarEl.classList.add('hide');
      renderHtml(radarEl, '');
      return;
    }
    radarEl.classList.remove('hide');
    const chips = radar.items.slice(0, 6).map((it) => {
      const label = escapeHtmlJS(it.keterangan || it.kategori);
      const statusCls = it.active ? 'bg-violet-50 dark:bg-violet-500/15 border-violet-200 dark:border-violet-700/60 text-violet-900 dark:text-violet-200' : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500';
      return `<button type="button" ${mkActionAttrs('openRecurringForm', [it.id])} class="px-2.5 py-1 rounded-xl border text-xs font-bold tabular-nums transition-colors hover:border-brand ${statusCls}">${label} · ${formatRupiah(it.monthlyEquivalent).replace(',00', '')}/bln</button>`;
    }).join('');
    renderHtml(radarEl, `
      <div class="rounded-2xl border border-violet-200/80 dark:border-violet-800/50 bg-gradient-to-br from-violet-50/80 to-white dark:from-violet-950/25 dark:to-slate-900 p-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <span class="w-9 h-9 rounded-xl bg-violet-100 dark:bg-violet-500/20 text-violet-700 dark:text-violet-300 flex items-center justify-center shrink-0">
              <i class="ph ph-arrows-clockwise text-lg" aria-hidden="true"></i>
            </span>
            <div>
              <h4 class="text-sm font-extrabold text-slate-800 dark:text-white">Radar Langganan Aktif (${radar.activeCount})</h4>
              <p class="text-xs text-slate-500 dark:text-slate-400">Estimasi beban berulang dinormalisasi ke bulanan &amp; tahunan</p>
            </div>
          </div>
          <div class="flex items-center gap-4 text-right tabular-nums">
            <div>
              <p class="text-xs font-bold uppercase text-slate-500">Per Bulan</p>
              <p class="text-sm font-black text-violet-700 dark:text-violet-300">${formatRupiah(radar.monthlyTotal).replace(',00', '')}</p>
            </div>
            <div>
              <p class="text-xs font-bold uppercase text-slate-500">Per Tahun</p>
              <p class="text-sm font-black text-slate-800 dark:text-white">${formatRupiah(radar.annualTotal).replace(',00', '')}</p>
            </div>
          </div>
        </div>
        ${chips ? `<div class="mt-3 flex flex-wrap gap-1.5">${chips}</div>` : ''}
      </div>`);
  }

  function renderRecurring() {
    renderRecurringRecommendations();
    renderSubscriptionRadar();
    const container = document.getElementById('recurringList');
    if (!container) return;
    const list = (DB.recurring || []).slice().sort((a, b) => Number(a.dayOfMonth) - Number(b.dayOfMonth));
    if (!list.length) {
      renderHtml(container, `<p class="md:col-span-2 p-6 text-center rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-sm text-slate-500">${escapeHtmlJS(t('rec.empty'))}</p>`);
      return;
    }
    renderHtml(container, list.map(buildRecurringCardHtml).join(''));
  }

  async function openRecurringForm(id, prefill) {
    const item = (DB.recurring || []).find((x) => String(x.id) === String(id));
    const cur = item || Object.assign(
      { tipe: 'Pengeluaran', kategori: '', nominal: '', dayOfMonth: 1, frequency: 'monthly', intervalCount: 1, isSubscription: false, anchorDate: '', endsOn: '', skippedDates: [], keterangan: '', active: true },
      (prefill && typeof prefill === 'object') ? prefill : {});
    const curKey = String(cur.kategori || '').trim().toLocaleLowerCase();
    const curFreq = FREQ_KEYS[cur.frequency] ? cur.frequency : 'monthly';
    const getCatList = (tipe) => {
      const raw = tipe === 'Pemasukan' ? (DB.categories.pemasukan || []) : (DB.categories.pengeluaran || []);
      const list = raw.length ? raw.slice() : ['Lainnya'];
      if (cur.kategori && !list.some((c) => String(c || '').trim().toLocaleLowerCase() === curKey)) {
        list.push(String(cur.kategori).trim());
      }
      return list;
    };
    const optsFor = (tipe) => getCatList(tipe).map((c) => {
      const selected = curKey && String(c || '').trim().toLocaleLowerCase() === curKey;
      return `<option value="${escapeHtmlJS(c)}" ${selected ? 'selected' : ''}>${escapeHtmlJS(c)}</option>`;
    }).join('');

    const curInterval = Math.max(1, Math.min(12, Math.trunc(Number(cur.intervalCount) || 1)));
    const intervalOptionsFor = (freq, selected) => {
      const options = freq === 'weekly' ? [1, 2, 3, 4]
        : freq === 'monthly' ? [1, 2, 3, 6, 12] : [1];
      if (!options.includes(selected)) options.push(selected);
      return options.sort((a, b) => a - b).map((n) =>
        '<option value="' + n + '"' + (n === selected ? ' selected' : '') + '>' +
        escapeHtmlJS(intervalLabel({ frequency: freq, intervalCount: n })) + '</option>').join('');
    };
    const res = await Swal.fire({
      title: item ? 'Edit Jadwal Rutin' : t('rec.add'),
      html: `
        <div class="text-left space-y-3">
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label for="rec-tipe" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">Tipe</label>
              <select id="rec-tipe" class="swal2-input" style="margin-top:0.35rem">
                <option value="Pengeluaran" ${cur.tipe === 'Pengeluaran' ? 'selected' : ''}>Pengeluaran</option>
                <option value="Pemasukan" ${cur.tipe === 'Pemasukan' ? 'selected' : ''}>Pemasukan</option>
              </select>
            </div>
            <div>
              <label for="rec-freq" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">Frekuensi</label>
              <select id="rec-freq" class="swal2-input" style="margin-top:0.35rem">
                <option value="monthly" ${curFreq === 'monthly' ? 'selected' : ''}>${escapeHtmlJS(freqLabel('monthly'))}</option>
                <option value="weekly" ${curFreq === 'weekly' ? 'selected' : ''}>${escapeHtmlJS(freqLabel('weekly'))}</option>
                ${curFreq === 'biweekly' ? `<option value="biweekly" selected>${escapeHtmlJS(t('rec.freq_biweekly_every'))}</option>` : ''}
                <option value="yearly" ${curFreq === 'yearly' ? 'selected' : ''}>${escapeHtmlJS(freqLabel('yearly'))}</option>
              </select>
            </div>
            <div>
              <label for="rec-interval" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('rec.interval'))}</label>
              <select id="rec-interval" class="swal2-input" style="margin-top:0.35rem">${intervalOptionsFor(curFreq === 'biweekly' ? 'weekly' : curFreq, curFreq === 'biweekly' ? 2 : curInterval)}</select>
            </div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label for="rec-day" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">Tanggal Eksekusi (1-31)</label>
              <input id="rec-day" type="number" min="1" max="31" value="${escapeHtmlJS(cur.dayOfMonth || 1)}" class="swal2-input tabular-nums" style="margin-top:0.35rem">
            </div>
            <div>
              <label for="rec-anchor" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">Tanggal Acuan</label>
              <input id="rec-anchor" type="date" value="${escapeHtmlJS(cur.anchorDate || '')}" class="swal2-input tabular-nums" style="margin-top:0.35rem">
              <p id="rec-anchor-hint" class="text-xs text-slate-500 dark:text-slate-400 mt-1">${escapeHtmlJS(t('rec.anchor_required'))}</p>
            </div>
          </div>
          <div>
            <label for="rec-ends" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtmlJS(t('rec.ends_on'))}</label>
            <input id="rec-ends" type="date" value="${escapeHtmlJS(cur.endsOn || '')}" class="swal2-input tabular-nums" style="margin-top:0.35rem">
            <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">${escapeHtmlJS(t('rec.ends_hint'))}</p>
          </div>
          <div>
            <label for="rec-kat" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">Kategori</label>
            <select id="rec-kat" class="swal2-input" style="margin-top:0.35rem">${optsFor(cur.tipe)}</select>
          </div>
          <div>
            <label for="rec-nom" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">Nominal (Rp)</label>
            <input id="rec-nom" type="text" inputmode="numeric" value="${escapeHtmlJS(cur.nominal ? formatNominalInputValue(cur.nominal) : '')}" class="swal2-input tabular-nums" style="margin-top:0.35rem" placeholder="Contoh: 350.000">
          </div>
          <div>
            <label for="rec-ket" class="block text-xs font-semibold text-slate-600 dark:text-slate-300">Catatan</label>
            <input id="rec-ket" type="text" value="${escapeHtmlJS(cur.keterangan)}" class="swal2-input" style="margin-top:0.35rem" placeholder="Contoh: Internet Rumah">
          </div>
          <label class="flex items-center gap-2 pt-1 cursor-pointer text-xs font-semibold text-slate-700 dark:text-slate-200">
            <input id="rec-sub" type="checkbox" ${cur.isSubscription ? 'checked' : ''} class="w-4 h-4 rounded accent-brand">
            <span>Tandai sebagai Langganan (tampil di Radar Langganan)</span>
          </label>
        </div>`,
      showCancelButton: true,
      confirmButtonText: t('btn.simpan'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() },
      didOpen: () => {
        bindNominalInputs(['rec-nom']);
        const tipeSel = document.getElementById('rec-tipe');
        const katSel = document.getElementById('rec-kat');
        const anchorEl = document.getElementById('rec-anchor');
        const dayEl = document.getElementById('rec-day');
        if (anchorEl && dayEl) {
          anchorEl.addEventListener('change', () => {
            if (/^\d{4}-\d{2}-\d{2}$/.test(anchorEl.value)) {
              dayEl.value = String(Number(anchorEl.value.slice(8, 10)));
            }
          });
        }
        const freqSel = document.getElementById('rec-freq');
        const intervalSel = document.getElementById('rec-interval');
        const syncInterval = () => {
          if (!freqSel || !intervalSel) return;
          const freq = freqSel.value === 'biweekly' ? 'weekly' : freqSel.value;
          const keep = freqSel.value === 'biweekly' ? 2 : (Number(intervalSel.value) || 1);
          renderSelectOptions(intervalSel,
            (freq === 'weekly' ? [1, 2, 3, 4] : freq === 'monthly' ? [1, 2, 3, 6, 12] : [1])
              .map((n) => ({ value: String(n), label: intervalLabel({ frequency: freq, intervalCount: n }) })),
            null, String(keep));
          intervalSel.disabled = freqSel.value === 'biweekly' || freq === 'yearly';
          // Interval >1 butuh fase: isi acuan dari tanggal eksekusi
          // berikutnya supaya pengguna tidak menebak.
          if (anchorEl && !anchorEl.value && (freq !== 'monthly' || keep > 1)) {
            const day = Math.max(1, Math.min(31, Number(dayEl && dayEl.value) || 1));
            const today = recToday();
            let candidate = today.slice(0, 8) + String(Math.min(day, 28)).padStart(2, '0');
            if (candidate < today && typeof FinanceAnalysis !== 'undefined') {
              candidate = FinanceAnalysis.addMonthsClamped(candidate, 1);
            }
            anchorEl.value = candidate;
            if (dayEl) dayEl.value = String(Number(candidate.slice(8, 10)));
          }
        };
        if (freqSel) freqSel.addEventListener('change', syncInterval);
        if (intervalSel) intervalSel.addEventListener('change', syncInterval);
        syncInterval();
        if (tipeSel && katSel) {
          tipeSel.addEventListener('change', () => {
            const list = getCatList(tipeSel.value);
            const matchCur = list.find((c) => String(c || '').trim().toLocaleLowerCase() === curKey);
            renderSelectOptions(katSel, list, null, matchCur);
          });
        }
      },
      preConfirm: () => {
        const tipe = document.getElementById('rec-tipe').value;
        const kategori = document.getElementById('rec-kat').value;
        const nominal = Math.round(parseFormattedNominal(document.getElementById('rec-nom').value));
        const dayOfMonth = parseInt(document.getElementById('rec-day').value, 10);
        const frequency = document.getElementById('rec-freq').value || 'monthly';
        const intervalCount = frequency === 'biweekly' ? 2
          : Math.max(1, Math.min(12, Number(document.getElementById('rec-interval').value) || 1));
        const anchorDate = document.getElementById('rec-anchor').value || '';
        const endsOn = document.getElementById('rec-ends').value || '';
        if ((frequency !== 'monthly' || intervalCount > 1) && !anchorDate) {
          Swal.showValidationMessage(t('rec.anchor_required'));
          return false;
        }
        if (endsOn && anchorDate && endsOn < anchorDate) {
          Swal.showValidationMessage('Tanggal berakhir tidak boleh sebelum tanggal acuan.');
          return false;
        }
        if (endsOn && typeof FinanceAnalysis !== 'undefined' &&
            !FinanceAnalysis.nextRecurringOccurrence(
              { frequency, intervalCount, anchorDate, dayOfMonth, endsOn }, recToday())) {
          Swal.showValidationMessage('Tanggal berakhir membuat jadwal ini tidak punya kemunculan berikutnya.');
          return false;
        }
        const isSubscription = Boolean(document.getElementById('rec-sub').checked);
        const keterangan = document.getElementById('rec-ket').value.trim();
        if (!kategori || !Number.isFinite(nominal) || nominal <= 0 || !dayOfMonth || dayOfMonth < 1 || dayOfMonth > 31) {
          Swal.showValidationMessage('Periksa tipe, kategori, nominal, dan tanggal (1-31).');
          return false;
        }
        return {
          id: item ? item.id : undefined,
          tipe, kategori, nominal, dayOfMonth, frequency, intervalCount, anchorDate,
          endsOn, skippedDates: Array.isArray(cur.skippedDates) ? cur.skippedDates : [],
          isSubscription, keterangan,
          active: String(cur.active) !== 'false' && cur.active !== false
        };
      }
    });
    if (!res.isConfirmed || !res.value) return;
    try {
      // Optimistic locking (Gelombang 7c): kirim versi + snapshot
      // jadwal yang sedang diedit; konflik ditangani lewat dialog.
      const recBase = (DB.recurring || []).find((x) => String(x.id) === String(res.value.id));
      const base = recBase ? Object.assign({}, recBase) : null;
      const sc = (typeof window !== 'undefined' && window.__mkFeat && window.__mkFeat.syncConflict) || null;
      let data;
      try {
        data = await callServer('api_saveRecurring',
          base ? Object.assign({}, res.value, { __base: base }) : res.value,
          base ? base.version : undefined);
      } catch (e) {
        if (!sc) throw e;
        const r = await sc.handleOnlineConflict(e, callServer, refreshFromServer);
        if (!r.handled) throw e;
        data = r.result;
      }
      if (!data) return;
      await refreshFromServer(data);
      Swal.fire({ icon: 'success', title: t('alert.saved'), timer: 1200, showConfirmButton: false, customClass: { popup: getSwalClass() } });
    } catch (e) {
      showActionError(e);
    }
  }

  async function toggleRecurringItem(id, active) {
    try {
      await refreshFromServer(await callServer('api_toggleRecurring', id, active));
    } catch (e) {
      showActionError(e);
    }
  }

  async function deleteRecurringItem(id) {
    const conf = await Swal.fire({
      icon: 'warning',
      title: t('alert.confirm_delete'),
      text: 'Jadwal transaksi rutin ini akan dihapus.',
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      confirmButtonText: t('btn.ya_hapus'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    });
    if (!conf.isConfirmed) return;
    try {
      const recBase = (DB.recurring || []).find((x) => String(x.id) === String(id));
      const sc = (typeof window !== 'undefined' && window.__mkFeat && window.__mkFeat.syncConflict) || null;
      let data;
      try {
        data = await callServer('api_deleteRecurring', id, recBase ? recBase.version : undefined);
      } catch (e) {
        if (!sc) throw e;
        const r = await sc.handleOnlineConflict(e, callServer, refreshFromServer);
        if (!r.handled) throw e;
        data = r.result;
      }
      await refreshFromServer(data);
    } catch (e) {
      showActionError(e);
    }
  }

  Object.assign(root, {
    settingPayrollDay,
    renderRecurring,
    renderRecurringRecommendations,
    acceptRecurringRecommendation,
    dismissRecurringRecommendation,
    skipNextRecurringOccurrence,
    unskipRecurringOccurrence,
    openRecurringForm,
    toggleRecurringItem,
    deleteRecurringItem
  });
})(typeof window !== 'undefined' ? window : globalThis);
