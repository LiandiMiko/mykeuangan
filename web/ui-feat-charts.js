/* global DB, FinanceAnalysis, Chart, formatRupiah, formatShortIDR, getMonthShort, t, setTwoToneHeading */
/* ============================================================
   FEATURES — BUDGET CHARTS & NET WORTH EVOLUTION CHART
   ============================================================ */
(function (root) {
  'use strict';

  let budgetCategoryChartInstance = null;
  let budgetCashflowChartInstance = null;
  const chartRanges = root.__mkChartRanges = Object.assign({ dash: '6m', cashflow: '6m', portfolio: '3m' }, root.__mkChartRanges || {});

  function getCycleCountForRange(rangeKey) {
    const rk = String(rangeKey || '6m').toLowerCase();
    if (typeof FinanceAnalysis !== 'undefined' && typeof FinanceAnalysis.resolveChartCycleCount === 'function') {
      return FinanceAnalysis.resolveChartCycleCount(DB.transactions, DB.currentPeriod, DB.payrollDay, rk);
    }
    return rk === '3m' ? 3 : rk === '12m' ? 12 : rk === 'all' ? 24 : 6;
  }

  function updateRangeTitle(chartKey, rangeKey) {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    const isEn = typeof localStorage !== 'undefined' && localStorage.getItem('lang') === 'en';
    if (chartKey === 'dash') {
      const el = document.getElementById('dashTrendTitle');
      if (!el) return;
      if (rangeKey === '6m') {
        setTwoToneHeading(el, t('dash.trend_title_lead'), t('dash.trend_title_rest'));
      } else if (rangeKey === 'all') {
        setTwoToneHeading(el, isEn ? 'All Cycles' : 'Tren', isEn ? 'Trend' : 'Semua Siklus');
      } else {
        const n = rangeKey === '3m' ? 3 : 12;
        setTwoToneHeading(el, isEn ? `${n}-Cycle` : 'Tren', isEn ? 'Trend' : `${n} Siklus`);
      }
    } else if (chartKey === 'portfolio') {
      const el = document.getElementById('portfolioChartRangeSubtitle');
      if (!el) return;
      if (rangeKey === 'all') el.textContent = isEn ? 'All recorded portfolio snapshots' : 'Semua snapshot portfolio tersimpan';
      else {
        const months = rangeKey === '6m' ? 6 : rangeKey === '12m' ? 12 : 3;
        el.textContent = isEn ? `Portfolio trend for last ${months} months` : `Tren nilai portfolio ${months} bulan terakhir`;
      }
    }
  }

  function setChartRange(chartKey, rangeKey) {
    const key = (chartKey === 'dash' || chartKey === 'cashflow' || chartKey === 'portfolio') ? chartKey : '';
    const rk = (rangeKey === '3m' || rangeKey === '6m' || rangeKey === '12m' || rangeKey === 'all') ? rangeKey : '6m';
    if (!key) return;
    chartRanges[key] = rk;
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      document.querySelectorAll(`[data-chart-range-btn^="${key}:"]`).forEach((btn) => {
        const active = btn.dataset.chartRangeBtn === `${key}:${rk}`;
        btn.setAttribute('aria-pressed', String(active));
        if (btn.classList) {
          btn.classList.toggle('bg-brand', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('text-slate-600', !active);
          btn.classList.toggle('dark:text-slate-300', !active);
        }
      });
    }
    updateRangeTitle(key, rk);
    if (key === 'dash') renderDashTrendSparkline();
    else if (key === 'cashflow') renderBudgetCharts();
    else if (key === 'portfolio' && typeof root.renderPortfolioChart === 'function') root.renderPortfolioChart();
  }

  /* ============================================================
     TEMA PIXEL 8-BIT — GRAFIK (v3.20.32)
     Satu-satunya tempat yang tahu soal "grafik Pixel": kelima grafik
     Chart.js (donat + bar di file ini, net worth + sparkline di file
     ini, portfolio di ui-assets.js) memanggil pixelizeChartConfig()
     tepat sebelum `new Chart`. Tema lain TIDAK tersentuh — bila class
     theme-pixel tidak ada di <html>, fungsi mengembalikan false dan
     config dibiarkan apa adanya (diuji isolasi di
     tests/tema-pixel-grafik-8bit.test.js).

     Aturan 8-bit (hanya presentasi — data, skala, dan logika tidak
     berubah): garis stepped (tension 0, stepped true) tanpa bezier;
     isi (fill) warna solid palet Game Boy 4-tingkat, TANPA gradien;
     titik kotak (pointStyle 'rect'), bukan bulat; bar tanpa sudut
     membulat (borderRadius 0) + border tinta tegas; grid garis
     putus-putus (borderDash [2,2]); tooltip kotak keras (cornerRadius
     0, border 2px, latar tinta solid); semua teks grafik memakai font
     pixel yang sudah self-hosted — VT323 untuk tick/legenda/isi
     tooltip, Press Start 2P untuk judul tooltip. Press Start 2P
     sengaja TIDAK dipakai untuk tick/legenda: di ukuran ≤10px yang
     muat di layar 360px ia tidak terbaca dan label terpotong;
     VT323 14px adalah font pixel yang sama dengan yang dipakai
     kalender tema Pixel (lihat styles.html).
     ============================================================ */
  var PIXEL_CHART_FONT_TICK = "'VT323', monospace";
  var PIXEL_CHART_FONT_LEGEND = "'VT323', monospace";
  var PIXEL_CHART_FONT_TOOLTIP_TITLE = "'Press Start 2P', monospace";
  var PIXEL_CHART_FONT_TOOLTIP_BODY = "'VT323', monospace";

  function isPixelTheme() {
    return typeof document !== 'undefined' && document.documentElement &&
      document.documentElement.classList.contains('theme-pixel');
  }

  /* Palet Game Boy 4-tingkat + pasangan teks/latar. Kontras teks
     (dihitung ulang di tes, rumus WCAG yang sama dengan
     tests/tema-pixel.test.js): tick/legenda terang #0f380f di atas
     kartu #f6f8ea = 12,26:1; gelap #9bbc0f di atas #121a10 = 8,12:1;
     tooltip #9bbc0f di atas #0f380f = 6,02:1 (terburuk, tetap ≥4,5:1).
     Warna isi (fill) bukan teks — #8bac0f yang hanya 2,44:1 di atas
     kartu terang tetap dipakai sebagai isi karena ia dibedakan lewat
     border tinta + legenda, bukan lewat kontras teks. */
  function pixelChartColors() {
    var isDark = typeof document !== 'undefined' && document.documentElement &&
      document.documentElement.classList.contains('dark');
    if (isDark) {
      return {
        isDark: true,
        ink: '#9bbc0f', paper: '#121a10',
        brand: '#9bbc0f', mid: '#8bac0f', deep: '#4a7c0f', darkest: '#306230',
        grid: 'rgba(155, 188, 15, 0.28)',
        tooltipBg: '#0f380f', tooltipText: '#9bbc0f',
        fillSoft: '#9bbc0f2e',
        palette: ['#9bbc0f', '#8bac0f', '#4a7c0f', '#306230']
      };
    }
    return {
      isDark: false,
      ink: '#0f380f', paper: '#f6f8ea',
      brand: '#306230', mid: '#8bac0f', deep: '#0f380f', darkest: '#0f380f',
      /* Terang: deep = darkest = #0f380f — pengeluaran selalu tingkat
        paling gelap, dibedakan dari brand #306230 (pemasukan/total). */
      grid: 'rgba(15, 56, 15, 0.28)',
      tooltipBg: '#0f380f', tooltipText: '#9bbc0f',
      fillSoft: '#8bac0f33',
      palette: ['#0f380f', '#306230', '#8bac0f', '#9bbc0f']
    };
  }

  /* Terapkan gaya 8-bit ke satu config Chart.js. `kind` menentukan
     pemetaan warna dataset: 'doughnut' | 'bar' | 'line-networth' |
     'line-portfolio' | 'line-sparkline'. Mengembalikan true bila
     diterapkan, false bila tema Pixel tidak aktif (config utuh). */
  function pixelizeChartConfig(config, kind) {
    if (!isPixelTheme() || !config || typeof config !== 'object') return false;
    var c = pixelChartColors();
    var opts = config.options || (config.options = {});
    var datasets = (config.data && Array.isArray(config.data.datasets)) ? config.data.datasets : [];

    /* Legenda + tooltip + skala: sama untuk semua grafik. */
    var plugins = opts.plugins || (opts.plugins = {});
    if (plugins.legend && plugins.legend.display !== false) {
      var labels = plugins.legend.labels || (plugins.legend.labels = {});
      labels.color = c.ink;
      labels.font = { family: PIXEL_CHART_FONT_LEGEND, size: 14 };
      labels.boxWidth = 12;
      labels.usePointStyle = true;
      labels.pointStyle = 'rect';
    }
    var tip = plugins.tooltip || (plugins.tooltip = {});
    tip.backgroundColor = c.tooltipBg;
    tip.titleColor = c.tooltipText;
    tip.bodyColor = c.tooltipText;
    tip.footerColor = c.tooltipText;
    tip.borderColor = c.tooltipText;
    tip.borderWidth = 2;
    tip.cornerRadius = 0;
    tip.padding = 10;
    tip.boxPadding = 4;
    tip.titleFont = { family: PIXEL_CHART_FONT_TOOLTIP_TITLE, size: 8 };
    tip.bodyFont = { family: PIXEL_CHART_FONT_TOOLTIP_BODY, size: 15 };
    tip.footerFont = { family: PIXEL_CHART_FONT_TOOLTIP_BODY, size: 15 };
    if (opts.scales && typeof opts.scales === 'object') {
      Object.keys(opts.scales).forEach(function (key) {
        var scale = opts.scales[key];
        if (!scale || typeof scale !== 'object') return;
        var ticks = scale.ticks || (scale.ticks = {});
        ticks.color = c.ink;
        ticks.font = { family: PIXEL_CHART_FONT_TICK, size: 14 };
        if (scale.grid && typeof scale.grid === 'object' && scale.grid.display !== false) {
          scale.grid.color = c.grid;
          scale.grid.borderDash = [2, 2];
        }
      });
    }

    /* Dataset per jenis grafik. */
    if (kind === 'doughnut') {
      datasets.forEach(function (ds) {
        ds.backgroundColor = (Array.isArray(ds.data) ? ds.data : []).map(function (_, i) {
          return c.palette[i % c.palette.length];
        });
        ds.borderColor = c.paper;
        ds.borderWidth = 3;
        ds.borderRadius = 0;
      });
    } else if (kind === 'bar') {
      /* Urutan tetap: income, expense, budget (label asli dataset). */
      var barColors = [c.brand, c.darkest, c.mid];
      datasets.forEach(function (ds, i) {
        ds.backgroundColor = barColors[i % barColors.length];
        ds.borderColor = c.ink;
        ds.borderWidth = 2;
        ds.borderRadius = 0;
        ds.borderSkipped = false;
      });
    } else if (kind === 'line-networth' || kind === 'line-portfolio' || kind === 'line-sparkline') {
      var lineColors = kind === 'line-sparkline'
        ? [c.brand, c.deep]
        : [c.brand, c.mid, c.deep];
      datasets.forEach(function (ds, i) {
        ds.borderColor = lineColors[i % lineColors.length];
        ds.tension = 0;
        ds.stepped = true;
        ds.borderJoinStyle = 'miter';
        ds.borderCapStyle = 'butt';
        ds.pointStyle = 'rect';
        ds.pointBorderWidth = 2;
        if (kind === 'line-sparkline') {
          ds.pointRadius = 0;
          ds.pointHoverRadius = 5;
        } else {
          ds.pointRadius = 4;
          ds.pointHoverRadius = 6;
          ds.pointBackgroundColor = lineColors[i % lineColors.length];
          ds.pointBorderColor = c.paper;
        }
        if (i > 0) ds.borderDash = [4, 4];
        if (kind === 'line-networth' || (kind === 'line-portfolio' && i === 0)) {
          ds.fill = true;
          ds.backgroundColor = c.fillSoft;
        } else if (kind === 'line-portfolio') {
          ds.backgroundColor = 'transparent';
        }
      });
    }
    return true;
  }

  // Tema Mission Control (DESIGN-SPEC §3.13): palet seri Chart.js
  // diganti HANYA bila theme-mission aktif — tanpa mengubah data/seri.
  // Mengembalikan null bila tema lain aktif (perilaku lama utuh).
  function missionChartPalette() {
    if (typeof document === 'undefined' || !document.documentElement || !document.documentElement.classList || !document.documentElement.classList.contains('theme-mission')) return null;
    const isDark = document.documentElement.classList.contains('dark');
    return {
      isDark,
      income: isDark ? '#2DD4BF' : '#0F766E',
      expense: isDark ? '#F87171' : '#B91C1C',
      incomeFill: isDark ? 'rgba(45, 212, 191, 0.12)' : 'rgba(15, 118, 110, 0.12)',
      expenseFill: isDark ? 'rgba(248, 113, 113, 0.12)' : 'rgba(185, 28, 28, 0.12)',
      grid: isDark ? 'rgba(103,232,249,0.12)' : 'rgba(11,27,46,0.10)',
      text: isDark ? '#8CA3C0' : '#4A5E75',
      font: "'JetBrains Mono', ui-monospace, monospace"
    };
  }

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
    const donutCfg = {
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
          legend: { position: (typeof window !== 'undefined' && window.innerWidth < 640) ? 'bottom' : 'right', labels: { color: theme.textColor, boxWidth: 10, font: { family: theme.axisFont, size: 11 } } },
          tooltip: { callbacks: { label: (ctx) => ctx.label + ': ' + formatRupiah(ctx.parsed).replace(',00', '') } }
        }
      }
    };
    pixelizeChartConfig(donutCfg, 'doughnut');
    budgetCategoryChartInstance = new Chart(catCanvas.getContext('2d'), donutCfg);
  }

  function renderCashflowBarChart(theme) {
    const cfCanvas = document.getElementById('budgetCashflowChart');
    const cfEmpty = document.getElementById('budgetCashflowChartEmpty');
    if (!cfCanvas) return;

    const cfCount = getCycleCountForRange(chartRanges.cashflow);
    const series = FinanceAnalysis.monthlyCashflowSeries(DB.transactions, DB.currentPeriod, DB.payrollDay, cfCount);
    const trend = FinanceAnalysis.monthlyTrend(DB.budgets, DB.transactions, DB.currentPeriod, DB.payrollDay, cfCount);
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
    const cashflowCfg = {
      type: 'bar',
      data: {
        labels: series.map((s) => getMonthShort(Number(s.period.slice(5, 7)) - 1) + ' ' + s.period.slice(2, 4)),
        datasets: [
          { label: 'Pemasukan', data: series.map((s) => s.incomeTotal), backgroundColor: theme.incomeHex, borderRadius: theme.barRadius },
          { label: 'Pengeluaran', data: series.map((s) => s.expenseTotal), backgroundColor: theme.expenseHex, borderRadius: theme.barRadius },
          { label: 'Budget', data: trend.map((m) => m.budgetTotal), backgroundColor: theme.brandHex + '66', borderColor: theme.brandHex, borderWidth: 1.5, borderRadius: theme.barRadius }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        ...(typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? { animation: false } : {}),
        plugins: {
          legend: { position: 'bottom', labels: { color: theme.textColor, boxWidth: 10, font: { family: theme.axisFont, size: 11 } } },
          tooltip: { callbacks: { label: (ctx) => ctx.dataset.label + ': ' + formatRupiah(ctx.parsed.y).replace(',00', '') } }
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: theme.textColor, font: { family: theme.axisFont, size: 10 } } },
          y: {
            grid: { color: theme.gridColor },
            ticks: {
              color: theme.textColor,
              font: { family: theme.axisFont, size: 10 },
              callback: (val) => typeof formatShortIDR === 'function' ? formatShortIDR(val) : val
            }
          }
        }
      }
    };
    pixelizeChartConfig(cashflowCfg, 'bar');
    budgetCashflowChartInstance = new Chart(cfCanvas.getContext('2d'), cashflowCfg);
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
    const mc = missionChartPalette();
    const theme = {
      isDark,
      textColor: mc ? mc.text : (isDark ? '#cbd5e1' : '#475569'),
      gridColor: mc ? mc.grid : (isDark ? 'rgba(148,163,184,0.12)' : 'rgba(148,163,184,0.2)'),
      brandHex: getComputedStyle(document.documentElement).getPropertyValue('--color-brand').trim() || '#4f46e5',
      incomeHex: mc ? mc.income : '#10b981',
      expenseHex: mc ? mc.expense : '#f43f5e',
      axisFont: mc ? mc.font : 'Inter',
      barRadius: mc ? 0 : 6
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
    const mc = missionChartPalette();
    const gridColor = mc ? mc.grid : (isDark ? 'rgba(148,163,184,0.12)' : 'rgba(148,163,184,0.24)');
    const textColor = mc ? mc.text : (isDark ? '#94a3b8' : '#475569');
    const axisFont = mc ? mc.font : 'Inter';
    const areaFill = mc ? mc.incomeFill : 'rgba(16, 185, 129, 0.12)';
    const brandColor = (typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement).getPropertyValue('--color-brand').trim() : '') || '#10b981';

    // Gelombang 6 (U20): ringkasan tren untuk screen reader, diperbarui tiap render.
    const firstNW = Number(series[0].estimatedNetWorth) || 0;
    const lastNW = Number(series[series.length - 1].estimatedNetWorth) || 0;
    const pctNW = firstNW !== 0 ? Math.round(((lastNW - firstNW) / Math.abs(firstNW)) * 100) : 0;
    const dirNW = lastNW > firstNW ? 'naik' : (lastNW < firstNW ? 'turun' : 'tetap');
    canvas.setAttribute('aria-label', 'Grafik tren kekayaan bersih 6 siklus. Kekayaan bersih ' +
      formatRupiah(firstNW).replace(',00', '') + ' menjadi ' + formatRupiah(lastNW).replace(',00', '') +
      ', ' + dirNW + ' ' + Math.abs(pctNW) + '%.');

    const netWorthCfg = {
      type: 'line',
      data: {
        labels: series.map((s) => s.period),
        datasets: [{
          label: 'Kekayaan Bersih (Net Worth)',
          data: series.map((s) => s.estimatedNetWorth),
          borderColor: brandColor,
          backgroundColor: areaFill,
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
          x: { grid: { display: false }, ticks: { color: textColor, font: { family: axisFont, size: 11, weight: '600' } } },
          y: {
            grid: { color: gridColor },
            ticks: {
              color: textColor,
              font: { family: axisFont, size: 10 },
              callback: (val) => typeof formatShortIDR === 'function' ? formatShortIDR(val) : val
            }
          }
        }
      }
    };
    pixelizeChartConfig(netWorthCfg, 'line-networth');
    root._netWorthChartInstance = new Chart(canvas.getContext('2d'), netWorthCfg);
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
    const dashCount = getCycleCountForRange(chartRanges.dash);
    const series = FinanceAnalysis.monthlyCashflowSeries(DB.transactions, DB.currentPeriod, DB.payrollDay, dashCount);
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
    dashTrendChartInstance = null;
    const mc = missionChartPalette();
    const sparkCfg = {
      type: 'line',
      data: {
        labels: series.map((s) => getMonthShort(Number(s.period.slice(5, 7)) - 1) + ' ' + s.period.slice(2, 4)),
        datasets: [
          {
            label: t('dash.pemasukan'),
            data: series.map((s) => s.incomeTotal),
            borderColor: mc ? mc.income : '#10b981',
            backgroundColor: mc ? mc.incomeFill : 'rgba(16, 185, 129, 0.08)',
            borderWidth: 2,
            tension: 0.35,
            fill: false,
            pointRadius: 0,
            pointHoverRadius: 4
          },
          {
            label: t('dash.pengeluaran'),
            data: series.map((s) => s.expenseTotal),
            borderColor: mc ? mc.expense : '#f43f5e',
            backgroundColor: mc ? mc.expenseFill : 'rgba(244, 63, 94, 0.08)',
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
            enabled: !root.hideNominal,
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
    };
    pixelizeChartConfig(sparkCfg, 'line-sparkline');
    dashTrendChartInstance = new Chart(canvas.getContext('2d'), sparkCfg);
    // Ringkasan untuk screen reader (pola U20 yang sama).
    canvas.setAttribute('aria-label', t('dash.trend_title') + '. ' + sentence + '.');
  }

  Object.assign(root, { renderBudgetCharts, renderNetWorthChart, renderDashTrendSparkline, buildDashTrendSentence, setChartRange, isPixelTheme, pixelChartColors, pixelizeChartConfig });
})(typeof window !== 'undefined' ? window : globalThis);
