/* global DB, FinanceAnalysis, Chart, formatRupiah, formatShortIDR, getMonthShort, t */
/* ============================================================
   FEATURES — BUDGET CHARTS & NET WORTH EVOLUTION CHART
   ============================================================ */
(function (root) {
  'use strict';

  let budgetCategoryChartInstance = null;
  let budgetCashflowChartInstance = null;

  function renderCategoryDonutChart(theme) {
    const catCanvas = document.getElementById('budgetCategoryChart');
    const catEmpty = document.getElementById('budgetCategoryChartEmpty');
    if (!catCanvas) return;

    const summary = FinanceAnalysis.summarizePeriod(DB.budgets, DB.transactions, DB.currentPeriod, DB.payrollDay);
    const nonZero = summary.rows.filter((r) => r.actual > 0).sort((a, b) => b.actual - a.actual);

    if (budgetCategoryChartInstance) {
      budgetCategoryChartInstance.destroy();
      budgetCategoryChartInstance = null;
    }
    if (!nonZero.length) {
      catCanvas.style.display = 'none';
      catCanvas.setAttribute('aria-label', 'Grafik proporsi pengeluaran per kategori. Belum ada transaksi pengeluaran di periode ini.');
      if (catEmpty) catEmpty.classList.remove('hidden');
      return;
    }

    catCanvas.style.display = 'block';
    if (catEmpty) catEmpty.classList.add('hidden');
    const top = nonZero.slice(0, 6);
    const restSum = nonZero.slice(6).reduce((s, r) => s + r.actual, 0);
    if (restSum > 0) top.push({ category: 'Lainnya', actual: restSum });

    // Gelombang 6 (U20): ringkasan kategori terbesar untuk screen reader.
    const catTotal = nonZero.reduce((s, r) => s + r.actual, 0);
    const topShare = catTotal > 0 ? Math.round((top[0].actual / catTotal) * 100) : 0;
    catCanvas.setAttribute('aria-label', 'Grafik proporsi pengeluaran per kategori. Kategori terbesar ' +
      top[0].category + ', ' + formatRupiah(top[0].actual).replace(',00', '') +
      ' (' + topShare + '% dari total pengeluaran).');
    const palette = [theme.brandHex, '#10b981', '#f59e0b', '#ec4899', '#0ea5e9', '#8b5cf6', '#64748b'];
    budgetCategoryChartInstance = new Chart(catCanvas.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels: top.map((r) => r.category),
        datasets: [{
          data: top.map((r) => r.actual),
          backgroundColor: top.map((_, i) => palette[i % palette.length]),
          borderWidth: 2,
          borderColor: theme.isDark ? '#0f172a' : '#ffffff'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        ...(typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? { animation: false } : {}),
        cutout: '62%',
        plugins: {
          legend: { position: (typeof window !== 'undefined' && window.innerWidth < 640) ? 'bottom' : 'right', labels: { color: theme.textColor, boxWidth: 10, font: { family: 'Inter', size: 11 } } },
          tooltip: { callbacks: { label: (ctx) => ctx.label + ': ' + formatRupiah(ctx.parsed).replace(',00', '') } }
        }
      }
    });
  }

  function renderCashflowBarChart(theme) {
    const cfCanvas = document.getElementById('budgetCashflowChart');
    const cfEmpty = document.getElementById('budgetCashflowChartEmpty');
    if (!cfCanvas) return;

    const series = FinanceAnalysis.monthlyCashflowSeries(DB.transactions, DB.currentPeriod, DB.payrollDay, 6);
    const trend = FinanceAnalysis.monthlyTrend(DB.budgets, DB.transactions, DB.currentPeriod, DB.payrollDay, 6);
    const hasAny = series.some((s) => s.incomeTotal > 0 || s.expenseTotal > 0) || trend.some((m) => m.budgetTotal > 0);

    if (budgetCashflowChartInstance) {
      budgetCashflowChartInstance.destroy();
      budgetCashflowChartInstance = null;
    }
    if (!hasAny) {
      cfCanvas.style.display = 'none';
      cfCanvas.setAttribute('aria-label', 'Grafik arus kas 6 bulan. Belum ada data arus kas.');
      if (cfEmpty) cfEmpty.classList.remove('hidden');
      return;
    }
    // Gelombang 6 (U20): ringkasan siklus terakhir untuk screen reader.
    const lastCf = series[series.length - 1];
    const lastNet = (lastCf.incomeTotal || 0) - (lastCf.expenseTotal || 0);
    cfCanvas.setAttribute('aria-label', 'Grafik arus kas 6 bulan. Siklus terakhir: pemasukan ' +
      formatRupiah(lastCf.incomeTotal || 0).replace(',00', '') + ', pengeluaran ' +
      formatRupiah(lastCf.expenseTotal || 0).replace(',00', '') + ', net ' +
      (lastNet >= 0 ? '+' : '−') + formatRupiah(Math.abs(lastNet)).replace(',00', '') + '.');

    cfCanvas.style.display = 'block';
    if (cfEmpty) cfEmpty.classList.add('hidden');
    budgetCashflowChartInstance = new Chart(cfCanvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: series.map((s) => getMonthShort(Number(s.period.slice(5, 7)) - 1) + ' ' + s.period.slice(2, 4)),
        datasets: [
          { label: 'Pemasukan', data: series.map((s) => s.incomeTotal), backgroundColor: '#10b981', borderRadius: 6 },
          { label: 'Pengeluaran', data: series.map((s) => s.expenseTotal), backgroundColor: '#f43f5e', borderRadius: 6 },
          { label: 'Budget', data: trend.map((m) => m.budgetTotal), backgroundColor: theme.brandHex + '66', borderColor: theme.brandHex, borderWidth: 1.5, borderRadius: 6 }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        ...(typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? { animation: false } : {}),
        plugins: {
          legend: { position: 'bottom', labels: { color: theme.textColor, boxWidth: 10, font: { family: 'Inter', size: 11 } } },
          tooltip: { callbacks: { label: (ctx) => ctx.dataset.label + ': ' + formatRupiah(ctx.parsed.y).replace(',00', '') } }
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: theme.textColor, font: { family: 'Inter', size: 10 } } },
          y: {
            grid: { color: theme.gridColor },
            ticks: {
              color: theme.textColor,
              font: { family: 'Inter', size: 10 },
              callback: (val) => typeof formatShortIDR === 'function' ? formatShortIDR(val) : val
            }
          }
        }
      }
    });
  }

  // Gelombang 7d (P2): Chart.js dimuat malas — bila belum ada, picu
  // pemuatan lalu gambar ulang setelah siap (bukan diam-diam kosong).
  function renderBudgetCharts() {
    if (!root.isDataReady) return;
    if (typeof Chart === 'undefined') {
      if (typeof root.ensureChart === 'function') {
        root.ensureChart().then(function () { renderBudgetCharts(); }).catch(function (err) {
          console.warn('[grafik] Chart.js gagal dimuat:', err);
        });
      }
      return;
    }
    const isDark = document.documentElement.classList.contains('dark');
    const theme = {
      isDark,
      textColor: isDark ? '#cbd5e1' : '#475569',
      gridColor: isDark ? 'rgba(148,163,184,0.12)' : 'rgba(148,163,184,0.2)',
      brandHex: getComputedStyle(document.documentElement).getPropertyValue('--color-brand').trim() || '#4f46e5'
    };
    renderCategoryDonutChart(theme);
    renderCashflowBarChart(theme);
  }

  function renderNetWorthChart() {
    const canvas = document.getElementById('netWorthChart');
    if (!canvas || !root.isDataReady) return;
    if (typeof Chart === 'undefined') {
      if (typeof root.ensureChart === 'function') {
        root.ensureChart().then(function () { renderNetWorthChart(); }).catch(function (err) {
          console.warn('[grafik] Chart.js gagal dimuat:', err);
        });
      }
      return;
    }
    if (typeof FinanceAnalysis === 'undefined' || typeof FinanceAnalysis.computeNetWorthSeries !== 'function') return;

    const series = FinanceAnalysis.computeNetWorthSeries(DB, DB.currentPeriod, DB.payrollDay, 6);
    if (!series || !series.length) {
      canvas.setAttribute('aria-label', 'Grafik tren kekayaan bersih 6 siklus. Belum ada data.');
      return;
    }
    if (root._netWorthChartInstance) {
      root._netWorthChartInstance.destroy();
      root._netWorthChartInstance = null;
    }

    const isDark = document.documentElement.classList.contains('dark');
    const gridColor = isDark ? 'rgba(148,163,184,0.12)' : 'rgba(148,163,184,0.24)';
    const textColor = isDark ? '#94a3b8' : '#475569';
    const brandColor = (typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement).getPropertyValue('--color-brand').trim() : '') || '#10b981';

    // Gelombang 6 (U20): ringkasan tren untuk screen reader, diperbarui tiap render.
    const firstNW = Number(series[0].estimatedNetWorth) || 0;
    const lastNW = Number(series[series.length - 1].estimatedNetWorth) || 0;
    const pctNW = firstNW !== 0 ? Math.round(((lastNW - firstNW) / Math.abs(firstNW)) * 100) : 0;
    const dirNW = lastNW > firstNW ? 'naik' : (lastNW < firstNW ? 'turun' : 'tetap');
    canvas.setAttribute('aria-label', 'Grafik tren kekayaan bersih 6 siklus. Kekayaan bersih ' +
      formatRupiah(firstNW).replace(',00', '') + ' menjadi ' + formatRupiah(lastNW).replace(',00', '') +
      ', ' + dirNW + ' ' + Math.abs(pctNW) + '%.');

    root._netWorthChartInstance = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: {
        labels: series.map((s) => s.period),
        datasets: [{
          label: 'Kekayaan Bersih (Net Worth)',
          data: series.map((s) => s.estimatedNetWorth),
          borderColor: brandColor,
          backgroundColor: 'rgba(16, 185, 129, 0.12)',
          borderWidth: 2.5,
          tension: 0.35,
          fill: true,
          pointRadius: 4,
          pointHoverRadius: 6,
          pointBackgroundColor: brandColor,
          pointBorderColor: '#ffffff'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        ...(typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? { animation: false } : {}),
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: isDark ? '#0f172a' : '#ffffff',
            titleColor: isDark ? '#ffffff' : '#0f172a',
            bodyColor: isDark ? '#cbd5e1' : '#334155',
            borderColor: isDark ? '#334155' : '#e2e8f0',
            borderWidth: 1,
            padding: 10,
            boxPadding: 4,
            callbacks: { label: (ctx) => ' ' + formatRupiah(ctx.parsed.y).replace(',00', '') }
          }
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: textColor, font: { size: 11, weight: '600' } } },
          y: {
            grid: { color: gridColor },
            ticks: {
              color: textColor,
              font: { size: 10 },
              callback: (val) => typeof formatShortIDR === 'function' ? formatShortIDR(val) : val
            }
          }
        }
      }
    });
  }

  // ============================================================
  // FASE A2 (saran 7): SPARKLINE TREN 6 SIKLUS di dashboard.
  // Dua garis tipis (pemasukan vs pengeluaran) + satu kalimat
  // perbandingan vs siklus lalu. Data dari agregasi yang sudah ada
  // (monthlyCashflowSeries); Chart.js lewat ensureChart() lazy-load
  // yang sudah ada — TIDAK menambah load awal (render hanya setelah
  // data siap, dan tidak memuat Chart.js sama sekali bila tidak ada
  // data). Berbeda dari pola lama (gap #7: catch hanya console.warn):
  // selama lazy-load tampil indikator loading, bila gagal tampil
  // pesan ramah + tombol coba lagi.
  // ============================================================
  let dashTrendChartInstance = null;
  let dashTrendState = 'idle'; // idle | loading | ready | error

  function buildDashTrendSentence(series) {
    if (!Array.isArray(series) || series.length < 2) return t('dash.trend_no_data');
    const last = series[series.length - 1];
    const prev = series[series.length - 2];
    const lastOut = Number(last.expenseTotal) || 0;
    const prevOut = Number(prev.expenseTotal) || 0;
    if (lastOut === 0 && prevOut === 0) return t('dash.trend_no_data');
    if (prevOut === 0) return t('dash.trend_first');
    const pct = Math.round((Math.abs(lastOut - prevOut) / prevOut) * 100);
    if (pct === 0) return t('dash.trend_expense_same');
    const dirKey = lastOut > prevOut ? 'dash.trend_expense_up' : 'dash.trend_expense_down';
    return t(dirKey) + ' ' + pct + '% ' + t('dash.trend_vs_prev');
  }

  function renderDashTrendSparkline() {
    const canvas = document.getElementById('dashTrendChart');
    if (!canvas) return;
    const loadingEl = document.getElementById('dashTrendLoading');
    const errorEl = document.getElementById('dashTrendError');
    const noDataEl = document.getElementById('dashTrendNoData');
    const sentenceEl = document.getElementById('dashTrendSentence');
    const retryBtn = document.getElementById('dashTrendRetry');
    const showOnly = (el) => {
      [loadingEl, errorEl, noDataEl].forEach((n) => { if (n && n.classList) n.classList.add('hide'); });
      if (el && el.classList) el.classList.remove('hide');
    };
    const hideOverlays = () => {
      [loadingEl, errorEl, noDataEl].forEach((n) => { if (n && n.classList) n.classList.add('hide'); });
    };
    if (retryBtn && retryBtn.dataset && retryBtn.dataset.bound !== 'true') {
      retryBtn.dataset.bound = 'true';
      retryBtn.addEventListener('click', () => {
        dashTrendState = 'idle';
        renderDashTrendSparkline();
      });
    }
    // Data belum siap: jangan gambar apa pun, jangan mulai lazy-load.
    if (!root.isDataReady || typeof FinanceAnalysis === 'undefined' ||
        typeof FinanceAnalysis.monthlyCashflowSeries !== 'function') {
      return;
    }
    const series = FinanceAnalysis.monthlyCashflowSeries(DB.transactions, DB.currentPeriod, DB.payrollDay, 6);
    const hasAny = series.some((s) => s.incomeTotal > 0 || s.expenseTotal > 0);
    if (!hasAny) {
      if (dashTrendChartInstance) {
        dashTrendChartInstance.destroy();
        dashTrendChartInstance = null;
      }
      dashTrendState = 'idle';
      canvas.style.display = 'none';
      if (sentenceEl) sentenceEl.textContent = '';
      canvas.setAttribute('aria-label', t('dash.trend_no_data'));
      showOnly(noDataEl);
      return;
    }
    canvas.style.display = 'block';
    const sentence = buildDashTrendSentence(series);
    if (sentenceEl) sentenceEl.textContent = sentence;
    canvas.setAttribute('aria-label', t('dash.trend_title') + '. ' + sentence + '.');
    if (typeof Chart === 'undefined') {
      if (dashTrendState === 'loading') return; // sudah menunggu janji yang sama
      if (typeof root.ensureChart !== 'function') {
        dashTrendState = 'error';
        showOnly(errorEl);
        return;
      }
      dashTrendState = 'loading';
      showOnly(loadingEl);
      root.ensureChart().then(function () {
        dashTrendState = 'idle';
        renderDashTrendSparkline();
      }).catch(function (err) {
        dashTrendState = 'error';
        showOnly(errorEl);
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[grafik] Chart.js gagal dimuat (sparkline dashboard):', err);
        }
      });
      return;
    }
    hideOverlays();
    dashTrendState = 'ready';
    if (dashTrendChartInstance) {
      dashTrendChartInstance.destroy();
      dashTrendChartInstance = null;
    }
    dashTrendChartInstance = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: {
        labels: series.map((s) => getMonthShort(Number(s.period.slice(5, 7)) - 1) + ' ' + s.period.slice(2, 4)),
        datasets: [
          {
            label: t('dash.pemasukan'),
            data: series.map((s) => s.incomeTotal),
            borderColor: '#10b981',
            backgroundColor: 'rgba(16, 185, 129, 0.08)',
            borderWidth: 2,
            tension: 0.35,
            fill: false,
            pointRadius: 0,
            pointHoverRadius: 4
          },
          {
            label: t('dash.pengeluaran'),
            data: series.map((s) => s.expenseTotal),
            borderColor: '#f43f5e',
            backgroundColor: 'rgba(244, 63, 94, 0.08)',
            borderWidth: 2,
            tension: 0.35,
            fill: false,
            pointRadius: 0,
            pointHoverRadius: 4
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        ...(typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? { animation: false } : {}),
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => ' ' + ctx.dataset.label + ': ' + formatRupiah(ctx.parsed.y).replace(',00', '')
            }
          }
        },
        scales: {
          x: { display: false, grid: { display: false } },
          y: { display: false, grid: { display: false } }
        },
        interaction: { intersect: false, mode: 'index' }
      }
    });
    // Ringkasan untuk screen reader (pola U20 yang sama).
    canvas.setAttribute('aria-label', t('dash.trend_title') + '. ' + sentence + '.');
  }

  Object.assign(root, { renderBudgetCharts, renderNetWorthChart, renderDashTrendSparkline, buildDashTrendSentence });
})(typeof window !== 'undefined' ? window : globalThis);
