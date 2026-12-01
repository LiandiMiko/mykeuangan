// @depends-on: error-messages.js
(function (root) {
  'use strict';

  // Gelombang 5.3 (Q10): di Node, muat helper bersama agar
  // localDateKey() tersedia (di browser error-messages.js sudah
  // dimuat pertama lewat build.mjs).
  if (typeof module !== 'undefined' && module.exports) {
    try { require('./error-messages.js'); } catch (_) { /* abaikan: fallback lokal di bawah */ }
  }

  function parsePeriod(period) {
    const match = /^(\d{4})-(\d{2})$/.exec(String(period || ''));
    if (!match) throw new Error('Periode harus berformat YYYY-MM.');
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (month < 1 || month > 12) throw new Error('Bulan periode tidak valid.');
    return { year, month };
  }

  // Gelombang 5.3 (Q10): satu implementasi format tanggal lokal —
  // delegasi ke localDateKey() bersama (error-messages.js). Fallback
  // lokal hanya bila modul dimuat sendiri tanpa helper bersama.
  function formatDate(date) {
    if (typeof localDateKey === 'function') return localDateKey(date);
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return date.getFullYear() + '-' + month + '-' + day;
  }

  function shiftPeriod(period, amount) {
    const parts = parsePeriod(period);
    const shifted = new Date(parts.year, parts.month - 1 + Number(amount || 0), 1);
    return shifted.getFullYear() + '-' + String(shifted.getMonth() + 1).padStart(2, '0');
  }

  // Defect QA-6 (v3.20.34): getPeriodRange() murni — (period, payrollDay)
  // selalu menghasilkan {start, end} yang sama — tapi isInPeriod()
  // memanggilnya untuk SETIAP transaksi di setiap lintasan agregasi
  // (satu render strip Runway = 7 lintasan penuh atas semua transaksi:
  // computeCashflowRunway + computeFinancialHealthRatios, yang di
  // dalamnya buildAiCashflowPayload + monthlyCashflowSeries 3 siklus).
  // Tiap panggilan membangun ulang 2 objek Date + regex + format —
  // ~93% biaya isInPeriod. Cache kecil (FIFO, maks 16 entri) membuat
  // hasilnya IDENTIK (fungsi murni, string tanggal yang sama) dengan
  // biaya sekali hitung per (period, payrollDay). Objek baru dikembalikan
  // setiap kali supaya pemanggil tidak bisa merusak isi cache.
  const periodRangeCache = new Map();
  const PERIOD_RANGE_CACHE_MAX = 16;
  function getPeriodRange(period, payrollDay) {
    const payDay = Number(payrollDay) || 1;
    const cacheKey = String(period || '') + '|' + payDay;
    const cached = periodRangeCache.get(cacheKey);
    if (cached) return { start: cached.start, end: cached.end };
    const parts = parsePeriod(period);
    let range;
    if (payDay <= 1) {
      range = {
        start: formatDate(new Date(parts.year, parts.month - 1, 1)),
        end: formatDate(new Date(parts.year, parts.month, 0))
      };
    } else {
      range = {
        start: formatDate(new Date(parts.year, parts.month - 2, payDay)),
        end: formatDate(new Date(parts.year, parts.month - 1, payDay - 1))
      };
    }
    if (periodRangeCache.size >= PERIOD_RANGE_CACHE_MAX) {
      const oldestKey = periodRangeCache.keys().next().value;
      if (oldestKey !== undefined) periodRangeCache.delete(oldestKey);
    }
    periodRangeCache.set(cacheKey, range);
    return { start: range.start, end: range.end };
  }

  function isInPeriod(tanggal, period, payrollDay) {
    const date = String(tanggal || '').slice(0, 10);
    const range = getPeriodRange(period, payrollDay);
    return date >= range.start && date <= range.end;
  }

  function normalizeCategoryKey(category) {
    return String(category || '').trim().toLocaleLowerCase();
  }

  function cleanCategoryLabel(category) {
    return String(category || '').trim();
  }

  function pickDisplayLabel(existing, candidate) {
    if (!candidate) return existing || '';
    if (!existing) return candidate;
    if (existing === existing.toLocaleLowerCase() && candidate !== candidate.toLocaleLowerCase()) {
      return candidate;
    }
    return existing;
  }

  function isDebtCategory(category) {
    const value = cleanCategoryLabel(category);
    return /^(utang|piutang)/i.test(value);
  }

  function summarizePeriod(budgets, transactions, period, payrollDay) {
    const monthlyBudgets = (budgets || []).filter((budget) =>
      String(budget.bulan || '').slice(0, 7) === period
    );
    const labelByKey = new Map();
    const planByCategory = new Map();
    monthlyBudgets.forEach((budget) => {
      const label = cleanCategoryLabel(budget.kategori);
      const key = normalizeCategoryKey(label);
      if (label && !labelByKey.has(key)) labelByKey.set(key, label);
      planByCategory.set(key, (planByCategory.get(key) || 0) + (Number(budget.jumlah) || 0));
    });

    const actualByCategory = new Map();
    let actualTotal = 0;

    (transactions || []).forEach((transaction) => {
      const label = cleanCategoryLabel(transaction.kategori);
      const key = normalizeCategoryKey(label);
      if (transaction.tipe !== 'Pengeluaran' ||
          isDebtCategory(label) ||
          !isInPeriod(transaction.tanggal, period, payrollDay)) {
        return;
      }

      if (!labelByKey.has(key)) {
        if (label) labelByKey.set(key, label);
      } else if (!planByCategory.has(key)) {
        labelByKey.set(key, pickDisplayLabel(labelByKey.get(key), label));
      }
      const amount = Number(transaction.nominal) || 0;
      actualByCategory.set(key, (actualByCategory.get(key) || 0) + amount);
      actualTotal += amount;
    });

    const budgetTotal = Array.from(planByCategory.values()).reduce((sum, amount) => sum + amount, 0);
    const keys = new Set([...planByCategory.keys(), ...actualByCategory.keys()]);
    const rows = Array.from(keys)
      .map((key) => {
        const plan = planByCategory.get(key) || 0;
        const actual = actualByCategory.get(key) || 0;
        return {
          category: labelByKey.get(key) || key,
          plan,
          actual,
          remaining: plan - actual,
          percent: plan > 0 ? actual / plan * 100 : null
        };
      })
      .sort((left, right) => left.category.localeCompare(right.category));

    return {
      period,
      budgetTotal,
      actualTotal,
      remaining: budgetTotal - actualTotal,
      rows
    };
  }

  function monthlyTrend(budgets, transactions, endPeriod, payrollDay, count) {
    const total = Math.max(1, Math.min(24, Math.trunc(Number(count) || 6)));
    parsePeriod(endPeriod);
    return Array.from({ length: total }, (_, index) => {
      const period = shiftPeriod(endPeriod, index - total + 1);
      return summarizePeriod(budgets, transactions, period, payrollDay);
    });
  }

  function periodInsights(budgets, transactions, period, payrollDay) {
    const current = summarizePeriod(budgets, transactions, period, payrollDay);
    const previousPeriod = shiftPeriod(period, -1);
    const previous = summarizePeriod(budgets, transactions, previousPeriod, payrollDay);
    const highestSpending = current.rows
      .filter((row) => row.actual > 0)
      .sort((left, right) => right.actual - left.actual || left.category.localeCompare(right.category))[0] || null;

    return {
      period: current,
      previousPeriod: previous,
      spendingChange: current.actualTotal - previous.actualTotal,
      spendingChangePercent: previous.actualTotal > 0
        ? (current.actualTotal - previous.actualTotal) / previous.actualTotal * 100
        : null,
      highestSpending,
      overBudget: current.rows
        .filter((row) => row.plan > 0 && row.actual > row.plan)
        .sort((left, right) => (right.actual - right.plan) - (left.actual - left.plan))
    };
  }

  function goalProgress(currentAmount, targetAmount) {
    const current = Math.max(0, Number(currentAmount) || 0);
    const target = Number(targetAmount);
    if (!Number.isFinite(target) || target <= 0) return 0;
    return Math.min(100, current / target * 100);
  }

  // Cash semantics mirror PostgreSQL wallet_balance_amount: raw category
  // prefix is case-insensitive, debt inflow is not cash, transfer fees are cash out.
  function walletCashDelta(tx) {
    const n = Number(tx.nominal) || 0;
    const cat = String(tx.kategori || '');
    if (/^piutang/i.test(cat)) return tx.tipe === 'Pemasukan' ? n : -n;
    if (/^utang/i.test(cat)) return tx.tipe === 'Pemasukan' ? 0 : -n;
    return tx.tipe === 'Pemasukan' ? n : -n;
  }

  function computeWalletBalances(wallets, transactions, transfers) {
    const bal = new Map(wallets.map(w => [w.id, Number(w.openingBalance) || 0]));
    const def = wallets.length ? wallets[0].id : null;
    for (const tx of transactions) {
      const id = tx.walletId && bal.has(tx.walletId) ? tx.walletId : def;
      if (id !== null && id !== undefined) bal.set(id, (bal.get(id) || 0) + walletCashDelta(tx));
    }
    for (const x of transfers) {
      const n = Number(x.nominal) || 0, f = Number(x.fee) || 0;
      if (x.fromWallet && bal.has(x.fromWallet)) bal.set(x.fromWallet, bal.get(x.fromWallet) - (n + f));
      if (x.toWallet && bal.has(x.toWallet)) bal.set(x.toWallet, bal.get(x.toWallet) + n);
    }
    return Object.fromEntries(bal);
  }

  function aggregateWalletAndPeriodFlows(transactions, wallets, transfers, period, payrollDay) {
    let incomeTotal = 0;
    let expenseTotal = 0;
    let saldoKasFallback = 0;
    let utangTotal = 0;
    let piutangTotal = 0;
    const incomeTotals = new Map();
    const expenseTotals = new Map();
    const incomeLabels = new Map();
    const expenseLabels = new Map();
    const walletBalances = computeWalletBalances(wallets, transactions, transfers);

    transactions.forEach((t) => {
      const cat = cleanCategoryLabel(t.kategori);
      const catKey = normalizeCategoryKey(cat);
      const amount = Number(t.nominal) || 0;
      const isPiutang = /^piutang/i.test(String(t.kategori || ''));
      const isUtang = !isPiutang && /^utang/i.test(String(t.kategori || ''));
      if (isPiutang) piutangTotal += t.tipe === 'Pengeluaran' ? amount : -amount;
      else if (isUtang) utangTotal += t.tipe === 'Pemasukan' ? amount : -amount;
      saldoKasFallback += walletCashDelta(t);
      if (!isDebtCategory(cat) && isInPeriod(t.tanggal, period, payrollDay)) {
        if (t.tipe === 'Pemasukan') {
          incomeTotal += amount;
          incomeLabels.set(catKey, pickDisplayLabel(incomeLabels.get(catKey), cat));
          incomeTotals.set(catKey, (incomeTotals.get(catKey) || 0) + amount);
        } else if (t.tipe === 'Pengeluaran') {
          expenseTotal += amount;
          expenseLabels.set(catKey, pickDisplayLabel(expenseLabels.get(catKey), cat));
          expenseTotals.set(catKey, (expenseTotals.get(catKey) || 0) + amount);
        }
      }
    });

    const buildLabeledMap = (totals, labels) => {
      const out = new Map();
      totals.forEach((val, key) => { out.set(labels.get(key) || key, val); });
      return out;
    };

    const walletsTotal = wallets.length ? Object.values(walletBalances).reduce((s, v) => s + v, 0) : saldoKasFallback;
    return {
      incomeTotal,
      expenseTotal,
      incomeByCat: buildLabeledMap(incomeTotals, incomeLabels),
      expenseByCat: buildLabeledMap(expenseTotals, expenseLabels),
      walletsTotal,
      walletBalances,
      utangTotal,
      piutangTotal
    };
  }

  function monthlyCashflowSeries(transactions, endPeriod, payrollDay, count) {
    const total = Math.max(1, Math.min(24, Math.trunc(Number(count) || 6)));
    parsePeriod(endPeriod);
    const list = Array.isArray(transactions) ? transactions : [];
    return Array.from({ length: total }, (_, index) => {
      const period = shiftPeriod(endPeriod, index - total + 1);
      let incomeTotal = 0;
      let expenseTotal = 0;
      list.forEach((transaction) => {
        if (isDebtCategory(transaction.kategori) || !isInPeriod(transaction.tanggal, period, payrollDay)) {
          return;
        }
        const amount = Number(transaction.nominal) || 0;
        if (transaction.tipe === 'Pemasukan') incomeTotal += amount;
        else if (transaction.tipe === 'Pengeluaran') expenseTotal += amount;
      });
      return {
        period,
        incomeTotal,
        expenseTotal,
        netCashflow: incomeTotal - expenseTotal
      };
    });
  }

  function summarizeGoalsAndRecurring(goals, recurring) {
    const activeGoals = goals.filter((g) => Number(g.targetAmount) > 0);
    const totalTarget = activeGoals.reduce((sum, g) => sum + (Number(g.targetAmount) || 0), 0);
    const totalSaved = activeGoals.reduce((sum, g) => sum + (Number(g.currentAmount) || 0), 0);
    const activeRecurring = recurring.filter((r) => String(r.active) !== 'false' && r.active !== false);
    const monthlyIncome = activeRecurring.filter((r) => r.tipe === 'Pemasukan').reduce((s, r) => s + (Number(r.nominal) || 0), 0);
    const monthlyExpense = activeRecurring.filter((r) => r.tipe === 'Pengeluaran').reduce((s, r) => s + (Number(r.nominal) || 0), 0);
    return {
      goalsSummary: {
        count: activeGoals.length,
        totalTarget,
        totalSaved,
        completionPct: totalTarget > 0 ? Number(Math.min(100, (totalSaved / totalTarget) * 100).toFixed(1)) : 0
      },
      recurringSummary: { activeCount: activeRecurring.length, monthlyIncome, monthlyExpense }
    };
  }

  function buildAiCashflowPayload(data, period, payrollDay) {
    const src = data && typeof data === 'object' ? data : {};
    const transactions = Array.isArray(src.transactions) ? src.transactions : [];
    const wallets = Array.isArray(src.wallets) ? src.wallets : [];
    const transfers = Array.isArray(src.transfers) ? src.transfers : [];
    const assets = Array.isArray(src.assets) ? src.assets : [];
    const budgets = Array.isArray(src.budgets) ? src.budgets : [];
    const goals = Array.isArray(src.goals) ? src.goals : [];
    const recurring = Array.isArray(src.recurring) ? src.recurring : [];

    const range = getPeriodRange(period, payrollDay);
    const previousPeriod = shiftPeriod(period, -1);
    const insights = periodInsights(budgets, transactions, period, payrollDay);
    const flows = aggregateWalletAndPeriodFlows(transactions, wallets, transfers, period, payrollDay);
    const { incomeTotal, expenseTotal, incomeByCat, expenseByCat, walletsTotal, utangTotal, piutangTotal } = flows;

    const assetsTotal = assets.reduce((sum, a) => sum + (Number(a.value) || 0), 0);
    const netWorth = walletsTotal + assetsTotal + piutangTotal - utangTotal;
    const netCashflow = incomeTotal - expenseTotal;
    const savingsRate = incomeTotal > 0 ? Number(((netCashflow / incomeTotal) * 100).toFixed(1)) : 0;
    const topExpenses = Array.from(expenseByCat.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([category, amount]) => ({
        category,
        amount,
        sharePct: expenseTotal > 0 ? Number(((amount / expenseTotal) * 100).toFixed(1)) : 0
      }));
    const topIncomes = Array.from(incomeByCat.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 3)
      .map(([category, amount]) => ({ category, amount }));
    const { goalsSummary, recurringSummary } = summarizeGoalsAndRecurring(goals, recurring);

    return {
      period,
      range,
      previousPeriod,
      incomeTotal,
      expenseTotal,
      netCashflow,
      savingsRate,
      topExpenses,
      topIncomes,
      budgetSummary: {
        budgetTotal: insights.period.budgetTotal,
        actualTotal: insights.period.actualTotal,
        remaining: insights.period.remaining,
        overBudget: insights.overBudget.map((r) => ({
          category: r.category,
          plan: r.plan,
          actual: r.actual,
          overAmount: r.actual - r.plan
        }))
      },
      spendingChange: insights.spendingChange,
      spendingChangePercent: insights.spendingChangePercent !== null
        ? Number(insights.spendingChangePercent.toFixed(1))
        : null,
      walletsTotal,
      assetsTotal,
      utangTotal,
      piutangTotal,
      netWorth,
      goalsSummary,
      recurringSummary
    };
  }

  const coreApi = {
    normalizeCategoryKey, cleanCategoryLabel,
    parsePeriod, formatDate, shiftPeriod, getPeriodRange, isInPeriod, isDebtCategory,
    summarizePeriod, monthlyTrend, periodInsights, goalProgress,
    walletCashDelta, computeWalletBalances, aggregateWalletAndPeriodFlows, monthlyCashflowSeries, buildAiCashflowPayload
  };
  root.FinanceAnalysisCore = coreApi;
  if (typeof module !== 'undefined' && module.exports) module.exports = coreApi;
})(typeof window !== 'undefined' ? window : globalThis);
