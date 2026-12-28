// @depends-on: ui-state.js
/* global DB, FinanceAnalysis, Swal, formatRupiah, formatTxMoney, escapeHtmlJS, escapeAttrJS, renderHtml, getSwalClass, getPeriodRange, getMonthName, getMonthShort, openForm, walletName, t, mkActionAttrs, currentLang */
/* ============================================================
   CALENDAR VIEW
   ============================================================ */
(function (root) {
  'use strict';

  root.kalenderYear = null;
  root.kalenderMonth = null;
  root.calendarFilter = 'all';

  function initKalenderState() {
    const now = new Date();
    if (root.kalenderYear === null || root.kalenderMonth === null) {
      const periodParts = /^(\d{4})-(\d{2})$/.exec(String(DB.currentPeriod || ''));
      if (periodParts) {
        root.kalenderYear = Number(periodParts[1]);
        root.kalenderMonth = Number(periodParts[2]);
      } else {
        root.kalenderYear = now.getFullYear();
        root.kalenderMonth = now.getMonth() + 1;
      }
    }
  }

  function kalenderPrev() {
    initKalenderState();
    root.kalenderMonth--;
    if (root.kalenderMonth < 1) {
      root.kalenderMonth = 12;
      root.kalenderYear--;
    }
    renderKalender();
  }

  function kalenderNext() {
    initKalenderState();
    root.kalenderMonth++;
    if (root.kalenderMonth > 12) {
      root.kalenderMonth = 1;
      root.kalenderYear++;
    }
    renderKalender();
  }

  function kalenderToday() {
    const now = new Date();
    root.kalenderYear = now.getFullYear();
    root.kalenderMonth = now.getMonth() + 1;
    renderKalender();
  }

  function setCalendarFilter(mode) {
    root.calendarFilter = mode || 'all';
    const buttons = [
      { el: document.getElementById('calFilterAll'), key: 'all' },
      { el: document.getElementById('calFilterOut'), key: 'out' },
      { el: document.getElementById('calFilterIn'), key: 'in' }
    ];
    buttons.forEach(({ el, key }) => {
      if (!el) return;
      const isActive = (mode || 'all') === key;
      el.classList.toggle('bg-white', isActive);
      el.classList.toggle('dark:bg-slate-900', isActive);
      el.classList.toggle('shadow-xs', isActive);
      el.classList.toggle('text-brand', isActive);
      el.classList.toggle('dark:text-brand-ink', isActive);
      el.classList.toggle('text-slate-600', !isActive);
      el.classList.toggle('dark:text-slate-300', !isActive);
      el.setAttribute('aria-pressed', String(isActive));
    });
    renderKalender();
  }

  function formatShortIDR(n) {
    if (root.hideNominal) return '•••';
    const val = Math.abs(Math.round(Number(n) || 0));
    // Langkah 9: skala diteruskan ke triliun/kuadriliun — nominal
    // ekstrem dulu jadi "1000000M" (salah skala + rawan terpotong).
    // Pembulatan yang mencapai 1000 dipromosikan ke skala berikutnya
    // (999,95jt -> 1M, bukan 1000jt).
    const scales = [
      [1000000000000000, 'KT'], [1000000000000, 'T'], [1000000000, 'M'],
      [1000000, 'jt'], [1000, 'rb'],
    ];
    for (let i = 0; i < scales.length; i++) {
      const [div, suffix] = scales[i];
      if (val < div) continue;
      const scaled = val / div;
      const text = suffix === 'rb' && val < 10000
        ? scaled.toFixed(1).replace(/\.0$/, '')
        : suffix === 'rb'
          ? scaled.toFixed(0)
          : scaled.toFixed(1).replace(/\.0$/, '');
      if (Number(text) >= 1000 && i > 0) {
        return (val / scales[i - 1][0]).toFixed(1).replace(/\.0$/, '').replace('.', ',') + scales[i - 1][1];
      }
      return text.replace('.', ',') + suffix;
    }
    return String(val);
  }

  // FASE A1 (saran 5): format PADAT khusus sel kalender — formatShortIDR
  // TIDAK diubah (dipakai grafik + tempat lain). Sel 360px hanya 46px
  // lebar (isi ~38px): "+250rb" 12px butuh ~46px dan terpotong 8px.
  // Dua pemadatan, TANPA turun ke 11px: opsi 11px dari audit DITOLAK
  // karena tes U34 (wave6a) mengunci angka sel minimal 12px — keputusan
  // aksesibilitas Wave 6 yang disengaja (11px hanya untuk badge
  // notifikasi 16px); 11px pun tetap tidak memuat "+250rb" penuh.
  // (1) Padding horizontal sel HP 4px -> 2px (px-0.5), jadi isi
  // ~42px. (2) Langkah 9 (aksesibilitas): tanda +/− DIKEMBALIKAN —
  // warna saja tidak cukup (buta warna / kontras rendah). Tanda
  // ditampung tracking-tight pada baris angka supaya "+250rb" tetap
  // muat tanpa turun dari 12px; nilai lengkap bertanda juga ada di
  // title dan aria-label sel (ID+EN).
  function formatShortIDRCell(n) {
    return formatShortIDR(n).replace(/\s+/g, '');
  }

  /* ------------------------------------------------------------
     v3.29 STREAK HEMAT (hari tanpa belanja). Fungsi murni berbasis
     tanggal LOKAL: tanggal transaksi 'YYYY-MM-DD' dihitung sebagai
     hari kalender lewat aritmetika UTC atas string tanggalnya (tidak
     bergeser karena zona waktu); "hari ini" diambil dari komponen
     lokal perangkat, bukan toISOString (UTC — di WIB pukul 00:00–
     06:59 masih tanggal kemarin).
     Hari belanja = ada transaksi Pengeluaran yang bukan utang/
     piutang/penyesuaian saldo/transfer antardompet (sama dengan arus
     "keluar" sel kalender; valas ikut dihitung karena tetap belanja).
     Hari sebelum transaksi pertama tidak dihitung. Hari ini ikut
     streak sebagai "berjalan" selama belum ada pengeluaran.
     ------------------------------------------------------------ */
  const NOSPEND_DAY_MS = 86400000;
  const pad2 = (n) => String(n).padStart(2, '0');
  function noSpendLocalIso(date) {
    const d = date instanceof Date ? date : new Date(date);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function noSpendDayNum(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / NOSPEND_DAY_MS) : NaN;
  }
  function noSpendIso(dayNum) {
    const d = new Date(dayNum * NOSPEND_DAY_MS);
    return String(d.getUTCFullYear()).padStart(4, '0') + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }
  function isSpendingTx(tx) {
    if (!tx || tx.tipe !== 'Pengeluaran' || tx.isTransfer || tx.transferId) return false;
    const cat = String(tx.kategori || '').trim();
    if (/^(transfer|mutasi)\b/i.test(cat)) return false;
    const lib = typeof FinanceAnalysis !== 'undefined' ? FinanceAnalysis : null;
    if (lib && typeof lib.isNonFlowCategory === 'function') return !lib.isNonFlowCategory(cat);
    return !/^(utang|piutang|penyesuaian saldo)/i.test(cat);
  }
  // Batas mundur perulangan per hari (~10 tahun). Tanpa batas, satu
  // transaksi salah ketik / hasil restore bertahun 0202 membuat
  // perulangan ~666 ribu hari di setiap render dashboard.
  const NOSPEND_MAX_LOOKBACK_DAYS = 3660;
  function computeNoSpendStreak(transactions, todayIso) {
    const todayN = noSpendDayNum(todayIso);
    const result = {
      hasData: false, today: String(todayIso || '').slice(0, 10), firstDate: '',
      todaySpent: false, todayRunning: false, current: 0, best: 0, bestYear: Number(String(todayIso || '').slice(0, 4)) || 0,
      monthCount: 0, firstDayNum: NaN, todayDayNum: todayN, spentDayNums: new Set()
    };
    if (!Number.isFinite(todayN)) return result;
    let firstN = Infinity;
    const spent = result.spentDayNums;
    (Array.isArray(transactions) ? transactions : []).forEach((tx) => {
      const n = noSpendDayNum(tx && tx.tanggal);
      // Transaksi terjadwal di masa depan belum terjadi: tidak memulai
      // hitungan dan tidak memutus streak.
      if (!Number.isFinite(n) || n > todayN) return;
      if (n < firstN) firstN = n;
      if (isSpendingTx(tx)) spent.add(n);
    });
    if (!Number.isFinite(firstN)) return result;
    const yearStartN = noSpendDayNum(result.today.slice(0, 4) + '-01-01');
    const monthStartN = noSpendDayNum(result.today.slice(0, 7) + '-01');
    // Streak berjalan/terbaik dibatasi ~10 tahun ke belakang; tahun
    // berjalan dan bulan ini selalu tercakup penuh.
    const startN = Math.max(firstN, todayN - NOSPEND_MAX_LOOKBACK_DAYS);
    let run = 0;
    for (let n = startN; n <= todayN; n += 1) {
      if (spent.has(n)) { run = 0; continue; }
      run += 1;
      // Streak yang menyeberang tahun baru dihitung penuh, asal
      // sebagian harinya jatuh di tahun ini — terbaik >= berjalan.
      if (n >= yearStartN && run > result.best) result.best = run;
      if (n >= monthStartN) result.monthCount += 1;
    }
    result.hasData = true;
    result.firstDate = noSpendIso(firstN);
    result.firstDayNum = firstN;
    result.todaySpent = spent.has(todayN);
    result.todayRunning = !result.todaySpent;
    result.current = result.todaySpent ? 0 : run;
    return result;
  }
  // Penanda sel: O(1) per tanggal dari himpunan hari belanja, tanpa
  // menyimpan daftar semua hari tanpa belanja sejak transaksi pertama.
  function isNoSpendDate(stats, iso) {
    if (!stats || !stats.hasData) return false;
    const n = noSpendDayNum(iso);
    return Number.isFinite(n) && n >= stats.firstDayNum && n <= stats.todayDayNum && !stats.spentDayNums.has(n);
  }
  function noSpendToday() {
    return typeof localToday === 'function' ? localToday() : noSpendLocalIso(new Date());
  }
  function currentNoSpendStats() {
    const today = noSpendToday();
    const compute = () => computeNoSpendStreak(DB.transactions || [], today);
    return root.mkAgg && typeof root.mkAgg.get === 'function' ? root.mkAgg.get('noSpendStreak|' + today, compute) : compute();
  }

  // Animasi kecil hanya saat streak NAIK dibanding render terakhir
  // yang benar-benar terlihat, dan hanya tanpa prefers-reduced-motion.
  const NOSPEND_SEEN_KEY = 'mk_nospend_seen_v1';
  function noSpendReducedMotion() {
    return typeof root.matchMedia === 'function' && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  function celebrateNoSpendStreak(box, stats) {
    const doc = typeof document !== 'undefined' ? document : null;
    if (doc && doc.visibilityState && doc.visibilityState !== 'visible') return;
    if (root.mkLazyRender && typeof root.mkLazyRender.activeView === 'function' && root.mkLazyRender.activeView() !== 'dashboard') return;
    const store = root.localStorage;
    if (!store) return;
    let seen = null;
    try { seen = JSON.parse(store.getItem(NOSPEND_SEEN_KEY) || 'null'); } catch (_) { seen = null; }
    try { store.setItem(NOSPEND_SEEN_KEY, JSON.stringify({ current: stats.current, today: stats.today })); } catch (_) { /* kuota penuh: lewati */ }
    const grew = Boolean(seen) && Number.isFinite(Number(seen.current)) && stats.current > Number(seen.current);
    if (!grew || noSpendReducedMotion()) return;
    const flame = box.querySelector ? box.querySelector('.mk-streak-flame') : null;
    if (!flame || typeof flame.animate !== 'function') return;
    try {
      flame.animate([
        { transform: 'scale(1) rotate(0deg)' },
        { transform: 'scale(1.35) rotate(-10deg)', offset: 0.4 },
        { transform: 'scale(1) rotate(0deg)' }
      ], { duration: 560, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    } catch (_) { /* WAAPI tidak ada: cukup angka baru */ }
  }

  // Kartu ringkas di atas baris nama hari. Dibuat dari JS (bukan
  // markup dashboard.html) supaya hanya tampil bila ada data.
  function renderNoSpendStreak(grid, stats) {
    const host = grid && grid.parentElement;
    if (!host || typeof document === 'undefined' || typeof document.createElement !== 'function') return;
    let box = typeof document.getElementById === 'function' ? document.getElementById('kalenderStreak') : null;
    if (!box) {
      box = document.createElement('div');
      box.id = 'kalenderStreak';
      host.insertBefore(box, grid.previousElementSibling || grid);
    }
    if (!stats.hasData) {
      box.className = 'hide';
      box.textContent = '';
      return;
    }
    const tt = typeof t === 'function' ? t : (k) => k;
    const active = stats.current > 0;
    const chipCls = active
      ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
      : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200';
    const note = stats.todaySpent
      ? tt('streak.today_spent')
      : (active ? tt('streak.today_running') : '');
    box.className = 'px-3.5 py-2.5 sm:px-5 sm:py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-x-3 gap-y-1.5';
    renderHtml(box,
      '<p class="inline-flex items-center gap-1.5 min-h-8 px-3 py-1 rounded-full border text-xs font-bold tabular-nums ' + chipCls + '">' +
        '<span class="mk-streak-flame inline-block text-sm leading-none" aria-hidden="true">🔥</span>' +
        '<span>' + escapeHtmlJS(tt('streak.chip').replace('{count}', String(stats.current))) + '</span>' +
      '</p>' +
      '<p class="text-xs text-slate-600 dark:text-slate-400 tabular-nums">' +
        escapeHtmlJS(tt('streak.best').replace('{year}', String(stats.bestYear)).replace('{count}', String(stats.best))) +
        ' · ' + escapeHtmlJS(tt('streak.month').replace('{count}', String(stats.monthCount))) +
      '</p>' +
      (note ? '<p class="w-full text-xs text-slate-500 dark:text-slate-400">' + escapeHtmlJS(note) + '</p>' : ''));
    celebrateNoSpendStreak(box, stats);
  }

  function aggregateCalendarTransactions(period) {
    const txs = (DB.transactions || []).filter((tx) => String(tx.tanggal || '').startsWith(period));
    const byDay = {};
    txs.forEach((tx) => {
      const day = Number(String(tx.tanggal).slice(8, 10));
      if (!byDay[day]) {
        byDay[day] = { inAmt: 0, outAmt: 0, flowIn: 0, flowOut: 0, inCount: 0, outCount: 0, count: 0 };
      }
      // Total harian/footer kalender = Rupiah saja; transaksi valas
      // tetap terhitung sebagai aktivitas hari itu dan tampil di
      // modal hari dengan mata uangnya sendiri.
      const isIdr = typeof FinanceAnalysis !== 'undefined' && typeof FinanceAnalysis.isIdrTx === 'function'
        ? FinanceAnalysis.isIdrTx(tx, DB.wallets || [])
        : String(tx.currency || 'IDR').toUpperCase() === 'IDR';
      const amt = isIdr ? (Number(tx.nominal) || 0) : 0;
      const cat = String(tx.kategori || '');
      const isDebt = typeof FinanceAnalysis !== 'undefined' && typeof (FinanceAnalysis.isNonFlowCategory||FinanceAnalysis.isDebtCategory) === 'function'
        ? (FinanceAnalysis.isNonFlowCategory||FinanceAnalysis.isDebtCategory)(cat)
        : /^(utang|piutang|penyesuaian saldo)/i.test(cat.trim());
      if (tx.tipe === 'Pemasukan') {
        // U37: sel = footer = arus biasa saja (utang/penyesuaian di luar).
        if (!isDebt) { byDay[day].inAmt += amt; byDay[day].flowIn += amt; }
        byDay[day].inCount++;
      } else {
        if (!isDebt) { byDay[day].outAmt += amt; byDay[day].flowOut += amt; }
        byDay[day].outCount++;
      }
      byDay[day].count++;
    });
    return byDay;
  }

  function updateCalendarHeader(year, month, period) {
    const labelEl = document.getElementById('kalenderMonthLabel');
    if (!labelEl) return;
    const monthLabel = (typeof getMonthName === 'function' ? getMonthName(month - 1) : period) + ' ' + year;
    if (DB.payrollDay > 1 && typeof getPeriodRange === 'function') {
      const range = getPeriodRange(period, DB.payrollDay);
      const s = new Date(range.start + 'T00:00:00');
      const e = new Date(range.end + 'T00:00:00');
      const shortMonth = typeof getMonthShort === 'function' ? getMonthShort : (i) => String(i + 1).padStart(2, '0');
      const cycleLabel = s.getDate() + ' ' + shortMonth(s.getMonth()) + ' - ' +
        e.getDate() + ' ' + shortMonth(e.getMonth());
      const cyclePrefix = typeof t === 'function' ? t('cal.siklus') : 'Siklus';
      renderHtml(labelEl, escapeHtmlJS(monthLabel) + ' · <span class="text-brand dark:text-brand-ink font-bold">' +
        escapeHtmlJS(cyclePrefix + ' gajian: ' + cycleLabel + ' (sel = bulan kalender)') + '</span>');
    } else {
      labelEl.textContent = monthLabel;
    }
  }

  function resolveDayBgClass(hasData, mode, net) {
    if (!hasData) return 'bg-white dark:bg-slate-900';
    if (mode === 'out') return 'bg-rose-50/70 dark:bg-rose-500/10';
    if (mode === 'in') return 'bg-emerald-50/70 dark:bg-emerald-500/10';
    if (net > 0) return 'bg-emerald-50/70 dark:bg-emerald-500/10';
    if (net < 0) return 'bg-rose-50/70 dark:bg-rose-500/10';
    return 'bg-amber-50/70 dark:bg-amber-500/10';
  }

  // noSpend: 'done' (hari tanpa belanja yang sudah lewat), 'today'
  // (hari ini, belum ada belanja — belum selesai), atau null.
  function buildCalendarDayCell(d, period, data, mode, isToday, noSpend) {
    const net = data.inAmt - data.outAmt;
    const showIn = mode === 'all' || mode === 'in';
    const showOut = mode === 'all' || mode === 'out';
    const activeAmt = mode === 'out' ? data.outAmt : (mode === 'in' ? data.inAmt : (data.inAmt > 0 || data.outAmt > 0));
    const hasData = Boolean(activeAmt);
    const visibleCount = mode === 'out' ? data.outCount : (mode === 'in' ? data.inCount : data.count);
    const bgClass = resolveDayBgClass(hasData, mode, net);
    const dateStr = period + '-' + String(d).padStart(2, '0');

    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'text-left align-top min-h-[58px] sm:min-h-[82px] px-0.5 py-1 sm:p-2 border-b border-r border-slate-100 dark:border-slate-800/60 relative transition-colors hover:bg-slate-100/70 dark:hover:bg-slate-800/60 focus-visible:ring-2 focus-visible:ring-brand ' + bgClass;
    const tt = typeof t === 'function' ? t : (k) => k;
    const signedNet = (net >= 0 ? '+' : '−') + formatRupiah(Math.abs(net));
    const summaryParts = [];
    if (showIn && data.inAmt > 0) summaryParts.push(tt('cal.aria_in').replace('{amount}', formatRupiah(data.inAmt)));
    if (showOut && data.outAmt > 0) summaryParts.push(tt('cal.aria_out').replace('{amount}', formatRupiah(data.outAmt)));
    if (mode === 'all' && (data.inAmt > 0 || data.outAmt > 0)) {
      summaryParts.push(tt('cal.aria_net').replace('{amount}', signedNet));
    }
    const summaryLabel = summaryParts.join(', ');
    // Gelombang 6 (U33): aria-label tanggal lokal yang bisa dibaca
    // ("Jumat, 28 November 2026, 3 transaksi"), bukan ISO mentah.
    // new Date(y, m-1, d) memakai komponen lokal — jangan toISOString (UTC).
    const dateParts = dateStr.split('-');
    const dayDate = new Date(Number(dateParts[0]), Number(dateParts[1]) - 1, Number(dateParts[2]));
    const dayLocale = (typeof currentLang !== 'undefined' && currentLang === 'en') ? 'en-US' : 'id-ID';
    const dayLabel = new Intl.DateTimeFormat(dayLocale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(dayDate);
    // Langkah 9: aria-label memuat nominal per hari (bukan hanya
    // jumlah transaksi), dalam bahasa aktif; title = teks yang sama.
    const noSpendLabel = noSpend ? ', ' + tt(noSpend === 'today' ? 'cal.aria_nospend_today' : 'cal.aria_nospend') : '';
    const ariaLabel = hasData
      ? dayLabel + ', ' + tt('cal.aria_tx_count').replace('{count}', String(visibleCount)) +
        (summaryLabel ? ', ' + summaryLabel : '') + noSpendLabel
      : dayLabel + ', ' + tt('cal.aria_no_tx') + noSpendLabel + '. ' +
        tt('cal.aria_open').replace('{date}', dayLabel);
    cell.title = ariaLabel;
    cell.setAttribute('aria-label', ariaLabel);
    cell.addEventListener('click', () => openCalendarDayModal(dateStr));

    let html = '<div class="flex items-center justify-between mb-1">' +
      '<span class="text-xs font-bold ' +
      (isToday ? 'w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-brand text-white inline-flex items-center justify-center' : 'text-slate-700 dark:text-slate-200') + '">' + d + '</span>';
    if (dateStr > (typeof localToday==='function'?localToday():'')) html += '<span class="text-xs font-bold px-1 rounded bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">nanti</span>';
    if (hasData) html += '<span class="text-xs font-bold text-slate-500 dark:text-slate-400 tabular-nums">' + visibleCount + 'x</span>';
    html += '</div>';

    if (hasData) {
      // FASE A1 (saran 5): angka sel tetap 12px (text-xs, kunci U34).
      // Langkah 9: tanda +/− tampil (bukan warna saja), tracking-tight
      // menampung satu karakter tanda tanpa memotong angka.
      if (showIn && data.inAmt > 0) {
        html += '<p class="text-xs font-bold text-emerald-700 dark:text-emerald-400 leading-tight truncate tabular-nums tracking-tight">+' + formatShortIDRCell(data.inAmt) + '</p>';
      }
      if (showOut && data.outAmt > 0) {
        html += '<p class="text-xs font-bold text-rose-600 dark:text-rose-400 leading-tight truncate tabular-nums tracking-tight">−' + formatShortIDRCell(data.outAmt) + '</p>';
      }
      // FASE A1 (saran 5): net harian tampil juga di HP. Langkah 9:
      // tanda net eksplisit +/− (dulu '= ' + warna saja). Sel tumbuh
      // sedikit (min-h 58px) bila in+out+net ketiganya tampil.
      if (mode === 'all' && data.inAmt > 0 && data.outAmt > 0) {
        html += '<p class="text-xs font-black mt-0.5 tabular-nums tracking-tight ' +
          (net >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400') + '">' +
          (net >= 0 ? '+' : '−') + formatShortIDRCell(Math.abs(net)) + '</p>';
      }
    }
    // Penanda hari tanpa belanja: titik kecil di pojok, latar net
    // (resolveDayBgClass) tidak diubah. Hari ini = cincin kosong
    // (belum selesai). Teksnya ada di aria-label/title sel.
    if (noSpend) {
      html += '<span class="mk-nospend-dot absolute bottom-1 right-1 w-1.5 h-1.5 rounded-full ' +
        (noSpend === 'today' ? 'ring-1 ring-emerald-700 dark:ring-emerald-400' : 'bg-emerald-700 dark:bg-emerald-400') +
        '" aria-hidden="true"></span>';
    }
    renderHtml(cell, html);
    return cell;
  }

  function updateCalendarFooterTotals(totalIn, totalOut) {
    const elIn = document.getElementById('kalenderTotalIn');
    const elOut = document.getElementById('kalenderTotalOut');
    const elNet = document.getElementById('kalenderTotalNet');
    const net = totalIn - totalOut;
    if (elIn) elIn.textContent = formatRupiah(totalIn);
    if (elOut) elOut.textContent = formatRupiah(totalOut);
    if (elNet) {
      elNet.textContent = formatRupiah(net);
      // FASE A1 (saran 4): dulu 'text-sm' (14px) di HP — "-Rp 3.875.000"
      // terpotong 9px di 360px (kolom ~93px). Samakan dengan Masuk/Keluar
      // ('text-xs', 12px, seperti class di markup dashboard.html): nilai
      // Net kini muat penuh. ≥sm tetap text-base seperti semula.
      elNet.className = 'text-xs sm:text-base font-black truncate tabular-nums ' +
        (net > 0 ? 'text-emerald-700 dark:text-emerald-500'
          : net < 0 ? 'text-rose-600 dark:text-rose-500' : 'text-slate-700 dark:text-white');
    }
  }

  function renderKalender() {
    const grid = document.getElementById('kalenderGrid');
    if (!grid) {
      console.warn('[Kalender] grid element tidak ditemukan');
      return;
    }

    initKalenderState();
    grid.innerHTML = '';
    grid.classList.add('grid', 'grid-cols-7');

    const year = root.kalenderYear;
    const month = root.kalenderMonth;
    const period = year + '-' + String(month).padStart(2, '0');
    const byDay = aggregateCalendarTransactions(period);
    updateCalendarHeader(year, month, period);

    const firstDay = new Date(year, month - 1, 1);
    const daysInMonth = new Date(year, month, 0).getDate();
    const rawDow = firstDay.getDay();
    const firstDayOfWeek = rawDow === 0 ? 6 : rawDow - 1;
    const emptyCellClass = 'min-h-[62px] sm:min-h-[82px] border-b border-r border-slate-100 dark:border-slate-800/60 bg-slate-50/40 dark:bg-slate-900/40';

    for (let i = 0; i < firstDayOfWeek; i++) {
      const empty = document.createElement('div');
      empty.className = emptyCellClass;
      grid.appendChild(empty);
    }

    const now = new Date();
    const isCurrentMonthView = now.getFullYear() === year && (now.getMonth() + 1) === month;
    const todayDate = now.getDate();
    const mode = root.calendarFilter || 'all';
    let totalIn = 0;
    let totalOut = 0;
    const streak = currentNoSpendStats();

    for (let d = 1; d <= daysInMonth; d++) {
      const data = byDay[d] || { inAmt: 0, outAmt: 0, flowIn: 0, flowOut: 0, inCount: 0, outCount: 0, count: 0 };
      totalIn += data.flowIn;
      totalOut += data.flowOut;
      const dateStr = period + '-' + String(d).padStart(2, '0');
      const noSpend = isNoSpendDate(streak, dateStr) ? (dateStr === streak.today ? 'today' : 'done') : null;
      grid.appendChild(buildCalendarDayCell(d, period, data, mode, isCurrentMonthView && d === todayDate, noSpend));
    }

    const remaining = (7 - ((firstDayOfWeek + daysInMonth) % 7)) % 7;
    for (let i = 0; i < remaining; i++) {
      const empty = document.createElement('div');
      empty.className = emptyCellClass;
      grid.appendChild(empty);
    }

    updateCalendarFooterTotals(totalIn, totalOut);
    try { renderNoSpendStreak(grid, streak); } catch (e) { console.error('renderNoSpendStreak err:', e); }
  }

  function openFormForDate(dateStr, tipe) {
    Swal.close();
    openForm(tipe || 'Pengeluaran');
    if (root.fpTanggal) {
      try { root.fpTanggal.setDate(dateStr, true); } catch (_) { /* ignore */ }
    }
    const el = document.getElementById('tr_tanggal');
    if (el) el.value = dateStr;
  }

  function openCalendarDayModal(dateStr) {
    const dayTxs = (DB.transactions || []).filter((tx) => String(tx.tanggal).slice(0, 10) === dateStr);
    const rowsHtml = dayTxs.length
      ? dayTxs.map((tx) => {
        const isIn = tx.tipe === 'Pemasukan';
        const color = isIn ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400';
        const sign = isIn ? '+' : '-';
        const idAttr = escapeAttrJS(tx.id);
        return `
          <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700 text-xs">
            <div class="min-w-0 text-left">
              <p class="font-bold text-slate-800 dark:text-white truncate" title="${escapeHtmlJS(tx.kategori)}">${escapeHtmlJS(tx.kategori)}</p>
              <p class="text-xs text-slate-500 dark:text-slate-400 truncate" title="${escapeHtmlJS(tx.keterangan || walletName(tx.walletId) || '-')}">${escapeHtmlJS(tx.keterangan || walletName(tx.walletId) || '-')}</p>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <span class="font-black tabular-nums ${color}">${sign}${(typeof formatTxMoney === 'function' ? formatTxMoney(tx) : formatRupiah(tx.nominal))}</span>
              <button type="button" ${mkActionAttrs('swalClose|duplicateTransaction', [tx.id])} aria-label="${escapeHtmlJS(t('tx.duplicate'))}" title="${escapeHtmlJS(t('tx.duplicate'))}" class="w-11 h-11 rounded-lg bg-slate-200/80 dark:bg-slate-700/60 text-slate-700 dark:text-slate-200 flex items-center justify-center"><i class="ph ph-copy" aria-hidden="true"></i></button>
              <button type="button" ${mkActionAttrs('swalClose|editTransaction', [tx.id])} aria-label="Edit transaksi" class="w-11 h-11 rounded-lg bg-blue-50 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center"><i class="ph ph-pencil" aria-hidden="true"></i></button>
              <button type="button" ${mkActionAttrs('swalClose|deleteTransaction', [tx.id])} aria-label="Hapus transaksi" class="w-11 h-11 rounded-lg bg-rose-50 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center"><i class="ph ph-trash" aria-hidden="true"></i></button>
            </div>
          </div>`;
      }).join('')
      : '<p class="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">Belum ada transaksi pada tanggal ini.</p>';

    Swal.fire({
      title: 'Transaksi · ' + dateStr,
      html: `<div class="space-y-2 max-h-64 overflow-y-auto">${rowsHtml}</div>`,
      showCancelButton: true,
      showDenyButton: true,
      confirmButtonText: '+ Pengeluaran',
      denyButtonText: '+ Pemasukan',
      denyButtonColor: '#047857',
      cancelButtonText: t('btn.tutup'),
      customClass: { popup: getSwalClass() }
    }).then((res) => {
      if (res.isConfirmed) openFormForDate(dateStr, 'Pengeluaran');
      else if (res.isDenied) openFormForDate(dateStr, 'Pemasukan');
    });
  }

  Object.assign(root, {
    initKalenderState,
    kalenderPrev,
    kalenderNext,
    kalenderToday,
    setCalendarFilter,
    renderKalender,
    formatShortIDR,
    openFormForDate,
    openCalendarDayModal
  });
  root.__mkNoSpendPure = { computeNoSpendStreak, isNoSpendDate, noSpendLocalIso, isSpendingTx, resolveDayBgClass, NOSPEND_MAX_LOOKBACK_DAYS };
})(typeof window !== 'undefined' ? window : globalThis);
