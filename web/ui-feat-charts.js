/* global DB, FinanceAnalysis, Chart, formatRupiah, formatShortIDR, getMonthShort, t, setTwoToneHeading, escapeHtmlJS, renderHtml */
/* ============================================================
   FEATURES — BUDGET CHARTS & NET WORTH EVOLUTION CHART
   ============================================================ */
(function (root) {
  'use strict';

  let budgetCategoryChartInstance = null;
  let budgetCashflowChartInstance = null;
  const chartRanges = root.__mkChartRanges = Object.assign({ dash: '6m', cashflow: '6m', portfolio: '3m' }, root.__mkChartRanges || {});

  /* Langkah 9 (aksesibilitas): alternatif terbaca pembaca layar untuk
     grafik canvas — tabel ringkas sr-only berisi nilai kunci, dirujuk
     canvas lewat aria-describedby (aria-label tetap ringkasan 1
     kalimat). Dibangun via textContent (nama kategori dari pengguna
     tidak pernah masuk innerHTML). Nominal lewat formatRupiah, jadi
     mode sembunyi nominal ikut menutupi tabel ini. */
  function setChartA11yTable(canvas, caption, headers, rows) {
    if (!canvas || !canvas.parentNode || typeof document === 'undefined') return null;
    const id = (canvas.id || 'chart') + '-a11y-table';
    let table = document.getElementById(id);
    if (!table) {
      table = document.createElement('table');
      table.id = id;
      table.className = 'sr-only';
      canvas.parentNode.insertBefore(table, canvas.nextSibling);
    }
    table.textContent = '';
    const cap = document.createElement('caption');
    cap.textContent = caption;
    table.appendChild(cap);
    if (Array.isArray(headers) && headers.length) {
      const thead = document.createElement('thead');
      const tr = document.createElement('tr');
      headers.forEach((h) => {
        const th = document.createElement('th');
        th.scope = 'col';
        th.textContent = h;
        tr.appendChild(th);
      });
      thead.appendChild(tr);
      table.appendChild(thead);
    }
    const tbody = document.createElement('tbody');
    (Array.isArray(rows) ? rows : []).forEach((row) => {
      const tr = document.createElement('tr');
      (Array.isArray(row) ? row : [row]).forEach((cell, i) => {
        const el = document.createElement(i === 0 ? 'th' : 'td');
        if (i === 0) el.scope = 'row';
        el.textContent = String(cell == null ? '' : cell);
        tr.appendChild(el);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    canvas.setAttribute('aria-describedby', id);
    return table;
  }

  function chartMoney(v) {
    return formatRupiah(v).replace(',00', '');
  }

  function fillChartTemplate(template, values) {
    let out = String(template || '');
    Object.keys(values || {}).forEach((k) => {
      out = out.replace('{' + k + '}', () => String(values[k]));
    });
    return out;
  }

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
     ini, portfolio di ui-assets.js) memanggil applyThemeToChartConfig()
     tepat sebelum `new Chart` — dispatch itu yang meneruskan ke
     pixelizeChartConfig() bila theme-pixel aktif (diuji isolasi di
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

  /* ============================================================
     TEMA GRAFIK PER TEMA (v3.20.54, revisi PR #66) — SATU dispatch
     applyThemeToChartConfig(config, kind).
     Latar: PR #64 hanya memberi Ramp lewat --color-brand (garis net
     worth) — tooltip semua grafik masih default hitam Chart.js, dan
     PR #66 hanya memastikan grafik di-render ulang saat ganti tema
     (bukan menata gayanya). Liandi 6 Des 2026: "grafiknya sesuaikan
     dengan tiap-tiap tema". Jadi setiap grafik kini membawa gaya
     temanya sendiri, dibaca saat grafik dibuat; setTheme() (PR #66)
     yang me-render ulang membuatnya otomatis ikut saat tema diganti.

     Aturan dispatch (satu-satunya tempat yang tahu soal tema grafik):
     - theme-pixel  -> pixelizeChartConfig() (perilaku v3.20.32 utuh).
     - theme-ramp   -> rampChartPalette() (token DESIGN.md, di-pin tes).
     - tema lain (Forest default + indigo/pink/blue/violet/emerald)
       -> genericChartPalette(): --color-brand dari computed style
       + tooltip kartu (gaya yang sudah dipakai net worth) — bukan
       lagi default hitam Chart.js.
     Warna dataset: Pixel menimpa penuh (seperti dulu); Ramp menimpa
     (lime/charcoal + donat monokrom); generik dibiarkan
     seperti yang dibangun render function (sudah memakai mc /
     --color-brand di sana) — dispatch hanya menata tooltip, legenda,
     skala, font, dan memastikan tidak ada sisa stepped/putus-putus
     dari tema sebelumnya (penting bila config yang sama dipakai
     ulang lintas tema).
     ============================================================ */
  function isRampTheme() {
    return typeof document !== 'undefined' && document.documentElement &&
      document.documentElement.classList.contains('theme-ramp');
  }

  function isDarkMode() {
    return typeof document !== 'undefined' && document.documentElement &&
      document.documentElement.classList.contains('dark');
  }

  /* Palet Ramp — token eksplisit dari DESIGN.md (bukan computed
     style) supaya deterministik di tes. Aturan yang dijaga:
     - lime #e4f222 HANYA warna data / outline fitur — tidak pernah
       warna teks (garis lime di atas putih 1,23:1, jadi garis lime
       ditebalkan 3px + fill lime-soft + point ber-border ink supaya
       tetap terlihat; lihat preview).
     - income lime, expense charcoal (terang) / stone (gelap —
       charcoal #1a1919 tidak terlihat di atas canvas gelap #1a1919).
     - Tooltip pola featured-tier: permukaan kartu + outline lime 3px.
       Kontras teks (WCAG, dihitung di tes): terang 19,76:1 (judul)
       / 5,24:1 (isi); gelap 13,86:1 / 6,14:1 — semua ≥ 4,5:1.
     - Inter 400 untuk semua teks grafik (DESIGN.md: weight 400 di
       mana-mana); radius tooltip 8px (mk-radius-md); tanpa shadow,
       tanpa garis stepped, tanpa font pixel. */
  function rampChartPalette() {
    const isDark = isDarkMode();
    const tooltipFonts = (family) => ({
      titleFont: { family, size: 12, weight: 400 },
      bodyFont: { family, size: 12, weight: 400 },
      footerFont: { family, size: 12, weight: 400 }
    });
    if (isDark) {
      return {
        name: 'ramp', isDark: true,
        brand: '#e4f222', income: '#e4f222', expense: '#f4f2f0', success: '#34B57F',
        incomeFill: 'rgba(228, 242, 34, 0.14)', expenseFill: 'rgba(244, 242, 240, 0.08)',
        grid: 'rgba(255, 255, 255, 0.14)', text: '#f4f2f0', tickText: '#c9c8c6', muted: '#a3a3a3',
        font: 'Inter', fontWeight: 400, paper: '#262421',
        tooltip: Object.assign({
          backgroundColor: '#262421', titleColor: '#f4f2f0', bodyColor: '#a3a3a3', footerColor: '#a3a3a3',
          borderColor: '#e4f222', borderWidth: 3, cornerRadius: 8, padding: 10, boxPadding: 4
        }, tooltipFonts('Inter')),
        barRadius: 6, lineTension: 0.35, pointStyle: 'circle',
        doughnutPalette: ['#e4f222', '#f4f2f0', '#c9c8c6', '#a3a3a3', '#6d6c6b', '#555452'],
        allocation: { cash: '#e4f222', emas: '#f4f2f0', crypto: '#c9c8c6', usd: '#a3a3a3', other: '#555452' }
      };
    }
    return {
      name: 'ramp', isDark: false,
      brand: '#e4f222', income: '#e4f222', expense: '#1a1919', success: '#0d6b41',
      incomeFill: 'rgba(228, 242, 34, 0.18)', expenseFill: 'rgba(26, 25, 25, 0.08)',
      grid: '#d2cecb', text: '#0c0a08', tickText: '#555452', muted: '#6d6c6b',
      font: 'Inter', fontWeight: 400, paper: '#ffffff',
      tooltip: Object.assign({
        backgroundColor: '#ffffff', titleColor: '#0c0a08', bodyColor: '#6d6c6b', footerColor: '#6d6c6b',
        borderColor: '#e4f222', borderWidth: 3, cornerRadius: 8, padding: 10, boxPadding: 4
      }, tooltipFonts('Inter')),
      barRadius: 6, lineTension: 0.35, pointStyle: 'circle',
      doughnutPalette: ['#e4f222', '#1a1919', '#555452', '#6d6c6b', '#a3a3a3', '#0c0a08'],
      allocation: { cash: '#e4f222', emas: '#1a1919', crypto: '#555452', usd: '#6d6c6b', other: '#a3a3a3' }
    };
  }

  /* Palet generik (Forest default + indigo/pink/blue/violet/
     emerald): brand dibaca dari computed --color-brand (pola yang
     sudah dipakai renderBudgetCharts / portfolio); tanpa
     getComputedStyle (mis. tes vm) pakai fallback yang sama dengan
     render function. Tooltip = gaya kartu net worth (putih/slate),
     bukan default hitam Chart.js. */
  function genericChartPalette() {
    const isDark = isDarkMode();
    // P1: brand dari cache token tema (ui-shell) — satu
    // getComputedStyle per tema, bukan per grafik. Fallback lama
    // dipertahankan bila cache belum termuat (tes vm parsial).
    let brand = (typeof root.mkBrandColor === 'function') ? root.mkBrandColor('') : '';
    if (!brand && typeof getComputedStyle === 'function' && typeof document !== 'undefined' && document.documentElement) {
      try { brand = getComputedStyle(document.documentElement).getPropertyValue('--color-brand').trim(); } catch (_) { brand = ''; }
    }
    brand = brand || '#4f46e5';
    const tooltipFonts = (family) => ({
      titleFont: { family, size: 12, weight: 600 },
      bodyFont: { family, size: 12, weight: 400 },
      footerFont: { family, size: 12, weight: 400 }
    });
    return {
      name: 'generic', isDark,
      brand, income: '#10b981', expense: '#f43f5e', success: '#10b981',
      incomeFill: 'rgba(16, 185, 129, 0.12)', expenseFill: 'rgba(244, 63, 94, 0.12)',
      grid: isDark ? 'rgba(148,163,184,0.12)' : 'rgba(148,163,184,0.2)',
      text: isDark ? '#cbd5e1' : '#475569',
      tickText: isDark ? '#94a3b8' : '#475569',
      muted: isDark ? '#94a3b8' : '#64748b',
      font: 'Inter', fontWeight: 600, paper: isDark ? '#0f172a' : '#ffffff',
      tooltip: Object.assign({
        backgroundColor: isDark ? '#0f172a' : '#ffffff',
        titleColor: isDark ? '#ffffff' : '#0f172a',
        bodyColor: isDark ? '#cbd5e1' : '#334155',
        footerColor: isDark ? '#cbd5e1' : '#334155',
        borderColor: isDark ? '#334155' : '#e2e8f0',
        borderWidth: 1, cornerRadius: 8, padding: 10, boxPadding: 4
      }, tooltipFonts('Inter')),
      barRadius: 6, lineTension: 0.35, pointStyle: 'circle',
      doughnutPalette: null, allocation: null
    };
  }

  /* Palet tema aktif untuk grafik. null hanya untuk Pixel (jalur
     pixelizeChartConfig sendiri); dipakai juga bar alokasi DOM
     (ui-feat-analytics.js) dan titik legenda sparkline. */
  function chartThemePalette() {
    if (typeof document === 'undefined' || !document.documentElement || !document.documentElement.classList) return genericChartPalette();
    if (isPixelTheme()) return null;
    if (isRampTheme()) return rampChartPalette();
    return genericChartPalette();
  }

  /* Font bertema untuk label/tick: keluarga + ukuran dipertahankan,
     weight dipaksa 400 hanya di Ramp (DESIGN.md); generik
     mempertahankan weight yang sudah ada. */
  function themedFont(font, pal) {
    const f = (font && typeof font === 'object') ? font : {};
    const out = { family: pal.font, size: typeof f.size === 'number' ? f.size : 11 };
    if (pal.name === 'ramp') out.weight = 400;
    else if (typeof f.weight !== 'undefined') out.weight = f.weight;
    return out;
  }

  /* SATU dispatch theming grafik. Mengembalikan true bila tema
     diterapkan, false bila config tidak valid. Pixel didelegasikan
     utuh ke pixelizeChartConfig(); tema lain memakai palet dari
     chartThemePalette(). Aman dipanggil ulang pada config yang sama
     (mis. setelah pixelize): semua jejak Pixel dibersihkan
     (stepped false, tension halus, grid solid, font tema). */
  function applyThemeToChartConfig(config, kind) {
    if (!config || typeof config !== 'object') return false;
    if (isPixelTheme()) return pixelizeChartConfig(config, kind);
    const pal = chartThemePalette();
    if (!pal) return false;
    const opts = config.options || (config.options = {});
    const datasets = (config.data && Array.isArray(config.data.datasets)) ? config.data.datasets : [];

    /* Tooltip — semua grafik: kartu sesuai tema. */
    const plugins = opts.plugins || (opts.plugins = {});
    const tip = plugins.tooltip || (plugins.tooltip = {});
    tip.backgroundColor = pal.tooltip.backgroundColor;
    tip.titleColor = pal.tooltip.titleColor;
    tip.bodyColor = pal.tooltip.bodyColor;
    tip.footerColor = pal.tooltip.footerColor;
    tip.borderColor = pal.tooltip.borderColor;
    tip.borderWidth = pal.tooltip.borderWidth;
    tip.cornerRadius = pal.tooltip.cornerRadius;
    tip.padding = pal.tooltip.padding;
    tip.boxPadding = pal.tooltip.boxPadding;
    tip.titleFont = { family: pal.tooltip.titleFont.family, size: pal.tooltip.titleFont.size, weight: pal.tooltip.titleFont.weight };
    tip.bodyFont = { family: pal.tooltip.bodyFont.family, size: pal.tooltip.bodyFont.size, weight: pal.tooltip.bodyFont.weight };
    tip.footerFont = { family: pal.tooltip.footerFont.family, size: pal.tooltip.footerFont.size, weight: pal.tooltip.footerFont.weight };

    /* Legenda (bila ditampilkan) + skala (bila ada dan terlihat). */
    if (plugins.legend && plugins.legend.display !== false) {
      const labels = plugins.legend.labels || (plugins.legend.labels = {});
      labels.color = pal.text;
      labels.font = themedFont(labels.font, pal);
    }
    if (opts.scales && typeof opts.scales === 'object') {
      Object.keys(opts.scales).forEach(function (key) {
        const scale = opts.scales[key];
        if (!scale || typeof scale !== 'object') return;
        /* Tick di semua skala (seperti pixelize): skala display:false
           tidak menggambar apa pun, tapi nilainya tidak boleh
           ketinggalan tema lama bila config dipakai ulang. */
        const ticks = scale.ticks || (scale.ticks = {});
        ticks.color = pal.tickText;
        ticks.font = themedFont(ticks.font, pal);
        if (scale.grid && typeof scale.grid === 'object' && scale.grid.display !== false) {
          scale.grid.color = pal.grid;
          scale.grid.borderDash = [];
        }
      });
    }

    /* Dataset per jenis. */
    if (kind === 'doughnut') {
      if (pal.doughnutPalette) {
        datasets.forEach(function (ds) {
          ds.backgroundColor = (Array.isArray(ds.data) ? ds.data : []).map(function (_, i) {
            return pal.doughnutPalette[i % pal.doughnutPalette.length];
          });
          ds.borderColor = pal.paper;
          ds.borderWidth = 2;
          ds.borderRadius = pal.name === 'ramp' ? 4 : 0;
        });
      }
    } else if (kind === 'bar') {
      if (pal.name === 'ramp') {
        /* Urutan tetap: income, expense, budget (label asli dataset). */
        const barColors = [pal.income, pal.expense, pal.brand + '66'];
        const barBorders = [pal.income, pal.expense, pal.brand];
        datasets.forEach(function (ds, i) {
          ds.backgroundColor = barColors[i % barColors.length];
          ds.borderColor = barBorders[i % barBorders.length];
          ds.borderWidth = i === 2 ? 1.5 : 0;
          ds.borderRadius = pal.barRadius;
          ds.borderSkipped = false;
        });
      }
    } else if (kind === 'line-networth' || kind === 'line-portfolio' || kind === 'line-sparkline') {
      if (pal.name === 'ramp') {
        if (kind === 'line-networth') {
          datasets.forEach(function (ds) {
            ds.borderColor = pal.brand;
            ds.backgroundColor = pal.incomeFill;
            ds.fill = true;
            ds.tension = pal.lineTension;
            ds.stepped = false;
            ds.borderJoinStyle = 'round';
            ds.borderCapStyle = 'round';
            ds.pointStyle = pal.pointStyle;
            ds.pointBackgroundColor = pal.brand;
            ds.pointBorderColor = pal.paper;
          });
        } else if (kind === 'line-sparkline') {
          datasets.forEach(function (ds, i) {
            ds.borderColor = i === 0 ? pal.income : pal.expense;
            ds.backgroundColor = i === 0 ? pal.incomeFill : pal.expenseFill;
            ds.tension = pal.lineTension;
            ds.stepped = false;
            ds.borderJoinStyle = 'round';
            ds.borderCapStyle = 'round';
            ds.pointStyle = pal.pointStyle;
          });
        } else {
          datasets.forEach(function (ds, i) {
            if (i === 0) { ds.borderColor = pal.brand; ds.backgroundColor = pal.brand + '20'; }
            else if (i === 1) { ds.borderColor = pal.expense; ds.backgroundColor = 'transparent'; }
            else if (i === 2) { ds.borderColor = pal.success; ds.backgroundColor = 'transparent'; }
            ds.tension = pal.lineTension;
            ds.stepped = false;
            ds.borderJoinStyle = 'round';
            ds.borderCapStyle = 'round';
            ds.pointStyle = pal.pointStyle;
          });
        }
      } else {
        /* Generik: warna garis sudah dari build-time
           (mc / --color-brand); hanya pastikan tidak ada sisa
           stepped dari tema sebelumnya. */
        datasets.forEach(function (ds) { ds.stepped = false; });
      }
    }
    return true;
  }

  function renderCategoryDonutChart(theme) {
    const catCanvas = document.getElementById('budgetCategoryChart');
    const catEmpty = document.getElementById('budgetCategoryChartEmpty');
    if (!catCanvas) return;

    const summary = root.mkAgg ? root.mkAgg.summary(DB.currentPeriod) : FinanceAnalysis.summarizePeriod(DB.budgets, DB.transactions, DB.currentPeriod, DB.payrollDay);
    const nonZero = summary.rows.filter((r) => r.actual > 0).sort((a, b) => b.actual - a.actual);

    if (budgetCategoryChartInstance) {
      budgetCategoryChartInstance.destroy();
      budgetCategoryChartInstance = null;
    }
    if (!nonZero.length) {
      catCanvas.style.display = 'none';
      if (catCanvas.parentElement) catCanvas.parentElement.style.display = 'none';
      catCanvas.setAttribute('aria-label', t('chart.category_title') + '. ' + t('chart.category_empty'));
      setChartA11yTable(catCanvas, t('chart.category_title') + '. ' + t('chart.category_empty'),
        [t('chart.col_category'), t('chart.col_amount'), t('chart.col_share')], []);
      if (catEmpty) catEmpty.classList.remove('hidden');
      renderCategoryLegend(null, [], 0);
      registerThemeChartInstance('doughnut', null, null, true);
      return;
    }

    catCanvas.style.display = 'block';
    if (catCanvas.parentElement) catCanvas.parentElement.style.display = '';
    if (catEmpty) catEmpty.classList.add('hidden');
    const top = nonZero.slice(0, 6);
    const restSum = nonZero.slice(6).reduce((s, r) => s + r.actual, 0);
    if (restSum > 0) top.push({ category: t('chart.others'), actual: restSum });

    // Gelombang 6 (U20): ringkasan kategori terbesar untuk screen reader.
    const catTotal = nonZero.reduce((s, r) => s + r.actual, 0);
    const topShare = catTotal > 0 ? Math.round((top[0].actual / catTotal) * 100) : 0;
    catCanvas.setAttribute('aria-label', t('chart.category_title') + '. ' +
      fillChartTemplate(t('chart.category_top'), {
        category: top[0].category, amount: chartMoney(top[0].actual), share: topShare,
      }));
    setChartA11yTable(catCanvas, t('chart.category_title'),
      [t('chart.col_category'), t('chart.col_amount'), t('chart.col_share')],
      top.map((r) => [r.category, chartMoney(r.actual),
        (catTotal > 0 ? Math.round((r.actual / catTotal) * 100) : 0) + '%']));
    const palette = [theme.brandHex, '#10b981', '#f59e0b', '#ec4899', '#0ea5e9', '#8b5cf6', '#64748b'];
    // Audit tampilan 27 Des 2026: legenda bawaan Chart.js hanya nama
    // kategori. Kini donat lebih kecil + daftar HTML di sampingnya
    // berisi nominal dan persen tiap kategori (lebih detail, lebih
    // pendek). Digambar ulang di afterUpdate supaya warna kotak ikut
    // pewarnaan ulang tema (recolorThemeCharts memanggil update()).
    const legendPlugin = {
      id: 'mkCategoryLegend',
      afterUpdate(chart) { renderCategoryLegend(chart, top, catTotal); }
    };
    const donutCfg = {
      type: 'doughnut',
      plugins: [legendPlugin],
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
    const donutBase = snapshotChartBase(donutCfg);
    applyThemeToChartConfig(donutCfg, 'doughnut');
    // Legenda kanvas disembunyikan SESUDAH tema diterapkan (tema Pixel
    // tetap mengganti font legendanya); yang tampil daftar HTML.
    if (donutCfg.options && donutCfg.options.plugins && donutCfg.options.plugins.legend) {
      donutCfg.options.plugins.legend.display = false;
    }
    budgetCategoryChartInstance = new Chart(catCanvas.getContext('2d'), donutCfg);
    registerThemeChartInstance('doughnut', budgetCategoryChartInstance, donutBase, false);
  }

  function renderCategoryLegend(chart, rows, total) {
    if (typeof document === 'undefined' || !document.getElementById) return;
    if (typeof escapeHtmlJS !== 'function' || typeof renderHtml !== 'function') return;
    const list = document.getElementById('budgetCategoryLegend');
    if (!list) return;
    const ds = chart && chart.data && chart.data.datasets && chart.data.datasets[0];
    const colors = ds ? [].concat(ds.backgroundColor || []) : [];
    const html = rows.map((r, i) => {
      const share = total > 0 ? Math.round((r.actual / total) * 100) : 0;
      const color = String(colors[i % Math.max(1, colors.length)] || '#94a3b8');
      const safeColor = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\))$/i.test(color) ? color : '#94a3b8';
      return `<li class="flex items-center gap-2 min-w-0">
          <span class="w-2.5 h-2.5 rounded-sm shrink-0" style="background-color:${safeColor}" aria-hidden="true"></span>
          <span class="flex-1 min-w-0 truncate font-semibold text-slate-700 dark:text-slate-200" title="${escapeHtmlJS(r.category)}">${escapeHtmlJS(r.category)}</span>
          <span class="shrink-0 tabular-nums text-slate-500 dark:text-slate-400">${share}%</span>
          <span class="shrink-0 tabular-nums font-bold text-slate-800 dark:text-white mk-privacy-target">${escapeHtmlJS(chartMoney(r.actual))}</span>
        </li>`;
    }).join('');
    renderHtml(list, html);
  }

  function renderCashflowBarChart(theme) {
    const cfCanvas = document.getElementById('budgetCashflowChart');
    const cfEmpty = document.getElementById('budgetCashflowChartEmpty');
    if (!cfCanvas) return;

    const cfCount = getCycleCountForRange(chartRanges.cashflow);
    const series = root.mkAgg ? root.mkAgg.cashflowSeries(DB.currentPeriod, cfCount) : FinanceAnalysis.monthlyCashflowSeries(DB.transactions, DB.currentPeriod, DB.payrollDay, cfCount);
    const trend = root.mkAgg ? root.mkAgg.budgetTrend(DB.currentPeriod, cfCount) : FinanceAnalysis.monthlyTrend(DB.budgets, DB.transactions, DB.currentPeriod, DB.payrollDay, cfCount);
    const hasAny = series.some((s) => s.incomeTotal > 0 || s.expenseTotal > 0) || trend.some((m) => m.budgetTotal > 0);

    if (budgetCashflowChartInstance) {
      budgetCashflowChartInstance.destroy();
      budgetCashflowChartInstance = null;
    }
    if (!hasAny) {
      cfCanvas.style.display = 'none';
      cfCanvas.setAttribute('aria-label', t('chart.cashflow_title') + '. ' + t('chart.cashflow_empty'));
      setChartA11yTable(cfCanvas, t('chart.cashflow_title') + '. ' + t('chart.cashflow_empty'),
        [t('chart.col_period'), t('chart.income'), t('chart.expense'), t('chart.col_net')], []);
      if (cfEmpty) cfEmpty.classList.remove('hidden');
      registerThemeChartInstance('bar', null, null, true);
      return;
    }
    // Gelombang 6 (U20): ringkasan siklus terakhir untuk screen reader.
    const lastCf = series[series.length - 1];
    const lastNet = (lastCf.incomeTotal || 0) - (lastCf.expenseTotal || 0);
    cfCanvas.setAttribute('aria-label', t('chart.cashflow_title') + '. ' +
      fillChartTemplate(t('chart.cashflow_last'), {
        income: chartMoney(lastCf.incomeTotal || 0),
        expense: chartMoney(lastCf.expenseTotal || 0),
        net: (lastNet >= 0 ? '+' : '−') + chartMoney(Math.abs(lastNet)),
      }));
    setChartA11yTable(cfCanvas, t('chart.cashflow_title'),
      [t('chart.col_period'), t('chart.income'), t('chart.expense'), t('chart.col_net')],
      series.map((m) => {
        const net = (m.incomeTotal || 0) - (m.expenseTotal || 0);
        return [getMonthShort(Number(m.period.slice(5, 7)) - 1) + ' ' + m.period.slice(2, 4),
          chartMoney(m.incomeTotal || 0), chartMoney(m.expenseTotal || 0),
          (net >= 0 ? '+' : '−') + chartMoney(Math.abs(net))];
      }));

    cfCanvas.style.display = 'block';
    if (cfEmpty) cfEmpty.classList.add('hidden');
    const cashflowCfg = {
      type: 'bar',
      data: {
        labels: series.map((s) => getMonthShort(Number(s.period.slice(5, 7)) - 1) + ' ' + s.period.slice(2, 4)),
        datasets: [
          { label: t('chart.income'), data: series.map((s) => s.incomeTotal), backgroundColor: theme.incomeHex, borderRadius: theme.barRadius },
          { label: t('chart.expense'), data: series.map((s) => s.expenseTotal), backgroundColor: theme.expenseHex, borderRadius: theme.barRadius },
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
    const cashflowBase = snapshotChartBase(cashflowCfg);
    applyThemeToChartConfig(cashflowCfg, 'bar');
    budgetCashflowChartInstance = new Chart(cfCanvas.getContext('2d'), cashflowCfg);
    registerThemeChartInstance('bar', budgetCashflowChartInstance, cashflowBase, false);
  }

  /* ============================================================
     P1 (16 Des 2026): ganti tema = WARNAl ULANG instance Chart
     yang sama (update tanpa animasi), bukan hancurkan+buat ulang
     + agregasi ulang. Syaratnya gaya dasar (sebelum palet tema
     diterapkan) disimpan saat grafik dibuat: palet Pixel/Ramp
     menimpa warna dataset/tooltip/font, dan jalur generik
     applyThemeToChartConfig sengaja tidak memulihkan warna
     dataset — tanpa snapshot dasar, Pixel -> Forest akan
     meninggalkan warna Game Boy (regresi 6 Des). Recolor:
     pulihkan gaya dasar -> segarkan warna turunan brand generik
     (brand Forest/Pink/Blue beda) -> applyThemeToChartConfig
     palet tema baru -> update tanpa animasi (data dan
     skala tidak dihitung ulang). Render penuh tetap dipakai bila
     data berubah (renderAll) atau instance belum ada.
     ============================================================ */
  const CHART_STYLE_FIELDS = ['backgroundColor', 'borderColor', 'borderWidth', 'borderRadius',
    'borderSkipped', 'tension', 'stepped', 'borderJoinStyle', 'borderCapStyle', 'pointStyle',
    'pointRadius', 'pointHoverRadius', 'pointBackgroundColor', 'pointBorderColor',
    'pointBorderWidth', 'borderDash', 'fill'];
  const themeChartState = {}; // kind -> { instance, empty, base }
  const cloneStyleValue = (v) => (Array.isArray(v) ? v.slice() : v);

  function snapshotChartBase(config) {
    const datasets = (config && config.data && Array.isArray(config.data.datasets))
      ? config.data.datasets : [];
    const opts = (config && config.options) || {};
    return {
      datasets: datasets.map((ds) => {
        const out = {};
        CHART_STYLE_FIELDS.forEach((f) => { if (f in ds) out[f] = cloneStyleValue(ds[f]); });
        return out;
      }),
      // JSON membuang callback tooltip/tick — callback dipertahankan
      // dari instance saat restore, yang disimpan hanya gaya.
      plugins: JSON.parse(JSON.stringify(opts.plugins || {})),
      scales: JSON.parse(JSON.stringify(opts.scales || {}))
    };
  }

  function registerThemeChartInstance(kind, instance, base, empty) {
    themeChartState[kind] = { instance: instance || null, base: base || null, empty: Boolean(empty) };
  }

  function restoreChartBase(instance, base) {
    if (!instance || !base) return;
    const datasets = (instance.data && instance.data.datasets) || [];
    datasets.forEach((ds, i) => {
      const saved = base.datasets[i] || {};
      CHART_STYLE_FIELDS.forEach((f) => {
        if (f in saved) ds[f] = cloneStyleValue(saved[f]);
        else delete ds[f];
      });
    });
    const opts = instance.options || {};
    const plugins = opts.plugins || (opts.plugins = {});
    const baseTip = (base.plugins && base.plugins.tooltip) || {};
    const tip = plugins.tooltip || (plugins.tooltip = {});
    ['backgroundColor', 'titleColor', 'bodyColor', 'footerColor', 'borderColor', 'borderWidth',
      'cornerRadius', 'padding', 'boxPadding', 'titleFont', 'bodyFont', 'footerFont'].forEach((f) => {
      if (f in baseTip) tip[f] = baseTip[f]; else delete tip[f];
    });
    const baseLabels = (base.plugins && base.plugins.legend && base.plugins.legend.labels) || null;
    if (plugins.legend && baseLabels) {
      const labels = plugins.legend.labels || (plugins.legend.labels = {});
      ['color', 'font', 'boxWidth', 'usePointStyle', 'pointStyle'].forEach((f) => {
        if (f in baseLabels) labels[f] = baseLabels[f]; else delete labels[f];
      });
    }
    if (opts.scales && base.scales) {
      Object.keys(base.scales).forEach((key) => {
        const scale = opts.scales[key];
        const baseScale = base.scales[key] || {};
        if (!scale) return;
        if (scale.ticks && baseScale.ticks) {
          if ('color' in baseScale.ticks) scale.ticks.color = baseScale.ticks.color;
          else delete scale.ticks.color;
          if ('font' in baseScale.ticks) scale.ticks.font = baseScale.ticks.font;
        }
        if (scale.grid && baseScale.grid) {
          if ('color' in baseScale.grid) scale.grid.color = baseScale.grid.color;
          else delete scale.grid.color;
          if ('borderDash' in baseScale.grid) scale.grid.borderDash = baseScale.grid.borderDash.slice();
          else delete scale.grid.borderDash;
        }
      });
    }
  }

  /* Warna turunan brand pada jalur generik (Forest/Pink/Blue):
     snapshot dasar membawa brand tema saat grafik dibuat, jadi
     sesudah restore warna brand harus diganti brand tema baru.
     Pixel/Ramp menimpa penuh lewat applyThemeToChartConfig,
     jadi segarkan hanya untuk generik. */
  function refreshGenericBrandColors(instance, kind) {
    if (isPixelTheme() || isRampTheme()) return;
    const brand = (typeof root.mkBrandColor === 'function') ? root.mkBrandColor('') : '';
    if (!brand) return;
    const datasets = (instance.data && instance.data.datasets) || [];
    const isDark = isDarkMode();
    if (kind === 'doughnut' && datasets[0]) {
      const palette = [brand, '#10b981', '#f59e0b', '#ec4899', '#0ea5e9', '#8b5cf6', '#64748b'];
      datasets[0].backgroundColor = (datasets[0].data || []).map((_, i) => palette[i % palette.length]);
      datasets[0].borderColor = isDark ? '#0f172a' : '#ffffff';
    } else if (kind === 'bar' && datasets[2]) {
      datasets[2].backgroundColor = brand + '66';
      datasets[2].borderColor = brand;
    } else if (kind === 'line-networth' && datasets[0]) {
      datasets[0].borderColor = brand;
      datasets[0].pointBackgroundColor = brand;
    } else if (kind === 'line-portfolio' && datasets[0]) {
      datasets[0].borderColor = brand;
      datasets[0].backgroundColor = brand + '20';
    }
  }

  const THEME_CHART_VIEWS = {
    dashboard: ['line-sparkline'],
    budgeting: ['doughnut', 'bar'],
    aset: ['line-portfolio', 'line-networth']
  };

  /* Warnai ulang grafik view aktif untuk tema yang sedang aktif.
     true = semua grafik view itu sudah benar temanya (instance
     di-update atau memang kosong); false = pemanggil harus
     render penuh (instance belum pernah dibuat / Chart belum
     termuat / modul portfolio belum mendaftar). */
  function recolorThemeCharts(view) {
    const kinds = THEME_CHART_VIEWS[view];
    if (!kinds) return false;
    for (const kind of kinds) {
      const st = themeChartState[kind];
      if (!st || (!st.instance && !st.empty)) return false;
    }
    for (const kind of kinds) {
      const st = themeChartState[kind];
      if (!st.instance) continue;
      restoreChartBase(st.instance, st.base);
      refreshGenericBrandColors(st.instance, kind);
      applyThemeToChartConfig({ data: st.instance.data, options: st.instance.options }, kind);
      if (typeof st.instance.update === 'function') {
        /* update('none') TIDAK cukup: terukur di Chromium, warna
           elemen batang tetap warna tema lama (canvas basi walau
           config sudah benar) karena opsi elemen ter-cache.
           update() biasa dengan animation=false sesaat mengecat
           ulang seketika tanpa animasi. */
        const prevAnim = st.instance.options ? st.instance.options.animation : undefined;
        if (st.instance.options) st.instance.options.animation = false;
        try { st.instance.update(); } finally {
          if (st.instance.options) st.instance.options.animation = prevAnim;
        }
      }
      // Titik legenda sparkline DOM mengikuti palet (pola render).
      if (kind === 'line-sparkline' && typeof document !== 'undefined' && document.getElementById) {
        const pal = chartThemePalette();
        let dots = null;
        if (isPixelTheme()) {
          const pc = pixelChartColors();
          dots = { income: pc.brand, expense: pc.deep };
        } else if (pal && pal.name !== 'generic') {
          dots = { income: pal.income, expense: pal.expense };
        }
        const dotIn = document.getElementById('dashTrendLegendIncomeDot');
        const dotEx = document.getElementById('dashTrendLegendExpenseDot');
        if (dotIn) dotIn.style.backgroundColor = dots ? dots.income : '';
        if (dotEx) dotEx.style.backgroundColor = dots ? dots.expense : '';
      }
    }
    return true;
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
      brandHex: (typeof root.mkBrandColor === 'function' ? root.mkBrandColor('#4f46e5')
        : (typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement).getPropertyValue('--color-brand').trim() : '') || '#4f46e5'),
      incomeHex: '#10b981',
      expenseHex: '#f43f5e',
      axisFont: 'Inter',
      barRadius: 6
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
      if (root._netWorthChartInstance) {
        root._netWorthChartInstance.destroy();
        root._netWorthChartInstance = null;
      }
      registerThemeChartInstance('line-networth', null, null, true);
      canvas.setAttribute('aria-label', t('chart.networth_title') + '. ' + t('chart.networth_empty'));
      setChartA11yTable(canvas, t('chart.networth_title') + '. ' + t('chart.networth_empty'),
        [t('chart.col_period'), t('chart.col_value')], []);
      return;
    }
    if (root._netWorthChartInstance) {
      root._netWorthChartInstance.destroy();
      root._netWorthChartInstance = null;
    }

    const isDark = document.documentElement.classList.contains('dark');
    const gridColor = isDark ? 'rgba(148,163,184,0.12)' : 'rgba(148,163,184,0.24)';
    const textColor = isDark ? '#94a3b8' : '#475569';
    const axisFont = 'Inter';
    const areaFill = 'rgba(16, 185, 129, 0.12)';
    const brandColor = (typeof root.mkBrandColor === 'function' ? root.mkBrandColor('#10b981')
      : (typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement).getPropertyValue('--color-brand').trim() : '') || '#10b981');

    // Gelombang 6 (U20): ringkasan tren untuk screen reader, diperbarui tiap render.
    const firstNW = Number(series[0].estimatedNetWorth) || 0;
    const lastNW = Number(series[series.length - 1].estimatedNetWorth) || 0;
    const pctNW = firstNW !== 0 ? Math.round(((lastNW - firstNW) / Math.abs(firstNW)) * 100) : 0;
    const dirNW = lastNW > firstNW ? t('chart.up') : (lastNW < firstNW ? t('chart.down') : t('chart.flat'));
    canvas.setAttribute('aria-label', t('chart.networth_title') + '. ' +
      fillChartTemplate(t('chart.networth_summary'), {
        first: chartMoney(firstNW), last: chartMoney(lastNW), dir: dirNW, pct: Math.abs(pctNW),
      }));
    setChartA11yTable(canvas, t('chart.networth_title'),
      [t('chart.col_period'), t('chart.col_value')],
      series.map((m) => [m.period, chartMoney(m.estimatedNetWorth)]));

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
    const netWorthBase = snapshotChartBase(netWorthCfg);
    applyThemeToChartConfig(netWorthCfg, 'line-networth');
    root._netWorthChartInstance = new Chart(canvas.getContext('2d'), netWorthCfg);
    registerThemeChartInstance('line-networth', root._netWorthChartInstance, netWorthBase, false);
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

  /* S7: skala Y tren mengikuti min/max data (bukan mulai 0 yang
     membuat garis datar menempel di dasar panel). Padding 12% rentang;
     data datar diberi ruang ±12% nilai (atau ±1) supaya garis di
     tengah panel, bukan didominasi ruang kosong. Murni, diuji. */
  function computeTrendYScale(series) {
    const vals = [];
    (Array.isArray(series) ? series : []).forEach((s) => {
      [s && s.incomeTotal, s && s.expenseTotal].forEach((v) => {
        const n = Number(v);
        if (Number.isFinite(n)) vals.push(n);
      });
    });
    if (!vals.length) return { min: 0, max: 1 };
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    const range = hi - lo;
    const pad = range > 0 ? range * 0.12 : Math.max(Math.abs(hi) * 0.12, 1);
    lo = Math.max(0, lo - pad);
    hi = hi + pad;
    if (hi <= lo) hi = lo + 1;
    return { min: lo, max: hi };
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
    const series = root.mkAgg ? root.mkAgg.cashflowSeries(DB.currentPeriod, dashCount) : FinanceAnalysis.monthlyCashflowSeries(DB.transactions, DB.currentPeriod, DB.payrollDay, dashCount);
    const hasAny = series.some((s) => s.incomeTotal > 0 || s.expenseTotal > 0);
    if (!hasAny) {
      if (dashTrendChartInstance) {
        dashTrendChartInstance.destroy();
        dashTrendChartInstance = null;
      }
      dashTrendState = 'idle';
      registerThemeChartInstance('line-sparkline', null, null, true);
      canvas.style.display = 'none';
      if (sentenceEl) sentenceEl.textContent = '';
      canvas.setAttribute('aria-label', t('dash.trend_no_data'));
      setChartA11yTable(canvas, t('dash.trend_title') + '. ' + t('dash.trend_no_data'),
        [t('chart.col_period'), t('chart.income'), t('chart.expense'), t('chart.col_net')], []);
      showOnly(noDataEl);
      return;
    }
    canvas.style.display = 'block';
    const sentence = buildDashTrendSentence(series);
    if (sentenceEl) sentenceEl.textContent = sentence;
    canvas.setAttribute('aria-label', t('dash.trend_title') + '. ' + sentence + '.');
    // Tabel nilai kunci dipasang sebelum Chart.js dimuat: pembaca
    // layar tetap dapat data walau grafik visual gagal digambar.
    setChartA11yTable(canvas, t('dash.trend_title'),
      [t('chart.col_period'), t('chart.income'), t('chart.expense'), t('chart.col_net')],
      series.map((m) => {
        const net = (m.incomeTotal || 0) - (m.expenseTotal || 0);
        return [m.period, chartMoney(m.incomeTotal || 0), chartMoney(m.expenseTotal || 0),
          (net >= 0 ? '+' : '−') + chartMoney(Math.abs(net))];
      }));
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
    /* Titik legenda DOM mengikuti warna garis (bukan emerald/rose
       bawaan): palet tema aktif; generik biarkan class Tailwind
       (inline style dibersihkan supaya kembali ke emerald/rose). */
    const trendPal = chartThemePalette();
    let trendDotColors = null;
    if (isPixelTheme()) {
      const pc = pixelChartColors();
      trendDotColors = { income: pc.brand, expense: pc.deep };
    } else if (trendPal && trendPal.name !== 'generic') {
      trendDotColors = { income: trendPal.income, expense: trendPal.expense };
    }
    const dotIn = document.getElementById('dashTrendLegendIncomeDot');
    const dotEx = document.getElementById('dashTrendLegendExpenseDot');
    if (dotIn) dotIn.style.backgroundColor = trendDotColors ? trendDotColors.income : '';
    if (dotEx) dotEx.style.backgroundColor = trendDotColors ? trendDotColors.expense : '';
    const trendScale = computeTrendYScale(series);
    const sparkCfg = {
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
            enabled: !root.hideNominal,
            callbacks: {
              label: (ctx) => ' ' + ctx.dataset.label + ': ' + formatRupiah(ctx.parsed.y).replace(',00', '')
            }
          }
        },
        scales: {
          x: {
            display: true,
            grid: { display: false },
            border: { display: false },
            ticks: { maxTicksLimit: 6, autoSkip: true, maxRotation: 0, font: { size: 10 } }
          },
          y: {
            display: true,
            min: trendScale.min,
            max: trendScale.max,
            grid: { display: true },
            border: { display: false },
            ticks: {
              maxTicksLimit: 3,
              font: { size: 10 },
              callback: (val) => typeof formatShortIDR === 'function' ? formatShortIDR(val) : val
            }
          }
        },
        interaction: { intersect: false, mode: 'index' }
      }
    };
    const sparkBase = snapshotChartBase(sparkCfg);
    applyThemeToChartConfig(sparkCfg, 'line-sparkline');
    dashTrendChartInstance = new Chart(canvas.getContext('2d'), sparkCfg);
    registerThemeChartInstance('line-sparkline', dashTrendChartInstance, sparkBase, false);
    // Ringkasan untuk screen reader (pola U20 yang sama).
    canvas.setAttribute('aria-label', t('dash.trend_title') + '. ' + sentence + '.');
  }

  Object.assign(root, { renderBudgetCharts, renderNetWorthChart, renderDashTrendSparkline, setChartA11yTable, buildDashTrendSentence, computeTrendYScale, setChartRange, isPixelTheme, isRampTheme, pixelChartColors, pixelizeChartConfig, rampChartPalette, genericChartPalette, chartThemePalette, applyThemeToChartConfig, recolorThemeCharts, registerThemeChartInstance, snapshotChartBase });
})(typeof window !== 'undefined' ? window : globalThis);
