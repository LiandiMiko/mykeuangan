// @depends-on: ui-state.js
/* global DB, Chart, Swal, callServer, refreshFromServer, formatRupiah, formatShortIDR, escapeHtmlJS, escapeAttrJS, renderHtml, getSwalClass, showActionError, mkActionAttrs, toUserErrorMessage, t */
/* ============================================================
   ASSETS & 30-DAY PORTFOLIO CHART
   ============================================================ */
(function (root) {
  'use strict';

  let portfolioChartInstance = null;

  function buildPortfolioDatasets(snapshots, brandColor) {
    return [
      {
        label: 'Total',
        data: snapshots.map((s) => s.total),
        borderColor: brandColor,
        backgroundColor: brandColor + '20',
        borderWidth: 3,
        fill: true,
        tension: 0.3,
        pointRadius: 3,
        pointHoverRadius: 6
      },
      {
        label: 'Crypto',
        data: snapshots.map((s) => s.crypto),
        borderColor: '#f59e0b',
        backgroundColor: 'transparent',
        borderWidth: 2,
        borderDash: [5, 5],
        tension: 0.3,
        pointRadius: 2
      },
      {
        label: 'Cash',
        data: snapshots.map((s) => s.cash),
        borderColor: '#10b981',
        backgroundColor: 'transparent',
        borderWidth: 2,
        borderDash: [5, 5],
        tension: 0.3,
        pointRadius: 2
      }
    ];
  }

  function buildPortfolioChartOptions(isDark, textColor, gridColor) {
    const reduceMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return {
      responsive: true,
      maintainAspectRatio: false,
      ...(reduceMotion ? { animation: false } : {}),
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'bottom',
          labels: {
            color: textColor,
            font: { family: 'Inter', size: 11, weight: '600' },
            padding: 15,
            usePointStyle: true,
            pointStyle: 'circle'
          }
        },
        tooltip: {
          backgroundColor: isDark ? '#1e293b' : '#0f172a',
          titleColor: '#fff',
          bodyColor: '#cbd5e1',
          padding: 12,
          cornerRadius: 8,
          callbacks: {
            label: (context) => context.dataset.label + ': ' + formatRupiah(context.parsed.y || 0)
          }
        }
      },
      scales: {
        x: {
          grid: { color: gridColor, drawBorder: false },
          ticks: { color: textColor, font: { family: 'Inter', size: 10 }, maxRotation: 0, autoSkipPadding: 20 }
        },
        y: {
          grid: { color: gridColor, drawBorder: false },
          ticks: { color: textColor, font: { family: 'Inter', size: 10 }, callback: (value) => formatShortIDR(value) }
        }
      }
    };
  }

  function buildPortfolioChartConfig(snapshots) {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    const labels = snapshots.map((s) => {
      const d = new Date(s.tanggal + 'T00:00:00');
      return d.getDate() + ' ' + months[d.getMonth()];
    });
    // P1: brand dari cache token tema (satu getComputedStyle/tema).
    const brandColor = (typeof root.mkBrandColor === 'function' ? root.mkBrandColor('#7c3aed')
      : (typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement).getPropertyValue('--color-brand').trim() : '') || '#7c3aed');
    const isDark = document.documentElement.classList.contains('dark');
    const gridColor = isDark ? 'rgba(148,163,184,0.15)' : 'rgba(148,163,184,0.2)';
    const textColor = isDark ? '#cbd5e1' : '#475569';

    return {
      type: 'line',
      data: {
        labels,
        datasets: buildPortfolioDatasets(snapshots, brandColor)
      },
      options: buildPortfolioChartOptions(isDark, textColor, gridColor)
    };
  }

  // Gelombang 7d (P2): Chart.js dimuat malas — grafik baru digambar
  // setelah ensureChart() selesai (lihat web/lazy-vendors.js). Pemanggil
  // (ui-shell.js) sudah membungkus pemanggilan ini dalam try/catch.
  function filterSnapshotsByRange(snapshots, rangeKey) {
    const list = Array.isArray(snapshots) ? snapshots : [];
    const rk = String(rangeKey || '3m').toLowerCase();
    if (rk === 'all' || list.length < 2) return list;
    const days = rk === '12m' ? 365 : (rk === '6m' ? 180 : 90);
    const lastStr = String((list[list.length - 1] && list[list.length - 1].tanggal) || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lastStr)) return list;
    const [y, m, d] = lastStr.split('-').map(Number);
    const cutoffStr = new Date(Date.UTC(y, m - 1, d - days)).toISOString().slice(0, 10);
    const filtered = list.filter((s) => String((s && s.tanggal) || '').slice(0, 10) >= cutoffStr);
    return filtered.length >= 2 ? filtered : list;
  }

  function renderPortfolioChart() {
    const canvas = document.getElementById('portfolioChart');
    if (!canvas) return;
    const allSnapshots = DB.snapshots || [];
    const rangeKey = (root.__mkChartRanges && root.__mkChartRanges.portfolio) || '3m';
    const snapshots = filterSnapshotsByRange(allSnapshots, rangeKey);
    const placeholder = document.getElementById('portfolioChartPlaceholder');

    if (snapshots.length < 2) {
      if (portfolioChartInstance) {
        portfolioChartInstance.destroy();
        portfolioChartInstance = null;
      }
      if (typeof root.registerThemeChartInstance === 'function') {
        root.registerThemeChartInstance('line-portfolio', null, null, true);
      }
      canvas.style.display = 'none';
      canvas.setAttribute('aria-label', t('chart.portfolio_title') + '. ' + t('chart.portfolio_empty'));
      if (typeof root.setChartA11yTable === 'function') {
        root.setChartA11yTable(canvas, t('chart.portfolio_title') + '. ' + t('chart.portfolio_empty'),
          [t('chart.col_period'), t('chart.col_value')], []);
      }
      if (placeholder) placeholder.style.display = 'flex';
      return;
    }

    canvas.style.display = 'block';
    if (placeholder) placeholder.style.display = 'none';

    // Gelombang 7d: gambar hanya setelah Chart.js tersedia; bila
    // pemuatan gagal (mis. offline sebelum modul sempat ter-cache),
    // kembalikan placeholder supaya layar tidak kosong diam-diam.
    const draw = function () {
      if (typeof Chart === 'undefined') return;
      if (portfolioChartInstance) {
        portfolioChartInstance.destroy();
        portfolioChartInstance = null;
      }
      const portfolioCfg = buildPortfolioChartConfig(snapshots);
      /* Tema grafik per tema (v3.20.54, revisi PR #66): satu dispatch
        (applyThemeToChartConfig) — Pixel tetap 8-bit, Mission/Ramp/
        generik ikut paletnya sendiri. Dijaga typeof karena
        ui-assets.js dimuat sebelum ui-feat-charts.js (build.mjs) —
        saat render, semua modul sudah termuat; fallback pixelize
        hanya bila dispatch belum ada (bundle lama). */
      // P1: snapshot gaya dasar sebelum palet tema, supaya ganti
      // tema cukup recolor instance ini (update tanpa animasi).
      const portfolioBase = (typeof root.snapshotChartBase === 'function')
        ? root.snapshotChartBase(portfolioCfg) : null;
      if (typeof root.applyThemeToChartConfig === 'function') root.applyThemeToChartConfig(portfolioCfg, 'line-portfolio');
      else if (typeof root.pixelizeChartConfig === 'function') root.pixelizeChartConfig(portfolioCfg, 'line-portfolio');
      portfolioChartInstance = new Chart(canvas.getContext('2d'), portfolioCfg);
      if (typeof root.registerThemeChartInstance === 'function') {
        root.registerThemeChartInstance('line-portfolio', portfolioChartInstance, portfolioBase, false);
      }
      // Gelombang 6 (U20): ringkasan tren untuk screen reader, diperbarui tiap render.
      const firstTotal = Number(snapshots[0].total) || 0;
      const lastTotal = Number(snapshots[snapshots.length - 1].total) || 0;
      const totalPct = firstTotal > 0 ? Math.round(((lastTotal - firstTotal) / firstTotal) * 100) : 0;
      const totalDir = lastTotal > firstTotal ? t('chart.up') : (lastTotal < firstTotal ? t('chart.down') : t('chart.flat'));
      const money = (v) => formatRupiah(v).replace(',00', '');
      canvas.setAttribute('aria-label', t('chart.portfolio_title') + '. ' +
        t('chart.portfolio_summary')
          .replace('{first}', () => money(firstTotal))
          .replace('{last}', () => money(lastTotal))
          .replace('{dir}', () => totalDir)
          .replace('{pct}', () => String(Math.abs(totalPct))));
      // Langkah 9: tabel nilai kunci (awal/terakhir/tertinggi/terendah
      // + tanggalnya) untuk pembaca layar via aria-describedby.
      if (typeof root.setChartA11yTable === 'function') {
        let hi = snapshots[0];
        let lo = snapshots[0];
        snapshots.forEach((snap) => {
          if ((Number(snap.total) || 0) > (Number(hi.total) || 0)) hi = snap;
          if ((Number(snap.total) || 0) < (Number(lo.total) || 0)) lo = snap;
        });
        const day = (snap) => String((snap && snap.tanggal) || '').slice(0, 10);
        root.setChartA11yTable(canvas, t('chart.portfolio_title'),
          [t('chart.col_period'), t('chart.col_value')],
          [
            [t('chart.first') + ' ' + day(snapshots[0]), money(firstTotal)],
            [t('chart.last') + ' ' + day(snapshots[snapshots.length - 1]), money(lastTotal)],
            [t('chart.highest') + ' ' + day(hi), money(Number(hi.total) || 0)],
            [t('chart.lowest') + ' ' + day(lo), money(Number(lo.total) || 0)],
          ]);
      }
    };
    if (typeof root.ensureChart === 'function') {
      root.ensureChart().then(draw).catch(function (err) {
        console.warn('[grafik] Chart.js gagal dimuat:', err);
        canvas.style.display = 'none';
        if (placeholder) placeholder.style.display = 'flex';
      });
    } else if (typeof Chart !== 'undefined') {
      draw();
    }
  }

  function resolveAssetPresentation(a, typeLower, qty) {
    const isCrypto = typeLower === 'crypto';
    const isEmas = typeLower === 'emas';
    const isUsd = typeLower === 'usd';
    const isSaham = typeLower === 'saham';

    const iconName = isCrypto ? 'currency-btc'
      : isUsd ? 'currency-dollar'
        : isSaham ? 'chart-line-up'
          : (typeLower === 'cash' ? 'bank' : 'coins');
    const iconColor = (isCrypto || isEmas) ? 'text-amber-700 dark:text-amber-400'
      : (typeLower === 'cash' || isUsd ? 'text-emerald-700 dark:text-emerald-400' : 'text-brand dark:text-brand-ink');
    const iconBG = (isCrypto || isEmas) ? 'bg-amber-50 dark:bg-amber-500/10'
      : (typeLower === 'cash' || isUsd ? 'bg-emerald-50 dark:bg-emerald-500/10' : 'bg-brand/10');

    let meta = `<span class="text-xs text-slate-500 dark:text-slate-400">${escapeHtmlJS(a.type)}</span>`;
    if (isCrypto) meta = `<span class="text-xs text-slate-500 dark:text-slate-400 tabular-nums">${qty} ${escapeHtmlJS(a.symbol)} · Crypto</span>`;
    else if (isEmas) meta = `<span class="text-xs text-slate-500 dark:text-slate-400 tabular-nums">${qty} gram · Emas</span>`;
    else if (isUsd) meta = `<span class="text-xs text-slate-500 dark:text-slate-400 tabular-nums">$${qty.toLocaleString('id-ID')} USD · Valas</span>`;
    else if (isSaham) meta = `<span class="text-xs text-slate-500 dark:text-slate-400">${a.symbol ? escapeHtmlJS(a.symbol) + ' · ' : ''}Saham / Reksa Dana</span>`;

    return { iconName, iconColor, iconBG, meta, hasUnitPnl: isCrypto || isEmas || isUsd };
  }

  function buildAssetRowHtml(a) {
    const typeLower = String(a.type).toLowerCase();
    const qty = Number(a.quantity || 0);
    const value = Number(a.value || 0);
    const buyTotal = qty * Number(a.buyPrice || 0);
    const pnl = buyTotal > 0 ? (value - buyTotal) : 0;
    const pnlPct = buyTotal > 0 ? (pnl / buyTotal * 100) : 0;
    const ui = resolveAssetPresentation(a, typeLower, qty);
    const pnlHtml = ui.hasUnitPnl && buyTotal > 0
      ? `<div class="text-xs font-bold tabular-nums ${pnl >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">${pnl >= 0 ? '+' : ''}${formatRupiah(pnl).replace(',00', '')} (${pnlPct.toFixed(1).replace('.', ',')}%)</div>`
      : '';
    const safeName = escapeHtmlJS(a.name);
    const idAttr = escapeAttrJS(a.id);

    return `
      <div class="p-5 border-b border-slate-100 dark:border-slate-800 flex justify-between items-center gap-2 group hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors">
        <div class="flex items-center gap-3 min-w-0 flex-1">
          <div class="w-10 h-10 rounded-xl shrink-0 ${ui.iconBG} ${ui.iconColor} flex items-center justify-center">
            <i class="ph ph-${ui.iconName} text-lg" aria-hidden="true"></i>
          </div>
          <div class="min-w-0 flex-1">
            <p class="font-bold text-slate-800 dark:text-white text-sm truncate" title="${safeName}">${safeName}</p>
            ${ui.meta}
          </div>
        </div>
        <div class="flex items-center gap-2 text-right shrink-0">
          <div>
            <p class="font-black tabular-nums ${ui.iconColor}">${formatRupiah(value)}</p>
            ${pnlHtml}
          </div>
          <div class="flex items-center gap-1 opacity-100 sm:opacity-75 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity">
            <button type="button" ${mkActionAttrs('topUpAsset', [a.id])} aria-label="Tambah nilai aset ${safeName}" title="Tambah nilai aset" class="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 flex items-center justify-center hover:bg-emerald-100 transition-colors">
              <i class="ph-bold ph-plus text-sm" aria-hidden="true"></i>
            </button>
            <button type="button" ${mkActionAttrs('withdrawAsset', [a.id])} aria-label="Cairkan atau jual aset ${safeName}" title="Cairkan / Jual ke Dompet" class="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 flex items-center justify-center hover:bg-amber-100 transition-colors">
              <i class="ph ph-hand-coins text-sm" aria-hidden="true"></i>
            </button>
            <button type="button" ${mkActionAttrs('deleteAsset', [a.id])} aria-label="Hapus aset ${safeName}" title="Hapus aset" class="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center hover:bg-rose-100 dark:hover:bg-rose-500/20 transition-colors">
              <i class="ph ph-trash text-sm" aria-hidden="true"></i>
            </button>
          </div>
        </div>
      </div>`;
  }

  function formatSignedPnl(val) {
    const n = Math.round(Number(val) || 0);
    const sign = n > 0 ? '+' : (n < 0 ? '-' : '');
    return sign + formatRupiah(Math.abs(n)).replace(',00', '');
  }

  function pnlToneClass(val) {
    const n = Number(val) || 0;
    if (n > 0) return 'text-emerald-700 dark:text-emerald-400';
    if (n < 0) return 'text-rose-600 dark:text-rose-400';
    return 'text-slate-600 dark:text-slate-300';
  }

  function renderAssetPnlAndTimeline() {
    if (typeof FinanceAnalysis === 'undefined' || typeof FinanceAnalysis.computePortfolioPnlAndTimeline !== 'function') return;
    const summaryEl = document.getElementById('assetPnlSummary');
    const detailsEl = document.getElementById('assetGoalTimelineDetails');
    const listEl = document.getElementById('assetGoalTimelineList');
    const stats = FinanceAnalysis.computePortfolioPnlAndTimeline(DB.assets, DB.assetHistory, DB.goalHistory);

    if (summaryEl) {
      if ((DB.assets || []).length === 0 && !(DB.assetHistory || []).length) {
        summaryEl.classList.add('hide');
        summaryEl.textContent = '';
      } else {
        summaryEl.classList.remove('hide');
        renderHtml(summaryEl, `
          <span class="flex items-center gap-1.5">
            <span class="font-semibold text-slate-500 dark:text-slate-400">${escapeHtmlJS(typeof t === 'function' ? t('aset.unrealized_pnl') : 'Unrealized P/L')}:</span>
            <strong class="tabular-nums ${pnlToneClass(stats.totalUnrealizedPnl)}">${escapeHtmlJS(formatSignedPnl(stats.totalUnrealizedPnl))}</strong>
          </span>
          <span class="flex items-center gap-1.5">
            <span class="font-semibold text-slate-500 dark:text-slate-400">${escapeHtmlJS(typeof t === 'function' ? t('aset.realized_pnl') : 'Realized P/L')}:</span>
            <strong class="tabular-nums ${pnlToneClass(stats.totalRealizedPnl)}">${escapeHtmlJS(formatSignedPnl(stats.totalRealizedPnl))}</strong>
          </span>
        `);
      }
    }

    if (detailsEl && listEl) {
      if (!stats.timeline.length) {
        detailsEl.classList.add('hide');
        listEl.textContent = '';
      } else {
        detailsEl.classList.remove('hide');
        const sourceLabels = {
          purchase: 'Beli Aset', top_up: 'Top-up', liquidate: 'Cairkan',
          price_refresh: 'Update Harga', manual: 'Manual', goal: 'Target'
        };
        renderHtml(listEl, stats.timeline.map((item) => {
          const kindLabel = item.kind === 'goal' ? 'Target' : (sourceLabels[item.source] || item.source);
          const dateLabel = item.createdAt ? String(item.createdAt).slice(0, 10) : '-';
          const pnlBadge = item.realizedPnl !== null
            ? `<span class="ml-1.5 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-xs font-bold tabular-nums ${pnlToneClass(item.realizedPnl)}">P/L ${escapeHtmlJS(formatSignedPnl(item.realizedPnl))}</span>`
            : '';
          return `
            <div class="px-4 sm:px-5 py-3 flex items-center justify-between gap-2 text-xs">
              <div class="min-w-0 flex-1">
                <p class="font-bold text-slate-800 dark:text-white truncate" title="${escapeAttrJS(item.name)}">${escapeHtmlJS(item.name)} <span class="font-semibold text-slate-500 dark:text-slate-400">· ${escapeHtmlJS(kindLabel)}</span>${pnlBadge}</p>
                <p class="text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">${escapeHtmlJS(dateLabel)} · ${escapeHtmlJS(formatRupiah(item.oldValue).replace(',00', ''))} -> ${escapeHtmlJS(formatRupiah(item.newValue).replace(',00', ''))}</p>
              </div>
              <span class="font-black tabular-nums shrink-0 ${pnlToneClass(item.deltaValue)}">${escapeHtmlJS(formatSignedPnl(item.deltaValue))}</span>
            </div>`;
        }).join(''));
      }
    }
  }

  function renderAssets() {
    renderAssetPnlAndTimeline();
    const container = document.getElementById('list-manual-assets');
    if (!container) return;
    if (!DB.assets || DB.assets.length === 0) {
      renderHtml(container, '<p class="p-6 text-center text-xs text-slate-500 dark:text-slate-400 col-span-full">Belum ada aset. Klik "Tambah Aset".</p>');
      return;
    }
    renderHtml(container, DB.assets.map(buildAssetRowHtml).join(''));
  }

  async function refreshAssetPrices() {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      Swal.fire({ icon: 'warning', title: 'Sedang Offline', text: 'Hubungkan koneksi internet untuk menyegarkan harga pasar.', customClass: { popup: getSwalClass() } });
      return;
    }
    Swal.fire({
      title: 'Refresh harga aset...',
      allowOutsideClick: false,
      didOpen: () => Swal.showLoading(),
      customClass: { popup: getSwalClass() }
    });
    try {
      const data = await callServer('api_refreshPrices');
      await refreshFromServer(data);
      const meta = (data && data.refreshMeta) || {};
      if (meta.noMarketAssets) {
        Swal.fire({
          icon: 'info',
          title: 'Tidak ada aset harga otomatis',
          text: 'Hanya aset Crypto, Emas (gram), dan Valas USD dengan jumlah unit > 0 yang diperbarui otomatis.',
          customClass: { popup: getSwalClass() }
        });
        return;
      }
      if (meta.updated > 0 && Array.isArray(meta.missing) && meta.missing.length) {
        Swal.fire({
          icon: 'success',
          title: `${meta.updated} aset diperbarui`,
          text: 'Simbol belum tersedia: ' + meta.missing.join(', '),
          customClass: { popup: getSwalClass() }
        });
        return;
      }
      Swal.fire({
        icon: 'success',
        title: 'Harga diupdate!',
        text: meta.updated > 0 ? `${meta.updated} aset diperbarui sesuai harga pasar.` : undefined,
        timer: 1400,
        showConfirmButton: false,
        customClass: { popup: getSwalClass() }
      });
    } catch (e) {
      Swal.fire({ icon: 'error', title: 'Gagal refresh', text: toUserErrorMessage(e), customClass: { popup: getSwalClass() } });
    }
  }

  function deleteAsset(id) {
    Swal.fire({
      title: 'Hapus aset?',
      text: 'Data aset akan dihapus.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      confirmButtonText: t('btn.ya_hapus'),
      cancelButtonText: t('btn.batal'),
      customClass: { popup: getSwalClass() }
    }).then(async (r) => {
      if (!r.isConfirmed) return;
      try {
        await refreshFromServer(await callServer('api_deleteAsset', id));
      } catch (e) {
        showActionError(e);
      }
    });
  }

  Object.assign(root, {
    renderPortfolioChart,
    renderAssets,
    refreshAssetPrices,
    deleteAsset
  });
})(typeof window !== 'undefined' ? window : globalThis);
