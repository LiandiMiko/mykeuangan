// @depends-on: finance-analysis-core.js
(function (root) {
  'use strict';

  const core = (typeof module !== 'undefined' && module.exports)
    ? require('./finance-analysis-core.js')
    : root.FinanceAnalysisCore;

  function projectGoalMilestone(currentAmount, targetAmount, targetDate, monthlySavingOverride, avgMonthlySavings, todayStr) {
    const cur = Math.max(0, Number(currentAmount) || 0);
    const target = Number(targetAmount);
    if (!Number.isFinite(target) || target <= 0) {
      return { status: 'invalid', remaining: 0, projectedMonths: 0, projectedDate: '', label: 'Target tidak valid' };
    }
    const remaining = Math.max(0, target - cur);
    if (remaining <= 0) {
      return { status: 'completed', remaining: 0, projectedMonths: 0, projectedDate: '', label: 'Target sudah tercapai!' };
    }

    const todayDate = todayStr ? new Date(todayStr + 'T00:00:00Z') : new Date();
    const savingRate = Math.max(0, Number(monthlySavingOverride) || 0) || Math.max(0, Number(avgMonthlySavings) || 0);
    let projectedMonths = null;
    let projectedDate = '';
    if (savingRate > 0) {
      projectedMonths = Math.ceil(remaining / savingRate);
      const proj = new Date(Date.UTC(todayDate.getUTCFullYear(), todayDate.getUTCMonth() + projectedMonths, 1));
      projectedDate = proj.toISOString().slice(0, 7);
    }

    let status = 'in_progress';
    let targetMonthsRemaining = null;
    if (targetDate && /^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
      const tDate = new Date(targetDate + 'T00:00:00Z');
      const diffDays = Math.ceil((tDate.getTime() - todayDate.getTime()) / (1000 * 60 * 60 * 24));
      if (diffDays <= 0) status = 'overdue';
      else targetMonthsRemaining = Math.max(1, Math.round(diffDays / 30.4));
    }

    return {
      status,
      remaining: Math.round(remaining),
      percent: Math.min(100, Math.round((cur / target) * 100)),
      projectedMonths,
      projectedDate,
      targetMonthsRemaining,
      savingRate: Math.round(savingRate)
    };
  }

  function resolveDueDateInCycle(rawDay, payDay, startYm, endYm, startDays, endDays) {
    const recDay = Math.max(1, Math.min(31, Math.trunc(Number(rawDay) || 1)));
    if (payDay <= 1) return endYm + '-' + String(Math.min(recDay, endDays)).padStart(2, '0');
    if (recDay >= payDay) return startYm + '-' + String(Math.min(recDay, startDays)).padStart(2, '0');
    return endYm + '-' + String(Math.min(recDay, endDays)).padStart(2, '0');
  }

  function addDaysIso(isoDate, deltaDays) {
    const [y, m, d] = String(isoDate).slice(0, 10).split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
    return dt.toISOString().slice(0, 10);
  }

  function normalizeRecFrequency(freq) {
    const v = String(freq || 'monthly').toLowerCase();
    return (v === 'weekly' || v === 'biweekly' || v === 'yearly') ? v : 'monthly';
  }

  // Gelombang 4: satu kalender kemunculan bersama (core) untuk
  // interval fleksibel, tanggal berakhir, dan skip. Jadwal klasik
  // bulanan tanpa acuan berperilaku persis seperti sebelumnya.
  function collectCycleDueDates(rec, range) {
    const rule = core.normalizeRecurringRule(rec);
    const classicMonthly = rule.frequency === 'monthly' && rule.intervalCount === 1 && !rule.anchorDate;
    const postingStartsOn = String(rec.postingStartsOn ?? rec.posting_starts_on ?? '').slice(0, 10);
    let floor = range.start;
    if (!classicMonthly && core.isValidIsoDay(postingStartsOn) && postingStartsOn > floor) {
      floor = postingStartsOn;
    }
    if (floor > range.end) return [];
    return core.recurringOccurrencesBetween(rec, floor, range.end);
  }

  function getDueRecurringBills(recurringList, transactions, todayStr, period, payrollDay) {
    const curDateStr = /^\d{4}-\d{2}-\d{2}$/.test(String(todayStr || ''))
      ? String(todayStr).slice(0, 10)
      : core.formatDate(new Date());
    const activePeriod = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(period || '')) ? String(period) : curDateStr.slice(0, 7);
    const payDay = Number(payrollDay) || 1;
    const range = core.getPeriodRange(activePeriod, payDay);
    const startYm = range.start.slice(0, 7);
    const endYm = range.end.slice(0, 7);
    const startDays = new Date(Date.UTC(Number(startYm.slice(0, 4)), Number(startYm.slice(5, 7)), 0)).getUTCDate();
    const endDays = new Date(Date.UTC(Number(endYm.slice(0, 4)), Number(endYm.slice(5, 7)), 0)).getUTCDate();

    const activeList = (Array.isArray(recurringList) ? recurringList : [])
      .filter((r) => r && String(r.active) !== 'false' && r.active !== false);
    const txList = (Array.isArray(transactions) ? transactions : []).filter((t) =>
      core.isInPeriod(t.tanggal, activePeriod, payDay)
    );

    const dueBills = [];
    let totalDueAmount = 0;

    activeList.forEach((rec) => {
      const recNominal = Number(rec.nominal) || 0;
      const recCat = String(rec.kategori || '').trim().toLowerCase();
      const recDay = Math.max(1, Math.min(31, Math.trunc(Number(rec.dayOfMonth ?? rec.day_of_month) || 1)));
      const freq = normalizeRecFrequency(rec.frequency);
      const isSubscription = Boolean(rec.isSubscription ?? rec.is_subscription);
      const lastRunDate = String(rec.lastRun ?? rec.last_run ?? '').slice(0, 10);
      const candidates = collectCycleDueDates(rec, range)
        .filter((d) => d <= curDateStr);

      if (freq === 'monthly' || freq === 'yearly') {
        const dueDate = candidates[0] || '';
        const lastRunInPeriod = lastRunDate && dueDate && (freq === 'yearly' ? lastRunDate >= dueDate : lastRunDate.slice(0, 7) >= dueDate.slice(0, 7));
        const alreadyTransacted = lastRunInPeriod || txList.some((tx) =>
          tx.tipe === rec.tipe &&
          String(tx.kategori || '').trim().toLowerCase() === recCat &&
          Math.abs((Number(tx.nominal) || 0) - recNominal) <= 1
        );
        if (!alreadyTransacted && dueDate) {
          dueBills.push({
            id: rec.id, tipe: rec.tipe, kategori: rec.kategori, nominal: recNominal,
            keterangan: rec.keterangan || '', dayOfMonth: recDay, dueDate,
            frequency: freq, isSubscription,
            intervalCount: core.normalizeRecurringRule(rec).intervalCount
          });
          totalDueAmount += recNominal;
        }
        return;
      }

      candidates.forEach((dueDate) => {
        if (lastRunDate && lastRunDate >= dueDate) return;
        const matchedTx = txList.some((tx) =>
          String(tx.tanggal || '').slice(0, 10) === dueDate &&
          tx.tipe === rec.tipe &&
          String(tx.kategori || '').trim().toLowerCase() === recCat &&
          Math.abs((Number(tx.nominal) || 0) - recNominal) <= 1
        );
        if (!matchedTx) {
          dueBills.push({
            id: rec.id, tipe: rec.tipe, kategori: rec.kategori, nominal: recNominal,
            keterangan: rec.keterangan || '', dayOfMonth: recDay, dueDate,
            frequency: freq, isSubscription,
            intervalCount: core.normalizeRecurringRule(rec).intervalCount
          });
          totalDueAmount += recNominal;
        }
      });
    });

    return { dueBills, count: dueBills.length, totalDueAmount };
  }

  function computeSubscriptionRadar(recurringList) {
    const ANNUAL_FACTOR = { weekly: 52, biweekly: 26, monthly: 12, yearly: 1 };
    const items = (Array.isArray(recurringList) ? recurringList : [])
      .filter((r) => r && Boolean(r.isSubscription ?? r.is_subscription))
      .map((r) => {
        const nominal = Math.max(0, Math.round(Number(r.nominal) || 0));
        const frequency = normalizeRecFrequency(r.frequency);
        const active = String(r.active) !== 'false' && r.active !== false;
        const intervalCount = core.normalizeRecurringRule(r).intervalCount;
        const factor = (ANNUAL_FACTOR[frequency] || 12) / intervalCount;
        const annualEstimate = nominal * factor;
        const monthlyEquivalent = Math.round(annualEstimate / 12);
        return {
          id: r.id,
          tipe: r.tipe || 'Pengeluaran',
          kategori: r.kategori || '',
          keterangan: r.keterangan || '',
          nominal,
          frequency,
          active,
          dayOfMonth: r.dayOfMonth ?? r.day_of_month ?? 1,
          anchorDate: String(r.anchorDate ?? r.anchor_date ?? '').slice(0, 10),
          intervalCount,
          monthlyEquivalent,
          annualEstimate
        };
      })
      .sort((a, b) => Number(b.active) - Number(a.active) || b.monthlyEquivalent - a.monthlyEquivalent);

    const activeExpense = items.filter((it) => it.active && it.tipe !== 'Pemasukan');
    const annualTotal = activeExpense.reduce((s, it) => s + it.annualEstimate, 0);
    const monthlyTotal = Math.round(annualTotal / 12);
    return {
      items,
      activeCount: activeExpense.length,
      totalCount: items.length,
      monthlyTotal,
      annualTotal
    };
  }

  function parseIsoDayMs(isoDate) {
    const [y, m, d] = String(isoDate).slice(0, 10).split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  }

  // precomputedSummary opsional (tambal lag 2): summarizePeriod
  // ter-cache lapisan UI untuk periode aktif yang sama.
  function computeCycleForecast(transactions, budgets, period, payrollDay, todayStr, precomputedSummary) {
    const activePeriod = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(period || ''))
      ? String(period)
      : core.formatDate(new Date()).slice(0, 7);
    const curDate = /^\d{4}-\d{2}-\d{2}$/.test(String(todayStr || ''))
      ? String(todayStr).slice(0, 10)
      : core.formatDate(new Date());
    const range = core.getPeriodRange(activePeriod, payrollDay);
    const summary = precomputedSummary || core.summarizePeriod(budgets, transactions, activePeriod, payrollDay);
    const dayMs = 86400000;
    const totalDays = Math.max(1, Math.round((parseIsoDayMs(range.end) - parseIsoDayMs(range.start)) / dayMs) + 1);
    const isUpcoming = curDate < range.start;
    const isCompleted = curDate > range.end;
    const isCurrentCycle = !isUpcoming && !isCompleted;
    const elapsedDays = isUpcoming
      ? 0
      : (isCompleted ? totalDays : Math.max(1, Math.round((parseIsoDayMs(curDate) - parseIsoDayMs(range.start)) / dayMs) + 1));
    const remainingDays = Math.max(0, totalDays - elapsedDays);
    const actualExpense = summary.actualTotal;
    const budgetTotal = summary.budgetTotal;
    const dailyBurnRate = elapsedDays > 0 ? Math.round(actualExpense / elapsedDays) : 0;
    const projectedExpense = isCurrentCycle ? Math.round(dailyBurnRate * totalDays) : actualExpense;
    const remainingBudget = budgetTotal > 0 ? budgetTotal - actualExpense : null;
    const dailySafeAllowance = (budgetTotal > 0 && remainingDays > 0)
      ? Math.max(0, Math.floor(remainingBudget / remainingDays))
      : null;
    const projectedVariance = budgetTotal > 0 ? budgetTotal - projectedExpense : null;
    let status = 'active';
    if (isUpcoming) status = 'upcoming';
    else if (isCompleted) status = 'completed';
    else if (budgetTotal > 0) {
      status = projectedExpense > budgetTotal ? 'over' : (projectedExpense >= budgetTotal * 0.85 ? 'warning' : 'safe');
    }

    return {
      period: activePeriod, range, totalDays, elapsedDays, remainingDays, isCurrentCycle,
      actualExpense, budgetTotal, dailyBurnRate, projectedExpense,
      remainingBudget, dailySafeAllowance, projectedVariance, status
    };
  }

  const backupApi = {
    projectGoalMilestone, getDueRecurringBills, computeSubscriptionRadar, computeCycleForecast
  };
  // Gelombang 2 v3.28: fungsi restore (prepareBackupRestorePayload,
  // filterNewBackup*, konstanta backup) pindah ke
  // finance-analysis-restore.js yang dimuat malas di browser dan
  // menggabungkan diri ke objek ini saat tiba. Di Node digabung di sini
  // supaya require('./finance-analysis-backup.js') tetap API lengkap.
  if (typeof module !== 'undefined' && module.exports) {
    Object.assign(backupApi, require('./finance-analysis-restore.js'));
  } else if (root.FinanceAnalysisRestore) {
    Object.assign(backupApi, root.FinanceAnalysisRestore);
  }
  root.FinanceAnalysisBackup = backupApi;
  if (typeof module !== 'undefined' && module.exports) module.exports = backupApi;
})(typeof window !== 'undefined' ? window : globalThis);
